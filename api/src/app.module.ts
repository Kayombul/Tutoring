import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { PrismaModule } from './prisma/prisma.module';
import { HealthModule } from './health/health.module';
import { AuthModule } from './auth/auth.module';
import { AcademicsModule } from './academics/academics.module';
import { ProfilesModule } from './profiles/profiles.module';
import { TutorsModule } from './tutors/tutors.module';
import { BookingsModule } from './bookings/bookings.module';
import { ReviewsModule } from './reviews/reviews.module';
import { ReportsModule } from './reports/reports.module';
import { MessagesModule } from './messages/messages.module';
import { GroupSessionsModule } from './group-sessions/group-sessions.module';
import { TutoringRequestsModule } from './tutoring-requests/tutoring-requests.module';
import { SubscriptionsModule } from './subscriptions/subscriptions.module';
import { AdminModule } from './admin/admin.module';
import { AnalyticsModule } from './analytics/analytics.module';
import { DashboardModule } from './dashboard/dashboard.module';
import { UsersModule } from './users/users.module';
import { NotificationsModule } from './notifications/notifications.module';
import { MailModule } from './mail/mail.module';
import { GuidelinesModule } from './guidelines/guidelines.module';
import { GuidelinesGuard } from './guidelines/guidelines.guard';

@Module({
  imports: [
    // Single source of truth for env is the repo-root .env (shared with db/ tooling).
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['../.env'],
    }),
    ScheduleModule.forRoot(),
    PrismaModule,
    // Global, and listed before AuthModule because password reset resolves MAILER at
    // construction.
    MailModule,
    // Global, and before every feature module: GuidelinesGuard is registered as an
    // APP_GUARD below and resolves GuidelinesService from the root injector.
    GuidelinesModule,
    HealthModule,
    AuthModule,
    UsersModule,
    AcademicsModule,
    ProfilesModule,
    TutorsModule,
    AnalyticsModule,
    BookingsModule,
    ReviewsModule,
    ReportsModule,
    MessagesModule,
    GroupSessionsModule,
    TutoringRequestsModule,
    NotificationsModule,
    SubscriptionsModule,
    AdminModule,
    DashboardModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    {
      // Applied globally so the gate is deny-by-default: a controller written next month
      // is covered without anyone remembering to cover it. Opting out requires the
      // explicit @AllowWithoutGuidelines() marker (URGENT_BUGS item 12, "there must be no
      // way around the gate").
      //
      // Ordering note: this runs AFTER each route's own JwtAuthGuard, because that guard
      // is bound at the controller and controller-scoped guards execute before globals in
      // Nest's pipeline... which is the opposite of what is needed. It works regardless
      // because the guard reads request.user and treats its absence as "nothing to gate" —
      // an unauthenticated request is JwtAuthGuard's problem, not this guard's.
      provide: APP_GUARD,
      useClass: GuidelinesGuard,
    },
  ],
})
export class AppModule {}
