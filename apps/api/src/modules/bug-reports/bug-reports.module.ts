import {
  MiddlewareConsumer,
  Module,
  NestModule,
  RequestMethod,
} from '@nestjs/common';
import rateLimit from 'express-rate-limit';
import { PrismaModule } from '../prisma/prisma.module';
import { AdminModule } from '../admin/admin.module';
import { EmailModule } from '../email/email.module';
import { PropertiesModule } from '../properties/properties.module';
import { BugReportsService } from './bug-reports.service';
import { BugReportsController } from './bug-reports.controller';
import { AdminBugReportsController } from './admin-bug-reports.controller';

@Module({
  imports: [PrismaModule, AdminModule, EmailModule, PropertiesModule],
  controllers: [BugReportsController, AdminBugReportsController],
  providers: [BugReportsService],
  exports: [BugReportsService],
})
export class BugReportsModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer
      .apply(
        rateLimit({
          windowMs: 15 * 60 * 1000,
          max: 10,
          standardHeaders: true,
          legacyHeaders: false,
          message: {
            statusCode: 429,
            message:
              'Too many bug reports submitted from this IP. Please try again later.',
          },
        }),
      )
      .forRoutes({ path: 'bug-reports', method: RequestMethod.POST });
  }
}
