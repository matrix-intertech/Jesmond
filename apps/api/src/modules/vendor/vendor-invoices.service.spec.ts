import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import {
  VendorAccountStatus,
  VendorInvoiceStatus,
  VendorOfflinePaymentMethod,
  VendorOrderPaymentStatus,
  VendorOrderStatus,
  VendorPaymentSource,
  VendorProcurementPaymentStatus,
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
        findUnique: jest.fn().mockResolvedValue({
          id: 'va-1',
          status: VendorAccountStatus.APPROVED,
        }),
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

    // Duplicate / fully invoiced check
    prisma.vendorInvoice.findMany.mockResolvedValueOnce([
      {
        id: 'inv-1',
        invoiceNumber: 'INV-2026-00001-ABCD',
        totalMinor: 15000,
      },
    ]);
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
    prisma.vendorInvoice.findMany.mockResolvedValue([
      {
        id: 'inv-existing-2',
        invoiceNumber: 'INV-DEMO-2026-0002',
        totalMinor: 48000,
      },
    ]);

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
        message: 'An active invoice (INV-DEMO-2026-0002) already covers the full procurement order amount (48000). Remaining invoiceable balance: 0.',
        existingInvoiceId: 'inv-existing-2',
        existingInvoiceNumber: 'INV-DEMO-2026-0002',
        existingInvoiceNumbers: ['INV-DEMO-2026-0002'],
        orderTotalMinor: 48000,
        invoicedMinor: 48000,
        remainingInvoicableMinor: 0,
      });
    }
  });

  it('returns 409 naming all active invoices and balance details when multiple invoices cover the full order', async () => {
    const prisma = makePrisma();
    prisma.vendorOrder.findUnique.mockResolvedValue({
      id: 'ord-multi-2',
      vendorAccountId: 'va-1',
      profileId: 'prof-1',
      locationId: 'loc-1',
      buyerOrganizationId: 'org-buyer-1',
      status: VendorOrderStatus.ACCEPTED,
      currency: 'AUD',
      subtotalMinor: 44000,
      totalMinor: 44000,
    });
    prisma.vendorInvoice.findMany.mockResolvedValue([
      {
        id: 'inv-multi-1',
        invoiceNumber: 'INV-MULTI-2026-0001',
        totalMinor: 22000,
      },
      {
        id: 'inv-multi-2',
        invoiceNumber: 'INV-MULTI-2026-0002',
        totalMinor: 22000,
      },
    ]);

    const service = new VendorInvoicesService(prisma);
    try {
      await service.createInvoice(vendorUser, {
        orderId: 'ord-multi-2',
        dueDate: '2026-12-22T23:59:59.000Z',
        invoiceAmountMinor: 100,
      });
      fail('Expected ConflictException');
    } catch (err: any) {
      expect(err).toBeInstanceOf(ConflictException);
      expect(err.getResponse()).toEqual({
        message: 'Active invoices (INV-MULTI-2026-0001, INV-MULTI-2026-0002) already cover the full procurement order amount (44000). Remaining invoiceable balance: 0.',
        existingInvoiceId: 'inv-multi-1',
        existingInvoiceNumber: 'INV-MULTI-2026-0001',
        existingInvoiceNumbers: ['INV-MULTI-2026-0001', 'INV-MULTI-2026-0002'],
        orderTotalMinor: 44000,
        invoicedMinor: 44000,
        remainingInvoicableMinor: 0,
      });
    }
  });

  it('listEligibleOrders filters to orders with remaining uninvoiced & payable balance and respects ASSIGNED_BRANCHES scoping', async () => {
    const prisma = makePrisma();
    prisma.vendorOrder.findMany.mockResolvedValue([
      {
        id: 'ord-6',
        orderNumber: 'VO-DEMO-2026-0006',
        status: VendorOrderStatus.ACCEPTED,
        currency: 'AUD',
        subtotalMinor: 36000,
        totalMinor: 36000,
        createdAt: new Date('2026-12-08T00:00:00Z'),
        buyerOrganization: { id: 'org-buyer-1', name: 'Jesmond Retail Partner' },
        invoices: [{ id: 'inv-part-1', totalMinor: 16000 }],
        payments: [],
        refunds: [],
      },
      {
        id: 'ord-full',
        orderNumber: 'VO-DEMO-2026-FULL',
        status: VendorOrderStatus.ACCEPTED,
        currency: 'AUD',
        subtotalMinor: 20000,
        totalMinor: 20000,
        createdAt: new Date('2026-12-08T00:00:00Z'),
        buyerOrganization: { id: 'org-buyer-1', name: 'Jesmond Retail Partner' },
        invoices: [{ id: 'inv-full-1', totalMinor: 20000 }],
        payments: [],
        refunds: [],
      },
    ]);

    const service = new VendorInvoicesService(prisma);
    const result = await service.listEligibleOrders(vendorUser, ['loc-1']);

    expect(result.items).toHaveLength(1);
    expect(result.items[0].orderNumber).toBe('VO-DEMO-2026-0006');
    expect(result.items[0].remainingInvoicableMinor).toBe(20000);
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

  it('creates invoice with zero payment (UNPAID, isCreditOrder=true, no payment record)', async () => {
    const prisma = makePrisma();
    prisma.vendorOrder.update = jest.fn().mockResolvedValue({});
    prisma.vendorOrderPayment = {
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn(),
    };
    prisma.vendorOrderPaymentAudit = {
      create: jest.fn().mockResolvedValue({ id: 'pa-1' }),
    };
    prisma.vendorOrder.findUnique
      .mockResolvedValueOnce({
        id: 'ord-1',
        orderNumber: 'VO-2026-0010',
        vendorAccountId: 'va-1',
        buyerOrganizationId: 'org-buyer-1',
        profileId: 'prof-1',
        locationId: 'loc-1',
        status: VendorOrderStatus.ACCEPTED,
        currency: 'AUD',
        subtotalMinor: 12500,
        totalMinor: 12500,
      })
      .mockResolvedValueOnce({
        id: 'ord-1',
        status: VendorOrderStatus.ACCEPTED,
        currency: 'AUD',
        totalMinor: 12500,
        paymentStatus: VendorProcurementPaymentStatus.UNPAID,
        isCreditOrder: false,
        payments: [],
        invoices: [{ id: 'inv-1', status: VendorInvoiceStatus.SUBMITTED, totalMinor: 12500, dueDate: new Date('2099-01-01T00:00:00Z') }],
      });

    prisma.vendorInvoice.create.mockResolvedValue({
      id: 'inv-1',
      invoiceNumber: 'INV-2026-00010-ZERO',
      orderId: 'ord-1',
      vendorAccountId: 'va-1',
      buyerOrganizationId: 'org-buyer-1',
      profileId: 'prof-1',
      status: VendorInvoiceStatus.SUBMITTED,
      currency: 'AUD',
      subtotalMinor: 12500,
      totalMinor: 12500,
      invoiceDate: new Date('2026-12-12T00:00:00Z'),
      dueDate: new Date('2099-01-01T00:00:00Z'),
      buyerOrganization: { id: 'org-buyer-1', name: 'Buyer Pty Ltd', abn: null },
      profile: { id: 'prof-1', name: 'Vendor Profile' },
      order: {
        id: 'ord-1',
        orderNumber: 'VO-2026-0010',
        status: VendorOrderStatus.ACCEPTED,
        invoices: [{ id: 'inv-1', status: VendorInvoiceStatus.SUBMITTED }],
        payments: [],
        refunds: [],
      },
    });

    const service = new VendorInvoicesService(prisma);
    const res = await service.createInvoice(vendorUser, {
      orderId: 'ord-1',
      dueDate: '2099-01-01T00:00:00Z',
      submitImmediately: true,
      amountReceivedMinor: 0,
    });

    expect(res.paymentStatus).toBe(VendorProcurementPaymentStatus.UNPAID);
    expect(res.isCreditInvoice).toBe(true);
    expect(res.balanceDueMinor).toBe(12500);
    expect(prisma.vendorOrderPayment.create).not.toHaveBeenCalled();
    expect(prisma.vendorOrder.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          paymentStatus: VendorProcurementPaymentStatus.UNPAID,
          isCreditOrder: true,
        }),
      }),
    );
  });

  it('creates invoice with partial payment atomically (PARTIALLY_PAID, isCreditOrder=true, payment + audit created)', async () => {
    const prisma = makePrisma();
    prisma.vendorOrder.update = jest.fn().mockResolvedValue({});
    prisma.vendorOrderPayment = {
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn().mockResolvedValue({
        id: 'pay-partial-1',
        invoiceId: 'inv-2',
        amountMinor: 5000,
        currency: 'AUD',
        status: VendorOrderPaymentStatus.CONFIRMED,
        paymentMethod: VendorOfflinePaymentMethod.BANK_TRANSFER,
        externalReference: 'EFT-5000',
        paidAt: new Date('2026-12-12T00:00:00Z'),
      }),
    };
    prisma.vendorOrderPaymentStatusHistory = {
      create: jest.fn().mockResolvedValue({ id: 'psh-1' }),
    };
    prisma.vendorOrderPaymentAudit = {
      create: jest.fn().mockResolvedValue({ id: 'pa-2' }),
    };
    prisma.vendorOrder.findUnique
      .mockResolvedValueOnce({
        id: 'ord-2',
        orderNumber: 'VO-2026-0011',
        vendorAccountId: 'va-1',
        buyerOrganizationId: 'org-buyer-1',
        profileId: 'prof-1',
        locationId: 'loc-1',
        status: VendorOrderStatus.ACCEPTED,
        currency: 'AUD',
        subtotalMinor: 12500,
        totalMinor: 12500,
      })
      .mockResolvedValueOnce({
        id: 'ord-2',
        status: VendorOrderStatus.ACCEPTED,
        currency: 'AUD',
        totalMinor: 12500,
        paymentStatus: VendorProcurementPaymentStatus.UNPAID,
        isCreditOrder: false,
        payments: [{ id: 'pay-partial-1', amountMinor: 5000, currency: 'AUD' }],
        invoices: [{ id: 'inv-2', status: VendorInvoiceStatus.SUBMITTED, totalMinor: 12500, dueDate: new Date('2099-01-01T00:00:00Z') }],
      });

    prisma.vendorInvoice.create.mockResolvedValue({
      id: 'inv-2',
      invoiceNumber: 'INV-2026-00011-PART',
      orderId: 'ord-2',
      vendorAccountId: 'va-1',
      buyerOrganizationId: 'org-buyer-1',
      profileId: 'prof-1',
      status: VendorInvoiceStatus.SUBMITTED,
      currency: 'AUD',
      subtotalMinor: 12500,
      totalMinor: 12500,
      invoiceDate: new Date('2026-12-12T00:00:00Z'),
      dueDate: new Date('2099-01-01T00:00:00Z'),
      buyerOrganization: { id: 'org-buyer-1', name: 'Buyer Pty Ltd', abn: null },
      profile: { id: 'prof-1', name: 'Vendor Profile' },
      order: {
        id: 'ord-2',
        orderNumber: 'VO-2026-0011',
        status: VendorOrderStatus.ACCEPTED,
        invoices: [{ id: 'inv-2', status: VendorInvoiceStatus.SUBMITTED }],
        payments: [],
        refunds: [],
      },
    });

    const service = new VendorInvoicesService(prisma);
    const res = await service.createInvoice(vendorUser, {
      orderId: 'ord-2',
      dueDate: '2099-01-01T00:00:00Z',
      submitImmediately: true,
      amountReceivedMinor: 5000,
      paymentReference: 'EFT-5000',
      paymentDate: '2026-12-12T00:00:00Z',
    });

    expect(res.paymentStatus).toBe(VendorProcurementPaymentStatus.PARTIALLY_PAID);
    expect(res.amountPaidMinor).toBe(5000);
    expect(res.balanceDueMinor).toBe(7500);
    expect(res.isCreditInvoice).toBe(true);
    expect(res.latestPaymentReference).toBe('EFT-5000');
    expect(prisma.vendorOrderPayment.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          orderId: 'ord-2',
          invoiceId: 'inv-2',
          amountMinor: 5000,
          status: VendorOrderPaymentStatus.CONFIRMED,
          externalReference: 'EFT-5000',
        }),
      }),
    );
    expect(prisma.vendorOrder.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          paymentStatus: VendorProcurementPaymentStatus.PARTIALLY_PAID,
          isCreditOrder: true,
        }),
      }),
    );
    expect(prisma.vendorOrderPaymentAudit.create).toHaveBeenCalled();
  });

  it('creates invoice with full payment (PAID, isCreditOrder=false, balanceDueMinor=0)', async () => {
    const prisma = makePrisma();
    prisma.vendorOrder.update = jest.fn().mockResolvedValue({});
    prisma.vendorOrderPayment = {
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn().mockResolvedValue({
        id: 'pay-full-1',
        invoiceId: 'inv-3',
        amountMinor: 12500,
        currency: 'AUD',
        status: VendorOrderPaymentStatus.CONFIRMED,
        paymentMethod: VendorOfflinePaymentMethod.BANK_TRANSFER,
        externalReference: 'EFT-FULL',
        paidAt: new Date('2026-12-12T00:00:00Z'),
      }),
    };
    prisma.vendorOrderPaymentStatusHistory = { create: jest.fn() };
    prisma.vendorOrderPaymentAudit = { create: jest.fn() };
    prisma.vendorOrder.findUnique
      .mockResolvedValueOnce({
        id: 'ord-3',
        orderNumber: 'VO-2026-0012',
        vendorAccountId: 'va-1',
        buyerOrganizationId: 'org-buyer-1',
        profileId: 'prof-1',
        locationId: 'loc-1',
        status: VendorOrderStatus.COMPLETED,
        currency: 'AUD',
        subtotalMinor: 12500,
        totalMinor: 12500,
      })
      .mockResolvedValueOnce({
        id: 'ord-3',
        status: VendorOrderStatus.COMPLETED,
        currency: 'AUD',
        totalMinor: 12500,
        paymentStatus: VendorProcurementPaymentStatus.UNPAID,
        isCreditOrder: true,
        payments: [{ id: 'pay-full-1', amountMinor: 12500, currency: 'AUD' }],
        invoices: [{ id: 'inv-3', status: VendorInvoiceStatus.SUBMITTED, totalMinor: 12500, dueDate: new Date('2099-01-01T00:00:00Z') }],
      });

    prisma.vendorInvoice.create.mockResolvedValue({
      id: 'inv-3',
      invoiceNumber: 'INV-2026-00012-FULL',
      orderId: 'ord-3',
      vendorAccountId: 'va-1',
      buyerOrganizationId: 'org-buyer-1',
      profileId: 'prof-1',
      status: VendorInvoiceStatus.DRAFT,
      currency: 'AUD',
      subtotalMinor: 12500,
      totalMinor: 12500,
      invoiceDate: new Date('2026-12-12T00:00:00Z'),
      dueDate: new Date('2099-01-01T00:00:00Z'),
      buyerOrganization: { id: 'org-buyer-1', name: 'Buyer Pty Ltd', abn: null },
      profile: { id: 'prof-1', name: 'Vendor Profile' },
      order: {
        id: 'ord-3',
        orderNumber: 'VO-2026-0012',
        status: VendorOrderStatus.COMPLETED,
        invoices: [{ id: 'inv-3', status: VendorInvoiceStatus.DRAFT }],
        payments: [],
        refunds: [],
      },
    });

    const service = new VendorInvoicesService(prisma);
    const res = await service.createInvoice(vendorUser, {
      orderId: 'ord-3',
      dueDate: '2099-01-01T00:00:00Z',
      submitImmediately: false,
      amountReceivedMinor: 12500,
      paymentReference: 'EFT-FULL',
    });

    // Invoice lifecycle status stays DRAFT, independent of payment status
    expect(res.status).toBe(VendorInvoiceStatus.DRAFT);
    expect(res.paymentStatus).toBe(VendorProcurementPaymentStatus.PAID);
    expect(res.balanceDueMinor).toBe(0);
    expect(res.isCreditInvoice).toBe(false);
    expect(prisma.vendorOrder.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          paymentStatus: VendorProcurementPaymentStatus.PAID,
          isCreditOrder: false,
        }),
      }),
    );
  });

  it('rejects negative payment amounts, amounts exceeding total, and missing vendor.payments.confirm permission', async () => {
    const prisma = makePrisma();
    prisma.vendorOrder.findUnique.mockResolvedValue({
      id: 'ord-4',
      orderNumber: 'VO-2026-0013',
      vendorAccountId: 'va-1',
      buyerOrganizationId: 'org-buyer-1',
      profileId: 'prof-1',
      locationId: 'loc-1',
      status: VendorOrderStatus.ACCEPTED,
      currency: 'AUD',
      subtotalMinor: 10000,
      totalMinor: 10000,
    });

    const service = new VendorInvoicesService(prisma);

    await expect(
      service.createInvoice(vendorUser, {
        orderId: 'ord-4',
        dueDate: '2099-01-01T00:00:00Z',
        amountReceivedMinor: -100,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    await expect(
      service.createInvoice(vendorUser, {
        orderId: 'ord-4',
        dueDate: '2099-01-01T00:00:00Z',
        amountReceivedMinor: 10001,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    await expect(
      service.createInvoice(
        vendorUser,
        {
          orderId: 'ord-4',
          dueDate: '2099-01-01T00:00:00Z',
          amountReceivedMinor: 5000,
        },
        {
          isOwner: false,
          permissions: ['vendor.invoices.create'],
          branchScope: 'ALL_BRANCHES' as any,
          assignedLocationIds: [],
        },
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('prevents double-counting payments across multiple invoices on the same procurement order', async () => {
    const prisma = makePrisma();
    prisma.vendorInvoice.findMany.mockResolvedValue([
      {
        id: 'inv-a',
        invoiceNumber: 'INV-A',
        orderId: 'ord-multi',
        status: VendorInvoiceStatus.SUBMITTED,
        currency: 'AUD',
        subtotalMinor: 5000,
        totalMinor: 5000,
        invoiceDate: new Date('2026-12-01T00:00:00Z'),
        dueDate: new Date('2099-01-01T00:00:00Z'),
        buyerOrganization: { id: 'org-buyer-1', name: 'Buyer Pty Ltd', abn: null },
        profile: { id: 'prof-1', name: 'Vendor Profile' },
        order: {
          id: 'ord-multi',
          orderNumber: 'VO-MULTI',
          status: VendorOrderStatus.IN_FULFILMENT,
          invoices: [
            { id: 'inv-a', status: VendorInvoiceStatus.SUBMITTED },
            { id: 'inv-b', status: VendorInvoiceStatus.SUBMITTED },
          ],
          payments: [
            {
              id: 'p-1',
              invoiceId: 'inv-a',
              amountMinor: 5000,
              currency: 'AUD',
              status: VendorOrderPaymentStatus.CONFIRMED,
              paidAt: new Date('2026-12-02T00:00:00Z'),
            },
          ],
          refunds: [],
        },
      },
      {
        id: 'inv-b',
        invoiceNumber: 'INV-B',
        orderId: 'ord-multi',
        status: VendorInvoiceStatus.SUBMITTED,
        currency: 'AUD',
        subtotalMinor: 5000,
        totalMinor: 5000,
        invoiceDate: new Date('2026-12-05T00:00:00Z'),
        dueDate: new Date('2099-01-01T00:00:00Z'),
        buyerOrganization: { id: 'org-buyer-1', name: 'Buyer Pty Ltd', abn: null },
        profile: { id: 'prof-1', name: 'Vendor Profile' },
        order: {
          id: 'ord-multi',
          orderNumber: 'VO-MULTI',
          status: VendorOrderStatus.IN_FULFILMENT,
          invoices: [
            { id: 'inv-a', status: VendorInvoiceStatus.SUBMITTED },
            { id: 'inv-b', status: VendorInvoiceStatus.SUBMITTED },
          ],
          payments: [
            {
              id: 'p-1',
              invoiceId: 'inv-a',
              amountMinor: 5000,
              currency: 'AUD',
              status: VendorOrderPaymentStatus.CONFIRMED,
              paidAt: new Date('2026-12-02T00:00:00Z'),
            },
          ],
          refunds: [],
        },
      },
    ]);

    const service = new VendorInvoicesService(prisma);
    const list = await service.listVendorInvoices(vendorUser, {});
    const invA = list.items.find((i: any) => i.id === 'inv-a');
    const invB = list.items.find((i: any) => i.id === 'inv-b');

    expect(invA?.amountPaidMinor).toBe(5000);
    expect(invA?.balanceDueMinor).toBe(0);
    expect(invA?.paymentStatus).toBe(VendorProcurementPaymentStatus.PAID);

    expect(invB?.amountPaidMinor).toBe(0);
    expect(invB?.balanceDueMinor).toBe(5000);
    expect(invB?.paymentStatus).toBe(VendorProcurementPaymentStatus.UNPAID);
  });

  it('rejects payment recording when vendor account is PENDING_VERIFICATION or SUSPENDED, while allowing unpaid invoice creation', async () => {
    const prismaPending = makePrisma({
      vendorAccount: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'va-1',
          status: VendorAccountStatus.PENDING_VERIFICATION,
        }),
      },
    });
    const servicePending = new VendorInvoicesService(prismaPending);

    await expect(
      servicePending.createInvoice(vendorUser, {
        orderId: 'ord-pending-1',
        dueDate: '2099-01-01T00:00:00Z',
        amountReceivedMinor: 2500,
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);

    const prismaSuspended = makePrisma({
      vendorAccount: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'va-1',
          status: VendorAccountStatus.SUSPENDED,
        }),
      },
    });
    const serviceSuspended = new VendorInvoicesService(prismaSuspended);

    await expect(
      serviceSuspended.createInvoice(vendorUser, {
        orderId: 'ord-susp-1',
        dueDate: '2099-01-01T00:00:00Z',
        amountReceivedMinor: 2500,
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);

    // Non-approved vendor can still create an unpaid invoice (amountReceivedMinor = 0)
    prismaPending.vendorOrder.findUnique.mockResolvedValue({
      id: 'ord-pending-1',
      orderNumber: 'VO-2026-0099',
      vendorAccountId: 'va-1',
      buyerOrganizationId: 'org-buyer-1',
      profileId: 'prof-1',
      locationId: 'loc-1',
      status: VendorOrderStatus.ACCEPTED,
      currency: 'AUD',
      subtotalMinor: 10000,
      totalMinor: 10000,
    });
    prismaPending.vendorInvoice.create.mockResolvedValue({
      id: 'inv-pending-unpaid',
      invoiceNumber: 'INV-2026-00099-UNPD',
      orderId: 'ord-pending-1',
      vendorAccountId: 'va-1',
      buyerOrganizationId: 'org-buyer-1',
      profileId: 'prof-1',
      status: VendorInvoiceStatus.DRAFT,
      currency: 'AUD',
      subtotalMinor: 10000,
      totalMinor: 10000,
      invoiceDate: new Date('2026-12-12T00:00:00Z'),
      dueDate: new Date('2099-01-01T00:00:00Z'),
      buyerOrganization: { id: 'org-buyer-1', name: 'Buyer Pty Ltd', abn: null },
      profile: { id: 'prof-1', name: 'Vendor Profile' },
      order: {
        id: 'ord-pending-1',
        orderNumber: 'VO-2026-0099',
        status: VendorOrderStatus.ACCEPTED,
        invoices: [{ id: 'inv-pending-unpaid', status: VendorInvoiceStatus.DRAFT }],
        payments: [],
        refunds: [],
      },
    });

    const unpaidRes = await servicePending.createInvoice(vendorUser, {
      orderId: 'ord-pending-1',
      dueDate: '2099-01-01T00:00:00Z',
      amountReceivedMinor: 0,
    });
    expect(unpaidRes.paymentStatus).toBe(VendorProcurementPaymentStatus.UNPAID);
    expect(unpaidRes.balanceDueMinor).toBe(10000);
  });

  it('allows cancelling unpaid Invoice B when Invoice A on the same order is paid', async () => {
    const prisma = makePrisma();
    prisma.vendorInvoice.findUnique.mockResolvedValue({
      id: 'inv-b',
      invoiceNumber: 'INV-B',
      orderId: 'ord-multi',
      vendorAccountId: 'va-1',
      status: VendorInvoiceStatus.SUBMITTED,
      currency: 'AUD',
      subtotalMinor: 20000,
      totalMinor: 20000,
      dueDate: new Date('2099-01-01T00:00:00Z'),
      order: {
        id: 'ord-multi',
        orderNumber: 'VO-MULTI',
        status: VendorOrderStatus.IN_FULFILMENT,
        invoices: [
          { id: 'inv-a', status: VendorInvoiceStatus.SUBMITTED },
          { id: 'inv-b', status: VendorInvoiceStatus.SUBMITTED },
        ],
        payments: [
          {
            id: 'p-a',
            invoiceId: 'inv-a',
            amountMinor: 10000,
            currency: 'AUD',
            status: VendorOrderPaymentStatus.CONFIRMED,
            paidAt: new Date('2026-12-01T00:00:00Z'),
          },
        ],
        refunds: [],
      },
    });

    prisma.vendorInvoice.update.mockResolvedValue({
      id: 'inv-b',
      invoiceNumber: 'INV-B',
      orderId: 'ord-multi',
      vendorAccountId: 'va-1',
      status: VendorInvoiceStatus.CANCELLED,
      currency: 'AUD',
      subtotalMinor: 20000,
      totalMinor: 20000,
      dueDate: new Date('2099-01-01T00:00:00Z'),
      buyerOrganization: { id: 'org-buyer-1', name: 'Buyer Pty Ltd', abn: null },
      profile: { id: 'prof-1', name: 'Vendor Profile' },
      order: {
        id: 'ord-multi',
        orderNumber: 'VO-MULTI',
        status: VendorOrderStatus.IN_FULFILMENT,
        invoices: [{ id: 'inv-a', status: VendorInvoiceStatus.SUBMITTED }],
        payments: [
          {
            id: 'p-a',
            invoiceId: 'inv-a',
            amountMinor: 10000,
            currency: 'AUD',
            status: VendorOrderPaymentStatus.CONFIRMED,
            paidAt: new Date('2026-12-01T00:00:00Z'),
          },
        ],
        refunds: [],
      },
    });

    const service = new VendorInvoicesService(prisma);
    const cancelled = await service.cancelInvoice(vendorUser, 'inv-b', 'Duplicate');
    expect(cancelled.status).toBe(VendorInvoiceStatus.CANCELLED);
    expect(cancelled.amountPaidMinor).toBe(0);
    expect(prisma.vendorInvoice.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'inv-b' },
        data: expect.objectContaining({ status: VendorInvoiceStatus.CANCELLED }),
      }),
    );
  });

  it('supports multiple invoices against one procurement order until fully invoiced and rejects over-invoicing', async () => {
    const prisma = makePrisma();
    prisma.vendorOrder.update = jest.fn().mockResolvedValue({});
    prisma.vendorOrderPayment = {
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn().mockResolvedValue({
        id: 'pay-dir-1',
        invoiceId: 'inv-2',
        amountMinor: 30000,
        currency: 'AUD',
        status: VendorOrderPaymentStatus.CONFIRMED,
        paymentMethod: VendorOfflinePaymentMethod.BANK_TRANSFER,
        paymentSource: VendorPaymentSource.VENDOR_DIRECT,
        paidAt: new Date('2026-12-12T00:00:00Z'),
      }),
    };
    prisma.vendorOrderPaymentStatusHistory = { create: jest.fn() };
    prisma.vendorOrderPaymentAudit = { create: jest.fn() };

    // Order total = 100000 (AUD 1,000), INV-001 (40000) already exists (unpaid)
    prisma.vendorInvoice.findMany.mockResolvedValue([
      { id: 'inv-1', invoiceNumber: 'INV-001', totalMinor: 40000 },
    ]);
    prisma.vendorOrder.findUnique
      .mockResolvedValueOnce({
        id: 'ord-multi-inv',
        orderNumber: 'VO-2026-1000',
        vendorAccountId: 'va-1',
        buyerOrganizationId: 'org-buyer-1',
        profileId: 'prof-1',
        locationId: 'loc-1',
        status: VendorOrderStatus.IN_FULFILMENT,
        currency: 'AUD',
        subtotalMinor: 100000,
        totalMinor: 100000,
      })
      .mockResolvedValueOnce({
        id: 'ord-multi-inv',
        status: VendorOrderStatus.IN_FULFILMENT,
        currency: 'AUD',
        totalMinor: 100000,
        paymentStatus: VendorProcurementPaymentStatus.UNPAID,
        isCreditOrder: true,
        payments: [{ id: 'pay-dir-1', amountMinor: 30000, currency: 'AUD' }],
        refunds: [],
        invoices: [
          { id: 'inv-1', status: VendorInvoiceStatus.SUBMITTED, totalMinor: 40000, dueDate: new Date('2099-01-01T00:00:00Z') },
          { id: 'inv-2', status: VendorInvoiceStatus.SUBMITTED, totalMinor: 30000, dueDate: new Date('2099-01-01T00:00:00Z') },
        ],
      });

    prisma.vendorInvoice.create.mockResolvedValue({
      id: 'inv-2',
      invoiceNumber: 'INV-002',
      orderId: 'ord-multi-inv',
      vendorAccountId: 'va-1',
      buyerOrganizationId: 'org-buyer-1',
      profileId: 'prof-1',
      status: VendorInvoiceStatus.SUBMITTED,
      currency: 'AUD',
      subtotalMinor: 30000,
      totalMinor: 30000,
      invoiceDate: new Date('2026-12-12T00:00:00Z'),
      dueDate: new Date('2099-01-01T00:00:00Z'),
      buyerOrganization: { id: 'org-buyer-1', name: 'Buyer Pty Ltd', abn: null },
      profile: { id: 'prof-1', name: 'Vendor Profile' },
      order: {
        id: 'ord-multi-inv',
        orderNumber: 'VO-2026-1000',
        status: VendorOrderStatus.IN_FULFILMENT,
        invoices: [
          { id: 'inv-1', status: VendorInvoiceStatus.SUBMITTED },
          { id: 'inv-2', status: VendorInvoiceStatus.SUBMITTED },
        ],
        payments: [],
        refunds: [],
      },
    });

    const mockNotifications: any = {
      notifyOrganizationAdmins: jest.fn().mockResolvedValue(undefined),
    };
    const service = new VendorInvoicesService(
      prisma,
      undefined,
      mockNotifications,
    );

    const inv2 = await service.createInvoice(vendorUser, {
      orderId: 'ord-multi-inv',
      dueDate: '2099-01-01T00:00:00Z',
      submitImmediately: true,
      invoiceAmountMinor: 30000,
      amountReceivedMinor: 30000,
      confirmDirectPayment: true,
      paymentMethod: VendorOfflinePaymentMethod.BANK_TRANSFER,
      paymentReference: 'DIR-300',
    });

    expect(inv2.totalMinor).toBe(30000);
    expect(inv2.amountPaidMinor).toBe(30000);
    expect(inv2.balanceDueMinor).toBe(0);
    expect(prisma.vendorOrderPayment.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          invoiceId: 'inv-2',
          paymentSource: VendorPaymentSource.VENDOR_DIRECT,
          status: VendorOrderPaymentStatus.CONFIRMED,
        }),
      }),
    );
    expect(mockNotifications.notifyOrganizationAdmins).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: 'org-buyer-1',
        type: 'VENDOR_DIRECT_PAYMENT_RECORDED',
        idempotencyPrefix: 'vendor-inv-create:inv-2',
      }),
    );

    // Attempting to invoice 70000 when only 60000 remains (40000 existing) is rejected
    prisma.vendorOrder.findUnique.mockResolvedValueOnce({
      id: 'ord-multi-inv',
      orderNumber: 'VO-2026-1000',
      vendorAccountId: 'va-1',
      buyerOrganizationId: 'org-buyer-1',
      profileId: 'prof-1',
      locationId: 'loc-1',
      status: VendorOrderStatus.IN_FULFILMENT,
      currency: 'AUD',
      subtotalMinor: 100000,
      totalMinor: 100000,
    });
    await expect(
      service.createInvoice(vendorUser, {
        orderId: 'ord-multi-inv',
        dueDate: '2099-01-01T00:00:00Z',
        invoiceAmountMinor: 70000,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    // Explicit confirmDirectPayment: false rejected when amountReceivedMinor > 0
    await expect(
      service.createInvoice(vendorUser, {
        orderId: 'ord-multi-inv',
        dueDate: '2099-01-01T00:00:00Z',
        invoiceAmountMinor: 30000,
        amountReceivedMinor: 10000,
        confirmDirectPayment: false,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('reserves DRAFT invoice amounts, excludes CANCELLED invoices, and does not reopen invoiced capacity after a refund', async () => {
    const prisma = makePrisma();
    prisma.vendorOrder.findUnique.mockResolvedValue({
      id: 'ord-cap-1',
      orderNumber: 'VO-CAP-1',
      vendorAccountId: 'va-1',
      buyerOrganizationId: 'org-buyer-1',
      profileId: 'prof-1',
      locationId: 'loc-1',
      status: VendorOrderStatus.COMPLETED,
      currency: 'AUD',
      subtotalMinor: 10000,
      totalMinor: 10000,
    });
    // Prisma where clause excludes CANCELLED; only DRAFT (10000) is returned -> fully invoiced even if refunded
    prisma.vendorInvoice.findMany.mockResolvedValue([
      { id: 'inv-draft-1', invoiceNumber: 'INV-DRAFT-1', totalMinor: 10000 },
    ]);
    prisma.vendorOrderPayment = {
      findMany: jest.fn().mockResolvedValue([
        { amountMinor: 10000, status: VendorOrderPaymentStatus.CONFIRMED },
      ]),
    };

    const service = new VendorInvoicesService(prisma);
    await expect(
      service.createInvoice(vendorUser, {
        orderId: 'ord-cap-1',
        dueDate: '2099-01-01T00:00:00Z',
        invoiceAmountMinor: 1000,
      }),
    ).rejects.toBeInstanceOf(ConflictException);

    // Confirmed refund recalculates invoice balanceDueMinor & effectiveStatus back to UNPAID/SUBMITTED
    prisma.vendorInvoice.findUnique.mockResolvedValue({
      id: 'inv-refunded-1',
      invoiceNumber: 'INV-REF-1',
      orderId: 'ord-cap-1',
      vendorAccountId: 'va-1',
      status: VendorInvoiceStatus.SUBMITTED,
      currency: 'AUD',
      subtotalMinor: 10000,
      totalMinor: 10000,
      invoiceDate: new Date('2026-12-01T00:00:00Z'),
      dueDate: new Date('2099-01-01T00:00:00Z'),
      vendorAccount: { id: 'va-1', organization: { id: 'org-vendor-1', name: 'Vendor', abn: null } },
      buyerOrganization: { id: 'org-buyer-1', name: 'Buyer', abn: null },
      profile: { id: 'prof-1', name: 'Profile' },
      order: {
        id: 'ord-cap-1',
        orderNumber: 'VO-CAP-1',
        status: VendorOrderStatus.COMPLETED,
        location: null,
        items: [],
        invoices: [{ id: 'inv-refunded-1', status: VendorInvoiceStatus.SUBMITTED }],
        payments: [
          {
            id: 'p-1',
            invoiceId: 'inv-refunded-1',
            amountMinor: 10000,
            currency: 'AUD',
            paymentMethod: VendorOfflinePaymentMethod.BANK_TRANSFER,
            paymentSource: VendorPaymentSource.VENDOR_DIRECT,
            status: VendorOrderPaymentStatus.CONFIRMED,
            paidAt: new Date('2026-12-02T00:00:00Z'),
          },
        ],
        refunds: [
          {
            id: 'r-1',
            invoiceId: 'inv-refunded-1',
            amountMinor: 10000,
            status: 'CONFIRMED_BY_BUYER',
            refundMethod: VendorOfflinePaymentMethod.BANK_TRANSFER,
            refundedAt: new Date('2026-12-03T00:00:00Z'),
          },
        ],
      },
    });

    const detail = await service.getVendorInvoice(vendorUser, 'inv-refunded-1');
    expect(detail.balanceDueMinor).toBe(10000);
    expect(detail.paymentStatus).toBe(VendorProcurementPaymentStatus.UNPAID);
    expect(detail.effectiveStatus).toBe(VendorInvoiceStatus.SUBMITTED);
  });

  it('isolates invoice-linked refunds per invoice and does not allocate legacy unlinked refunds across invoices', async () => {
    const prisma = makePrisma();
    const sharedOrder = {
      id: 'ord-multi-ref',
      orderNumber: 'VO-MULTI-REF',
      status: VendorOrderStatus.COMPLETED,
      invoices: [
        { id: 'inv-a', status: VendorInvoiceStatus.SUBMITTED },
        { id: 'inv-b', status: VendorInvoiceStatus.SUBMITTED },
      ],
      payments: [
        {
          id: 'p-a',
          invoiceId: 'inv-a',
          amountMinor: 10000,
          currency: 'AUD',
          status: VendorOrderPaymentStatus.CONFIRMED,
          paidAt: new Date('2026-12-01T00:00:00Z'),
        },
        {
          id: 'p-b',
          invoiceId: 'inv-b',
          amountMinor: 10000,
          currency: 'AUD',
          status: VendorOrderPaymentStatus.CONFIRMED,
          paidAt: new Date('2026-12-01T00:00:00Z'),
        },
      ],
      refunds: [
        {
          id: 'r-a',
          invoiceId: 'inv-a',
          amountMinor: 4000,
          currency: 'AUD',
          status: 'CONFIRMED_BY_BUYER',
        },
        {
          id: 'r-legacy',
          invoiceId: null,
          amountMinor: 1000,
          currency: 'AUD',
          status: 'CONFIRMED_BY_BUYER',
        },
      ],
    };

    prisma.vendorInvoice.findMany.mockResolvedValue([
      {
        id: 'inv-a',
        invoiceNumber: 'INV-A',
        orderId: 'ord-multi-ref',
        status: VendorInvoiceStatus.SUBMITTED,
        currency: 'AUD',
        subtotalMinor: 10000,
        totalMinor: 10000,
        invoiceDate: new Date('2026-12-01T00:00:00Z'),
        dueDate: new Date('2099-01-01T00:00:00Z'),
        buyerOrganization: { id: 'org-buyer-1', name: 'Buyer', abn: null },
        profile: { id: 'prof-1', name: 'Profile' },
        order: sharedOrder,
      },
      {
        id: 'inv-b',
        invoiceNumber: 'INV-B',
        orderId: 'ord-multi-ref',
        status: VendorInvoiceStatus.SUBMITTED,
        currency: 'AUD',
        subtotalMinor: 10000,
        totalMinor: 10000,
        invoiceDate: new Date('2026-12-01T00:00:00Z'),
        dueDate: new Date('2099-01-01T00:00:00Z'),
        buyerOrganization: { id: 'org-buyer-1', name: 'Buyer', abn: null },
        profile: { id: 'prof-1', name: 'Profile' },
        order: sharedOrder,
      },
    ]);

    const service = new VendorInvoicesService(prisma);
    const list = await service.listVendorInvoices(vendorUser, {});
    const invA = list.items.find((i: any) => i.id === 'inv-a');
    const invB = list.items.find((i: any) => i.id === 'inv-b');

    expect(invA?.refundedMinor).toBe(4000);
    expect(invA?.netConfirmedPaidMinor).toBe(6000);
    expect(invA?.balanceDueMinor).toBe(4000);
    expect(invA?.paymentStatus).toBe(VendorProcurementPaymentStatus.PARTIALLY_PAID);

    expect(invB?.refundedMinor).toBe(0);
    expect(invB?.netConfirmedPaidMinor).toBe(10000);
    expect(invB?.balanceDueMinor).toBe(0);
    expect(invB?.paymentStatus).toBe(VendorProcurementPaymentStatus.PAID);
  });

  it('recordDirectInvoicePayment records remaining payment on partially paid invoice, transitions to PAID, and leaves pending buyer payments untouched', async () => {
    const prisma = makePrisma();
    prisma.vendorOrder.update = jest.fn().mockResolvedValue({});
    prisma.vendorOrderPayment = {
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn().mockResolvedValue({
        id: 'pay-rem-2',
        invoiceId: 'inv-part-1',
        amountMinor: 6250,
        currency: 'AUD',
        status: VendorOrderPaymentStatus.CONFIRMED,
        paymentMethod: VendorOfflinePaymentMethod.BANK_TRANSFER,
        paymentSource: VendorPaymentSource.VENDOR_DIRECT,
        externalReference: 'EFT-REM-2',
        paidAt: new Date('2026-12-12T00:00:00Z'),
      }),
      update: jest.fn(),
    };
    prisma.vendorOrderPaymentStatusHistory = { create: jest.fn() };
    prisma.vendorOrderPaymentAudit = { create: jest.fn() };

    prisma.vendorInvoice.findUnique
      .mockResolvedValueOnce({
        id: 'inv-part-1',
        orderId: 'ord-part-1',
        vendorAccountId: 'va-1',
      })
      .mockResolvedValueOnce({
        id: 'inv-part-1',
        invoiceNumber: 'INV-2026-00006-HTU0',
        orderId: 'ord-part-1',
        vendorAccountId: 'va-1',
        buyerOrganizationId: 'org-buyer-1',
        profileId: 'prof-1',
        status: VendorInvoiceStatus.SUBMITTED,
        currency: 'AUD',
        subtotalMinor: 12500,
        totalMinor: 12500,
        invoiceDate: new Date('2026-12-11T00:00:00Z'),
        dueDate: new Date('2099-01-01T00:00:00Z'),
        buyerOrganization: { id: 'org-buyer-1', name: 'Buyer', abn: null },
        profile: { id: 'prof-1', name: 'Profile' },
        order: {
          id: 'ord-part-1',
          orderNumber: 'VO-20261211-8DA4C6',
          status: VendorOrderStatus.IN_FULFILMENT,
          profileId: 'prof-1',
          locationId: 'loc-1',
          totalMinor: 12500,
          currency: 'AUD',
          isCreditOrder: true,
          paymentStatus: VendorProcurementPaymentStatus.PARTIALLY_PAID,
          invoices: [{ id: 'inv-part-1', status: VendorInvoiceStatus.SUBMITTED }],
          payments: [
            {
              id: 'pay-first-1',
              invoiceId: 'inv-part-1',
              amountMinor: 6250,
              currency: 'AUD',
              status: VendorOrderPaymentStatus.CONFIRMED,
              paymentMethod: VendorOfflinePaymentMethod.BANK_TRANSFER,
              paymentSource: VendorPaymentSource.VENDOR_DIRECT,
              paidAt: new Date('2026-12-11T00:00:00Z'),
            },
          ],
          refunds: [],
        },
      });

    prisma.vendorOrder.findUnique.mockResolvedValue({
      id: 'ord-part-1',
      status: VendorOrderStatus.IN_FULFILMENT,
      currency: 'AUD',
      totalMinor: 12500,
      paymentStatus: VendorProcurementPaymentStatus.PARTIALLY_PAID,
      isCreditOrder: true,
      payments: [
        { id: 'pay-first-1', amountMinor: 6250, currency: 'AUD' },
        { id: 'pay-rem-2', amountMinor: 6250, currency: 'AUD' },
      ],
      refunds: [],
      invoices: [
        {
          id: 'inv-part-1',
          status: VendorInvoiceStatus.SUBMITTED,
          totalMinor: 12500,
          dueDate: new Date('2099-01-01T00:00:00Z'),
        },
      ],
    });

    const mockNotifications: any = {
      notifyOrganizationAdmins: jest.fn().mockResolvedValue(undefined),
    };
    const service = new VendorInvoicesService(
      prisma,
      undefined,
      mockNotifications,
    );

    const updated = await service.recordDirectInvoicePayment(
      vendorUser,
      'inv-part-1',
      {
        amountMinor: 6250,
        paymentMethod: VendorOfflinePaymentMethod.BANK_TRANSFER,
        paymentReference: 'EFT-REM-2',
        paymentDate: '2026-12-12T00:00:00Z',
      },
    );

    expect(updated.amountPaidMinor).toBe(12500);
    expect(updated.balanceDueMinor).toBe(0);
    expect(updated.paymentStatus).toBe(VendorProcurementPaymentStatus.PAID);
    expect(updated.effectiveStatus).toBe(VendorInvoiceStatus.PAID);
    expect(prisma.vendorOrderPayment.update).not.toHaveBeenCalled();
    expect(prisma.vendorOrder.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          paymentStatus: VendorProcurementPaymentStatus.PAID,
          isCreditOrder: false,
        }),
      }),
    );
    expect(mockNotifications.notifyOrganizationAdmins).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'VENDOR_INVOICE_PAID',
        idempotencyPrefix: 'vendor-inv-paid:inv-part-1',
      }),
    );
  });

  it('recordDirectInvoicePayment rejects zero/negative amounts, overpayments, and non-approved vendors', async () => {
    const prisma = makePrisma();
    const service = new VendorInvoicesService(prisma);

    await expect(
      service.recordDirectInvoicePayment(vendorUser, 'inv-1', { amountMinor: 0 }),
    ).rejects.toBeInstanceOf(BadRequestException);

    await expect(
      service.recordDirectInvoicePayment(vendorUser, 'inv-1', { amountMinor: -50 }),
    ).rejects.toBeInstanceOf(BadRequestException);

    // Overpayment against invoice outstanding balance
    prisma.vendorInvoice.findUnique
      .mockResolvedValueOnce({
        id: 'inv-1',
        orderId: 'ord-1',
        vendorAccountId: 'va-1',
      })
      .mockResolvedValueOnce({
        id: 'inv-1',
        invoiceNumber: 'INV-1',
        orderId: 'ord-1',
        vendorAccountId: 'va-1',
        buyerOrganizationId: 'org-buyer-1',
        profileId: 'prof-1',
        status: VendorInvoiceStatus.SUBMITTED,
        currency: 'AUD',
        subtotalMinor: 12500,
        totalMinor: 12500,
        dueDate: new Date('2099-01-01T00:00:00Z'),
        order: {
          id: 'ord-1',
          orderNumber: 'VO-1',
          status: VendorOrderStatus.IN_FULFILMENT,
          profileId: 'prof-1',
          locationId: null,
          totalMinor: 25000,
          currency: 'AUD',
          invoices: [{ id: 'inv-1', status: VendorInvoiceStatus.SUBMITTED }],
          payments: [
            {
              id: 'p-1',
              invoiceId: 'inv-1',
              amountMinor: 6250,
              currency: 'AUD',
              status: VendorOrderPaymentStatus.CONFIRMED,
            },
          ],
          refunds: [],
        },
      });

    await expect(
      service.recordDirectInvoicePayment(vendorUser, 'inv-1', { amountMinor: 7000 }),
    ).rejects.toBeInstanceOf(ConflictException);

    // Non-approved vendor rejected
    prisma.vendorAccount.findUnique.mockResolvedValueOnce({
      id: 'va-1',
      status: VendorAccountStatus.PENDING_VERIFICATION,
    });
    await expect(
      service.recordDirectInvoicePayment(vendorUser, 'inv-1', { amountMinor: 1000 }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('listEligibleOrders keeps order with existing fully paid invoice eligible if uninvoiced balance remains', async () => {
    const prisma = makePrisma();
    prisma.vendorOrder.findMany.mockResolvedValue([
      {
        id: 'ord-split-paid',
        orderNumber: 'VO-20261211-8DA4C6',
        status: VendorOrderStatus.IN_FULFILMENT,
        currency: 'AUD',
        subtotalMinor: 25000,
        totalMinor: 25000,
        createdAt: new Date('2026-12-11T00:00:00Z'),
        buyerOrganization: { id: 'org-buyer-1', name: 'Buyer Pty Ltd' },
        invoices: [{ id: 'inv-1', totalMinor: 12500 }],
        payments: [{ amountMinor: 12500, currency: 'AUD' }],
        refunds: [],
      },
    ]);

    const service = new VendorInvoicesService(prisma);
    const eligible = await service.listEligibleOrders(vendorUser);
    expect(eligible.items).toHaveLength(1);
    expect(eligible.items[0].remainingInvoicableMinor).toBe(12500);
    expect(eligible.items[0].invoicedMinor).toBe(12500);
  });
});
