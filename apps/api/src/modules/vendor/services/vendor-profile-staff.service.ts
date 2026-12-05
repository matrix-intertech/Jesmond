import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AssignVendorProfileStaffDto } from '../dto/vendor.dto';
import { AuthenticatedOrgUser } from './vendor-onboarding.service';
import { VendorAccessService } from './vendor-access.service';

@Injectable()
export class VendorProfileStaffService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly accessService: VendorAccessService,
  ) {}

  async listProfileStaff(profileId: string, user: AuthenticatedOrgUser) {
    await this.accessService.assertStaffHasProfileAccess(profileId, user);

    return this.prisma.vendorProfileStaff.findMany({
      where: {
        profileId,
        orgStaff: { deletedAt: null },
      },
      include: {
        orgStaff: {
          select: {
            id: true,
            userId: true,
            role: true,
            permissions: true,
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
        location: { select: { id: true, name: true } },
      },
      orderBy: { createdAt: 'asc' },
    });
  }

  async assignStaff(
    profileId: string,
    user: AuthenticatedOrgUser,
    dto: AssignVendorProfileStaffDto,
  ) {
    this.accessService.assertOrgAdminOrVendorAdmin(user);
    await this.accessService.assertProfileOwnedByOrg(
      profileId,
      user.organizationId!,
    );

    const staff = await this.prisma.orgStaff.findUnique({
      where: { id: dto.orgStaffId },
      select: { id: true, organizationId: true, deletedAt: true },
    });
    if (!staff || staff.deletedAt) {
      throw new NotFoundException('Active organization staff member not found.');
    }
    if (staff.organizationId !== user.organizationId) {
      throw new ForbiddenException(
        'Cannot assign staff belonging to another organization.',
      );
    }

    if (dto.locationId) {
      const loc = await this.prisma.vendorLocation.findFirst({
        where: { id: dto.locationId, profileId },
        select: { id: true },
      });
      if (!loc) {
        throw new BadRequestException(
          'locationId does not belong to this vendor profile.',
        );
      }
    }

    // Check explicit duplicate (especially for locationId: null)
    const existing = await this.prisma.vendorProfileStaff.findFirst({
      where: {
        profileId,
        orgStaffId: dto.orgStaffId,
        locationId: dto.locationId ?? null,
      },
    });
    if (existing) {
      throw new ConflictException(
        'Staff member is already assigned to this profile/location scope.',
      );
    }

    try {
      return await this.prisma.vendorProfileStaff.create({
        data: {
          profileId,
          orgStaffId: dto.orgStaffId,
          locationId: dto.locationId ?? null,
          permissions: dto.permissions,
        },
        include: {
          orgStaff: {
            select: {
              id: true,
              userId: true,
              role: true,
            },
          },
          location: { select: { id: true, name: true } },
        },
      });
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        throw new ConflictException(
          'Staff member is already assigned to this profile/location scope.',
        );
      }
      throw err;
    }
  }

  async removeStaffAssignment(
    profileId: string,
    assignmentId: string,
    user: AuthenticatedOrgUser,
  ) {
    this.accessService.assertOrgAdminOrVendorAdmin(user);
    await this.accessService.assertProfileOwnedByOrg(
      profileId,
      user.organizationId!,
    );

    const existing = await this.prisma.vendorProfileStaff.findFirst({
      where: { id: assignmentId, profileId },
    });
    if (!existing) {
      throw new NotFoundException('Vendor profile staff assignment not found.');
    }

    await this.prisma.vendorProfileStaff.delete({ where: { id: assignmentId } });
    return { success: true };
  }

  async assertStaffHasProfileAccess(
    profileId: string,
    user: AuthenticatedOrgUser,
    locationId?: string,
    requiredPermission?: string,
  ) {
    await this.accessService.assertStaffHasProfileAccess(profileId, user, {
      locationId,
      requiredPermission,
    });
    return true;
  }
}
