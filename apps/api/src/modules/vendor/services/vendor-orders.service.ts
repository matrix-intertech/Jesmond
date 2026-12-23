import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  ActorType,
  BusinessCategory,
  BusinessVerificationStatus,
  OrgStatus,
  Prisma,
  VendorAccountStatus,
  VendorInventoryMode,
  VendorOfferingStatus,
  VendorOfferingType,
  VendorOrderStatus,
  VendorPricingModel,
  VendorProcurementPaymentStatus,
} from '@prisma/client';
import { randomBytes } from 'crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { BuyerAccessContext } from '../../buyer/services/buyer-access.service';
import {
  isBusinessRestricted,
  VendorAccessContext,
} from '../guards/vendor-permission.guard';
import {
  AcceptVendorOrderDto,
  CancelVendorOrderDto,
  CompleteVendorOrderDto,
  CreateVendorOrderDto,
  ListVendorOrdersQueryDto,
  RejectVendorOrderDto,
  UpdateOrderFulfilmentDto,
  UpdateVendorOrderCreditDto,
  UpdateVendorOrderPaymentStatusDto,
} from '../dto/vendor-procurement.dto';
import { AuthenticatedOrgUser } from './vendor-onboarding.service';
import { VendorAccessService } from './vendor-access.service';
import { VendorFirstOrderAllowanceService } from './vendor-first-order-allowance.service';
import {
  ReservableOrderItem,
  VendorStockReservationService,
} from './vendor-stock-reservation.service';
import { VendorNotificationsService } from './vendor-notifications.service';

