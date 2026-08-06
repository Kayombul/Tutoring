import { NormalizedEmail } from '../../common/account-fields';

export class ForgotPasswordDto {
  @NormalizedEmail()
  email!: string;
}
