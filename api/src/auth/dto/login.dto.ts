import { IsString } from 'class-validator';
import { NormalizedEmail } from '../../common/account-fields';

export class LoginDto {
  // Normalised the same way as signup, so capitalisation or a stray trailing space
  // typed at the login screen still matches the stored address.
  @NormalizedEmail()
  email!: string;

  // No format rules here on purpose: a login attempt is checked against the stored hash,
  // and rejecting a wrong-shaped password with a *different* error than a wrong one tells
  // an attacker which accounts exist.
  @IsString()
  password!: string;
}
