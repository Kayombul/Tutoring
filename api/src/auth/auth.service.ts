import {
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import * as argon2 from 'argon2';
import { createHash, randomBytes } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { SignupDto } from './dto/signup.dto';
import { LoginDto } from './dto/login.dto';
import { AuthResult, JwtAccessPayload, PublicUser } from './types';
import type { app_user } from '../generated/prisma/client';

const ACCESS_TTL = '15m';
const REFRESH_TTL_DAYS = 30;

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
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
    // Same error whether the email is unknown or the password is wrong (no user enumeration).
    if (!user || !(await argon2.verify(user.password_hash, dto.password))) {
      throw new UnauthorizedException('Invalid credentials');
    }
    if (user.is_banned) {
      throw new UnauthorizedException('Account is banned');
    }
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
