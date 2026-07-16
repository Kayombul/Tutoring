import { Body, Controller, Get, HttpCode, Post, UseGuards } from '@nestjs/common';
import { StaffAuthService } from './staff-auth.service';
import { StaffJwtGuard } from './staff-jwt.guard';
import { CurrentStaff } from './current-staff.decorator';
import { StaffLoginDto, StaffRefreshDto } from './dto/staff-login.dto';
import type { StaffContext } from './staff-types';

@Controller('admin/auth')
export class StaffAuthController {
  constructor(private readonly auth: StaffAuthService) {}

  @Post('login')
  @HttpCode(200)
  login(@Body() dto: StaffLoginDto) {
    return this.auth.login(dto);
  }

  @Post('refresh')
  @HttpCode(200)
  refresh(@Body() dto: StaffRefreshDto) {
    return this.auth.refresh(dto.refreshToken);
  }

  @Post('logout')
  @HttpCode(204)
  async logout(@Body() dto: StaffRefreshDto) {
    await this.auth.logout(dto.refreshToken);
  }

  @UseGuards(StaffJwtGuard)
  @Get('me')
  me(@CurrentStaff() staff: StaffContext) {
    return this.auth.getStaff(staff.staffId);
  }
}
