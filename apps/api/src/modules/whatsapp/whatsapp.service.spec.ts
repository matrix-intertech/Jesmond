import { Test, TestingModule } from '@nestjs/testing';
import { WhatsAppService } from './whatsapp.service';
import { PrismaService } from '../prisma/prisma.service';
import { Msg91Provider } from './providers/msg91.provider';
import { WhatsAppTemplateService } from './services/whatsapp-template.service';
import { WhatsAppLogService } from './services/whatsapp-log.service';
import {
  WHATSAPP_JOB_NAME,
  WHATSAPP_QUEUE_NAME,
  APPOINTMENT_WHATSAPP_QUEUE_NAME,
  WhatsAppEvent,
  WhatsAppTemplateStatus,
} from './constants/whatsapp.constants';
import { WhatsAppNotificationStatus } from '@prisma/client';
import { getQueueToken } from '@nestjs/bullmq';

describe('WhatsAppService', () => {
  let service: WhatsAppService;
  let prisma: PrismaService;
  let msg91Provider: Msg91Provider;
  let templateService: WhatsAppTemplateService;
  let logService: WhatsAppLogService;
  let queueMock: any;
  let appointmentQueueMock: any;

  const mockApprovedTemplate = {
    event: WhatsAppEvent.AUTH_REGISTER_OTP,
    templateName: 'jesmond_auth_register_otp',
    status: WhatsAppTemplateStatus.APPROVED,
    language: 'en',
    requiredVariables: ['otp'],
    description: 'Registration OTP',
  };

  const mockPendingTemplate = {
    event: WhatsAppEvent.ORDER_CONFIRMED,
    templateName: 'jesmond_order_confirmed',
    status: WhatsAppTemplateStatus.PENDING_APPROVAL,
    language: 'en',
    requiredVariables: ['order_number', 'customer_name'],
    description: 'Order confirmed',
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    queueMock = {
      add: jest.fn().mockResolvedValue({ id: 'job-1' }),
    };
    appointmentQueueMock = {
      add: jest.fn().mockResolvedValue({ id: 'appointment-job-1' }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        WhatsAppService,
        {
          provide: PrismaService,
          useValue: {
            $executeRaw: jest.fn(),
            $transaction: jest.fn((callback: (tx: PrismaService) => Promise<unknown>) => callback(prisma)),
            appointment: { findUnique: jest.fn() },
            whatsAppNotificationLog: {
              findUnique: jest.fn().mockResolvedValue(null),
              updateMany: jest.fn(),
              update: jest.fn(),
            },
            notificationDelivery: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
            user: {
              findUnique: jest.fn(),
            },
          },
        },
        {
          provide: Msg91Provider,
          useValue: {
            normalizePhoneNumber: jest.fn((phone: string) => {
              if (phone === '0412345678' || phone === '+61412345678') {
                return { normalized: '61412345678', isValid: true };
              }
              if (phone === 'invalid') {
                return { normalized: '', isValid: false, reason: 'Invalid format' };
              }
              return { normalized: phone.replace(/\D/g, ''), isValid: true };
            }),
            sendTemplateMessage: jest.fn(),
          },
        },
        {
          provide: WhatsAppTemplateService,
          useValue: {
            getTemplate: jest.fn(),
            validateVariables: jest.fn(),
            formatComponents: jest.fn(),
          },
        },
        {
          provide: WhatsAppLogService,
          useValue: {
            createLog: jest.fn(),
            updateSuccess: jest.fn(),
            updateFailure: jest.fn(),
            findByIdempotencyKey: jest.fn(),
          },
        },
        {
          provide: getQueueToken(WHATSAPP_QUEUE_NAME),
          useValue: queueMock,
        },
        {
          provide: getQueueToken(APPOINTMENT_WHATSAPP_QUEUE_NAME),
          useValue: appointmentQueueMock,
        },
      ],
    }).compile();

    service = module.get<WhatsAppService>(WhatsAppService);
    prisma = module.get<PrismaService>(PrismaService);
    msg91Provider = module.get<Msg91Provider>(Msg91Provider);
    templateService = module.get<WhatsAppTemplateService>(WhatsAppTemplateService);
    logService = module.get<WhatsAppLogService>(WhatsAppLogService);
  });

  describe('User Consent & Opt-Out', () => {
    it('should skip sending and return SKIPPED when user has whatsappNotifications=false', async () => {
      (prisma.user.findUnique as jest.Mock).mockResolvedValue({
        whatsappNotifications: false,
      });

      const result = await service.sendNotification({
        event: WhatsAppEvent.AUTH_REGISTER_OTP,
        recipient: '0412345678',
        userId: 'usr-opted-out',
        variables: { otp: '123456' },
      });

      expect(result.success).toBe(false);
      expect(result.status).toBe('SKIPPED');
      expect(result.skippedReason).toBe('USER_OPTED_OUT');
      expect(msg91Provider.sendTemplateMessage).not.toHaveBeenCalled();
    });

    it('should allow sending when user has whatsappNotifications=true', async () => {
      (prisma.user.findUnique as jest.Mock).mockResolvedValue({
        whatsappNotifications: true,
      });
      (templateService.getTemplate as jest.Mock).mockReturnValue(
        mockApprovedTemplate,
      );
      (templateService.validateVariables as jest.Mock).mockReturnValue({
        isValid: true,
        missing: [],
      });
      (templateService.formatComponents as jest.Mock).mockReturnValue({
        body_1: { type: 'text', value: '123456' },
      });
      (logService.createLog as jest.Mock).mockResolvedValue({ id: 'log-1' });
      (msg91Provider.sendTemplateMessage as jest.Mock).mockResolvedValue({
        success: true,
        messageId: 'msg-123',
      });

      const result = await service.sendNotification({
        event: WhatsAppEvent.AUTH_REGISTER_OTP,
        recipient: '0412345678',
        userId: 'usr-consented',
        variables: { otp: '123456' },
      });

      expect(result.success).toBe(true);
      expect(result.status).toBe(WhatsAppNotificationStatus.SENT);
      expect(msg91Provider.sendTemplateMessage).toHaveBeenCalled();
    });
  });

  describe('Idempotency Behavior', () => {
    it('should not resend when an existing SENT log matches the idempotencyKey', async () => {
      (logService.findByIdempotencyKey as jest.Mock).mockResolvedValue({
        id: 'log-existing-1',
        status: WhatsAppNotificationStatus.SENT,
        providerMessageId: 'msg-prev-77',
      });

      const result = await service.sendNotification({
        event: WhatsAppEvent.AUTH_REGISTER_OTP,
        recipient: '0412345678',
        idempotencyKey: 'idem-auth-otp-123',
        variables: { otp: '123456' },
      });

      expect(result.success).toBe(true);
      expect(result.logId).toBe('log-existing-1');
      expect(result.providerMessageId).toBe('msg-prev-77');
      expect(msg91Provider.sendTemplateMessage).not.toHaveBeenCalled();
    });
  });

  describe('Template Approval Enforcement', () => {
    it('should NEVER send using an unapproved/pending template and mark log as FAILED', async () => {
      (templateService.getTemplate as jest.Mock).mockReturnValue(
        mockPendingTemplate,
      );
      (logService.createLog as jest.Mock).mockResolvedValue({ id: 'log-failed-tpl' });

      const result = await service.sendNotification({
        event: WhatsAppEvent.ORDER_CONFIRMED,
        recipient: '0412345678',
        variables: { order_number: 'ORD-1', customer_name: 'John' },
      });

      expect(result.success).toBe(false);
      expect(result.status).toBe(WhatsAppNotificationStatus.FAILED);
      expect(result.error).toContain('is not approved');
      expect(logService.updateFailure).toHaveBeenCalledWith(
        'log-failed-tpl',
        expect.stringContaining('is not approved'),
        false,
        true,
      );
      expect(msg91Provider.sendTemplateMessage).not.toHaveBeenCalled();
    });

    it('should handle missing template definition cleanly', async () => {
      (templateService.getTemplate as jest.Mock).mockReturnValue(null);
      (logService.createLog as jest.Mock).mockResolvedValue({ id: 'log-missing-tpl' });

      const result = await service.sendNotification({
        event: 'UNKNOWN_EVENT' as any,
        recipient: '0412345678',
      });

      expect(result.success).toBe(false);
      expect(result.status).toBe(WhatsAppNotificationStatus.FAILED);
      expect(result.error).toContain('No template definition found');
      expect(msg91Provider.sendTemplateMessage).not.toHaveBeenCalled();
    });
  });

  describe('Variable & Phone Validation', () => {
    it('should reject dispatch if required variables are missing', async () => {
      (templateService.getTemplate as jest.Mock).mockReturnValue(
        mockApprovedTemplate,
      );
      (templateService.validateVariables as jest.Mock).mockReturnValue({
        isValid: false,
        missing: ['otp'],
      });
      (logService.createLog as jest.Mock).mockResolvedValue({ id: 'log-var-fail' });

      const result = await service.sendNotification({
        event: WhatsAppEvent.AUTH_REGISTER_OTP,
        recipient: '0412345678',
        variables: {},
      });

      expect(result.success).toBe(false);
      expect(result.error).toContain('Missing required variables');
      expect(msg91Provider.sendTemplateMessage).not.toHaveBeenCalled();
    });

    it('should reject dispatch if recipient phone number is invalid', async () => {
      (templateService.getTemplate as jest.Mock).mockReturnValue(
        mockApprovedTemplate,
      );
      (templateService.validateVariables as jest.Mock).mockReturnValue({
        isValid: true,
        missing: [],
      });
      (logService.createLog as jest.Mock).mockResolvedValue({ id: 'log-phone-fail' });

      const result = await service.sendNotification({
        event: WhatsAppEvent.AUTH_REGISTER_OTP,
        recipient: 'invalid',
        variables: { otp: '123456' },
      });

      expect(result.success).toBe(false);
      expect(result.error).toContain('Invalid format');
      expect(msg91Provider.sendTemplateMessage).not.toHaveBeenCalled();
    });
  });

  describe('Success & Provider Error Dispatch', () => {
    beforeEach(() => {
      (templateService.getTemplate as jest.Mock).mockReturnValue(
        mockApprovedTemplate,
      );
      (templateService.validateVariables as jest.Mock).mockReturnValue({
        isValid: true,
        missing: [],
      });
      (templateService.formatComponents as jest.Mock).mockReturnValue({
        body_1: { type: 'text', value: '654321' },
      });
      (logService.createLog as jest.Mock).mockResolvedValue({ id: 'log-dispatch' });
    });

    it('should log success when provider dispatches successfully', async () => {
      (msg91Provider.sendTemplateMessage as jest.Mock).mockResolvedValue({
        success: true,
        messageId: 'msg-9900',
      });

      const result = await service.sendNotification({
        event: WhatsAppEvent.AUTH_REGISTER_OTP,
        recipient: '0412345678',
        variables: { otp: '654321' },
      });

      expect(result.success).toBe(true);
      expect(result.status).toBe(WhatsAppNotificationStatus.SENT);
      expect(result.providerMessageId).toBe('msg-9900');
      expect(logService.updateSuccess).toHaveBeenCalledWith(
        'log-dispatch',
        'msg-9900',
      );
    });

    it('should record failure and return error when provider fails', async () => {
      (msg91Provider.sendTemplateMessage as jest.Mock).mockResolvedValue({
        success: false,
        error: 'MSG91 HTTP 500: Internal Server Error',
      });

      const result = await service.sendNotification({
        event: WhatsAppEvent.AUTH_REGISTER_OTP,
        recipient: '0412345678',
        variables: { otp: '654321' },
      });

      expect(result.success).toBe(false);
      expect(result.status).toBe(WhatsAppNotificationStatus.FAILED);
      expect(result.error).toContain('Internal Server Error');
      expect(logService.updateFailure).toHaveBeenCalledWith(
        'log-dispatch',
        'MSG91 HTTP 500: Internal Server Error',
        false,
        true,
      );
    });
  });

  describe('Asynchronous Queue Dispatch (sendNotificationAsync)', () => {
    it('should enqueue job to BullMQ queue and create QUEUED log', async () => {
      (templateService.getTemplate as jest.Mock).mockReturnValue(
        mockApprovedTemplate,
      );
      (logService.createLog as jest.Mock).mockResolvedValue({ id: 'log-queue-1' });

      const result = await service.sendNotificationAsync({
        event: WhatsAppEvent.AUTH_REGISTER_OTP,
        recipient: '0412345678',
        variables: { otp: '112233' },
        idempotencyKey: 'idem-queue-1',
      });

      expect(result.success).toBe(true);
      expect(result.status).toBe(WhatsAppNotificationStatus.QUEUED);
      expect(result.logId).toBe('log-queue-1');
      expect(queueMock.add).toHaveBeenCalledWith(
        WHATSAPP_JOB_NAME,
        expect.objectContaining({
          event: WhatsAppEvent.AUTH_REGISTER_OTP,
          recipient: '0412345678',
          logId: 'log-queue-1',
        }),
        expect.objectContaining({
          jobId: 'idem-queue-1',
          attempts: 3,
        }),
      );
    });
  });

  describe('Worker Execution & Retry Handling (executeDelivery)', () => {
    it('should update log with attempt count and throw on retryable provider failure', async () => {
      (templateService.getTemplate as jest.Mock).mockReturnValue(
        mockApprovedTemplate,
      );
      (templateService.validateVariables as jest.Mock).mockReturnValue({
        isValid: true,
        missing: [],
      });
      (templateService.formatComponents as jest.Mock).mockReturnValue({});
      (msg91Provider.sendTemplateMessage as jest.Mock).mockResolvedValue({
        success: false,
        error: 'Network glitch',
      });

      await expect(
        service.executeDelivery(
          {
            event: WhatsAppEvent.AUTH_REGISTER_OTP,
            recipient: '0412345678',
            variables: { otp: '123' },
            logId: 'log-worker-1',
          },
          1, // attempt 1
        ),
      ).rejects.toThrow('Network glitch');

      expect(logService.updateFailure).toHaveBeenCalledWith(
        'log-worker-1',
        'Network glitch',
        true,
        false, // not final failure on attempt 1
      );
    });

    it('should mark as final failure when attempts reach 3', async () => {
      (templateService.getTemplate as jest.Mock).mockReturnValue(
        mockApprovedTemplate,
      );
      (templateService.validateVariables as jest.Mock).mockReturnValue({
        isValid: true,
        missing: [],
      });
      (templateService.formatComponents as jest.Mock).mockReturnValue({});
      (msg91Provider.sendTemplateMessage as jest.Mock).mockResolvedValue({
        success: false,
        error: 'Final timeout',
      });

      await expect(
        service.executeDelivery(
          {
            event: WhatsAppEvent.AUTH_REGISTER_OTP,
            recipient: '0412345678',
            variables: { otp: '123' },
            logId: 'log-worker-1',
          },
          3, // attempt 3
        ),
      ).rejects.toThrow('Final timeout');

      expect(logService.updateFailure).toHaveBeenCalledWith(
        'log-worker-1',
        'Final timeout',
        true,
        true, // final failure on attempt 3
      );
    });
  });
  describe('versioned appointment reminders', () => {
    const options = {
      event: WhatsAppEvent.APPOINTMENT_REMINDER,
      recipient: '0412345678',
      userId: 'customer',
      relatedEntityId: 'appointment',
      delayMs: 30000,
      idempotencyKey: 'reminder_cust_appointment_v2',
      appointmentReminder: { appointmentId: 'appointment', scheduleVersion: 2 },
      notificationDeliveryId: 'delivery-1',
      logId: 'reminder-log',
    };

    beforeEach(() => {
      (templateService.getTemplate as jest.Mock).mockReturnValue(mockApprovedTemplate);
      (templateService.validateVariables as jest.Mock).mockReturnValue({ isValid: true });
      (templateService.formatComponents as jest.Mock).mockReturnValue([]);
      (prisma.user.findUnique as jest.Mock).mockResolvedValue({ whatsappNotifications: true });
      (prisma.whatsAppNotificationLog.updateMany as jest.Mock).mockResolvedValue({ count: 1 });
    });

    it('reports queue outage and never falls back to an immediate provider send', async () => {
      (logService.createLog as jest.Mock).mockResolvedValue({ id: options.logId });
      (logService.findByIdempotencyKey as jest.Mock).mockResolvedValue(null);
      (appointmentQueueMock.add as jest.Mock).mockRejectedValueOnce(new Error('Queue offline'));
      const result = await service.sendNotificationAsync(options);
      expect(result).toMatchObject({ success: false, skippedReason: 'APPOINTMENT_QUEUE_UNAVAILABLE' });
      expect(msg91Provider.sendTemplateMessage).not.toHaveBeenCalled();
    });

    it('routes appointment events exclusively to the appointment queue', async () => {
      (logService.createLog as jest.Mock).mockResolvedValue({ id: options.logId });
      (logService.findByIdempotencyKey as jest.Mock).mockResolvedValue(null);
      const result = await service.sendNotificationAsync(options);
      expect(result.success).toBe(true);
      expect(appointmentQueueMock.add).toHaveBeenCalledWith(
        WHATSAPP_JOB_NAME,
        expect.anything(),
        expect.objectContaining({ jobId: options.idempotencyKey }),
      );
      expect(queueMock.add).not.toHaveBeenCalled();
    });

    it('discards pre-cutover and obsolete appointment jobs', async () => {
      (prisma.appointment.findUnique as jest.Mock).mockResolvedValue(null);
      await expect(service.executeDelivery({ ...options, appointmentReminder: undefined }, 1, 'appointment'))
        .resolves.toMatchObject({ skippedReason: 'UNVERSIONED_REMINDER' });
      await expect(service.executeDelivery({
        ...options,
        appointmentReminder: { ...options.appointmentReminder, scheduleVersion: NaN },
      }, 1, 'appointment')).resolves.toMatchObject({ skippedReason: 'UNVERSIONED_REMINDER' });
      await expect(service.executeDelivery(options, 1, 'appointment'))
        .resolves.toMatchObject({ skippedReason: 'REMINDER_NO_LONGER_CURRENT' });
      expect(prisma.appointment.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'appointment' } }));
      expect(msg91Provider.sendTemplateMessage).not.toHaveBeenCalled();
    });

    it('claims one send across competing workers', async () => {
      (prisma.appointment.findUnique as jest.Mock).mockResolvedValue({ id: 'appointment', status: 'CONFIRMED', scheduleVersion: 2, deletedAt: null, customer: { id: 'customer', phone: '0412345678', countryCode: '' }, staff: null });
      (prisma.whatsAppNotificationLog.updateMany as jest.Mock)
        .mockResolvedValue({ count: 1 });
      (prisma.notificationDelivery.updateMany as jest.Mock)
        .mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
      (msg91Provider.sendTemplateMessage as jest.Mock).mockResolvedValue({ success: true });
      const results = await Promise.all([service.executeDelivery(options, 1, 'appointment'), service.executeDelivery(options, 1, 'appointment')]);
      expect(results.some((result) => result.skippedReason === 'REMINDER_ALREADY_CLAIMED')).toBe(true);
      expect(msg91Provider.sendTemplateMessage).toHaveBeenCalledTimes(1);
    });

    it('retries an explicit rate limit and quarantines an unknown provider outcome', async () => {
      (prisma.appointment.findUnique as jest.Mock).mockResolvedValue({ id: 'appointment', status: 'CONFIRMED', scheduleVersion: 2, deletedAt: null, customer: { id: 'customer', phone: '0412345678', countryCode: '' }, staff: null });
      (prisma.whatsAppNotificationLog.updateMany as jest.Mock).mockResolvedValue({ count: 1 });
      (msg91Provider.sendTemplateMessage as jest.Mock)
        .mockResolvedValueOnce({ success: false, statusCode: 429, error: 'Rate limit' })
        .mockResolvedValueOnce({ success: false, error: 'Timeout' });
      await expect(service.executeDelivery(options, 1, 'appointment')).rejects.toThrow('Rate limit');
      expect(prisma.whatsAppNotificationLog.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({
        data: expect.objectContaining({ status: 'QUEUED' }),
      }));
      await expect(service.executeDelivery(options, 2, 'appointment')).resolves.toMatchObject({ status: 'UNCERTAIN' });
      expect(prisma.whatsAppNotificationLog.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({
        data: expect.objectContaining({ status: 'UNCERTAIN', failureReason: 'Provider outcome unknown' }),
      }));
    });

    it('classifies HTTP 408 as uncertain without scheduling an automatic retry', async () => {
      (prisma.appointment.findUnique as jest.Mock).mockResolvedValue({
        id: 'appointment', status: 'CONFIRMED', scheduleVersion: 2, deletedAt: null,
        customer: { id: 'customer', phone: '0412345678', countryCode: '' }, staff: null,
      });
      (prisma.whatsAppNotificationLog.updateMany as jest.Mock).mockResolvedValue({ count: 1 });
      (msg91Provider.sendTemplateMessage as jest.Mock).mockResolvedValue({
        success: false, statusCode: 408, error: 'Request timeout', raw: { request_id: 'request-408' },
      });

      await expect(service.executeDelivery(options, 1, 'appointment')).resolves.toMatchObject({
        success: false, status: 'UNCERTAIN',
      });
      expect(msg91Provider.sendTemplateMessage).toHaveBeenCalledTimes(1);
      expect(prisma.notificationDelivery.updateMany).toHaveBeenCalledWith(expect.objectContaining({
        where: expect.objectContaining({ id: 'delivery-1', status: 'IN_FLIGHT', claimToken: expect.any(String) }),
        data: expect.objectContaining({ status: 'UNCERTAIN', failureReason: 'PROVIDER_OUTCOME_UNKNOWN', claimToken: null }),
      }));
      expect(prisma.whatsAppNotificationLog.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({
        where: expect.objectContaining({ id: 'reminder-log', status: 'PENDING', claimToken: expect.any(String) }),
        data: expect.objectContaining({ status: 'UNCERTAIN', attemptCount: { increment: 1 }, claimToken: null }),
      }));
      expect(prisma.whatsAppNotificationLog.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({
        data: expect.objectContaining({
          metadata: expect.objectContaining({
            providerOutcome: expect.objectContaining({
              httpStatus: 408, attempt: 1, error: 'Request timeout', providerReference: 'request-408',
            }),
          }),
        }),
      }));
      (logService.findByIdempotencyKey as jest.Mock).mockResolvedValue({
        id: options.logId, status: WhatsAppNotificationStatus.UNCERTAIN,
      });
      await expect(service.sendNotificationAsync(options)).resolves.toMatchObject({
        success: false, status: WhatsAppNotificationStatus.UNCERTAIN, skippedReason: 'PROVIDER_OUTCOME_UNCERTAIN',
      });
      expect(appointmentQueueMock.add).not.toHaveBeenCalled();
    });

    it('does not automatically replay an HTTP 408 from the general notification queue', async () => {
      (prisma.whatsAppNotificationLog.findUnique as jest.Mock)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ status: WhatsAppNotificationStatus.UNCERTAIN });
      (msg91Provider.sendTemplateMessage as jest.Mock).mockResolvedValue({
        success: false, statusCode: 408, error: 'Request timeout',
      });
      const job = {
        event: WhatsAppEvent.AUTH_REGISTER_OTP,
        recipient: '0412345678',
        userId: 'customer',
        variables: { otp: '123456' },
        logId: 'general-log-1',
      };
      const result = await service.executeDelivery(job, 1, 'general');
      expect(result).toMatchObject({ success: false, status: 'UNCERTAIN' });
      await expect(service.executeDelivery(job, 2, 'general')).resolves.toMatchObject({
        success: false,
        status: WhatsAppNotificationStatus.UNCERTAIN,
        skippedReason: 'PROVIDER_OUTCOME_UNCERTAIN',
      });
      expect(msg91Provider.sendTemplateMessage).toHaveBeenCalledTimes(1);
      expect(prisma.whatsAppNotificationLog.updateMany).toHaveBeenCalledWith(expect.objectContaining({
        where: { id: 'general-log-1', status: { in: ['QUEUED', 'PENDING'] } },
        data: expect.objectContaining({ status: 'UNCERTAIN', attemptCount: { increment: 1 } }),
      }));
    });
  });

  describe('appointment delivery ordering at the durable claim', () => {
    const currentAppointment = {
      id: 'appointment', status: 'CONFIRMED', scheduleVersion: 3, deletedAt: null,
      customer: { id: 'customer', phone: '0412345678', countryCode: '' }, staff: null,
    };
    const job = {
      event: WhatsAppEvent.APPOINTMENT_CONFIRMED,
      recipient: '0412345678',
      userId: 'customer',
      relatedEntityId: 'appointment',
      notificationDeliveryId: 'delivery-1',
      idempotencyKey: 'confirm-appointment',
      metadata: { scheduleVersion: 3 },
      variables: { customer_name: 'Customer', service_name: 'Consultation', appointment_time: '9:00 am' },
      logId: 'log-1',
    };
    beforeEach(() => {
      currentAppointment.status = 'CONFIRMED';
      (templateService.getTemplate as jest.Mock).mockReturnValue(mockApprovedTemplate);
      (templateService.validateVariables as jest.Mock).mockReturnValue({ isValid: true });
      (templateService.formatComponents as jest.Mock).mockReturnValue([]);
      (msg91Provider.sendTemplateMessage as jest.Mock).mockResolvedValue({ success: true, messageId: 'provider-1' });
      (prisma.whatsAppNotificationLog.updateMany as jest.Mock).mockResolvedValue({ count: 1 });
    });

    it('suppresses delivery when cancellation wins before the locked claim', async () => {
      (prisma.appointment.findUnique as jest.Mock)
        .mockResolvedValueOnce(currentAppointment)
        .mockResolvedValueOnce({ ...currentAppointment, status: 'CANCELLED' });
      const result = await service.executeDelivery(job, 1, 'appointment');
      expect(result).toMatchObject({ status: 'SKIPPED', skippedReason: 'APPOINTMENT_EVENT_NO_LONGER_CURRENT' });
      expect(prisma.notificationDelivery.updateMany).not.toHaveBeenCalled();
      expect(msg91Provider.sendTemplateMessage).not.toHaveBeenCalled();
    });

    it('permits provider handoff when the delivery claim wins before cancellation', async () => {
      (prisma.appointment.findUnique as jest.Mock).mockResolvedValue(currentAppointment);
      (prisma.$transaction as jest.Mock).mockImplementationOnce(async (callback: (tx: unknown) => Promise<unknown>) => {
        const result = await callback(prisma);
        currentAppointment.status = 'CANCELLED';
        return result;
      });
      const result = await service.executeDelivery(job, 1, 'appointment');
      expect(prisma.notificationDelivery.updateMany).toHaveBeenCalledWith(expect.objectContaining({
        where: expect.objectContaining({ id: 'delivery-1', status: 'QUEUED' }),
        data: expect.objectContaining({ status: 'IN_FLIGHT', claimToken: expect.any(String) }),
      }));
      expect(msg91Provider.sendTemplateMessage).toHaveBeenCalledTimes(1);
      expect(result.success).toBe(true);
    });

    it('fences a late provider acknowledgement with the original claim token', async () => {
      (prisma.appointment.findUnique as jest.Mock).mockResolvedValue(currentAppointment);
      let currentClaimToken: string | null = null;
      (prisma.notificationDelivery.updateMany as jest.Mock).mockImplementation(async (args) => {
        if (args.where.status === 'QUEUED') {
          currentClaimToken = args.data.claimToken;
          return { count: 1 };
        }
        if (args.where.claimToken === currentClaimToken) {
          currentClaimToken = args.data.claimToken ?? null;
          return { count: 1 };
        }
        return { count: 0 };
      });
      (msg91Provider.sendTemplateMessage as jest.Mock).mockImplementation(async () => {
        currentClaimToken = 'newer-claim-token';
        return { success: true, messageId: 'provider-ack' };
      });
      const result = await service.executeDelivery(job, 1, 'appointment');
      expect(result.success).toBe(true);
      const [claimArgs, completionArgs] = (prisma.notificationDelivery.updateMany as jest.Mock).mock.calls;
      expect(completionArgs[0].where).toEqual(expect.objectContaining({
        id: 'delivery-1', status: 'IN_FLIGHT', claimToken: claimArgs[0].data.claimToken,
      }));
      expect(completionArgs[0].where.claimToken).not.toBe('newer-claim-token');
      expect(currentClaimToken).toBe('newer-claim-token');
      expect(completionArgs[0].data.status).toBe('SENT');
    });
  });

});

