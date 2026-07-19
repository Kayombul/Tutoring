import { IsIn, IsOptional } from 'class-validator';

export type AnalyticsRange = '7d' | '30d' | '90d' | 'all';

/** Query params for GET /api/me/tutor-analytics. */
export class AnalyticsRangeDto {
  @IsOptional()
  @IsIn(['7d', '30d', '90d', 'all'])
  range: AnalyticsRange = '30d';
}
