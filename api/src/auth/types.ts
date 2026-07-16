/** Claims embedded in the short-lived access JWT. */
export interface JwtAccessPayload {
  sub: string; // app_user.id as string (ids are BigInt in the DB)
  isStudent: boolean;
  isTutor: boolean;
}

/** Shape attached to the request by JwtAuthGuard and read via @CurrentUser(). */
export interface AuthUser {
  userId: string;
  isStudent: boolean;
  isTutor: boolean;
}

/** Safe, serialisable view of an account (never includes password_hash). */
export interface PublicUser {
  id: string;
  email: string;
  name: string;
  phone: string;
  isStudent: boolean;
  isTutor: boolean;
  isBanned: boolean;
  createdAt: string;
}

export interface AuthResult {
  user: PublicUser;
  accessToken: string;
  refreshToken: string;
}
