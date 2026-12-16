import {
  Injectable,
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateFoodOrderDto } from './dto/create-food-order.dto';
import { randomBytes } from 'crypto';
import {
  AccountStatus,
  FoodOrderStatus,
  Prisma,
  UserRole,
} from '@prisma/client';
import {
  BusinessCapability,
  CategoryCapabilities,
} from '../../auth/business-capabilities';

@Injectable()
export class OrdersService {
  constructor(private readonly prisma: PrismaService) {}

  async createOrder(
    userId: string,
    organizationId: string | undefined,
    dto: CreateFoodOrderDto,
    idempotencyKey?: string,
  ) {
    // 1. Verify branch exists, is active, and belongs to a FOOD business with ORDERS capability
    const branch = await this.prisma.retailBranch.findUnique({
      where: { id: dto.branchId },
      include: { organization: true },
    });

    if (!branch || branch.isActive === false || !branch.organization || branch.organization.deletedAt) {
      throw new BadRequestException('Branch not found');
    }

    if (organizationId && branch.organizationId !== organizationId) {
      throw new BadRequestException(
        'Branch does not belong to your organization',
      );
    }

    if (branch.organization.businessCategory !== 'FOOD') {
      throw new BadRequestException(
        'Branch does not belong to a FOOD business',
      );
    }

    const allowedCapabilities =
      CategoryCapabilities[branch.organization.businessCategory] || [];
    if (!allowedCapabilities.includes(BusinessCapability.ORDERS)) {
      throw new ForbiddenException(
        'This business type does not support food ordering.',
      );
    }

    const targetOrganizationId = branch.organizationId;

    // 2. Check Idempotency Key
    if (idempotencyKey) {
      const existingOrder = await this.prisma.foodOrder.findUnique({
        where: { idempotencyKey },
      });

      if (existingOrder) {
        if (existingOrder.userId !== userId) {
          throw new ConflictException('Idempotency key conflict');
        }
        return this.getOrderWithDetails(existingOrder.id);
      }
    }

    // 3. Process items and calculate totals inside a transaction
    try {
      return await this.prisma.$transaction(async (tx) => {
        // Double check idempotency inside transaction to avoid race conditions
        if (idempotencyKey) {
          const existingTxOrder = await tx.foodOrder.findUnique({
            where: { idempotencyKey },
          });
          if (existingTxOrder) {
            if (existingTxOrder.userId !== userId) {
              throw new ConflictException('Idempotency key conflict');
            }
            return existingTxOrder; // Will fetch details later
          }
        }

        const productIds = dto.items.map((i) => i.foodMenuItemId);

        // Detect duplicates in request
        if (new Set(productIds).size !== productIds.length) {
          throw new BadRequestException('Duplicate menu items in order');
        }

        const menuItems = await tx.foodMenuItem.findMany({
          where: { id: { in: productIds } },
          include: { category: { include: { menu: true } } },
        });

        const itemMap = new Map(menuItems.map((i) => [i.id, i]));

        const orderItemsToCreate = [];
        let subtotal = 0;

        for (const reqItem of dto.items) {
          const menuItem = itemMap.get(reqItem.foodMenuItemId);

          if (!menuItem) {
            throw new BadRequestException(
              `Menu item ${reqItem.foodMenuItemId} not found`,
            );
          }

          if (!menuItem.isActive) {
            throw new BadRequestException(
              `Menu item ${menuItem.name} is inactive`,
            );
          }

          if (menuItem.category.menu.branchId !== dto.branchId) {
            throw new BadRequestException(
              `Menu item ${menuItem.name} does not belong to the selected branch`,
            );
          }

          if (menuItem.category.menu.organizationId !== targetOrganizationId) {
            throw new BadRequestException(
              `Menu item ${menuItem.name} does not belong to your organization`,
            );
          }

          const lineTotal = menuItem.price * reqItem.quantity;
          subtotal += lineTotal;

          orderItemsToCreate.push({
            foodMenuItemId: menuItem.id,
            itemName: menuItem.name,
            unitPrice: menuItem.price,
            quantity: reqItem.quantity,
            lineTotal,
          });
        }

        const total = subtotal; // No taxes/delivery fees for phase 5F
        const orderNumber = `FOOD-${Date.now()}-${randomBytes(2).toString('hex').toUpperCase()}`;

        const order = await tx.foodOrder.create({
          data: {
            orderNumber,
            organizationId: targetOrganizationId,
            branchId: dto.branchId,
            userId,
            status: 'PENDING',
            subtotal,
            total,
            idempotencyKey,
            fulfillmentType: dto.fulfillmentType,
            deliveryAddress: (dto.deliveryAddress as any) || null,
            paymentMethod: 'CASH',
            items: {
              create: orderItemsToCreate,
            },
            statusHistory: {
              create: [
                {
                  toStatus: 'PENDING',
                  changedByUserId: userId,
                },
              ],
            },
          },
          include: {
            items: true,
            branch: { select: { name: true } },
            statusHistory: { orderBy: { createdAt: 'desc' } },
          },
        });

        return order;
      });
    } catch (error: any) {
      if (
        error.code === 'P2002' &&
        error.meta?.target?.includes('idempotencyKey')
      ) {
        const existingOrder = await this.prisma.foodOrder.findUnique({
          where: { idempotencyKey: idempotencyKey! },
        });
        if (existingOrder) {
          if (existingOrder.userId !== userId) {
            throw new ConflictException('Idempotency key conflict');
          }
          return this.getOrderWithDetails(existingOrder.id);
        }
      }
      throw error;
    }
  }

