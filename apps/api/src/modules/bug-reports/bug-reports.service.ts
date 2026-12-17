import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  ActorType,
  BugReportCategory,
  BugReportStatus,
  Prisma,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { FeatureFlagService } from '../admin/feature-flag.service';
import { EmailService } from '../email/email.service';
import { EmailEvent } from '../email/constants/email.constants';
import { StorageService } from '../properties/core/storage.service';
import { CreateBugReportDto } from './dto/create-bug-report.dto';
import { ListBugReportsDto } from './dto/list-bug-reports.dto';
import { UpdateBugReportDto } from './dto/update-bug-report.dto';

export const BUG_REPORT_NOTIFICATION_RECIPIENTS = [
  'it.team@matrixonline.in',
  'support@matrixspaces.com',
] as const;

export interface BugReportActorContext {
  id?: string;
  role?: string;
  organizationId?: string;
  email?: string;
}

@Injectable()
export class BugReportsService {
  private readonly logger = new Logger(BugReportsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly featureFlagService: FeatureFlagService,
    private readonly emailService: EmailService,
    private readonly storageService: StorageService,
  ) {}

  private sanitizeText(value?: string | null): string | null {
    if (typeof value !== 'string') return null;
    const cleaned = value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
    return cleaned || null;
  }

  private sanitizeUrl(value?: string | null): string | null {
    const cleaned = this.sanitizeText(value);
    if (!cleaned) return null;
    // Strip query/hash fragments that might accidentally contain tokens
    try {
      const parsed = new URL(cleaned);
      return `${parsed.origin}${parsed.pathname}`.slice(0, 1000);
    } catch {
      return cleaned.split('?')[0].split('#')[0].slice(0, 1000);
    }
  }

  private formatCategoryLabel(category: BugReportCategory): string {
    const labels: Record<BugReportCategory, string> = {
      BUG_TECHNICAL: 'Bug / Technical Issue',
      UI_DESIGN: 'UI / Design Issue',
      PERFORMANCE: 'Performance Issue',
      LOGIN_AUTH: 'Login / Authentication Issue',
      PAYMENT_SUBSCRIPTION: 'Payment / Subscription Issue',
      FEATURE_REQUEST: 'Feature Request',
      OTHER: 'Other',
    };
    return labels[category] || category;
  }

  async createReport(
    dto: CreateBugReportDto,
    actor?: BugReportActorContext | null,
    file?: Express.Multer.File,
  ) {
    const title = this.sanitizeText(dto.title) ?? '';
    const description = this.sanitizeText(dto.description) ?? '';
    const pageUrl = this.sanitizeUrl(dto.pageUrl);
    const pageRoute = this.sanitizeText(dto.pageRoute)?.slice(0, 300) ?? null;
    const browserInfo = this.sanitizeText(dto.browserInfo)?.slice(0, 500) ?? null;
    const deviceInfo = this.sanitizeText(dto.deviceInfo)?.slice(0, 300) ?? null;

    let reporterUserId: string | null = actor?.id ?? null;
    let reporterRole: string | null = actor?.role ?? null;
    let organizationId: string | null = actor?.organizationId ?? null;
    let reporterEmail: string | null = this.sanitizeText(dto.reporterEmail);
    let reporterName: string | null = null;

    if (reporterUserId) {
      const user = await this.prisma.user.findUnique({
        where: { id: reporterUserId },
        select: {
          id: true,
          email: true,
          firstName: true,
          lastName: true,
          role: true,
        },
      });
      if (user) {
        reporterEmail = user.email;
        reporterName = [user.firstName, user.lastName].filter(Boolean).join(' ').trim() || null;
        reporterRole = reporterRole || user.role;
      } else {
        reporterUserId = null;
      }
    }

    // Duplicate-submission protection within a 2-minute window
    const duplicateCutoff = new Date(Date.now() - 2 * 60 * 1000);
    const existingDuplicate = await this.prisma.bugReport.findFirst({
      where: {
        title,
        description,
        createdAt: { gte: duplicateCutoff },
        ...(reporterUserId
          ? { reporterUserId }
          : reporterEmail
            ? { reporterEmail }
            : pageUrl
              ? { pageUrl }
              : {}),
      },
      select: { id: true },
    });

    if (existingDuplicate) {
      throw new ConflictException(
        'A matching bug report was already submitted moments ago.',
      );
    }

    const betaModeEnabled = await this.featureFlagService.isEnabled('BETA_MODE');
    const reportId = randomUUID();

    let attachmentMeta: {
      key: string;
      filename: string;
      mimeType: string;
      sizeBytes: number;
    } | null = null;

    if (file) {
      const uploaded = await this.storageService.uploadBugReportAttachment(
        reportId,
        file,
      );
      attachmentMeta = {
        key: uploaded.key,
        filename: this.sanitizeText(file.originalname)?.slice(0, 255) || 'attachment',
        mimeType: uploaded.mimeType,
        sizeBytes: uploaded.sizeBytes,
      };
    }

    const report = await this.prisma.bugReport.create({
      data: {
        id: reportId,
        title,
        description,
        category: dto.category,
        status: BugReportStatus.NEW,
        pageUrl,
        pageRoute,
        browserInfo,
        deviceInfo,
        betaModeEnabled,
        reporterUserId,
        reporterEmail,
        reporterName,
        organizationId,
        reporterRole,
        ...(attachmentMeta
          ? {
              attachmentKey: attachmentMeta.key,
              attachmentFilename: attachmentMeta.filename,
              attachmentMimeType: attachmentMeta.mimeType,
              attachmentSizeBytes: attachmentMeta.sizeBytes,
            }
          : {}),
      },
    });

    // Queue asynchronous email notifications without blocking HTTP response
    void this.dispatchReportNotifications(report).catch((err) => {
      this.logger.error(
        `Unexpected error dispatching bug report notifications for ${report.id}: ${err instanceof Error ? err.message : String(err)}`,
      );
    });

    return {
      id: report.id,
      status: report.status,
      betaModeEnabled: report.betaModeEnabled,
      createdAt: report.createdAt,
    };
  }

