import { Type } from 'class-transformer';
import { IsInt, IsNumberString, IsOptional, Max, Min } from 'class-validator';

/** Query params for browsing upcoming group sessions. All filters optional. */
export class SearchGroupSessionsDto {
  @IsOptional()
  @IsNumberString()
  courseId?: string;

  @IsOptional()
  @IsNumberString()
  universityId?: string;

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
