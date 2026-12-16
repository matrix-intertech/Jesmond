import * as fs from 'fs';
import * as path from 'path';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { PrismaClient, UserRole } from '@prisma/client';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';
import { PrismaService } from '../../prisma/prisma.service';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import {
  BusinessCapability,
  CategoryCapabilities,
} from '../../auth/business-capabilities';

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

describe('DEF-002 Live PostgreSQL & HTTP Integration Verification', () => {
  const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;

  let prisma: PrismaClient;
  let app: INestApplication;
  let activeUser: any = null;

  const createdOrderIds: string[] = [];
  const createdMenuItemIds: string[] = [];
  const createdCategoryIds: string[] = [];
  const createdMenuIds: string[] = [];
  const createdBranchIds: string[] = [];
  const createdOrgIds: string[] = [];
  const createdUserIds: string[] = [];

  let foodOrgId: string;
  let retailOrgId: string;
  let activeFoodBranchId: string;
  let inactiveFoodBranchId: string;
  let retailBranchId: string;
  let foodMenuItemId: string;
  let studentUserId: string;
  let victimUserId: string;

  beforeAll(async () => {
    prisma = new PrismaClient();
    await prisma.$connect();

    const dbInfo = await prisma.$queryRaw<
      Array<{ current_database: string }>
    >`SELECT current_database()`;
    expect(dbInfo[0]?.current_database).toBe('jesmond2');

    const moduleRef = await Test.createTestingModule({
      controllers: [OrdersController],
      providers: [
        OrdersService,
        { provide: PrismaService, useValue: prisma },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (ctx: any) => {
          if (!activeUser) return false;
          const req = ctx.switchToHttp().getRequest();
          req.user = activeUser;
          return true;
        },
      })
      .compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();

    const foodOrg = await prisma.organization.create({
      data: {
        name: `DEF002 QA Food Org ${suffix}`,
        type: 'RETAIL',
        businessCategory: 'FOOD',
        status: 'VERIFIED',
      },
    });
    foodOrgId = foodOrg.id;
    createdOrgIds.push(foodOrgId);

    const retailOrg = await prisma.organization.create({
      data: {
        name: `DEF002 QA Retail Org ${suffix}`,
        type: 'RETAIL',
        businessCategory: 'RETAIL',
        status: 'VERIFIED',
      },
    });
    retailOrgId = retailOrg.id;
    createdOrgIds.push(retailOrgId);

    const activeBranch = await prisma.retailBranch.create({
      data: {
        organizationId: foodOrgId,
        name: `Active Food Branch ${suffix}`,
        isActive: true,
      },
    });
    activeFoodBranchId = activeBranch.id;
    createdBranchIds.push(activeFoodBranchId);

    const inactiveBranch = await prisma.retailBranch.create({
      data: {
        organizationId: foodOrgId,
        name: `Inactive Food Branch ${suffix}`,
        isActive: false,
      },
    });
    inactiveFoodBranchId = inactiveBranch.id;
    createdBranchIds.push(inactiveFoodBranchId);

    const retBranch = await prisma.retailBranch.create({
      data: {
        organizationId: retailOrgId,
        name: `Retail Branch ${suffix}`,
        isActive: true,
      },
    });
    retailBranchId = retBranch.id;
    createdBranchIds.push(retailBranchId);

    const menu = await prisma.foodMenu.create({
      data: {
        organizationId: foodOrgId,
        branchId: activeFoodBranchId,
        name: `QA Menu ${suffix}`,
        isActive: true,
      },
    });
    createdMenuIds.push(menu.id);

    const category = await prisma.foodMenuCategory.create({
      data: {
        menuId: menu.id,
        name: `Mains ${suffix}`,
        isActive: true,
      },
    });
    createdCategoryIds.push(category.id);

    const item = await prisma.foodMenuItem.create({
      data: {
        categoryId: category.id,
        name: `Pad Thai ${suffix}`,
        price: 1950,
        isActive: true,
      },
    });
    foodMenuItemId = item.id;
    createdMenuItemIds.push(foodMenuItemId);

    const student = await prisma.user.create({
      data: {
        email: `def002-student-${suffix}@jesmond.local`,
        password: 'qa-hash-not-used',
        role: UserRole.STUDENT,
        firstName: 'QA',
        lastName: 'Student',
        accountStatus: 'ACTIVE',
        emailVerified: true,
      },
    });
    studentUserId = student.id;
    createdUserIds.push(studentUserId);

    const victim = await prisma.user.create({
      data: {
        email: `def002-victim-${suffix}@jesmond.local`,
        password: 'qa-hash-not-used',
        role: UserRole.STUDENT,
        firstName: 'QA',
        lastName: 'Victim',
        accountStatus: 'ACTIVE',
        emailVerified: true,
      },
    });
    victimUserId = victim.id;
    createdUserIds.push(victimUserId);
  });

  afterAll(async () => {
    if (prisma) {
      if (createdOrderIds.length > 0) {
        await prisma.foodOrderStatusHistory.deleteMany({
          where: { foodOrderId: { in: createdOrderIds } },
        });
        await prisma.foodOrderItem.deleteMany({
          where: { foodOrderId: { in: createdOrderIds } },
        });
        await prisma.foodOrder.deleteMany({
          where: { id: { in: createdOrderIds } },
        });
      }
      if (createdMenuItemIds.length > 0) {
        await prisma.foodMenuItem.deleteMany({
          where: { id: { in: createdMenuItemIds } },
        });
      }
      if (createdCategoryIds.length > 0) {
        await prisma.foodMenuCategory.deleteMany({
          where: { id: { in: createdCategoryIds } },
        });
      }
      if (createdMenuIds.length > 0) {
        await prisma.foodMenu.deleteMany({
          where: { id: { in: createdMenuIds } },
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
      if (createdUserIds.length > 0) {
        await prisma.user.deleteMany({
          where: { id: { in: createdUserIds } },
        });
      }
    }
    await app?.close();
    await prisma?.$disconnect();
  });

  beforeEach(() => {
    activeUser = {
      id: studentUserId,
      role: 'STUDENT',
      organizationId: undefined,
    };
  });

  it('persists a real CASH FoodOrder for STUDENT without OrgStaff membership and ignores spoofed userId', async () => {
    const res = await request(app.getHttpServer())
      .post('/food/orders')
      .send({
        branchId: activeFoodBranchId,
        fulfillmentType: 'TAKEAWAY',
        userId: victimUserId,
        items: [{ foodMenuItemId, quantity: 2 }],
      })
      .expect(201);

    createdOrderIds.push(res.body.id);

    const persisted = await prisma.foodOrder.findUnique({
      where: { id: res.body.id },
      include: { items: true, statusHistory: true },
    });
    expect(persisted).not.toBeNull();
    expect(persisted?.organizationId).toBe(foodOrgId);
    expect(persisted?.branchId).toBe(activeFoodBranchId);
    expect(persisted?.userId).toBe(studentUserId);
    expect(persisted?.userId).not.toBe(victimUserId);
    expect(persisted?.paymentMethod).toBe('CASH');
    expect(persisted?.subtotal).toBe(3900);
    expect(persisted?.total).toBe(3900);
    expect(persisted?.items).toHaveLength(1);
    expect(persisted?.statusHistory).toHaveLength(1);
  });

  it('rejects inactive, unknown, and non-Food branches, disabled capability, and unauthenticated requests', async () => {
    await request(app.getHttpServer())
      .post('/food/orders')
      .send({
        branchId: inactiveFoodBranchId,
        fulfillmentType: 'TAKEAWAY',
        items: [{ foodMenuItemId, quantity: 1 }],
      })
      .expect(400);

    await request(app.getHttpServer())
      .post('/food/orders')
      .send({
        branchId: '00000000-0000-4000-8000-000000000999',
        fulfillmentType: 'TAKEAWAY',
        items: [{ foodMenuItemId, quantity: 1 }],
      })
      .expect(400);

    await request(app.getHttpServer())
      .post('/food/orders')
      .send({
        branchId: retailBranchId,
        fulfillmentType: 'TAKEAWAY',
        items: [{ foodMenuItemId, quantity: 1 }],
      })
      .expect(400);

    const origCaps = [...CategoryCapabilities.FOOD];
    CategoryCapabilities.FOOD = [BusinessCapability.MENU];
    try {
      await request(app.getHttpServer())
        .post('/food/orders')
        .send({
          branchId: activeFoodBranchId,
          fulfillmentType: 'TAKEAWAY',
          items: [{ foodMenuItemId, quantity: 1 }],
        })
        .expect(403);
    } finally {
      CategoryCapabilities.FOOD = origCaps;
    }

    activeUser = null;
    await request(app.getHttpServer())
      .post('/food/orders')
      .send({
        branchId: activeFoodBranchId,
        fulfillmentType: 'TAKEAWAY',
        items: [{ foodMenuItemId, quantity: 1 }],
      })
      .expect(403);
  });
});