  private async dispatchReportNotifications(report: {
    id: string;
    title: string;
    description: string;
    category: BugReportCategory;
    reporterName: string | null;
    reporterEmail: string | null;
    organizationId: string | null;
    reporterRole: string | null;
    pageUrl: string | null;
    createdAt: Date;
    betaModeEnabled: boolean;
  }) {
    const appUrl = (process.env.APP_URL || 'https://jesmond.local').replace(/\/$/, '');
    const adminUrl = `${appUrl}/admin/bug-reports/${report.id}`;
    const reporterSummary =
      [report.reporterName, report.reporterEmail].filter(Boolean).join(' — ') ||
      'Anonymous visitor';
    const orgRoleSummary =
      [
        report.reporterRole ? `Role: ${report.reporterRole}` : null,
        report.organizationId ? `Org: ${report.organizationId}` : null,
      ]
        .filter(Boolean)
        .join(' | ') || 'N/A';

    const results = await Promise.allSettled(
      BUG_REPORT_NOTIFICATION_RECIPIENTS.map((recipient) =>
        this.emailService.sendEmail({
          event: EmailEvent.BUG_REPORT_SUBMITTED,
          recipient,
          relatedEntityId: report.id,
          idempotencyKey: `bug-report:${report.id}:${recipient}`,
          variables: {
            report_id: report.id,
            title: report.title,
            category: this.formatCategoryLabel(report.category),
            description: report.description,
            reporter_summary: reporterSummary,
            org_role_summary: orgRoleSummary,
            page_url: report.pageUrl || 'N/A',
            submitted_at: report.createdAt.toISOString(),
            beta_mode: report.betaModeEnabled ? 'Enabled' : 'Disabled',
            admin_url: adminUrl,
          },
          metadata: {
            bugReportId: report.id,
            category: report.category,
          },
        }),
      ),
    );

    results.forEach((res, idx) => {
      const recipient = BUG_REPORT_NOTIFICATION_RECIPIENTS[idx];
      if (res.status === 'rejected') {
        this.logger.error(
          `Failed to queue bug report email to ${recipient} for report ${report.id}: ${res.reason}`,
        );
      } else if (!res.value.success) {
        this.logger.error(
          `Bug report email to ${recipient} for report ${report.id} returned failure: ${res.value.error || 'unknown error'}`,
        );
      }
    });
  }

