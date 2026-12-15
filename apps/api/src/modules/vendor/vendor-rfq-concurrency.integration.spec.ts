import {
  Prisma,
  PrismaClient,
  VendorQuotationStatus,
  VendorRfqStatus,
} from '@prisma/client';
import { randomUUID } from 'crypto';
import { VendorAccessService } from './services/vendor-access.service';
import { VendorRfqService } from './services/vendor-rfq.service';
import { VendorQuotationsService } from './services/vendor-quotations.service';
import { VendorOrdersService } from './services/vendor-orders.service';
import { VendorFirstOrderAllowanceService } from './services/vendor-first-order-allowance.service';
import { VendorStockReservationService } from './services/vendor-stock-reservation.service';
import { BuyerRfqBranchGuard } from './guards/buyer-rfq-branch.guard';
import { BuyerFinancialBranchGuard, BuyerInvoiceBranchGuard, BuyerMessagingBranchGuard } from './guards/buyer-adjacent-branch.guard';
import { VendorConversationAccessService } from './services/vendor-conversation-access.service';
import { VendorInvoicesService } from './services/vendor-invoices.service';
import { VendorMessagingService } from './services/vendor-messaging.service';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import * as webpush from 'web-push';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsController } from '../notifications/notifications.controller';
import { NotificationsService } from '../notifications/notifications.service';
import { ProcurementNotificationAccess } from '../notifications/procurement-notification-access';
import { notificationVisibilitySql } from '../notifications/notification-visibility-sql';
import { ProcurementNotificationDiagnostics } from '../notifications/procurement-notification-diagnostics';
import { VendorReviewsService } from './services/vendor-reviews.service';
import { VendorPaymentsService } from './services/vendor-payments.service';
import { BuyerAccessService } from '../buyer/services/buyer-access.service';
import { BuyerPaymentsReviewsController } from './controllers/buyer-payments-reviews.controller';

jest.mock('web-push', () => ({ setVapidDetails: jest.fn(), sendNotification: jest.fn().mockResolvedValue({}) }));

// Only the repository's explicit disposable PostgreSQL target is permitted.
const integration = process.env.JESMOND_E2E_DATABASE_URL
  ? describe
  : describe.skip;
