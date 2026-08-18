import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsEmail,
  IsEnum,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { report_status, staff_role, subscription_status, plan_tier } from '../../generated/prisma/client';

class Pagination {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page: number = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize: number = 20;
}

export class ListUsersQuery extends Pagination {
  @IsOptional() @IsString() @MaxLength(100) q?: string;
  @IsOptional() @IsIn(['student', 'tutor']) role?: 'student' | 'tutor';
  @IsOptional() @Transform(({ value }) => value === true || value === 'true') @IsBoolean() banned?: boolean;
}

export class ListCatalogQuery extends Pagination {
  @IsIn(['program', 'course']) type: 'program' | 'course';
}

export class ListReportsQuery extends Pagination {
  @IsOptional() @IsEnum(report_status) status?: report_status;
}

export class ListSubscriptionsQuery extends Pagination {
  @IsOptional() @IsEnum(subscription_status) status?: subscription_status;
  @IsOptional() @IsEnum(plan_tier) plan?: plan_tier;
}

/** Staff moving an account between tiers. `free` is allowed here, unlike on the user-facing
 *  endpoint, because staff sometimes need to strip a plan outright rather than cancel it. */
export class SetPlanDto {
  @IsEnum(plan_tier) plan!: plan_tier;
}

export class PaginationQuery extends Pagination {}

/** How many DIFFERENT students must have left a tutor's session unacknowledged before the
 *  tutor shows up as a signal. Defaults to 2: one student never confirming is noise. */
export class UnacknowledgedQuery extends Pagination {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50) minStudents: number = 2;
}

export class BanDto {
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

export class NoteDto {
  @IsOptional() @IsString() @MaxLength(1000) note?: string;
}

export class IssueStrikeDto {
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(5) weight!: number;
}

export class RejectVerificationDto {
  @IsOptional() @IsString() @MaxLength(1000) reason?: string;
}

export class ExtendTrialDto {
  @IsInt() @Min(1) @Max(365) days!: number;
}

export class CompDto {
  @IsInt() @Min(1) @Max(24) months!: number;
}

export class CreateStaffDto {
  @IsString() @MinLength(1) @MaxLength(120) name!: string;
  @IsEmail() email!: string;
  @IsString() @MinLength(8) @MaxLength(128) password!: string;
  @IsEnum(staff_role) role!: staff_role;
}
