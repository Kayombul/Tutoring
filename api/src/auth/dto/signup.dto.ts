import { IsEmail, IsString, Matches, MaxLength, MinLength } from 'class-validator';

export class SignupDto {
  @IsEmail()
  email!: string;

  @IsString()
  @MinLength(8)
  @MaxLength(128)
  password!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name!: string;

  // Doubles as the default mobile-money number for subscription prompts (FR-1.1).
  // Lenient: 7–15 digits, optional leading '+'. Stricter per-provider checks come later.
  @IsString()
  @Matches(/^\+?[0-9]{7,15}$/, {
    message: 'phone must be 7–15 digits, optionally prefixed with +',
  })
  phone!: string;
}
