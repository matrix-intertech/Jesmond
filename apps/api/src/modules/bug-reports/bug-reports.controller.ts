import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  Request,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { OptionalJwtAuthGuard } from '../auth/guards/optional-jwt-auth.guard';
import { BugReportsService } from './bug-reports.service';
import { CreateBugReportDto } from './dto/create-bug-report.dto';

@Controller('bug-reports')
export class BugReportsController {
  constructor(private readonly bugReportsService: BugReportsService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(OptionalJwtAuthGuard)
  @UseInterceptors(
    FileInterceptor('attachment', {
      limits: { fileSize: 10 * 1024 * 1024 },
    }),
  )
  async submitBugReport(
    @Body() dto: CreateBugReportDto,
    @Request() req: any,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    const actor = req.user
      ? {
          id: req.user.id || req.user.userId || req.user.sub,
          role: req.user.role,
          organizationId: req.user.organizationId,
          email: req.user.email,
        }
      : null;

    return this.bugReportsService.createReport(dto, actor, file);
  }
}
