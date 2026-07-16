import { Type } from 'class-transformer';
import { IsInt, IsNumberString, IsOptional, Max, Min } from 'class-validator';

/**
 * Incremental fetch: `after` returns newer messages (polling for live updates),
 * `before` returns older messages (scrolling up). With neither, returns the latest page.
 */
export class ListMessagesDto {
  @IsOptional()
  @IsNumberString()
  after?: string;

  @IsOptional()
  @IsNumberString()
  before?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit: number = 50;
}
