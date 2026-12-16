import {
  Injectable,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AccountStatus, Prisma, UserRole } from '@prisma/client';

@Injectable()
export class InventoryService {
  constructor(private prisma: PrismaService) {}

  private async assertBranchAccess(
    db: PrismaService | Prisma.TransactionClient,
    organizationId: string,
    branchId: string,
    userId?: string,
    globalRole?: string,
  ) {
    const branch = await db.retailBranch.findFirst({
      where: { id: branchId, organizationId },
    });

    if (!branch) {
      throw new ForbiddenException(
        'You do not have access to this branch or it does not exist',
      );
    }

    if (
      globalRole === UserRole.SUPER_ADMIN ||
      globalRole === UserRole.ADMIN
    ) {
      return branch;
    }

    if (!userId) {
      throw new ForbiddenException('Authenticated user context is required');
    }

    const membership = await db.orgStaff.findFirst({
      where: {
        userId,
        organizationId,
        deletedAt: null,
      },
      include: {
        user: {
          select: {
            accountStatus: true,
            deletedAt: true,
          },
        },
        branches: {
          select: {
            branchId: true,
          },
        },
      },
    });

    if (
      !membership ||
      membership.user?.deletedAt ||
      membership.user?.accountStatus === AccountStatus.DEACTIVATED ||
      membership.user?.accountStatus === AccountStatus.SUSPENDED
    ) {
      throw new ForbiddenException(
        'Active organization membership is required',
      );
    }

    if (membership.role === UserRole.ADMIN) {
      return branch;
    }

    const assignedBranchIds = new Set<string>(
      (membership.branches ?? []).map((b) => b.branchId),
    );
    if (membership.retailBranchId) {
      assignedBranchIds.add(membership.retailBranchId);
    }

    if (!assignedBranchIds.has(branchId)) {
      throw new ForbiddenException(
        'You do not have access to this branch',
      );
    }

    return branch;
  }

  /**
   * Adjust inventory levels manually or via sync.
   * This handles creating the movement log atomically.
   */
  async adjustInventory(
    organizationId: string,
    branchId: string,
    productId: string,
    quantity: number,
    userId: string,
    reason: string,
    globalRole?: string,
  ) {
    return this.prisma.$transaction(async (tx) => {
      await this.assertBranchAccess(
        tx,
        organizationId,
        branchId,
        userId,
        globalRole,
      );

      // Verify product belongs to the authenticated organization
      const product = await tx.product.findFirst({
        where: { id: productId, organizationId },
      });

      if (!product) {
        throw new ForbiddenException(
          'You do not have access to this product or it does not exist',
        );
      }

      // Find current inventory
      const current = await tx.inventory.findUnique({
        where: { branchId_productId: { branchId, productId } },
      });

      const currentQty = current ? current.quantity : 0;
      const newQty = currentQty + quantity;

      if (newQty < 0) {
        throw new BadRequestException('Inventory cannot be negative');
      }

      // Upsert inventory
      const updated = await tx.inventory.upsert({
        where: { branchId_productId: { branchId, productId } },
        update: { quantity: newQty },
        create: {
          branchId,
          productId,
          quantity: newQty,
        },
      });

      // Log movement
      await tx.inventoryMovement.create({
        data: {
          branchId,
          productId,
          type: 'ADJUSTMENT',
          quantity,
          referenceType: 'MANUAL',
          reason,
          createdBy: userId,
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: userId,
          actorType: 'USER',
          action: 'inventory.adjust',
          resourceType: 'Inventory',
          resourceId: updated.id,
          changes: { old: current as any, new: updated as any },
        },
      });

      return updated;
    });
  }

  /**
   * Deduct inventory atomically when a sale is completed.
   */
  async deductInventoryForSale(
    tx: Prisma.TransactionClient,
    branchId: string,
    productId: string,
    quantity: number,
    orderId: string,
  ) {
    if (quantity <= 0) {
      throw new BadRequestException('Deduction quantity must be positive');
    }

    const affected = await tx.inventory.updateMany({
      where: {
        branchId,
        productId,
        quantity: { gte: quantity },
      },
      data: {
        quantity: { decrement: quantity },
      },
    });

    if (affected.count === 0) {
      throw new BadRequestException(
        `Insufficient inventory for product ${productId}`,
      );
    }

    const updated = await tx.inventory.findUnique({
      where: { branchId_productId: { branchId, productId } },
    });

    await tx.inventoryMovement.create({
      data: {
        branchId,
        productId,
        type: 'OUT',
        quantity: -quantity,
        referenceType: 'SALE',
        referenceId: orderId,
        reason: 'Order Fulfillment',
        createdBy: 'SYSTEM',
      },
    });

    return updated!;
  }

  /**
   * Fetch inventory for a specific branch, including product details.
   */
  async getInventoryByBranch(
    organizationId: string,
    branchId: string,
    userId?: string,
    globalRole?: string,
  ) {
    await this.assertBranchAccess(
      this.prisma,
      organizationId,
      branchId,
      userId,
      globalRole,
    );

    return this.prisma.inventory.findMany({
      where: { branchId, branch: { organizationId } },
      include: {
        product: {
          include: {
            category: true,
          },
        },
      },
    });
  }

  /**
   * Fetch inventory movement history for a branch (and optional product).
   */
  async getInventoryMovements(
    organizationId: string,
    branchId: string,
    productId?: string,
    userId?: string,
    globalRole?: string,
  ) {
    await this.assertBranchAccess(
      this.prisma,
      organizationId,
      branchId,
      userId,
      globalRole,
    );

    const where: any = { branchId, branch: { organizationId } };
    if (productId) {
      where.productId = productId;
    }

    return this.prisma.inventoryMovement.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 50,
      include: {
        product: {
          select: {
            id: true,
            name: true,
            sku: true,
          },
        },
      },
    });
  }
}
