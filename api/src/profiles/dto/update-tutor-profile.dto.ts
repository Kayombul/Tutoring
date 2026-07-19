import {
  IsInt,
  IsNumber,
  IsNumberString,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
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
  hourlyRate?: number;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100000)
  onlineRate?: number;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  bio?: string;
}
