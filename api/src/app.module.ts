import { Module } from '@nestjs/common';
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
  providers: [AppService],
})
export class AppModule {}
