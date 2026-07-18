import { Injectable, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OAuth2Client } from 'google-auth-library';
import { GoogleIdentity, GoogleVerifier } from './google-verifier';

const TEST_TOKEN_PREFIX = 'test-google-token:';

/**
 * Verifies Google ID tokens. Outside production, a token shaped like
 * `test-google-token:<base64url(JSON GoogleIdentity)>` is decoded directly without ever
 * calling Google — this is how the e2e suite (which runs as HTTP calls against an
 * already-running server process, not an in-process test module) exercises the full
 * account-creation/linking flow without real credentials. See Task 2's plan note for why.
 */
@Injectable()
export class RealGoogleVerifier implements GoogleVerifier {
  constructor(private readonly config: ConfigService) {}

  async verify(idToken: string): Promise<GoogleIdentity> {
    if (this.config.get<string>('NODE_ENV') !== 'production' && idToken.startsWith(TEST_TOKEN_PREFIX)) {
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
      // A sentinel-shaped token reaching this point means NODE_ENV=production — refuse it.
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
    return {
      sub: payload.sub,
      email: payload.email,
      emailVerified: payload.email_verified ?? false,
      name: payload.name ?? payload.email,
    };
  }
}
