import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, VendorBranchScope } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { ListVendorMovementsQueryDto } from '../dto/vendor-catalogue.dto';
import {
  assertVendorProfileAccess,
  isBusinessRestricted,
  VendorAccessContext,
} from '../guards/vendor-permission.guard';
import { VendorAccessService } from './vendor-access.service';
import { AuthenticatedOrgUser } from './vendor-onboarding.service';

@Injectable()
export class VendorStockMovementService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly accessService: VendorAccessService,
  ) {}

  async listVendorMovements(
    vendorAccountId: string,
    user: AuthenticatedOrgUser,
    query: ListVendorMovementsQueryDto,
    accessCtx?: VendorAccessContext,
  ) {
    if (!user?.organizationId && !this.accessService.isPlatformAdmin(user)) {
      throw new ForbiddenException('Organization context is required.');
    }

    const vendorAccount = await this.prisma.vendorAccount.findUnique({
      where: { id: vendorAccountId },
      select: { id: true, organizationId: true },
    });
    if (!vendorAccount) {
      throw new NotFoundException('Vendor account not found.');
    }
    if (
      !this.accessService.isPlatformAdmin(user) &&
      vendorAccount.organizationId !== user.organizationId
    ) {
      throw new ForbiddenException(
        'You do not have access to this vendor account movements.',
      );
    }

    if (query.profileId) {
      assertVendorProfileAccess(
        accessCtx,
        query.profileId,
        'You do not have access to stock movements for this vendor business.',
      );
      await this.accessService.assertStaffHasProfileAccess(
        query.profileId,
        user,
        { allowLocationScopedRead: true },
      );
    }

    const businessRestricted = isBusinessRestricted(accessCtx);
    const allowedProfileIds = businessRestricted
      ? accessCtx!.assignedProfileIds
      : undefined;

    const parsedPage = query.page ? Number.parseInt(query.page, 10) : 1;
    const parsedLimit = query.limit ? Number.parseInt(query.limit, 10) : 20;
    const safePage =
      Number.isFinite(parsedPage) && parsedPage >= 1 ? parsedPage : 1;
    const safeLimit =
      Number.isFinite(parsedLimit) && parsedLimit >= 1
        ? Math.min(100, parsedLimit)
        : 20;

    if (businessRestricted && allowedProfileIds!.length === 0) {
      return {
        items: [],
        pagination: {
          page: safePage,
          limit: safeLimit,
          total: 0,
          totalPages: 0,
        },
      };
    }

    let locationWhere: Prisma.VendorInventoryWhereInput | undefined;
    if (
      accessCtx &&
      !accessCtx.isOwner &&
      accessCtx.branchScope === VendorBranchScope.ASSIGNED_BRANCHES
    ) {
      if (accessCtx.assignedLocationIds.length === 0) {
        return {
          items: [],
          pagination: {
            page: safePage,
            limit: safeLimit,
            total: 0,
            totalPages: 0,
          },
        };
      }
      if (
        query.locationId &&
        !accessCtx.assignedLocationIds.includes(query.locationId)
      ) {
        throw new ForbiddenException(
          'You do not have access to the requested branch location.',
        );
      }
      locationWhere = query.locationId
        ? { locationId: query.locationId }
        : { locationId: { in: accessCtx.assignedLocationIds } };
    } else if (query.locationId) {
      locationWhere = { locationId: query.locationId };
    }

    const search = query.search?.trim();
    const createdAtFilter: Prisma.DateTimeFilter | undefined =
      query.dateFrom || query.dateTo
        ? {
            ...(query.dateFrom ? { gte: new Date(query.dateFrom) } : {}),
            ...(query.dateTo ? { lte: new Date(query.dateTo) } : {}),
          }
        : undefined;

    const where: Prisma.VendorStockMovementWhereInput = {
      ...(query.type ? { type: query.type } : {}),
      ...(query.referenceType?.trim()
        ? { referenceType: query.referenceType.trim() }
        : {}),
      ...(createdAtFilter ? { createdAt: createdAtFilter } : {}),
      inventory: {
        ...(locationWhere ?? {}),
        ...(query.offeringId ? { offeringId: query.offeringId } : {}),
        offering: {
          vendorAccountId,
          deletedAt: null,
          ...(query.profileId
            ? { profileId: query.profileId }
            : businessRestricted
              ? { profileId: { in: allowedProfileIds! } }
              : {}),
        },
      },
      ...(search
        ? {
            OR: [
              { reason: { contains: search, mode: 'insensitive' } },
              {
                inventory: {
                  offering: {
                    name: { contains: search, mode: 'insensitive' },
                  },
                },
              },
              {
                inventory: {
                  offering: {
                    sku: { contains: search, mode: 'insensitive' },
                  },
                },
              },
            ],
          }
        : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.vendorStockMovement.findMany({
        where,
        include: {
          actorUser: {
            select: { id: true, firstName: true, lastName: true, email: true },
          },
          inventory: {
            select: {
              id: true,
              locationId: true,
              location: { select: { id: true, name: true } },
              offering: {
                select: {
                  id: true,
                  name: true,
                  sku: true,
                  unitOfMeasure: true,
                  profileId: true,
                  profile: { select: { id: true, name: true } },
                },
              },
            },
          },
        },
        orderBy: { createdAt: 'desc' },
        skip: (safePage - 1) * safeLimit,
        take: safeLimit,
      }),
      this.prisma.vendorStockMovement.count({ where }),
    ]);

    return {
      items: items.map((m) => ({
        ...m,
        previousQty: m.balanceAfter - m.qtyDelta,
      })),
      pagination: {
        page: safePage,
        limit: safeLimit,
        total,
        totalPages: Math.ceil(total / safeLimit),
      },
    };
  }

  async listMovements(
    inventoryId: string,
    user: AuthenticatedOrgUser,
    page = 1,
    limit = 20,
    accessCtx?: VendorAccessContext,
  ) {
    const inv = await this.prisma.vendorInventory.findUnique({
      where: { id: inventoryId },
      include: {
        offering: { select: { id: true, profileId: true, deletedAt: true } },
      },
    });
    if (!inv || inv.offering.deletedAt) {
      throw new NotFoundException('Vendor inventory record not found.');
    }

    if (
      accessCtx &&
      !accessCtx.isOwner &&
      accessCtx.branchScope === VendorBranchScope.ASSIGNED_BRANCHES &&
      (!inv.locationId || !accessCtx.assignedLocationIds.includes(inv.locationId))
    ) {
      throw new ForbiddenException(
        'You do not have branch access to view movements for this location.',
      );
    }

    await this.accessService.assertStaffHasProfileAccess(
      inv.offering.profileId,
      user,
      { locationId: inv.locationId ?? undefined },
    );

    const safePage = Number.isFinite(page) && page >= 1 ? page : 1;
    const safeLimit =
      Number.isFinite(limit) && limit >= 1 ? Math.min(100, limit) : 20;

    const [items, total] = await Promise.all([
      this.prisma.vendorStockMovement.findMany({
        where: { inventoryId },
        include: {
          actorUser: {
            select: { id: true, firstName: true, lastName: true, email: true },
          },
        },
        orderBy: { createdAt: 'desc' },
        skip: (safePage - 1) * safeLimit,
        take: safeLimit,
      }),
      this.prisma.vendorStockMovement.count({ where: { inventoryId } }),
    ]);

    return {
      items: items.map((m) => ({
        ...m,
        previousQty: m.balanceAfter - m.qtyDelta,
      })),
      pagination: {
        page: safePage,
        limit: safeLimit,
        total,
        totalPages: Math.ceil(total / safeLimit),
      },
    };
  }
}
