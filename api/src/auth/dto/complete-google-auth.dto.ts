import { IsString, MinLength } from 'class-validator';
import { PhoneNumber } from '../../common/account-fields';

export class CompleteGoogleAuthDto {
  @IsString()
  @MinLength(10)
  pendingToken!: string;

  // Same rule as SignupDto.phone: 7–15 digits, optional leading '+'.
  @PhoneNumber()
  phone!: string;
}
