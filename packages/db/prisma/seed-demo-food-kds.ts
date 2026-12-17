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

const prisma = new PrismaClient();

const DEMO_IDS = {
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

const DEMO_EMAILS = {
  ADMIN: 'demo-food-admin@jesmond.local',
  KITCHEN: 'demo-food-kitchen@jesmond.local',
  CUSTOMER: 'demo-food-customer@jesmond.local',
};

const REQUIRED_CONFIRMATION = 'CREATE_DEMO_FOOD_BUSINESS';

function getArgValue(prefix: string): string | undefined {
  const match = process.argv.find((arg) => arg.startsWith(prefix));
  return match ? match.slice(prefix.length) : undefined;
}

function generateSecurePassword(): string {
  return `Jm!${crypto.randomBytes(15).toString('base64url')}9`;
}

async function inspectExistingState() {
  const dbRows = await prisma.$queryRaw<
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
    prisma.organization.findUnique({
      where: { id: DEMO_IDS.ORG },
      select: { id: true, name: true, businessCategory: true, status: true },
    }),
    prisma.businessProfileCompletion.findUnique({
      where: { organizationId: DEMO_IDS.ORG },
      select: { id: true, overallStatus: true },
    }),
    prisma.retailBranch.findUnique({
      where: { id: DEMO_IDS.BRANCH },
      select: { id: true, name: true, organizationId: true },
    }),
    prisma.subscriptionPlan.findFirst({
      where: { code: 'FOOD_FREE', isActive: true },
      select: { id: true, code: true },
    }),
    prisma.organizationSubscription.findFirst({
      where: {
        organizationId: DEMO_IDS.ORG,
        profileType: SubscriptionProfileType.FOOD,
      },
      select: { id: true, status: true },
    }),
    prisma.user.findFirst({
      where: { OR: [{ id: DEMO_IDS.ADMIN_USER }, { email: DEMO_EMAILS.ADMIN }] },
      select: { id: true, email: true },
    }),
    prisma.user.findFirst({
      where: {
        OR: [{ id: DEMO_IDS.KITCHEN_USER }, { email: DEMO_EMAILS.KITCHEN }],
      },
      select: { id: true, email: true },
    }),
    prisma.user.findFirst({
      where: {
        OR: [{ id: DEMO_IDS.CUSTOMER_USER }, { email: DEMO_EMAILS.CUSTOMER }],
      },
      select: { id: true, email: true },
    }),
    prisma.foodMenu.findUnique({
      where: { id: DEMO_IDS.MENU },
      select: { id: true, name: true },
    }),
    prisma.foodMenuCategory.findUnique({
      where: { id: DEMO_IDS.CATEGORY },
      select: { id: true, name: true },
    }),
    prisma.foodMenuItem.findMany({
      where: {
        id: {
          in: [DEMO_IDS.ITEM_BURGER, DEMO_IDS.ITEM_BOWL, DEMO_IDS.ITEM_FRIES],
        },
      },
      select: { id: true, name: true },
    }),
    prisma.foodOrder.findMany({
      where: {
        id: {
          in: [
            DEMO_IDS.ORDER_NEW,
            DEMO_IDS.ORDER_ACCEPTED,
            DEMO_IDS.ORDER_PREPARING,
          ],
        },
      },
      select: { id: true, orderNumber: true, status: true },
    }),
  ]);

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
    existingOrderIds: new Set(orders.map((o) => o.id)),
  };
}

