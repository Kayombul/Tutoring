import { Body, Controller, Get, HttpCode, Param, Post, Query, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { StaffJwtGuard } from './auth/staff-jwt.guard';
import { RolesGuard } from './auth/roles.guard';
import { Roles } from './auth/roles.decorator';
import { CurrentStaff } from './auth/current-staff.decorator';
import { AdminUsersService } from './admin-users.service';
import { AdminModerationService } from './admin-moderation.service';
import { AdminVerificationService } from './admin-verification.service';
import { AdminSubscriptionsService } from './admin-subscriptions.service';
import { AdminDashboardService } from './admin-dashboard.service';
import { AdminGroupSessionsService } from './admin-group-sessions.service';
import { AdminCatalogService } from './admin-catalog.service';
import { StaffAuthService } from './auth/staff-auth.service';
import { staff_role } from '../generated/prisma/client';
import type { StaffContext } from './auth/staff-types';
import {
  BanDto,
  CompDto,
  ExtendTrialDto,
  IssueStrikeDto,
  ListCatalogQuery,
  ListReportsQuery,
  ListSubscriptionsQuery,
  UnacknowledgedQuery,
  SetPlanDto,
  CreateStaffDto,
  ListUsersQuery,
  NoteDto,
  PaginationQuery,
  RejectVerificationDto,
} from './dto/admin.dto';

/** All admin endpoints require a staff token; destructive actions require the admin role. */
@UseGuards(StaffJwtGuard, RolesGuard)
@Controller('admin')
export class AdminController {
  constructor(
    private readonly users: AdminUsersService,
    private readonly moderation: AdminModerationService,
    private readonly verification: AdminVerificationService,
    private readonly subscriptions: AdminSubscriptionsService,
    private readonly dashboard: AdminDashboardService,
    private readonly groupSessions: AdminGroupSessionsService,
    private readonly catalog: AdminCatalogService,
    private readonly staffAuth: StaffAuthService,
  ) {}

  // --- staff management (FR-9.8, admin only) ---

  @Roles(staff_role.admin)
  @Get('staff')
  listStaff() {
    return this.staffAuth.listStaff();
  }

  @Roles(staff_role.admin)
  @Post('staff')
  @HttpCode(201)
  createStaff(@Body() dto: CreateStaffDto) {
    return this.staffAuth.createStaff(dto);
  }

  // --- dashboard + audit (FR-9.1 / 9.7) ---

  @Get('dashboard')
  getDashboard() {
    return this.dashboard.getDashboard();
  }

  /** Tutors whose sessions students repeatedly never confirm payment for (a signal, not an
   *  accusation — see AdminModerationService.listUnacknowledgedSignals). */
  @Get('signals/unacknowledged')
  listUnacknowledged(@Query() q: UnacknowledgedQuery) {
    return this.moderation.listUnacknowledgedSignals(q);
  }

  @Get('audit')
  getAudit(@Query() q: PaginationQuery) {
    return this.dashboard.getAudit(q.page, q.pageSize);
  }

  // --- users (FR-9.2) ---

  @Get('users')
  listUsers(@Query() q: ListUsersQuery) {
    return this.users.listUsers(q);
  }

  @Get('users/:id')
  getUser(@Param('id') id: string) {
    return this.users.getUser(id);
  }

  @Get('group-sessions')
  listGroupSessions(@Query() q: PaginationQuery) {
    return this.groupSessions.listGroupSessions(q.page, q.pageSize);
  }

  @Get('catalog/pending')
  listPendingCatalog(@Query() q: ListCatalogQuery) {
    return this.catalog.listPending(q.type, q.page, q.pageSize);
  }

  @Roles(staff_role.admin)
  @Post('catalog/:type/:id/approve')
  @HttpCode(200)
  approveCatalog(@Param('type') type: 'program' | 'course', @Param('id') id: string) {
    return this.catalog.approve(type, id);
  }

  @Roles(staff_role.admin)
  @Post('catalog/:type/:id/reject')
  @HttpCode(200)
  rejectCatalog(@Param('type') type: 'program' | 'course', @Param('id') id: string) {
    return this.catalog.reject(type, id);
  }

  @Roles(staff_role.admin)
  @Post('users/:id/ban')
  @HttpCode(200)
  ban(@CurrentStaff() staff: StaffContext, @Param('id') id: string, @Body() dto: BanDto) {
    return this.users.ban(staff.staffId, id, dto.reason);
  }

  @Roles(staff_role.admin)
  @Post('users/:id/unban')
  @HttpCode(200)
  unban(@CurrentStaff() staff: StaffContext, @Param('id') id: string) {
    return this.users.unban(staff.staffId, id);
  }

  // --- moderation queue (FR-9.3) ---

  @Get('reports')
  listReports(@Query() q: ListReportsQuery) {
    return this.moderation.listReports(q);
  }

  @Post('reports/:id/resolve')
  @HttpCode(200)
  resolveReport(@CurrentStaff() staff: StaffContext, @Param('id') id: string, @Body() dto: NoteDto) {
    return this.moderation.resolveReport(staff.staffId, id, dto.note);
  }

  @Post('reports/:id/strike')
  @HttpCode(200)
  issueStrike(@CurrentStaff() staff: StaffContext, @Param('id') id: string, @Body() dto: IssueStrikeDto) {
    return this.moderation.issueStrike(staff.staffId, id, dto.weight);
  }

  @Get('sessions/flagged')
  listFlagged(@Query() q: PaginationQuery) {
    return this.moderation.listFlaggedSessions(q);
  }

  @Post('sessions/:id/force-resolve')
  @HttpCode(200)
  forceResolve(@CurrentStaff() staff: StaffContext, @Param('id') id: string, @Body() dto: NoteDto) {
    return this.moderation.forceResolveSession(staff.staffId, id, dto.note);
  }

  // --- verification (FR-9.4) ---

  @Get('verifications')
  listVerifications(@Query() q: PaginationQuery) {
    return this.verification.listPending(q);
  }

  @Post('verifications/:tutorId/approve')
  @HttpCode(200)
  approveVerification(@CurrentStaff() staff: StaffContext, @Param('tutorId') tutorId: string) {
    return this.verification.approve(staff.staffId, tutorId);
  }

  @Post('verifications/:tutorId/reject')
  @HttpCode(200)
  rejectVerification(
    @CurrentStaff() staff: StaffContext,
    @Param('tutorId') tutorId: string,
    @Body() dto: RejectVerificationDto,
  ) {
    return this.verification.reject(staff.staffId, tutorId, dto.reason);
  }

  @Get('verification-documents/:id/content')
  async documentContent(@Param('id') id: string, @Res() res: Response) {
    const obj = await this.verification.getDocumentContent(id);
    res.set({
      'Content-Type': obj.contentType,
      'Content-Length': String(obj.body.length),
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.send(obj.body);
  }

  // --- subscriptions (FR-9.5) ---

  @Get('subscriptions')
  listSubscriptions(@Query() q: ListSubscriptionsQuery) {
    return this.subscriptions.listSubscriptions(q);
  }

  /** Move an account between tiers. Admin-only, like every other subscription mutation. */
  @Roles(staff_role.admin)
  @Post('subscriptions/:userId/plan')
  @HttpCode(200)
  setPlan(
    @CurrentStaff() staff: StaffContext,
    @Param('userId') userId: string,
    @Body() dto: SetPlanDto,
  ) {
    return this.subscriptions.setPlan(staff.staffId, userId, dto.plan);
  }

  @Roles(staff_role.admin)
  @Post('subscriptions/:tutorId/extend-trial')
  @HttpCode(200)
  extendTrial(
    @CurrentStaff() staff: StaffContext,
    @Param('tutorId') tutorId: string,
    @Body() dto: ExtendTrialDto,
  ) {
    return this.subscriptions.extendTrial(staff.staffId, tutorId, dto.days);
  }

  @Roles(staff_role.admin)
  @Post('subscriptions/:tutorId/comp')
  @HttpCode(200)
  comp(@CurrentStaff() staff: StaffContext, @Param('tutorId') tutorId: string, @Body() dto: CompDto) {
    return this.subscriptions.comp(staff.staffId, tutorId, dto.months);
  }

  @Roles(staff_role.admin)
  @Post('subscriptions/:tutorId/cancel')
  @HttpCode(200)
  cancelSubscription(@CurrentStaff() staff: StaffContext, @Param('tutorId') tutorId: string) {
    return this.subscriptions.cancel(staff.staffId, tutorId);
  }
}
