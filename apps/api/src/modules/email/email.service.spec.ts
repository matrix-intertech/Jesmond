import { EmailJobData } from './interfaces/email.interface';
import { Test, TestingModule } from '@nestjs/testing';
import { EmailService } from './email.service';
import { EmailTemplateService } from './services/email-template.service';
import { EmailLogService } from './services/email-log.service';
import { NodemailerProvider } from './providers/nodemailer.provider';
import { PrismaService } from '../prisma/prisma.service';
import { APPOINTMENT_EMAIL_QUEUE_NAME, EmailEvent, EMAIL_QUEUE_NAME } from './constants/email.constants';
import { EmailNotificationStatus } from '@prisma/client';

describe('EmailService', () => {
  let service: EmailService;
  let prisma: any;
  let logService: any;
  let mailerProvider: any;
  let emailQueue: any;
  let appointmentEmailQueue: any;

  beforeEach(async () => {
    prisma = {
      user: {
        findUnique: jest.fn(),
      },
      appointmentReminder: { findUnique: jest.fn() },
      appointment: { findUnique: jest.fn() },
      orgStaff: { findFirst: jest.fn() },
      notificationDelivery: {
        findUnique: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      emailNotificationLog: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      $executeRaw: jest.fn(),
      $transaction: jest.fn((callback) => callback(prisma)),
    };

    logService = {
      findByIdempotencyKey: jest.fn().mockResolvedValue(null),
      createLog: jest.fn().mockImplementation((params) =>
        Promise.resolve({
          id: 'log-123',
          ...params,
          status: params.status || EmailNotificationStatus.PENDING,
        }),
      ),
      updateSuccess: jest.fn().mockResolvedValue({ status: EmailNotificationStatus.SENT }),
      updateFailure: jest.fn().mockResolvedValue({ status: EmailNotificationStatus.FAILED }),
      updateSkipped: jest.fn().mockResolvedValue({ status: EmailNotificationStatus.SKIPPED }),
    };

    mailerProvider = {
      sendMail: jest.fn().mockResolvedValue({ success: true, messageId: 'msg-456' }),
    };

    emailQueue = {
      add: jest.fn().mockResolvedValue({ id: 'job-789' }),
      getJob: jest.fn().mockResolvedValue({ remove: jest.fn().mockResolvedValue(true) }),
    };
    appointmentEmailQueue = { add: jest.fn().mockResolvedValue({ id: 'appointment-job' }) };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        EmailService,
        EmailTemplateService,
        { provide: PrismaService, useValue: prisma },
        { provide: EmailLogService, useValue: logService },
        { provide: NodemailerProvider, useValue: mailerProvider },
        { provide: `BullQueue_${EMAIL_QUEUE_NAME}`, useValue: emailQueue },
        { provide: `BullQueue_${APPOINTMENT_EMAIL_QUEUE_NAME}`, useValue: appointmentEmailQueue },
      ],
    }).compile();

    service = module.get<EmailService>(EmailService);
  });

  describe('Notification Preferences (canSendToUser)', () => {
    it('should always allow security events even if emailNotifications is false', async () => {
      prisma.user.findUnique.mockResolvedValue({ emailNotifications: false });

      expect(await service.canSendToUser('user-1', EmailEvent.AUTH_REGISTER_OTP)).toBe(true);
      expect(await service.canSendToUser('user-1', EmailEvent.AUTH_LOGIN_OTP)).toBe(true);
      expect(await service.canSendToUser('user-1', EmailEvent.AUTH_PASSWORD_RESET_OTP)).toBe(true);
      expect(prisma.user.findUnique).not.toHaveBeenCalled();
    });

    it('should respect opt-out for transactional non-security events', async () => {
      prisma.user.findUnique.mockResolvedValue({ emailNotifications: false });

      const allowed = await service.canSendToUser('user-1', EmailEvent.ORDER_CONFIRMED);
      expect(allowed).toBe(false);
      expect(prisma.user.findUnique).toHaveBeenCalledWith({
        where: { id: 'user-1' },
        select: { emailNotifications: true },
      });
    });

    it('should allow non-security events when user is opted in', async () => {
      prisma.user.findUnique.mockResolvedValue({ emailNotifications: true });

      const allowed = await service.canSendToUser('user-1', EmailEvent.APPOINTMENT_CONFIRMED);
      expect(allowed).toBe(true);
    });

    it('should default to true if user is not found in database', async () => {
      prisma.user.findUnique.mockResolvedValue(null);

      const allowed = await service.canSendToUser('user-unknown', EmailEvent.ORDER_PACKED);
      expect(allowed).toBe(true);
    });
  });

  describe('sendEmail (Synchronous dispatch)', () => {
    it('should successfully send email, create log, and update success', async () => {
      const result = await service.sendEmail({
        event: EmailEvent.ORDER_CONFIRMED,
        recipient: 'customer@example.com',
        variables: { order_number: 'ORD-999', customer_name: 'John Doe' },
        idempotencyKey: 'email_ord_999',
      });

      expect(result.success).toBe(true);
      expect(result.status).toBe(EmailNotificationStatus.SENT);
      expect(logService.createLog).toHaveBeenCalled();
      expect(mailerProvider.sendMail).toHaveBeenCalledWith(
        expect.objectContaining({
          to: 'customer@example.com',
          subject: 'Your Jesmond order ORD-999 is confirmed',
        }),
      );
      expect(logService.updateSuccess).toHaveBeenCalledWith('log-123', {
        messageId: 'msg-456',
      });
    });

    it('should skip email when user has opted out', async () => {
      prisma.user.findUnique.mockResolvedValue({ emailNotifications: false });

      const result = await service.sendEmail({
        event: EmailEvent.ORDER_PACKED,
        recipient: 'customer@example.com',
        userId: 'user-opted-out',
        variables: { order_number: 'ORD-999' },
      });

      expect(result.success).toBe(false);
      expect(result.status).toBe('SKIPPED');
      expect(result.skippedReason).toBe('USER_OPTED_OUT');
      expect(mailerProvider.sendMail).not.toHaveBeenCalled();
    });

    it('should detect duplicate idempotency key and avoid resending', async () => {
      logService.findByIdempotencyKey.mockResolvedValue({
        id: 'log-existing',
        status: EmailNotificationStatus.SENT,
      });

      const result = await service.sendEmail({
        event: EmailEvent.ORDER_DELIVERED,
        recipient: 'customer@example.com',
        idempotencyKey: 'duplicate_key',
        variables: { order_number: 'ORD-999' },
      });

      expect(result.success).toBe(true);
      expect(result.status).toBe(EmailNotificationStatus.SENT);
      expect(mailerProvider.sendMail).not.toHaveBeenCalled();
    });

    it('should record failure when nodemailer fails to dispatch', async () => {
      mailerProvider.sendMail.mockResolvedValue({
        success: false,
        error: 'SMTP Connection timeout',
      });

      const result = await service.sendEmail({
        event: EmailEvent.ORDER_TAKEN_AWAY,
        recipient: 'customer@example.com',
        variables: { order_number: 'ORD-999' },
      });

      expect(result.success).toBe(false);
      expect(result.status).toBe(EmailNotificationStatus.FAILED);
      expect(result.error).toBe('SMTP Connection timeout');
      expect(logService.updateFailure).toHaveBeenCalledWith(
        'log-123',
        'SMTP Connection timeout',
        false,
      );
    });
  });

  describe('appointment delivery ordering at the durable claim', () => {
    const currentAppointment = {
      id: 'appointment-1',
      status: 'CONFIRMED',
      scheduleVersion: 3,
      deletedAt: null,
      customer: { id: 'customer-1', email: 'customer@example.com' },
      staff: null,
    };
    const job: EmailJobData = {
      options: {
        event: EmailEvent.APPOINTMENT_CONFIRMED,
        recipient: 'customer@example.com',
        userId: 'customer-1',
        relatedEntityId: 'appointment-1',
        notificationDeliveryId: 'delivery-1',
        idempotencyKey: 'appointment-confirmed-1',
        metadata: { scheduleVersion: 3 },
        variables: { customer_name: 'Customer', service_name: 'Consultation', appointment_time: '9:00 am' },
      },
      logId: 'log-123',
      attempt: 1,
    };

    it('suppresses delivery when cancellation wins before the locked claim', async () => {
      prisma.appointment.findUnique
        .mockResolvedValueOnce(currentAppointment)
        .mockResolvedValueOnce({ ...currentAppointment, status: 'CANCELLED' });
      const result = await service.executeAppointmentQueuedEmail(job);
      expect(result).toMatchObject({ success: false, status: EmailNotificationStatus.SKIPPED });
      expect(prisma.notificationDelivery.updateMany).not.toHaveBeenCalled();
      expect(mailerProvider.sendMail).not.toHaveBeenCalled();
    });

    it('permits handoff when the durable claim wins before cancellation', async () => {
      prisma.appointment.findUnique
        .mockResolvedValueOnce(currentAppointment)
        .mockResolvedValueOnce(currentAppointment);
      prisma.$transaction.mockImplementationOnce(async (callback: (tx: unknown) => Promise<unknown>) => {
        const result = await callback(prisma);
        // Model the cancelling transaction obtaining the shared lock after
        // the claim transaction commits and before provider I/O starts.
        currentAppointment.status = 'CANCELLED';
        return result;
      });
      const result = await service.executeAppointmentQueuedEmail(job);
      expect(prisma.notificationDelivery.updateMany).toHaveBeenCalledWith(expect.objectContaining({
        where: expect.objectContaining({ id: 'delivery-1', status: 'QUEUED' }),
        data: expect.objectContaining({ status: 'IN_FLIGHT', claimToken: expect.any(String) }),
      }));
      expect(mailerProvider.sendMail).toHaveBeenCalledTimes(1);
      expect(result.success).toBe(true);
    });
  });

  describe('sendEmailAsync (Queue integration)', () => {
    it('should add job to BullMQ queue without blocking caller', async () => {
      const result = await service.sendEmailAsync({
        event: EmailEvent.PROPERTY_LISTING_CONFIRMED,
        recipient: 'manager@example.com',
        variables: { property_title: 'Sunny Flat' },
        idempotencyKey: 'prop_list_123',
      });

      expect(result.success).toBe(true);
      expect(result.status).toBe(EmailNotificationStatus.QUEUED);
      expect(emailQueue.add).toHaveBeenCalledWith(
        'send-email',
        expect.anything(),
        expect.objectContaining({ jobId: 'prop_list_123' }),
      );
      expect(appointmentEmailQueue.add).not.toHaveBeenCalled();
    });

    it('should support delayed reminder scheduling with delayMs', async () => {
      await service.sendEmailAsync({
        event: EmailEvent.APPOINTMENT_REMINDER,
        recipient: 'client@example.com',
        variables: {
          customer_name: 'Bob',
          service_name: 'Consultation',
          appointment_time: 'Tomorrow 10am',
        },
        idempotencyKey: 'reminder_123',
        delayMs: 3600000,
      });

      expect(appointmentEmailQueue.add).toHaveBeenCalledWith(
        'send-email',
        expect.anything(),
        expect.objectContaining({
          jobId: 'reminder_123',
          delay: 3600000,
        }),
      );
    });

    it('fails closed when an appointment delivery record is missing', async () => {
      prisma.notificationDelivery.findUnique.mockResolvedValue(null);

      const result = await service.sendEmailAsync({
        event: EmailEvent.APPOINTMENT_CONFIRMED,
        recipient: 'customer@example.com',
        notificationDeliveryId: 'missing-delivery',
        idempotencyKey: 'missing-delivery-key',
      });

      expect(result).toMatchObject({
        success: false,
        status: EmailNotificationStatus.FAILED,
        skippedReason: 'APPOINTMENT_DELIVERY_NOT_FOUND',
      });
      expect(appointmentEmailQueue.add).not.toHaveBeenCalled();
      expect(emailQueue.add).not.toHaveBeenCalled();
    });

    it('does not enqueue appointment mail if durable log creation fails', async () => {
      logService.createLog.mockRejectedValueOnce(new Error('database unavailable'));

      const result = await service.sendEmailAsync({
        event: EmailEvent.APPOINTMENT_CONFIRMED,
        recipient: 'customer@example.com',
        idempotencyKey: 'appointment-log-failure',
      });

      expect(result).toMatchObject({
        success: false,
        status: EmailNotificationStatus.FAILED,
      });
      expect(appointmentEmailQueue.add).not.toHaveBeenCalled();
      expect(emailQueue.add).not.toHaveBeenCalled();
    });

    it('should cancel scheduled jobs when cancelScheduledJob is called', async () => {
      const cancelled = await service.cancelScheduledJob('reminder_123');
      expect(cancelled).toBe(true);
      expect(emailQueue.getJob).toHaveBeenCalledWith('reminder_123');
    });

    it('should fail safely without in-memory setTimeout fallback in production when BullMQ/Redis fails', async () => {
      const prevEnv = process.env.NODE_ENV;
      process.env.NODE_ENV = 'production';
      emailQueue.add.mockRejectedValueOnce(new Error('ECONNREFUSED 127.0.0.1:6379'));

      try {
        const result = await service.sendEmailAsync({
          event: EmailEvent.ORDER_CONFIRMED,
          recipient: 'buyer@example.com',
          variables: { order_number: 'ORD-555', customer_name: 'Alice' },
          idempotencyKey: 'prod_fail_555',
        });

        expect(result.success).toBe(false);
        expect(result.status).toBe(EmailNotificationStatus.FAILED);
        expect(result.error).toContain('Durable email queue unavailable in production');
        expect(logService.updateFailure).toHaveBeenCalledWith(
          'log-123',
          expect.stringContaining('Durable email queue unavailable in production'),
          false,
        );
      } finally {
        process.env.NODE_ENV = prevEnv;
      }
    });
  });

  describe('executeQueuedEmail (legacy appointment traffic)', () => {
    const job: EmailJobData = {
      options: {
        event: EmailEvent.APPOINTMENT_REMINDER,
        recipient: 'customer@example.test',
        userId: 'customer-1',
        relatedEntityId: 'appt-1',
        appointmentReminder: { id: 'reminder-1', scheduleVersion: 2 },
        variables: { appointment_time: 'Old wall time' },
      },
      logId: 'legacy-log',
      attempt: 1,
    };

    const record = () => ({
      recipientType: 'CUSTOMER',
      reminderType: 'BEFORE_24_HOURS',
      recipientUser: { email: 'customer@example.test', deletedAt: null },
      status: 'SCHEDULED',
      scheduleVersion: 2,
      scheduledFor: new Date(Date.now() - 1000),
      appointment: {
        status: 'CONFIRMED', deletedAt: null, scheduleVersion: 2, customerId: 'customer-1',
        startTime: new Date(Date.now() + 24 * 3600000),
      },
    });

    it('quarantines legacy appointment traffic from the general queue', async () => {
      const result = await service.executeQueuedEmail({
        ...job, options: { ...job.options, appointmentReminder: undefined },
      });
      expect(result).toMatchObject({ skippedReason: 'MISROUTED_APPOINTMENT_EVENT' });
      expect(prisma.appointmentReminder.findUnique).not.toHaveBeenCalled();
      expect(mailerProvider.sendMail).not.toHaveBeenCalled();
      expect(logService.updateSkipped).toHaveBeenCalledWith('legacy-log', 'MISROUTED_APPOINTMENT_EVENT');
    });

    it('leaves a current reminder with the durable outbox scheduler', async () => {
      prisma.appointmentReminder.findUnique.mockResolvedValue(record());
      await expect(service.executeQueuedEmail(job)).resolves.toMatchObject({ skippedReason: 'MISROUTED_APPOINTMENT_EVENT' });
      expect(prisma.appointmentReminder.findUnique).not.toHaveBeenCalled();
      expect(mailerProvider.sendMail).not.toHaveBeenCalled();
      expect(logService.updateSuccess).not.toHaveBeenCalled();
    });

    it.each(['CANCELLED', 'REJECTED', 'rescheduled', 'expired', 'wrong recipient', 'missing'])(
      'suppresses a %s queued reminder',
      async (condition) => {
        const current = record();
        if (condition === 'CANCELLED' || condition === 'REJECTED') current.appointment.status = condition;
        if (condition === 'rescheduled') current.appointment.scheduleVersion++;
        if (condition === 'expired') current.scheduledFor = new Date(Date.now() - 16 * 60000);
        if (condition === 'wrong recipient') current.recipientUser.email = 'other@example.test';
        prisma.appointmentReminder.findUnique.mockResolvedValue(condition === 'missing' ? null : current);
        await expect(service.executeQueuedEmail(job)).resolves.toMatchObject({ skippedReason: 'MISROUTED_APPOINTMENT_EVENT' });
        expect(mailerProvider.sendMail).not.toHaveBeenCalled();
      },
    );

    it('should bypass appointment status check for non-appointment events', async () => {
      prisma.appointment = {
        findUnique: jest.fn(),
      };

      const result = await service.executeQueuedEmail({
        options: {
          event: EmailEvent.ORDER_CONFIRMED,
          recipient: 'buyer@example.com',
          relatedEntityId: 'order-123',
          variables: { order_number: 'ORD-123', customer_name: 'Alice' },
        },
        logId: 'log-ord-1',
        attempt: 1,
      });

      expect(result.success).toBe(true);
      expect(result.status).toBe(EmailNotificationStatus.SENT);
      expect(prisma.appointment.findUnique).not.toHaveBeenCalled();
      expect(mailerProvider.sendMail).toHaveBeenCalled();
    });
  });
});

