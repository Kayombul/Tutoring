import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import * as argon2 from 'argon2';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { SignupDto } from './dto/signup.dto';
import { LoginDto } from './dto/login.dto';
import { UpdateAccountDto } from './dto/update-account.dto';
import { AuthResult, GoogleAuthPendingResult, JwtAccessPayload, PublicUser } from './types';
import type { app_user } from '../generated/prisma/client';
import { identity_provider, session_status } from '../generated/prisma/client';
import { GOOGLE_VERIFIER } from './google/google-verifier';
import type { GoogleVerifier } from './google/google-verifier';
import { STORAGE_PROVIDER, StorageObjectNotFoundError } from '../storage/storage.provider';
import type { StorageProvider, StoredObject } from '../storage/storage.provider';

const ACCESS_TTL = '15m';
const REFRESH_TTL_DAYS = 30;
const AVATAR_MAX_BYTES = 4194304; // 4 MiB
const AVATAR_MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

interface GooglePendingPayload {
  sub: string;
  email: string;
  name: string;
  emailVerified: boolean;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    @Inject(GOOGLE_VERIFIER) private readonly googleVerifier: GoogleVerifier,
    @Inject(STORAGE_PROVIDER) private readonly storage: StorageProvider,
  ) {}

  async signup(dto: SignupDto): Promise<AuthResult> {
    const existing = await this.prisma.app_user.findUnique({
      where: { email: dto.email },
    });
    if (existing) {
      throw new ConflictException('Email is already registered');
    }

    const passwordHash = await argon2.hash(dto.password);
    const user = await this.prisma.app_user.create({
      data: {
        email: dto.email,
        password_hash: passwordHash,
        name: dto.name,
        phone: dto.phone,
        // A base account is a student; becoming a tutor is a separate step (FR-3.1).
        is_student: true,
        // Create the (empty) student profile now so it always exists for a student.
        student_profile: { create: {} },
      },
    });

    return this.issueAuthResult(user);
  }

  async login(dto: LoginDto): Promise<AuthResult> {
    const user = await this.prisma.app_user.findUnique({
      where: { email: dto.email },
    });
    // Same error whether the email is unknown, the account is Google-only (no password_hash),
    // or the password is wrong (no user enumeration).
    if (
      !user ||
      user.password_hash == null ||
      !(await argon2.verify(user.password_hash, dto.password))
    ) {
      throw new UnauthorizedException('Invalid credentials');
    }
    if (user.is_banned) {
      throw new UnauthorizedException('Account is banned');
    }
    // password_hash is already cleared on deletion (same "no password" shape as a
    // Google-only account), so this is almost always unreachable in practice — kept as
    // an explicit belt-and-braces check since password_hash isn't the deletion signal.
    if (user.deleted_at) {
      throw new UnauthorizedException('Account has been deleted');
    }
    return this.issueAuthResult(user);
  }

  async googleAuth(idToken: string): Promise<AuthResult | GoogleAuthPendingResult> {
    const identity = await this.googleVerifier.verify(idToken);

    const existingIdentity = await this.prisma.user_identity.findUnique({
      where: {
        provider_provider_subject: { provider: identity_provider.google, provider_subject: identity.sub },
      },
      include: { app_user: true },
    });
    if (existingIdentity) {
      if (existingIdentity.app_user.is_banned) {
        throw new UnauthorizedException('Account is banned');
      }
      if (existingIdentity.app_user.deleted_at) {
        throw new UnauthorizedException('Account has been deleted');
      }
      return this.issueAuthResult(existingIdentity.app_user);
    }

    const existingUser = await this.prisma.app_user.findUnique({ where: { email: identity.email } });
    if (existingUser) {
      // Auto-linking to an existing account is only safe when Google has actually
      // verified this email — refuse outright rather than silently link (or fall through
      // to a create() that would crash on the email's UNIQUE constraint). In practice
      // Google verifies email for virtually all consumer accounts; this only matters for
      // unusual identity provider configurations.
      if (!identity.emailVerified) {
        throw new UnauthorizedException("This Google account's email could not be verified");
      }
      if (existingUser.is_banned) {
        throw new UnauthorizedException('Account is banned');
      }
      if (existingUser.deleted_at) {
        throw new UnauthorizedException('Account has been deleted');
      }
      await this.prisma.user_identity.create({
        data: {
          user_id: existingUser.id,
          provider: identity_provider.google,
          provider_subject: identity.sub,
        },
      });
      return this.issueAuthResult(existingUser);
    }

    const pendingSecret = this.config.get<string>('JWT_GOOGLE_PENDING_SECRET');
    if (!pendingSecret) {
      throw new ServiceUnavailableException('Google sign-in is not configured');
    }
    const payload: GooglePendingPayload = {
      sub: identity.sub,
      email: identity.email,
      name: identity.name,
      emailVerified: identity.emailVerified,
    };
    const pendingToken = await this.jwt.signAsync(payload, { secret: pendingSecret, expiresIn: '10m' });
    return { needsPhone: true, pendingToken };
  }

  async completeGoogleAuth(pendingToken: string, phone: string): Promise<AuthResult> {
    const pendingSecret = this.config.get<string>('JWT_GOOGLE_PENDING_SECRET');
    let payload: GooglePendingPayload;
    try {
      payload = await this.jwt.verifyAsync<GooglePendingPayload>(pendingToken, { secret: pendingSecret });
    } catch {
      throw new UnauthorizedException('This sign-up link has expired — try Google sign-in again');
    }

    // Race guard: this identity/account may have been created by a concurrent request
    // (e.g. the same signup submitted from two tabs) since /auth/google was first called.
    // The existingUser branch below DOES re-check emailVerified (carried in the pending
    // token) -- an app_user matching this email may not have existed when /auth/google
    // ran, so that earlier call's own emailVerified gate never had a chance to apply here.
    const existingIdentity = await this.prisma.user_identity.findUnique({
      where: {
        provider_provider_subject: { provider: identity_provider.google, provider_subject: payload.sub },
      },
      include: { app_user: true },
    });
    if (existingIdentity) {
      if (existingIdentity.app_user.is_banned) {
        throw new UnauthorizedException('Account is banned');
      }
      if (existingIdentity.app_user.deleted_at) {
        throw new UnauthorizedException('Account has been deleted');
      }
      return this.issueAuthResult(existingIdentity.app_user);
    }
    const existingUser = await this.prisma.app_user.findUnique({ where: { email: payload.email } });
    if (existingUser) {
      if (!payload.emailVerified) {
        throw new UnauthorizedException("This Google account's email could not be verified");
      }
      if (existingUser.is_banned) {
        throw new UnauthorizedException('Account is banned');
      }
      if (existingUser.deleted_at) {
        throw new UnauthorizedException('Account has been deleted');
      }
      await this.prisma.user_identity.create({
        data: {
          user_id: existingUser.id,
          provider: identity_provider.google,
          provider_subject: payload.sub,
        },
      });
      return this.issueAuthResult(existingUser);
    }

    const user = await this.prisma.app_user.create({
      data: {
        email: payload.email,
        password_hash: null,
        name: payload.name,
        phone,
        is_student: true,
        student_profile: { create: {} },
        user_identity: { create: { provider: identity_provider.google, provider_subject: payload.sub } },
      },
    });
    return this.issueAuthResult(user);
  }

  async refresh(rawToken: string): Promise<AuthResult> {
    const record = await this.prisma.user_refresh_token.findUnique({
      where: { token_hash: this.hashToken(rawToken) },
      include: { app_user: true },
    });
    if (!record || record.revoked_at || record.expires_at < new Date()) {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }
    if (record.app_user.is_banned) {
      throw new UnauthorizedException('Account is banned');
    }
    // Belt-and-braces: deleteAccount() already revokes every outstanding refresh token,
    // so this should be unreachable in practice.
    if (record.app_user.deleted_at) {
      throw new UnauthorizedException('Account has been deleted');
    }

    // Rotate: revoke the presented token and issue a fresh pair.
    await this.prisma.user_refresh_token.update({
      where: { id: record.id },
      data: { revoked_at: new Date() },
    });
    return this.issueAuthResult(record.app_user);
  }

  async logout(rawToken: string): Promise<void> {
    // Idempotent: only revokes the presented token if it's currently active.
    await this.prisma.user_refresh_token.updateMany({
      where: { token_hash: this.hashToken(rawToken), revoked_at: null },
      data: { revoked_at: new Date() },
    });
  }

  async getPublicUser(userId: string): Promise<PublicUser> {
    const user = await this.prisma.app_user.findUnique({
      where: { id: BigInt(userId) },
    });
    if (!user) {
      throw new UnauthorizedException('User not found');
    }
    return this.toPublicUser(user);
  }

  async updateAccount(userId: string, dto: UpdateAccountDto): Promise<PublicUser> {
    const user = await this.prisma.app_user.update({
      where: { id: BigInt(userId) },
      data: {
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(dto.phone !== undefined ? { phone: dto.phone } : {}),
      },
    });
    return this.toPublicUser(user);
  }

  async uploadAvatar(userId: string, file?: Express.Multer.File): Promise<PublicUser> {
    if (!file) throw new BadRequestException('No file uploaded');
    const ext = AVATAR_MIME_TO_EXT[file.mimetype];
    if (!ext) {
      throw new BadRequestException(`Unsupported image type: ${file.mimetype}`);
    }
    if (file.size > AVATAR_MAX_BYTES) {
      throw new BadRequestException('Image is too large');
    }

    const uid = BigInt(userId);
    const existing = await this.prisma.app_user.findUnique({
      where: { id: uid },
      select: { avatar_key: true },
    });
    const key = `avatar/${userId}/${randomUUID()}.${ext}`;
    await this.storage.put(key, file.buffer, file.mimetype);

    const user = await this.prisma.app_user.update({
      where: { id: uid },
      data: { avatar_key: key },
    });

    // Best-effort cleanup of the old image now that the new one is live.
    if (existing?.avatar_key) {
      await this.storage.delete(existing.avatar_key);
    }
    return this.toPublicUser(user);
  }

  async getAvatar(userId: string): Promise<StoredObject> {
    const user = await this.prisma.app_user.findUnique({
      where: { id: BigInt(userId) },
      select: { avatar_key: true },
    });
    if (!user?.avatar_key) throw new NotFoundException('No avatar set');
    try {
      return await this.storage.getObject(user.avatar_key);
    } catch (e) {
      if (e instanceof StorageObjectNotFoundError) throw new NotFoundException('No avatar set');
      throw e;
    }
  }

  async deleteAvatar(userId: string): Promise<PublicUser> {
    const uid = BigInt(userId);
    const existing = await this.prisma.app_user.findUnique({
      where: { id: uid },
      select: { avatar_key: true },
    });
    const user = await this.prisma.app_user.update({
      where: { id: uid },
      data: { avatar_key: null },
    });
    if (existing?.avatar_key) {
      await this.storage.delete(existing.avatar_key);
    }
    return this.toPublicUser(user);
  }

  /**
   * Soft-delete (FR: self-service account deletion). Never cascades to bookings, reviews,
   * or messages — those stay intact for the other party's history and the marketplace's
   * integrity. Anonymizes the account and blocks login instead of erasing rows.
   */
  async deleteAccount(userId: string): Promise<void> {
    const uid = BigInt(userId);
    const user = await this.prisma.app_user.findUnique({ where: { id: uid } });
    if (!user) throw new UnauthorizedException('User not found');

    const activeSession = await this.prisma.booking_session.findFirst({
      where: {
        OR: [{ student_id: uid }, { tutor_id: uid }],
        status: { in: [session_status.requested, session_status.confirmed, session_status.in_progress] },
      },
      select: { id: true },
    });
    if (activeSession) {
      throw new ConflictException(
        'You have an active or pending session — resolve it before deleting your account',
      );
    }

    await this.prisma.$transaction([
      this.prisma.app_user.update({
        where: { id: uid },
        data: {
          name: 'Deleted user',
          email: `deleted-${uid}@deleted.peertute.invalid`,
          phone: '0000000000',
          password_hash: null,
          avatar_key: null,
          deleted_at: new Date(),
        },
      }),
      this.prisma.user_refresh_token.updateMany({
        where: { user_id: uid, revoked_at: null },
        data: { revoked_at: new Date() },
      }),
    ]);
    if (user.avatar_key) {
      await this.storage.delete(user.avatar_key);
    }
  }

  // --- helpers ---

  private async issueAuthResult(user: app_user): Promise<AuthResult> {
    const [accessToken, refreshToken] = await Promise.all([
      this.signAccessToken(user),
      this.createRefreshToken(user.id),
    ]);
    return { user: this.toPublicUser(user), accessToken, refreshToken };
  }

  private signAccessToken(user: app_user): Promise<string> {
    const payload: JwtAccessPayload = {
      sub: user.id.toString(),
      isStudent: user.is_student,
      isTutor: user.is_tutor,
    };
    return this.jwt.signAsync(payload, {
      secret: this.config.get<string>('JWT_ACCESS_SECRET'),
      expiresIn: ACCESS_TTL,
    });
  }

  private async createRefreshToken(userId: bigint): Promise<string> {
    const raw = randomBytes(48).toString('hex');
    const expiresAt = new Date(Date.now() + REFRESH_TTL_DAYS * 24 * 60 * 60 * 1000);
    await this.prisma.user_refresh_token.create({
      data: {
        user_id: userId,
        token_hash: this.hashToken(raw),
        expires_at: expiresAt,
      },
    });
    return raw;
  }

  private hashToken(raw: string): string {
    return createHash('sha256').update(raw).digest('hex');
  }

  private toPublicUser(user: app_user): PublicUser {
    return {
      id: user.id.toString(),
      email: user.email,
      name: user.name,
      phone: user.phone,
      isStudent: user.is_student,
      isTutor: user.is_tutor,
      isBanned: user.is_banned,
      createdAt: user.created_at.toISOString(),
      avatarUrl: user.avatar_key ? '/auth/me/avatar' : null,
    };
  }
}
