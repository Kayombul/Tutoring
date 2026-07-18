import { ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RealGoogleVerifier } from './real-google-verifier';

function fakeToken(identity: { sub: string; email: string; name: string; emailVerified?: boolean }): string {
  const payload = { emailVerified: true, ...identity };
  return 'test-google-token:' + Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

describe('RealGoogleVerifier', () => {
  it('decodes a sentinel test token when ALLOW_TEST_GOOGLE_TOKENS is true', async () => {
    const config = {
      get: (k: string) => (k === 'ALLOW_TEST_GOOGLE_TOKENS' ? 'true' : undefined),
    } as ConfigService;
    const verifier = new RealGoogleVerifier(config);
    const identity = await verifier.verify(
      fakeToken({ sub: 'sub-123', email: 'a@b.test', name: 'A B' }),
    );
    expect(identity).toEqual({ sub: 'sub-123', email: 'a@b.test', name: 'A B', emailVerified: true });
  });

  it("rejects a sentinel test token when ALLOW_TEST_GOOGLE_TOKENS is not set to 'true'", async () => {
    const config = {
      get: (k: string) => (k === 'ALLOW_TEST_GOOGLE_TOKENS' ? undefined : undefined),
    } as ConfigService;
    const verifier = new RealGoogleVerifier(config);
    await expect(
      verifier.verify(fakeToken({ sub: 'x', email: 'x@y.test', name: 'X' })),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('throws ServiceUnavailableException for a real-shaped token when GOOGLE_CLIENT_IDS is unset', async () => {
    const config = {
      get: (k: string) => (k === 'ALLOW_TEST_GOOGLE_TOKENS' ? undefined : undefined),
    } as ConfigService;
    const verifier = new RealGoogleVerifier(config);
    await expect(verifier.verify('not-a-sentinel-token')).rejects.toThrow(
      ServiceUnavailableException,
    );
  });
});
