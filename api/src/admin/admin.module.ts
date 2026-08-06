import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { StaffAuthService } from './auth/staff-auth.service';
import { StaffAuthController } from './auth/staff-auth.controller';
import { StaffJwtGuard } from './auth/staff-jwt.guard';
import { RolesGuard } from './auth/roles.guard';
import { StaffBootstrapService } from './auth/staff-bootstrap.service';
import { AuditService } from './audit.service';
import { AdminController } from './admin.controller';
import { AdminUsersService } from './admin-users.service';
import { AdminModerationService } from './admin-moderation.service';
import { AdminVerificationService } from './admin-verification.service';
import { AdminSubscriptionsService } from './admin-subscriptions.service';
import { AdminDashboardService } from './admin-dashboard.service';
import { AdminGroupSessionsService } from './admin-group-sessions.service';
import { AdminCatalogService } from './admin-catalog.service';
import { StorageModule } from '../storage/storage.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { ReportsModule } from '../reports/reports.module';

/**
 * Internal admin/staff API. Self-contained auth (separate JWT secret + staff_user table),
 * role-scoped endpoints, and an admin_action audit trail. The responsive React admin app
 * consumes these under /api/admin.
 */
@Module({
  // ReportsModule for BanNoticeService — both manual ban paths here must raise the
  // same notice as the automatic threshold ban (URGENT_BUGS item 13).
  imports: [JwtModule.register({}), StorageModule, NotificationsModule, ReportsModule],
  controllers: [StaffAuthController, AdminController],
  providers: [
    StaffAuthService,
    StaffJwtGuard,
    RolesGuard,
    StaffBootstrapService,
    AuditService,
    AdminUsersService,
    AdminModerationService,
    AdminVerificationService,
    AdminSubscriptionsService,
    AdminDashboardService,
    AdminGroupSessionsService,
    AdminCatalogService,
  ],
})
export class AdminModule {}
