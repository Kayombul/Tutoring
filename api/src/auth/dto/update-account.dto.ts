import { IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';

/** Partial update of the account's own basic info — only provided fields change. */
export class UpdateAccountDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name?: string;

  // Same shape as signup's phone (FR-1.1): 7–15 digits, optional leading '+'.
  @IsOptional()
  @IsString()
  @Matches(/^\+?[0-9]{7,15}$/, {
    message: 'phone must be 7–15 digits, optionally prefixed with +',
  })
  phone?: string;
}
