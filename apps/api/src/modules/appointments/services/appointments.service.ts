import {
  Injectable,
  BadRequestException,
  ConflictException,
  NotFoundException,
  ForbiddenException,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { UsageCounterService } from '../../subscriptions/services/usage-counter.service';
import {
  AccountStatus,
  AppointmentStatus,
  Prisma,
  UserRole,
  ServiceLocationType,
  NotificationEventType,
  OutboxStatus,
  ReminderType,
  ReminderRecipientType,
  ReminderStatus,
} from '@prisma/client';
import { CreateCustomerAddressDto } from '../../customer-addresses/dtos/customer-address.dto';

import { NotificationsService } from '../../notifications/notifications.service';
import { AppointmentWhatsAppService } from './appointment-whatsapp.service';
import { AppointmentEmailService } from './appointment-email.service';
import {
  activeBranchStaff,
  AvailabilityService,
  staffBelongsToBranch,
} from './availability.service';
import { assertSlot, staleSlot } from './appointment-slot';
import { lockAppointmentSchedule } from './appointment-reminder-lock';
import {
  appointmentTimezone,
  businessDate,
  isUnambiguousScheduleInterval,
} from './appointment-time';
import * as bcrypt from 'bcrypt';
import * as crypto from 'crypto';
import { DateTime } from 'luxon';

export interface AppointmentBusinessScope {
  organizationId: string;
  branchIds?: readonly string[];
  permissions?: readonly string[];
  organizationRole?: UserRole;
}

export interface AppointmentBusinessActor extends AppointmentBusinessScope {
  userId: string;
  permissions?: readonly string[];
}

@Injectable()
export class AppointmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationsService: NotificationsService,
    private readonly appointmentWhatsAppService: AppointmentWhatsAppService,
    private readonly appointmentEmailService: AppointmentEmailService,
    private readonly availabilityService: AvailabilityService,
    @Optional() private readonly usageCounterService?: UsageCounterService,
  ) {}

  async getOrganizationTimezone(
    organizationId: string,
    tx: Pick<Prisma.TransactionClient, 'organization'> = this.prisma,
  ): Promise<string> {
    const organization = await tx.organization.findUniqueOrThrow({
      where: { id: organizationId },
      select: { timezone: true },
    });
    return appointmentTimezone(organization.timezone);
  }

  // 1. List active services for an eligible business/branch
  async getServicesForBranch(branchId: string) {
    const branch = await this.prisma.retailBranch.findUnique({
      where: { id: branchId },
      include: {
        organization: {
          select: { isPubliclyVisible: true, deletedAt: true },
        },
      },
    });
    if (
      !branch ||
      (branch.organization &&
        (branch.organization.deletedAt ||
          branch.organization.isPubliclyVisible === false))
    ) {
      return [];
    }

    return this.prisma.businessService.findMany({
      where: { branchId, isActive: true },
      include: {
        branch: {
          select: { id: true, name: true, operatingHours: true },
        },
        category: {
          select: {
            id: true,
            name: true,
            isActive: true,
          },
        },
      },
    });
  }

  // 2. Customer lists own appointments
  async getCustomerAppointments(customerId: string) {
    return this.prisma.appointment.findMany({
      where: { customerId },
      orderBy: { startTime: 'desc' },
      include: { service: true, branch: true, customerAddress: true },
    });
  }

  // 3. Customer gets specific appointment
  async getAppointment(id: string) {
    return this.prisma.appointment.findUnique({
      where: { id },
      include: { service: true, branch: true, customerAddress: true },
    });
  }

  // 4. Create Pending Appointment (Concurrency-safe)
  async createPendingAppointment(data: {
    customerId: string;
    branchId: string;
    serviceId: string;
    startTime: Date;
    endTime: Date;
    timezone: string;
    slotToken?: string;
    customerNotes?: string;
    locationType?: ServiceLocationType;
    customerAddressId?: string;
    newAddress?: CreateCustomerAddressDto;
  }) {
    const result = await this.prisma.$transaction(async (tx) => {
      // 1. Lock both branch level and service level to serialize concurrent requests for the same time slot and shared staff
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${data.branchId}))`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${data.serviceId}))`;

      // Now we have exclusive access to this service and branch schedule in this transaction

      // 2. Fetch the service
      const service = await tx.businessService.findUnique({
        where: { id: data.serviceId },
      });
      if (!service) throw new BadRequestException('Service not found');
      if (!service.isActive)
        throw new BadRequestException('Service is not active');
      if (service.branchId !== data.branchId)
        throw new BadRequestException('Service does not belong to this branch');

      const branch = await tx.retailBranch.findUnique({
        where: { id: data.branchId },
      });
      if (!branch) throw new BadRequestException('Branch not found');
      if (branch.organizationId !== service.organizationId)
        throw new BadRequestException('Branch organization mismatch');

      const org = await tx.organization.findUnique({
        where: { id: branch.organizationId },
      });
      if (
        !org ||
        org.deletedAt !== null ||
        org.isPubliclyVisible === false ||
        (org.businessCategory !== 'MECHANICS' &&
          org.businessCategory !== 'SERVICES')
      ) {
        throw new BadRequestException(
          'Business is not eligible for appointments',
        );
      }

      const timezone = appointmentTimezone(org.timezone);
      if (data.slotToken) {
        assertSlot(
          data.slotToken,
          service,
          timezone,
          branch.operatingHours,
          data.startTime,
          data.endTime,
        );
        const date = DateTime.fromJSDate(data.startTime, {
          zone: timezone,
        }).toISODate();
        if (!date || data.startTime.getTime() <= Date.now()) throw staleSlot();
        const availability = await this.availabilityService.getAvailability(
          service.id,
          date,
          undefined,
          tx,
        );
        const start = data.startTime.toISOString();
        const end = data.endTime.toISOString();
        if (
          !availability.availableSlots.some(
            ({ startsAt, endsAt }) => startsAt === start && endsAt === end,
          )
        ) {
          throw staleSlot();
        }
      }
      if (data.startTime < new Date()) {
        throw new BadRequestException('Appointment cannot be in the past');
      }

      const durationDiffMins = Math.round(
        (data.endTime.getTime() - data.startTime.getTime()) / 60000,
      );
      if (durationDiffMins !== service.durationMins) {
        throw new BadRequestException(
          `Invalid appointment duration. Expected ${service.durationMins} mins, got ${durationDiffMins} mins`,
        );
      }

      // Determine effective location type based on service configuration and customer request
      let effectiveLocationType: ServiceLocationType;
      if (service.locationType === ServiceLocationType.CUSTOMER_LOCATION) {
        effectiveLocationType = ServiceLocationType.CUSTOMER_LOCATION;
      } else if (service.locationType === ServiceLocationType.AT_BRANCH) {
        effectiveLocationType = ServiceLocationType.AT_BRANCH;
      } else {
        // FLEXIBLE: Customer can choose either AT_BRANCH or CUSTOMER_LOCATION
        effectiveLocationType =
          data.locationType === ServiceLocationType.CUSTOMER_LOCATION
            ? ServiceLocationType.CUSTOMER_LOCATION
            : ServiceLocationType.AT_BRANCH;
      }

      // Address resolution & snapshot
      let finalCustomerAddressId: string | null = null;
      let addressSnapshot: any = null;

      if (effectiveLocationType === ServiceLocationType.CUSTOMER_LOCATION) {
        if (!data.customerAddressId && !data.newAddress) {
          throw new BadRequestException(
            'A valid customer address is required for customer-location services',
          );
        }

        if (data.newAddress) {
          // Create the address for this customer inline
          const createdAddr = await tx.customerAddress.create({
            data: {
              userId: data.customerId,
              label: data.newAddress.label?.trim() || 'Home',
              recipientName: data.newAddress.recipientName?.trim() || null,
              phone: data.newAddress.phone?.trim() || null,
              streetAddress: data.newAddress.streetAddress.trim(),
              unitNumber: data.newAddress.unitNumber?.trim() || null,
              suburb: data.newAddress.suburb?.trim() || null,
              city: data.newAddress.city.trim(),
              state: data.newAddress.state.trim().toUpperCase(),
              postcode: data.newAddress.postcode.trim(),
              country: data.newAddress.country?.trim() || 'Australia',
              instructions: data.newAddress.instructions?.trim() || null,
              isDefault: data.newAddress.isDefault || false,
            },
          });
          finalCustomerAddressId = createdAddr.id;
          addressSnapshot = {
            id: createdAddr.id,
            label: createdAddr.label,
            recipientName: createdAddr.recipientName,
            phone: createdAddr.phone,
            streetAddress: createdAddr.streetAddress,
            unitNumber: createdAddr.unitNumber,
            suburb: createdAddr.suburb,
            city: createdAddr.city,
            state: createdAddr.state,
            postcode: createdAddr.postcode,
            country: createdAddr.country,
            instructions: createdAddr.instructions,
          };
        } else if (data.customerAddressId) {
          const existingAddr = await tx.customerAddress.findUnique({
            where: { id: data.customerAddressId },
          });
          if (!existingAddr || existingAddr.deletedAt !== null) {
            throw new BadRequestException('Selected address not found');
          }
          if (existingAddr.userId !== data.customerId) {
            throw new ForbiddenException(
              'Invalid address: you do not have permission to use this address',
            );
          }
          finalCustomerAddressId = existingAddr.id;
          addressSnapshot = {
            id: existingAddr.id,
            label: existingAddr.label,
            recipientName: existingAddr.recipientName,
            phone: existingAddr.phone,
            streetAddress: existingAddr.streetAddress,
            unitNumber: existingAddr.unitNumber,
            suburb: existingAddr.suburb,
            city: existingAddr.city,
            state: existingAddr.state,
            postcode: existingAddr.postcode,
            country: existingAddr.country,
            instructions: existingAddr.instructions,
          };
        }
      } else {
        // AT_BRANCH: Workshop / Branch address snapshot
        finalCustomerAddressId = null;
        addressSnapshot = {
          type: 'BRANCH',
          branchName: branch.name,
          address: branch.address,
          phone: branch.phone,
        };
      }

      // 3. Validate capacity and availability for requested time using the unified availability engine
      if (!data.slotToken) {
        const validation = await this.availabilityService.validateBookingSlot(
          tx,
          {
            branchId: data.branchId,
            serviceId: data.serviceId,
            startTime: data.startTime,
            endTime: data.endTime,
            timezone,
          },
        );

        if (!validation.isAvailable) {
          throw new BadRequestException(
            validation.reason || 'Time slot is no longer available',
          );
        }
      }

      // 4. Create appointment atomically
      const appointment = await tx.appointment.create({
        data: {
          customerId: data.customerId,
          organizationId: service.organizationId, // Derive from service to prevent mismatch
          branchId: data.branchId,
          serviceId: data.serviceId,
          startTime: data.startTime,
          endTime: data.endTime,
          timezone,
          customerNotes: data.customerNotes,
          status: AppointmentStatus.PENDING_APPROVAL,
          serviceName: service.name,
          durationMins: service.durationMins,
          price: service.price,
          currency: service.currency,
          locationType: effectiveLocationType,
          customerAddressId: finalCustomerAddressId,
          addressSnapshot,
          statusHistory: {
            create: {
              status: AppointmentStatus.PENDING_APPROVAL,
              changedById: data.customerId,
            },
          },
        },
      });

      // Write APPOINTMENT_REQUESTED event inside the same PostgreSQL transaction
      await tx.notificationOutbox.create({
        data: {
          eventType: NotificationEventType.APPOINTMENT_REQUESTED,
          aggregateType: 'APPOINTMENT',
          aggregateId: appointment.id,
          payload: {
            appointmentId: appointment.id,
            organizationId: appointment.organizationId,
            branchId: appointment.branchId,
            customerId: appointment.customerId,
            serviceName: appointment.serviceName,
            startTime: (appointment.startTime
              ? new Date(appointment.startTime)
              : new Date(data.startTime)
            ).toISOString(),
            endTime: (appointment.endTime
              ? new Date(appointment.endTime)
              : new Date(data.endTime)
            ).toISOString(),
            timezone: appointment.timezone,
            scheduleVersion: appointment.scheduleVersion,
            price: appointment.price,
            currency: appointment.currency,
          },
          status: OutboxStatus.PENDING,
        },
      });

      return appointment;
    });

    // Non-blocking WhatsApp notification for booking request (In-App & Email handled authoritatively via NotificationOutbox)
    this.appointmentWhatsAppService
      .notifyBookingRequestReceived(result.id)
      .catch((err) => console.error('Failed WA appt request received', err));

    return result;
  }

  // 5. Customer Cancel
  private async lockAppointmentForMutation(
    tx: Prisma.TransactionClient,
    where: Prisma.AppointmentWhereUniqueInput,
    message: string,
  ) {
    const before = await tx.appointment.findUnique({ where });
    if (!before) throw new ForbiddenException(message);
    await lockAppointmentSchedule(tx, before.id);
    const current = await tx.appointment.findUnique({ where });
    if (
      !current ||
      current.status !== before.status ||
      current.startTime.getTime() !== before.startTime.getTime() ||
      current.endTime.getTime() !== before.endTime.getTime()
    ) {
      throw new ConflictException(
        'Appointment changed while the request was in progress',
      );
    }
    return current;
  }

  async cancelCustomerAppointment(
    appointmentId: string,
    customerId: string,
    reason: string,
  ) {
    const result = await this.prisma.$transaction(async (tx) => {
      const appointment = await this.lockAppointmentForMutation(
        tx,
        { id: appointmentId, customerId },
        'Cannot cancel this appointment',
      );
      if (
        appointment.status !== AppointmentStatus.PENDING_APPROVAL &&
        appointment.status !== AppointmentStatus.CONFIRMED &&
        appointment.status !== AppointmentStatus.IN_PROGRESS
      ) {
        throw new BadRequestException('Invalid status transition');
      }

      // Cancel any scheduled reminders in transaction
      await tx.appointmentReminder.updateMany({
        where: { appointmentId, status: ReminderStatus.SCHEDULED },
        data: {
          status: ReminderStatus.CANCELLED,
          cancelledAt: new Date(),
          cancellationReason: reason || 'Customer cancelled appointment',
        },
      });

      // Write APPOINTMENT_CANCELLED to outbox in transaction
      await tx.notificationOutbox.create({
        data: {
          eventType: NotificationEventType.APPOINTMENT_CANCELLED,
          aggregateType: 'APPOINTMENT',
          aggregateId: appointmentId,
          payload: {
            appointmentId,
            organizationId: appointment.organizationId,
            cancelledByUserId: customerId,
            customerId: appointment.customerId,
            staffUserId: appointment.staffId
              ? (
                  await tx.orgStaff.findUnique({
                    where: { id: appointment.staffId },
                    select: { userId: true },
                  })
                )?.userId || null
              : null,
            serviceName: appointment.serviceName,
            scheduleVersion: appointment.scheduleVersion,
            cancellationReason: reason || 'Customer cancelled appointment',
          },
          status: OutboxStatus.PENDING,
        },
      });

      return tx.appointment.update({
        where: { id: appointmentId },
        data: {
          status: AppointmentStatus.CANCELLED,
          cancellationReason: reason,
          statusHistory: {
            create: {
              status: AppointmentStatus.CANCELLED,
              changedById: customerId,
              reason,
            },
          },
        },
      });
    });

    // Non-blocking WhatsApp notification (In-App & Email handled authoritatively via NotificationOutbox)
    this.appointmentWhatsAppService
      .notifyAppointmentCancelled(appointmentId, reason)
      .catch((err) => console.error('Failed WA appt cancelled', err));

    return result;
  }

  private businessAppointmentScope(
    scope: AppointmentBusinessScope,
    branchId?: string,
  ): { organizationId: string; branchId?: string | { in: string[] } } {
    if (!scope.organizationId) {
      throw new ForbiddenException('Organization required');
    }
    if (branchId && scope.branchIds && !scope.branchIds.includes(branchId)) {
      throw new ForbiddenException(
        'Cannot manage appointments for this branch',
      );
    }
    const branchFilter =
      branchId ?? (scope.branchIds && { in: [...scope.branchIds] });
    return { organizationId: scope.organizationId, branchId: branchFilter };
  }

  // 6. Business List Appointments
  async getBusinessAppointments(
    scope: AppointmentBusinessScope,
    branchId?: string,
  ) {
    const where = this.businessAppointmentScope(scope, branchId);

    return this.prisma.appointment.findMany({
      where,
      orderBy: { startTime: 'desc' },
      include: {
        customer: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
            phone: true,
          },
        },
        staff: {
          include: {
            user: {
              select: {
                id: true,
                firstName: true,
                lastName: true,
                email: true,
              },
            },
          },
        },
        service: true,
        branch: {
          select: { id: true, name: true, address: true, phone: true },
        },
        customerAddress: true,
      },
    });
  }

  // 7. Business List Pending
  async getPendingRequests(scope: AppointmentBusinessScope, branchId?: string) {
    const where = {
      ...this.businessAppointmentScope(scope, branchId),
      status: AppointmentStatus.PENDING_APPROVAL,
    };

    return this.prisma.appointment.findMany({
      where,
      orderBy: { startTime: 'asc' },
      include: {
        customer: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
            phone: true,
          },
        },
        service: true,
        branch: {
          select: { id: true, name: true, address: true, phone: true },
        },
        customerAddress: true,
      },
    });
  }

  private assertActiveProfessional(staff: {
    deletedAt: Date | null;
    user: { deletedAt: Date | null; accountStatus: AccountStatus };
  }) {
    if (
      staff.deletedAt ||
      staff.user.deletedAt ||
      staff.user.accountStatus !== AccountStatus.ACTIVE
    ) {
      throw new BadRequestException('Staff member is not active');
    }
  }

  // 8. Business Approve (Concurrency-safe)
  async approveAppointment(
    appointmentId: string,
    actor: AppointmentBusinessActor,
    staffId: string,
  ) {
    const { organizationId, userId: managerId } = actor;
    if (!staffId) throw new BadRequestException('A professional is required');
    const result = await this.prisma.$transaction(async (tx) => {
      const appointment = await this.lockAppointmentForMutation(
        tx,
        { id: appointmentId, ...this.businessAppointmentScope(actor) },
        'Cannot manage this appointment',
      );
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${appointment.branchId}))`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${staffId}))`;

      if (appointment.status !== AppointmentStatus.PENDING_APPROVAL) {
        throw new BadRequestException(
          'Appointment is not in PENDING_APPROVAL state',
        );
      }

      await this.lockProfessionalEligibility(
        tx,
        organizationId,
        appointment.branchId,
        appointment.serviceId,
        staffId,
      );

      // Verify staff qualification
      const assignment = await tx.staffServiceAssignment.findUnique({
        where: {
          staffId_serviceId: { staffId, serviceId: appointment.serviceId },
        },
      });
      if (!assignment) {
        throw new BadRequestException(
          'Staff member is not qualified for this service',
        );
      }

      // Verify staff member belongs to the organization and branch
      const staff = await tx.orgStaff.findUnique({
        where: { id: staffId },
        include: { branches: true, user: true },
      });
      if (!staff || staff.organizationId !== organizationId) {
        throw new ForbiddenException(
          'Staff member does not belong to this organization',
        );
      }
      if (!staffBelongsToBranch(staff, appointment.branchId)) {
        throw new ForbiddenException(
          'Staff member is not assigned to this branch',
        );
      }

      this.assertActiveProfessional(staff);

      if (appointment.startTime.getTime() <= Date.now()) {
        throw new BadRequestException(
          'Appointment cannot be approved after its start time',
        );
      }
      if (
        appointment.durationMins <= 0 ||
        appointment.endTime.getTime() - appointment.startTime.getTime() !==
          appointment.durationMins * 60000
      ) {
        throw new BadRequestException('Appointment duration is invalid');
      }
      const validation = await this.availabilityService.validateBookingSlot(
        tx,
        {
          branchId: appointment.branchId,
          serviceId: appointment.serviceId,
          startTime: appointment.startTime,
          endTime: appointment.endTime,
          requiredStaffId: staffId,
          excludeAppointmentId: appointment.id,
          existingPendingReservation: true,
        },
      );
      if (!validation.isAvailable) {
        throw new BadRequestException(
          'Staff member is not available for this time: ' + validation.reason,
        );
      }

      // 4. Assign and confirm atomically
      const confirmed = await tx.appointment.update({
        where: { id: appointmentId },
        data: {
          staffId,
          status: AppointmentStatus.CONFIRMED,
          statusHistory: {
            create: {
              status: AppointmentStatus.CONFIRMED,
              changedById: managerId,
            },
          },
        },
      });

      // Durable reminders in PostgreSQL
      const startTimeMs = confirmed.startTime.getTime();
      const nowMs = Date.now();
      const time24h = new Date(startTimeMs - 24 * 60 * 60 * 1000);
      const time1h = new Date(startTimeMs - 60 * 60 * 1000);

      const staffUser = confirmed.staffId
        ? await tx.orgStaff.findUnique({
            where: { id: confirmed.staffId },
            select: { userId: true },
          })
        : null;

      // 1. Reminders for Customer
      if (time24h.getTime() > nowMs) {
        await tx.appointmentReminder.create({
          data: {
            appointmentId,
            reminderType: ReminderType.BEFORE_24_HOURS,
            recipientType: ReminderRecipientType.CUSTOMER,
            recipientUserId: confirmed.customerId,
            scheduledFor: time24h,
            timezone: confirmed.timezone,
            scheduleVersion: confirmed.scheduleVersion,
            status: ReminderStatus.SCHEDULED,
          },
        });
      }
      if (time1h.getTime() > nowMs) {
        await tx.appointmentReminder.create({
          data: {
            appointmentId,
            reminderType: ReminderType.BEFORE_1_HOUR,
            recipientType: ReminderRecipientType.CUSTOMER,
            recipientUserId: confirmed.customerId,
            scheduledFor: time1h,
            timezone: confirmed.timezone,
            scheduleVersion: confirmed.scheduleVersion,
            status: ReminderStatus.SCHEDULED,
          },
        });
      }

      // 2. Reminders for Assigned Professional (if active & different user)
      if (staffUser?.userId && staffUser.userId !== confirmed.customerId) {
        if (time24h.getTime() > nowMs) {
          await tx.appointmentReminder.create({
            data: {
              appointmentId,
              reminderType: ReminderType.BEFORE_24_HOURS,
              recipientType: ReminderRecipientType.ASSIGNED_STAFF,
              recipientUserId: staffUser.userId,
              scheduledFor: time24h,
              timezone: confirmed.timezone,
              scheduleVersion: confirmed.scheduleVersion,
              status: ReminderStatus.SCHEDULED,
            },
          });
        }
        if (time1h.getTime() > nowMs) {
          await tx.appointmentReminder.create({
            data: {
              appointmentId,
              reminderType: ReminderType.BEFORE_1_HOUR,
              recipientType: ReminderRecipientType.ASSIGNED_STAFF,
              recipientUserId: staffUser.userId,
              scheduledFor: time1h,
              timezone: confirmed.timezone,
              scheduleVersion: confirmed.scheduleVersion,
              status: ReminderStatus.SCHEDULED,
            },
          });
        }
      }

      // 3. Emit APPOINTMENT_CONFIRMED into Outbox in transaction
      await tx.notificationOutbox.create({
        data: {
          eventType: NotificationEventType.APPOINTMENT_CONFIRMED,
          aggregateType: 'APPOINTMENT',
          aggregateId: appointmentId,
          payload: {
            appointmentId,
            organizationId: confirmed.organizationId,
            customerId: confirmed.customerId,
            staffUserId: staffUser?.userId || null,
            serviceName: confirmed.serviceName,
            startTime: confirmed.startTime.toISOString(),
            endTime: confirmed.endTime.toISOString(),
            timezone: confirmed.timezone,
          },
          status: OutboxStatus.PENDING,
        },
      });

      return confirmed;
    });

    // Non-blocking WhatsApp notification (In-App, Email & Reminders handled authoritatively via NotificationOutbox)
    this.appointmentWhatsAppService
      .notifyAppointmentConfirmed(result.id)
      .catch((err) => console.error('Failed WA appt confirmed', err));

    return result;
  }

  // 9. Business Reject
  async rejectAppointment(
    appointmentId: string,
    actor: AppointmentBusinessActor,
    reason?: string,
  ) {
    const { organizationId, userId: managerId } = actor;
    const result = await this.prisma.$transaction(async (tx) => {
      const appointment = await this.lockAppointmentForMutation(
        tx,
        { id: appointmentId, ...this.businessAppointmentScope(actor) },
        'Cannot manage this appointment',
      );
      if (appointment.status !== AppointmentStatus.PENDING_APPROVAL) {
        throw new BadRequestException(
          'Appointment is not in PENDING_APPROVAL state',
        );
      }

      // Cancel any scheduled reminders in transaction
      await tx.appointmentReminder.updateMany({
        where: { appointmentId, status: ReminderStatus.SCHEDULED },
        data: {
          status: ReminderStatus.CANCELLED,
          cancelledAt: new Date(),
          cancellationReason: reason || 'Appointment rejected by business',
        },
      });

      // Write APPOINTMENT_REJECTED to Outbox in transaction
      await tx.notificationOutbox.create({
        data: {
          eventType: NotificationEventType.APPOINTMENT_REJECTED,
          aggregateType: 'APPOINTMENT',
          aggregateId: appointmentId,
          payload: {
            appointmentId,
            organizationId,
            customerId: appointment.customerId,
            serviceName: appointment.serviceName,
            scheduleVersion: appointment.scheduleVersion,
            rejectionReason: reason || 'Appointment declined',
          },
          status: OutboxStatus.PENDING,
        },
      });

      return tx.appointment.update({
        where: { id: appointmentId },
        data: {
          status: AppointmentStatus.REJECTED,
          rejectionReason: reason,
          statusHistory: {
            create: {
              status: AppointmentStatus.REJECTED,
              changedById: managerId,
              reason,
            },
          },
        },
      });
    });

    // In-App & Email notifications handled authoritatively via NotificationOutbox
    return result;
  }

  // 10. General status update (with transition matrix enforcement)
  async updateAppointmentStatus(
    appointmentId: string,
    actor: AppointmentBusinessActor,
    status: AppointmentStatus,
    reason?: string,
  ) {
    const { organizationId, userId: managerId } = actor;
    // Formal transition matrix: only permit logically valid state changes
    const ALLOWED_TRANSITIONS: Partial<
      Record<AppointmentStatus, AppointmentStatus[]>
    > = {
      [AppointmentStatus.PENDING_APPROVAL]: [
        AppointmentStatus.REJECTED,
        AppointmentStatus.CANCELLED,
      ],
      [AppointmentStatus.CONFIRMED]: [
        AppointmentStatus.IN_PROGRESS,
        AppointmentStatus.CANCELLED,
        AppointmentStatus.NO_SHOW,
      ],
      [AppointmentStatus.IN_PROGRESS]: [
        AppointmentStatus.COMPLETED,
        AppointmentStatus.CANCELLED,
      ],
      // Terminal states — no further transitions permitted
      [AppointmentStatus.COMPLETED]: [],
      [AppointmentStatus.REJECTED]: [],
      [AppointmentStatus.CANCELLED]: [],
      [AppointmentStatus.NO_SHOW]: [],
    };

    const result = await this.prisma.$transaction(async (tx) => {
      const appointment = await this.lockAppointmentForMutation(
        tx,
        { id: appointmentId, ...this.businessAppointmentScope(actor) },
        'Cannot manage this appointment',
      );

      const allowedNext = ALLOWED_TRANSITIONS[appointment.status] ?? [];
      if (!allowedNext.includes(status)) {
        throw new BadRequestException(
          `Invalid status transition: ${appointment.status} → ${status}. Allowed next states: [${allowedNext.join(', ') || 'none'}]`,
        );
      }

      if (
        status === AppointmentStatus.CANCELLED ||
        status === AppointmentStatus.REJECTED
      ) {
        await tx.appointmentReminder.updateMany({
          where: { appointmentId, status: ReminderStatus.SCHEDULED },
          data: {
            status: ReminderStatus.CANCELLED,
            cancelledAt: new Date(),
            cancellationReason: reason || `Appointment marked as ${status}`,
          },
        });

        await tx.notificationOutbox.create({
          data: {
            eventType:
              status === AppointmentStatus.CANCELLED
                ? NotificationEventType.APPOINTMENT_CANCELLED
                : NotificationEventType.APPOINTMENT_REJECTED,
            aggregateType: 'APPOINTMENT',
            aggregateId: appointmentId,
            payload: {
              appointmentId,
              organizationId,
              customerId: appointment.customerId,
              staffUserId: appointment.staffId
                ? (
                    await tx.orgStaff.findUnique({
                      where: { id: appointment.staffId },
                      select: { userId: true },
                    })
                  )?.userId || null
                : null,
              serviceName: appointment.serviceName,
              scheduleVersion: appointment.scheduleVersion,
              cancellationReason: reason || `Appointment marked as ${status}`,
              rejectionReason: reason || `Appointment marked as ${status}`,
            },
            status: OutboxStatus.PENDING,
          },
        });
      }

      return tx.appointment.update({
        where: { id: appointmentId },
        data: {
          status,
          ...(status === AppointmentStatus.CANCELLED
            ? { cancellationReason: reason }
            : {}),
          ...(status === AppointmentStatus.REJECTED
            ? { rejectionReason: reason }
            : {}),
          statusHistory: {
            create: {
              status,
              changedById: managerId,
              reason,
            },
          },
        },
      });
    });

    // Non-outbox statuses (IN_PROGRESS, COMPLETED, NO_SHOW) still emit status notification
    if (
      status !== AppointmentStatus.CANCELLED &&
      status !== AppointmentStatus.REJECTED
    ) {
      this.notificationsService
        .createNotification({
          recipientId: result.customerId,
          type: 'APPOINTMENT_STATUS_CHANGED',
          title: 'Appointment Status Updated',
          body: `Your appointment status is now ${status}.`,
          actionUrl: `/my-appointments/${result.id}`,
        })
        .catch(console.error);
    }

    // Non-blocking WhatsApp notifications (In-App & Email handled authoritatively via NotificationOutbox)
    if (status === AppointmentStatus.CANCELLED) {
      this.appointmentWhatsAppService
        .notifyAppointmentCancelled(appointmentId, reason)
        .catch((err) => console.error('Failed WA appt cancelled', err));
    }

    return result;
  }

  // 11. Reschedule Appointment
  async rescheduleAppointment(params: {
    appointmentId: string;
    actor:
      | ({ kind: 'business' } & AppointmentBusinessActor)
      | { kind: 'customer'; userId: string };
    newStartTime: Date;
    newEndTime: Date;
    reason?: string;
  }) {
    const { appointmentId, actor, newStartTime, newEndTime, reason } = params;

    const scope =
      actor.kind === 'business'
        ? this.businessAppointmentScope(actor)
        : { customerId: actor.userId };
    const result = await this.prisma.$transaction(async (tx) => {
      const appointment = await this.lockAppointmentForMutation(
        tx,
        { id: appointmentId, ...scope },
        'Cannot reschedule this appointment',
      );
      if (
        appointment.status !== AppointmentStatus.PENDING_APPROVAL &&
        appointment.status !== AppointmentStatus.CONFIRMED
      ) {
        throw new BadRequestException(
          'Cannot reschedule appointment in status ' + appointment.status,
        );
      }
      const start = newStartTime.getTime();
      const end = newEndTime.getTime();
      if (
        !Number.isFinite(start) ||
        !Number.isFinite(end) ||
        start >= end ||
        start <= Date.now()
      ) {
        throw new BadRequestException(
          'Reschedule requires a valid future time range',
        );
      }
      if (end - start !== appointment.durationMins * 60000) {
        throw new BadRequestException(
          'Reschedule must preserve the appointment duration',
        );
      }
      if (
        appointment.status === AppointmentStatus.CONFIRMED &&
        !appointment.staffId
      ) {
        throw new BadRequestException(
          'Confirmed appointment must have an assigned professional',
        );
      }

      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${appointment.branchId}))`;
      if (appointment.staffId) {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${appointment.staffId}))`;
      }
      const validation = await this.availabilityService.validateBookingSlot(
        tx,
        {
          branchId: appointment.branchId,
          serviceId: appointment.serviceId,
          startTime: newStartTime,
          endTime: newEndTime,
          requiredStaffId: appointment.staffId ?? undefined,
          excludeAppointmentId: appointment.id,
        },
      );
      if (!validation.isAvailable) {
        throw new BadRequestException(
          validation.reason || 'Time slot is no longer available',
        );
      }
      if (
        start === appointment.startTime.getTime() &&
        end === appointment.endTime.getTime()
      ) {
        return { appointment, oldStartTime: null };
      }

      // Cancel existing active reminders
      await tx.appointmentReminder.updateMany({
        where: { appointmentId, status: ReminderStatus.SCHEDULED },
        data: {
          status: ReminderStatus.CANCELLED,
          cancelledAt: new Date(),
          cancellationReason: 'RESCHEDULED',
        },
      });

      const updated = await tx.appointment.update({
        where: { id: appointmentId },
        data: {
          startTime: newStartTime,
          endTime: newEndTime,
          scheduleVersion: { increment: 1 },
          statusHistory: {
            create: {
              status: appointment.status,
              changedById: actor.userId,
              reason: reason || 'Appointment rescheduled',
            },
          },
        },
      });

      // If appointment was CONFIRMED, create new version reminders
      if (updated.status === AppointmentStatus.CONFIRMED) {
        const startTimeMs = newStartTime.getTime();
        const nowMs = Date.now();
        const time24h = new Date(startTimeMs - 24 * 60 * 60 * 1000);
        const time1h = new Date(startTimeMs - 60 * 60 * 1000);

        if (time24h.getTime() > nowMs) {
          await tx.appointmentReminder.create({
            data: {
              appointmentId,
              reminderType: ReminderType.BEFORE_24_HOURS,
              recipientType: ReminderRecipientType.CUSTOMER,
              recipientUserId: updated.customerId,
              scheduledFor: time24h,
              timezone: updated.timezone,
              scheduleVersion: updated.scheduleVersion,
              status: ReminderStatus.SCHEDULED,
            },
          });
        }
        if (time1h.getTime() > nowMs) {
          await tx.appointmentReminder.create({
            data: {
              appointmentId,
              reminderType: ReminderType.BEFORE_1_HOUR,
              recipientType: ReminderRecipientType.CUSTOMER,
              recipientUserId: updated.customerId,
              scheduledFor: time1h,
              timezone: updated.timezone,
              scheduleVersion: updated.scheduleVersion,
              status: ReminderStatus.SCHEDULED,
            },
          });
        }

        if (updated.staffId) {
          const staffUser = await tx.orgStaff.findUnique({
            where: { id: updated.staffId },
            select: { userId: true },
          });
          if (staffUser?.userId && staffUser.userId !== updated.customerId) {
            if (time24h.getTime() > nowMs) {
              await tx.appointmentReminder.create({
                data: {
                  appointmentId,
                  reminderType: ReminderType.BEFORE_24_HOURS,
                  recipientType: ReminderRecipientType.ASSIGNED_STAFF,
                  recipientUserId: staffUser.userId,
                  scheduledFor: time24h,
                  timezone: updated.timezone,
                  scheduleVersion: updated.scheduleVersion,
                  status: ReminderStatus.SCHEDULED,
                },
              });
            }
            if (time1h.getTime() > nowMs) {
              await tx.appointmentReminder.create({
                data: {
                  appointmentId,
                  reminderType: ReminderType.BEFORE_1_HOUR,
                  recipientType: ReminderRecipientType.ASSIGNED_STAFF,
                  recipientUserId: staffUser.userId,
                  scheduledFor: time1h,
                  timezone: updated.timezone,
                  scheduleVersion: updated.scheduleVersion,
                  status: ReminderStatus.SCHEDULED,
                },
              });
            }
          }
        }
      }

      // Write APPOINTMENT_RESCHEDULED to Outbox in transaction
      await tx.notificationOutbox.create({
        data: {
          eventType: NotificationEventType.APPOINTMENT_RESCHEDULED,
          aggregateType: 'APPOINTMENT',
          aggregateId: appointmentId,
          payload: {
            appointmentId,
            organizationId: updated.organizationId,
            customerId: updated.customerId,
            staffUserId: updated.staffId
              ? (
                  await tx.orgStaff.findUnique({
                    where: { id: updated.staffId },
                    select: { userId: true },
                  })
                )?.userId || null
              : null,
            oldStartTime: appointment.startTime.toISOString(),
            newStartTime: newStartTime.toISOString(),
            serviceName: updated.serviceName,
            timezone: updated.timezone,
            scheduleVersion: updated.scheduleVersion,
            reason,
          },
          status: OutboxStatus.PENDING,
        },
      });

      return { appointment: updated, oldStartTime: appointment.startTime };
    });

    if (result.oldStartTime) {
      void this.appointmentWhatsAppService
        .notifyAppointmentRescheduled({
          appointmentId,
          oldStartTime: result.oldStartTime,
          newStartTime: result.appointment.startTime,
          timezone: result.appointment.timezone,
        })
        .catch((error: unknown) =>
          console.error('Failed WA appointment reschedule', error),
        );
    }
    return result.appointment;
  }

  // 12. Get Eligible Staff for Appointment
  async getEligibleStaffForAppointment(
    appointmentId: string,
    scope: AppointmentBusinessScope,
  ) {
    const appointment = await this.prisma.appointment.findUnique({
      where: { id: appointmentId, ...this.businessAppointmentScope(scope) },
      include: { service: true },
    });

    if (!appointment) {
      throw new ForbiddenException('Cannot access this appointment');
    }

    // 1. Get staff assigned to this service
    const assignments = await this.prisma.staffServiceAssignment.findMany({
      where: {
        serviceId: appointment.serviceId,
        staff: activeBranchStaff(
          appointment.organizationId,
          appointment.branchId,
        ),
      },
      include: {
        staff: {
          include: {
            user: { select: { id: true, firstName: true, lastName: true } },
          },
        },
      },
    });

    return Promise.all(
      assignments.map(async ({ staff }) => {
        const validation =
          appointment.startTime.getTime() <= Date.now()
            ? { isAvailable: false, reason: 'Appointment has already started' }
            : await this.availabilityService.validateBookingSlot(this.prisma, {
                branchId: appointment.branchId,
                serviceId: appointment.serviceId,
                startTime: appointment.startTime,
                endTime: appointment.endTime,
                requiredStaffId: staff.id,
                excludeAppointmentId: appointment.id,
                existingPendingReservation:
                  appointment.status === AppointmentStatus.PENDING_APPROVAL,
              });
        return {
          staffId: staff.id,
          user: staff.user,
          isAvailable: validation.isAvailable,
          reason: validation.reason ?? null,
        };
      }),
    );
  }

  // 12. Business Services Management
  async getBusinessServices(
    organizationId: string,
    branchId?: string,
    categoryId?: string,
  ) {
    const where: Prisma.BusinessServiceWhereInput = {
      organizationId,
      deletedAt: null,
    };
    if (branchId) where.branchId = branchId;
    if (categoryId !== undefined) {
      if (categoryId === 'uncategorized' || categoryId === 'null') {
        where.categoryId = null;
      } else if (categoryId) {
        where.categoryId = categoryId;
      }
    }

    return this.prisma.businessService.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      include: {
        branch: { select: { id: true, name: true } },
        category: {
          select: { id: true, name: true, description: true, isActive: true },
        },
        staffAssignments: {
          include: {
            staff: {
              include: {
                user: {
                  select: {
                    id: true,
                    firstName: true,
                    lastName: true,
                    email: true,
                  },
                },
              },
            },
          },
        },
      },
    });
  }

  async createBusinessService(
    organizationId: string,
    data: {
      branchId?: string;
      categoryId?: string;
      name: string;
      description?: string;
      durationMins: number;
      price?: number;
      currency?: string;
      bufferBeforeMins?: number;
      bufferAfterMins?: number;
      locationType?: ServiceLocationType;
      staffIds?: string[];
    },
    branchIds?: readonly string[],
  ) {
    let resolvedBranchId = data.branchId;
    if (!resolvedBranchId) {
      const defaultBranch = await this.prisma.retailBranch.findFirst({
        where: {
          organizationId,
          isActive: true,
          id: branchIds ? { in: [...branchIds] } : undefined,
        },
        orderBy: { createdAt: 'asc' },
      });
      if (!defaultBranch) {
        throw new BadRequestException(
          'Organization does not have an active branch to host services',
        );
      }
      resolvedBranchId = defaultBranch.id;
    } else {
      const branch = await this.prisma.retailBranch.findUnique({
        where: { id: resolvedBranchId },
      });
      if (!branch || branch.organizationId !== organizationId) {
        throw new ForbiddenException('Invalid branch for this organization');
      }
    }

    this.businessAppointmentScope(
      { organizationId, branchIds },
      resolvedBranchId,
    );

    let resolvedCategoryId: string | null = null;
    if (data.categoryId) {
      const category = await this.prisma.serviceCategory.findUnique({
        where: { id: data.categoryId },
      });
      if (
        !category ||
        category.organizationId !== organizationId ||
        category.deletedAt
      ) {
        throw new BadRequestException(
          'Invalid service category for this organization',
        );
      }
      resolvedCategoryId = category.id;
    }

    return this.prisma.$transaction(async (tx) => {
      if (this.usageCounterService) {
        await this.usageCounterService.enforceAndIncrementInTransaction(
          tx,
          organizationId,
          'APPOINTMENT_SERVICES',
          1,
        );
      }

      const service = await tx.businessService.create({
        data: {
          organizationId,
          branchId: resolvedBranchId,
          categoryId: resolvedCategoryId,
          name: data.name,
          description: data.description,
          durationMins: data.durationMins,
          price: data.price ?? 0,
          currency: data.currency ?? 'AUD',
          bufferBeforeMins: data.bufferBeforeMins ?? 0,
          bufferAfterMins: data.bufferAfterMins ?? 0,
          isActive: true,
          locationType: data.locationType ?? ServiceLocationType.AT_BRANCH,
        },
      });

      if (data.staffIds && data.staffIds.length > 0) {
        // Verify staff belong to the org
        const validStaff = await tx.orgStaff.findMany({
          where: {
            id: { in: data.staffIds },
            ...(branchIds
              ? activeBranchStaff(organizationId, resolvedBranchId)
              : { organizationId }),
          },
        });

        if (branchIds && validStaff.length !== new Set(data.staffIds).size) {
          throw new ForbiddenException(
            'Cannot assign a professional outside the service branch',
          );
        }
        for (const staff of validStaff) {
          await tx.staffServiceAssignment.create({
            data: {
              serviceId: service.id,
              staffId: staff.id,
            },
          });
        }
      }

      return tx.businessService.findUnique({
        where: { id: service.id },
        include: {
          branch: { select: { id: true, name: true } },
          category: {
            select: { id: true, name: true, description: true, isActive: true },
          },
          staffAssignments: {
            include: {
              staff: {
                include: {
                  user: {
                    select: {
                      id: true,
                      firstName: true,
                      lastName: true,
                      email: true,
                    },
                  },
                },
              },
            },
          },
        },
      });
    });
  }

  async updateBusinessService(
    organizationId: string,
    serviceId: string,
    data: {
      categoryId?: string | null;
      name?: string;
      description?: string;
      durationMins?: number;
      price?: number;
      currency?: string;
      bufferBeforeMins?: number;
      bufferAfterMins?: number;
      isActive?: boolean;
      locationType?: ServiceLocationType;
      staffIds?: string[];
    },
    branchIds?: readonly string[],
  ) {
    const existing = await this.prisma.businessService.findUnique({
      where: { id: serviceId },
    });
    if (!existing || existing.organizationId !== organizationId) {
      throw new NotFoundException('Service not found for this organization');
    }
    this.businessAppointmentScope(
      { organizationId, branchIds },
      existing.branchId,
    );

    const categoryUpdate: { categoryId?: string | null } = {};
    if (data.categoryId !== undefined) {
      if (data.categoryId === null || data.categoryId === '') {
        categoryUpdate.categoryId = null;
      } else {
        const cat = await this.prisma.serviceCategory.findUnique({
          where: { id: data.categoryId },
        });
        if (!cat || cat.organizationId !== organizationId || cat.deletedAt) {
          throw new BadRequestException(
            'Invalid service category for this organization',
          );
        }
        categoryUpdate.categoryId = cat.id;
      }
    }

    return this.prisma.$transaction(async (tx) => {
      let currentActive = existing.isActive;
      let currentDeletedAt = existing.deletedAt;
      if (typeof (tx as any).$queryRaw === 'function') {
        const rows = await (tx as any).$queryRaw<
          Array<{ isActive: boolean; deletedAt: Date | null }>
        >`SELECT "isActive", "deletedAt" FROM "BusinessService" WHERE id = ${serviceId} FOR UPDATE`;
        if (rows[0]) {
          currentActive = rows[0].isActive;
          currentDeletedAt = rows[0].deletedAt;
        }
      }

      const activating =
        this.usageCounterService &&
        !currentDeletedAt &&
        !currentActive &&
        data.isActive === true;
      const deactivating =
        this.usageCounterService &&
        !currentDeletedAt &&
        currentActive &&
        data.isActive === false;

      if (activating) {
        await this.usageCounterService!.enforceAndIncrementInTransaction(
          tx,
          organizationId,
          'APPOINTMENT_SERVICES',
          1,
        );
      }

      const updateData: Prisma.BusinessServiceUpdateInput = {
        ...categoryUpdate,
        name: data.name,
        description: data.description,
        durationMins: data.durationMins,
        price: data.price,
        currency: data.currency,
        bufferBeforeMins: data.bufferBeforeMins,
        bufferAfterMins: data.bufferAfterMins,
        isActive: data.isActive,
      };
      if (data.locationType !== undefined) {
        updateData.locationType = data.locationType;
      }

      await tx.businessService.update({
        where: { id: serviceId },
        data: updateData,
      });

      if (deactivating) {
        await this.usageCounterService!.decrementCounterInTransaction(
          tx,
          organizationId,
          'APPOINTMENT_SERVICES',
          1,
        );
      }

      if (data.staffIds !== undefined) {
        await tx.staffServiceAssignment.deleteMany({
          where: { serviceId },
        });

        if (data.staffIds.length > 0) {
          const validStaff = await tx.orgStaff.findMany({
            where: {
              id: { in: data.staffIds },
              ...(branchIds
                ? activeBranchStaff(organizationId, existing.branchId)
                : { organizationId }),
            },
          });

          if (branchIds && validStaff.length !== new Set(data.staffIds).size) {
            throw new ForbiddenException(
              'Cannot assign a professional outside the service branch',
            );
          }
          for (const staff of validStaff) {
            await tx.staffServiceAssignment.create({
              data: {
                serviceId,
                staffId: staff.id,
              },
            });
          }
        }
      }

      return tx.businessService.findUnique({
        where: { id: serviceId },
        include: {
          branch: { select: { id: true, name: true } },
          category: {
            select: { id: true, name: true, description: true, isActive: true },
          },
          staffAssignments: {
            include: {
              staff: {
                include: {
                  user: {
                    select: {
                      id: true,
                      firstName: true,
                      lastName: true,
                      email: true,
                    },
                  },
                },
              },
            },
          },
        },
      });
    });
  }

  async deleteBusinessService(
    organizationId: string,
    serviceId: string,
    branchIds?: readonly string[],
  ) {
    const existing = await this.prisma.businessService.findUnique({
      where: { id: serviceId },
    });
    if (!existing || existing.organizationId !== organizationId) {
      throw new NotFoundException('Service not found');
    }
    this.businessAppointmentScope(
      { organizationId, branchIds },
      existing.branchId,
    );

    const wasActive = existing.isActive && !existing.deletedAt;

    if (
      this.usageCounterService &&
      typeof this.prisma.$transaction === 'function'
    ) {
      return this.prisma.$transaction(async (tx) => {
        let txWasActive = wasActive;
        if (typeof (tx as any).$queryRaw === 'function') {
          const rows = await (tx as any).$queryRaw<
            Array<{ isActive: boolean; deletedAt: Date | null }>
          >`SELECT "isActive", "deletedAt" FROM "BusinessService" WHERE id = ${serviceId} FOR UPDATE`;
          if (rows[0]) {
            txWasActive = rows[0].isActive && !rows[0].deletedAt;
          }
        }
        const updated = await tx.businessService.update({
          where: { id: serviceId },
          data: {
            isActive: false,
            deletedAt: new Date(),
          },
        });
        if (txWasActive) {
          await this.usageCounterService!.decrementCounterInTransaction(
            tx,
            organizationId,
            'APPOINTMENT_SERVICES',
            1,
          );
        }
        return updated;
      });
    }

    // Soft delete by setting deletedAt and isActive: false
    return this.prisma.businessService.update({
      where: { id: serviceId },
      data: {
        isActive: false,
        deletedAt: new Date(),
      },
    });
  }

  // 13. Service Categories Management
  async getServiceCategories(organizationId: string, includeInactive = false) {
    const where: Prisma.ServiceCategoryWhereInput = {
      organizationId,
      deletedAt: null,
      ...(!includeInactive ? { isActive: true } : {}),
    };

    return this.prisma.serviceCategory.findMany({
      where,
      orderBy: { name: 'asc' },
      include: {
        _count: {
          select: {
            services: {
              where: { deletedAt: null },
            },
          },
        },
      },
    });
  }

  async createServiceCategory(
    organizationId: string,
    data: { name: string; description?: string; isActive?: boolean },
  ) {
    const normalizedName = data.name.trim();
    if (!normalizedName) {
      throw new BadRequestException('Category name cannot be empty');
    }

    const existingActive = await this.prisma.serviceCategory.findFirst({
      where: {
        organizationId,
        deletedAt: null,
        name: { equals: normalizedName, mode: 'insensitive' },
      },
    });
    if (existingActive) {
      throw new BadRequestException(
        `Category '${normalizedName}' already exists in this organization`,
      );
    }

    // If a soft-deleted category with the exact same normalized name exists, revive and update it
    // to preserve uniqueness constraint on @@unique([organizationId, name])
    const existingDeleted = await this.prisma.serviceCategory.findFirst({
      where: {
        organizationId,
        deletedAt: { not: null },
        name: { equals: normalizedName, mode: 'insensitive' },
      },
    });

    if (existingDeleted) {
      return this.prisma.serviceCategory.update({
        where: { id: existingDeleted.id },
        data: {
          name: normalizedName,
          description: data.description?.trim(),
          isActive: data.isActive ?? true,
          deletedAt: null,
        },
        include: {
          _count: {
            select: {
              services: {
                where: { deletedAt: null },
              },
            },
          },
        },
      });
    }

    return this.prisma.serviceCategory.create({
      data: {
        organizationId,
        name: normalizedName,
        description: data.description?.trim(),
        isActive: data.isActive ?? true,
      },
      include: {
        _count: {
          select: {
            services: {
              where: { deletedAt: null },
            },
          },
        },
      },
    });
  }

  async updateServiceCategory(
    organizationId: string,
    categoryId: string,
    data: { name?: string; description?: string; isActive?: boolean },
  ) {
    const existing = await this.prisma.serviceCategory.findUnique({
      where: { id: categoryId },
    });
    if (
      !existing ||
      existing.organizationId !== organizationId ||
      existing.deletedAt
    ) {
      throw new NotFoundException('Service category not found');
    }

    const nameUpdate: { name?: string } = {};
    if (data.name !== undefined) {
      const normalizedName = data.name.trim();
      if (!normalizedName) {
        throw new BadRequestException('Category name cannot be empty');
      }

      const duplicate = await this.prisma.serviceCategory.findFirst({
        where: {
          organizationId,
          deletedAt: null,
          id: { not: categoryId },
          name: { equals: normalizedName, mode: 'insensitive' },
        },
      });
      if (duplicate) {
        throw new BadRequestException(
          `Category '${normalizedName}' already exists in this organization`,
        );
      }
      nameUpdate.name = normalizedName;
    }

    return this.prisma.serviceCategory.update({
      where: { id: categoryId },
      data: {
        ...nameUpdate,
        ...(data.description !== undefined
          ? { description: data.description?.trim() }
          : {}),
        ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
      },
      include: {
        _count: {
          select: {
            services: {
              where: { deletedAt: null },
            },
          },
        },
      },
    });
  }

  async deleteServiceCategory(organizationId: string, categoryId: string) {
    const existing = await this.prisma.serviceCategory.findUnique({
      where: { id: categoryId },
      include: {
        services: {
          where: { deletedAt: null },
        },
      },
    });
    if (
      !existing ||
      existing.organizationId !== organizationId ||
      existing.deletedAt
    ) {
      throw new NotFoundException('Service category not found');
    }

    if (existing.services.length > 0) {
      throw new BadRequestException(
        `Cannot delete category '${existing.name}' because it contains ${existing.services.length} active service(s). Reassign or unassign services first.`,
      );
    }

    await this.prisma.serviceCategory.update({
      where: { id: categoryId },
      data: {
        isActive: false,
        deletedAt: new Date(),
      },
    });

    return { success: true, message: 'Category deleted successfully' };
  }

  async assignServiceCategory(
    organizationId: string,
    serviceId: string,
    categoryId: string | null,
  ) {
    const service = await this.prisma.businessService.findUnique({
      where: { id: serviceId },
    });
    if (
      !service ||
      service.organizationId !== organizationId ||
      service.deletedAt
    ) {
      throw new NotFoundException('Service not found');
    }

    if (categoryId) {
      const category = await this.prisma.serviceCategory.findUnique({
        where: { id: categoryId },
      });
      if (
        !category ||
        category.organizationId !== organizationId ||
        category.deletedAt
      ) {
        throw new ForbiddenException(
          'Invalid service category for this organization',
        );
      }
    }

    return this.prisma.businessService.update({
      where: { id: serviceId },
      data: { categoryId: categoryId || null },
      include: {
        branch: { select: { id: true, name: true } },
        category: {
          select: { id: true, name: true, description: true, isActive: true },
        },
      },
    });
  }

  // 13. Business Staff & Availability Overview
  private staffDirectoryScope(
    scope: AppointmentBusinessScope,
  ): Prisma.OrgStaffWhereInput {
    return {
      organizationId: scope.organizationId,
      deletedAt: null,
      ...(scope.branchIds && {
        OR: [
          { retailBranchId: { in: [...scope.branchIds] } },
          { branches: { some: { branchId: { in: [...scope.branchIds] } } } },
        ],
      }),
    };
  }

  async getBusinessStaff(scope: AppointmentBusinessScope) {
    return this.prisma.orgStaff.findMany({
      where: this.staffDirectoryScope(scope),
      include: {
        user: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
            accountStatus: true,
          },
        },
        retailBranch: { select: { id: true, name: true } },
        branches: { include: { branch: { select: { id: true, name: true } } } },
        serviceAssignments: {
          include: {
            service: {
              select: { id: true, name: true, durationMins: true, price: true },
            },
          },
        },
        workingHours: {
          orderBy: { dayOfWeek: 'asc' },
        },
      },
    });
  }

  // 13b. Add Staff Member to Business
  async addBusinessStaff(
    organizationId: string,
    data: {
      email: string;
      firstName: string;
      lastName?: string;
      phone?: string;
      serviceIds?: string[];
      workingHours?: Array<{
        dayOfWeek: number;
        startTime: string;
        endTime: string;
        isWorking: boolean;
      }>;
    },
    branchIds?: readonly string[],
  ) {
    if (branchIds) {
      throw new ForbiddenException(
        'Organization-wide access is required to add or reactivate staff',
      );
    }
    const normalizedEmail = data.email.trim().toLowerCase();

    // Validate supplied serviceIds belong to this organization
    if (data.serviceIds && data.serviceIds.length > 0) {
      const validServices = await this.prisma.businessService.findMany({
        where: { id: { in: data.serviceIds }, organizationId, deletedAt: null },
        select: { id: true },
      });
      const validIds = new Set(validServices.map((s) => s.id));
      const invalid = data.serviceIds.filter((id) => !validIds.has(id));
      if (invalid.length > 0) {
        throw new BadRequestException(
          `Invalid or inactive service(s) for this organization: ${invalid.join(', ')}`,
        );
      }
    }

    return this.prisma.$transaction(async (tx) => {
      // 1. Find or create user account
      let targetUser = await tx.user.findUnique({
        where: { email: normalizedEmail },
      });

      if (targetUser) {
        // Check for existing active membership in this org
        const existingStaff = await tx.orgStaff.findUnique({
          where: {
            userId_organizationId: { userId: targetUser.id, organizationId },
          },
        });
        if (existingStaff && !existingStaff.deletedAt) {
          throw new BadRequestException(
            'A staff member with this email is already a member of your organization.',
          );
        }
        if (existingStaff && existingStaff.deletedAt) {
          if (this.usageCounterService) {
            await this.usageCounterService.enforceAndIncrementInTransaction(
              tx,
              organizationId,
              'APPOINTMENT_STAFF',
              1,
            );
          }
          if (
            existingStaff.role === UserRole.ADMIN &&
            typeof (tx as any).$queryRaw === 'function'
          ) {
            await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${organizationId} FOR UPDATE`;
          }
          // Re-activate the soft-deleted record
          const reactivated = await tx.orgStaff.update({
            where: { id: existingStaff.id },
            data: { deletedAt: null },
          });
          await this._assignServicesAndHours(tx, reactivated.id, data);
          return this._fetchStaffProfile(tx, reactivated.id);
        }
      } else {
        // Create a new pending-verification account with a random irreversible password.
        // The staff member must set their own password via the forgot-password flow.
        const randomPassword = crypto.randomBytes(32).toString('hex');
        const hashedPassword = await bcrypt.hash(randomPassword, 10);

        targetUser = await tx.user.create({
          data: {
            email: normalizedEmail,
            password: hashedPassword,
            firstName: data.firstName.trim(),
            lastName: (data.lastName ?? data.firstName).trim(),
            phone: data.phone?.trim() || null,
            role: UserRole.ORG_STAFF,
            accountStatus: 'PENDING_VERIFICATION' as any,
          },
        });
      }

      if (this.usageCounterService) {
        await this.usageCounterService.enforceAndIncrementInTransaction(
          tx,
          organizationId,
          'APPOINTMENT_STAFF',
          1,
        );
      }

      // 2. Create OrgStaff record
      const orgStaff = await tx.orgStaff.create({
        data: {
          userId: targetUser.id,
          organizationId,
          role: UserRole.ORG_STAFF,
        },
      });

      // 3. Assign services and working hours
      await this._assignServicesAndHours(tx, orgStaff.id, data);

      return this._fetchStaffProfile(tx, orgStaff.id);
    });
  }

  private async _assignServicesAndHours(
    tx: Prisma.TransactionClient,
    orgStaffId: string,
    data: {
      serviceIds?: string[];
      workingHours?: Array<{
        dayOfWeek: number;
        startTime: string;
        endTime: string;
        isWorking: boolean;
      }>;
    },
  ) {
    if (data.serviceIds && data.serviceIds.length > 0) {
      for (const serviceId of data.serviceIds) {
        await tx.staffServiceAssignment.upsert({
          where: { staffId_serviceId: { staffId: orgStaffId, serviceId } },
          create: { staffId: orgStaffId, serviceId },
          update: {},
        });
      }
    }
    if (data.workingHours && data.workingHours.length > 0) {
      await tx.staffWorkingHours.deleteMany({ where: { staffId: orgStaffId } });
      const toCreate = data.workingHours
        .filter((wh) => wh.isWorking)
        .map((wh) => ({
          staffId: orgStaffId,
          dayOfWeek: wh.dayOfWeek,
          startTime: wh.startTime,
          endTime: wh.endTime,
        }));
      if (toCreate.length > 0) {
        await tx.staffWorkingHours.createMany({ data: toCreate });
      }
    }
  }

  private async _fetchStaffProfile(
    tx: Prisma.TransactionClient,
    orgStaffId: string,
  ) {
    return tx.orgStaff.findUnique({
      where: { id: orgStaffId },
      include: {
        user: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
            phone: true,
            accountStatus: true,
          },
        },
        serviceAssignments: {
          include: {
            service: {
              select: { id: true, name: true, durationMins: true, price: true },
            },
          },
        },
        workingHours: { orderBy: { dayOfWeek: 'asc' } },
      },
    });
  }

  // 14. Business Customers List (Customers who booked appointments)
  async getBusinessCustomers(scope: AppointmentBusinessScope) {
    const appointments = await this.prisma.appointment.findMany({
      where: this.businessAppointmentScope(scope),
      orderBy: { createdAt: 'desc' },
      include: {
        customer: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
            phone: true,
            createdAt: true,
          },
        },
        service: { select: { name: true } },
      },
    });

    const customerMap = new Map<string, any>();
    for (const appt of appointments) {
      const cust = appt.customer;
      if (!cust) continue;

      if (!customerMap.has(cust.id)) {
        customerMap.set(cust.id, {
          id: cust.id,
          firstName: cust.firstName,
          lastName: cust.lastName,
          email: cust.email,
          phone: cust.phone,
          firstSeen: cust.createdAt,
          totalAppointments: 1,
          lastAppointmentDate: appt.startTime,
          lastServiceName: appt.service?.name,
        });
      } else {
        const existing = customerMap.get(cust.id);
        existing.totalAppointments += 1;
      }
    }

    return Array.from(customerMap.values());
  }

  // 14b. Customer Appointment History (Business View)
  async getCustomerAppointmentHistory(
    scope: AppointmentBusinessScope,
    customerId: string,
    filters?: {
      status?: AppointmentStatus;
      startDate?: string;
      endDate?: string;
      search?: string;
    },
  ) {
    // 2. Fetch all appointments for this customer in this organization
    const orgAppointments = await this.prisma.appointment.findMany({
      where: {
        ...this.businessAppointmentScope(scope),
        customerId,
        deletedAt: null,
      },
      orderBy: { startTime: 'desc' },
      include: {
        service: {
          select: {
            id: true,
            name: true,
            description: true,
            durationMins: true,
            price: true,
            currency: true,
          },
        },
        staff: {
          include: {
            user: {
              select: {
                id: true,
                firstName: true,
                lastName: true,
                email: true,
              },
            },
          },
        },
        branch: {
          select: {
            id: true,
            name: true,
          },
        },
      },
    });

    if (!orgAppointments.length) {
      throw new NotFoundException('Customer history not found');
    }

    const customer = await this.prisma.user.findUnique({
      where: { id: customerId },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        email: true,
        phone: true,
        createdAt: true,
      },
    });

    if (!customer) {
      throw new NotFoundException('Customer history not found');
    }

    // 4. Calculate summary metrics from actual appointments
    const now = new Date();
    const summary = {
      total: orgAppointments.length,
      completed: orgAppointments.filter(
        (a) => a.status === AppointmentStatus.COMPLETED,
      ).length,
      upcoming: orgAppointments.filter(
        (a) =>
          (a.status === AppointmentStatus.CONFIRMED ||
            a.status === AppointmentStatus.PENDING_APPROVAL ||
            a.status === AppointmentStatus.IN_PROGRESS) &&
          new Date(a.startTime) >= now,
      ).length,
      cancelled: orgAppointments.filter(
        (a) =>
          a.status === AppointmentStatus.CANCELLED ||
          a.status === AppointmentStatus.REJECTED ||
          a.status === AppointmentStatus.NO_SHOW,
      ).length,
    };

    // Business-history filters use today's organization calendar. Appointment
    // display remains tied to each record's immutable booking timezone.
    const filterTimezone = await this.getOrganizationTimezone(
      scope.organizationId,
    );

    // 5. Apply filters if provided
    let filteredAppointments = orgAppointments;

    if (filters?.status) {
      filteredAppointments = filteredAppointments.filter(
        (a) => a.status === filters.status,
      );
    }

    if (filters?.startDate || filters?.endDate) {
      const from = filters.startDate
        ? businessDate(filters.startDate, filterTimezone).toMillis()
        : -Infinity;
      const until = filters.endDate
        ? businessDate(filters.endDate, filterTimezone)
            .plus({ days: 1 })
            .toMillis()
        : Infinity;
      filteredAppointments = filteredAppointments.filter(
        (a) => a.startTime.getTime() >= from && a.startTime.getTime() < until,
      );
    }

    if (filters?.search) {
      const q = filters.search.toLowerCase().trim();
      filteredAppointments = filteredAppointments.filter(
        (a) =>
          a.serviceName.toLowerCase().includes(q) ||
          a.id.toLowerCase().includes(q) ||
          (a.staff?.user &&
            `${a.staff.user.firstName} ${a.staff.user.lastName}`
              .toLowerCase()
              .includes(q)),
      );
    }

    return {
      customer,
      summary,
      appointments: filteredAppointments,
      filterTimezone,
    };
  }

  // 15. Time Off / Availability Blocks Management (Phase 5)
  async getTimeOffBlocks(
    scope: AppointmentBusinessScope,
    filters?: { staffId?: string; startDate?: string; endDate?: string },
  ) {
    const where: Prisma.StaffTimeOffWhereInput = {
      organizationId: scope.organizationId,
      deletedAt: null,
      ...(scope.branchIds && { staff: this.staffDirectoryScope(scope) }),
    };

    if (filters?.staffId) {
      where.staffId = filters.staffId;
    }

    if (filters?.startDate || filters?.endDate) {
      where.AND = [];
      if (filters?.startDate) {
        where.AND.push({ endTime: { gte: new Date(filters.startDate) } });
      }
      if (filters?.endDate) {
        where.AND.push({ startTime: { lte: new Date(filters.endDate) } });
      }
    }

    const blocks = await this.prisma.staffTimeOff.findMany({
      where,
      orderBy: { startTime: 'asc' },
      include: {
        staff: {
          select: {
            id: true,
            retailBranchId: true,
            branches: { select: { branchId: true } },
            user: { select: { id: true, firstName: true, lastName: true } },
          },
        },
      },
    });
    const canViewDetails =
      scope.organizationRole === UserRole.ADMIN ||
      scope.permissions?.includes('appointments.time_off.view_details') ===
        true;
    return blocks.flatMap((block) => {
      const staffBranchIds = new Set(
        block.staff.branches.map(({ branchId }) => branchId),
      );
      if (block.staff.retailBranchId)
        staffBranchIds.add(block.staff.retailBranchId);
      const visibleBranchIds = scope.branchIds
        ? [...staffBranchIds].filter((branchId) =>
            scope.branchIds?.includes(branchId),
          )
        : [...staffBranchIds];
      if (scope.branchIds && visibleBranchIds.length === 0) return [];
      const detailsAuthorized =
        canViewDetails && (!scope.branchIds || visibleBranchIds.length > 0);
      return [
        {
          id: block.id,
          organizationId: block.organizationId,
          staffId: block.staffId,
          branchIds: visibleBranchIds,
          startTime: block.startTime,
          endTime: block.endTime,
          timezone: block.timezone,
          recurrence: block.recurrence,
          recurrenceEnd: block.recurrenceEnd,
          staff: {
            id: block.staff.id,
            user: {
              id: block.staff.user.id,
              firstName: block.staff.user.firstName,
              lastName: block.staff.user.lastName,
            },
          },
          ...(detailsAuthorized
            ? {
                type: block.type,
                reason: block.reason,
                createdById: block.createdById,
              }
            : {}),
        },
      ];
    });
  }

  private async assertStaffScheduleScope(
    tx: Prisma.TransactionClient,
    scope: AppointmentBusinessScope,
    staffId: string,
  ): Promise<void> {
    if (scope.branchIds) {
      await tx.$executeRaw`
        SELECT id FROM "OrgStaff"
        WHERE id = ${staffId} AND "organizationId" = ${scope.organizationId} FOR UPDATE
      `;
      await tx.$executeRaw`
        SELECT "staffId" FROM "OrgStaffBranch" WHERE "staffId" = ${staffId} FOR SHARE
      `;
    }
    const staff = await tx.orgStaff.findUnique({
      where: {
        id: staffId,
        organizationId: scope.organizationId,
        deletedAt: null,
      },
      select: {
        retailBranchId: true,
        branches: { select: { branchId: true } },
      },
    });
    if (!staff) {
      throw new ForbiddenException(
        'Staff member does not belong to this organization',
      );
    }
    if (scope.branchIds) {
      const staffBranches = staff.branches.map(({ branchId }) => branchId);
      if (staff.retailBranchId) staffBranches.push(staff.retailBranchId);
      if (
        !staffBranches.length ||
        staffBranches.some((branchId) => !scope.branchIds?.includes(branchId))
      ) {
        throw new ForbiddenException(
          'Cannot manage the schedule for this professional',
        );
      }
    }
  }

  private async assertNoTimeOffConflict(
    tx: Prisma.TransactionClient,
    staffId: string,
    block: {
      startTime: Date;
      endTime: Date;
      timezone: string;
      recurrence: 'NONE' | 'DAILY' | 'WEEKLY' | 'CUSTOM';
      recurrenceEnd: Date | null;
    },
  ): Promise<void> {
    const limit =
      block.recurrence === 'NONE' ? block.endTime : block.recurrenceEnd;
    const appointments = await tx.appointment.findMany({
      where: {
        staffId,
        deletedAt: null,
        status: {
          in: [AppointmentStatus.CONFIRMED, AppointmentStatus.IN_PROGRESS],
        },
        endTime: { gt: block.startTime },
        ...(limit && { startTime: { lt: limit } }),
      },
      select: { startTime: true, endTime: true },
    });
    if (
      appointments.some(({ startTime, endTime }) =>
        this.availabilityService.checkTimeOffConflict(
          block,
          startTime,
          endTime,
          block.timezone,
        ),
      )
    ) {
      throw new BadRequestException(
        'Cannot block time: conflicting appointment exists',
      );
    }
  }

  async createTimeOffBlock(
    actor: AppointmentBusinessActor,
    data: {
      staffId: string;
      startTime: string;
      endTime: string;
      timezone?: string;
      type?: 'LEAVE' | 'BREAK' | 'OFFLINE_WORK' | 'COMMITMENT' | 'OTHER';
      reason?: string;
      recurrence?: 'NONE' | 'DAILY' | 'WEEKLY' | 'CUSTOM';
      recurrenceEnd?: string;
    },
  ) {
    const { organizationId, userId: createdById } = actor;
    const start = new Date(data.startTime);
    const end = new Date(data.endTime);

    if (isNaN(start.getTime()) || isNaN(end.getTime())) {
      throw new BadRequestException('Invalid start or end time format');
    }

    if (start >= end) {
      throw new BadRequestException(
        'Start time must be strictly before end time',
      );
    }

    if (data.recurrence === 'CUSTOM') {
      throw new BadRequestException(
        'CUSTOM recurrence rules are not currently supported. Please use NONE, DAILY, or WEEKLY.',
      );
    }

    return this.prisma.$transaction(async (tx) => {
      // Concurrency lock on staff member
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${data.staffId}))`;
      await this.assertStaffScheduleScope(tx, actor, data.staffId);

      const timezone = await this.getOrganizationTimezone(organizationId, tx);
      const block = {
        startTime: start,
        endTime: end,
        timezone,
        recurrence: data.recurrence ?? 'NONE',
        recurrenceEnd: data.recurrenceEnd ? new Date(data.recurrenceEnd) : null,
      };
      await this.assertNoTimeOffConflict(tx, data.staffId, block);

      // Create the time off block
      return tx.staffTimeOff.create({
        data: {
          organizationId,
          staffId: data.staffId,
          ...block,
          type: data.type || 'LEAVE',
          reason: data.reason?.trim() || null,
          createdById,
        },
        include: {
          staff: {
            include: {
              user: {
                select: {
                  id: true,
                  firstName: true,
                  lastName: true,
                  email: true,
                },
              },
            },
          },
        },
      });
    });
  }

  async updateTimeOffBlock(
    scope: AppointmentBusinessScope,
    id: string,
    data: {
      startTime?: string;
      endTime?: string;
      timezone?: string;
      type?: 'LEAVE' | 'BREAK' | 'OFFLINE_WORK' | 'COMMITMENT' | 'OTHER';
      reason?: string;
      recurrence?: 'NONE' | 'DAILY' | 'WEEKLY' | 'CUSTOM';
      recurrenceEnd?: string;
    },
  ) {
    const { organizationId } = scope;
    const where = { id, organizationId, deletedAt: null };
    const before = await this.prisma.staffTimeOff.findUnique({ where });

    if (!before) throw new NotFoundException('Time off block not found');

    if (data.recurrence === 'CUSTOM') {
      throw new BadRequestException(
        'CUSTOM recurrence rules are not currently supported. Please use NONE, DAILY, or WEEKLY.',
      );
    }

    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${before.staffId}))`;
      const existing = await tx.staffTimeOff.findUnique({ where });
      if (!existing) throw new NotFoundException('Time off block not found');
      await this.assertStaffScheduleScope(tx, scope, existing.staffId);

      const block = {
        startTime: data.startTime
          ? new Date(data.startTime)
          : existing.startTime,
        endTime: data.endTime ? new Date(data.endTime) : existing.endTime,
        timezone: existing.timezone,
        recurrence: data.recurrence ?? existing.recurrence,
        recurrenceEnd:
          data.recurrenceEnd === undefined
            ? existing.recurrenceEnd
            : data.recurrenceEnd
              ? new Date(data.recurrenceEnd)
              : null,
      };
      if (!(block.startTime < block.endTime)) {
        throw new BadRequestException(
          'Start time must be strictly before end time',
        );
      }
      if (
        data.startTime ||
        data.endTime ||
        data.recurrence ||
        data.recurrenceEnd !== undefined
      ) {
        await this.assertNoTimeOffConflict(tx, existing.staffId, block);
      }

      return tx.staffTimeOff.update({
        where,
        data: {
          ...block,
          ...(data.type ? { type: data.type } : {}),
          ...(data.reason !== undefined
            ? { reason: data.reason?.trim() || null }
            : {}),
        },
        include: {
          staff: {
            include: {
              user: {
                select: {
                  id: true,
                  firstName: true,
                  lastName: true,
                  email: true,
                },
              },
            },
          },
        },
      });
    });
  }

  async deleteTimeOffBlock(scope: AppointmentBusinessScope, id: string) {
    const { organizationId } = scope;
    const where = { id, organizationId, deletedAt: null };
    const existing = await this.prisma.staffTimeOff.findUnique({ where });

    if (
      !existing ||
      existing.organizationId !== organizationId ||
      existing.deletedAt
    ) {
      throw new NotFoundException('Time off block not found');
    }

    // Soft delete inside transaction with advisory lock
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${existing.staffId}))`;
      await this.assertStaffScheduleScope(tx, scope, existing.staffId);
      if (!(await tx.staffTimeOff.findUnique({ where }))) {
        throw new NotFoundException('Time off block not found');
      }
      await tx.staffTimeOff.update({
        where,
        data: {
          deletedAt: new Date(),
        },
      });
    });

    return { success: true, message: 'Time off block removed successfully' };
  }

  // 16. Offline Appointment Booking (Workflow B)
  private async lockProfessionalEligibility(
    tx: Prisma.TransactionClient,
    organizationId: string,
    branchId: string,
    serviceId: string,
    staffId: string,
  ): Promise<void> {
    // Keep eligibility stable even when these rows are edited outside Appointments.
    await tx.$executeRaw`SELECT id FROM "BusinessService" WHERE id = ${serviceId} FOR SHARE`;
    await tx.$executeRaw`
      SELECT staff.id FROM "OrgStaff" staff JOIN "User" account ON account.id = staff."userId"
      WHERE staff.id = ${staffId} AND staff."organizationId" = ${organizationId} FOR SHARE
    `;
    await tx.$executeRaw`
      SELECT "staffId" FROM "OrgStaffBranch" WHERE "staffId" = ${staffId} AND "branchId" = ${branchId} FOR SHARE
    `;
    await tx.$executeRaw`
      SELECT "staffId" FROM "StaffServiceAssignment"
      WHERE "staffId" = ${staffId} AND "serviceId" = ${serviceId} FOR SHARE
    `;
  }

  async createOfflineAppointment(
    actor: AppointmentBusinessActor,
    data: {
      branchId: string;
      serviceId: string;
      staffId: string;
      startTime: string;
      endTime: string;
      timezone?: string;
      overrideSchedule?: boolean;
      overrideReason?: string;
      customerName?: string;
      customerPhone?: string;
      customerEmail?: string;
      notes?: string;
    },
  ) {
    const { organizationId, userId: createdById } = actor;
    this.businessAppointmentScope(actor, data.branchId);
    const start = new Date(data.startTime);
    const end = new Date(data.endTime);

    if (isNaN(start.getTime()) || isNaN(end.getTime())) {
      throw new BadRequestException('Invalid start or end time format');
    }

    if (start >= end) {
      throw new BadRequestException(
        'Start time must be strictly before end time',
      );
    }

    const overridePermission = 'appointments.offline.override_schedule';
    if (
      data.overrideSchedule &&
      !actor.permissions?.includes(overridePermission)
    ) {
      throw new ForbiddenException(
        'Explicit offline schedule override permission is required',
      );
    }
    if (!data.overrideSchedule && data.overrideReason?.trim()) {
      throw new BadRequestException(
        'An override reason requires an explicit schedule override',
      );
    }
    if (data.overrideSchedule && !data.overrideReason?.trim()) {
      throw new BadRequestException(
        'A reason is required for an offline schedule override',
      );
    }
    const scheduleOverrideReason = data.overrideReason?.trim();

    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${data.branchId}))`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${data.staffId}))`;
      await this.lockProfessionalEligibility(
        tx,
        organizationId,
        data.branchId,
        data.serviceId,
        data.staffId,
      );

      // 1. Verify service belongs to organization
      const service = await tx.businessService.findUnique({
        where: { id: data.serviceId },
      });
      if (
        !service ||
        service.organizationId !== organizationId ||
        service.branchId !== data.branchId ||
        service.deletedAt
      ) {
        throw new BadRequestException('Invalid service for this organization');
      }
      if (end.getTime() - start.getTime() !== service.durationMins * 60_000) {
        throw new BadRequestException(
          'Offline appointment duration must match the service duration',
        );
      }

      // 2. Verify branch belongs to organization
      const branch = await tx.retailBranch.findUnique({
        where: { id: data.branchId },
      });
      if (!branch || branch.organizationId !== organizationId) {
        throw new BadRequestException('Invalid branch for this organization');
      }

      // 3. Verify staff belongs to organization and is assigned to service
      const staff = await tx.orgStaff.findUnique({
        where: { id: data.staffId },
        include: { user: true, branches: true },
      });
      if (!staff || staff.organizationId !== organizationId) {
        throw new ForbiddenException(
          'Staff member does not belong to this organization',
        );
      }

      if (!staffBelongsToBranch(staff, data.branchId)) {
        throw new ForbiddenException(
          'Staff member is not assigned to this branch',
        );
      }
      this.assertActiveProfessional(staff);

      const assignment = await tx.staffServiceAssignment.findUnique({
        where: {
          staffId_serviceId: {
            staffId: data.staffId,
            serviceId: data.serviceId,
          },
        },
      });
      if (!assignment) {
        throw new BadRequestException(
          'Staff member is not assigned to this service',
        );
      }

      const timezone = await this.getOrganizationTimezone(organizationId, tx);
      if (!isUnambiguousScheduleInterval(start, end, timezone)) {
        throw new BadRequestException(
          'Appointment falls within an ambiguous local time',
        );
      }

      const slotValidation = await this.availabilityService.validateBookingSlot(
        tx,
        {
          branchId: data.branchId,
          serviceId: data.serviceId,
          startTime: start,
          endTime: end,
          timezone,
          requiredStaffId: data.staffId,
          allowBranchHoursOverride: Boolean(data.overrideSchedule),
          allowStaffHoursOverride: Boolean(data.overrideSchedule),
        },
      );
      if (!slotValidation.isAvailable) {
        throw new BadRequestException(
          slotValidation.reason || 'Offline appointment slot is unavailable',
        );
      }

      // Check conflict with staff time-off blocks (including recurring)
      const activeTimeOffs = await tx.staffTimeOff.findMany({
        where: {
          staffId: data.staffId,
          deletedAt: null,
          OR: [
            {
              recurrence: 'NONE',
              startTime: { lt: end },
              endTime: { gt: start },
            },
            {
              recurrence: { in: ['DAILY', 'WEEKLY', 'CUSTOM'] },
              startTime: { lt: end },
              OR: [{ recurrenceEnd: null }, { recurrenceEnd: { gte: start } }],
            },
          ],
        },
      });

      const timeOffConflict = activeTimeOffs.find((block) =>
        this.availabilityService.checkTimeOffConflict(
          block,
          start,
          end,
          timezone,
        ),
      );

      if (timeOffConflict) {
        throw new BadRequestException(
          `Staff member is on unavailable block (${timeOffConflict.type}) between ${timeOffConflict.startTime.toISOString()} and ${timeOffConflict.endTime.toISOString()}`,
        );
      }

      // 5. Customer resolution (Find or create walk-in customer user profile)
      let customerId: string;
      const email = data.customerEmail?.trim().toLowerCase();
      if (email) {
        let cust = await tx.user.findUnique({ where: { email } });
        if (!cust) {
          cust = await tx.user.create({
            data: {
              email,
              firstName: data.customerName?.split(' ')[0] || 'Walk-in',
              lastName:
                data.customerName?.split(' ').slice(1).join(' ') || 'Customer',
              phone: data.customerPhone || null,
              role: UserRole.STUDENT,
              password: 'OFFLINE_WALKIN_PLACEHOLDER',
            },
          });
        }
        customerId = cust.id;
      } else {
        // Fallback to creator user id for guest/walk-in record
        customerId = createdById;
      }

      // 6. Create confirmed appointment
      const offlineAppt = await tx.appointment.create({
        data: {
          organizationId,
          branchId: data.branchId,
          serviceId: data.serviceId,
          staffId: data.staffId,
          customerId,
          startTime: start,
          endTime: end,
          timezone,
          customerNotes: data.notes
            ? `[Offline Booking] ${data.notes} (Customer: ${data.customerName || 'Walk-in'})`
            : `[Offline Booking] Customer: ${data.customerName || 'Walk-in'}${data.customerPhone ? `, Phone: ${data.customerPhone}` : ''}`,
          status: 'CONFIRMED',
          serviceName: service.name,
          durationMins: service.durationMins,
          price: service.price,
          currency: service.currency,
          statusHistory: {
            create: {
              status: 'CONFIRMED',
              reason: 'Offline/Walk-in booking entered by staff',
              changedById: createdById,
            },
          },
        },
        include: {
          customer: {
            select: { id: true, firstName: true, lastName: true, email: true },
          },
          service: { select: { id: true, name: true, durationMins: true } },
          staff: {
            include: {
              user: { select: { firstName: true, lastName: true } },
            },
          },
          branch: { select: { id: true, name: true } },
        },
      });

      if (slotValidation.overriddenRestrictions?.length) {
        if (!scheduleOverrideReason) {
          throw new BadRequestException(
            'A reason is required for an offline schedule override',
          );
        }
        await tx.offlineAppointmentScheduleOverride.create({
          data: {
            appointmentId: offlineAppt.id,
            branchId: data.branchId,
            actorId: createdById,
            reason: scheduleOverrideReason,
            restrictions: slotValidation.overriddenRestrictions,
          },
        });
      }

      return offlineAppt;
    });
  }

  // 17. Branch Operating Hours Management
  async getBranchOperatingHours(
    scope: AppointmentBusinessScope,
    branchId: string,
  ) {
    // Apply the same tenant and branch rules as the corresponding write route.
    this.businessAppointmentScope(scope, branchId);
    const branch = await this.prisma.retailBranch.findUnique({
      where: { id: branchId },
    });
    if (!branch) {
      throw new NotFoundException('Branch not found');
    }
    if (branch.organizationId !== scope.organizationId) {
      throw new ForbiddenException(
        'Branch does not belong to this organization',
      );
    }
    return {
      branchId: branch.id,
      operatingHours: (branch.operatingHours as any) || [],
    };
  }

  async updateBranchOperatingHours(
    scope: AppointmentBusinessScope,
    branchId: string,
    operatingHours: any[],
  ) {
    this.businessAppointmentScope(scope, branchId);

    if (Array.isArray(operatingHours)) {
      for (const entry of operatingHours) {
        if (entry.isOpen) {
          if (entry.openTime && entry.closeTime) {
            const [oH, oM] = entry.openTime.split(':').map(Number);
            const [cH, cM] = entry.closeTime.split(':').map(Number);
            if (isNaN(oH) || isNaN(oM) || isNaN(cH) || isNaN(cM)) {
              throw new BadRequestException(
                'Invalid operating hours time format (expected HH:mm)',
              );
            }
          }
          if (entry.periods && Array.isArray(entry.periods)) {
            for (const p of entry.periods) {
              const [poH, poM] = p.openTime.split(':').map(Number);
              const [pcH, pcM] = p.closeTime.split(':').map(Number);
              if (poH * 60 + poM >= pcH * 60 + pcM) {
                throw new BadRequestException(
                  'Period closing time must be after opening time',
                );
              }
            }
          }
        }
      }
    }

    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${branchId}))`;
      const where = { id: branchId, organizationId: scope.organizationId };
      if (!(await tx.retailBranch.findUnique({ where }))) {
        throw new NotFoundException('Branch not found in this organization');
      }
      const updated = await tx.retailBranch.update({
        where,
        data: { operatingHours },
      });

      return {
        branchId: updated.id,
        operatingHours: updated.operatingHours,
      };
    });
  }

  // 18. Employee Working Hours Management
  async updateStaffWorkingHours(
    scope: AppointmentBusinessScope,
    staffId: string,
    dto: {
      workingHours: Array<{
        dayOfWeek: number;
        startTime: string;
        endTime: string;
        isWorking: boolean;
      }>;
      serviceIds?: string[];
    },
  ) {
    for (const wh of dto.workingHours) {
      if (wh.isWorking) {
        const [sH, sM] = wh.startTime.split(':').map(Number);
        const [eH, eM] = wh.endTime.split(':').map(Number);
        if (sH * 60 + sM >= eH * 60 + eM) {
          throw new BadRequestException(
            `Working hours for day ${wh.dayOfWeek}: end time must be after start time`,
          );
        }
      }
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${staffId}))`;
      await this.assertStaffScheduleScope(tx, scope, staffId);
      // 1. Update service assignments if provided, scoped strictly to this organization
      if (dto.serviceIds !== undefined) {
        await tx.staffServiceAssignment.deleteMany({
          where: {
            staffId,
            ...(scope.branchIds && {
              service: { branchId: { in: [...scope.branchIds] } },
            }),
          },
        });

        if (dto.serviceIds.length > 0) {
          const validServices = await tx.businessService.findMany({
            where: {
              ...this.businessAppointmentScope(scope),
              id: { in: dto.serviceIds },
            },
            select: { id: true },
          });

          if (validServices.length !== new Set(dto.serviceIds).size) {
            throw new ForbiddenException(
              'Cannot manage qualifications for these services',
            );
          }
          for (const s of validServices) {
            await tx.staffServiceAssignment.create({
              data: {
                staffId,
                serviceId: s.id,
              },
            });
          }
        }
      }

      // 2. Update working hours
      await tx.staffWorkingHours.deleteMany({ where: { staffId } });
      const toCreate = dto.workingHours
        .filter((wh) => wh.isWorking)
        .map((wh) => ({
          staffId,
          dayOfWeek: wh.dayOfWeek,
          startTime: wh.startTime,
          endTime: wh.endTime,
        }));
      if (toCreate.length > 0) {
        await tx.staffWorkingHours.createMany({ data: toCreate });
      }
    });

    return this.prisma.orgStaff.findUnique({
      where: { id: staffId },
      include: {
        user: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
            phone: true,
          },
        },
        serviceAssignments: {
          include: {
            service: true,
          },
        },
        workingHours: {
          orderBy: { dayOfWeek: 'asc' },
        },
      },
    });
  }
}
