import { IsOptional } from 'class-validator';
import { PersonName, PhoneNumber } from '../../common/account-fields';

/** Partial update of the account's own basic info — only provided fields change. */
export class UpdateAccountDto {
  @IsOptional()
  @PersonName()
  name?: string;

  // Same shape as signup's phone (FR-1.1): 7–15 digits, optional leading '+'.
  @IsOptional()
  @PhoneNumber()
  phone?: string;
}
