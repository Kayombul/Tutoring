import { IsNumberString, IsOptional, IsString, MaxLength } from 'class-validator';

export class SetLocationDto {
  @IsOptional()
  @IsNumberString()
  meetupLocationId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  locationNote?: string;
}
