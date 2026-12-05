import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { VendorAccessService } from './vendor-access.service';
import { AuthenticatedOrgUser } from './vendor-onboarding.service';

@Injectable()
export class VendorStockMovementService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly accessService: VendorAccessService,
  ) {}

  async listMovements(
    inventoryId: string,
    user: AuthenticatedOrgUser,
    page = 1,
    limit = 20,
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
        orderBy: { createdAt: 'desc' },
        skip: (safePage - 1) * safeLimit,
        take: safeLimit,
      }),
      this.prisma.vendorStockMovement.count({ where: { inventoryId } }),
    ]);

    return {
      items,
      pagination: {
        page: safePage,
        limit: safeLimit,
        total,
        totalPages: Math.ceil(total / safeLimit),
      },
    };
  }
}
