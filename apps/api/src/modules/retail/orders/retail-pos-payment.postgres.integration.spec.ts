import * as fs from 'fs';
import * as path from 'path';
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import {
  OrderStatus,
  PaymentMethod,
  PrismaClient,
  RetailPaymentStatus,
} from '@prisma/client';
import { OrdersService } from './orders.service';
import { InventoryService } from '../inventory/inventory.service';

function loadLocalApiEnv() {
  if (process.env.DATABASE_URL) return;
  const envPath = path.resolve(__dirname, '../../../../.env');
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*DATABASE_URL\s*=\s*"?([^"\r\n]+)"?\s*$/);
    if (match) {
      process.env.DATABASE_URL = match[1];
      break;
    }
  }
}

loadLocalApiEnv();

jest.setTimeout(30000);

describe('DEF-006 Live PostgreSQL Retail POS Payment Integration Verification', () => {
  const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;

  let prisma: PrismaClient;
  let ordersService: OrdersService;

  const createdOrderIds: string[] = [];
  const createdTerminalIds: string[] = [];
  const createdProductIds: string[] = [];
  const createdBranchIds: string[] = [];
  const createdOrgIds: string[] = [];

  let orgId: string;
  let otherOrgId: string;
  let branchId: string;
  let productId: string;
  let terminalId: string;

  beforeAll(async () => {
    prisma = new PrismaClient();
    await prisma.$connect();

    const dbInfo = await prisma.$queryRaw<
      Array<{ current_database: string }>
    >`SELECT current_database()`;
    expect(dbInfo[0]?.current_database).toBe('jesmond2');

    const inventoryService = new InventoryService(prisma as any);
    const notificationsService = {
      createNotification: jest.fn(async () => undefined),
    } as any;
    const whatsAppService = {} as any;
    const emailService = {} as any;

    ordersService = new OrdersService(
      prisma as any,
      inventoryService,
      notificationsService,
      whatsAppService,
      emailService,
    );

    const org = await prisma.organization.create({
      data: {
        name: `DEF006 QA Retail Org ${suffix}`,
        type: 'RETAIL',
        businessCategory: 'RETAIL',
        status: 'VERIFIED',
      },
    });
    orgId = org.id;
    createdOrgIds.push(orgId);

    const otherOrg = await prisma.organization.create({
      data: {
        name: `DEF006 QA Other Org ${suffix}`,
        type: 'RETAIL',
        businessCategory: 'RETAIL',
        status: 'VERIFIED',
      },
    });
    otherOrgId = otherOrg.id;
    createdOrgIds.push(otherOrgId);

    const branch = await prisma.retailBranch.create({
      data: { organizationId: orgId, name: `POS Branch ${suffix}` },
    });
    branchId = branch.id;
    createdBranchIds.push(branchId);

    const product = await prisma.product.create({
      data: {
        organizationId: orgId,
        name: `POS Item ${suffix}`,
        sku: `DEF006-SKU-${suffix}`,
        costPrice: 1000,
        sellingPrice: 2500,
        taxRate: 0.1,
        isActive: true,
      },
    });
    productId = product.id;
    createdProductIds.push(productId);

    await prisma.inventory.create({
      data: {
        branchId,
        productId,
        quantity: 20,
      },
    });

    const terminal = await prisma.posTerminal.create({
      data: {
        branchId,
        name: `POS Terminal ${suffix}`,
        provider: 'STRIPE',
        externalId: `ext-term-${suffix}`,
      },
    });
    terminalId = terminal.id;
    createdTerminalIds.push(terminalId);
  });

  afterAll(async () => {
    if (prisma) {
      if (createdOrderIds.length > 0) {
        await prisma.auditLog.deleteMany({
          where: { resourceType: 'SalesOrder', resourceId: { in: createdOrderIds } },
        });
        await prisma.retailPayment.deleteMany({
          where: { orderId: { in: createdOrderIds } },
        });
        await prisma.salesOrderItem.deleteMany({
          where: { orderId: { in: createdOrderIds } },
        });
        await prisma.salesOrder.deleteMany({
          where: { id: { in: createdOrderIds } },
        });
      }
      if (createdProductIds.length > 0) {
        await prisma.inventoryMovement.deleteMany({
          where: { productId: { in: createdProductIds } },
        });
        await prisma.inventory.deleteMany({
          where: { productId: { in: createdProductIds } },
        });
        await prisma.product.deleteMany({
          where: { id: { in: createdProductIds } },
        });
      }
      if (createdTerminalIds.length > 0) {
        await prisma.posTerminal.deleteMany({
          where: { id: { in: createdTerminalIds } },
        });
      }
      if (createdBranchIds.length > 0) {
        await prisma.retailBranch.deleteMany({
          where: { id: { in: createdBranchIds } },
        });
      }
      if (createdOrgIds.length > 0) {
        await prisma.organization.deleteMany({
          where: { id: { in: createdOrgIds } },
        });
      }
    }
    await prisma?.$disconnect();
  });

  it('1. rejects unsupported "CARD" enum with 400 BadRequestException (not 500) and leaves inventory untouched', async () => {
    await expect(
      ordersService.createSaleOrder(
        orgId,
        branchId,
        undefined,
        [{ productId, quantity: 1 }],
        'CARD' as any,
      ),
    ).rejects.toThrow(BadRequestException);

    const inv = await prisma.inventory.findUnique({
      where: { branchId_productId: { branchId, productId } },
    });
    expect(inv?.quantity).toBe(20);
  });

  it('2. completes CREDIT_CARD checkout with terminal, persists SalesOrder + RetailPayment, and deducts inventory once', async () => {
    const order = await ordersService.createSaleOrder(
      orgId,
      branchId,
      terminalId,
      [{ productId, quantity: 2 }],
      PaymentMethod.CREDIT_CARD,
      undefined,
      `def006-card-${suffix}`,
    );
    expect(order).not.toBeNull();
    createdOrderIds.push(order!.id);

    expect(order!.status).toBe(OrderStatus.PENDING);
    expect(order!.total).toBe(5500);
    expect(order!.payments).toHaveLength(1);
    expect(order!.payments[0].method).toBe(PaymentMethod.CREDIT_CARD);
    expect(order!.payments[0].amount).toBe(5500);
    expect(order!.payments[0].status).toBe(RetailPaymentStatus.PENDING);
    expect(order!.payments[0].provider).toBe('STRIPE');

    const inv = await prisma.inventory.findUnique({
      where: { branchId_productId: { branchId, productId } },
    });
    expect(inv?.quantity).toBe(18);
  });

  it('3. completes CASH checkout regression and deducts inventory once', async () => {
    const order = await ordersService.createSaleOrder(
      orgId,
      branchId,
      undefined,
      [{ productId, quantity: 1 }],
      PaymentMethod.CASH,
      3000,
      `def006-cash-${suffix}`,
    );
    expect(order).not.toBeNull();
    createdOrderIds.push(order!.id);

    expect(order!.status).toBe(OrderStatus.COMPLETED);
    expect(order!.payments[0].status).toBe(RetailPaymentStatus.PAID);
    expect(order!.payments[0].amount).toBe(2750);

    const inv = await prisma.inventory.findUnique({
      where: { branchId_productId: { branchId, productId } },
    });
    expect(inv?.quantity).toBe(17);
  });

  it('4. handles duplicate providerRequestId idempotently without deducting inventory twice', async () => {
    const idemKey = `def006-dup-${suffix}`;
    const first = await ordersService.createSaleOrder(
      orgId,
      branchId,
      terminalId,
      [{ productId, quantity: 1 }],
      PaymentMethod.CREDIT_CARD,
      undefined,
      idemKey,
    );
    createdOrderIds.push(first!.id);

    const second = await ordersService.createSaleOrder(
      orgId,
      branchId,
      terminalId,
      [{ productId, quantity: 1 }],
      PaymentMethod.CREDIT_CARD,
      undefined,
      idemKey,
    );

    expect(second?.id).toBe(first?.id);
    const paymentCount = await prisma.retailPayment.count({
      where: { orderId: first!.id },
    });
    expect(paymentCount).toBe(1);

    const inv = await prisma.inventory.findUnique({
      where: { branchId_productId: { branchId, productId } },
    });
    expect(inv?.quantity).toBe(16);
  });

  it('5. rolls back SalesOrder and Inventory when terminal is not found, and denies cross-org checkout', async () => {
    await expect(
      ordersService.createSaleOrder(
        orgId,
        branchId,
        '00000000-0000-4000-8000-000000000999',
        [{ productId, quantity: 2 }],
        PaymentMethod.CREDIT_CARD,
      ),
    ).rejects.toThrow(NotFoundException);

    await expect(
      ordersService.createSaleOrder(
        otherOrgId,
        branchId,
        undefined,
        [{ productId, quantity: 1 }],
        PaymentMethod.CREDIT_CARD,
      ),
    ).rejects.toThrow(ForbiddenException);

    const inv = await prisma.inventory.findUnique({
      where: { branchId_productId: { branchId, productId } },
    });
    expect(inv?.quantity).toBe(16);
  });
});
