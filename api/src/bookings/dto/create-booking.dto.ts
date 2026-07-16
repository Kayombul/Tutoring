import {
  IsNumber,
  IsNumberString,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class CreateBookingDto {
  @IsNumberString()
  tutorId!: string;

  @IsNumberString()
  courseId!: string;

  @IsOptional()
  @IsNumberString()
  meetupLocationId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  locationNote?: string;

  // Negotiated off-platform (FR-2.5); may be proposed at booking time.
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100000)
  agreedRate?: number;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  agreedPeriod?: string;
}
