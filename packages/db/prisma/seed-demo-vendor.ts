import {
  AccountStatus,
  ActorType,
  BusinessCategory,
  OrgStatus,
  OrgType,
  PrismaClient,
  UserRole,
  VendorAccountStatus,
  VendorFulfilmentType,
  VendorInvoiceStatus,
  VendorOfferingStatus,
  VendorOfferingType,
  VendorOfflinePaymentMethod,
  VendorOrderPaymentStatus,
  VendorOrderStatus,
  VendorPricingModel,
} from '@prisma/client';
import * as bcrypt from 'bcrypt';
import * as crypto from 'crypto';

const prisma = new PrismaClient();

export const DEMO_VENDOR_IDS = {
  ORG_ID: '90000000-0000-4000-8000-000000000001',
  USER_ID: '90000000-0000-4000-8000-000000000002',
  STAFF_ID: '90000000-0000-4000-8000-000000000003',
  VENDOR_ACCOUNT_ID: '90000000-0000-4000-8000-000000000004',
  PROFILE_ID: '90000000-0000-4000-8000-000000000005',
  CATEGORY_ID: '90000000-0000-4000-8000-000000000006',
  LOCATION_ID: '90000000-0000-4000-8000-000000000007',
  OFFERING_1_ID: '90000000-0000-4000-8000-000000000008',
  OFFERING_2_ID: '90000000-0000-4000-8000-000000000009',
  BUYER_ORG_ID: '90000000-0000-4000-8000-000000000010',
  BUYER_USER_ID: '90000000-0000-4000-8000-000000000011',
  ORDER_1_ID: '90000000-0000-4000-8000-000000000021',
  ORDER_2_ID: '90000000-0000-4000-8000-000000000022',
  ORDER_3_ID: '90000000-0000-4000-8000-000000000023',
  ORDER_4_ID: '90000000-0000-4000-8000-000000000024',
  ORDER_5_ID: '90000000-0000-4000-8000-000000000029',
  ORDER_6_ID: '90000000-0000-4000-8000-000000000061',
  ORDER_ITEM_1_ID: '90000000-0000-4000-8000-000000000025',
  ORDER_ITEM_2_ID: '90000000-0000-4000-8000-000000000026',
  ORDER_ITEM_3_ID: '90000000-0000-4000-8000-000000000027',
  ORDER_ITEM_4_ID: '90000000-0000-4000-8000-000000000028',
  ORDER_ITEM_5_ID: '90000000-0000-4000-8000-000000000030',
  ORDER_ITEM_6_ID: '90000000-0000-4000-8000-000000000062',
  PAYMENT_1_ID: '90000000-0000-4000-8000-000000000031',
  PAYMENT_2_ID: '90000000-0000-4000-8000-000000000032',
  PAYMENT_3_ID: '90000000-0000-4000-8000-000000000033',
  PAYMENT_4_ID: '90000000-0000-4000-8000-000000000034',
  PAYMENT_5_ID: '90000000-0000-4000-8000-000000000035',
  PAYMENT_HIST_1_ID: '90000000-0000-4000-8000-000000000041',
  PAYMENT_HIST_2_ID: '90000000-0000-4000-8000-000000000042',
  PAYMENT_HIST_3_ID: '90000000-0000-4000-8000-000000000043',
  PAYMENT_HIST_4_ID: '90000000-0000-4000-8000-000000000044',
  PAYMENT_HIST_5_ID: '90000000-0000-4000-8000-000000000045',
  INVOICE_1_ID: '90000000-0000-4000-8000-000000000051',
  INVOICE_2_ID: '90000000-0000-4000-8000-000000000052',
  INVOICE_3_ID: '90000000-0000-4000-8000-000000000053',
  INVOICE_4_ID: '90000000-0000-4000-8000-000000000054',
  INVOICE_5_ID: '90000000-0000-4000-8000-000000000055',
} as const;

