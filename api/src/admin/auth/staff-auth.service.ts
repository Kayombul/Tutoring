import { ConflictException, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import * as argon2 from 'argon2';
import { createHash, randomBytes } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { StaffLoginDto } from './dto/staff-login.dto';
import { StaffAuthResult, StaffJwtPayload, StaffPublic } from './staff-types';
import type { staff_user } from '../../generated/prisma/client';

const ACCESS_TTL = '30m';
const REFRESH_TTL_DAYS = 7;

/** Staff authentication — parallel to user auth but a separate table + JWT secret. */
@Injectable()
export class StaffAuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
  ) {}

  async login(dto: StaffLoginDto): Promise<StaffAuthResult> {
    const staff = await this.prisma.staff_user.findUnique({ where: { email: dto.email } });
    if (!staff || !staff.password_hash || !(await argon2.verify(staff.password_hash, dto.password))) {
      throw new UnauthorizedException('Invalid credentials');
    }
    if (!staff.is_active) {
      throw new UnauthorizedException('Account is disabled');
    }
    return this.issue(staff);
  }

  async refresh(rawToken: string): Promise<StaffAuthResult> {
    const record = await this.prisma.staff_refresh_token.findUnique({
      where: { token_hash: this.hash(rawToken) },
      include: { staff_user: true },
    });
    if (!record || record.revoked_at || record.expires_at < new Date()) {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }
    if (!record.staff_user.is_active) {
      throw new UnauthorizedException('Account is disabled');
    }
    await this.prisma.staff_refresh_token.update({
      where: { id: record.id },
      data: { revoked_at: new Date() },
    });
    return this.issue(record.staff_user);
  }

  async logout(rawToken: string): Promise<void> {
    await this.prisma.staff_refresh_token.updateMany({
      where: { token_hash: this.hash(rawToken), revoked_at: null },
      data: { revoked_at: new Date() },
    });
  }

  /** Admin-only: provision another staff member (FR-9.8). */
  async createStaff(dto: {
    name: string;
    email: string;
    password: string;
    role: staff_user['role'];
  }): Promise<StaffPublic> {
    const existing = await this.prisma.staff_user.findUnique({ where: { email: dto.email } });
    if (existing) {
      throw new ConflictException('Email is already registered');
    }
    const staff = await this.prisma.staff_user.create({
      data: {
        name: dto.name,
        email: dto.email,
        password_hash: await argon2.hash(dto.password),
        role: dto.role,
      },
    });
    return this.toPublic(staff);
  }

  async listStaff(): Promise<StaffPublic[]> {
    const rows = await this.prisma.staff_user.findMany({ orderBy: { id: 'asc' } });
    return rows.map((s) => this.toPublic(s));
  }

  async getStaff(staffId: string): Promise<StaffPublic> {
    const staff = await this.prisma.staff_user.findUnique({ where: { id: BigInt(staffId) } });
    if (!staff) {
      throw new UnauthorizedException('Staff not found');
    }
    return this.toPublic(staff);
  }

  // --- helpers ---

  private async issue(staff: staff_user): Promise<StaffAuthResult> {
    const payload: StaffJwtPayload = { sub: staff.id.toString(), role: staff.role, type: 'staff' };
    const accessToken = await this.jwt.signAsync(payload, {
      secret: this.config.get<string>('JWT_STAFF_ACCESS_SECRET'),
      expiresIn: ACCESS_TTL,
    });
    const raw = randomBytes(48).toString('hex');
    await this.prisma.staff_refresh_token.create({
      data: {
        staff_id: staff.id,
        token_hash: this.hash(raw),
        expires_at: new Date(Date.now() + REFRESH_TTL_DAYS * 86400000),
      },
    });
    return { staff: this.toPublic(staff), accessToken, refreshToken: raw };
  }

  private hash(raw: string): string {
    return createHash('sha256').update(raw).digest('hex');
  }

  private toPublic(staff: staff_user): StaffPublic {
    return {
      id: staff.id.toString(),
      name: staff.name,
      email: staff.email,
      role: staff.role,
      isActive: staff.is_active,
      createdAt: staff.created_at.toISOString(),
    };
  }
}
