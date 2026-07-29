import {
  ArrayMaxSize,
  IsArray,
  IsInt,
  IsNumber,
  IsNumberString,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

/** Becoming a tutor is a step beyond base signup (FR-3.1). */
export class TutorRegistrationDto {
  @IsNumberString()
  universityId!: string;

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

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsNumberString({}, { each: true })
  courseIds?: string[];

  /** The year level this tutor primarily teaches at (1st–5th year). */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5)
  yearOfStudy?: number;
}
