import { IsEnum, IsNumberString, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { report_type } from '../../generated/prisma/client';

export class CreateReportDto {
  @IsNumberString()
  targetId!: string;

  @IsEnum(report_type)
  reportType!: report_type; // 'misconduct' | 'no_show' | 'other'

  @IsString()
  @MinLength(3)
  @MaxLength(2000)
  reason!: string;

  /** Optional link to the session in dispute; if given, both parties must be its participants. */
  @IsOptional()
  @IsNumberString()
  sessionId?: string;
}
