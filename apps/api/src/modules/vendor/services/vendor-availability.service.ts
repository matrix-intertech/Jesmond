import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { DateTime } from 'luxon';
import { PrismaService } from '../../prisma/prisma.service';
import {
  CreateVendorAvailabilityDto,
  UpdateVendorAvailabilityDto,
} from '../dto/vendor-catalogue.dto';
import { VendorAccessService } from './vendor-access.service';
import { AuthenticatedOrgUser } from './vendor-onboarding.service';

@Injectable()
export class VendorAvailabilityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly accessService: VendorAccessService,
  ) {}

  resolveTimezone(
    locationTimezone?: string | null,
    orgTimezone?: string | null,
  ): string {
    const candidate = locationTimezone || orgTimezone || 'Australia/Sydney';
    const dt = DateTime.now().setZone(candidate);
    return dt.isValid ? candidate : 'Australia/Sydney';
  }

  private validateSameDayTimeRange(startTime: string, endTime: string) {
    if (startTime >= endTime) {
      throw new BadRequestException(
        'startTime must be strictly earlier than endTime (overnight slots must be split across days).',
      );
    }
  }

  private async getOfferingWithOrg(offeringId: string) {
    const offering = await this.prisma.vendorOffering.findUnique({
      where: { id: offeringId },
      include: {
        vendorAccount: {
          include: { organization: { select: { timezone: true } } },
        },
      },
    });
    if (!offering || offering.deletedAt) {
      throw new NotFoundException('Vendor offering not found.');
    }
    return offering;
  }

  async listSlots(offeringId: string, user: AuthenticatedOrgUser) {
    const offering = await this.getOfferingWithOrg(offeringId);
    const scope = await this.accessService.assertStaffHasProfileAccess(
      offering.profileId,
      user,
      { allowLocationScopedRead: true },
    );

    const slots = await this.prisma.vendorAvailability.findMany({
      where: {
        offeringId,
        ...(!scope.hasGlobalProfileAccess
          ? { locationId: { in: scope.allowedLocationIds } }
          : {}),
      },
      include: {
        location: { select: { id: true, name: true, timezone: true } },
      },
      orderBy: [{ dayOfWeek: 'asc' }, { startTime: 'asc' }],
    });

    const orgTz = offering.vendorAccount.organization.timezone;
    return slots.map((slot) => ({
      ...slot,
      effectiveTimezone: this.resolveTimezone(slot.location?.timezone, orgTz),
    }));
  }

  async createSlot(
    offeringId: string,
    user: AuthenticatedOrgUser,
    dto: CreateVendorAvailabilityDto,
  ) {
    const offering = await this.getOfferingWithOrg(offeringId);
    this.validateSameDayTimeRange(dto.startTime, dto.endTime);

    await this.accessService.assertStaffHasProfileAccess(
      offering.profileId,
      user,
      { locationId: dto.locationId },
    );

    let locationTimezone: string | null = null;
    if (dto.locationId) {
      const loc = await this.prisma.vendorLocation.findFirst({
        where: { id: dto.locationId, profileId: offering.profileId },
        select: { id: true, timezone: true },
      });
      if (!loc) {
        throw new BadRequestException(
          'locationId does not belong to this offering profile.',
        );
      }
      locationTimezone = loc.timezone;
    }

    try {
      const created = await this.prisma.$transaction(async (tx) => {
        if (typeof (tx as any).$executeRaw === 'function') {
          await tx.$executeRaw`SELECT 1 FROM "VendorOffering" WHERE id = ${offeringId} FOR UPDATE`;
        }

        const overlapping = await tx.vendorAvailability.findFirst({
          where: {
            offeringId,
            locationId: dto.locationId ?? null,
            dayOfWeek: dto.dayOfWeek,
            isActive: true,
            startTime: { lt: dto.endTime },
            endTime: { gt: dto.startTime },
          },
        });
        if (overlapping) {
          throw new ConflictException(
            'Availability slot overlaps with an existing active slot.',
          );
        }

        return tx.vendorAvailability.create({
          data: {
            offeringId,
            locationId: dto.locationId ?? null,
            dayOfWeek: dto.dayOfWeek,
            startTime: dto.startTime,
            endTime: dto.endTime,
            maxCapacity: dto.maxCapacity ?? null,
            isActive: true,
          },
        });
      });

      return {
        ...created,
        effectiveTimezone: this.resolveTimezone(
          locationTimezone,
          offering.vendorAccount.organization.timezone,
        ),
      };
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        throw new ConflictException(
          'An availability slot already exists for this offering, location, day, and startTime.',
        );
      }
      if (String((err as Error)?.message || '').includes('23P01')) {
        throw new ConflictException(
          'Availability slot overlaps with an existing active slot.',
        );
      }
      throw err;
    }
  }

  async updateSlot(
    offeringId: string,
    slotId: string,
    user: AuthenticatedOrgUser,
    dto: UpdateVendorAvailabilityDto,
  ) {
    const offering = await this.getOfferingWithOrg(offeringId);
    const existing = await this.prisma.vendorAvailability.findFirst({
      where: { id: slotId, offeringId },
    });
    if (!existing) {
      throw new NotFoundException('Availability slot not found.');
    }

    await this.accessService.assertStaffHasProfileAccess(
      offering.profileId,
      user,
      { locationId: existing.locationId ?? undefined },
    );

    const nextDay = dto.dayOfWeek ?? existing.dayOfWeek;
    const nextStart = dto.startTime ?? existing.startTime;
    const nextEnd = dto.endTime ?? existing.endTime;
    const nextActive = dto.isActive ?? existing.isActive;
    this.validateSameDayTimeRange(nextStart, nextEnd);

    try {
      return await this.prisma.$transaction(async (tx) => {
        if (typeof (tx as any).$executeRaw === 'function') {
          await tx.$executeRaw`SELECT 1 FROM "VendorOffering" WHERE id = ${offeringId} FOR UPDATE`;
        }

        if (nextActive) {
          const overlapping = await tx.vendorAvailability.findFirst({
            where: {
              id: { not: slotId },
              offeringId,
              locationId: existing.locationId,
              dayOfWeek: nextDay,
              isActive: true,
              startTime: { lt: nextEnd },
              endTime: { gt: nextStart },
            },
          });
          if (overlapping) {
            throw new ConflictException(
              'Availability slot overlaps with an existing active slot.',
            );
          }
        }

        return tx.vendorAvailability.update({
          where: { id: slotId },
          data: {
            ...(dto.dayOfWeek !== undefined && { dayOfWeek: dto.dayOfWeek }),
            ...(dto.startTime !== undefined && { startTime: dto.startTime }),
            ...(dto.endTime !== undefined && { endTime: dto.endTime }),
            ...(dto.maxCapacity !== undefined && {
              maxCapacity: dto.maxCapacity,
            }),
            ...(dto.isActive !== undefined && { isActive: dto.isActive }),
          },
        });
      });
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        throw new ConflictException(
          'An availability slot already exists for this offering, location, day, and startTime.',
        );
      }
      if (String((err as Error)?.message || '').includes('23P01')) {
        throw new ConflictException(
          'Availability slot overlaps with an existing active slot.',
        );
      }
      throw err;
    }
  }
}