  async getOrderWithDetails(orderId: string) {
    return this.prisma.foodOrder.findUnique({
      where: { id: orderId },
      include: {
        items: true,
        branch: { select: { name: true } },
        statusHistory: { orderBy: { createdAt: 'desc' } },
      },
    });
  }

  async getOrderForUser(orderId: string, userId: string) {
    const order = await this.prisma.foodOrder.findUnique({
      where: { id: orderId },
      include: {
        items: true,
        branch: { select: { name: true } },
        statusHistory: { orderBy: { createdAt: 'desc' } },
      },
    });

    if (!order) {
      throw new BadRequestException('Order not found');
    }

    if (order.userId !== userId) {
      throw new BadRequestException('Order not found');
    }

    return order;
  }

  private readonly validStatusTransitions: Record<
    FoodOrderStatus,
    FoodOrderStatus[]
  > = {
    [FoodOrderStatus.PENDING]: [
      FoodOrderStatus.ACCEPTED,
      FoodOrderStatus.CANCELLED,
    ],
    [FoodOrderStatus.ACCEPTED]: [
      FoodOrderStatus.PREPARING,
      FoodOrderStatus.CANCELLED,
    ],
    [FoodOrderStatus.PREPARING]: [
      FoodOrderStatus.READY,
      FoodOrderStatus.CANCELLED,
    ],
    [FoodOrderStatus.READY]: [FoodOrderStatus.COMPLETED],
    [FoodOrderStatus.COMPLETED]: [],
    [FoodOrderStatus.CANCELLED]: [],
  };

  private async resolveAuthorizedBranchScope(
    db: Prisma.TransactionClient | PrismaService,
    organizationId: string,
    userId?: string,
    globalRole?: string,
  ): Promise<{ isOrgWide: boolean; allowedBranchIds: string[] }> {
    if (
      globalRole === UserRole.SUPER_ADMIN ||
      globalRole === UserRole.ADMIN
    ) {
      return { isOrgWide: true, allowedBranchIds: [] };
    }

    if (!userId) {
      throw new ForbiddenException(
        'User identity is required to access business orders',
      );
    }

    const membership = await db.orgStaff.findFirst({
      where: {
        organizationId,
        userId,
        deletedAt: null,
      },
      select: {
        role: true,
        retailBranchId: true,
        branches: {
          select: { branchId: true },
        },
        user: {
          select: {
            accountStatus: true,
            deletedAt: true,
          },
        },
      },
    });

    if (
      !membership ||
      membership.user?.deletedAt ||
      (membership.user?.accountStatus &&
        membership.user.accountStatus !== AccountStatus.ACTIVE)
    ) {
      throw new ForbiddenException('Active organization membership required');
    }

    if (membership.role === 'ADMIN') {
      return { isOrgWide: true, allowedBranchIds: [] };
    }

    const branchIdSet = new Set<string>();
    for (const assignment of membership.branches ?? []) {
      if (assignment.branchId) {
        branchIdSet.add(assignment.branchId);
      }
    }
    if (membership.retailBranchId) {
      branchIdSet.add(membership.retailBranchId);
    }

    const allowedBranchIds = Array.from(branchIdSet);
    if (allowedBranchIds.length === 0) {
      throw new ForbiddenException('No branch assigned to staff member');
    }

    return { isOrgWide: false, allowedBranchIds };
  }

