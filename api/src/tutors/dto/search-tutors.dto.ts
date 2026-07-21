import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsNumberString,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

/** Query params for tutor search (FR-2.2). All filters optional. */
export class SearchTutorsDto {
  /** Restrict to tutors who teach this course (the primary student flow). */
  @IsOptional()
  @IsNumberString()
  courseId?: string;

  @IsOptional()
  @IsNumberString()
  universityId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  minRate?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  maxRate?: number;

  @IsOptional()
  @IsNumberString()
  meetupLocationId?: string;

  @IsOptional()
  @IsIn(['in_person', 'online'])
  mode?: 'in_person' | 'online';

  @IsOptional()
  @IsIn(['new', 'experienced', 'veteran', 'expert', 'master_tutor'])
  experienceLevel?: 'new' | 'experienced' | 'veteran' | 'expert' | 'master_tutor';

  /** Free-text match on tutor name. */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

  /** Exclude tutors currently occupied (mid-session). */
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  availableOnly?: boolean;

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
