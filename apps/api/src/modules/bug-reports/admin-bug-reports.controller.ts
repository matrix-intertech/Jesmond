import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { BugReportsService } from './bug-reports.service';
import { ListBugReportsDto } from './dto/list-bug-reports.dto';
import { UpdateBugReportDto } from './dto/update-bug-report.dto';

@Controller('admin/bug-reports')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class AdminBugReportsController {
  constructor(private readonly bugReportsService: BugReportsService) {}

  @Get()
  async listReports(@Query() query: ListBugReportsDto) {
    return this.bugReportsService.listReports(query);
  }

  @Get(':id')
  async getReportDetails(@Param('id', ParseUUIDPipe) id: string) {
    return this.bugReportsService.getReportDetails(id);
  }

  @Patch(':id')
  async updateReport(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateBugReportDto,
    @Request() req: any,
  ) {
    const adminId = req.user?.id || req.user?.userId || req.user?.sub || 'ADMIN';
    return this.bugReportsService.updateReport(id, dto, adminId);
  }
}
