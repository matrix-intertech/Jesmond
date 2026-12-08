import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import {
  VendorInvoiceStatus,
  VendorOrderPaymentStatus,
  VendorOrderStatus,
} from '@prisma/client';
import { VendorInvoicesService } from './services/vendor-invoices.service';

describe('VendorInvoicesService', () => {
  const vendorUser = {
    id: 'user-vendor-1',
    email: 'vendor@jesmond.demo',
    role: 'ORG_STAFF',
    organizationId: 'org-vendor-1',
    orgRole: 'ADMIN',
    permissions: ['*'],
  };

  const buyerUser = {
    id: 'user-buyer-1',
    email: 'buyer@jesmond.demo',
    role: 'ORG_STAFF',
    organizationId: 'org-buyer-1',
    orgRole: 'ADMIN',
    permissions: ['*'],
  };

  const vendorAccess: any = {
    assertVendorOrgContext: jest.fn().mockResolvedValue({
      organizationId: 'org-vendor-1',
      vendorAccountId: 'va-1',
    }),
    assertOrgContext: jest.fn().mockImplementation((u: any) => u.organizationId),
  };

  function makePrisma(overrides: Record<string, any> = {}) {
    const base: any = {
      vendorAccount: {
        findUnique: jest.fn().mockResolvedValue({ id: 'va-1' }),
      },
      vendorOrder: {
        findUnique: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
      },
      vendorInvoice: {
        count: jest.fn().mockResolvedValue(0),
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
        findUnique: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
      auditLog: {
        create: jest.fn().mockResolvedValue({ id: 'audit-1' }),
      },
      ...overrides,
    };
    base.$transaction = jest.fn(async (cb: any) => cb(base));
    return base;
  }

  it('creates a DRAFT invoice using server-side VendorOrder amounts and rejects duplicate active invoices', async () => {
    const prisma = makePrisma();
    prisma.vendorOrder.findUnique.mockResolvedValue({
      id: 'ord-1',
      orderNumber: 'VO-2026-0001',
      vendorAccountId: 'va-1',
      buyerOrganizationId: 'org-buyer-1',
      profileId: 'prof-1',
      status: VendorOrderStatus.ACCEPTED,
      currency: 'AUD',
      subtotalMinor: 15000,
      totalMinor: 15000,
    });
    prisma.vendorInvoice.create.mockResolvedValue({
      id: 'inv-1',
      invoiceNumber: 'INV-2026-00001-ABCD',
      orderId: 'ord-1',
      vendorAccountId: 'va-1',
      buyerOrganizationId: 'org-buyer-1',
      profileId: 'prof-1',
      status: VendorInvoiceStatus.DRAFT,
      currency: 'AUD',
      subtotalMinor: 15000,
      totalMinor: 15000,
      invoiceDate: new Date('2026-12-08T00:00:00Z'),
      dueDate: new Date('2026-12-22T23:59:59Z'),
      notes: 'Net 14 days',
      buyerOrganization: { id: 'org-buyer-1', name: 'Buyer Pty Ltd', abn: null },
      profile: { id: 'prof-1', name: 'Vendor Profile' },
      order: {
        id: 'ord-1',
        orderNumber: 'VO-2026-0001',
        status: VendorOrderStatus.ACCEPTED,
        payments: [],
        refunds: [],
      },
    });

    const service = new VendorInvoicesService(prisma);
    const created = await service.createInvoice(vendorUser, {
      orderId: 'ord-1',
      dueDate: '2026-12-22T23:59:59.000Z',
      notes: 'Net 14 days',
    });

    expect(created.totalMinor).toBe(15000);
    expect(created.effectiveStatus).toBe(VendorInvoiceStatus.DRAFT);
    expect(created.balanceDueMinor).toBe(15000);

    // Duplicate check
    prisma.vendorInvoice.findFirst.mockResolvedValueOnce({
      id: 'inv-1',
      invoiceNumber: 'INV-2026-00001-ABCD',
    });
    await expect(
      service.createInvoice(vendorUser, {
        orderId: 'ord-1',
        dueDate: '2026-12-22T23:59:59.000Z',
      }),
    ).rejects.toThrow(ConflictException);
  });

  it('prevents creating an invoice for another vendor order or non-eligible order status', async () => {
    const prisma = makePrisma();
    prisma.vendorOrder.findUnique.mockResolvedValueOnce({
      id: 'ord-foreign',
      vendorAccountId: 'va-other',
      status: VendorOrderStatus.ACCEPTED,
    });

    const service = new VendorInvoicesService(prisma);
    await expect(
      service.createInvoice(vendorUser, {
        orderId: 'ord-foreign',
        dueDate: '2026-12-22T00:00:00.000Z',
      }),
    ).rejects.toThrow(NotFoundException);

    prisma.vendorOrder.findUnique.mockResolvedValueOnce({
      id: 'ord-pending',
      vendorAccountId: 'va-1',
      status: VendorOrderStatus.PENDING_VENDOR_ACCEPTANCE,
    });
    await expect(
      service.createInvoice(vendorUser, {
        orderId: 'ord-pending',
        dueDate: '2026-12-22T00:00:00.000Z',
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('computes payment balances, PARTIALLY_PAID, PAID, and OVERDUE statuses from offline VendorOrderPayments', async () => {
    const prisma = makePrisma();
    const pastDue = new Date(Date.now() - 48 * 60 * 60 * 1000);
    const futureDue = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    prisma.vendorInvoice.findMany.mockResolvedValue([
      {
        id: 'inv-partial',
        invoiceNumber: 'INV-1',
        status: VendorInvoiceStatus.SUBMITTED,
        totalMinor: 10000,
        dueDate: futureDue,
        invoiceDate: new Date(),
        order: {
          payments: [
            { amountMinor: 4000, status: VendorOrderPaymentStatus.CONFIRMED },
            { amountMinor: 2000, status: VendorOrderPaymentStatus.PENDING_VERIFICATION },
          ],
          refunds: [],
        },
      },
      {
        id: 'inv-paid',
        invoiceNumber: 'INV-2',
        status: VendorInvoiceStatus.SUBMITTED,
        totalMinor: 10000,
        dueDate: pastDue,
        invoiceDate: new Date(),
        order: {
          payments: [
            { amountMinor: 10000, status: VendorOrderPaymentStatus.CONFIRMED },
          ],
          refunds: [],
        },
      },
      {
        id: 'inv-overdue',
        invoiceNumber: 'INV-3',
        status: VendorInvoiceStatus.SUBMITTED,
        totalMinor: 5000,
        dueDate: pastDue,
        invoiceDate: new Date(),
        order: {
          payments: [],
          refunds: [],
        },
      },
    ]);

    const service = new VendorInvoicesService(prisma);
    const res = await service.listVendorInvoices(vendorUser, {});

    expect(res.summary).toEqual({
      total: 3,
      draft: 0,
      submitted: 0,
      partiallyPaid: 1,
      paid: 1,
      overdue: 1,
      cancelled: 0,
    });
    expect(res.items[0].amountPaidMinor).toBe(4000);
    expect(res.items[0].pendingVerificationMinor).toBe(2000);
    expect(res.items[0].balanceDueMinor).toBe(6000);
    expect(res.items[1].effectiveStatus).toBe(VendorInvoiceStatus.PAID);
    expect(res.items[1].balanceDueMinor).toBe(0);
    expect(res.items[2].effectiveStatus).toBe(VendorInvoiceStatus.OVERDUE);
  });

  it('enforces DRAFT -> SUBMITTED -> CANCELLED transitions and blocks cancelling paid invoices', async () => {
    const prisma = makePrisma();
    const service = new VendorInvoicesService(prisma);

    prisma.vendorInvoice.findUnique.mockResolvedValueOnce({
      id: 'inv-1',
      vendorAccountId: 'va-1',
      status: VendorInvoiceStatus.DRAFT,
    });
    prisma.vendorInvoice.update.mockResolvedValueOnce({
      id: 'inv-1',
      vendorAccountId: 'va-1',
      status: VendorInvoiceStatus.SUBMITTED,
      totalMinor: 5000,
      dueDate: new Date(Date.now() + 86400000),
      order: { payments: [], refunds: [] },
    });

    const submitted = await service.submitInvoice(vendorUser, 'inv-1');
    expect(submitted.status).toBe(VendorInvoiceStatus.SUBMITTED);

    // Block editing non-draft invoice
    prisma.vendorInvoice.findUnique.mockResolvedValueOnce({
      id: 'inv-1',
      vendorAccountId: 'va-1',
      status: VendorInvoiceStatus.SUBMITTED,
    });
    await expect(
      service.updateDraftInvoice(vendorUser, 'inv-1', { notes: 'Edit' }),
    ).rejects.toThrow(BadRequestException);

    // Block cancelling invoice with confirmed offline payment
    prisma.vendorInvoice.findUnique.mockResolvedValueOnce({
      id: 'inv-1',
      vendorAccountId: 'va-1',
      status: VendorInvoiceStatus.SUBMITTED,
      totalMinor: 5000,
      dueDate: new Date(),
      order: {
        payments: [{ amountMinor: 2500, status: VendorOrderPaymentStatus.CONFIRMED }],
        refunds: [],
      },
    });
    await expect(
      service.cancelInvoice(vendorUser, 'inv-1', 'Oops'),
    ).rejects.toThrow(BadRequestException);
  });

  it('enforces cross-organization isolation for vendor and buyer and generates valid PDF', async () => {
    const prisma = makePrisma();
    const service = new VendorInvoicesService(prisma);

    // Vendor cannot view another vendor's invoice
    prisma.vendorInvoice.findUnique.mockResolvedValueOnce({
      id: 'inv-other',
      vendorAccountId: 'va-other',
    });
    await expect(service.getVendorInvoice(vendorUser, 'inv-other')).rejects.toThrow(
      NotFoundException,
    );

    // Buyer cannot view DRAFT invoice
    prisma.vendorInvoice.findUnique.mockResolvedValueOnce({
      id: 'inv-draft',
      buyerOrganizationId: 'org-buyer-1',
      status: VendorInvoiceStatus.DRAFT,
    });
    await expect(service.getBuyerInvoice(buyerUser, 'inv-draft')).rejects.toThrow(
      ForbiddenException,
    );

    // Valid vendor PDF generation (without fabricating ABN)
    prisma.vendorInvoice.findUnique.mockResolvedValueOnce({
      id: 'inv-1',
      invoiceNumber: 'INV-2026-00001-PDF',
      vendorAccountId: 'va-1',
      buyerOrganizationId: 'org-buyer-1',
      status: VendorInvoiceStatus.SUBMITTED,
      currency: 'AUD',
      subtotalMinor: 10000,
      totalMinor: 10000,
      invoiceDate: new Date('2026-12-08T00:00:00Z'),
      dueDate: new Date('2026-12-22T00:00:00Z'),
      notes: 'Pay via EFT',
      vendorAccount: { id: 'va-1', organization: { id: 'org-vendor-1', name: 'Vendor Org', abn: null } },
      buyerOrganization: { id: 'org-buyer-1', name: 'Buyer Org', abn: null },
      profile: { id: 'prof-1', name: 'Vendor Store' },
      order: {
        orderNumber: 'VO-2026-0001',
        items: [
          {
            id: 'item-1',
            offeringName: 'Safety Helmets',
            quantity: 10,
            unitPriceMinor: 1000,
            lineTotalMinor: 10000,
          },
        ],
        payments: [],
        refunds: [],
      },
    });

    const pdf = await service.getVendorInvoicePdf(vendorUser, 'inv-1');
    expect(pdf.filename).toBe('INV-2026-00001-PDF.pdf');
    expect(pdf.buffer.subarray(0, 8).toString('utf8')).toBe('%PDF-1.4');
    expect(pdf.buffer.toString('utf8')).not.toContain('Vendor ABN:');
  });

  it('computes Credit Sales outstanding balances, overdue amounts, and ignores mismatched currency or non-confirmed payments', async () => {
    const prisma = makePrisma();
    const pastDue = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
    const futureDue = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    prisma.vendorInvoice.findMany.mockResolvedValue([
      {
        id: 'inv-paid',
        invoiceNumber: 'INV-PAID',
        status: VendorInvoiceStatus.SUBMITTED,
        currency: 'AUD',
        totalMinor: 24000,
        invoiceDate: new Date(),
        dueDate: futureDue,
        order: {
          payments: [
            { amountMinor: 24000, currency: 'AUD', status: VendorOrderPaymentStatus.CONFIRMED },
          ],
          refunds: [],
        },
      },
      {
        id: 'inv-overdue',
        invoiceNumber: 'INV-OVERDUE',
        status: VendorInvoiceStatus.SUBMITTED,
        currency: 'AUD',
        totalMinor: 48000,
        invoiceDate: new Date(),
        dueDate: pastDue,
        order: {
          payments: [
            { amountMinor: 48000, currency: 'AUD', status: VendorOrderPaymentStatus.PENDING_VERIFICATION },
            { amountMinor: 10000, currency: 'USD', status: VendorOrderPaymentStatus.CONFIRMED },
          ],
          refunds: [],
        },
      },
      {
        id: 'inv-partial',
        invoiceNumber: 'INV-PARTIAL',
        status: VendorInvoiceStatus.SUBMITTED,
        currency: 'AUD',
        totalMinor: 60000,
        invoiceDate: new Date(),
        dueDate: futureDue,
        order: {
          payments: [
            { amountMinor: 35000, currency: 'AUD', status: VendorOrderPaymentStatus.CONFIRMED },
            { amountMinor: 25000, currency: 'AUD', status: VendorOrderPaymentStatus.DISPUTED },
          ],
          refunds: [],
        },
      },
    ]);

    const service = new VendorInvoicesService(prisma);
    const res = await service.listVendorCreditSales(vendorUser, {});

    expect(res.summary).toEqual({
      totalCreditSalesMinor: 132000,
      totalOutstandingMinor: 73000,
      partiallyPaidCount: 1,
      partiallyPaidBalanceMinor: 25000,
      overdueAmountMinor: 48000,
      overdueCount: 1,
      fullyPaidCount: 1,
      fullyPaidAmountMinor: 24000,
    });

    const overdueOnly = await service.listVendorCreditSales(vendorUser, {
      overdueOnly: 'true',
    });
    expect(overdueOnly.items.map((i) => i.invoiceNumber)).toEqual(['INV-OVERDUE']);
  });

  it('includes ConflictException metadata (existingInvoiceId and existingInvoiceNumber) on duplicate active invoice', async () => {
    const prisma = makePrisma();
    prisma.vendorOrder.findUnique.mockResolvedValue({
      id: 'ord-2',
      orderNumber: 'VO-DEMO-2026-0002',
      vendorAccountId: 'va-1',
      buyerOrganizationId: 'org-buyer-1',
      profileId: 'prof-1',
      status: VendorOrderStatus.ACCEPTED,
      currency: 'AUD',
      subtotalMinor: 48000,
      totalMinor: 48000,
    });
    prisma.vendorInvoice.findFirst.mockResolvedValue({
      id: 'inv-existing-2',
      invoiceNumber: 'INV-DEMO-2026-0002',
      status: VendorInvoiceStatus.SUBMITTED,
    });

    const service = new VendorInvoicesService(prisma);
    try {
      await service.createInvoice(vendorUser, {
        orderId: 'ord-2',
        dueDate: '2026-12-22T23:59:59.000Z',
      });
      fail('Expected ConflictException');
    } catch (err: any) {
      expect(err).toBeInstanceOf(ConflictException);
      expect(err.getResponse()).toEqual({
        message: 'An active invoice (INV-DEMO-2026-0002) already exists for this procurement order.',
        existingInvoiceId: 'inv-existing-2',
        existingInvoiceNumber: 'INV-DEMO-2026-0002',
      });
    }
  });

  it('listEligibleOrders filters out orders with active invoices and respects ASSIGNED_BRANCHES scoping', async () => {
    const prisma = makePrisma();
    prisma.vendorOrder.findMany.mockResolvedValue([
      {
        id: 'ord-6',
        orderNumber: 'VO-DEMO-2026-0006',
        status: VendorOrderStatus.ACCEPTED,
        currency: 'AUD',
        totalMinor: 36000,
        createdAt: new Date('2026-12-08T00:00:00Z'),
        buyerOrganization: { id: 'org-buyer-1', name: 'Jesmond Retail Partner' },
      },
    ]);

    const service = new VendorInvoicesService(prisma);
    const result = await service.listEligibleOrders(vendorUser, ['loc-1']);

    expect(result.items).toHaveLength(1);
    expect(result.items[0].orderNumber).toBe('VO-DEMO-2026-0006');
    expect(prisma.vendorOrder.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          vendorAccountId: 'va-1',
          status: {
            in: [
              VendorOrderStatus.ACCEPTED,
              VendorOrderStatus.IN_FULFILMENT,
              VendorOrderStatus.COMPLETED,
            ],
          },
          invoices: {
            none: {
              status: { not: VendorInvoiceStatus.CANCELLED },
            },
          },
          OR: [{ locationId: null }, { locationId: { in: ['loc-1'] } }],
        }),
      }),
    );

    prisma.vendorOrder.findMany.mockClear();
    await service.listEligibleOrders(vendorUser, []);
    expect(prisma.vendorOrder.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          OR: [{ locationId: null }, { locationId: { in: [] } }],
        }),
      }),
    );
  });
});