  async listReports(query: ListBugReportsDto) {
    const page = Math.max(Number(query.page) || 1, 1);
    const limit = Math.min(Math.max(Number(query.limit) || 20, 1), 100);
    const skip = (page - 1) * limit;

    const where: Prisma.BugReportWhereInput = {};

    const search = query.search?.trim();
    if (search) {
      where.OR = [
        { id: { contains: search, mode: 'insensitive' } },
        { title: { contains: search, mode: 'insensitive' } },
        { description: { contains: search, mode: 'insensitive' } },
        { reporterEmail: { contains: search, mode: 'insensitive' } },
        { reporterName: { contains: search, mode: 'insensitive' } },
      ];
    }

    if (query.status) {
      where.status = query.status;
    }

    if (query.category) {
      where.category = query.category;
    }

    if (query.dateFrom || query.dateTo) {
      where.createdAt = {};
      if (query.dateFrom) {
        where.createdAt.gte = new Date(query.dateFrom);
      }
      if (query.dateTo) {
        const end = new Date(query.dateTo);
        if (query.dateTo.length <= 10) {
          end.setUTCHours(23, 59, 59, 999);
        }
        where.createdAt.lte = end;
      }
    }

    const [reports, total] = await Promise.all([
      this.prisma.bugReport.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip,
        take: limit,
        select: {
          id: true,
          title: true,
          category: true,
          status: true,
          priority: true,
          betaModeEnabled: true,
          reporterUserId: true,
          reporterEmail: true,
          reporterName: true,
          reporterRole: true,
          organizationId: true,
          pageRoute: true,
          createdAt: true,
          updatedAt: true,
          resolvedAt: true,
        },
      }),
      this.prisma.bugReport.count({ where }),
    ]);

    return {
      data: reports,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.max(Math.ceil(total / limit), 1),
      },
    };
  }

  async getReportDetails(id: string) {
    const report = await this.prisma.bugReport.findUnique({
      where: { id },
    });

    if (!report) {
      throw new NotFoundException('Bug report not found');
    }

    const [attachmentUrl, auditHistory] = await Promise.all([
      report.attachmentKey
        ? this.storageService
            .getSignedDownloadUrl(report.attachmentKey)
            .catch(() => null)
        : Promise.resolve(null),
      this.prisma.auditLog.findMany({
        where: { resourceType: 'BugReport', resourceId: id },
        orderBy: { createdAt: 'desc' },
        take: 25,
        select: {
          id: true,
          actorId: true,
          action: true,
          changes: true,
          createdAt: true,
        },
      }),
    ]);

    return {
      ...report,
      attachmentUrl,
      auditHistory,
    };
  }

  async updateReport(id: string, dto: UpdateBugReportDto, adminId: string) {
    const existing = await this.prisma.bugReport.findUnique({
      where: { id },
    });

    if (!existing) {
      throw new NotFoundException('Bug report not found');
    }

    const nextStatus = dto.status ?? existing.status;
    let resolvedAt = existing.resolvedAt;
    if (dto.status) {
      if (
        dto.status === BugReportStatus.RESOLVED ||
        dto.status === BugReportStatus.CLOSED
      ) {
        resolvedAt = existing.resolvedAt ?? new Date();
      } else {
        resolvedAt = null;
      }
    }

    const nextInternalNotes =
      dto.internalNotes !== undefined
        ? this.sanitizeText(dto.internalNotes)
        : existing.internalNotes;

    const updated = await this.prisma.$transaction(async (tx) => {
      const record = await tx.bugReport.update({
        where: { id },
        data: {
          ...(dto.status !== undefined ? { status: nextStatus, resolvedAt } : {}),
          ...(dto.priority !== undefined ? { priority: dto.priority } : {}),
          ...(dto.internalNotes !== undefined
            ? { internalNotes: nextInternalNotes }
            : {}),
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: adminId,
          actorType: ActorType.USER,
          action: 'bug_report.update',
          resourceType: 'BugReport',
          resourceId: id,
          changes: {
            previousStatus: existing.status,
            newStatus: record.status,
            previousPriority: existing.priority,
            newPriority: record.priority,
            internalNotesUpdated: dto.internalNotes !== undefined,
          },
        },
      });

      return record;
    });

    return updated;
  }
}
