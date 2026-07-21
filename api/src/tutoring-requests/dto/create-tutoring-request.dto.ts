import { Type } from 'class-transformer';
import { IsDateString, IsNumber, IsNumberString, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';

export class CreateTutoringRequestDto {
  @IsNumberString()
  courseId!: string;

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
