import { AccountPassword, NormalizedEmail, PersonName, PhoneNumber } from '../../common/account-fields';

export class SignupDto {
  @NormalizedEmail()
  email!: string;

  @AccountPassword()
  password!: string;

  @PersonName()
  name!: string;

  // Doubles as the default mobile-money number for subscription prompts (FR-1.1).
  // Lenient: 7–15 digits, optional leading '+'. Stricter per-provider checks come later.
  @PhoneNumber()
  phone!: string;
}
