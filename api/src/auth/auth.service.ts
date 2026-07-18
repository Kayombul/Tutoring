import {
  ConflictException,
  Inject,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import * as argon2 from 'argon2';
import { createHash, randomBytes } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { SignupDto } from './dto/signup.dto';
import { LoginDto } from './dto/login.dto';
import { AuthResult, GoogleAuthPendingResult, JwtAccessPayload, PublicUser } from './types';
import type { app_user } from '../generated/prisma/client';
import { identity_provider } from '../generated/prisma/client';
import { GOOGLE_VERIFIER } from './google/google-verifier';
import type { GoogleVerifier } from './google/google-verifier';

const ACCESS_TTL = '15m';
const REFRESH_TTL_DAYS = 30;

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
    };
  }
}
