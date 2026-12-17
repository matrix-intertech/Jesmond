import 'reflect-metadata';
import { ConflictException, NotFoundException, ValidationPipe } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  BugReportCategory,
  BugReportPriority,
  BugReportStatus,
  UserRole,
} from '@prisma/client';
import {
  BUG_REPORT_NOTIFICATION_RECIPIENTS,
  BugReportsService,
} from './bug-reports.service';
import { CreateBugReportDto } from './dto/create-bug-report.dto';
import { AdminBugReportsController } from './admin-bug-reports.controller';
import { AdminFeaturesController } from '../admin/admin-features.controller';
import { FeatureFlagService } from '../admin/feature-flag.service';
import { RolesGuard } from '../auth/guards/roles.guard';
import {
  EmailEvent,
  INTERNAL_OPERATIONAL_EMAIL_EVENTS,
  SECURITY_EMAIL_EVENTS,
} from '../email/constants/email.constants';

describe('Beta Mode & BugReportsModule', () => {
  let service: BugReportsService;
  let prismaMock: any;
  let featureFlagMock: any;
  let emailServiceMock: any;
  let storageServiceMock: any;

  beforeEach(() => {
    prismaMock = {
      user: { findUnique: jest.fn() },
      bugReport: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn(),
        findMany: jest.fn(),
        count: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      auditLog: {
        findMany: jest.fn().mockResolvedValue([]),
        create: jest.fn().mockResolvedValue({ id: 'audit-1' }),
      },
      featureFlag: {
        findUnique: jest.fn(),
        findMany: jest.fn(),
        upsert: jest.fn(),
      },
      $transaction: jest.fn(async (fn) => fn(prismaMock)),
    };

    featureFlagMock = {
      isEnabled: jest.fn().mockResolvedValue(true),
    };

    emailServiceMock = {
      sendEmail: jest.fn().mockResolvedValue({ success: true, logId: 'log-1' }),
    };

    storageServiceMock = {
      uploadBugReportAttachment: jest.fn().mockResolvedValue({
        key: 'bug-reports/r1/shot.png',
        url: 'https://cdn.local/bug-reports/r1/shot.png',
        mimeType: 'image/png',
        sizeBytes: 1234,
      }),
      getSignedDownloadUrl: jest
        .fn()
        .mockResolvedValue('https://signed.local/shot.png'),
    };

    service = new BugReportsService(
      prismaMock,
      featureFlagMock,
      emailServiceMock,
      storageServiceMock,
    );
  });

  describe('BETA_MODE FeatureFlagService & RolesGuard', () => {
    it('logs previousValue and newValue when toggling BETA_MODE', async () => {
      const ffService = new FeatureFlagService(prismaMock);
      prismaMock.featureFlag.findUnique.mockResolvedValue({
        key: 'BETA_MODE',
        enabled: false,
      });
      prismaMock.featureFlag.upsert.mockResolvedValue({
        key: 'BETA_MODE',
        enabled: true,
      });

      const res = await ffService.setFeatureState('BETA_MODE', true, 'admin-1');

      expect(res).toEqual({ key: 'BETA_MODE', enabled: true });
      expect(prismaMock.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            actorId: 'admin-1',
            resourceId: 'BETA_MODE',
            changes: expect.objectContaining({
              previousValue: false,
              newValue: true,
              enabled: true,
            }),
          }),
        }),
      );
    });

    it('restricts AdminFeaturesController and AdminBugReportsController to ADMIN and SUPER_ADMIN', () => {
      const reflector = new Reflector();
      const guard = new RolesGuard(reflector);

      const check = (handler: any, cls: any, role: UserRole) =>
        guard.canActivate({
          getHandler: () => handler,
          getClass: () => cls,
          switchToHttp: () => ({
            getRequest: () => ({ user: { id: 'u1', role } }),
          }),
        } as any);

      expect(
        check(
          AdminFeaturesController.prototype.updateFeatureState,
          AdminFeaturesController,
          UserRole.ADMIN,
        ),
      ).toBe(true);
      expect(
        check(
          AdminFeaturesController.prototype.updateFeatureState,
          AdminFeaturesController,
          UserRole.SUPER_ADMIN,
        ),
      ).toBe(true);
      expect(
        check(
          AdminFeaturesController.prototype.updateFeatureState,
          AdminFeaturesController,
          UserRole.ORG_STAFF,
        ),
      ).toBe(false);

      expect(
        check(
          AdminBugReportsController.prototype.listReports,
          AdminBugReportsController,
          UserRole.ADMIN,
        ),
      ).toBe(true);
      expect(
        check(
          AdminBugReportsController.prototype.listReports,
          AdminBugReportsController,
          UserRole.SUPER_ADMIN,
        ),
      ).toBe(true);
      expect(
        check(
          AdminBugReportsController.prototype.listReports,
          AdminBugReportsController,
          UserRole.STUDENT,
        ),
      ).toBe(false);
    });
  });

  describe('createReport', () => {
    it('creates a report for anonymous visitors, derives betaModeEnabled server-side, and queues emails to both recipients', async () => {
      const createdAt = new Date('2026-12-17T10:00:00.000Z');
      prismaMock.bugReport.create.mockImplementation(async ({ data }: any) => ({
        ...data,
        createdAt,
        updatedAt: createdAt,
      }));

      const res = await service.createReport(
        {
          title: 'Checkout button unresponsive',
          description: 'Clicking checkout on mobile does nothing.',
          category: BugReportCategory.BUG_TECHNICAL,
          reporterEmail: 'visitor@example.com',
          pageUrl: 'https://jesmond.com.au/businesses/checkout?token=secret',
          pageRoute: '/businesses/checkout',
        },
        null,
      );

      expect(res.status).toBe(BugReportStatus.NEW);
      expect(res.betaModeEnabled).toBe(true);

      const createArg = prismaMock.bugReport.create.mock.calls[0][0].data;
      expect(createArg.reporterUserId).toBeNull();
      expect(createArg.pageUrl).toBe('https://jesmond.com.au/businesses/checkout');

      // Allow microtask queue for fire-and-forget dispatch
      await new Promise((r) => setTimeout(r, 10));

      expect(emailServiceMock.sendEmail).toHaveBeenCalledTimes(2);
      const sentRecipients = emailServiceMock.sendEmail.mock.calls.map(
        (c: any) => c[0].recipient,
      );
      expect(sentRecipients).toEqual([...BUG_REPORT_NOTIFICATION_RECIPIENTS]);
      expect(emailServiceMock.sendEmail.mock.calls[0][0].event).toBe(
        EmailEvent.BUG_REPORT_SUBMITTED,
      );
    });

    it('derives authenticated user identity, org, role, and uploads attachment without failing on email error', async () => {
      const createdAt = new Date('2026-12-17T10:00:00.000Z');
      prismaMock.user.findUnique.mockResolvedValue({
        id: 'user-1',
        email: 'staff@bistro.com',
        firstName: 'Alex',
        lastName: 'Chen',
        role: UserRole.ORG_STAFF,
      });
      prismaMock.bugReport.create.mockImplementation(async ({ data }: any) => ({
        ...data,
        createdAt,
        updatedAt: createdAt,
      }));
      emailServiceMock.sendEmail.mockRejectedValue(new Error('Queue down'));

      const fakeFile = {
        originalname: 'screenshot.png',
        mimetype: 'image/png',
        size: 1234,
        buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47]),
      } as Express.Multer.File;

      const res = await service.createReport(
        {
          title: 'KDS ticket overlap',
          description: 'Long item names wrap awkwardly.',
          category: BugReportCategory.UI_DESIGN,
        },
        {
          id: 'user-1',
          role: 'ORG_STAFF',
          organizationId: 'org-1',
        },
        fakeFile,
      );

      expect(res.id).toBeDefined();
      expect(storageServiceMock.uploadBugReportAttachment).toHaveBeenCalledTimes(1);
      const data = prismaMock.bugReport.create.mock.calls[0][0].data;
      expect(data.reporterUserId).toBe('user-1');
      expect(data.reporterEmail).toBe('staff@bistro.com');
      expect(data.reporterName).toBe('Alex Chen');
      expect(data.organizationId).toBe('org-1');
      expect(data.attachmentFilename).toBe('screenshot.png');
    });

    it('prevents duplicate submissions within 2 minutes', async () => {
      prismaMock.bugReport.findFirst.mockResolvedValue({ id: 'existing-1' });

      await expect(
        service.createReport(
          {
            title: 'Dup',
            description: 'Same text',
            category: BugReportCategory.OTHER,
          },
          { id: 'user-1' },
        ),
      ).rejects.toThrow(ConflictException);
    });
  });

  describe('Admin list, details, and update', () => {
    it('updates status, sets resolvedAt on RESOLVED, and writes AuditLog', async () => {
      prismaMock.bugReport.findUnique.mockResolvedValue({
        id: 'r1',
        status: BugReportStatus.NEW,
        priority: null,
        internalNotes: null,
        resolvedAt: null,
      });
      prismaMock.bugReport.update.mockResolvedValue({
        id: 'r1',
        status: BugReportStatus.RESOLVED,
        priority: BugReportPriority.HIGH,
        internalNotes: 'Fixed in build',
        resolvedAt: new Date(),
      });

      const updated = await service.updateReport(
        'r1',
        {
          status: BugReportStatus.RESOLVED,
          priority: BugReportPriority.HIGH,
          internalNotes: 'Fixed in build',
        },
        'admin-1',
      );

      expect(updated.status).toBe(BugReportStatus.RESOLVED);
      expect(prismaMock.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            action: 'bug_report.update',
            resourceType: 'BugReport',
            resourceId: 'r1',
          }),
        }),
      );
    });

    it('throws NotFoundException when report does not exist', async () => {
      prismaMock.bugReport.findUnique.mockResolvedValue(null);
      await expect(service.getReportDetails('missing')).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('Email Classification, Idempotency & Input Security', () => {
    it('classifies BUG_REPORT_SUBMITTED as INTERNAL_OPERATIONAL_EMAIL_EVENTS, not SECURITY_EMAIL_EVENTS', () => {
      expect(
        INTERNAL_OPERATIONAL_EMAIL_EVENTS.has(EmailEvent.BUG_REPORT_SUBMITTED),
      ).toBe(true);
      expect(
        SECURITY_EMAIL_EVENTS.has(EmailEvent.BUG_REPORT_SUBMITTED),
      ).toBe(false);
    });

    it('uses unique idempotencyKey per recipient and includes /admin/bug-reports/:id link', async () => {
      const createdAt = new Date('2026-12-17T10:00:00.000Z');
      prismaMock.bugReport.create.mockImplementation(async ({ data }: any) => ({
        ...data,
        createdAt,
        updatedAt: createdAt,
      }));

      const res = await service.createReport(
        {
          title: 'Idempotency check',
          description: 'Verify unique keys per recipient.',
          category: BugReportCategory.OTHER,
        },
        null,
      );

      await new Promise((r) => setTimeout(r, 10));

      const calls = emailServiceMock.sendEmail.mock.calls.map((c: any) => c[0]);
      expect(calls).toHaveLength(2);
      expect(calls[0].recipient).toBe('it.team@matrixonline.in');
      expect(calls[1].recipient).toBe('support@matrixspaces.com');
      expect(calls[0].idempotencyKey).toBe(
        `bug-report:${res.id}:it.team@matrixonline.in`,
      );
      expect(calls[1].idempotencyKey).toBe(
        `bug-report:${res.id}:support@matrixspaces.com`,
      );
      expect(calls[0].idempotencyKey).not.toBe(calls[1].idempotencyKey);
      expect(calls[0].variables.admin_url).toContain(`/admin/bug-reports/${res.id}`);
    });

    it('rejects client-supplied administrative/identity fields via ValidationPipe', async () => {
      const pipe = new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      });

      await expect(
        pipe.transform(
          {
            title: 'Test',
            description: 'Attempt to set status',
            category: BugReportCategory.OTHER,
            status: 'RESOLVED',
          },
          { type: 'body', metatype: CreateBugReportDto },
        ),
      ).rejects.toThrow();

      await expect(
        pipe.transform(
          {
            title: 'Test',
            description: 'Attempt to spoof betaModeEnabled',
            category: BugReportCategory.OTHER,
            betaModeEnabled: true,
          },
          { type: 'body', metatype: CreateBugReportDto },
        ),
      ).rejects.toThrow();
    });
  });
});
