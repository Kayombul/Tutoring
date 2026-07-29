import { Type } from 'class-transformer';
import { IsDateString, IsInt, IsNumber, IsNumberString, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';

export class CreateTutoringRequestDto {
  @IsNumberString()
  courseId!: string;

  /** The student's current year of study when asking for help (1st–5th year). */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5)
  yearOfStudy?: number;

  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  description!: string;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100000)
  budgetZmw!: number;

  @IsOptional()
  @IsDateString({ strict: true })
  deadline?: string;
}
