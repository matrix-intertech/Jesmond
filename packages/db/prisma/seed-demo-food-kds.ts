import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import {
  AbnExemptionStatus,
  AccountStatus,
  BusinessCategory,
  BusinessVerificationStatus,
  FoodOrderFulfillmentType,
  FoodOrderStatus,
  OrgStatus,
  OrgType,
  PrismaClient,
  SubscriptionProfileType,
  SubscriptionSource,
  SubscriptionStatus,
  UserRole,
} from '@prisma/client';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const bcrypt = require('bcrypt');

function loadLocalDbEnvIfUnset() {
  if (process.env.DATABASE_URL) return;
  const candidates = [
    path.resolve(__dirname, '../../../apps/api/.env'),
    path.resolve(__dirname, '../.env'),
  ];
  for (const envPath of candidates) {
    if (!fs.existsSync(envPath)) continue;
    for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*DATABASE_URL\s*=\s*"?([^"\r\n]+)"?\s*$/);
      if (m) {
        process.env.DATABASE_URL = m[1];
        return;
      }
    }
  }
}

loadLocalDbEnvIfUnset();

export const DEMO_IDS = {
  ORG: 'd3000000-0000-4000-8000-000000000001',
  BRANCH: 'd3000000-0000-4000-8000-000000000002',
  ADMIN_USER: 'd3000000-0000-4000-8000-000000000003',
  KITCHEN_USER: 'd3000000-0000-4000-8000-000000000004',
  CUSTOMER_USER: 'd3000000-0000-4000-8000-000000000005',
  MENU: 'd3000000-0000-4000-8000-000000000006',
  CATEGORY: 'd3000000-0000-4000-8000-000000000007',
  ITEM_BURGER: 'd3000000-0000-4000-8000-000000000008',
  ITEM_BOWL: 'd3000000-0000-4000-8000-000000000009',
  ITEM_FRIES: 'd3000000-0000-4000-8000-000000000010',
  ORDER_NEW: 'd3000000-0000-4000-8000-000000000011',
  ORDER_ACCEPTED: 'd3000000-0000-4000-8000-000000000012',
  ORDER_PREPARING: 'd3000000-0000-4000-8000-000000000013',
  ORDER_ITEM_1: 'd3000000-0000-4000-8000-000000000014',
  ORDER_ITEM_2: 'd3000000-0000-4000-8000-000000000015',
  ORDER_ITEM_3: 'd3000000-0000-4000-8000-000000000016',
};

export const DEMO_EMAILS = {
  ADMIN: 'demo-food-admin@jesmond.local',
  KITCHEN: 'demo-food-kitchen@jesmond.local',
  CUSTOMER: 'demo-food-customer@jesmond.local',
};

export const EXPECTED_DEMO_ORDERS = [
  { id: DEMO_IDS.ORDER_NEW, orderNumber: 'DEMO-KDS-101' },
  { id: DEMO_IDS.ORDER_ACCEPTED, orderNumber: 'DEMO-KDS-102' },
  { id: DEMO_IDS.ORDER_PREPARING, orderNumber: 'DEMO-KDS-103' },
] as const;

export const REQUIRED_CONFIRMATION = 'CREATE_DEMO_FOOD_BUSINESS';

function getArgValue(prefix: string): string | undefined {
  const match = process.argv.find((arg) => arg.startsWith(prefix));
  return match ? match.slice(prefix.length) : undefined;
}

export function generateSecurePassword(): string {
  return `Jm!${crypto.randomBytes(15).toString('base64url')}9`;
}

export function validateOrderCollisions(
  foundOrders: Array<{
    id: string;
    orderNumber: string;
    organizationId: string;
  }>,
): { existingOrderIds: Set<string>; collisions: string[] } {
  const existingOrderIds = new Set<string>();
  const collisions: string[] = [];

  for (const expected of EXPECTED_DEMO_ORDERS) {
    const matches = foundOrders.filter(
      (o) => o.id === expected.id || o.orderNumber === expected.orderNumber,
    );
    for (const match of matches) {
      const isExactDemoMatch =
        match.id === expected.id &&
        match.orderNumber === expected.orderNumber &&
        match.organizationId === DEMO_IDS.ORG;
      if (!isExactDemoMatch) {
        collisions.push(
          `Collision for (${expected.id}, ${expected.orderNumber}): found existing FoodOrder id=${match.id}, orderNumber=${match.orderNumber}, organizationId=${match.organizationId}`,
        );
      } else {
        existingOrderIds.add(match.id);
      }
    }
  }

  return { existingOrderIds, collisions };
}