export async function seedDemoVendor(options?: {
  email?: string;
  password?: string;
  prismaClient?: PrismaClient;
}) {
  const db = options?.prismaClient ?? prisma;
  const demoEmail = (
    options?.email ||
    process.env.DEMO_VENDOR_EMAIL ||
    'demo-vendor@jesmond.demo'
  )
    .trim()
    .toLowerCase();

  const providedPassword = (
    options?.password ??
    process.env.DEMO_VENDOR_PASSWORD ??
    ''
  ).trim();

  // Safety check: refuse to overwrite any non-demo user sharing this email
  const existingByEmail = await db.user.findUnique({
    where: { email: demoEmail },
    select: { id: true, email: true },
  });
  if (existingByEmail && existingByEmail.id !== DEMO_VENDOR_IDS.USER_ID) {
    throw new Error(
      `Refusing to overwrite existing non-demo user (${existingByEmail.email}) with id ${existingByEmail.id}.`,
    );
  }

  const existingDemoOrg = await db.organization.findUnique({
    where: { id: DEMO_VENDOR_IDS.ORG_ID },
    select: { id: true, name: true, settings: true },
  });
  if (
    existingDemoOrg &&
    !(existingDemoOrg.settings as Record<string, unknown> | null)?.isDemo
  ) {
    throw new Error(
      `Refusing to overwrite existing non-demo organization (${existingDemoOrg.name}) with id ${existingDemoOrg.id}.`,
    );
  }

  const existingDemoUser = await db.user.findUnique({
    where: { id: DEMO_VENDOR_IDS.USER_ID },
    select: { id: true, password: true },
  });

  let plainPasswordToReport: string | null = null;
  let passwordHash: string;

  if (existingDemoUser) {
    // Preserve existing demo password on re-run; never unexpectedly reset it
    passwordHash = existingDemoUser.password;
  } else {
    plainPasswordToReport =
      providedPassword ||
      `${crypto.randomBytes(16).toString('base64url')}!9aZ`;
    passwordHash = await bcrypt.hash(plainPasswordToReport, 10);
  }

  const now = new Date();

  const result = await db.$transaction(async (tx) => {
    const organization = await tx.organization.upsert({
      where: { id: DEMO_VENDOR_IDS.ORG_ID },
      update: {
        name: 'Jesmond Demo Supply Co. (DEMO)',
        type: OrgType.RETAIL,
        businessCategory: BusinessCategory.RETAIL,
        status: OrgStatus.PENDING,
        isPubliclyVisible: false,
        deletedAt: null,
        settings: {
          isDemo: true,
          demoPurpose: 'Vendor Management Phases 1-6 Evaluation',
        },
      },
      create: {
        id: DEMO_VENDOR_IDS.ORG_ID,
        name: 'Jesmond Demo Supply Co. (DEMO)',
        type: OrgType.RETAIL,
        businessCategory: BusinessCategory.RETAIL,
        status: OrgStatus.PENDING,
        isPubliclyVisible: false,
        settings: {
          isDemo: true,
          demoPurpose: 'Vendor Management Phases 1-6 Evaluation',
        },
      },
    });

    const user = await tx.user.upsert({
      where: { id: DEMO_VENDOR_IDS.USER_ID },
      update: {
        email: demoEmail,
        firstName: 'Demo',
        lastName: 'Vendor',
        role: UserRole.ORG_STAFF,
        accountStatus: AccountStatus.ACTIVE,
        mfaEnabled: false,
      },
      create: {
        id: DEMO_VENDOR_IDS.USER_ID,
        email: demoEmail,
        password: passwordHash,
        firstName: 'Demo',
        lastName: 'Vendor',
        role: UserRole.ORG_STAFF,
        accountStatus: AccountStatus.ACTIVE,
        emailVerified: false,
        mfaEnabled: false,
      },
    });

    const orgStaff = await tx.orgStaff.upsert({
      where: {
        userId_organizationId: {
          userId: user.id,
          organizationId: organization.id,
        },
      },
      update: {
        role: 'ADMIN',
        permissions: ['*'],
        deletedAt: null,
      },
      create: {
        id: DEMO_VENDOR_IDS.STAFF_ID,
        userId: user.id,
        organizationId: organization.id,
        role: 'ADMIN',
        permissions: ['*'],
      },
    });

    const existingVendorAccount = await tx.vendorAccount.findUnique({
      where: { id: DEMO_VENDOR_IDS.VENDOR_ACCOUNT_ID },
      select: { id: true },
    });

    const vendorAccount = await tx.vendorAccount.upsert({
      where: { id: DEMO_VENDOR_IDS.VENDOR_ACCOUNT_ID },
      update: {
        organizationId: organization.id,
        status: VendorAccountStatus.APPROVED,
        allowFirstOrderWithoutRelationship: true,
        showExternalContactDetails: false,
        verifiedAt: now,
      },
      create: {
        id: DEMO_VENDOR_IDS.VENDOR_ACCOUNT_ID,
        organizationId: organization.id,
        status: VendorAccountStatus.APPROVED,
        allowFirstOrderWithoutRelationship: true,
        showExternalContactDetails: false,
        verifiedAt: now,
      },
    });

    if (!existingVendorAccount) {
      await tx.vendorAccountStatusHistory.create({
        data: {
          vendorAccountId: vendorAccount.id,
          previousStatus: null,
          newStatus: VendorAccountStatus.APPROVED,
          actorUserId: user.id,
          reason:
            'Demo vendor account seeded for Vendor Management evaluation (no ABN/credential fabricated)',
        },
      });
    }

    const category =
      (await tx.vendorCategory.findFirst({
        where: { isActive: true },
        orderBy: { createdAt: 'asc' },
      })) ??
      (await tx.vendorCategory.upsert({
        where: { slug: 'demo-hospitality-supplies' },
        update: { isActive: true },
        create: {
          id: DEMO_VENDOR_IDS.CATEGORY_ID,
          name: 'Hospitality & Facility Supplies (Demo)',
          slug: 'demo-hospitality-supplies',
          isActive: true,
        },
      }));

    const profile = await tx.vendorBusinessProfile.upsert({
      where: { id: DEMO_VENDOR_IDS.PROFILE_ID },
      update: {
        vendorAccountId: vendorAccount.id,
        name: 'Jesmond Demo Supply Co. (DEMO)',
        slug: 'jesmond-demo-supply-co',
        description:
          'Fictional demo B2B vendor profile for testing catalogue, RFQs, orders, offline payments, reviews, and messaging.',
        fulfilmentOptions: [
          VendorFulfilmentType.VENDOR_DELIVERY,
          VendorFulfilmentType.BUYER_PICKUP,
        ],
        isActive: true,
        deletedAt: null,
      },
      create: {
        id: DEMO_VENDOR_IDS.PROFILE_ID,
        vendorAccountId: vendorAccount.id,
        name: 'Jesmond Demo Supply Co. (DEMO)',
        slug: 'jesmond-demo-supply-co',
        description:
          'Fictional demo B2B vendor profile for testing catalogue, RFQs, orders, offline payments, reviews, and messaging.',
        fulfilmentOptions: [
          VendorFulfilmentType.VENDOR_DELIVERY,
          VendorFulfilmentType.BUYER_PICKUP,
        ],
        isActive: true,
      },
    });

    await tx.vendorProfileCategory.upsert({
      where: {
        profileId_categoryId: {
          profileId: profile.id,
          categoryId: category.id,
        },
      },
      update: {},
      create: {
        profileId: profile.id,
        categoryId: category.id,
      },
    });

    const location = await tx.vendorLocation.upsert({
      where: { id: DEMO_VENDOR_IDS.LOCATION_ID },
      update: {
        profileId: profile.id,
        name: 'Demo Sydney Warehouse',
        address: '100 Demo Logistics Way, Sydney NSW 2000',
        postcode: '2000',
        timezone: 'Australia/Sydney',
        isActive: true,
      },
      create: {
        id: DEMO_VENDOR_IDS.LOCATION_ID,
        profileId: profile.id,
        name: 'Demo Sydney Warehouse',
        address: '100 Demo Logistics Way, Sydney NSW 2000',
        postcode: '2000',
        timezone: 'Australia/Sydney',
        isActive: true,
      },
    });

    const offering1 = await tx.vendorOffering.upsert({
      where: { id: DEMO_VENDOR_IDS.OFFERING_1_ID },
      update: {
        vendorAccountId: vendorAccount.id,
        profileId: profile.id,
        categoryId: category.id,
        type: VendorOfferingType.PRODUCT,
        name: 'Demo Eco-Linen Bulk Pack (50x)',
        sku: 'DEMO-LINEN-50',
        description: 'Fictional demo hospitality linen pack for B2B testing.',
        unitOfMeasure: 'CARTON',
        pricingModel: VendorPricingModel.FIXED,
        basePriceMinor: 12500,
        currency: 'AUD',
        minOrderQty: 1,
        status: VendorOfferingStatus.PUBLISHED,
        isActive: true,
        deletedAt: null,
      },
      create: {
        id: DEMO_VENDOR_IDS.OFFERING_1_ID,
        vendorAccountId: vendorAccount.id,
        profileId: profile.id,
        categoryId: category.id,
        type: VendorOfferingType.PRODUCT,
        name: 'Demo Eco-Linen Bulk Pack (50x)',
        sku: 'DEMO-LINEN-50',
        description: 'Fictional demo hospitality linen pack for B2B testing.',
        unitOfMeasure: 'CARTON',
        pricingModel: VendorPricingModel.FIXED,
        basePriceMinor: 12500,
        currency: 'AUD',
        minOrderQty: 1,
        status: VendorOfferingStatus.PUBLISHED,
        isActive: true,
      },
    });

    const offering2 = await tx.vendorOffering.upsert({
      where: { id: DEMO_VENDOR_IDS.OFFERING_2_ID },
      update: {
        vendorAccountId: vendorAccount.id,
        profileId: profile.id,
        categoryId: category.id,
        type: VendorOfferingType.SERVICE,
        name: 'Demo Commercial Kitchen Deep Clean',
        sku: 'DEMO-CLEAN-01',
        description:
          'Fictional demo B2B maintenance service offering for RFQ testing.',
        unitOfMeasure: 'SERVICE',
        pricingModel: VendorPricingModel.QUOTE_REQUIRED,
        basePriceMinor: null,
        currency: 'AUD',
        minOrderQty: 1,
        status: VendorOfferingStatus.PUBLISHED,
        isActive: true,
        deletedAt: null,
      },
      create: {
        id: DEMO_VENDOR_IDS.OFFERING_2_ID,
        vendorAccountId: vendorAccount.id,
        profileId: profile.id,
        categoryId: category.id,
        type: VendorOfferingType.SERVICE,
        name: 'Demo Commercial Kitchen Deep Clean',
        sku: 'DEMO-CLEAN-01',
        description:
          'Fictional demo B2B maintenance service offering for RFQ testing.',
        unitOfMeasure: 'SERVICE',
        pricingModel: VendorPricingModel.QUOTE_REQUIRED,
        basePriceMinor: null,
        currency: 'AUD',
        minOrderQty: 1,
        status: VendorOfferingStatus.PUBLISHED,
        isActive: true,
      },
    });

    const buyerOrganization = await tx.organization.upsert({
      where: { id: DEMO_VENDOR_IDS.BUYER_ORG_ID },
      update: {
        name: 'Jesmond Demo Buyer Hospitality (DEMO)',
        type: OrgType.RETAIL,
        businessCategory: BusinessCategory.RETAIL,
        status: OrgStatus.VERIFIED,
        isPubliclyVisible: false,
        deletedAt: null,
        settings: {
          isDemo: true,
          demoPurpose: 'Demo buyer organization for Buyer Marketplace & Vendor Payments',
        },
      },
      create: {
        id: DEMO_VENDOR_IDS.BUYER_ORG_ID,
        name: 'Jesmond Demo Buyer Hospitality (DEMO)',
        type: OrgType.RETAIL,
        businessCategory: BusinessCategory.RETAIL,
        status: OrgStatus.VERIFIED,
        isPubliclyVisible: false,
        settings: {
          isDemo: true,
          demoPurpose: 'Demo buyer organization for Buyer Marketplace & Vendor Payments',
        },
      },
    });

    // Safety check: refuse to overwrite any non-demo user holding demo-buyer@jesmond.demo
    const existingBuyerByEmail = await tx.user.findUnique({
      where: { email: 'demo-buyer@jesmond.demo' },
      select: { id: true, email: true },
    });
    if (
      existingBuyerByEmail &&
      existingBuyerByEmail.id !== DEMO_VENDOR_IDS.BUYER_USER_ID
    ) {
      throw new Error(
        `Refusing to overwrite existing non-demo user (${existingBuyerByEmail.email}) with id ${existingBuyerByEmail.id}.`,
      );
    }

    const buyerPasswordHash = await bcrypt.hash(
      crypto.randomBytes(24).toString('base64url'),
      10,
    );
    const buyerUser = await tx.user.upsert({
      where: { id: DEMO_VENDOR_IDS.BUYER_USER_ID },
      update: {
        email: 'demo-buyer@jesmond.demo',
        firstName: 'Demo',
        lastName: 'Buyer',
        role: UserRole.ORG_STAFF,
        accountStatus: AccountStatus.ACTIVE,
        emailVerified: true,
        deletedAt: null,
      },
      create: {
        id: DEMO_VENDOR_IDS.BUYER_USER_ID,
        email: 'demo-buyer@jesmond.demo',
        password: buyerPasswordHash,
        firstName: 'Demo',
        lastName: 'Buyer',
        role: UserRole.ORG_STAFF,
        accountStatus: AccountStatus.ACTIVE,
        emailVerified: true,
      },
    });

    await tx.orgStaff.upsert({
      where: {
        userId_organizationId: {
          userId: buyerUser.id,
          organizationId: buyerOrganization.id,
        },
      },
      update: {
        role: UserRole.ORG_STAFF,
        permissions: ['buyer.marketplace.view', 'buyer.saved_suppliers.manage'],
        deletedAt: null,
      },
      create: {
        userId: buyerUser.id,
        organizationId: buyerOrganization.id,
        role: UserRole.ORG_STAFF,
        permissions: ['buyer.marketplace.view', 'buyer.saved_suppliers.manage'],
      },
    });

    await tx.buyerSavedSupplier.upsert({
      where: {
        buyerOrganizationId_vendorAccountId: {
          buyerOrganizationId: buyerOrganization.id,
          vendorAccountId: vendorAccount.id,
        },
      },
      update: {
        profileId: profile.id,
      },
      create: {
        buyerOrganizationId: buyerOrganization.id,
        vendorAccountId: vendorAccount.id,
        profileId: profile.id,
        savedByUserId: buyerUser.id,
        notes: 'Primary wholesale beverage and supplies partner',
      },
    });

    const demoOrders = [
      {
        id: DEMO_VENDOR_IDS.ORDER_1_ID,
        orderNumber: 'VO-DEMO-2026-0001',
        status: VendorOrderStatus.COMPLETED,
        subtotalMinor: 24000,
        totalMinor: 24000,
        itemId: DEMO_VENDOR_IDS.ORDER_ITEM_1_ID,
        quantity: 2,
      },
      {
        id: DEMO_VENDOR_IDS.ORDER_2_ID,
        orderNumber: 'VO-DEMO-2026-0002',
        status: VendorOrderStatus.ACCEPTED,
        subtotalMinor: 48000,
        totalMinor: 48000,
        itemId: DEMO_VENDOR_IDS.ORDER_ITEM_2_ID,
        quantity: 4,
      },
      {
        id: DEMO_VENDOR_IDS.ORDER_3_ID,
        orderNumber: 'VO-DEMO-2026-0003',
        status: VendorOrderStatus.IN_FULFILMENT,
        subtotalMinor: 36000,
        totalMinor: 36000,
        itemId: DEMO_VENDOR_IDS.ORDER_ITEM_3_ID,
        quantity: 3,
      },
      {
        id: DEMO_VENDOR_IDS.ORDER_4_ID,
        orderNumber: 'VO-DEMO-2026-0004',
        status: VendorOrderStatus.IN_FULFILMENT,
        subtotalMinor: 60000,
        totalMinor: 60000,
        itemId: DEMO_VENDOR_IDS.ORDER_ITEM_4_ID,
        quantity: 5,
      },
      {
        id: DEMO_VENDOR_IDS.ORDER_5_ID,
        orderNumber: 'VO-DEMO-2026-0005',
        status: VendorOrderStatus.ACCEPTED,
        subtotalMinor: 12000,
        totalMinor: 12000,
        itemId: DEMO_VENDOR_IDS.ORDER_ITEM_5_ID,
        quantity: 1,
      },
      {
        id: DEMO_VENDOR_IDS.ORDER_6_ID,
        orderNumber: 'VO-DEMO-2026-0006',
        status: VendorOrderStatus.ACCEPTED,
        subtotalMinor: 36000,
        totalMinor: 36000,
        itemId: DEMO_VENDOR_IDS.ORDER_ITEM_6_ID,
        quantity: 3,
      },
    ];

    for (const o of demoOrders) {
      await tx.vendorOrder.upsert({
        where: { id: o.id },
        update: {
          orderNumber: o.orderNumber,
          buyerOrganizationId: buyerOrganization.id,
          vendorAccountId: vendorAccount.id,
          profileId: profile.id,
          locationId: location.id,
          status: o.status,
          currency: 'AUD',
          subtotalMinor: o.subtotalMinor,
          totalMinor: o.totalMinor,
        },
        create: {
          id: o.id,
          orderNumber: o.orderNumber,
          buyerOrganizationId: buyerOrganization.id,
          vendorAccountId: vendorAccount.id,
          profileId: profile.id,
          locationId: location.id,
          status: o.status,
          currency: 'AUD',
          subtotalMinor: o.subtotalMinor,
          totalMinor: o.totalMinor,
          createdByUserId: buyerUser.id,
          acceptedByUserId: user.id,
          acceptedAt: new Date(now.getTime() - 10 * 24 * 60 * 60 * 1000),
        },
      });

      await tx.vendorOrderItem.upsert({
        where: { id: o.itemId },
        update: {
          orderId: o.id,
          offeringId: offering1.id,
          offeringName: offering1.name,
          offeringType: offering1.type,
          sku: offering1.sku,
          unitOfMeasure: offering1.unitOfMeasure,
          pricingModel: offering1.pricingModel,
          quantity: o.quantity,
          unitPriceMinor: 12000,
          currency: 'AUD',
          appliedPriceSource: 'BASE_PRICE',
          lineTotalMinor: o.totalMinor,
        },
        create: {
          id: o.itemId,
          orderId: o.id,
          offeringId: offering1.id,
          offeringName: offering1.name,
          offeringType: offering1.type,
          sku: offering1.sku,
          unitOfMeasure: offering1.unitOfMeasure,
          pricingModel: offering1.pricingModel,
          quantity: o.quantity,
          unitPriceMinor: 12000,
          currency: 'AUD',
          appliedPriceSource: 'BASE_PRICE',
          lineTotalMinor: o.totalMinor,
        },
      });
    }

    const demoPayments = [
      {
        id: DEMO_VENDOR_IDS.PAYMENT_1_ID,
        histId: DEMO_VENDOR_IDS.PAYMENT_HIST_1_ID,
        orderId: DEMO_VENDOR_IDS.ORDER_1_ID,
        amountMinor: 24000,
        paymentMethod: VendorOfflinePaymentMethod.BANK_TRANSFER,
        status: VendorOrderPaymentStatus.CONFIRMED,
        externalReference: 'EFT-DEMO-88412',
        paidAt: new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000),
        notes: 'Confirmed full bank transfer settlement.',
        disputeReason: null,
        verifiedByUserId: user.id,
        verifiedAt: new Date(now.getTime() - 6 * 24 * 60 * 60 * 1000),
        disputedAt: null,
      },
      {
        id: DEMO_VENDOR_IDS.PAYMENT_2_ID,
        histId: DEMO_VENDOR_IDS.PAYMENT_HIST_2_ID,
        orderId: DEMO_VENDOR_IDS.ORDER_2_ID,
        amountMinor: 48000,
        paymentMethod: VendorOfflinePaymentMethod.BANK_TRANSFER,
        status: VendorOrderPaymentStatus.PENDING_VERIFICATION,
        externalReference: 'EFT-DEMO-88495',
        paidAt: new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000),
        notes: 'Awaiting vendor bank statement confirmation.',
        disputeReason: null,
        verifiedByUserId: null,
        verifiedAt: null,
        disputedAt: null,
      },
      {
        id: DEMO_VENDOR_IDS.PAYMENT_3_ID,
        histId: DEMO_VENDOR_IDS.PAYMENT_HIST_3_ID,
        orderId: DEMO_VENDOR_IDS.ORDER_3_ID,
        amountMinor: 36000,
        paymentMethod: VendorOfflinePaymentMethod.BANK_TRANSFER,
        status: VendorOrderPaymentStatus.DISPUTED,
        externalReference: 'EFT-DEMO-88510',
        paidAt: new Date(now.getTime() - 4 * 24 * 60 * 60 * 1000),
        notes: 'Buyer submitted EFT transfer slip.',
        disputeReason: 'Transfer reference does not match bank statement.',
        verifiedByUserId: null,
        verifiedAt: null,
        disputedAt: new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000),
      },
      {
        id: DEMO_VENDOR_IDS.PAYMENT_4_ID,
        histId: DEMO_VENDOR_IDS.PAYMENT_HIST_4_ID,
        orderId: DEMO_VENDOR_IDS.ORDER_4_ID,
        amountMinor: 35000,
        paymentMethod: VendorOfflinePaymentMethod.BANK_TRANSFER,
        status: VendorOrderPaymentStatus.CONFIRMED,
        externalReference: 'EFT-DEMO-88540',
        paidAt: new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000),
        notes: 'Initial partial deposit via bank transfer.',
        disputeReason: null,
        verifiedByUserId: user.id,
        verifiedAt: new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000),
        disputedAt: null,
      },
      {
        id: DEMO_VENDOR_IDS.PAYMENT_5_ID,
        histId: DEMO_VENDOR_IDS.PAYMENT_HIST_5_ID,
        orderId: DEMO_VENDOR_IDS.ORDER_4_ID,
        amountMinor: 25000,
        paymentMethod: VendorOfflinePaymentMethod.CASH,
        status: VendorOrderPaymentStatus.PENDING_VERIFICATION,
        externalReference: 'CASH-DEMO-019',
        paidAt: new Date(now.getTime() - 1 * 24 * 60 * 60 * 1000),
        notes: 'Remaining balance paid via cash settlement on delivery.',
        disputeReason: null,
        verifiedByUserId: null,
        verifiedAt: null,
        disputedAt: null,
      },
    ];

    for (const p of demoPayments) {
      await tx.vendorOrderPayment.upsert({
        where: { id: p.id },
        update: {
          orderId: p.orderId,
          buyerOrganizationId: buyerOrganization.id,
          vendorAccountId: vendorAccount.id,
          amountMinor: p.amountMinor,
          currency: 'AUD',
          paymentMethod: p.paymentMethod,
          status: p.status,
          externalReference: p.externalReference,
          paidAt: p.paidAt,
          notes: p.notes,
          disputeReason: p.disputeReason,
          verifiedByUserId: p.verifiedByUserId,
          verifiedAt: p.verifiedAt,
          disputedAt: p.disputedAt,
        },
        create: {
          id: p.id,
          orderId: p.orderId,
          buyerOrganizationId: buyerOrganization.id,
          vendorAccountId: vendorAccount.id,
          amountMinor: p.amountMinor,
          currency: 'AUD',
          paymentMethod: p.paymentMethod,
          status: p.status,
          externalReference: p.externalReference,
          paidAt: p.paidAt,
          notes: p.notes,
          disputeReason: p.disputeReason,
          recordedByUserId: buyerUser.id,
          verifiedByUserId: p.verifiedByUserId,
          verifiedAt: p.verifiedAt,
          disputedAt: p.disputedAt,
        },
      });

      await tx.vendorOrderPaymentStatusHistory.upsert({
        where: { id: p.histId },
        update: {
          paymentId: p.id,
          newStatus: p.status,
          reason: p.disputeReason || p.notes,
          actorUserId: p.verifiedByUserId || buyerUser.id,
        },
        create: {
          id: p.histId,
          paymentId: p.id,
          previousStatus: null,
          newStatus: p.status,
          reason: p.disputeReason || p.notes,
          actorUserId: p.verifiedByUserId || buyerUser.id,
        },
      });
    }

    const demoInvoices = [
      {
        id: DEMO_VENDOR_IDS.INVOICE_1_ID,
        invoiceNumber: 'INV-DEMO-2026-0001',
        orderId: DEMO_VENDOR_IDS.ORDER_1_ID,
        status: VendorInvoiceStatus.SUBMITTED,
        subtotalMinor: 24000,
        totalMinor: 24000,
        invoiceDate: new Date(now.getTime() - 10 * 24 * 60 * 60 * 1000),
        dueDate: new Date(now.getTime() + 4 * 24 * 60 * 60 * 1000),
        notes: 'Settled in full via confirmed EFT.',
        submittedAt: new Date(now.getTime() - 10 * 24 * 60 * 60 * 1000),
      },
      {
        id: DEMO_VENDOR_IDS.INVOICE_2_ID,
        invoiceNumber: 'INV-DEMO-2026-0002',
        orderId: DEMO_VENDOR_IDS.ORDER_2_ID,
        status: VendorInvoiceStatus.SUBMITTED,
        subtotalMinor: 48000,
        totalMinor: 48000,
        invoiceDate: new Date(now.getTime() - 20 * 24 * 60 * 60 * 1000),
        dueDate: new Date(now.getTime() - 5 * 24 * 60 * 60 * 1000),
        notes: 'Overdue invoice awaiting confirmation of pending transfer.',
        submittedAt: new Date(now.getTime() - 20 * 24 * 60 * 60 * 1000),
      },
      {
        id: DEMO_VENDOR_IDS.INVOICE_3_ID,
        invoiceNumber: 'INV-DEMO-2026-0003',
        orderId: DEMO_VENDOR_IDS.ORDER_3_ID,
        status: VendorInvoiceStatus.SUBMITTED,
        subtotalMinor: 36000,
        totalMinor: 36000,
        invoiceDate: new Date(now.getTime() - 5 * 24 * 60 * 60 * 1000),
        dueDate: new Date(now.getTime() + 10 * 24 * 60 * 60 * 1000),
        notes: 'Issued invoice; buyer transfer currently disputed.',
        submittedAt: new Date(now.getTime() - 5 * 24 * 60 * 60 * 1000),
      },
      {
        id: DEMO_VENDOR_IDS.INVOICE_4_ID,
        invoiceNumber: 'INV-DEMO-2026-0004',
        orderId: DEMO_VENDOR_IDS.ORDER_4_ID,
        status: VendorInvoiceStatus.SUBMITTED,
        subtotalMinor: 60000,
        totalMinor: 60000,
        invoiceDate: new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000),
        dueDate: new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000),
        notes: 'Partial deposit confirmed; balance pending cash verification.',
        submittedAt: new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000),
      },
      {
        id: DEMO_VENDOR_IDS.INVOICE_5_ID,
        invoiceNumber: 'INV-DEMO-2026-0005',
        orderId: DEMO_VENDOR_IDS.ORDER_5_ID,
        status: VendorInvoiceStatus.DRAFT,
        subtotalMinor: 12000,
        totalMinor: 12000,
        invoiceDate: now,
        dueDate: new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000),
        notes: 'Draft invoice ready for review and submission.',
        submittedAt: null,
      },
    ];

    for (const inv of demoInvoices) {
      await tx.vendorInvoice.upsert({
        where: { id: inv.id },
        update: {
          invoiceNumber: inv.invoiceNumber,
          orderId: inv.orderId,
          vendorAccountId: vendorAccount.id,
          buyerOrganizationId: buyerOrganization.id,
          profileId: profile.id,
          status: inv.status,
          currency: 'AUD',
          subtotalMinor: inv.subtotalMinor,
          totalMinor: inv.totalMinor,
          invoiceDate: inv.invoiceDate,
          dueDate: inv.dueDate,
          notes: inv.notes,
          submittedAt: inv.submittedAt,
          submittedByUserId: inv.submittedAt ? user.id : null,
        },
        create: {
          id: inv.id,
          invoiceNumber: inv.invoiceNumber,
          orderId: inv.orderId,
          vendorAccountId: vendorAccount.id,
          buyerOrganizationId: buyerOrganization.id,
          profileId: profile.id,
          status: inv.status,
          currency: 'AUD',
          subtotalMinor: inv.subtotalMinor,
          totalMinor: inv.totalMinor,
          invoiceDate: inv.invoiceDate,
          dueDate: inv.dueDate,
          notes: inv.notes,
          createdByUserId: user.id,
          submittedAt: inv.submittedAt,
          submittedByUserId: inv.submittedAt ? user.id : null,
        },
      });
    }

    await tx.auditLog.create({
      data: {
        actorId: user.id,
        actorType: ActorType.USER,
        action: 'VENDOR_DEMO_SEEDED',
        resourceType: 'VendorAccount',
        resourceId: vendorAccount.id,
        changes: {
          organizationId: organization.id,
          profileId: profile.id,
          locationId: location.id,
          isDemo: true,
        },
      },
    });

    return {
      organization,
      user: {
        id: user.id,
        email: user.email,
        role: user.role,
        accountStatus: user.accountStatus,
        emailVerified: user.emailVerified,
      },
      orgStaff,
      vendorAccount,
      profile,
      category,
      location,
      offerings: [offering1, offering2],
      demoOrdersCount: demoOrders.length,
      demoPaymentsCount: demoPayments.length,
    };
  });

  return {
    ...result,
    generatedOrProvidedPassword: plainPasswordToReport,
  };
}

if (require.main === module) {
  seedDemoVendor()
    .then((res) => {
      console.log('=== Demo Vendor Seed Complete ===');
      console.log(`Organization ID:   ${res.organization.id}`);
      console.log(`User ID:           ${res.user.id}`);
      console.log(`Login Email:       ${res.user.email}`);
      console.log(`User Role:         ${res.user.role} (OrgStaff role: ${res.orgStaff.role})`);
      console.log(`VendorAccount ID:  ${res.vendorAccount.id} (${res.vendorAccount.status})`);
      console.log(`VendorProfile ID:  ${res.profile.id} (${res.profile.slug})`);
      console.log(`VendorLocation ID: ${res.location.id}`);
      console.log(`Offerings:         ${res.offerings.map((o) => o.id).join(', ')}`);
      if (res.generatedOrProvidedPassword) {
        console.log(`Login Password:    ${res.generatedOrProvidedPassword}`);
      } else {
        console.log('Login Password:    (unchanged from existing demo user)');
      }
      return prisma.$disconnect();
    })
    .catch(async (err) => {
      console.error('Demo Vendor Seed failed:', err);
      await prisma.$disconnect();
      process.exit(1);
    });
}
