import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';
import { PrismaService } from '../../prisma/prisma.service';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import {
  BusinessCapability,
  CategoryCapabilities,
} from '../../auth/business-capabilities';

describe('DEF-002: Customer Food Ordering (POST /food/orders)', () => {
  let app: INestApplication;
  let activeUser: any = null;

  const mockPrisma: any = {
    retailBranch: { findUnique: jest.fn() },
    foodMenuItem: { findMany: jest.fn() },
    foodOrder: { findUnique: jest.fn(), create: jest.fn() },
    $transaction: jest.fn(async (cb: any) => cb(mockPrisma)),
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [OrdersController],
      providers: [
        OrdersService,
        { provide: PrismaService, useValue: mockPrisma },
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
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    activeUser = {
      id: 'student-user-1',
      role: 'STUDENT',
      organizationId: undefined,
    };
  });

  it('allows authenticated STUDENT without organizationId to place a CASH Food order and ignores client userId spoofing', async () => {
    mockPrisma.retailBranch.findUnique.mockResolvedValue({
      id: 'branch-food-1',
      organizationId: 'org-food-1',
      isActive: true,
      organization: {
        id: 'org-food-1',
        businessCategory: 'FOOD',
        deletedAt: null,
      },
    });
    mockPrisma.foodMenuItem.findMany.mockResolvedValue([
      {
        id: 'menu-item-1',
        name: 'Laksa',
        price: 1800,
        isActive: true,
        category: {
          menu: { branchId: 'branch-food-1', organizationId: 'org-food-1' },
        },
      },
    ]);
    mockPrisma.foodOrder.create.mockImplementation(async ({ data }: any) => ({
      id: 'food-order-1',
      ...data,
    }));

    const res = await request(app.getHttpServer())
      .post('/food/orders')
      .send({
        branchId: 'branch-food-1',
        fulfillmentType: 'TAKEAWAY',
        userId: 'spoofed-victim-user',
        items: [{ foodMenuItemId: 'menu-item-1', quantity: 2 }],
      })
      .expect(201);

    expect(res.body.organizationId).toBe('org-food-1');
    expect(res.body.userId).toBe('student-user-1');
    expect(res.body.paymentMethod).toBe('CASH');
    expect(res.body.subtotal).toBe(3600);
    expect(res.body.total).toBe(3600);
  });

  it('denies unauthenticated requests (403 from guard / 401 in live JWT)', async () => {
    activeUser = null;
    await request(app.getHttpServer())
      .post('/food/orders')
      .send({
        branchId: 'branch-food-1',
        items: [{ foodMenuItemId: 'menu-item-1', quantity: 1 }],
      })
      .expect(403);
  });

  it('rejects non-FOOD business branches with 400 BadRequestException', async () => {
    mockPrisma.retailBranch.findUnique.mockResolvedValue({
      id: 'branch-retail-1',
      organizationId: 'org-retail-1',
      isActive: true,
      organization: {
        id: 'org-retail-1',
        businessCategory: 'RETAIL',
        deletedAt: null,
      },
    });

    await request(app.getHttpServer())
      .post('/food/orders')
      .send({
        branchId: 'branch-retail-1',
        items: [{ foodMenuItemId: 'menu-item-1', quantity: 1 }],
      })
      .expect(400);
  });

  it('rejects orders when FOOD ORDERS capability is disabled (403 ForbiddenException)', async () => {
    const originalCaps = [...CategoryCapabilities.FOOD];
    CategoryCapabilities.FOOD = [
      BusinessCapability.MENU,
      BusinessCapability.MENU_ITEMS,
    ];
    try {
      mockPrisma.retailBranch.findUnique.mockResolvedValue({
        id: 'branch-food-1',
        organizationId: 'org-food-1',
        isActive: true,
        organization: {
          id: 'org-food-1',
          businessCategory: 'FOOD',
          deletedAt: null,
        },
      });

      await request(app.getHttpServer())
        .post('/food/orders')
        .send({
          branchId: 'branch-food-1',
          fulfillmentType: 'TAKEAWAY',
          items: [{ foodMenuItemId: 'menu-item-1', quantity: 1 }],
        })
        .expect(403);
    } finally {
      CategoryCapabilities.FOOD = originalCaps;
    }
  });

  it('rejects inactive or unknown branches with 400 BadRequestException', async () => {
    mockPrisma.retailBranch.findUnique.mockResolvedValue({
      id: 'branch-food-inactive',
      organizationId: 'org-food-1',
      isActive: false,
      organization: {
        id: 'org-food-1',
        businessCategory: 'FOOD',
        deletedAt: null,
      },
    });

    await request(app.getHttpServer())
      .post('/food/orders')
      .send({
        branchId: 'branch-food-inactive',
        items: [{ foodMenuItemId: 'menu-item-1', quantity: 1 }],
      })
      .expect(400);
  });
});
