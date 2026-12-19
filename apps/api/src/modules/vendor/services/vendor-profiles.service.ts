import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import {
  CreateVendorProfileDto,
  UpdateVendorProfileDto,
} from '../dto/vendor.dto';
import { AuthenticatedOrgUser } from './vendor-onboarding.service';
import { VendorAccessService } from './vendor-access.service';
import {
  isBusinessRestricted,
  VendorAccessContext,
} from '../guards/vendor-permission.guard';

@Injectable()
export class VendorProfilesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly accessService: VendorAccessService,
  ) {}

  private slugify(input: string): string {
    return input
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80);
  }

  private async resolveVendorAccount(user: AuthenticatedOrgUser) {
    if (!user?.organizationId) {
      throw new ForbiddenException('Organization context is required.');
    }
    const account = await this.prisma.vendorAccount.findUnique({
      where: { organizationId: user.organizationId },
    });
    if (!account) {
      throw new NotFoundException('VendorAccount not found.');
    }
    return account;
  }

  async assertProfileOwnedByOrg(profileId: string, organizationId: string) {
    return this.accessService.assertProfileOwnedByOrg(profileId, organizationId);
  }

  async listCategories() {
    return this.prisma.vendorCategory.findMany({
      where: { isActive: true },
      orderBy: { name: 'asc' },
    });
  }

  async listProfiles(
    user: AuthenticatedOrgUser,
    accessCtx?: VendorAccessContext,
  ) {
    const account = await this.resolveVendorAccount(user);
    const isAdmin = this.accessService.isOrgAdminOrVendorAdmin(user);
    const isVendorEmployee = Boolean(accessCtx?.employeeId);
    const businessRestricted = isBusinessRestricted(accessCtx);

    if (businessRestricted && accessCtx!.assignedProfileIds.length === 0) {
      return [];
    }

    const profiles = await this.prisma.vendorBusinessProfile.findMany({
      where: {
        vendorAccountId: account.id,
        deletedAt: null,
        ...(isAdmin || (isVendorEmployee && !businessRestricted)
          ? {}
          : isVendorEmployee
            ? { id: { in: accessCtx!.assignedProfileIds } }
            : {
                staffAssignments: {
                  some: {
                    orgStaff: {
                      userId: user.id,
                      organizationId: user.organizationId,
                      deletedAt: null,
                    },
                  },
                },
              }),
      },
      orderBy: { createdAt: 'desc' },
      include: {
        categories: { include: { category: true } },
        locations: { orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }] },
        ...(isAdmin
          ? {}
          : {
              staffAssignments: {
                where: {
                  orgStaff: {
                    userId: user.id,
                    organizationId: user.organizationId,
                    deletedAt: null,
                  },
                },
                select: { locationId: true },
              },
            }),
      },
    });

    if (isAdmin) return profiles;

    return profiles.map((p: any) => {
      const hasGlobal = p.staffAssignments?.some(
        (a: { locationId: string | null }) => a.locationId === null,
      );
      const allowedLocationIds = new Set(
        (p.staffAssignments || [])
          .map((a: { locationId: string | null }) => a.locationId)
          .filter(Boolean),
      );
      const { staffAssignments: _ignored, ...rest } = p;
      return {
        ...rest,
        locations: hasGlobal
          ? p.locations
          : p.locations.filter((l: { id: string }) =>
              allowedLocationIds.has(l.id),
            ),
      };
    });
  }

  async getProfile(profileId: string, user: AuthenticatedOrgUser) {
    const scope = await this.accessService.assertStaffHasProfileAccess(
      profileId,
      user,
      { allowLocationScopedRead: true },
    );
    const profile = await this.accessService.assertProfileOwnedByOrg(
      profileId,
      user.organizationId!,
    );
    if (scope.hasGlobalProfileAccess) {
      return profile;
    }
    const allowedSet = new Set(scope.allowedLocationIds);
    return {
      ...profile,
      locations: profile.locations.filter((l) => allowedSet.has(l.id)),
    };
  }

  async createProfile(user: AuthenticatedOrgUser, dto: CreateVendorProfileDto) {
    this.accessService.assertOrgAdminOrVendorAdmin(user);
    const account = await this.resolveVendorAccount(user);
    const baseSlug = this.slugify(dto.slug || dto.name) || 'vendor-profile';
    const uniqueSlug = `${baseSlug}-${Math.random().toString(36).slice(2, 7)}`;

    if (dto.categoryIds && dto.categoryIds.length > 0) {
      await this.validateActiveCategories(dto.categoryIds);
    }

    try {
      return await this.prisma.vendorBusinessProfile.create({
        data: {
          vendorAccountId: account.id,
          name: dto.name.trim(),
          slug: dto.slug ? this.slugify(dto.slug) : uniqueSlug,
          description: dto.description,
          logoUrl: dto.logoUrl,
          fulfilmentOptions: dto.fulfilmentOptions ?? [],
          ...(dto.categoryIds && dto.categoryIds.length > 0
            ? {
                categories: {
                  createMany: {
                    data: dto.categoryIds.map((categoryId) => ({ categoryId })),
                    skipDuplicates: true,
                  },
                },
              }
            : {}),
        },
        include: {
          categories: { include: { category: true } },
          locations: true,
        },
      });
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        throw new ConflictException(
          'A vendor profile with this slug already exists.',
        );
      }
      throw err;
    }
  }

  async updateProfile(
    profileId: string,
    user: AuthenticatedOrgUser,
    dto: UpdateVendorProfileDto,
  ) {
    await this.accessService.assertStaffHasProfileAccess(profileId, user);

    if (dto.categoryIds !== undefined) {
      await this.validateActiveCategories(dto.categoryIds);
    }

    return this.prisma.$transaction(async (tx) => {
      if (dto.categoryIds !== undefined) {
        await tx.vendorProfileCategory.deleteMany({ where: { profileId } });
        if (dto.categoryIds.length > 0) {
          await tx.vendorProfileCategory.createMany({
            data: dto.categoryIds.map((categoryId) => ({
              profileId,
              categoryId,
            })),
            skipDuplicates: true,
          });
        }
      }

      return tx.vendorBusinessProfile.update({
        where: { id: profileId },
        data: {
          ...(dto.name !== undefined && { name: dto.name.trim() }),
          ...(dto.description !== undefined && { description: dto.description }),
          ...(dto.logoUrl !== undefined && { logoUrl: dto.logoUrl }),
          ...(dto.fulfilmentOptions !== undefined && {
            fulfilmentOptions: dto.fulfilmentOptions,
          }),
          ...(dto.isActive !== undefined && { isActive: dto.isActive }),
        },
        include: {
          categories: { include: { category: true } },
          locations: true,
        },
      });
    });
  }

  async setProfileCategories(
    profileId: string,
    user: AuthenticatedOrgUser,
    categoryIds: string[],
  ) {
    return this.updateProfile(profileId, user, { categoryIds });
  }

  async setProfileActive(
    profileId: string,
    user: AuthenticatedOrgUser,
    isActive: boolean,
  ) {
    return this.updateProfile(profileId, user, { isActive });
  }

  private async validateActiveCategories(categoryIds: string[]) {
    if (categoryIds.length === 0) return;
    const uniqueIds = [...new Set(categoryIds)];
    const found = await this.prisma.vendorCategory.findMany({
      where: { id: { in: uniqueIds }, isActive: true },
      select: { id: true },
    });
    if (found.length !== uniqueIds.length) {
      throw new BadRequestException(
        'One or more vendor categories are invalid or inactive.',
      );
    }
  }
}
