import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Post,
  Put,
  Req,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Request, Response } from 'express';
import { AuthService } from './auth.service';
import { SignupDto } from './dto/signup.dto';
import { LoginDto } from './dto/login.dto';
import { RefreshDto } from './dto/refresh.dto';
import { GoogleAuthDto } from './dto/google-auth.dto';
import { CompleteGoogleAuthDto } from './dto/complete-google-auth.dto';
import { UpdateAccountDto } from './dto/update-account.dto';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { PasswordResetService } from './password-reset.service';
import { JwtAuthGuard } from './jwt-auth.guard';
import { CurrentUser } from './current-user.decorator';
import { AllowWithoutGuidelines } from '../guidelines/guidelines.guard';
import type { AuthResult, AuthUser, PublicUser } from './types';

// Small margin over the business cap (AVATAR_MAX_BYTES in AuthService) so an oversize
// upload is rejected by the service's explicit check (a clean 400), not by multer.
const AVATAR_MULTER_CEILING_BYTES = 4194304 + 1048576;

/**
 * Exempt from the guidelines gate as a whole (URGENT_BUGS item 12).
 *
 * Signing up, signing in, refreshing and resetting a password all necessarily happen
 * before the gate can be satisfied. The authenticated routes here are exempt for a
 * different reason: a user stuck at the gate must still be able to see which account they
 * are signed in as, log out, and delete the account — a gate that traps someone with no
 * way back out is a worse product than one they can decline.
 *
 * Nothing here lets a gated user actually *use* PeerTute: no booking, messaging, searching
 * or tutoring is reachable from this controller.
 */
@Controller('auth')
@AllowWithoutGuidelines()
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly passwordReset: PasswordResetService,
  ) {}

  @Post('signup')
  @HttpCode(201)
  signup(@Body() dto: SignupDto): Promise<AuthResult> {
    return this.auth.signup(dto);
  }

  /**
   * Start a password reset (URGENT_BUGS item 3). 202, not 200: the work is accepted, and
   * whether an email goes out is deliberately not something the caller gets to learn about
   * a specific address (see PasswordResetService.requestReset).
   */
  @Post('forgot-password')
  @HttpCode(202)
  forgotPassword(@Body() dto: ForgotPasswordDto, @Req() req: Request): Promise<{ delivered: boolean }> {
    return this.passwordReset.requestReset(dto, req.ip);
  }

  @Post('reset-password')
  @HttpCode(200)
  resetPassword(@Body() dto: ResetPasswordDto): Promise<{ ok: true }> {
    return this.passwordReset.resetPassword(dto);
  }

  @Post('login')
  @HttpCode(200)
  login(@Body() dto: LoginDto): Promise<AuthResult> {
    return this.auth.login(dto);
  }

  @Post('refresh')
  @HttpCode(200)
  refresh(@Body() dto: RefreshDto): Promise<AuthResult> {
    return this.auth.refresh(dto.refreshToken);
  }

  @Post('google')
  @HttpCode(200)
  googleAuth(@Body() dto: GoogleAuthDto) {
    return this.auth.googleAuth(dto.idToken);
  }

  @Post('google/complete')
  @HttpCode(200)
  completeGoogleAuth(@Body() dto: CompleteGoogleAuthDto) {
    return this.auth.completeGoogleAuth(dto.pendingToken, dto.phone);
  }

  // No access-token guard: logout must work even after the access token has expired.
  // Possession of the refresh token is the authority to revoke it.
  @Post('logout')
  @HttpCode(204)
  async logout(@Body() dto: RefreshDto): Promise<void> {
    await this.auth.logout(dto.refreshToken);
  }

  @UseGuards(JwtAuthGuard)
  @Get('me')
  me(@CurrentUser() user: AuthUser): Promise<PublicUser> {
    return this.auth.getPublicUser(user.userId);
  }

  @UseGuards(JwtAuthGuard)
  @Put('me')
  updateMe(@CurrentUser() user: AuthUser, @Body() dto: UpdateAccountDto): Promise<PublicUser> {
    return this.auth.updateAccount(user.userId, dto);
  }

  @UseGuards(JwtAuthGuard)
  @Post('me/avatar')
  @HttpCode(200)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: AVATAR_MULTER_CEILING_BYTES } }))
  uploadAvatar(
    @CurrentUser() user: AuthUser,
    @UploadedFile() file: Express.Multer.File,
  ): Promise<PublicUser> {
    return this.auth.uploadAvatar(user.userId, file);
  }

  @UseGuards(JwtAuthGuard)
  @Get('me/avatar')
  async avatar(@CurrentUser() user: AuthUser, @Res() res: Response): Promise<void> {
    const obj = await this.auth.getAvatar(user.userId);
    res.set({
      'Content-Type': obj.contentType,
      'Content-Length': String(obj.body.length),
      'Cache-Control': 'private, max-age=300',
      'X-Content-Type-Options': 'nosniff',
    });
    res.send(obj.body);
  }

  @UseGuards(JwtAuthGuard)
  @Delete('me/avatar')
  @HttpCode(200)
  deleteAvatar(@CurrentUser() user: AuthUser): Promise<PublicUser> {
    return this.auth.deleteAvatar(user.userId);
  }

  @UseGuards(JwtAuthGuard)
  @Delete('me')
  @HttpCode(204)
  async deleteMe(@CurrentUser() user: AuthUser): Promise<void> {
    await this.auth.deleteAccount(user.userId);
  }
}