@Injectable()
export class VendorOrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly accessService: VendorAccessService,
    private readonly allowanceService: VendorFirstOrderAllowanceService,
    private readonly reservationService: VendorStockReservationService,
    private readonly vendorNotifications: VendorNotificationsService,
  ) {}

  async assignBuyerBranch(user: AuthenticatedOrgUser, orderId: string, branchId: string) {
    if (!user.organizationId) throw new ForbiddenException('Organization context required.');
    const organizationId = user.organizationId;
    return this.prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "VendorOrder" WHERE id = ${orderId} FOR UPDATE`;
      const order = await tx.vendorOrder.findFirst({ where: { id: orderId, buyerOrganizationId: organizationId }, include: { quotation: { select: { rfq: { select: { buyerBranchId: true } } } } } });
      if (!order) throw new NotFoundException('Order not found.');
      if (order.buyerBranchId) throw new BadRequestException('Order already has a buyer branch.');
      const branch = await tx.retailBranch.findFirst({ where: { id: branchId, organizationId, isActive: true }, select: { id: true } });
      if (!branch) throw new BadRequestException('Active buyer branch not found in this organization.');
      if (order.quotation?.rfq.buyerBranchId && order.quotation.rfq.buyerBranchId !== branch.id) throw new BadRequestException('Order branch must match its RFQ branch.');
      const saved = await tx.vendorOrder.update({ where: { id: orderId }, data: { buyerBranchId: branch.id } });
      await tx.auditLog.create({ data: { actorId: user.id, actorType: ActorType.USER, action: 'vendor.order.buyer_branch_assigned', resourceType: 'VendorOrder', resourceId: orderId, changes: { buyerBranchId: branch.id } } });
      return saved;
    });
  }

  private parsePagination(page?: string, limit?: string) {
    const parsedPage = page ? Number.parseInt(page, 10) : 1;
    const parsedLimit = limit ? Number.parseInt(limit, 10) : 20;
    const safePage =
      Number.isFinite(parsedPage) && parsedPage >= 1 ? parsedPage : 1;
    const safeLimit =
      Number.isFinite(parsedLimit) && parsedLimit >= 1
        ? Math.min(100, parsedLimit)
        : 20;
    return { safePage, safeLimit };
  }

  private generateOrderNumber(): string {
    const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const randPart = randomBytes(3).toString('hex').toUpperCase();
    return `VO-${datePart}-${randPart}`;
  }

  private async resolveItemPricing(
    tx: Prisma.TransactionClient,
    offering: {
      id: string;
      name: string;
      type: VendorOfferingType;
      pricingModel: VendorPricingModel;
      basePriceMinor: number | null;
      currency: string;
      minOrderQty: number;
      minOrderValueMinor: number | null;
    },
    buyerOrganizationId: string,
    quantity: number,
  ): Promise<{
    unitPriceMinor: number;
    appliedPriceSource: string;
    negotiatedPriceId: string | null;
    lineTotalMinor: number;
  }> {
    if (offering.pricingModel === VendorPricingModel.QUOTE_REQUIRED) {
      throw new BadRequestException(
        `Offering "${offering.name}" requires a quotation and cannot be ordered directly.`,
      );
    }
    if (quantity < offering.minOrderQty) {
      throw new BadRequestException(
        `Offering "${offering.name}" requires a minimum order quantity of ${offering.minOrderQty}.`,
      );
    }

    const now = new Date();
    const negotiated = await tx.vendorBusinessPrice.findFirst({
      where: {
        offeringId: offering.id,
        buyerOrganizationId,
        isActive: true,
        effectiveFrom: { lte: now },
        OR: [{ effectiveTo: null }, { effectiveTo: { gt: now } }],
      },
      orderBy: { effectiveFrom: 'desc' },
    });

    let unitPriceMinor: number | null = null;
    let appliedPriceSource = 'BASE_PRICE';
    let negotiatedPriceId: string | null = null;

    if (negotiated) {
      unitPriceMinor = negotiated.unitPriceMinor;
      appliedPriceSource = 'NEGOTIATED';
      negotiatedPriceId = negotiated.id;
    } else {
      const tier = await tx.vendorPriceTier.findFirst({
        where: {
          offeringId: offering.id,
          minQty: { lte: quantity },
          OR: [{ maxQty: null }, { maxQty: { gte: quantity } }],
        },
        orderBy: { minQty: 'desc' },
      });

      if (tier) {
        unitPriceMinor = tier.unitPriceMinor;
        appliedPriceSource = 'BULK_TIER';
      } else {
        unitPriceMinor = offering.basePriceMinor;
        appliedPriceSource = 'BASE_PRICE';
      }
    }

    if (unitPriceMinor === null || unitPriceMinor === undefined) {
      throw new BadRequestException(
        `No valid price configured for offering "${offering.name}".`,
      );
    }

    const lineTotalMinor = unitPriceMinor * quantity;
    if (
      offering.minOrderValueMinor !== null &&
      offering.minOrderValueMinor !== undefined &&
      lineTotalMinor < offering.minOrderValueMinor
    ) {
      throw new BadRequestException(
        `Offering "${offering.name}" requires a minimum line value of ${offering.minOrderValueMinor} minor units.`,
      );
    }

    return {
      unitPriceMinor,
      appliedPriceSource,
      negotiatedPriceId,
      lineTotalMinor,
    };
  }

  async createOrder(user: AuthenticatedOrgUser, dto: CreateVendorOrderDto) {
    if (!user?.organizationId) {
      throw new ForbiddenException('Organization context is required.');
    }
    const buyerOrgId = user.organizationId;

    const [buyerOrg, vendorAccount] = await Promise.all([
      this.prisma.organization.findUnique({
        where: { id: buyerOrgId },
        select: {
          id: true,
          name: true,
          status: true,
          businessCategory: true,
          deletedAt: true,
          profileCompletion: {
            select: { overallStatus: true },
          },
        },
      }),
      this.prisma.vendorAccount.findUnique({
        where: { id: dto.vendorAccountId },
        include: {
          organization: {
            select: {
              id: true,
              name: true,
              businessCategory: true,
              deletedAt: true,
            },
          },
        },
      }),
    ]);

    if (!buyerOrg || buyerOrg.deletedAt) {
      throw new NotFoundException('Buyer organization not found.');
    }
    if (buyerOrg.status !== OrgStatus.VERIFIED) {
      throw new ForbiddenException(
        'Business verification is required before placing vendor orders.',
      );
    }
    if (
      buyerOrg.profileCompletion &&
      buyerOrg.profileCompletion.overallStatus !==
        BusinessVerificationStatus.VERIFIED
    ) {
      throw new ForbiddenException(
        'Complete business verification is required before placing vendor orders.',
      );
    }
    if (!vendorAccount || vendorAccount.organization.deletedAt) {
      throw new NotFoundException('Vendor account not found.');
    }
    if (
      buyerOrg.businessCategory === BusinessCategory.RENTALS ||
      vendorAccount.organization.businessCategory === BusinessCategory.RENTALS
    ) {
      throw new ForbiddenException(
        'Property/accommodation listing providers are excluded from vendor procurement.',
      );
    }
    if (buyerOrgId === vendorAccount.organizationId) {
      throw new BadRequestException(
        'An organization cannot place a procurement order with itself.',
      );
    }
    if (vendorAccount.status !== VendorAccountStatus.APPROVED) {
      throw new ForbiddenException(
        'Vendor account must be APPROVED to receive procurement orders.',
      );
    }

    const createdOrder = await this.prisma.$transaction(async (tx) => {
      if (dto.buyerBranchId) {
        const branch = await tx.retailBranch.findFirst({ where: { id: dto.buyerBranchId, organizationId: buyerOrgId, isActive: true }, select: { id: true } });
        if (!branch) throw new ForbiddenException('Active buyer branch not found in this organization.');
      }
      const profile = await tx.vendorBusinessProfile.findFirst({
        where: {
          id: dto.profileId,
          vendorAccountId: vendorAccount.id,
          isActive: true,
          deletedAt: null,
        },
      });
      if (!profile) {
        throw new NotFoundException(
          'Active vendor business profile not found for this vendor.',
        );
      }

      if (dto.locationId) {
        const location = await tx.vendorLocation.findFirst({
          where: {
            id: dto.locationId,
            profileId: profile.id,
            isActive: true,
          },
        });
        if (!location) {
          throw new BadRequestException(
            'Active locationId not found for this vendor profile.',
          );
        }
      }

      const eligibility = await this.allowanceService.checkEligibility(tx, {
        buyerOrganizationId: buyerOrgId,
        vendorAccount,
        profileId: profile.id,
        locationId: dto.locationId ?? null,
      });

      const resolvedItems: Array<{
        offeringId: string;
        inventoryId: string | null;
        offeringName: string;
        offeringType: VendorOfferingType;
        sku: string | null;
        unitOfMeasure: string;
        pricingModel: VendorPricingModel;
        quantity: number;
        unitPriceMinor: number;
        currency: string;
        appliedPriceSource: string;
        negotiatedPriceId: string | null;
        lineTotalMinor: number;
        notes: string | null;
      }> = [];

      let orderCurrency: string | null = null;
      let subtotalMinor = 0;

      for (const itemDto of dto.items) {
        const offering = await tx.vendorOffering.findFirst({
          where: {
            id: itemDto.offeringId,
            profileId: profile.id,
            vendorAccountId: vendorAccount.id,
            status: VendorOfferingStatus.PUBLISHED,
            isActive: true,
            deletedAt: null,
          },
        });
        if (!offering) {
          throw new NotFoundException(
            `Published active offering ${itemDto.offeringId} not found in this vendor profile.`,
          );
        }

        if (!orderCurrency) {
          orderCurrency = offering.currency;
        } else if (orderCurrency !== offering.currency) {
          throw new BadRequestException(
            'All items in a procurement order must use the same currency.',
          );
        }

        const pricing = await this.resolveItemPricing(
          tx,
          offering,
          buyerOrgId,
          itemDto.quantity,
        );

        let inventoryId: string | null = null;
        if (
          offering.type === VendorOfferingType.PRODUCT &&
          offering.inventoryMode === VendorInventoryMode.FULL_INVENTORY
        ) {
          let inv = null;
          if (dto.locationId) {
            inv = await tx.vendorInventory.findFirst({
              where: { offeringId: offering.id, locationId: dto.locationId },
            });
            if (!inv) {
              const hasBranchSpecificStock = await tx.vendorInventory.findFirst({
                where: { offeringId: offering.id, locationId: { not: null } },
                select: { id: true },
              });
              if (hasBranchSpecificStock) {
                throw new BadRequestException(
                  `No inventory configured at the selected supplier location for "${offering.name}".`,
                );
              }
              inv = await tx.vendorInventory.findFirst({
                where: { offeringId: offering.id, locationId: null },
              });
            }
          } else {
            inv = await tx.vendorInventory.findFirst({
              where: { offeringId: offering.id, locationId: null },
            });
            if (!inv) {
              const candidates = await tx.vendorInventory.findMany({
                where: { offeringId: offering.id },
                take: 2,
              });
              if (candidates.length === 1) {
                inv = candidates[0];
              } else if (candidates.length > 1) {
                throw new BadRequestException(
                  `Supplier location is required for "${offering.name}" because stock is tracked across multiple locations.`,
                );
              }
            }
          }
          if (!inv) {
            throw new BadRequestException(
              `Tracked inventory record not configured for "${offering.name}".`,
            );
          }
          if (inv.onHandQty - inv.reservedQty < itemDto.quantity) {
            throw new ConflictException(
              `Insufficient available stock for "${offering.name}".`,
            );
          }
          inventoryId = inv.id;
        }

        subtotalMinor += pricing.lineTotalMinor;
        resolvedItems.push({
          offeringId: offering.id,
          inventoryId,
          offeringName: offering.name,
          offeringType: offering.type,
          sku: offering.sku,
          unitOfMeasure: offering.unitOfMeasure,
          pricingModel: offering.pricingModel,
          quantity: itemDto.quantity,
          unitPriceMinor: pricing.unitPriceMinor,
          currency: offering.currency,
          appliedPriceSource: pricing.appliedPriceSource,
          negotiatedPriceId: pricing.negotiatedPriceId,
          lineTotalMinor: pricing.lineTotalMinor,
          notes: itemDto.notes?.trim() ?? null,
        });
      }

      const order = await tx.vendorOrder.create({
        data: {
          orderNumber: this.generateOrderNumber(),
          buyerOrganizationId: buyerOrgId,
          buyerBranchId: dto.buyerBranchId ?? null,
          vendorAccountId: vendorAccount.id,
          profileId: profile.id,
          locationId: dto.locationId ?? null,
          relationshipId: eligibility.relationship?.id ?? null,
          usedFirstOrderAllowance: eligibility.usedFirstOrderAllowance,
          status: VendorOrderStatus.PENDING_VENDOR_ACCEPTANCE,
          currency: orderCurrency || 'AUD',
          subtotalMinor,
          totalMinor: subtotalMinor,
          buyerNotes: dto.buyerNotes?.trim() ?? null,
          createdByUserId: user.id,
          items: {
            create: resolvedItems,
          },
        },
        include: {
          items: true,
        },
      });

      await tx.vendorOrderStatusHistory.create({
        data: {
          orderId: order.id,
          previousStatus: null,
          newStatus: VendorOrderStatus.PENDING_VENDOR_ACCEPTANCE,
          reason: 'Buyer submitted procurement order',
          actorUserId: user.id,
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: user.id,
          actorType: ActorType.USER,
          action: 'vendor.order.created',
          resourceType: 'VendorOrder',
          resourceId: order.id,
          changes: {
            orderNumber: order.orderNumber,
            buyerOrganizationId: buyerOrgId,
            vendorAccountId: vendorAccount.id,
            totalMinor: order.totalMinor,
            usedFirstOrderAllowance: order.usedFirstOrderAllowance,
          },
        },
      });

      return order;
    });

    await this.vendorNotifications.notifyOrganizationAdmins({
      organizationId: vendorAccount.organizationId,
      type: 'VENDOR_ORDER_CREATED',
      title: `New Procurement Order ${createdOrder.orderNumber}`,
      body: `${buyerOrg.name} submitted procurement order ${createdOrder.orderNumber}.`,
      actionUrl: `/vendor/orders/${createdOrder.id}`,
      metadata: { orderId: createdOrder.id, orderNumber: createdOrder.orderNumber },
      idempotencyPrefix: `vendor-order-created:${createdOrder.id}`,
    });

    return createdOrder;
  }

  async listBuyerOrders(user: AuthenticatedOrgUser, query: ListVendorOrdersQueryDto, context?: BuyerAccessContext) {
    if (!user?.organizationId) {
      throw new ForbiddenException('Organization context is required.');
    }
    const { safePage, safeLimit } = this.parsePagination(query.page, query.limit);
    const where: Prisma.VendorOrderWhereInput = {
      buyerOrganizationId: user.organizationId,
      ...(context && context.orgRole !== 'ADMIN' && !context.permissions.includes('*') ? { buyerBranchId: { in: context.branchIds } } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.profileId ? { profileId: query.profileId } : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.vendorOrder.findMany({
        where,
        skip: (safePage - 1) * safeLimit,
        take: safeLimit,
        orderBy: { createdAt: 'desc' },
        include: {
          vendorAccount: {
            select: {
              id: true,
              organization: { select: { id: true, name: true } },
            },
          },
          profile: { select: { id: true, name: true, slug: true } },
          items: true,
        },
      }),
      this.prisma.vendorOrder.count({ where }),
    ]);

    const enrichedItems = items.map((order: any) => {
      const confirmedPaidMinor = Array.isArray(order.payments)
        ? order.payments.reduce((s: number, p: any) => s + (p.amountMinor || 0), 0)
        : 0;
      const isClosed =
        order.status === VendorOrderStatus.CANCELLED ||
        order.status === VendorOrderStatus.REJECTED;
      const outstandingMinor = isClosed
        ? 0
        : Math.max(0, (order.totalMinor || 0) - confirmedPaidMinor);
      return {
        ...order,
        confirmedPaidMinor,
        outstandingMinor,
      };
    });

    return {
      items: enrichedItems,
      pagination: {
        page: safePage,
        limit: safeLimit,
        total,
        totalPages: Math.ceil(total / safeLimit),
      },
    };
  }

  async getBuyerOrder(user: AuthenticatedOrgUser, orderId: string) {
    if (!user?.organizationId) {
      throw new ForbiddenException('Organization context is required.');
    }
    const order = await this.prisma.vendorOrder.findUnique({
      where: { id: orderId },
      include: {
        items: true,
        statusHistory: { orderBy: { createdAt: 'desc' } },
        reservations: true,
        vendorAccount: {
          select: {
            id: true,
            organization: { select: { id: true, name: true } },
          },
        },
        profile: { select: { id: true, name: true, slug: true } },
        location: { select: { id: true, name: true } },
      },
    });
    if (!order) {
      throw new NotFoundException('Procurement order not found.');
    }
    if (order.buyerOrganizationId !== user.organizationId) {
      throw new ForbiddenException(
        'You do not have access to this procurement order.',
      );
    }
    return order;
  }

  async cancelOrderByBuyer(
    user: AuthenticatedOrgUser,
    orderId: string,
    dto: CancelVendorOrderDto,
  ) {
    if (!user?.organizationId) {
      throw new ForbiddenException('Organization context is required.');
    }
    const buyerOrgId = user.organizationId;

    const result = await this.prisma.$transaction(async (tx) => {
      if (typeof (tx as any).$queryRaw === 'function') {
        await tx.$queryRaw`SELECT id FROM "VendorOrder" WHERE id = ${orderId} FOR UPDATE`;
      }
      const order = await tx.vendorOrder.findUnique({
        where: { id: orderId },
        include: {
          vendorAccount: { select: { organizationId: true } },
        },
      });
      if (!order) {
        throw new NotFoundException('Procurement order not found.');
      }
      if (order.buyerOrganizationId !== buyerOrgId) {
        throw new ForbiddenException(
          'You do not have access to cancel this procurement order.',
        );
      }

      const cancellable: VendorOrderStatus[] = [
        VendorOrderStatus.PENDING_VENDOR_ACCEPTANCE,
        VendorOrderStatus.ACCEPTED,
      ];
      if (!cancellable.includes(order.status)) {
        throw new BadRequestException(
          `Order cannot be cancelled by buyer in status ${order.status}.`,
        );
      }

      if (order.status === VendorOrderStatus.ACCEPTED) {
        await this.reservationService.releaseForOrder(tx, order.id);
      }

      const updated = await tx.vendorOrder.update({
        where: { id: order.id },
        data: {
          status: VendorOrderStatus.CANCELLED,
          cancellationReason: dto.reason.trim(),
          cancelledByUserId: user.id,
          cancelledAt: new Date(),
        },
      });

      await tx.vendorOrderStatusHistory.create({
        data: {
          orderId: order.id,
          previousStatus: order.status,
          newStatus: VendorOrderStatus.CANCELLED,
          reason: dto.reason.trim(),
          actorUserId: user.id,
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: user.id,
          actorType: ActorType.USER,
          action: 'vendor.order.cancelled_by_buyer',
          resourceType: 'VendorOrder',
          resourceId: order.id,
          changes: {
            previousStatus: order.status,
            newStatus: VendorOrderStatus.CANCELLED,
            reason: dto.reason.trim(),
          },
        },
      });

      return { updated, vendorOrgId: order.vendorAccount.organizationId };
    });

    await this.vendorNotifications.notifyOrganizationAdmins({
      organizationId: result.vendorOrgId,
      type: 'VENDOR_ORDER_CANCELLED',
      title: `Order ${result.updated.orderNumber} Cancelled`,
      body: `Buyer cancelled procurement order ${result.updated.orderNumber}: ${dto.reason.trim()}`,
      actionUrl: `/vendor/orders/${result.updated.id}`,
      metadata: { orderId: result.updated.id },
      idempotencyPrefix: `vendor-order-cancelled:${result.updated.id}`,
    });

    return result.updated;
  }

  async listVendorOrders(
    user: AuthenticatedOrgUser,
    vendorAccountId: string,
    query: ListVendorOrdersQueryDto,
    accessCtx?: VendorAccessContext,
  ) {
    const { safePage, safeLimit } = this.parsePagination(query.page, query.limit);

    const businessRestricted = isBusinessRestricted(accessCtx);
    const branchRestricted = Boolean(
      accessCtx &&
        !accessCtx.isOwner &&
        accessCtx.branchScope === 'ASSIGNED_BRANCHES',
    );
    if (
      (businessRestricted && accessCtx!.assignedProfileIds.length === 0) ||
      (branchRestricted && accessCtx!.assignedLocationIds.length === 0)
    ) {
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

    let locationFilter: Prisma.VendorOrderWhereInput = {};
    if (query.profileId) {
      const scope = await this.accessService.assertStaffHasProfileAccess(
        query.profileId,
        user,
        { allowLocationScopedRead: true },
      );
      if (!scope.hasGlobalProfileAccess) {
        locationFilter = { locationId: { in: scope.allowedLocationIds } };
      }
    } else if (accessCtx?.employeeId) {
      const andFilters: Prisma.VendorOrderWhereInput[] = [];
      if (businessRestricted) {
        andFilters.push({ profileId: { in: accessCtx.assignedProfileIds } });
      }
      if (branchRestricted) {
        andFilters.push({
          OR: [
            { locationId: null },
            { locationId: { in: accessCtx.assignedLocationIds } },
          ],
        });
      }
      if (andFilters.length > 0) {
        locationFilter = { AND: andFilters };
      }
    } else if (!this.accessService.isOrgAdminOrVendorAdmin(user)) {
      const orgStaff = await this.prisma.orgStaff.findUnique({
        where: {
          userId_organizationId: {
            userId: user.id,
            organizationId: user.organizationId!,
          },
        },
        select: { id: true, deletedAt: true, permissions: true },
      });
      if (!orgStaff || orgStaff.deletedAt) {
        throw new ForbiddenException('Active staff membership required.');
      }
      if (
        !orgStaff.permissions.includes('*') &&
        !orgStaff.permissions.includes('vendor.*') &&
        !orgStaff.permissions.includes('vendor.admin')
      ) {
        const assignments = await this.prisma.vendorProfileStaff.findMany({
          where: {
            orgStaffId: orgStaff.id,
            profile: { vendorAccountId },
          },
        });
        if (assignments.length === 0) {
          throw new ForbiddenException(
            'You do not have access to any vendor profile orders.',
          );
        }
        const globalProfileIds = assignments
          .filter((a) => a.locationId === null)
          .map((a) => a.profileId);
        const scopedPairs = assignments.filter((a) => a.locationId !== null);
        locationFilter = {
          OR: [
            ...(globalProfileIds.length > 0
              ? [{ profileId: { in: globalProfileIds } }]
              : []),
            ...scopedPairs.map((a) => ({
              profileId: a.profileId,
              locationId: a.locationId!,
            })),
          ],
        };
      }
    }

    const where: Prisma.VendorOrderWhereInput = {
      vendorAccountId,
      ...(query.status ? { status: query.status } : {}),
      ...(query.paymentStatus ? { paymentStatus: query.paymentStatus } : {}),
      ...(typeof query.isCreditOrder === 'boolean'
        ? { isCreditOrder: query.isCreditOrder }
        : {}),
      ...(query.profileId ? { profileId: query.profileId } : {}),
      ...locationFilter,
    };

    const [items, total] = await Promise.all([
      this.prisma.vendorOrder.findMany({
        where,
        skip: (safePage - 1) * safeLimit,
        take: safeLimit,
        orderBy: { createdAt: 'desc' },
        include: {
          buyerOrganization: { select: { id: true, name: true, abn: true } },
          profile: { select: { id: true, name: true } },
          location: { select: { id: true, name: true } },
          items: true,
          invoices: {
            where: { status: { not: 'CANCELLED' } },
            select: {
              id: true,
              invoiceNumber: true,
              status: true,
              dueDate: true,
              totalMinor: true,
            },
            orderBy: { invoiceDate: 'desc' },
            take: 1,
          },
          payments: {
            where: { status: 'CONFIRMED' },
            select: { id: true, amountMinor: true },
          },
          paymentAuditHistory: {
            orderBy: { createdAt: 'desc' },
            take: 5,
            include: {
              actorUser: {
                select: { id: true, firstName: true, lastName: true, email: true },
              },
            },
          },
        },
      }),
      this.prisma.vendorOrder.count({ where }),
    ]);

    const enrichedItems = items.map((order: any) => {
      const confirmedPaidMinor = Array.isArray(order.payments)
        ? order.payments.reduce((s: number, p: any) => s + (p.amountMinor || 0), 0)
        : 0;
      const isClosed =
        order.status === VendorOrderStatus.CANCELLED ||
        order.status === VendorOrderStatus.REJECTED;
      const outstandingMinor = isClosed
        ? 0
        : Math.max(0, (order.totalMinor || 0) - confirmedPaidMinor);
      return {
        ...order,
        confirmedPaidMinor,
        outstandingMinor,
      };
    });

    return {
      items: enrichedItems,
      pagination: {
        page: safePage,
        limit: safeLimit,
        total,
        totalPages: Math.ceil(total / safeLimit),
      },
    };
  }

  async getVendorOrder(
    user: AuthenticatedOrgUser,
    vendorAccountId: string,
    orderId: string,
  ) {
    const order = await this.prisma.vendorOrder.findUnique({
      where: { id: orderId },
      include: {
        items: true,
        statusHistory: { orderBy: { createdAt: 'desc' } },
        paymentAuditHistory: {
          orderBy: { createdAt: 'desc' },
          include: {
            actorUser: {
              select: { id: true, firstName: true, lastName: true, email: true },
            },
          },
        },
        reservations: true,
        buyerOrganization: { select: { id: true, name: true, abn: true } },
        profile: { select: { id: true, name: true, slug: true } },
        location: { select: { id: true, name: true } },
        invoices: {
          where: { status: { not: 'CANCELLED' } },
          select: {
            id: true,
            invoiceNumber: true,
            status: true,
            dueDate: true,
            totalMinor: true,
          },
          orderBy: { invoiceDate: 'desc' },
          take: 1,
        },
        payments: {
          where: { status: 'CONFIRMED' },
          select: { id: true, amountMinor: true },
        },
      },
    });
    if (!order) {
      throw new NotFoundException('Procurement order not found.');
    }
    if (order.vendorAccountId !== vendorAccountId) {
      throw new ForbiddenException(
        'You do not have access to this procurement order.',
      );
    }

    await this.accessService.assertStaffHasProfileAccess(order.profileId, user, {
      locationId: order.locationId ?? undefined,
    });

    const confirmedPaidMinor = Array.isArray((order as any).payments)
      ? (order as any).payments.reduce(
          (s: number, p: any) => s + (p.amountMinor || 0),
          0,
        )
      : 0;
    const isClosed =
      order.status === VendorOrderStatus.CANCELLED ||
      order.status === VendorOrderStatus.REJECTED;
    const outstandingMinor = isClosed
      ? 0
      : Math.max(0, (order.totalMinor || 0) - confirmedPaidMinor);

    return {
      ...order,
      confirmedPaidMinor,
      outstandingMinor,
    };
  }

  async acceptOrder(
    user: AuthenticatedOrgUser,
    vendorAccountId: string,
    orderId: string,
    dto: AcceptVendorOrderDto,
  ) {
    const updated = await this.prisma.$transaction(async (tx) => {
      if (typeof (tx as any).$queryRaw === 'function') {
        await tx.$queryRaw`SELECT id FROM "VendorOrder" WHERE id = ${orderId} FOR UPDATE`;
      }
      const order = await tx.vendorOrder.findUnique({
        where: { id: orderId },
        include: {
          vendorAccount: true,
          items: {
            include: {
              offering: { select: { inventoryMode: true } },
            },
          },
        },
      });
      if (!order) {
        throw new NotFoundException('Procurement order not found.');
      }
      if (order.vendorAccountId !== vendorAccountId) {
        throw new ForbiddenException(
          'You do not have access to this procurement order.',
        );
      }
      if (order.vendorAccount.status !== VendorAccountStatus.APPROVED) {
        throw new ForbiddenException(
          'Vendor account must be APPROVED to accept orders.',
        );
      }

      await this.accessService.assertStaffHasProfileAccess(
        order.profileId,
        user,
        { locationId: order.locationId ?? undefined },
      );

      if (order.status !== VendorOrderStatus.PENDING_VENDOR_ACCEPTANCE) {
        throw new ConflictException(
          `Only PENDING_VENDOR_ACCEPTANCE orders can be accepted (current status: ${order.status}).`,
        );
      }

      const eligibility = await this.allowanceService.checkEligibility(tx, {
        buyerOrganizationId: order.buyerOrganizationId,
        vendorAccount: order.vendorAccount,
        profileId: order.profileId,
        locationId: order.locationId,
      });

      if (eligibility.usedFirstOrderAllowance) {
        await this.allowanceService.consumeOnAcceptance(tx, {
          buyerOrganizationId: order.buyerOrganizationId,
          vendorAccountId: order.vendorAccountId,
          orderId: order.id,
        });
      }

      const reservableItems: ReservableOrderItem[] = order.items.map((item) => ({
        id: item.id,
        offeringId: item.offeringId,
        isCustomItem: item.isCustomItem,
        offeringName: item.offeringName,
        offeringType: item.offeringType,
        inventoryMode:
          item.offering?.inventoryMode ??
          VendorInventoryMode.BASIC_AVAILABILITY,
        inventoryId: item.inventoryId,
        quantity: item.quantity,
      }));
      await this.reservationService.reserveForOrderItems(
        tx,
        order.id,
        reservableItems,
      );

      const saved = await tx.vendorOrder.update({
        where: { id: order.id },
        data: {
          status: VendorOrderStatus.ACCEPTED,
          relationshipId: eligibility.relationship?.id ?? order.relationshipId,
          usedFirstOrderAllowance: eligibility.usedFirstOrderAllowance,
          vendorNotes: dto.vendorNotes?.trim() ?? order.vendorNotes,
          acceptedByUserId: user.id,
          acceptedAt: new Date(),
        },
        include: {
          items: true,
          reservations: true,
        },
      });

      await tx.vendorOrderStatusHistory.create({
        data: {
          orderId: order.id,
          previousStatus: order.status,
          newStatus: VendorOrderStatus.ACCEPTED,
          reason: dto.vendorNotes?.trim() ?? 'Vendor accepted procurement order',
          actorUserId: user.id,
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: user.id,
          actorType: ActorType.USER,
          action: 'vendor.order.accepted',
          resourceType: 'VendorOrder',
          resourceId: order.id,
          changes: {
            previousStatus: order.status,
            newStatus: VendorOrderStatus.ACCEPTED,
            usedFirstOrderAllowance: eligibility.usedFirstOrderAllowance,
          },
        },
      });

      return saved;
    });

    await this.vendorNotifications.notifyOrganizationAdmins({
      organizationId: updated.buyerOrganizationId,
      type: 'VENDOR_ORDER_ACCEPTED',
      title: `Order ${updated.orderNumber} Accepted`,
      body: `Vendor accepted your procurement order ${updated.orderNumber}.`,
      actionUrl: `/buyer/orders/${updated.id}`,
      metadata: { orderId: updated.id, orderNumber: updated.orderNumber },
      idempotencyPrefix: `vendor-order-accepted:${updated.id}`,
    });

    return updated;
  }

  async rejectOrder(
    user: AuthenticatedOrgUser,
    vendorAccountId: string,
    orderId: string,
    dto: RejectVendorOrderDto,
  ) {
    const updated = await this.prisma.$transaction(async (tx) => {
      if (typeof (tx as any).$queryRaw === 'function') {
        await tx.$queryRaw`SELECT id FROM "VendorOrder" WHERE id = ${orderId} FOR UPDATE`;
      }
      const order = await tx.vendorOrder.findUnique({ where: { id: orderId } });
      if (!order) {
        throw new NotFoundException('Procurement order not found.');
      }
      if (order.vendorAccountId !== vendorAccountId) {
        throw new ForbiddenException(
          'You do not have access to this procurement order.',
        );
      }

      await this.accessService.assertStaffHasProfileAccess(
        order.profileId,
        user,
        { locationId: order.locationId ?? undefined },
      );

      if (order.status !== VendorOrderStatus.PENDING_VENDOR_ACCEPTANCE) {
        throw new BadRequestException(
          `Only PENDING_VENDOR_ACCEPTANCE orders can be rejected (current status: ${order.status}).`,
        );
      }

      const saved = await tx.vendorOrder.update({
        where: { id: order.id },
        data: {
          status: VendorOrderStatus.REJECTED,
          rejectionReason: dto.reason.trim(),
          rejectedByUserId: user.id,
          rejectedAt: new Date(),
        },
      });

      await tx.vendorOrderStatusHistory.create({
        data: {
          orderId: order.id,
          previousStatus: order.status,
          newStatus: VendorOrderStatus.REJECTED,
          reason: dto.reason.trim(),
          actorUserId: user.id,
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: user.id,
          actorType: ActorType.USER,
          action: 'vendor.order.rejected',
          resourceType: 'VendorOrder',
          resourceId: order.id,
          changes: {
            previousStatus: order.status,
            newStatus: VendorOrderStatus.REJECTED,
            reason: dto.reason.trim(),
          },
        },
      });

      return saved;
    });

    await this.vendorNotifications.notifyOrganizationAdmins({
      organizationId: updated.buyerOrganizationId,
      type: 'VENDOR_ORDER_REJECTED',
      title: `Order ${updated.orderNumber} Rejected`,
      body: `Vendor rejected procurement order ${updated.orderNumber}: ${dto.reason.trim()}`,
      actionUrl: `/buyer/orders/${updated.id}`,
      metadata: { orderId: updated.id },
      idempotencyPrefix: `vendor-order-rejected:${updated.id}`,
    });

    return updated;
  }

  async cancelOrderByVendor(
    user: AuthenticatedOrgUser,
    vendorAccountId: string,
    orderId: string,
    dto: CancelVendorOrderDto,
  ) {
    const updated = await this.prisma.$transaction(async (tx) => {
      if (typeof (tx as any).$queryRaw === 'function') {
        await tx.$queryRaw`SELECT id FROM "VendorOrder" WHERE id = ${orderId} FOR UPDATE`;
      }
      const order = await tx.vendorOrder.findUnique({ where: { id: orderId } });
      if (!order) {
        throw new NotFoundException('Procurement order not found.');
      }
      if (order.vendorAccountId !== vendorAccountId) {
        throw new ForbiddenException(
          'You do not have access to this procurement order.',
        );
      }

      await this.accessService.assertStaffHasProfileAccess(
        order.profileId,
        user,
        { locationId: order.locationId ?? undefined },
      );

      const cancellable: VendorOrderStatus[] = [
        VendorOrderStatus.PENDING_VENDOR_ACCEPTANCE,
        VendorOrderStatus.ACCEPTED,
        VendorOrderStatus.IN_FULFILMENT,
      ];
      if (!cancellable.includes(order.status)) {
        throw new BadRequestException(
          `Order cannot be cancelled in status ${order.status}.`,
        );
      }

      if (
        order.status === VendorOrderStatus.ACCEPTED ||
        order.status === VendorOrderStatus.IN_FULFILMENT
      ) {
        await this.reservationService.releaseForOrder(tx, order.id);
      }

      const saved = await tx.vendorOrder.update({
        where: { id: order.id },
        data: {
          status: VendorOrderStatus.CANCELLED,
          cancellationReason: dto.reason.trim(),
          cancelledByUserId: user.id,
          cancelledAt: new Date(),
        },
      });

      await tx.vendorOrderStatusHistory.create({
        data: {
          orderId: order.id,
          previousStatus: order.status,
          newStatus: VendorOrderStatus.CANCELLED,
          reason: dto.reason.trim(),
          actorUserId: user.id,
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: user.id,
          actorType: ActorType.USER,
          action: 'vendor.order.cancelled_by_vendor',
          resourceType: 'VendorOrder',
          resourceId: order.id,
          changes: {
            previousStatus: order.status,
            newStatus: VendorOrderStatus.CANCELLED,
            reason: dto.reason.trim(),
          },
        },
      });

      return saved;
    });

    await this.vendorNotifications.notifyOrganizationAdmins({
      organizationId: updated.buyerOrganizationId,
      type: 'VENDOR_ORDER_CANCELLED',
      title: `Order ${updated.orderNumber} Cancelled`,
      body: `Vendor cancelled procurement order ${updated.orderNumber}: ${dto.reason.trim()}`,
      actionUrl: `/buyer/orders/${updated.id}`,
      metadata: { orderId: updated.id },
      idempotencyPrefix: `vendor-order-cancelled-v:${updated.id}`,
    });

    return updated;
  }

  async startFulfilment(
    user: AuthenticatedOrgUser,
    vendorAccountId: string,
    orderId: string,
    dto: UpdateOrderFulfilmentDto,
  ) {
    return this.prisma.$transaction(async (tx) => {
      if (typeof (tx as any).$queryRaw === 'function') {
        await tx.$queryRaw`SELECT id FROM "VendorOrder" WHERE id = ${orderId} FOR UPDATE`;
      }
      const order = await tx.vendorOrder.findUnique({ where: { id: orderId } });
      if (!order) {
        throw new NotFoundException('Procurement order not found.');
      }
      if (order.vendorAccountId !== vendorAccountId) {
        throw new ForbiddenException(
          'You do not have access to this procurement order.',
        );
      }

      await this.accessService.assertStaffHasProfileAccess(
        order.profileId,
        user,
        { locationId: order.locationId ?? undefined },
      );

      if (order.status !== VendorOrderStatus.ACCEPTED) {
        throw new BadRequestException(
          `Only ACCEPTED orders can move to IN_FULFILMENT (current status: ${order.status}).`,
        );
      }

      const saved = await tx.vendorOrder.update({
        where: { id: order.id },
        data: {
          status: VendorOrderStatus.IN_FULFILMENT,
          vendorNotes: dto.vendorNotes?.trim() ?? order.vendorNotes,
          inFulfilmentAt: new Date(),
        },
      });

      await tx.vendorOrderStatusHistory.create({
        data: {
          orderId: order.id,
          previousStatus: order.status,
          newStatus: VendorOrderStatus.IN_FULFILMENT,
          reason: dto.vendorNotes?.trim() ?? 'Order moved to fulfilment',
          actorUserId: user.id,
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: user.id,
          actorType: ActorType.USER,
          action: 'vendor.order.in_fulfilment',
          resourceType: 'VendorOrder',
          resourceId: order.id,
          changes: {
            previousStatus: order.status,
            newStatus: VendorOrderStatus.IN_FULFILMENT,
          },
        },
      });

      return saved;
    });
  }

  async completeOrder(
    user: AuthenticatedOrgUser,
    vendorAccountId: string,
    orderId: string,
    dto: CompleteVendorOrderDto,
  ) {
    const updated = await this.prisma.$transaction(async (tx) => {
      if (typeof (tx as any).$queryRaw === 'function') {
        await tx.$queryRaw`SELECT id FROM "VendorOrder" WHERE id = ${orderId} FOR UPDATE`;
      }
      const order = await tx.vendorOrder.findUnique({ where: { id: orderId } });
      if (!order) {
        throw new NotFoundException('Procurement order not found.');
      }
      if (order.vendorAccountId !== vendorAccountId) {
        throw new ForbiddenException(
          'You do not have access to this procurement order.',
        );
      }

      await this.accessService.assertStaffHasProfileAccess(
        order.profileId,
        user,
        { locationId: order.locationId ?? undefined },
      );

      if (
        order.status !== VendorOrderStatus.ACCEPTED &&
        order.status !== VendorOrderStatus.IN_FULFILMENT
      ) {
        throw new BadRequestException(
          `Only ACCEPTED or IN_FULFILMENT orders can be completed (current status: ${order.status}).`,
        );
      }

      await this.reservationService.consumeForOrder(tx, {
        orderId: order.id,
        orderNumber: order.orderNumber,
        actorUserId: user.id,
      });

      const saved = await tx.vendorOrder.update({
        where: { id: order.id },
        data: {
          status: VendorOrderStatus.COMPLETED,
          vendorNotes: dto.vendorNotes?.trim() ?? order.vendorNotes,
          completedByUserId: user.id,
          completedAt: new Date(),
        },
        include: {
          items: true,
          reservations: true,
        },
      });

      await tx.vendorOrderStatusHistory.create({
        data: {
          orderId: order.id,
          previousStatus: order.status,
          newStatus: VendorOrderStatus.COMPLETED,
          reason: dto.vendorNotes?.trim() ?? 'Order completed',
          actorUserId: user.id,
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: user.id,
          actorType: ActorType.USER,
          action: 'vendor.order.completed',
          resourceType: 'VendorOrder',
          resourceId: order.id,
          changes: {
            previousStatus: order.status,
            newStatus: VendorOrderStatus.COMPLETED,
          },
        },
      });

      return saved;
    });

    await this.vendorNotifications.notifyOrganizationAdmins({
      organizationId: updated.buyerOrganizationId,
      type: 'VENDOR_ORDER_COMPLETED',
      title: `Order ${updated.orderNumber} Completed`,
      body: `Procurement order ${updated.orderNumber} has been marked completed.`,
      actionUrl: `/buyer/orders/${updated.id}`,
      metadata: { orderId: updated.id, orderNumber: updated.orderNumber },
      idempotencyPrefix: `vendor-order-completed:${updated.id}`,
    });

    return updated;
  }

  async createOrderFromAcceptedQuotation(
    tx: Prisma.TransactionClient,
    params: {
      quotationId: string;
      buyerOrganizationId: string;
      buyerBranchId: string | null;
      vendorAccountId: string;
      profileId: string;
      locationId: string | null;
      relationshipId: string | null;
      usedFirstOrderAllowance?: boolean;
      currency: string;
      subtotalMinor: number;
      totalMinor: number;
      buyerNotes: string | null;
      vendorNotes: string | null;
      actorUserId: string;
      items: Array<{
        offeringId: string | null;
        isCustomItem: boolean;
        inventoryId: string | null;
        offeringName: string;
        description: string | null;
        offeringType: VendorOfferingType;
        sku: string | null;
        unitOfMeasure: string;
        pricingModel: VendorPricingModel;
        quantity: number;
        unitPriceMinor: number;
        currency: string;
        lineTotalMinor: number;
        notes: string | null;
      }>;
    },
  ) {
    const order = await tx.vendorOrder.create({
      data: {
        orderNumber: this.generateOrderNumber(),
        buyerOrganizationId: params.buyerOrganizationId,
        buyerBranchId: params.buyerBranchId,
        vendorAccountId: params.vendorAccountId,
        profileId: params.profileId,
        locationId: params.locationId,
        relationshipId: params.relationshipId,
        quotationId: params.quotationId,
        usedFirstOrderAllowance: params.usedFirstOrderAllowance ?? false,
        status: VendorOrderStatus.PENDING_VENDOR_ACCEPTANCE,
        currency: params.currency,
        subtotalMinor: params.subtotalMinor,
        totalMinor: params.totalMinor,
        buyerNotes: params.buyerNotes,
        vendorNotes: params.vendorNotes,
        createdByUserId: params.actorUserId,
        items: {
          create: params.items.map((item) => ({
            offeringId: item.offeringId,
            isCustomItem: item.isCustomItem,
            inventoryId: item.inventoryId,
            offeringName: item.offeringName,
            description: item.description,
            offeringType: item.offeringType,
            sku: item.sku,
            unitOfMeasure: item.unitOfMeasure,
            pricingModel: item.pricingModel,
            quantity: item.quantity,
            unitPriceMinor: item.unitPriceMinor,
            currency: item.currency,
            appliedPriceSource: 'QUOTATION',
            negotiatedPriceId: null,
            lineTotalMinor: item.lineTotalMinor,
            notes: item.notes,
          })),
        },
      },
      include: {
        items: true,
      },
    });

    await tx.vendorOrderStatusHistory.create({
      data: {
        orderId: order.id,
        previousStatus: null,
        newStatus: VendorOrderStatus.PENDING_VENDOR_ACCEPTANCE,
        reason: `Created from accepted quotation ${params.quotationId}`,
        actorUserId: params.actorUserId,
      },
    });

    await tx.auditLog.create({
      data: {
        actorId: params.actorUserId,
        actorType: ActorType.USER,
        action: 'vendor.order.created_from_quotation',
        resourceType: 'VendorOrder',
        resourceId: order.id,
        changes: {
          orderNumber: order.orderNumber,
          quotationId: params.quotationId,
          buyerOrganizationId: params.buyerOrganizationId,
          vendorAccountId: params.vendorAccountId,
          totalMinor: order.totalMinor,
        },
      },
    });

    return order;
  }

  async updatePaymentStatus(
    user: AuthenticatedOrgUser,
    vendorAccountId: string,
    orderId: string,
    dto: UpdateVendorOrderPaymentStatusDto,
  ) {
    return this.prisma.$transaction(async (tx) => {
      if (typeof (tx as any).$queryRaw === 'function') {
        await tx.$queryRaw`SELECT id FROM "VendorOrder" WHERE id = ${orderId} FOR UPDATE`;
      }
      const order = await tx.vendorOrder.findUnique({ where: { id: orderId } });
      if (!order) {
        throw new NotFoundException('Procurement order not found.');
      }
      if (order.vendorAccountId !== vendorAccountId) {
        throw new ForbiddenException(
          'You do not have access to this procurement order.',
        );
      }

      await this.accessService.assertStaffHasProfileAccess(
        order.profileId,
        user,
        { locationId: order.locationId ?? undefined },
      );

      if (
        order.status === VendorOrderStatus.REJECTED ||
        order.status === VendorOrderStatus.CANCELLED
      ) {
        throw new BadRequestException(
          `Cannot update payment status for ${order.status} order.`,
        );
      }

      if (order.paymentStatus === dto.paymentStatus) {
        throw new BadRequestException(
          `Order payment status is already ${dto.paymentStatus}.`,
        );
      }

      if (
        order.paymentStatus === VendorProcurementPaymentStatus.PAID &&
        dto.paymentStatus === VendorProcurementPaymentStatus.OVERDUE
      ) {
        throw new BadRequestException(
          'A PAID order cannot transition directly to OVERDUE.',
        );
      }

      const now = new Date();
      const saved = await tx.vendorOrder.update({
        where: { id: order.id },
        data: {
          paymentStatus: dto.paymentStatus,
          paymentUpdatedByUserId: user.id,
          paymentUpdatedAt: now,
        },
      });

      await tx.vendorOrderPaymentAudit.create({
        data: {
          orderId: order.id,
          previousPaymentStatus: order.paymentStatus,
          newPaymentStatus: dto.paymentStatus,
          previousIsCreditOrder: order.isCreditOrder,
          newIsCreditOrder: order.isCreditOrder,
          reason: dto.reason?.trim() || null,
          actorUserId: user.id,
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: user.id,
          actorType: ActorType.USER,
          action: 'vendor.order.payment_status_updated',
          resourceType: 'VendorOrder',
          resourceId: order.id,
          changes: {
            previousPaymentStatus: order.paymentStatus,
            newPaymentStatus: dto.paymentStatus,
            reason: dto.reason?.trim() || null,
          },
        },
      });

      return saved;
    });
  }

  async updateCreditOrder(
    user: AuthenticatedOrgUser,
    vendorAccountId: string,
    orderId: string,
    dto: UpdateVendorOrderCreditDto,
  ) {
    return this.prisma.$transaction(async (tx) => {
      if (typeof (tx as any).$queryRaw === 'function') {
        await tx.$queryRaw`SELECT id FROM "VendorOrder" WHERE id = ${orderId} FOR UPDATE`;
      }
      const order = await tx.vendorOrder.findUnique({ where: { id: orderId } });
      if (!order) {
        throw new NotFoundException('Procurement order not found.');
      }
      if (order.vendorAccountId !== vendorAccountId) {
        throw new ForbiddenException(
          'You do not have access to this procurement order.',
        );
      }

      await this.accessService.assertStaffHasProfileAccess(
        order.profileId,
        user,
        { locationId: order.locationId ?? undefined },
      );

      if (
        order.status === VendorOrderStatus.REJECTED ||
        order.status === VendorOrderStatus.CANCELLED
      ) {
        throw new BadRequestException(
          `Cannot update credit designation for ${order.status} order.`,
        );
      }

      if (order.isCreditOrder === dto.isCreditOrder) {
        throw new BadRequestException(
          `Order credit designation is already ${dto.isCreditOrder ? 'Credit Order' : 'Non-Credit Order'}.`,
        );
      }

      const now = new Date();
      const saved = await tx.vendorOrder.update({
        where: { id: order.id },
        data: {
          isCreditOrder: dto.isCreditOrder,
          paymentUpdatedByUserId: user.id,
          paymentUpdatedAt: now,
        },
      });

      await tx.vendorOrderPaymentAudit.create({
        data: {
          orderId: order.id,
          previousPaymentStatus: order.paymentStatus,
          newPaymentStatus: order.paymentStatus,
          previousIsCreditOrder: order.isCreditOrder,
          newIsCreditOrder: dto.isCreditOrder,
          reason: dto.reason?.trim() || null,
          actorUserId: user.id,
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: user.id,
          actorType: ActorType.USER,
          action: 'vendor.order.credit_designation_updated',
          resourceType: 'VendorOrder',
          resourceId: order.id,
          changes: {
            previousIsCreditOrder: order.isCreditOrder,
            newIsCreditOrder: dto.isCreditOrder,
            reason: dto.reason?.trim() || null,
          },
        },
      });

      return saved;
    });
  }
}
