import {
  ExecutionContext,
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { BusinessCategory, UserRole } from '@prisma/client';
import { BusinessCapabilityGuard } from '../../auth/guards/business-capability.guard';
import { AppointmentFeatureGateGuard } from '../guards/appointment-feature-gate.guard';
import { BusinessAppointmentsController } from './business-appointments.controller';

describe('BusinessAppointmentsController & BusinessCapabilityGuard', () => {
  const createController = () => {
    const appointmentsService = {
      getBusinessAppointments: jest.fn().mockResolvedValue([]),
      getOrganizationTimezone: jest.fn().mockResolvedValue('Australia/Sydney'),
    };
    const controller = new BusinessAppointmentsController(
      appointmentsService as any,
    );
    return { controller, appointmentsService };
  };

  const makeCapabilityContext = (user: any): ExecutionContext =>
    ({
      getHandler: () => BusinessAppointmentsController.prototype.getBusinessAppointments,
      getClass: () => BusinessAppointmentsController,
      switchToHttp: () => ({
        getRequest: () => ({ user }),
      }),
    }) as any;

  it('allows SERVICES (service provider) organizations to pass BusinessCapabilityGuard and fetch appointments', async () => {
    const prisma = {
      organization: {
        findUnique: jest.fn().mockResolvedValue({
          businessCategory: BusinessCategory.SERVICES,
        }),
      },
    };
    const guard = new BusinessCapabilityGuard(new Reflector(), prisma as any);
    const user = {
      id: 'user-svc',
      role: UserRole.ORG_STAFF,
      organizationId: 'org-svc',
      orgRole: UserRole.ADMIN,
      permissions: ['*'],
      branchIds: [],
    };

    await expect(
      guard.canActivate(makeCapabilityContext(user)),
    ).resolves.toBe(true);

    const { controller, appointmentsService } = createController();
    await controller.getBusinessAppointments({ user } as any);
    expect(appointmentsService.getBusinessAppointments).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'user-svc',
        organizationId: 'org-svc',
        branchIds: undefined,
      }),
      undefined,
    );
  });

  it('allows MECHANICS organizations to pass BusinessCapabilityGuard and fetch appointments', async () => {
    const prisma = {
      organization: {
        findUnique: jest.fn().mockResolvedValue({
          businessCategory: BusinessCategory.MECHANICS,
        }),
      },
    };
    const guard = new BusinessCapabilityGuard(new Reflector(), prisma as any);
    const user = {
      id: 'user-mech',
      role: UserRole.ORG_STAFF,
      organizationId: 'org-mech',
      orgRole: UserRole.ORG_STAFF,
      permissions: undefined,
      branchIds: ['branch-mech-1'],
    };

    await expect(
      guard.canActivate(makeCapabilityContext(user)),
    ).resolves.toBe(true);

    const { controller, appointmentsService } = createController();
    await controller.getBusinessAppointments({ user } as any);
    expect(appointmentsService.getBusinessAppointments).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'user-mech',
        organizationId: 'org-mech',
        branchIds: ['branch-mech-1'],
        permissions: [],
      }),
      undefined,
    );
  });

  it('grants organization-wide access to platform ADMIN/SUPER_ADMIN users with organizationId', async () => {
    const { controller, appointmentsService } = createController();
    const user = {
      id: 'admin-1',
      role: UserRole.SUPER_ADMIN,
      organizationId: 'org-svc',
      permissions: [],
      branchIds: [],
    };

    await controller.getBusinessAppointments({ user } as any);
    expect(appointmentsService.getBusinessAppointments).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'admin-1',
        organizationId: 'org-svc',
        branchIds: undefined,
      }),
      undefined,
    );
  });

  it('rejects unauthorized users missing organizationId or belonging to non-appointment category (RETAIL)', async () => {
    const { controller } = createController();
    await expect(
      controller.getBusinessAppointments({
        user: { id: 'no-org', role: UserRole.ORG_STAFF, permissions: [] },
      } as any),
    ).rejects.toThrow(ForbiddenException);

    const prisma = {
      organization: {
        findUnique: jest.fn().mockResolvedValue({
          businessCategory: BusinessCategory.RETAIL,
        }),
      },
    };
    const guard = new BusinessCapabilityGuard(new Reflector(), prisma as any);
    await expect(
      guard.canActivate(
        makeCapabilityContext({
          id: 'retail-user',
          role: UserRole.ORG_STAFF,
          organizationId: 'org-retail',
        }),
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  it('returns the organization timezone for the business', async () => {
    const { controller, appointmentsService } = createController();
    appointmentsService.getOrganizationTimezone.mockResolvedValue(
      'Australia/Perth',
    );
    const res = await controller.getTimezone({
      user: {
        id: 'user-svc',
        role: UserRole.ORG_STAFF,
        organizationId: 'org-perth',
        orgRole: UserRole.ADMIN,
        permissions: ['*'],
      },
    } as any);
    expect(res).toEqual({ timezone: 'Australia/Perth' });
  });
});

describe('AppointmentFeatureGateGuard', () => {
  const originalEnabled = process.env.APPOINTMENTS_ENABLED;
  const originalCompatible = process.env.APPOINTMENT_QUEUE_COMPATIBLE;

  afterEach(() => {
    if (originalEnabled === undefined) {
      delete process.env.APPOINTMENTS_ENABLED;
    } else {
      process.env.APPOINTMENTS_ENABLED = originalEnabled;
    }
    if (originalCompatible === undefined) {
      delete process.env.APPOINTMENT_QUEUE_COMPATIBLE;
    } else {
      process.env.APPOINTMENT_QUEUE_COMPATIBLE = originalCompatible;
    }
  });

  const makeHttpContext = (method: string): ExecutionContext =>
    ({
      switchToHttp: () => ({
        getRequest: () => ({ method }),
      }),
    }) as any;

  it('allows read-only GET requests for SERVICES/MECHANICS even when write gate is closed', () => {
    const guard = new AppointmentFeatureGateGuard();
    process.env.APPOINTMENTS_ENABLED = 'false';
    expect(guard.canActivate(makeHttpContext('GET'))).toBe(true);

    delete process.env.APPOINTMENTS_ENABLED;
    process.env.APPOINTMENT_QUEUE_COMPATIBLE = 'false';
    expect(guard.canActivate(makeHttpContext('GET'))).toBe(true);
    expect(guard.canActivate(makeHttpContext('HEAD'))).toBe(true);
  });

  it('blocks write requests with 503 ServiceUnavailableException when APPOINTMENTS_ENABLED=false or APPOINTMENT_QUEUE_COMPATIBLE=false', () => {
    const guard = new AppointmentFeatureGateGuard();
    process.env.APPOINTMENTS_ENABLED = 'false';
    expect(() => guard.canActivate(makeHttpContext('POST'))).toThrow(
      new ServiceUnavailableException(
        'Appointment operations are temporarily unavailable',
      ),
    );

    delete process.env.APPOINTMENTS_ENABLED;
    process.env.APPOINTMENT_QUEUE_COMPATIBLE = 'false';
    expect(() => guard.canActivate(makeHttpContext('PUT'))).toThrow(
      new ServiceUnavailableException(
        'Appointment operations are temporarily unavailable',
      ),
    );
  });

  it('allows both read and write requests when gates are unset or true', () => {
    const guard = new AppointmentFeatureGateGuard();
    delete process.env.APPOINTMENTS_ENABLED;
    delete process.env.APPOINTMENT_QUEUE_COMPATIBLE;
    expect(guard.canActivate(makeHttpContext('GET'))).toBe(true);
    expect(guard.canActivate(makeHttpContext('POST'))).toBe(true);
  });
});
