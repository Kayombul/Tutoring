import {
  IsInt,
  IsNumber,
  IsNumberString,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';

/** Partial update of a tutor's own profile (rate/hours/bio/university). */
export class UpdateTutorProfileDto {
  @IsOptional()
  @IsNumberString()
  universityId?: string;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100000)
  defaultRate?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1000)
  defaultHours?: number;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100000)
  onlineRate?: number;

  @IsOptional()
  @IsNumberString()
  preferredMeetupLocationId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  bio?: string;

  /** The only genuinely nullable field here — every other field means "omit to leave
   *  unchanged, provide to set"; this one also means "send null to un-feature." */
  @IsOptional()
  @ValidateIf((o) => o.featuredReviewId !== null)
  @IsNumberString()
  featuredReviewId?: string | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5)
  yearOfStudy?: number;
}