  async getBusinessOrders(
    organizationId: string,
    page: number = 1,
    limit: number = 20,
    status?: string,
    branchId?: string,
    userId?: string,
    globalRole?: string,
  ) {
    const scope = await this.resolveAuthorizedBranchScope(
      this.prisma,
      organizationId,
      userId,
      globalRole,
    );

    const take = limit;
    const skip = (page - 1) * limit;

    const where: any = { organizationId };
    if (status) {
      where.status = status;
    }

    if (scope.isOrgWide) {
      if (branchId) {
        where.branchId = branchId;
      }
    } else if (branchId) {
      if (!scope.allowedBranchIds.includes(branchId)) {
        throw new ForbiddenException(
          'Access denied for requested branch orders',
        );
      }
      where.branchId = branchId;
    } else {
      where.branchId = { in: scope.allowedBranchIds };
    }

    const [data, total] = await Promise.all([
      this.prisma.foodOrder.findMany({
        where,
        take,
        skip,
        orderBy: { createdAt: 'desc' },
        include: {
          items: true,
          branch: { select: { name: true } },
          user: { select: { firstName: true, lastName: true, phone: true } },
        },
      }),
      this.prisma.foodOrder.count({ where }),
    ]);

    return {
      data,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async getBusinessOrder(
    orderId: string,
    organizationId: string,
    userId?: string,
    globalRole?: string,
  ) {
    const scope = await this.resolveAuthorizedBranchScope(
      this.prisma,
      organizationId,
      userId,
      globalRole,
    );

    const order = await this.prisma.foodOrder.findUnique({
      where: { id: orderId },
      include: {
        items: true,
        branch: { select: { name: true } },
        user: { select: { firstName: true, lastName: true, phone: true } },
        statusHistory: { orderBy: { createdAt: 'desc' } },
      },
    });

    if (!order || order.organizationId !== organizationId) {
      throw new BadRequestException('Order not found');
    }

    if (!scope.isOrgWide && !scope.allowedBranchIds.includes(order.branchId)) {
      throw new ForbiddenException('Access denied for this branch order');
    }

    return order;
  }

  async updateOrderStatus(
    orderId: string,
    organizationId: string,
    newStatus: FoodOrderStatus,
    changedByUserId: string,
    globalRole?: string,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const scope = await this.resolveAuthorizedBranchScope(
        tx,
        organizationId,
        changedByUserId,
        globalRole,
      );

      if (typeof tx.$queryRaw === 'function') {
        await tx.$queryRaw(
          Prisma.sql`SELECT "id" FROM "FoodOrder" WHERE "id" = ${orderId} AND "organizationId" = ${organizationId} FOR UPDATE`,
        );
      }

      const order = await tx.foodOrder.findUnique({
        where: { id: orderId },
        select: {
          id: true,
          organizationId: true,
          branchId: true,
          status: true,
        },
      });

      if (!order || order.organizationId !== organizationId) {
        throw new BadRequestException('Order not found');
      }

      if (!scope.isOrgWide && !scope.allowedBranchIds.includes(order.branchId)) {
        throw new ForbiddenException('Access denied for this branch order');
      }

      if (
        order.status === newStatus ||
        order.status === FoodOrderStatus.COMPLETED ||
        order.status === FoodOrderStatus.CANCELLED
      ) {
        throw new ConflictException(
          `Order status is already ${order.status} and cannot transition to ${newStatus}`,
        );
      }

      const allowedNext = this.validStatusTransitions[order.status];
      if (!allowedNext || !allowedNext.includes(newStatus)) {
        throw new BadRequestException(
          `Invalid status transition from ${order.status} to ${newStatus}`,
        );
      }

      const updateResult = await tx.foodOrder.updateMany({
        where: {
          id: orderId,
          organizationId,
          status: order.status,
        },
        data: {
          status: newStatus,
        },
      });

      if (updateResult.count !== 1) {
        throw new ConflictException(
          `Concurrent order status modification detected for ${orderId}`,
        );
      }

      await tx.foodOrderStatusHistory.create({
        data: {
          foodOrderId: orderId,
          fromStatus: order.status,
          toStatus: newStatus,
          changedByUserId,
        },
      });

      return tx.foodOrder.findUnique({
        where: { id: orderId },
        include: {
          items: true,
          branch: { select: { name: true } },
          user: { select: { firstName: true, lastName: true, phone: true } },
          statusHistory: { orderBy: { createdAt: 'desc' } },
        },
      });
    });
  }
}
