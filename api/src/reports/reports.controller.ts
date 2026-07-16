import { Body, Controller, Get, HttpCode, Post, Query, UseGuards } from '@nestjs/common';
import { ReportsService } from './reports.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { CreateReportDto } from './dto/create-report.dto';
import { ListReportsDto } from './dto/list-reports.dto';
import type { AuthUser } from '../auth/types';

@UseGuards(JwtAuthGuard)
@Controller()
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Post('reports')
  @HttpCode(201)
  file(@CurrentUser() user: AuthUser, @Body() dto: CreateReportDto) {
    return this.reports.fileReport(user.userId, dto);
  }

  @Get('me/reports')
  listMine(@CurrentUser() user: AuthUser, @Query() dto: ListReportsDto) {
    return this.reports.listMyReports(user.userId, dto);
  }
}
