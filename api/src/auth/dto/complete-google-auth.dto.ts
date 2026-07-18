import { IsString, Matches, MinLength } from 'class-validator';

export class CompleteGoogleAuthDto {
  @IsString()
  @MinLength(10)
  pendingToken!: string;

  // Same rule as SignupDto.phone: 7–15 digits, optional leading '+'.
  @IsString()
  @Matches(/^\+?[0-9]{7,15}$/, {
    message: 'phone must be 7–15 digits, optionally prefixed with +',
  })
  phone!: string;
}
