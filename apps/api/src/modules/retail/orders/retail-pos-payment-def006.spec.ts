import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { OrderStatus, PaymentMethod, RetailPaymentStatus } from '@prisma/client';
import { OrdersService } from './orders.service';

describe('DEF-006: Retail POS Card & Cash Checkout Validation', () => {
  const ORG_ID = 'org-retail-1';
  const OTHER_ORG_ID = 'org-retail-2';
  const BRANCH_ID = 'branch-retail-1';
  const PRODUCT_ID = 'prod-1';
  const TERMINAL_ID = 'term-1';

  function buildService() {
    let inventoryQty = 10;
    const orders: any[] = [];
    const payments: any[] = [];
    const auditLogs: any[] = [];

    const tx: any = {
      retailPayment: {
        findFirst: jest.fn(async ({ where }: any) => {
          const p = payments.find(
            (x) => x.providerRequestId === where.providerRequestId,
          );
          if (!p) return null;
          const o = orders.find((x) => x.id === p.orderId);
          return { ...p, order: { ...o, items: [], payments: [p] } };
        }),
        create: jest.fn(async ({ data }: any) => {
          const p = { id: `pay-${payments.length + 1}`, ...data };
          payments.push(p);
          return p;
        }),
      },
      retailBranch: {
        findUnique: jest.fn(async ({ where }: any) =>
          where.id === BRANCH_ID
            ? { id: BRANCH_ID, organizationId: ORG_ID }
            : null,
        ),
      },
      product: {
        findUnique: jest.fn(async ({ where }: any) =>
          where.id === PRODUCT_ID
            ? {
                id: PRODUCT_ID,
                name: 'Coffee Beans',
                organizationId: ORG_ID,
                isActive: true,
                sellingPrice: 2000,
                taxRate: 0.1,
              }
            : null,
        ),
      },
      inventory: {
        findUnique: jest.fn(async () => ({
          branchId: BRANCH_ID,
          productId: PRODUCT_ID,
          quantity: inventoryQty,
        })),
      },
      salesOrder: {
        create: jest.fn(async ({ data }: any) => {
          const o = { id: `ord-${orders.length + 1}`, ...data };
          orders.push(o);
          return o;
        }),
        findUnique: jest.fn(async ({ where }: any) => {
          const o = orders.find((x) => x.id === where.id);
          if (!o) return null;
          return {
            ...o,
            items: [],
            payments: payments.filter((p) => p.orderId === o.id),
          };
        }),
      },
      posTerminal: {
        findUnique: jest.fn(async ({ where }: any) =>
          where.id === TERMINAL_ID
            ? {
                id: TERMINAL_ID,
                branchId: BRANCH_ID,
                provider: 'STRIPE',
                externalId: 'ext-term-1',
              }
            : null,
        ),
      },
      auditLog: {
        create: jest.fn(async ({ data }: any) => {
          auditLogs.push(data);
          return data;
        }),
      },
    };

    const prisma: any = {
      $transaction: jest.fn(async (cb: (client: any) => Promise<any>) => {
        const snapshotOrders = [...orders];
        const snapshotPayments = [...payments];
        const snapshotQty = inventoryQty;
        try {
          return await cb(tx);
        } catch (err) {
          orders.splice(0, orders.length, ...snapshotOrders);
          payments.splice(0, payments.length, ...snapshotPayments);
          inventoryQty = snapshotQty;
          throw err;
        }
      }),
    };

    const inventoryService: any = {
      deductInventoryForSale: jest.fn(
        async (_tx: any, _b: string, _p: string, qty: number) => {
          inventoryQty -= qty;
        },
      ),
    };

    const notificationsService: any = {
      createNotification: jest.fn(async () => undefined),
    };

    const whatsAppService: any = {};
    const emailService: any = {};

    const service = new OrdersService(
      prisma,
      inventoryService,
      notificationsService,
      whatsAppService,
      emailService,
    );

    return {
      service,
      inventoryService,
      getInventoryQty: () => inventoryQty,
      getOrders: () => orders,
      getPayments: () => payments,
    };
  }

  it('completes valid CREDIT_CARD POS checkout with terminal, persists PENDING order/payment, and deducts inventory once', async () => {
    const { service, inventoryService, getInventoryQty, getOrders, getPayments } =
      buildService();

    const order = await service.createSaleOrder(
      ORG_ID,
      BRANCH_ID,
      TERMINAL_ID,
      [{ productId: PRODUCT_ID, quantity: 2 }],
      PaymentMethod.CREDIT_CARD,
      undefined,
      'idem-card-1',
    );

    expect(order?.status).toBe(OrderStatus.PENDING);
    expect(order?.total).toBe(4400);
    expect(getOrders()).toHaveLength(1);
    expect(getPayments()).toHaveLength(1);
    expect(getPayments()[0].method).toBe(PaymentMethod.CREDIT_CARD);
    expect(getPayments()[0].status).toBe(RetailPaymentStatus.PENDING);
    expect(inventoryService.deductInventoryForSale).toHaveBeenCalledTimes(1);
    expect(getInventoryQty()).toBe(8);
  });

  it('rejects invalid paymentMethod ("CARD") with 400 BadRequestException instead of HTTP 500', async () => {
    const { service, getInventoryQty, getOrders, getPayments } = buildService();

    await expect(
      service.createSaleOrder(
        ORG_ID,
        BRANCH_ID,
        undefined,
        [{ productId: PRODUCT_ID, quantity: 1 }],
        'CARD' as any,
      ),
    ).rejects.toThrow(BadRequestException);

    expect(getOrders()).toHaveLength(0);
    expect(getPayments()).toHaveLength(0);
    expect(getInventoryQty()).toBe(10);
  });

  it('completes CASH POS checkout regression, deducts inventory once, and marks order/payment PAID', async () => {
    const { service, getInventoryQty, getPayments } = buildService();

    const order = await service.createSaleOrder(
      ORG_ID,
      BRANCH_ID,
      undefined,
      [{ productId: PRODUCT_ID, quantity: 1 }],
      PaymentMethod.CASH,
      2500,
      'idem-cash-1',
    );

    expect(order?.status).toBe(OrderStatus.COMPLETED);
    expect(getPayments()[0].status).toBe(RetailPaymentStatus.PAID);
    expect(getInventoryQty()).toBe(9);
  });

  it('handles duplicate checkout request idempotently via providerRequestId without deducting inventory twice', async () => {
    const { service, inventoryService, getInventoryQty, getOrders, getPayments } =
      buildService();

    const first = await service.createSaleOrder(
      ORG_ID,
      BRANCH_ID,
      TERMINAL_ID,
      [{ productId: PRODUCT_ID, quantity: 1 }],
      PaymentMethod.CREDIT_CARD,
      undefined,
      'idem-dup-1',
    );
    const second = await service.createSaleOrder(
      ORG_ID,
      BRANCH_ID,
      TERMINAL_ID,
      [{ productId: PRODUCT_ID, quantity: 1 }],
      PaymentMethod.CREDIT_CARD,
      undefined,
      'idem-dup-1',
    );

    expect(second?.id).toBe(first?.id);
    expect(getOrders()).toHaveLength(1);
    expect(getPayments()).toHaveLength(1);
    expect(inventoryService.deductInventoryForSale).toHaveBeenCalledTimes(1);
    expect(getInventoryQty()).toBe(9);
  });

  it('rolls back order and inventory when terminal is invalid or missing', async () => {
    const { service, getInventoryQty, getOrders, getPayments } = buildService();

    await expect(
      service.createSaleOrder(
        ORG_ID,
        BRANCH_ID,
        'missing-terminal',
        [{ productId: PRODUCT_ID, quantity: 2 }],
        PaymentMethod.CREDIT_CARD,
      ),
    ).rejects.toThrow(NotFoundException);

    expect(getOrders()).toHaveLength(0);
    expect(getPayments()).toHaveLength(0);
    expect(getInventoryQty()).toBe(10);
  });

  it('denies cross-organization branch checkout with ForbiddenException', async () => {
    const { service, getInventoryQty, getOrders } = buildService();

    await expect(
      service.createSaleOrder(
        OTHER_ORG_ID,
        BRANCH_ID,
        undefined,
        [{ productId: PRODUCT_ID, quantity: 1 }],
        PaymentMethod.CREDIT_CARD,
      ),
    ).rejects.toThrow(ForbiddenException);

    expect(getOrders()).toHaveLength(0);
    expect(getInventoryQty()).toBe(10);
  });
});
