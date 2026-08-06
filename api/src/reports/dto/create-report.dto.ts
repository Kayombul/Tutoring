import { IsEnum, IsIn, IsNumberString, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { report_type } from '../../generated/prisma/client';
import { VIOLATION_CATEGORY_IDS } from '../violation-categories';

export class CreateReportDto {
  @IsNumberString()
  targetId!: string;

  @IsEnum(report_type)
  reportType!: report_type; // 'misconduct' | 'no_show' | 'other'

  /**
   * The violation tab the reporter tapped (URGENT_BUGS item 10). Optional so existing
   * clients keep working; when present it must be one of the known ids, since the column
   * is free TEXT and nothing else would stop a client writing junk into a field staff read.
   *
   * When given, it also *derives* reportType server-side — see ReportsService.fileReport.
   * A client must not be able to pick "harassment" and have it weighted as a no-show.
   */
  @IsOptional()
  @IsIn(VIOLATION_CATEGORY_IDS as string[])
  violationCategory?: string;

  @IsString()
  @MinLength(3)
  @MaxLength(2000)
  reason!: string;

  /** Optional link to the session in dispute; if given, both parties must be its participants. */
  @IsOptional()
  @IsNumberString()
  sessionId?: string;
}