export function buildExportedCredentialsPayload(created: {
  adminEmail?: string;
  adminPassword?: string;
  kitchenEmail?: string;
  kitchenPassword?: string;
}) {
  const payload: Record<string, string> = {
    organizationName: 'Jesmond Kitchen Demo Bistro',
    organizationId: DEMO_IDS.ORG,
    branchName: 'Jesmond Kitchen - Main',
    branchId: DEMO_IDS.BRANCH,
  };
  if (created.adminEmail && created.adminPassword) {
    payload.adminEmail = created.adminEmail;
    payload.adminPassword = created.adminPassword;
  }
  if (created.kitchenEmail && created.kitchenPassword) {
    payload.kitchenEmail = created.kitchenEmail;
    payload.kitchenPassword = created.kitchenPassword;
  }
  return payload;
}

export async function inspectExistingState(client: PrismaClient) {
  const dbRows = await client.$queryRaw<
    Array<{ current_database: string; current_user: string }>
  >`SELECT current_database(), current_user`;

  const [
    org,
    profile,
    branch,
    foodPlan,
    existingSub,
    adminUser,
    kitchenUser,
    customerUser,
    menu,
    category,
    items,
    orders,
  ] = await Promise.all([
    client.organization.findUnique({
      where: { id: DEMO_IDS.ORG },
      select: {
        id: true,
        name: true,
        businessCategory: true,
        status: true,
        isPubliclyVisible: true,
      },
    }),
    client.businessProfileCompletion.findUnique({
      where: { organizationId: DEMO_IDS.ORG },
      select: {
        id: true,
        overallStatus: true,
        isCompleted: true,
        abnExempt: true,
        abnExemptionStatus: true,
      },
    }),
    client.retailBranch.findUnique({
      where: { id: DEMO_IDS.BRANCH },
      select: { id: true, name: true, organizationId: true },
    }),
    client.subscriptionPlan.findFirst({
      where: { code: 'FOOD_FREE', isActive: true },
      select: { id: true, code: true },
    }),
    client.organizationSubscription.findFirst({
      where: {
        organizationId: DEMO_IDS.ORG,
        profileType: SubscriptionProfileType.FOOD,
      },
      select: { id: true, status: true },
    }),
    client.user.findFirst({
      where: { OR: [{ id: DEMO_IDS.ADMIN_USER }, { email: DEMO_EMAILS.ADMIN }] },
      select: { id: true, email: true },
    }),
    client.user.findFirst({
      where: {
        OR: [{ id: DEMO_IDS.KITCHEN_USER }, { email: DEMO_EMAILS.KITCHEN }],
      },
      select: { id: true, email: true },
    }),
    client.user.findFirst({
      where: {
        OR: [{ id: DEMO_IDS.CUSTOMER_USER }, { email: DEMO_EMAILS.CUSTOMER }],
      },
      select: { id: true, email: true, accountStatus: true },
    }),
    client.foodMenu.findUnique({
      where: { id: DEMO_IDS.MENU },
      select: { id: true, name: true },
    }),
    client.foodMenuCategory.findUnique({
      where: { id: DEMO_IDS.CATEGORY },
      select: { id: true, name: true },
    }),
    client.foodMenuItem.findMany({
      where: {
        id: {
          in: [DEMO_IDS.ITEM_BURGER, DEMO_IDS.ITEM_BOWL, DEMO_IDS.ITEM_FRIES],
        },
      },
      select: { id: true, name: true },
    }),
    client.foodOrder.findMany({
      where: {
        OR: [
          {
            id: {
              in: EXPECTED_DEMO_ORDERS.map((o) => o.id),
            },
          },
          {
            orderNumber: {
              in: EXPECTED_DEMO_ORDERS.map((o) => o.orderNumber),
            },
          },
        ],
      },
      select: { id: true, orderNumber: true, organizationId: true, status: true },
    }),
  ]);

  const { existingOrderIds, collisions: orderCollisions } =
    validateOrderCollisions(orders);

  const userCollisions: string[] = [];
  if (
    adminUser &&
    (adminUser.id !== DEMO_IDS.ADMIN_USER || adminUser.email !== DEMO_EMAILS.ADMIN)
  ) {
    userCollisions.push(
      `Admin user collision: id=${adminUser.id}, email=${adminUser.email}`,
    );
  }
  if (
    kitchenUser &&
    (kitchenUser.id !== DEMO_IDS.KITCHEN_USER ||
      kitchenUser.email !== DEMO_EMAILS.KITCHEN)
  ) {
    userCollisions.push(
      `Kitchen user collision: id=${kitchenUser.id}, email=${kitchenUser.email}`,
    );
  }
  if (
    customerUser &&
    (customerUser.id !== DEMO_IDS.CUSTOMER_USER ||
      customerUser.email !== DEMO_EMAILS.CUSTOMER)
  ) {
    userCollisions.push(
      `Customer user collision: id=${customerUser.id}, email=${customerUser.email}`,
    );
  }

  return {
    targetDatabase: dbRows[0] ?? null,
    org,
    profile,
    branch,
    foodPlan,
    existingSub,
    adminUser,
    kitchenUser,
    customerUser,
    menu,
    category,
    existingItemIds: new Set(items.map((i) => i.id)),
    existingOrderIds,
    collisions: [...orderCollisions, ...userCollisions],
  };
}

