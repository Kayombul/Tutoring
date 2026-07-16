import { IsEmail, IsString, MinLength } from 'class-validator';

export class StaffLoginDto {
  @IsEmail()
  email!: string;

  @IsString()
  password!: string;
}

export class StaffRefreshDto {
  @IsString()
  @MinLength(10)
  refreshToken!: string;
}