async function main() {
  const isExecute = process.argv.includes('--execute');
  const confirmValue =
    getArgValue('--confirm=') || process.env.CONFIRM_DEMO_FOOD_SEED;
  const credentialsOut =
    getArgValue('--credentials-out=') || process.env.DEMO_FOOD_CREDENTIALS_OUT;

  const state = await inspectExistingState();

  const summary = {
    mode: isExecute ? 'EXECUTE' : 'DRY_RUN',
    targetDatabase: state.targetDatabase,
    plannedActions: {
      organization: state.org
        ? `PRESERVE_EXISTING (${state.org.id})`
        : `CREATE (${DEMO_IDS.ORG}: Jesmond Kitchen Demo Bistro, FOOD, VERIFIED)`,
      businessProfileCompletion: state.profile
        ? `PRESERVE_EXISTING (${state.profile.id})`
        : `CREATE (VERIFIED, ABN_EXEMPT APPROVED)`,
      subscription: state.existingSub
        ? `PRESERVE_EXISTING (${state.existingSub.id})`
        : state.foodPlan
          ? `CREATE (FOOD_FREE plan ${state.foodPlan.id})`
          : 'SKIP (FOOD_FREE plan not found)',
      branch: state.branch
        ? `PRESERVE_EXISTING (${state.branch.id})`
        : `CREATE (${DEMO_IDS.BRANCH}: Jesmond Kitchen - Main)`,
      adminUser: state.adminUser
        ? `PRESERVE_EXISTING (${state.adminUser.email})`
        : `CREATE (${DEMO_EMAILS.ADMIN}, OrgStaff ADMIN, fresh random password)`,
      kitchenUser: state.kitchenUser
        ? `PRESERVE_EXISTING (${state.kitchenUser.email})`
        : `CREATE (${DEMO_EMAILS.KITCHEN}, OrgStaff ORG_STAFF assigned only to ${DEMO_IDS.BRANCH}, fresh random password)`,
      customerUser: state.customerUser
        ? `PRESERVE_EXISTING (${state.customerUser.email})`
        : `CREATE (${DEMO_EMAILS.CUSTOMER}, STUDENT)`,
      menu: state.menu
        ? `PRESERVE_EXISTING (${state.menu.id})`
        : `CREATE (${DEMO_IDS.MENU}: All Day Kitchen Menu)`,
      category: state.category
        ? `PRESERVE_EXISTING (${state.category.id})`
        : `CREATE (${DEMO_IDS.CATEGORY}: Burgers & Bowls)`,
      menuItemsToCreate: [
        DEMO_IDS.ITEM_BURGER,
        DEMO_IDS.ITEM_BOWL,
        DEMO_IDS.ITEM_FRIES,
      ].filter((id) => !state.existingItemIds.has(id)).length,
      sampleOrdersToCreate: [
        DEMO_IDS.ORDER_NEW,
        DEMO_IDS.ORDER_ACCEPTED,
        DEMO_IDS.ORDER_PREPARING,
      ].filter((id) => !state.existingOrderIds.has(id)).length,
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

  const createdCredentials: Record<string, string> = {};

  await prisma.$transaction(async (tx) => {
    if (!state.org) {
      await tx.organization.create({
        data: {
          id: DEMO_IDS.ORG,
          name: 'Jesmond Kitchen Demo Bistro',
          type: OrgType.RETAIL,
          businessCategory: BusinessCategory.FOOD,
          status: OrgStatus.VERIFIED,
          isPubliclyVisible: true,
        },
      });
    }

    if (!state.profile) {
      await tx.businessProfileCompletion.create({
        data: {
          organizationId: DEMO_IDS.ORG,
          overallStatus: BusinessVerificationStatus.VERIFIED,
          isCompleted: true,
          abnExempt: true,
          abnExemptionStatus: AbnExemptionStatus.APPROVED,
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

    let adminUserId = state.adminUser?.id ?? DEMO_IDS.ADMIN_USER;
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

    let kitchenUserId = state.kitchenUser?.id ?? DEMO_IDS.KITCHEN_USER;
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

    let customerUserId = state.customerUser?.id ?? DEMO_IDS.CUSTOMER_USER;
    if (!state.customerUser) {
      const customerPassword = generateSecurePassword();
      const customerHash = await bcrypt.hash(customerPassword, 10);
      await tx.user.create({
        data: {
          id: DEMO_IDS.CUSTOMER_USER,
          email: DEMO_EMAILS.CUSTOMER,
          password: customerHash,
          firstName: 'Demo',
          lastName: 'Diner',
          role: UserRole.STUDENT,
          accountStatus: AccountStatus.ACTIVE,
          emailVerified: true,
        },
      });
      createdCredentials.customerEmail = DEMO_EMAILS.CUSTOMER;
      createdCredentials.customerPassword = customerPassword;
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

  if (Object.keys(createdCredentials).length > 0) {
    fs.mkdirSync(path.dirname(credentialsOut), { recursive: true });
    fs.writeFileSync(
      credentialsOut,
      JSON.stringify(
        {
          organizationName: 'Jesmond Kitchen Demo Bistro',
          organizationId: DEMO_IDS.ORG,
          branchName: 'Jesmond Kitchen - Main',
          branchId: DEMO_IDS.BRANCH,
          ...createdCredentials,
        },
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
        credentialsWrittenTo:
          Object.keys(createdCredentials).length > 0
            ? credentialsOut
            : 'NO_NEW_USERS_CREATED',
      },
      null,
      2,
    ),
  );
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