integration('RFQ transaction concurrency (disposable PostgreSQL)', () => {
  let prisma: PrismaClient;
  let rfqs: VendorRfqService;
  let quotes: VendorQuotationsService;
  let orders: VendorOrdersService;
  let buyer: any,
    vendor: any,
    accountId: string,
    rfqId: string,
    itemId: string,
    recipientId: string;
  let buyerBranchId: string, otherBranchId: string, vendorLocationId: string;
  const notifications = {
    notifyOrganizationAdmins: jest.fn().mockResolvedValue(undefined),
  } as any;
  beforeAll(async () => {
    const {
      configureDisposableTestDatabase,
    } = require('../../../scripts/disposable-test-database.cjs');
    configureDisposableTestDatabase(process.env);
    prisma = new PrismaClient();
    await prisma.$connect();
    const access = new VendorAccessService(prisma as any);
    rfqs = new VendorRfqService(
      prisma as any,
      {} as any,
      access,
      notifications,
    );
    orders = new VendorOrdersService(
      prisma as any,
      access,
      new VendorFirstOrderAllowanceService(prisma as any),
      new VendorStockReservationService(),
      notifications,
    );
    quotes = new VendorQuotationsService(
      prisma as any,
      access,
      rfqs,
      orders,
      notifications,
    );
  });
  afterAll(async () => {
    await prisma?.$disconnect();
  });
  beforeEach(async () => {
    const key = randomUUID();
    const [bo, vo] = await Promise.all([
      prisma.organization.create({
        data: { name: 'Buyer', type: 'RETAIL', status: 'VERIFIED' },
      }),
      prisma.organization.create({
        data: { name: 'Vendor', type: 'RETAIL', status: 'VERIFIED' },
      }),
    ]);
    const [bu, vu] = await Promise.all([
      prisma.user.create({
        data: {
          email: `b-${key}@test.invalid`,
          password: 'test',
          firstName: 'B',
          lastName: 'Test',
        },
      }),
      prisma.user.create({
        data: {
          email: `v-${key}@test.invalid`,
          password: 'test',
          firstName: 'V',
          lastName: 'Test',
        },
      }),
    ]);
    buyer = {
      id: bu.id,
      email: bu.email,
      role: 'ORG_STAFF',
      organizationId: bo.id,
      orgRole: 'ADMIN',
      permissions: ['*'],
    };
    vendor = {
      id: vu.id,
      email: vu.email,
      role: 'ORG_STAFF',
      organizationId: vo.id,
      orgRole: 'ADMIN',
      permissions: ['*'],
    };
    const [buyerBranch, otherBranch] = await Promise.all([
      prisma.retailBranch.create({ data: { name: 'Buyer branch', organizationId: bo.id } }),
      prisma.retailBranch.create({ data: { name: 'Other branch', organizationId: bo.id } }),
    ]);
    buyerBranchId = buyerBranch.id; otherBranchId = otherBranch.id;
    await prisma.orgStaff.create({ data: { userId: bu.id, organizationId: bo.id, role: 'ORG_STAFF', permissions: ['buyer.orders.create', 'buyer.marketplace.view'], retailBranchId: buyerBranchId } });
    const account = await prisma.vendorAccount.create({
      data: { organizationId: vo.id, status: 'APPROVED' },
    });
    accountId = account.id;
    const profile = await prisma.vendorBusinessProfile.create({
      data: {
        vendorAccountId: accountId,
        name: 'Supplier',
        slug: `supplier-${key}`,
        fulfilmentOptions: [],
      },
    });
    vendorLocationId = (await prisma.vendorLocation.create({ data: { profileId: profile.id, name: 'Vendor warehouse', address: 'Test address' } })).id;
    const rfq = await prisma.vendorRfq.create({
      data: {
        rfqNumber: `RFQ-${key}`,
        buyerOrganizationId: bo.id,
        buyerBranchId,
        title: 'Supply',
        status: 'OPEN',
        createdByUserId: bu.id,
        items: { create: { title: 'Beans', quantity: 3 } },
        recipients: {
          create: {
            vendorAccountId: accountId,
            profileId: profile.id,
            locationId: vendorLocationId,
            status: 'ACCEPTED_TO_QUOTE',
          },
        },
      },
      include: { items: true, recipients: true },
    });
    rfqId = rfq.id;
    itemId = rfq.items[0].id;
    recipientId = rfq.recipients[0].id;
  });
  const payload = () => ({
    validUntil: new Date(Date.now() + 86400000).toISOString(),
    items: [
      {
        rfqItemId: itemId,
        isCustomItem: true,
        itemName: 'Beans',
        quantity: 3,
        unitPriceMinor: 125,
      },
    ],
  });
  async function race(a: () => Promise<any>, b: () => Promise<any>) {
    let unlock!: () => void;
    let locked!: () => void;
    const ready = new Promise<void>((r) => {
      locked = r;
    });
    const gate = new Promise<void>((r) => {
      unlock = r;
    });
    const blocker = prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM "VendorRfq" WHERE id = ${rfqId} FOR UPDATE`;
        locked();
        await gate;
      },
      { timeout: 15000 },
    );
    await ready;
    const first = a();
    const second = b();
    await new Promise((r) => setTimeout(r, 100));
    unlock();
    const results = await Promise.allSettled([first, second]);
    await blocker;
    return results;
  }
  it('enforces stored buyer branch for creation, review and award and preserves vendor location', async () => {
    const guard = new BuyerRfqBranchGuard(prisma as any);
    const context = { userId: buyer.id, organizationId: buyer.organizationId, orgRole: 'ORG_STAFF', permissions: ['buyer.orders.create'], branchIds: [] } as any;
    const req: any = { method: 'POST', params: {}, body: { buyerBranchId }, buyerContext: context };
    const execution: any = { switchToHttp: () => ({ getRequest: () => req }) };
    await expect(guard.canActivate(execution)).resolves.toBe(true);
    const created = await rfqs.createRfq(buyer, { title: 'Assigned branch request', buyerBranchId });
    expect(created.buyerBranchId).toBe(buyerBranchId);
    req.params = { rfqId }; req.method = 'GET';
    await expect(guard.canActivate(execution)).resolves.toBe(true);
    req.params = {}; req.method = 'POST'; req.body = { buyerBranchId: otherBranchId };
    await expect(guard.canActivate(execution)).rejects.toThrow();
    await prisma.vendorRfq.update({ where: { id: rfqId }, data: { buyerBranchId: otherBranchId } });
    req.params = { rfqId }; req.body = {}; req.method = 'GET';
    await expect(guard.canActivate(execution)).rejects.toThrow();
    const quote = await quotes.createOrReviseQuotation(vendor, accountId, recipientId, payload());
    await expect(quotes.acceptAndCreateOrder(buyer, rfqId, quote.id, {}, context)).rejects.toThrow();
    await prisma.vendorRfq.update({ where: { id: rfqId }, data: { buyerBranchId } });
    const result = await quotes.acceptAndCreateOrder(buyer, rfqId, quote.id, {}, context);
    expect(result.order.buyerBranchId).toBe(buyerBranchId);
    expect(result.order.locationId).toBe(vendorLocationId);
    expect((await orders.listBuyerOrders(buyer, {}, context)).items.map(o => o.id)).toContain(result.order.id);
    expect((await orders.listBuyerOrders(buyer, {}, { ...context, branchIds: [otherBranchId] })).items.map(o => o.id)).not.toContain(result.order.id);
    const foreignBranch = await prisma.retailBranch.create({ data: { name: 'Foreign', organizationId: vendor.organizationId } });
    await expect(prisma.vendorRfq.update({ where: { id: created.id }, data: { buyerBranchId: foreignBranch.id } })).rejects.toThrow();
  });
  it('denies unassigned staff and preserves legacy null for administrator awards', async () => {
    await prisma.orgStaff.update({ where: { userId_organizationId: { userId: buyer.id, organizationId: buyer.organizationId } }, data: { retailBranchId: null } });
    await prisma.vendorRfq.update({ where: { id: rfqId }, data: { buyerBranchId: null } });
    const guard = new BuyerRfqBranchGuard(prisma as any);
    const context = { userId: buyer.id, organizationId: buyer.organizationId, orgRole: 'ORG_STAFF', permissions: [], branchIds: [] } as any;
    const req: any = { method: 'GET', params: { rfqId }, body: {}, buyerContext: context };
    const execution: any = { switchToHttp: () => ({ getRequest: () => req }) };
    await expect(guard.canActivate(execution)).rejects.toThrow();
    const originalOrganization = context.organizationId;
    context.organizationId = vendor.organizationId;
    await expect(guard.canActivate(execution)).rejects.toThrow();
    context.organizationId = originalOrganization;
    req.params = {}; req.method = 'POST'; req.body = { buyerBranchId };
    await expect(guard.canActivate(execution)).rejects.toThrow();
    context.orgRole = 'ADMIN'; req.params = { rfqId }; req.method = 'GET';
    await expect(guard.canActivate(execution)).resolves.toBe(true);
    const quote = await quotes.createOrReviseQuotation(vendor, accountId, recipientId, payload());
    const result = await quotes.acceptAndCreateOrder(buyer, rfqId, quote.id, {}, context);
    expect(result.order.buyerBranchId).toBeNull();
    const assigned = await orders.assignBuyerBranch(buyer, result.order.id, buyerBranchId);
    expect(assigned.buyerBranchId).toBe(buyerBranchId);
    expect((await prisma.vendorRfq.findUniqueOrThrow({ where: { id: rfqId } })).buyerBranchId).toBeNull();
    expect(await prisma.auditLog.count({ where: { resourceId: result.order.id, action: 'vendor.order.buyer_branch_assigned' } })).toBe(1);
  });
  it('explicitly assigns an unawarded legacy RFQ and audits the change without bulk backfill', async () => {
    await prisma.vendorRfq.update({ where: { id: rfqId }, data: { buyerBranchId: null } });
    const assigned = await rfqs.assignBuyerBranch(buyer, rfqId, buyerBranchId);
    expect(assigned.buyerBranchId).toBe(buyerBranchId);
    expect(await prisma.auditLog.count({ where: { resourceId: rfqId, action: 'vendor.rfq.buyer_branch_assigned' } })).toBe(1);
    await expect(rfqs.assignBuyerBranch(buyer, rfqId, otherBranchId)).rejects.toThrow();
  });
  it('enforces current buyer membership for payments, invoice downloads and order messages while retaining vendor access', async () => {
    const quote = await quotes.createOrReviseQuotation(vendor, accountId, recipientId, payload());
    const buyerCtx = { userId: buyer.id, organizationId: buyer.organizationId, orgRole: 'ADMIN', permissions: ['*'], branchIds: [] } as any;
    const { order } = await quotes.acceptAndCreateOrder(buyer, rfqId, quote.id, {}, buyerCtx);
    const payment = await prisma.vendorOrderPayment.create({ data: { orderId: order.id, buyerOrganizationId: buyer.organizationId, vendorAccountId: accountId, amountMinor: 100, currency: 'AUD', paymentMethod: 'CASH', paidAt: new Date(), recordedByUserId: buyer.id } });
    const invoice = await prisma.vendorInvoice.create({ data: { invoiceNumber: `INV-${randomUUID()}`, orderId: order.id, buyerOrganizationId: buyer.organizationId, vendorAccountId: accountId, profileId: order.profileId, status: 'SUBMITTED', currency: 'AUD', subtotalMinor: 375, totalMinor: 375, dueDate: new Date(Date.now() + 86400000), createdByUserId: vendor.id } });
    const conversation = await prisma.vendorConversation.create({ data: { contextType: 'ORDER', buyerOrganizationId: buyer.organizationId, vendorAccountId: accountId, profileId: order.profileId, locationId: vendorLocationId, orderId: order.id } });
    const message = await prisma.vendorMessage.create({ data: { conversationId: conversation.id, senderUserId: vendor.id, senderOrganizationId: vendor.organizationId, body: 'Document', attachments: { create: { fileName: 'spec.pdf', storageKey: 'test-key', mimeType: 'application/pdf', sizeBytes: 100 } } }, include: { attachments: true } });
    const storage = { getSignedDownloadUrl: jest.fn().mockResolvedValue('https://example.invalid/signed') };
    const accessService = new VendorConversationAccessService(prisma as any, new VendorAccessService(prisma as any));
    const messagingService = new VendorMessagingService(prisma as any, storage as any, new VendorAccessService(prisma as any), accessService, notifications);
    const financial = new BuyerFinancialBranchGuard(prisma as any); const invoices = new BuyerInvoiceBranchGuard(prisma as any); const messaging = new BuyerMessagingBranchGuard(prisma as any);
    const req: any = { user: buyer, params: { orderId: order.id }, body: {}, method: 'GET' }; const ctx: any = { switchToHttp: () => ({ getRequest: () => req }) };
    await expect(financial.canActivate(ctx)).resolves.toBe(true);
    req.params = { paymentId: payment.id }; req.method = 'POST'; await expect(financial.canActivate(ctx)).resolves.toBe(true);
    req.params = { id: invoice.id }; req.method = 'GET'; await expect(invoices.canActivate(ctx)).resolves.toBe(true);
    const invoiceService = new VendorInvoicesService(prisma as any);
    expect((await invoiceService.listBuyerInvoices(buyer, req.buyerBranchScope)).items.map(item => item.id)).toContain(invoice.id);
    req.params = { id: conversation.id }; req.method = 'POST'; await expect(messaging.canActivate(ctx)).resolves.toBe(true);
    await expect(messagingService.getAttachmentDownloadUrl(buyer, conversation.id, message.attachments[0].id)).resolves.toMatchObject({ fileName: 'spec.pdf' });
    await prisma.orgStaff.update({ where: { userId_organizationId: { userId: buyer.id, organizationId: buyer.organizationId } }, data: { retailBranchId: otherBranchId } });
    req.params = { paymentId: payment.id }; await expect(financial.canActivate(ctx)).rejects.toThrow();
    req.params = { id: invoice.id }; await expect(invoices.canActivate(ctx)).rejects.toThrow();
    expect((await invoiceService.listBuyerInvoices(buyer, { organizationId: buyer.organizationId, admin: false, branchIds: [otherBranchId] })).items.map(item => item.id)).not.toContain(invoice.id);
    req.params = { id: conversation.id }; await expect(messaging.canActivate(ctx)).rejects.toThrow();
    await expect(messagingService.getAttachmentDownloadUrl(buyer, conversation.id, message.attachments[0].id)).rejects.toThrow();
    await expect(messagingService.sendMessage(buyer, conversation.id, { body: 'Forbidden' }, [])).rejects.toThrow();
    expect(storage.getSignedDownloadUrl).toHaveBeenCalledTimes(1);
    await prisma.orgStaff.update({ where: { userId_organizationId: { userId: buyer.id, organizationId: buyer.organizationId } }, data: { retailBranchId: null } });
    await expect(messaging.canActivate(ctx)).rejects.toThrow(); req.params = { id: invoice.id }; await expect(invoices.canActivate(ctx)).rejects.toThrow();
    await prisma.orgStaff.update({ where: { userId_organizationId: { userId: buyer.id, organizationId: buyer.organizationId } }, data: { role: 'ADMIN' } });
    await expect(invoices.canActivate(ctx)).resolves.toBe(true);
    await prisma.orgStaff.create({ data: { userId: vendor.id, organizationId: vendor.organizationId, role: 'ADMIN', permissions: [] } });
    const access = new VendorConversationAccessService(prisma as any, new VendorAccessService(prisma as any));
    await expect(access.assertCanAccessConversation(conversation.id, vendor)).resolves.toMatchObject({ callerSide: 'VENDOR' });
    await prisma.vendorOrder.update({ where: { id: order.id }, data: { buyerBranchId: null } });
    await prisma.orgStaff.update({ where: { userId_organizationId: { userId: buyer.id, organizationId: buyer.organizationId } }, data: { role: 'ORG_STAFF', retailBranchId: buyerBranchId } });
    req.params = { paymentId: payment.id }; await expect(financial.canActivate(ctx)).rejects.toThrow();
  });
  it('filters procurement notifications before HTTP pagination and rechecks push handoff after membership changes', async () => {
    const quote = await quotes.createOrReviseQuotation(vendor, accountId, recipientId, payload());
    const buyerCtx = { userId: buyer.id, organizationId: buyer.organizationId, orgRole: 'ADMIN', permissions: ['*'], branchIds: [] } as any;
    const { order } = await quotes.acceptAndCreateOrder(buyer, rfqId, quote.id, {}, buyerCtx);
    const makeOrder = (branchId: string | null) => prisma.vendorOrder.create({ data: { orderNumber: `O-${randomUUID()}`, buyerOrganizationId: buyer.organizationId, buyerBranchId: branchId, vendorAccountId: accountId, profileId: order.profileId, subtotalMinor: 100, totalMinor: 100, createdByUserId: buyer.id } });
    const [otherOrder, legacyOrder] = await Promise.all([makeOrder(otherBranchId), makeOrder(null)]);
    const makeNotice = (orderId: string, title: string) => prisma.notification.create({ data: { recipientId: buyer.id, organizationId: buyer.organizationId, type: 'VENDOR_ORDER_ACCEPTED', title, body: title, metadata: { orderId } } });
    const own = await makeNotice(order.id, 'Own branch'); const other = await makeNotice(otherOrder.id, 'Other branch'); await makeNotice(legacyOrder.id, 'Legacy branchless');
    await prisma.notification.create({ data: { recipientId: buyer.id, organizationId: buyer.organizationId, type: 'SYSTEM_TEST', title: 'Ordinary', body: 'Ordinary' } });
    let activeUser = buyer;
    const module = await Test.createTestingModule({ controllers: [NotificationsController], providers: [NotificationsService, { provide: PrismaService, useValue: prisma }] }).overrideGuard(JwtAuthGuard).useValue({ canActivate: (ctx: any) => { ctx.switchToHttp().getRequest().user = activeUser; return true; } }).compile();
    const app = module.createNestApplication(); await app.init();
    try {
      const first = await request(app.getHttpServer()).get('/notifications?limit=1&page=1').expect(200);
      const second = await request(app.getHttpServer()).get('/notifications?limit=1&page=2').expect(200);
      expect(first.body.meta.total).toBe(2); expect(second.body.meta.total).toBe(2);
      expect([first.body.data[0].title, second.body.data[0].title].sort()).toEqual(['Ordinary', 'Own branch']);
      expect((await request(app.getHttpServer()).get('/notifications/unread-count').expect(200)).body.count).toBe(2);
      await request(app.getHttpServer()).patch(`/notifications/${other.id}/read`).expect(404);
      await prisma.orgStaff.update({ where: { userId_organizationId: { userId: buyer.id, organizationId: buyer.organizationId } }, data: { retailBranchId: otherBranchId } });
      await request(app.getHttpServer()).patch(`/notifications/${own.id}/read`).expect(404);
      await request(app.getHttpServer()).patch(`/notifications/${other.id}/read`).expect(200);
      const service = module.get(NotificationsService);
      await prisma.pushSubscription.create({ data: { userId: buyer.id, endpoint: `https://example.invalid/${randomUUID()}`, p256dh: 'test', auth: 'test' } });
      const previous = [process.env.VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY, process.env.VAPID_SUBJECT];
      process.env.VAPID_PUBLIC_KEY = 'test'; process.env.VAPID_PRIVATE_KEY = 'test'; process.env.VAPID_SUBJECT = 'mailto:test@example.invalid';
      try {
        (webpush.sendNotification as jest.Mock).mockClear();
        await (service as any).sendPushNotification(buyer.id, own);
        expect(webpush.sendNotification).not.toHaveBeenCalled();
        await prisma.orgStaff.update({ where: { userId_organizationId: { userId: buyer.id, organizationId: buyer.organizationId } }, data: { retailBranchId: buyerBranchId } });
        await (service as any).sendPushNotification(buyer.id, own);
        expect(webpush.sendNotification).toHaveBeenCalledTimes(1);
        await prisma.orgStaff.update({ where: { userId_organizationId: { userId: buyer.id, organizationId: buyer.organizationId } }, data: { retailBranchId: null } });
        await (service as any).sendPushNotification(buyer.id, own);
        expect(webpush.sendNotification).toHaveBeenCalledTimes(1);
        expect((await request(app.getHttpServer()).get('/notifications/unread-count').expect(200)).body.count).toBe(1);
        expect((await request(app.getHttpServer()).patch('/notifications/read-all').expect(200)).body.markedCount).toBe(1);
        expect((await prisma.notification.findUniqueOrThrow({ where: { id: own.id } })).isRead).toBe(false);
        await prisma.orgStaff.update({ where: { userId_organizationId: { userId: buyer.id, organizationId: buyer.organizationId } }, data: { role: 'ADMIN' } });
        expect((await request(app.getHttpServer()).get('/notifications').expect(200)).body.meta.total).toBe(4);
        await prisma.orgStaff.create({ data: { userId: vendor.id, organizationId: vendor.organizationId, role: 'ADMIN', permissions: [] } });
        await prisma.notification.create({ data: { recipientId: vendor.id, organizationId: vendor.organizationId, type: 'VENDOR_ORDER_CREATED', title: 'Supplier order', body: 'Order received', metadata: { orderId: order.id } } });
        activeUser = vendor;
        expect((await request(app.getHttpServer()).get('/notifications').expect(200)).body.meta.total).toBe(1);
      } finally { ['VAPID_PUBLIC_KEY','VAPID_PRIVATE_KEY','VAPID_SUBJECT'].forEach((key, i) => { if (previous[i] === undefined) delete process.env[key]; else process.env[key] = previous[i]; }); }
    } finally { await app.close(); }
  });
  it('serializes approved review listings without exposing the internal order ID', async () => {
    const quote = await quotes.createOrReviseQuotation(vendor, accountId, recipientId, payload());
    const buyerCtx = { userId: buyer.id, organizationId: buyer.organizationId, orgRole: 'ADMIN', permissions: ['*'], branchIds: [] } as any;
    const { order } = await quotes.acceptAndCreateOrder(buyer, rfqId, quote.id, {}, buyerCtx);
    const second = await prisma.vendorOrder.create({ data: { orderNumber: `O-${randomUUID()}`, buyerOrganizationId: buyer.organizationId, buyerBranchId, vendorAccountId: accountId, profileId: order.profileId, subtotalMinor: 100, totalMinor: 100, createdByUserId: buyer.id } });
    const reviewData = { buyerOrganizationId: buyer.organizationId, vendorAccountId: accountId, vendorProfileId: order.profileId, qualityRating: 5, punctualityRating: 4, communicationRating: 5, overallRating: 5, comment: 'Great supplier', submittedByUserId: buyer.id };
    const approved = await prisma.vendorReview.create({ data: { ...reviewData, orderId: order.id, moderationStatus: 'APPROVED' } });
    await prisma.vendorReview.create({ data: { ...reviewData, orderId: second.id, moderationStatus: 'PENDING_MODERATION', comment: 'Private pending review' } });
    await prisma.vendorReviewResponse.create({ data: { reviewId: approved.id, vendorAccountId: accountId, responseText: 'Thank you', respondedByUserId: vendor.id } });
    const reviews = new VendorReviewsService(prisma as any, new VendorAccessService(prisma as any), notifications);
    const module = await Test.createTestingModule({ controllers: [BuyerPaymentsReviewsController], providers: [BuyerAccessService, BuyerFinancialBranchGuard, { provide: PrismaService, useValue: prisma }, { provide: VendorReviewsService, useValue: reviews }, { provide: VendorPaymentsService, useValue: {} }] }).overrideGuard(JwtAuthGuard).useValue({ canActivate: (ctx: any) => { ctx.switchToHttp().getRequest().user = buyer; return true; } }).compile();
    const app = module.createNestApplication(); await app.init();
    try {
      const response = await request(app.getHttpServer()).get(`/buyer/vendor/vendors/${accountId}/reviews`).expect(200);
      expect(response.body.items).toHaveLength(1);
      expect(response.body.items[0]).toMatchObject({ comment: 'Great supplier', response: { responseText: 'Thank you' } });
      expect(JSON.stringify(response.body)).not.toContain(order.id);
      expect(JSON.stringify(response.body)).not.toContain(second.id);
      expect(JSON.stringify(response.body)).not.toContain('Private pending review');
    } finally { await app.close(); }
  });
  it('resolves payment, invoice, review, quotation, RFQ and message notification linkage against current membership', async () => {
    const quote = await quotes.createOrReviseQuotation(vendor, accountId, recipientId, payload());
    const buyerCtx = { userId: buyer.id, organizationId: buyer.organizationId, orgRole: 'ADMIN', permissions: ['*'], branchIds: [] } as any;
    const { order } = await quotes.acceptAndCreateOrder(buyer, rfqId, quote.id, {}, buyerCtx);
    const payment = await prisma.vendorOrderPayment.create({ data: { orderId: order.id, buyerOrganizationId: buyer.organizationId, vendorAccountId: accountId, amountMinor: 100, currency: 'AUD', paymentMethod: 'CASH', paidAt: new Date(), recordedByUserId: buyer.id } });
    const invoice = await prisma.vendorInvoice.create({ data: { invoiceNumber: `INV-${randomUUID()}`, orderId: order.id, buyerOrganizationId: buyer.organizationId, vendorAccountId: accountId, profileId: order.profileId, status: 'SUBMITTED', currency: 'AUD', subtotalMinor: 375, totalMinor: 375, dueDate: new Date(Date.now() + 86400000), createdByUserId: vendor.id } });
    const review = await prisma.vendorReview.create({ data: { orderId: order.id, buyerOrganizationId: buyer.organizationId, vendorAccountId: accountId, vendorProfileId: order.profileId, qualityRating: 5, punctualityRating: 5, communicationRating: 5, overallRating: 5, submittedByUserId: buyer.id } });
    const response = await prisma.vendorReviewResponse.create({ data: { reviewId: review.id, vendorAccountId: accountId, responseText: 'Thank you', respondedByUserId: vendor.id } });
    const refund = await prisma.vendorOrderRefundRecord.create({ data: { orderId: order.id, buyerOrganizationId: buyer.organizationId, vendorAccountId: accountId, amountMinor: 50, currency: 'AUD', refundMethod: 'CASH', refundedAt: new Date(), recordedByUserId: vendor.id } });
    const conversation = await prisma.vendorConversation.create({ data: { contextType: 'ORDER', buyerOrganizationId: buyer.organizationId, vendorAccountId: accountId, profileId: order.profileId, orderId: order.id } });
    const access = new ProcurementNotificationAccess(prisma as any);
    const examples = [
      ['VENDOR_PAYMENT_CONFIRMED', { paymentId: payment.id }],
      ['VENDOR_DIRECT_PAYMENT_RECORDED', { paymentId: payment.id }],
      ['VENDOR_ORDER_ACCEPTED', { orderId: order.id }],
      ['VENDOR_INVOICE_PAID', { invoiceId: invoice.id }],
      ['VENDOR_REFUND_RECORDED', { refundId: refund.id }],
      ['VENDOR_REVIEW_MODERATED', { reviewId: review.id }],
      ['VENDOR_REVIEW_RESPONSE', { reviewId: review.id, responseId: response.id }],
      ['VENDOR_QUOTATION_SUBMITTED', { quotationId: quote.id }],
      ['VENDOR_RFQ_PARTICIPATION_ACCEPTED', { recipientId, rfqId }],
      ['VENDOR_MESSAGE_RECEIVED', { conversationId: conversation.id }],
    ] as const;
    for (const [type, metadata] of examples) await expect(access.canRead({ id: randomUUID(), recipientId: buyer.id, organizationId: buyer.organizationId, type, metadata })).resolves.toBe(true);
    const notices = await Promise.all(examples.map(([type, metadata]) => prisma.notification.create({ data: { recipientId: buyer.id, organizationId: buyer.organizationId, type, metadata, title: 'Test', body: 'Test' } })));
    notices.push(await prisma.notification.create({ data: { recipientId: buyer.id, organizationId: buyer.organizationId, type: 'VENDOR_ORDER_ACCEPTED', metadata: { orderId: 'missing' }, title: 'Missing', body: 'Missing' } }));
    notices.push(await prisma.notification.create({ data: { recipientId: buyer.id, organizationId: buyer.organizationId, type: 'VENDOR_ORDER_ACCEPTED', metadata: { orderId: order.id, rfqId: randomUUID() }, title: 'Conflicting', body: 'Conflicting' } }));
    notices.push(await prisma.notification.create({ data: { recipientId: buyer.id, organizationId: buyer.organizationId, type: 'SYSTEM_TEST', title: 'General', body: 'General' } }));
    const general = await prisma.vendorConversation.create({ data: { contextType: 'GENERAL', buyerOrganizationId: buyer.organizationId, vendorAccountId: accountId, profileId: order.profileId } });
    const message = await prisma.vendorMessage.create({ data: { conversationId: general.id, senderUserId: vendor.id, senderOrganizationId: vendor.organizationId, body: 'Hello' } });
    notices.push(await prisma.notification.create({ data: { recipientId: buyer.id, organizationId: buyer.organizationId, type: 'VENDOR_MESSAGE_RECEIVED', metadata: { conversationId: general.id, messageId: message.id, orderId: '' }, title: 'General conversation', body: 'General' } }));
    notices.push(await prisma.notification.create({ data: { recipientId: buyer.id, organizationId: buyer.organizationId, type: 'VENDOR_MESSAGE_RECEIVED', metadata: { conversationId: general.id, messageId: randomUUID() }, title: 'Missing message', body: 'Missing' } }));
    const branchless = await prisma.vendorOrder.create({ data: { orderNumber: `L-${randomUUID()}`, buyerOrganizationId: buyer.organizationId, vendorAccountId: accountId, profileId: order.profileId, subtotalMinor: 100, totalMinor: 100, createdByUserId: buyer.id } });
    const otherOrder = await prisma.vendorOrder.create({ data: { orderNumber: `X-${randomUUID()}`, buyerOrganizationId: buyer.organizationId, buyerBranchId: otherBranchId, vendorAccountId: accountId, profileId: order.profileId, subtotalMinor: 100, totalMinor: 100, createdByUserId: buyer.id } });
    const deletedOrder = await prisma.vendorOrder.create({ data: { orderNumber: `D-${randomUUID()}`, buyerOrganizationId: buyer.organizationId, buyerBranchId, vendorAccountId: accountId, profileId: order.profileId, subtotalMinor: 100, totalMinor: 100, createdByUserId: buyer.id } });
    await prisma.vendorOrder.delete({ where: { id: deletedOrder.id } });
    for (const [type, metadata] of [
      ['VENDOR_ORDER_ACCEPTED', { orderId: branchless.id }],
      ['VENDOR_ORDER_ACCEPTED', { orderId: otherOrder.id }],
      ['VENDOR_ORDER_ACCEPTED', { orderId: deletedOrder.id }],
      ['VENDOR_ORDER_ACCEPTED', {}],
      ['VENDOR_ORDER_ACCEPTED', { orderId: 42 }],
      ['VENDOR_ORDER_ACCEPTED', { orderId: '' }],
      ['VENDOR_PAYMENT_CONFIRMED', { paymentId: payment.id, orderId: otherOrder.id }],
      ['VENDOR_INVOICE_PAID', { invoiceId: randomUUID() }],
      ['VENDOR_MESSAGE_RECEIVED', { conversationId: conversation.id, messageId: message.id }],
      ['VENDOR_REVIEW_RESPONSE', { reviewId: randomUUID(), responseId: response.id }],
      ['VENDOR_RFQ_PARTICIPATION_ACCEPTED', { recipientId: randomUUID() }],
    ] as Array<[string, Prisma.InputJsonValue]>) notices.push(await prisma.notification.create({ data: { recipientId: buyer.id, organizationId: buyer.organizationId, type, metadata, title: 'Parity', body: 'Parity' } }));
    for (const metadata of [[], 'legacy-string', 1] as Prisma.InputJsonValue[]) notices.push(await prisma.notification.create({ data: { recipientId: buyer.id, organizationId: buyer.organizationId, type: 'VENDOR_ORDER_ACCEPTED', metadata, title: 'Legacy', body: 'Legacy' } }));
    const eventCases: Array<[string, boolean]> = [
      ...['ORDER_', 'PAYMENT_', 'DIRECT_PAYMENT_', 'INVOICE_', 'REFUND_', 'REVIEW_', 'RFQ_', 'QUOTATION_', 'MESSAGE_'].map(prefix => [`VENDOR_${prefix}TEST`, false] as [string, boolean]),
      ['VENDOR_ORDERS_TEST', true], ['VENDOR_RFQ', true], ['vendor_order_TEST', true],
      ['SYSTEM_TEST', true], ['VENDOR_SUBSCRIPTION_TEST', true],
    ];
    for (const [type, expected] of eventCases) {
      const n = await prisma.notification.create({ data: { recipientId: buyer.id, organizationId: buyer.organizationId, type, metadata: {}, title: 'Event matrix', body: 'Event matrix' } });
      notices.push(n);
      expect(await access.canRead(n)).toBe(expected);
    }
    notices.push(await prisma.notification.create({ data: { recipientId: buyer.id, organizationId: null, type: 'VENDOR_ORDER_ACCEPTED', metadata: { orderId: order.id }, title: 'Missing organization', body: 'Missing' } }));
    await prisma.orgStaff.create({ data: { userId: vendor.id, organizationId: vendor.organizationId, role: 'ADMIN', permissions: [] } });
    notices.push(await prisma.notification.create({ data: { recipientId: vendor.id, organizationId: vendor.organizationId, type: 'VENDOR_ORDER_CREATED', metadata: { orderId: order.id }, title: 'Supplier', body: 'Supplier' } }));
    const compare = async () => {
      const sqlVisible = await prisma.$queryRaw<Array<{ id: string }>>`SELECT n.id FROM "Notification" n WHERE n.id IN (${Prisma.join(notices.map(n => n.id))}) AND ${notificationVisibilitySql()}`;
      const visibleIds = new Set(sqlVisible.map(row => row.id));
      for (const notice of notices) expect(visibleIds.has(notice.id)).toBe(await access.canRead(notice));
    };
    await compare();
    const diagnosis = await new ProcurementNotificationDiagnostics(prisma as any).inspect(buyer.id, buyer.organizationId);
    expect(diagnosis.missing).toBeGreaterThan(0);
    expect(diagnosis.inconsistent).toBeGreaterThan(0);
    await prisma.notification.createMany({ data: Array.from({ length: 101 }, (_, i) => ({ recipientId: buyer.id, organizationId: buyer.organizationId, type: 'SYSTEM_TEST', title: 'Cursor', body: 'Cursor', createdAt: new Date(Date.now() + i * 1000) })) });
    const diagnostics = new ProcurementNotificationDiagnostics(prisma as any);
    const batch = await diagnostics.inspect(buyer.id, buyer.organizationId);
    expect(batch.examined).toBe(100);
    expect(batch.cursor).toBeDefined();
    const nextBatch = await diagnostics.inspect(buyer.id, buyer.organizationId, batch.cursor);
    expect(nextBatch.examined).toBeGreaterThan(0);
    await prisma.orgStaff.update({ where: { userId_organizationId: { userId: buyer.id, organizationId: buyer.organizationId } }, data: { retailBranchId: otherBranchId } });
    for (const [type, metadata] of examples) await expect(access.canRead({ id: randomUUID(), recipientId: buyer.id, organizationId: buyer.organizationId, type, metadata })).resolves.toBe(false);
    await compare();
    const membership = await prisma.orgStaff.findUniqueOrThrow({ where: { userId_organizationId: { userId: buyer.id, organizationId: buyer.organizationId } } });
    await prisma.orgStaffBranch.create({ data: { staffId: membership.id, branchId: buyerBranchId } });
    await compare();
    await prisma.orgStaffBranch.deleteMany({ where: { staffId: membership.id, branchId: buyerBranchId } });
    await prisma.orgStaff.update({ where: { userId_organizationId: { userId: buyer.id, organizationId: buyer.organizationId } }, data: { retailBranchId: null } });
    await compare();
    await prisma.orgStaff.update({ where: { userId_organizationId: { userId: buyer.id, organizationId: buyer.organizationId } }, data: { role: 'ADMIN' } });
    await compare();
    await prisma.orgStaff.update({ where: { userId_organizationId: { userId: buyer.id, organizationId: buyer.organizationId } }, data: { role: 'ORG_STAFF', permissions: ['*'] } });
    await compare();
    await prisma.orgStaff.update({ where: { userId_organizationId: { userId: buyer.id, organizationId: buyer.organizationId } }, data: { deletedAt: new Date() } });
    await compare();
  });
  it('serializes revision against award and never supersedes an accepted quotation', async () => {
    const original = await quotes.createOrReviseQuotation(
      vendor,
      accountId,
      recipientId,
      payload(),
    );
    const outcomes = await race(
      () => quotes.reviseQuotation(vendor, accountId, original.id, payload()),
      () => quotes.acceptAndCreateOrder(buyer, rfqId, original.id, {}, { userId: buyer.id, organizationId: buyer.organizationId, orgRole: 'ADMIN', permissions: ['*'], branchIds: [] } as any),
    );
    const orders = await prisma.vendorOrder.findMany({
      where: { buyerOrganizationId: buyer.organizationId },
    });
    const all = await prisma.vendorQuotation.findMany({
      where: { rfqId },
      include: { statusHistory: true },
    });
    expect(orders.length).toBeLessThanOrEqual(1);
    if (orders.length) {
      const accepted = all.find((q) => q.id === orders[0].quotationId)!;
      expect(accepted.status).toBe(VendorQuotationStatus.ACCEPTED);
      expect(
        accepted.statusHistory.some(
          (h) => h.newStatus === VendorQuotationStatus.ACCEPTED,
        ),
      ).toBe(true);
    }
    expect(outcomes.some((r) => r.status === 'fulfilled')).toBe(true);
  });
  it('serializes cancellation and submission', async () => {
    await race(
      () =>
        quotes.createOrReviseQuotation(
          vendor,
          accountId,
          recipientId,
          payload(),
        ),
      () => rfqs.cancelRfq(buyer, rfqId, { reason: 'Cancelled' }),
    );
    const rfq = await prisma.vendorRfq.findUniqueOrThrow({
      where: { id: rfqId },
    });
    expect(rfq.status).toBe(VendorRfqStatus.CANCELLED);
    expect(
      await prisma.vendorQuotation.count({
        where: { rfqId, status: { in: ['DRAFT', 'SUBMITTED', 'VIEWED'] } },
      }),
    ).toBe(0);
    expect(
      await prisma.vendorOrder.count({
        where: { buyerOrganizationId: buyer.organizationId },
      }),
    ).toBe(0);
  });
  it('serializes draft submission against withdrawal without reviving a withdrawn quote', async () => {
    const draft = await quotes.createOrReviseQuotation(vendor, accountId, recipientId, { ...payload(), saveAsDraft: true });
    await race(() => quotes.submitDraftQuotation(vendor, accountId, draft.id), () => quotes.withdrawQuotation(vendor, accountId, draft.id, {}));
    const saved = await prisma.vendorQuotation.findUniqueOrThrow({ where: { id: draft.id }, include: { statusHistory: { orderBy: { createdAt: 'asc' } } } });
    expect(saved.status).toBe(VendorQuotationStatus.WITHDRAWN);
    expect(saved.statusHistory.filter(h => h.newStatus === VendorQuotationStatus.WITHDRAWN)).toHaveLength(1);
    expect(await prisma.vendorOrder.count({ where: { quotationId: draft.id } })).toBe(0);
  });

  it('permits exactly one concurrent award and one order', async () => {
    const quote = await quotes.createOrReviseQuotation(
      vendor,
      accountId,
      recipientId,
      payload(),
    );
    const buyerCtx = { userId: buyer.id, organizationId: buyer.organizationId, orgRole: 'ADMIN', permissions: ['*'], branchIds: [] } as any;
    const outcomes = await race(
      () => quotes.acceptAndCreateOrder(buyer, rfqId, quote.id, {}, buyerCtx),
      () => quotes.acceptAndCreateOrder(buyer, rfqId, quote.id, {}, buyerCtx),
    );
    expect(outcomes.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(
      await prisma.vendorOrder.count({ where: { quotationId: quote.id } }),
    ).toBe(1);
    const saved = await prisma.vendorQuotation.findUniqueOrThrow({
      where: { id: quote.id },
      include: { statusHistory: true },
    });
    expect(saved.status).toBe(VendorQuotationStatus.ACCEPTED);
    expect(
      saved.statusHistory.filter(
        (h) => h.newStatus === VendorQuotationStatus.ACCEPTED,
      ),
    ).toHaveLength(1);
  });
});
