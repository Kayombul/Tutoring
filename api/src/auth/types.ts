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
  /** Where to GET the account's own avatar image, or null if none is set. Always
   *  relative to the caller's own session — there is no way to fetch someone else's. */
  avatarUrl: string | null;
}

export interface AuthResult {
  user: PublicUser;
  accessToken: string;
  refreshToken: string;
}

/** Returned from POST /auth/google when the Google identity has no PeerTute account yet —
 * the client must collect a phone number and call /auth/google/complete with this token. */
export interface GoogleAuthPendingResult {
  needsPhone: true;
  pendingToken: string;
}
