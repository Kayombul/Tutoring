import { Module } from '@nestjs/common';
import { GOOGLE_VERIFIER } from './google-verifier';
import { RealGoogleVerifier } from './real-google-verifier';

@Module({
  providers: [{ provide: GOOGLE_VERIFIER, useClass: RealGoogleVerifier }],
  exports: [GOOGLE_VERIFIER],
})
export class GoogleAuthModule {}
