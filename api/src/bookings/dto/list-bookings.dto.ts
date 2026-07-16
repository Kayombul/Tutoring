import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, Max, Min } from 'class-validator';

const STATUSES = [
  'requested',
  'confirmed',
  'in_progress',
  'completed',
  'cancelled',
  'declined',
  'expired',
  'stalled',
  'closed',
  'staff_flagged',
] as const;

export class ListBookingsDto {
  /** Limit to sessions where I am the student or the tutor. Omit for both. */
  @IsOptional()
  @IsIn(['student', 'tutor'])
  role?: 'student' | 'tutor';

  @IsOptional()
  @IsIn(STATUSES as unknown as string[])
  status?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize: number = 20;
}
