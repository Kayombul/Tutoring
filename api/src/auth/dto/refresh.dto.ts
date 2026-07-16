import { IsString, MinLength } from 'class-validator';

/** Used by both /auth/refresh and /auth/logout — carries the opaque refresh token. */
export class RefreshDto {
  @IsString()
  @MinLength(10)
  refreshToken!: string;
}
