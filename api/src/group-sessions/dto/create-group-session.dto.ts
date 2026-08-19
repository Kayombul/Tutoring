import { Type } from 'class-transformer';
import {
  IsIn,
  IsISO8601,
  IsInt,
  IsNumber,
  IsNumberString,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class CreateGroupSessionDto {
  @IsNumberString()
  courseId!: string;

  @IsString()
  @MaxLength(200)
  title!: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @IsIn(['online', 'in_person'])
  mode!: 'online' | 'in_person';

  @IsOptional()
  @IsNumberString()
  meetupLocationId?: string;

  @IsISO8601()
  scheduledStartAt!: string;

  // 7 hours. Longer than any real tutoring session, and a cap keeps a typo ("600" for "60")
  // from booking a student's entire day and charging them for it.
  @IsInt()
  @Min(15)
  @Max(420)
  durationMinutes!: number;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100000)
  pricePerStudent!: number;

  @IsInt()
  @Min(1)
  @Max(500)
  maxSeats!: number;
}
