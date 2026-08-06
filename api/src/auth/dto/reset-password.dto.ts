import { IsString, Length } from 'class-validator';
import { AccountPassword } from '../../common/account-fields';

export class ResetPasswordDto {
  // The token is 32 random bytes rendered as 64 hex characters (see
  // PasswordResetService). Pinning the length rejects obvious junk before a database
  // lookup, without revealing anything about which tokens exist.
  @IsString()
  @Length(64, 64, { message: 'invalid reset token' })
  token!: string;

  // Same rules as signup — a reset must not be a way around the password policy.
  @AccountPassword()
  password!: string;
}
