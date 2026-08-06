import { Injectable, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OAuth2Client } from 'google-auth-library';
import { GoogleIdentity, GoogleVerifier } from './google-verifier';

const TEST_TOKEN_PREFIX = 'test-google-token:';

/**
 * Verifies Google ID tokens. When the explicit opt-in flag `ALLOW_TEST_GOOGLE_TOKENS` is set
 * to exactly `'true'`, a token shaped like `test-google-token:<base64url(JSON GoogleIdentity)>`
 * is decoded directly without ever calling Google — this is how the e2e suite (which runs as
 * HTTP calls against an already-running server process, not an in-process test module)
 * exercises the full account-creation/linking flow without real credentials. The gate is
 * opt-in rather than an opt-out based on NODE_ENV so that an unset/misconfigured NODE_ENV can
 * never accidentally enable the bypass in a real deployment.
 */
@Injectable()
export class RealGoogleVerifier implements GoogleVerifier {
  constructor(private readonly config: ConfigService) {}

  async verify(idToken: string): Promise<GoogleIdentity> {
    const testTokensAllowed = this.config.get<string>('ALLOW_TEST_GOOGLE_TOKENS') === 'true';
    if (testTokensAllowed && idToken.startsWith(TEST_TOKEN_PREFIX)) {
      try {
        const decoded = JSON.parse(
          Buffer.from(idToken.slice(TEST_TOKEN_PREFIX.length), 'base64url').toString('utf8'),
        ) as GoogleIdentity;
        return decoded;
      } catch {
        throw new UnauthorizedException('Invalid Google sign-in token');
      }
    }
    if (idToken.startsWith(TEST_TOKEN_PREFIX)) {
      // A sentinel-shaped token reaching this point means ALLOW_TEST_GOOGLE_TOKENS is not
      // 'true' -- refuse it. Fail-closed: an unset/misconfigured flag never enables the
      // bypass, unlike a NODE_ENV-based opt-out check would.
      throw new UnauthorizedException('Invalid Google sign-in token');
    }

    const clientIds = (this.config.get<string>('GOOGLE_CLIENT_IDS') ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (clientIds.length === 0) {
      throw new ServiceUnavailableException('Google sign-in is not configured');
    }

    const client = new OAuth2Client();
    let payload: { sub?: string; email?: string; email_verified?: boolean; name?: string } | undefined;
    try {
      const ticket = await client.verifyIdToken({ idToken, audience: clientIds });
      payload = ticket.getPayload();
    } catch {
      throw new UnauthorizedException('Invalid Google sign-in token');
    }
    if (!payload?.sub || !payload.email) {
      throw new UnauthorizedException('Invalid Google sign-in token');
    }
    // Canonicalised to match SignupDto/LoginDto's NormalizedEmail so one address has one
    // stored form. The account-linking lookup in AuthService.googleAuth would survive a
    // case difference regardless — app_user.email is a citext column — but a stray space
    // from the token would miss it, and citext does not fold whitespace.
    const email = payload.email.trim().toLowerCase();
    return {
      sub: payload.sub,
      email,
      emailVerified: payload.email_verified ?? false,
      name: payload.name ?? email,
    };
  }
}
