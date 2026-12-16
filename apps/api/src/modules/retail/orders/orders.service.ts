import {
  Injectable,
  BadRequestException,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { InventoryService } from '../inventory/inventory.service';
import {
  PaymentMethod,
  OrderStatus,
  RetailPaymentStatus,
} from '@prisma/client';
import { TyroConnector } from '../pos/providers/tyro.connector';
import { SquareConnector } from '../pos/providers/square.connector';
import { StripeConnector } from '../pos/providers/stripe.connector';
import { ZellerConnector } from '../pos/providers/zeller.connector';
import { NotificationsService } from '../../notifications/notifications.service';
import { RetailOrderWhatsAppService } from './retail-order-whatsapp.service';
import { RetailOrderEmailService } from './retail-order-email.service';

@Injectable()
export class OrdersService {
  constructor(
    private prisma: PrismaService,
    private inventoryService: InventoryService,
    private notificationsService: NotificationsService,
    private whatsAppOrderService: RetailOrderWhatsAppService,
    private emailOrderService: RetailOrderEmailService,
  ) {}

  private getConnector(provider: string) {
    switch (provider.toUpperCase()) {
      case 'TYRO':
        return new TyroConnector();
      case 'SQUARE':
        return new SquareConnector();
      case 'STRIPE':
        return new StripeConnector();
      case 'ZELLER':
        return new ZellerConnector();
      default:
        return null;
    }
  }

  /**
   * Phase 9: Transaction safe order creation and inventory deduction
   */
  async createSaleOrder(
    organizationId: string,
    branchId: string,
    terminalId: string | undefined,
    items: { productId: string; quantity: number; unitPrice?: number }[],
    paymentMethod: PaymentMethod = PaymentMethod.CASH,
    amountReceived?: number,
    providerRequestId?: string,
    customerId?: string,
  ) {
    if (!branchId || typeof branchId !== 'string') {
      throw new BadRequestException('branchId is required');
    }

    if (!Array.isArray(items) || items.length === 0) {
      throw new BadRequestException('Order must contain at least one item');
    }

    if (!Object.values(PaymentMethod).includes(paymentMethod)) {
      throw new BadRequestException(
        `Unsupported payment method: ${String(paymentMethod)}. Supported methods: ${Object.values(PaymentMethod).join(', ')}`,
      );
    }

    if (
      paymentMethod === PaymentMethod.CASH &&
      amountReceived !== undefined &&
      (typeof amountReceived !== 'number' ||
        !Number.isFinite(amountReceived) ||
        amountReceived < 0)
    ) {
      throw new BadRequestException('Invalid amountReceived');
    }

    for (const item of items) {
      if (
        !item ||
        typeof item.productId !== 'string' ||
        item.productId.trim().length === 0 ||
        !Number.isInteger(item.quantity) ||
        item.quantity <= 0
      ) {
        throw new BadRequestException(
          'Each order item must specify a valid productId and positive integer quantity',
        );
      }
    }

    return this.prisma.$transaction(async (tx) => {
      // Idempotency check: verify if a payment with providerRequestId already exists
      if (providerRequestId) {
        const existingPayment = await tx.retailPayment.findFirst({
          where: { providerRequestId },
          include: { order: { include: { items: true, payments: true } } },
        });
        if (existingPayment) {
          return existingPayment.order;
        }
      }

      // 1. Validate branch ownership
      const branch = await tx.retailBranch.findUnique({
        where: { id: branchId },
      });
      if (!branch) {
        throw new NotFoundException('Branch not found');
      }
      if (branch.organizationId !== organizationId) {
        throw new ForbiddenException(
          'Branch does not belong to your organization',
        );
      }

      // Customer Validation
      if (customerId) {
        const customer = await tx.retailCustomer.findUnique({
          where: { id: customerId },
        });
        if (!customer || customer.organizationId !== organizationId) {
          throw new BadRequestException(
            'Customer not found or invalid organization context',
          );
        }
      }

      // Terminal Validation (before SalesOrder creation to avoid FK 500)
      let validatedTerminal: any = null;
      if (terminalId && tx.posTerminal) {
        validatedTerminal = await tx.posTerminal.findUnique({
          where: { id: terminalId },
        });
        if (!validatedTerminal) {
          throw new NotFoundException('Terminal not found');
        }
        if (validatedTerminal.branchId !== branchId) {
          throw new BadRequestException(
            'Terminal does not belong to the selected branch',
          );
        }
      }

      // 2. Fetch products and calculate authoritative pricing
      // taxRate is stored as a decimal multiplier: 0.10 = 10% GST
      // All monetary values are in integer cents to preserve precision
      let subtotal = 0; // sum of (qty * unitPrice) for each line, pre-tax
      let totalTax = 0; // sum of per-line tax amounts
      const orderItemsData = [];

      for (const item of items) {
        if (item.quantity <= 0) {
          throw new BadRequestException('Quantity must be greater than zero');
        }

        const product = await tx.product.findUnique({
          where: { id: item.productId },
        });

        if (!product) {
          throw new NotFoundException(`Product ${item.productId} not found`);
        }
        if (!product.isActive) {
          throw new BadRequestException(`Product ${product.name} is inactive`);
        }
        if (product.organizationId !== organizationId) {
          throw new ForbiddenException(
            `Product ${product.name} does not belong to your organization`,
          );
        }

        // Validate stock availability
        const inventory = await tx.inventory.findUnique({
          where: {
            branchId_productId: { branchId, productId: item.productId },
          },
        });

        if (!inventory || inventory.quantity < item.quantity) {
          throw new BadRequestException(
            `Insufficient inventory for product ${product.name}`,
          );
        }

        // Authoritative pricing: all values sourced from DB, never from client payload
        const lineSubtotal = item.quantity * product.sellingPrice; // cents
        // taxRate is a decimal multiplier (e.g. 0.10 = 10% GST). Round to nearest cent.
        const lineTax = Math.round(lineSubtotal * (product.taxRate ?? 0));
        const lineTotal = lineSubtotal + lineTax; // cents

        subtotal += lineSubtotal;
        totalTax += lineTax;

        orderItemsData.push({
          productId: item.productId,
          quantity: item.quantity,
          unitPrice: product.sellingPrice, // authoritative DB price per unit
          tax: lineTax,
          lineTotal,
        });
      }

      const total = subtotal + totalTax; // grand total including tax
      const orderNumber = `ORD-${Date.now()}`;

      // Create Sales Order in PENDING status (or COMPLETED if CASH)
      const order = await tx.salesOrder.create({
        data: {
          organizationId,
          branchId,
          terminalId,
          customerId,
          orderNumber,
          status:
            paymentMethod === PaymentMethod.CASH
              ? OrderStatus.COMPLETED
              : OrderStatus.PENDING,
          subtotal,
          tax: totalTax,
          discount: 0,
          total,
          currency: 'AUD',
          source: 'IN_STORE',
          items: {
            create: orderItemsData,
          },
        },
      });

      // 3. Deduct Inventory for each item
      for (const item of items) {
        await this.inventoryService.deductInventoryForSale(
          tx,
          branchId,
          item.productId,
          item.quantity,
          order.id,
        );
      }

      // 4. Handle Payment
      if (paymentMethod === PaymentMethod.CASH) {
        const cashAmt = amountReceived !== undefined ? amountReceived : total;
        if (cashAmt < total) {
          throw new BadRequestException('Cash received is less than total due');
        }
        const change = cashAmt - total;

        await tx.retailPayment.create({
          data: {
            orderId: order.id,
            method: PaymentMethod.CASH,
            amount: total,
            status: RetailPaymentStatus.PAID,
            reconciliationStatus: 'MATCHED',
            providerRequestId,
            metadata: {
              amountReceived: cashAmt,
              changeDue: change,
            },
          },
        });
      } else {
        // Card reader/terminal integration
        let transactionId: string | undefined = undefined;
        let providerName: string | undefined = undefined;

        if (validatedTerminal) {
          const resolvedProvider: string =
            validatedTerminal.provider || 'STRIPE';
          providerName = resolvedProvider;
          const connector = this.getConnector(resolvedProvider);
          if (connector && connector.initiatePayment) {
            const result = await connector.initiatePayment(organizationId, {
              internalPaymentIntentId: order.id,
              amount: total,
              currency: 'AUD',
              providerTerminalId:
                validatedTerminal.externalId || validatedTerminal.id,
              idempotencyKey: providerRequestId || `idem-${Date.now()}`,
            });
            transactionId = result.providerTransactionId;
          }
        }

        await tx.retailPayment.create({
          data: {
            orderId: order.id,
            method: paymentMethod,
            provider: providerName,
            transactionId,
            providerRequestId,
            amount: total,
            status: RetailPaymentStatus.PENDING,
            reconciliationStatus: 'PENDING',
          },
        });
      }

      await tx.auditLog.create({
        data: {
          actorId: customerId || 'SYSTEM',
          actorType: 'USER',
          action: 'order.create',
          resourceType: 'SalesOrder',
          resourceId: order.id,
          changes: { new: order as any },
        },
      });

      // Reload order with items and payments to return complete object
      const completeOrder = await tx.salesOrder.findUnique({
        where: { id: order.id },
        include: { items: true, payments: true },
      });

      // Async Notification (Non-blocking)
      if (customerId) {
        this.notificationsService
          .createNotification({
            recipientId: customerId,
            type: 'RETAIL_ORDER_CREATED',
            title: 'Order Created',
            body: `Your order ${orderNumber} has been successfully created.`,
            actionUrl: `/my-orders/${order.id}`,
          })
          .catch((err) =>
            console.error('Failed to notify customer of order creation', err),
          );
      }

      return completeOrder;
    });
  }

  async cancelSaleOrder(organizationId: string, orderId: string) {
    const result = await this.prisma.$transaction(async (tx) => {
      const order = await tx.salesOrder.findUnique({
        where: { id: orderId },
        include: { items: true },
      });

      if (!order) {
        throw new NotFoundException('Order not found');
      }
      if (order.organizationId !== organizationId) {
        throw new ForbiddenException(
          'Order does not belong to your organization',
        );
      }
      if (order.status !== OrderStatus.PENDING) {
        throw new BadRequestException('Only PENDING orders can be cancelled');
      }

      // 1. Update order status to CANCELLED
      const updatedOrder = await tx.salesOrder.update({
        where: { id: orderId },
        data: { status: OrderStatus.CANCELLED },
      });

      // 2. Update associated payments to CANCELLED
      await tx.retailPayment.updateMany({
        where: { orderId },
        data: { status: RetailPaymentStatus.CANCELLED },
      });

      // 3. Roll back (increment) inventory for each item
      for (const item of order.items) {
        await tx.inventory.update({
          where: {
            branchId_productId: {
              branchId: order.branchId,
              productId: item.productId,
            },
          },
          data: {
            quantity: { increment: item.quantity },
          },
        });

        // Log movement
        await tx.inventoryMovement.create({
          data: {
            branchId: order.branchId,
            productId: item.productId,
            type: 'IN',
            quantity: item.quantity,
            referenceType: 'SALE',
            referenceId: orderId,
            reason: 'Order Cancelled',
            createdBy: 'SYSTEM',
          },
        });
      }

      await tx.auditLog.create({
        data: {
          actorId: 'SYSTEM',
          actorType: 'SYSTEM',
          action: 'order.cancel',
          resourceType: 'SalesOrder',
          resourceId: orderId,
          changes: { old: order as any, new: updatedOrder as any },
        },
      });

      return tx.salesOrder.findUnique({
        where: { id: orderId },
        include: { items: true, payments: true },
      });
    });

    if (result && result.customerId) {
      this.notificationsService
        .createNotification({
          recipientId: result.customerId,
          type: 'RETAIL_ORDER_STATUS_CHANGED',
          title: 'Order Cancelled',
          body: `Your order ${result.orderNumber} has been cancelled.`,
          actionUrl: `/my-orders/${result.id}`,
        })
        .catch((err) =>
          console.error('Failed to notify customer of order cancellation', err),
        );
    }

    return result;
  }

  async getOrder(organizationId: string, orderId: string, branchId?: string) {
    const where: any = { id: orderId, organizationId };
    if (branchId) {
      where.branchId = branchId;
    }
    const order = await this.prisma.salesOrder.findFirst({
      where,
      include: {
        items: { include: { product: true } },
        payments: true,
        customer: true,
        branch: true,
      },
    });
    if (!order) {
      throw new NotFoundException('Order not found');
    }
    return order;
  }

  async listOrders(
    organizationId: string,
    branchId?: string,
    page?: number,
    limit?: number,
    status?: string,
    fulfillmentType?: string,
  ) {
    const where: any = { organizationId };
    if (branchId) {
      where.branchId = branchId;
    }
    if (status && status !== 'ALL') {
      if (status === 'ALL_ACTIVE') {
        where.status = {
          in: [OrderStatus.PENDING, OrderStatus.ACCEPTED, OrderStatus.PACKED],
        };
      } else {
        where.status = status as OrderStatus;
      }
    }
    if (fulfillmentType && fulfillmentType !== 'ALL') {
      where.fulfillmentType = fulfillmentType;
    }

    const isPaginated = page !== undefined || limit !== undefined;
    const boundedPage = Math.max(1, page || 1);
    const boundedLimit = Math.max(1, Math.min(100, limit || 20));
    const skip = (boundedPage - 1) * boundedLimit;

    if (isPaginated) {
      const [orders, total] = await Promise.all([
        this.prisma.salesOrder.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          skip,
          take: boundedLimit,
          include: {
            items: { include: { product: true } },
            payments: true,
            customer: true,
            branch: true,
          },
        }),
        this.prisma.salesOrder.count({ where }),
      ]);

      return {
        data: orders,
        meta: {
          page: boundedPage,
          limit: boundedLimit,
          total,
          totalPages: Math.ceil(total / boundedLimit),
        },
      };
    }

    return this.prisma.salesOrder.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      include: {
        items: { include: { product: true } },
        payments: true,
        customer: true,
        branch: true,
      },
    });
  }

  async getOrderStats(organizationId: string, branchId?: string) {
    const where: any = { organizationId };
    if (branchId) {
      where.branchId = branchId;
    }

    // Limitation: RetailBranch currently lacks a `timezone` field in the Prisma schema.
    // As a safe deterministic fallback, we calculate the start of the day in UTC
    // rather than relying on the Node server's local execution timezone.
    const startOfToday = new Date();
    startOfToday.setUTCHours(0, 0, 0, 0);

    const [groupedCounts, total, todayRevenueAgg] = await Promise.all([
      this.prisma.salesOrder.groupBy({
        by: ['status'],
        where,
        _count: { _all: true },
      }),
      this.prisma.salesOrder.count({ where }),
      this.prisma.salesOrder.aggregate({
        _sum: { total: true },
        where: {
          ...where,
          status: {
            in: [
              OrderStatus.COMPLETED,
              OrderStatus.DELIVERED,
              OrderStatus.TAKEN,
              OrderStatus.PAID,
            ],
          },
          createdAt: { gte: startOfToday },
        },
      }),
    ]);

    const statusMap: Record<string, number> = {};
    for (const group of groupedCounts) {
      statusMap[group.status] = group._count._all;
    }

    return {
      totalOrders: total,
      todayRevenue: todayRevenueAgg._sum.total || 0,
      statusCounts: {
        pending: statusMap[OrderStatus.PENDING] || 0,
        accepted: statusMap[OrderStatus.ACCEPTED] || 0,
        packed: statusMap[OrderStatus.PACKED] || 0,
        delivered: statusMap[OrderStatus.DELIVERED] || 0,
        taken: statusMap[OrderStatus.TAKEN] || 0,
        cancelled: statusMap[OrderStatus.CANCELLED] || 0,
        completed: statusMap[OrderStatus.COMPLETED] || 0,
      },
    };
  }

  async getCustomerOrders(email: string) {
    return this.prisma.salesOrder.findMany({
      where: {
        customer: { email },
      },
      orderBy: { createdAt: 'desc' },
      include: { items: { include: { product: true } }, branch: true },
    });
  }

  async getCustomerOrder(email: string, orderId: string) {
    const order = await this.prisma.salesOrder.findFirst({
      where: {
        id: orderId,
        customer: { email },
      },
      include: { items: { include: { product: true } }, branch: true },
    });
    if (!order) {
      throw new NotFoundException(
        'Order not found or you do not have permission to view it',
      );
    }
    return order;
  }

  async updateOrderStatus(
    organizationId: string,
    orderId: string,
    newStatus: OrderStatus,
  ) {
    const result = await this.prisma.$transaction(async (tx) => {
      const order = await tx.salesOrder.findUnique({
        where: { id: orderId },
      });

      if (!order) {
        throw new NotFoundException('Order not found');
      }
      if (order.organizationId !== organizationId) {
        throw new ForbiddenException(
          'Order does not belong to your organization',
        );
      }

      // Validate transitions
      if (
        order.status === OrderStatus.CANCELLED ||
        order.status === OrderStatus.REFUNDED
      ) {
        throw new BadRequestException(
          'Cannot update a cancelled or refunded order',
        );
      }

      if (newStatus === OrderStatus.ACCEPTED) {
        if (order.status !== OrderStatus.PENDING)
          throw new BadRequestException('Order must be PENDING to accept');
      } else if (newStatus === OrderStatus.PACKED) {
        if (order.status !== OrderStatus.ACCEPTED)
          throw new BadRequestException('Order must be ACCEPTED to pack');
      } else if (newStatus === OrderStatus.DELIVERED) {
        if (order.status !== OrderStatus.PACKED)
          throw new BadRequestException('Order must be PACKED to deliver');
        if (order.fulfillmentType !== 'DELIVERY')
          throw new BadRequestException(
            'Only DELIVERY orders can be DELIVERED',
          );
      } else if (newStatus === OrderStatus.TAKEN) {
        if (order.status !== OrderStatus.PACKED)
          throw new BadRequestException(
            'Order must be PACKED to be marked as taken',
          );
        if (order.fulfillmentType !== 'TAKEAWAY')
          throw new BadRequestException('Only TAKEAWAY orders can be TAKEN');
      } else {
        // Other transitions not currently part of the operational workflow
        throw new BadRequestException(
          `Cannot manually transition to ${newStatus}`,
        );
      }

      const updatedOrder = await tx.salesOrder.update({
        where: { id: orderId },
        data: { status: newStatus },
        include: {
          items: { include: { product: true } },
          branch: true,
          customer: true,
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: 'SYSTEM',
          actorType: 'USER',
          action: 'order.update_status',
          resourceType: 'SalesOrder',
          resourceId: orderId,
          changes: { oldStatus: order.status, newStatus } as any,
        },
      });

      return updatedOrder;
    });

    if (result.customerId) {
      this.notificationsService
        .createNotification({
          recipientId: result.customerId,
          type: 'RETAIL_ORDER_STATUS_CHANGED',
          title: 'Order Status Updated',
          body: `Your order ${result.orderNumber} is now ${newStatus}.`,
          actionUrl: `/my-orders/${result.id}`,
        })
        .catch((err) =>
          console.error('Failed to notify customer of order cancellation', err),
        );
    }

    // Async WhatsApp and Email Notifications based on new order status (Non-blocking & isolated)
    const customer = (result as any).customer;
    const customerPhone = customer?.phone || null;
    const customerEmail = customer?.email || null;
    const customerName = customer ? `${customer.firstName || ''} ${customer.lastName || ''}`.trim() : null;
    const waPayload = {
      orderId: result.id,
      orderNumber: result.orderNumber,
      organizationId: result.organizationId,
      customerId: result.customerId,
      customerName,
      customerPhone,
      branchName: (result as any).branch?.name,
    };
    const emailPayload = {
      orderId: result.id,
      orderNumber: result.orderNumber,
      organizationId: result.organizationId,
      customerId: result.customerId,
      customerName,
      customerEmail,
      branchName: (result as any).branch?.name,
    };

    if (newStatus === OrderStatus.ACCEPTED) {
      this.whatsAppOrderService.notifyOrderConfirmed(waPayload).catch((err) =>
        console.error('Failed to dispatch ORDER_CONFIRMED WhatsApp notification', err),
      );
      this.emailOrderService.notifyOrderConfirmed(emailPayload).catch((err) =>
        console.error('Failed to dispatch ORDER_CONFIRMED Email notification', err),
      );
    } else if (newStatus === OrderStatus.PACKED) {
      this.whatsAppOrderService.notifyOrderPacked(waPayload).catch((err) =>
        console.error('Failed to dispatch ORDER_PACKED WhatsApp notification', err),
      );
      this.emailOrderService.notifyOrderPacked(emailPayload).catch((err) =>
        console.error('Failed to dispatch ORDER_PACKED Email notification', err),
      );
    } else if (newStatus === OrderStatus.DELIVERED) {
      this.whatsAppOrderService.notifyOrderDelivered(waPayload).catch((err) =>
        console.error('Failed to dispatch ORDER_DELIVERED WhatsApp notification', err),
      );
      this.emailOrderService.notifyOrderDelivered(emailPayload).catch((err) =>
        console.error('Failed to dispatch ORDER_DELIVERED Email notification', err),
      );
    } else if (newStatus === OrderStatus.TAKEN) {
      this.whatsAppOrderService.notifyOrderTakenAway(waPayload).catch((err) =>
        console.error('Failed to dispatch ORDER_TAKEN_AWAY WhatsApp notification', err),
      );
      this.emailOrderService.notifyOrderTakenAway(emailPayload).catch((err) =>
        console.error('Failed to dispatch ORDER_TAKEN_AWAY Email notification', err),
      );
    }
    return result;
  }
}
