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

  @IsInt()
  @Min(15)
  @Max(600)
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