async function main() {
  const prisma = new PrismaClient();
  try {
    const isExecute = process.argv.includes('--execute');
    const confirmValue =
      getArgValue('--confirm=') || process.env.CONFIRM_DEMO_FOOD_SEED;
    const credentialsOut =
      getArgValue('--credentials-out=') || process.env.DEMO_FOOD_CREDENTIALS_OUT;

    const state = await inspectExistingState(prisma);

    if (state.collisions.length > 0) {
      throw new Error(
        `Collision detected! Refusing to proceed:\n${state.collisions.join('\n')}`,
      );
    }

    const summary = {
      mode: isExecute ? 'EXECUTE' : 'DRY_RUN',
      targetDatabase: state.targetDatabase,
      plannedActions: {
        organization: state.org
          ? `PRESERVE_EXISTING (${state.org.id}, status=${state.org.status}, public=${state.org.isPubliclyVisible})`
          : `CREATE (${DEMO_IDS.ORG}: Jesmond Kitchen Demo Bistro, FOOD, OrgStatus.PENDING, isPubliclyVisible=false)`,
        businessProfileCompletion: state.profile
          ? `PRESERVE_EXISTING (${state.profile.id}, overallStatus=${state.profile.overallStatus}, abnExemption=${state.profile.abnExemptionStatus})`
          : `CREATE (overallStatus=NOT_SUBMITTED, isCompleted=false, abnExempt=true, abnExemptionStatus=PENDING_REVIEW)`,
        subscription: state.existingSub
          ? `PRESERVE_EXISTING (${state.existingSub.id})`
          : state.foodPlan
            ? `CREATE (FOOD_FREE plan ${state.foodPlan.id}, ACTIVE)`
            : 'SKIP (FOOD_FREE plan not found)',
        branch: state.branch
          ? `PRESERVE_EXISTING (${state.branch.id})`
          : `CREATE (${DEMO_IDS.BRANCH}: Jesmond Kitchen - Main)`,
        adminUser: state.adminUser
          ? `PRESERVE_EXISTING (${state.adminUser.email})`
          : `CREATE (${DEMO_EMAILS.ADMIN}, ACTIVE, OrgStaff ADMIN, fresh random password)`,
        kitchenUser: state.kitchenUser
          ? `PRESERVE_EXISTING (${state.kitchenUser.email})`
          : `CREATE (${DEMO_EMAILS.KITCHEN}, ACTIVE, OrgStaff ORG_STAFF assigned only to ${DEMO_IDS.BRANCH}, fresh random password)`,
        customerUser: state.customerUser
          ? `PRESERVE_EXISTING (${state.customerUser.email}, accountStatus=${state.customerUser.accountStatus})`
          : `CREATE (${DEMO_EMAILS.CUSTOMER}, DEACTIVATED, unexported random password hash)`,
        menu: state.menu
          ? `PRESERVE_EXISTING (${state.menu.id})`
          : `CREATE (${DEMO_IDS.MENU}: All Day Kitchen Menu)`,
        category: state.category
          ? `PRESERVE_EXISTING (${DEMO_IDS.CATEGORY})`
          : `CREATE (${DEMO_IDS.CATEGORY}: Burgers & Bowls)`,
        menuItemsToCreate: [
          DEMO_IDS.ITEM_BURGER,
          DEMO_IDS.ITEM_BOWL,
          DEMO_IDS.ITEM_FRIES,
        ].filter((id) => !state.existingItemIds.has(id)).length,
        sampleOrdersToCreate: EXPECTED_DEMO_ORDERS.filter(
          (o) => !state.existingOrderIds.has(o.id),
        ).length,
      },
    };

    if (!isExecute) {
      console.log(JSON.stringify(summary, null, 2));
      return;
    }

    if (confirmValue !== REQUIRED_CONFIRMATION) {
      throw new Error(
        `Refusing to execute without confirmation. Pass --confirm=${REQUIRED_CONFIRMATION} or set CONFIRM_DEMO_FOOD_SEED=${REQUIRED_CONFIRMATION}.`,
      );
    }

    if (!credentialsOut) {
      throw new Error(
        'Refusing to execute without --credentials-out=<path> or DEMO_FOOD_CREDENTIALS_OUT=<path> for one-time credential delivery (passwords are never printed to stdout).',
      );
    }

    const createdCredentials: {
      adminEmail?: string;
      adminPassword?: string;
      kitchenEmail?: string;
      kitchenPassword?: string;
    } = {};

    await prisma.$transaction(async (tx) => {
      if (!state.org) {
        await tx.organization.create({
          data: {
            id: DEMO_IDS.ORG,
            name: 'Jesmond Kitchen Demo Bistro',
            type: OrgType.RETAIL,
            businessCategory: BusinessCategory.FOOD,
            status: OrgStatus.PENDING,
            isPubliclyVisible: false,
          },
        });
      }

      if (!state.profile) {
        await tx.businessProfileCompletion.create({
          data: {
            organizationId: DEMO_IDS.ORG,
            overallStatus: BusinessVerificationStatus.NOT_SUBMITTED,
            isCompleted: false,
            abnExempt: true,
            abnExemptionStatus: AbnExemptionStatus.PENDING_REVIEW,
          },
        });
      }

      if (!state.existingSub && state.foodPlan) {
        await tx.organizationSubscription.create({
          data: {
            organizationId: DEMO_IDS.ORG,
            planId: state.foodPlan.id,
            profileType: SubscriptionProfileType.FOOD,
            status: SubscriptionStatus.ACTIVE,
            source: SubscriptionSource.FREE_AUTO,
          },
        });
      }

      if (!state.branch) {
        await tx.retailBranch.create({
          data: {
            id: DEMO_IDS.BRANCH,
            organizationId: DEMO_IDS.ORG,
            name: 'Jesmond Kitchen - Main',
            address: '88 University Dr, Jesmond NSW 2299',
            phone: '0249001122',
            isActive: true,
            takeawayEnabled: true,
            deliveryEnabled: true,
          },
        });
      }

      const adminUserId = state.adminUser?.id ?? DEMO_IDS.ADMIN_USER;
      if (!state.adminUser) {
        const adminPassword = generateSecurePassword();
        const adminHash = await bcrypt.hash(adminPassword, 10);
        await tx.user.create({
          data: {
            id: DEMO_IDS.ADMIN_USER,
            email: DEMO_EMAILS.ADMIN,
            password: adminHash,
            firstName: 'Demo',
            lastName: 'FoodAdmin',
            role: UserRole.ORG_STAFF,
            accountStatus: AccountStatus.ACTIVE,
            emailVerified: true,
          },
        });
        createdCredentials.adminEmail = DEMO_EMAILS.ADMIN;
        createdCredentials.adminPassword = adminPassword;
      }

      const kitchenUserId = state.kitchenUser?.id ?? DEMO_IDS.KITCHEN_USER;
      if (!state.kitchenUser) {
        const kitchenPassword = generateSecurePassword();
        const kitchenHash = await bcrypt.hash(kitchenPassword, 10);
        await tx.user.create({
          data: {
            id: DEMO_IDS.KITCHEN_USER,
            email: DEMO_EMAILS.KITCHEN,
            password: kitchenHash,
            firstName: 'Demo',
            lastName: 'KitchenStaff',
            role: UserRole.ORG_STAFF,
            accountStatus: AccountStatus.ACTIVE,
            emailVerified: true,
          },
        });
        createdCredentials.kitchenEmail = DEMO_EMAILS.KITCHEN;
        createdCredentials.kitchenPassword = kitchenPassword;
      }

      const customerUserId = state.customerUser?.id ?? DEMO_IDS.CUSTOMER_USER;
      if (!state.customerUser) {
        const unexportedHash = await bcrypt.hash(generateSecurePassword(), 10);
        await tx.user.create({
          data: {
            id: DEMO_IDS.CUSTOMER_USER,
            email: DEMO_EMAILS.CUSTOMER,
            password: unexportedHash,
            firstName: 'Demo',
            lastName: 'Diner',
            role: UserRole.STUDENT,
            accountStatus: AccountStatus.DEACTIVATED,
            emailVerified: false,
          },
        });
      }

      const ensureMembership = async (
        userId: string,
        role: UserRole,
        permissions: string[],
      ) => {
        let staff = await tx.orgStaff.findUnique({
          where: {
            userId_organizationId: {
              userId,
              organizationId: DEMO_IDS.ORG,
            },
          },
        });
        if (!staff) {
          staff = await tx.orgStaff.create({
            data: {
              userId,
              organizationId: DEMO_IDS.ORG,
              role,
              permissions,
              retailBranchId: DEMO_IDS.BRANCH,
            },
          });
        }
        const branchLink = await tx.orgStaffBranch.findUnique({
          where: {
            staffId_branchId: {
              staffId: staff.id,
              branchId: DEMO_IDS.BRANCH,
            },
          },
        });
        if (!branchLink) {
          await tx.orgStaffBranch.create({
            data: {
              staffId: staff.id,
              branchId: DEMO_IDS.BRANCH,
            },
          });
        }
      };

      await ensureMembership(adminUserId, UserRole.ADMIN, ['*']);
      await ensureMembership(kitchenUserId, UserRole.ORG_STAFF, [
        'ORDERS_VIEW',
        'ORDERS_MANAGE',
        'MENU_VIEW',
      ]);

      if (!state.menu) {
        await tx.foodMenu.create({
          data: {
            id: DEMO_IDS.MENU,
            organizationId: DEMO_IDS.ORG,
            branchId: DEMO_IDS.BRANCH,
            name: 'All Day Kitchen Menu',
            isActive: true,
          },
        });
      }

      if (!state.category) {
        await tx.foodMenuCategory.create({
          data: {
            id: DEMO_IDS.CATEGORY,
            menuId: DEMO_IDS.MENU,
            name: 'Burgers & Bowls',
            displayOrder: 1,
            isActive: true,
          },
        });
      }

      const menuItems = [
        {
          id: DEMO_IDS.ITEM_BURGER,
          name: 'Crispy Chicken Burger',
          description: 'Buttermilk chicken, slaw, and pickles on brioche',
          price: 1650,
        },
        {
          id: DEMO_IDS.ITEM_BOWL,
          name: 'Spicy Tofu Rice Bowl',
          description: 'Crispy tofu, steamed jasmine rice, sesame greens',
          price: 1550,
        },
        {
          id: DEMO_IDS.ITEM_FRIES,
          name: 'Loaded Sweet Potato Fries',
          description: 'Rosemary salt and garlic aioli',
          price: 850,
        },
      ];

      for (const item of menuItems) {
        if (!state.existingItemIds.has(item.id)) {
          await tx.foodMenuItem.create({
            data: {
              id: item.id,
              categoryId: DEMO_IDS.CATEGORY,
              name: item.name,
              description: item.description,
              price: item.price,
              isActive: true,
            },
          });
        }
      }

      const demoOrders = [
        {
          id: DEMO_IDS.ORDER_NEW,
          orderNumber: 'DEMO-KDS-101',
          status: FoodOrderStatus.PENDING,
          fulfillmentType: FoodOrderFulfillmentType.TAKEAWAY,
          total: 1650,
          item: {
            id: DEMO_IDS.ORDER_ITEM_1,
            foodMenuItemId: DEMO_IDS.ITEM_BURGER,
            itemName: 'Crispy Chicken Burger',
            quantity: 1,
            unitPrice: 1650,
            lineTotal: 1650,
          },
        },
        {
          id: DEMO_IDS.ORDER_ACCEPTED,
          orderNumber: 'DEMO-KDS-102',
          status: FoodOrderStatus.ACCEPTED,
          fulfillmentType: FoodOrderFulfillmentType.DELIVERY,
          total: 3100,
          item: {
            id: DEMO_IDS.ORDER_ITEM_2,
            foodMenuItemId: DEMO_IDS.ITEM_BOWL,
            itemName: 'Spicy Tofu Rice Bowl',
            quantity: 2,
            unitPrice: 1550,
            lineTotal: 3100,
          },
        },
        {
          id: DEMO_IDS.ORDER_PREPARING,
          orderNumber: 'DEMO-KDS-103',
          status: FoodOrderStatus.PREPARING,
          fulfillmentType: FoodOrderFulfillmentType.TAKEAWAY,
          total: 1700,
          item: {
            id: DEMO_IDS.ORDER_ITEM_3,
            foodMenuItemId: DEMO_IDS.ITEM_FRIES,
            itemName: 'Loaded Sweet Potato Fries',
            quantity: 2,
            unitPrice: 850,
            lineTotal: 1700,
          },
        },
      ];

      for (const ord of demoOrders) {
        if (!state.existingOrderIds.has(ord.id)) {
          await tx.foodOrder.create({
            data: {
              id: ord.id,
              orderNumber: ord.orderNumber,
              organizationId: DEMO_IDS.ORG,
              branchId: DEMO_IDS.BRANCH,
              userId: customerUserId,
              status: ord.status,
              fulfillmentType: ord.fulfillmentType,
              paymentMethod: 'CASH',
              subtotal: ord.total,
              total: ord.total,
              items: {
                create: [ord.item],
              },
              statusHistory: {
                create: [
                  {
                    toStatus: ord.status,
                    changedByUserId: customerUserId,
                  },
                ],
              },
            },
          });
        }
      }
    });

    const hasNewCreds = Boolean(
      createdCredentials.adminPassword || createdCredentials.kitchenPassword,
    );
    if (hasNewCreds) {
      fs.mkdirSync(path.dirname(credentialsOut), { recursive: true });
      fs.writeFileSync(
        credentialsOut,
        JSON.stringify(
          buildExportedCredentialsPayload(createdCredentials),
          null,
          2,
        ),
        { encoding: 'utf8', mode: 0o600 },
      );
    }

    console.log(
      JSON.stringify(
        {
          status: 'EXECUTED',
          targetDatabase: state.targetDatabase,
          organizationId: DEMO_IDS.ORG,
          branchId: DEMO_IDS.BRANCH,
          credentialsWrittenTo: hasNewCreds
            ? credentialsOut
            : 'NO_NEW_USERS_CREATED',
        },
        null,
        2,
      ),
    );
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
