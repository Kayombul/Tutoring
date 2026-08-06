import { Body, Controller, Get, HttpCode, Post, Query, UseGuards } from '@nestjs/common';
import { ReportsService } from './reports.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { CreateReportDto } from './dto/create-report.dto';
import { ListReportsDto } from './dto/list-reports.dto';
import { VIOLATION_CATEGORIES } from './violation-categories';
import type { AuthUser } from '../auth/types';

@UseGuards(JwtAuthGuard)
@Controller()
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  /**
   * The violation tabs the report sheet renders (URGENT_BUGS item 10). Served rather than
   * hardcoded in the app so the list can change without shipping a new build — the whole
   * reason the column is TEXT and not an enum.
   */
  @Get('reports/violation-categories')
  violationCategories() {
    return {
      items: VIOLATION_CATEGORIES.map((c) => ({ id: c.id, label: c.label })),
    };
  }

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
