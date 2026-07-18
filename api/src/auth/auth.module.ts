import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { JwtAuthGuard } from './jwt-auth.guard';
import { GoogleAuthModule } from './google/google-auth.module';

/**
 * Auth. JwtModule is registered empty — secrets/expiry are passed per-call in
 * AuthService/JwtAuthGuard so access and (future) other tokens can use different
 * secrets. Exports JwtModule + JwtAuthGuard so feature modules can protect routes
 * by importing AuthModule.
 */
@Module({
  imports: [JwtModule.register({}), GoogleAuthModule],
  controllers: [AuthController],
  providers: [AuthService, JwtAuthGuard],
  exports: [AuthService, JwtAuthGuard, JwtModule],
})
export class AuthModule {}
