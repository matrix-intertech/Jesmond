import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import {
  CreateVendorLocationDto,
  UpdateVendorLocationDto,
} from '../dto/vendor.dto';
import { AuthenticatedOrgUser } from './vendor-onboarding.service';
import { VendorAccessService } from './vendor-access.service';

@Injectable()
export class VendorLocationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly accessService: VendorAccessService,
  ) {}

  private async validateLocationReferences(
    stateId?: string,
    cityId?: string,
    suburbId?: string,
  ) {
    if (stateId) {
      const state = await this.prisma.state.findUnique({
        where: { id: stateId },
        select: { id: true },
      });
      if (!state) throw new BadRequestException('Invalid stateId.');
    }

    if (cityId) {
      const city = await this.prisma.city.findUnique({
        where: { id: cityId },
        select: { id: true, stateId: true },
      });
      if (!city) throw new BadRequestException('Invalid cityId.');
      if (stateId && city.stateId !== stateId) {
        throw new BadRequestException(
          'cityId does not belong to the specified stateId.',
        );
      }
    }

    if (suburbId) {
      const suburb = await this.prisma.suburb.findUnique({
        where: { id: suburbId },
        select: { id: true, stateId: true, cityId: true },
      });
      if (!suburb) throw new BadRequestException('Invalid suburbId.');
      if (stateId && suburb.stateId !== stateId) {
        throw new BadRequestException(
          'suburbId does not belong to the specified stateId.',
        );
      }
      if (cityId && suburb.cityId && suburb.cityId !== cityId) {
        throw new BadRequestException(
          'suburbId does not belong to the specified cityId.',
        );
      }
    }
  }

  async listLocations(profileId: string, user: AuthenticatedOrgUser) {
    const scope = await this.accessService.assertStaffHasProfileAccess(
      profileId,
      user,
      { allowLocationScopedRead: true },
    );

    return this.prisma.vendorLocation.findMany({
      where: {
        profileId,
        ...(!scope.hasGlobalProfileAccess
          ? { id: { in: scope.allowedLocationIds } }
          : {}),
      },
      orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
      include: {
        state: { select: { id: true, code: true, name: true } },
        city: { select: { id: true, name: true } },
        suburb: { select: { id: true, name: true, postcode: true } },
      },
    });
  }

  async createLocation(
    profileId: string,
    user: AuthenticatedOrgUser,
    dto: CreateVendorLocationDto,
  ) {
    await this.accessService.assertStaffHasProfileAccess(profileId, user);
    await this.validateLocationReferences(
      dto.stateId,
      dto.cityId,
      dto.suburbId,
    );

    return this.prisma.$transaction(async (tx) => {
      if (dto.isPrimary) {
        await tx.vendorLocation.updateMany({
          where: { profileId, isPrimary: true },
          data: { isPrimary: false },
        });
      }

      return tx.vendorLocation.create({
        data: {
          profileId,
          name: dto.name.trim(),
          address: dto.address.trim(),
          stateId: dto.stateId ?? null,
          cityId: dto.cityId ?? null,
          suburbId: dto.suburbId ?? null,
          postcode: dto.postcode ?? null,
          lat: dto.lat ?? null,
          lng: dto.lng ?? null,
          serviceRadiusKm: dto.serviceRadiusKm ?? null,
          isPrimary: dto.isPrimary ?? false,
        },
        include: {
          state: { select: { id: true, code: true, name: true } },
          city: { select: { id: true, name: true } },
          suburb: { select: { id: true, name: true, postcode: true } },
        },
      });
    });
  }

  async updateLocation(
    profileId: string,
    locationId: string,
    user: AuthenticatedOrgUser,
    dto: UpdateVendorLocationDto,
  ) {
    await this.accessService.assertStaffHasProfileAccess(profileId, user, {
      locationId,
    });

    const existing = await this.prisma.vendorLocation.findFirst({
      where: { id: locationId, profileId },
    });
    if (!existing) {
      throw new NotFoundException('Vendor location not found.');
    }

    await this.validateLocationReferences(
      dto.stateId ?? existing.stateId ?? undefined,
      dto.cityId ?? existing.cityId ?? undefined,
      dto.suburbId ?? existing.suburbId ?? undefined,
    );

    return this.prisma.$transaction(async (tx) => {
      if (dto.isPrimary) {
        await tx.vendorLocation.updateMany({
          where: { profileId, isPrimary: true, id: { not: locationId } },
          data: { isPrimary: false },
        });
      }

      return tx.vendorLocation.update({
        where: { id: locationId },
        data: {
          ...(dto.name !== undefined && { name: dto.name.trim() }),
          ...(dto.address !== undefined && { address: dto.address.trim() }),
          ...(dto.stateId !== undefined && { stateId: dto.stateId }),
          ...(dto.cityId !== undefined && { cityId: dto.cityId }),
          ...(dto.suburbId !== undefined && { suburbId: dto.suburbId }),
          ...(dto.postcode !== undefined && { postcode: dto.postcode }),
          ...(dto.lat !== undefined && { lat: dto.lat }),
          ...(dto.lng !== undefined && { lng: dto.lng }),
          ...(dto.serviceRadiusKm !== undefined && {
            serviceRadiusKm: dto.serviceRadiusKm,
          }),
          ...(dto.isPrimary !== undefined && { isPrimary: dto.isPrimary }),
          ...(dto.isActive !== undefined && { isActive: dto.isActive }),
        },
        include: {
          state: { select: { id: true, code: true, name: true } },
          city: { select: { id: true, name: true } },
          suburb: { select: { id: true, name: true, postcode: true } },
        },
      });
    });
  }
}
