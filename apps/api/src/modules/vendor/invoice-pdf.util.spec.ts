import { buildVendorInvoicePdfBuffer, InvoicePdfInput } from './utils/invoice-pdf.util';

function makeBaseInput(overrides: Partial<InvoicePdfInput> = {}): InvoicePdfInput {
  return {
    invoiceNumber: 'INV-DEMO-2026-0005',
    effectiveStatus: 'DRAFT',
    invoiceDate: '2026-12-01T00:00:00.000Z',
    dueDate: '2026-12-15T00:00:00.000Z',
    currency: 'AUD',
    subtotalMinor: 12000,
    totalMinor: 12000,
    amountPaidMinor: 0,
    pendingVerificationMinor: 0,
    balanceDueMinor: 12000,
    notes: 'Net 14 days via bank transfer.',
    orderNumber: 'VO-DEMO-2026-0005',
    vendorProfileName: 'Jesmond Demo Wholesale',
    vendorOrganizationName: 'Jesmond Demo Wholesale',
    vendorAbn: '12 345 678 901',
    vendorLocationName: 'Jesmond Main Warehouse',
    vendorLocationAddress: '42 Industrial Drive, Jesmond NSW',
    vendorPostcode: '2299',
    buyerOrganizationName: 'Jesmond Retail Partner',
    buyerAbn: '98 765 432 109',
    items: [
      {
        offeringName: 'Commercial Cleaning Detergent 20L',
        sku: 'CLN-20L',
        unitOfMeasure: 'drum',
        quantity: 2,
        unitPriceMinor: 6000,
        lineTotalMinor: 12000,
      },
    ],
    payments: [],
    ...overrides,
  };
}

describe('buildVendorInvoicePdfBuffer', () => {
  it.each([
    ['DRAFT', 'DRAFT'],
    ['SUBMITTED', 'SUBMITTED'],
    ['PARTIALLY_PAID', 'PARTIALLY PAID'],
    ['PAID', 'PAID'],
    ['OVERDUE', 'OVERDUE'],
    ['CANCELLED', 'CANCELLED'],
  ])('renders valid PDF 1.4 with dynamic status badge for %s', (status, expectedLabel) => {
    const buf = buildVendorInvoicePdfBuffer(
      makeBaseInput({
        effectiveStatus: status,
        amountPaidMinor: status === 'PAID' ? 12000 : status === 'PARTIALLY_PAID' ? 5000 : 0,
        balanceDueMinor: status === 'PAID' ? 0 : status === 'PARTIALLY_PAID' ? 7000 : 12000,
      }),
    );

    const text = buf.toString('utf8');
    expect(buf.subarray(0, 8).toString('utf8')).toBe('%PDF-1.4');
    expect(text).toContain('%%EOF');
    expect(text).toContain('xref');
    expect(text).toContain('/MediaBox [0 0 595.28 841.89]');
    expect(text).toContain(`(${expectedLabel}) Tj`);
    expect(text).toContain('(INV-DEMO-2026-0005) Tj');
    expect(text).toContain('(VO-DEMO-2026-0005) Tj');
    expect(text).toContain('(01 Dec 2026) Tj');
    expect(text).toContain('(15 Dec 2026) Tj');
    expect(text).toContain('(Page 1 of 1) Tj');
  });

  it('deduplicates identical vendor profile and organization names and omits missing ABNs/GST', () => {
    const sameNamePdf = buildVendorInvoicePdfBuffer(
      makeBaseInput({
        vendorProfileName: 'Jesmond Demo Wholesale',
        vendorOrganizationName: 'Jesmond Demo Wholesale',
        vendorAbn: null,
        buyerAbn: null,
      }),
    ).toString('utf8');

    expect(sameNamePdf).not.toContain('Legal Entity:');
    expect(sameNamePdf).not.toContain('ABN:');
    expect(sameNamePdf).not.toContain('GST / Tax');

    const diffNamePdf = buildVendorInvoicePdfBuffer(
      makeBaseInput({
        vendorProfileName: 'Jesmond Wholesale Trading',
        vendorOrganizationName: 'Jesmond Holdings Pty Ltd',
      }),
    ).toString('utf8');

    expect(diffNamePdf).toContain('(Jesmond Wholesale Trading) Tj');
    expect(diffNamePdf).toContain('(Legal Entity: Jesmond Holdings Pty Ltd) Tj');
    expect(diffNamePdf).toContain('(ABN: 12 345 678 901) Tj');
    expect(diffNamePdf).toContain('(ABN: 98 765 432 109) Tj');
  });

  it('renders multiple line items, payment references, and financial summary accurately', () => {
    const buf = buildVendorInvoicePdfBuffer(
      makeBaseInput({
        invoiceNumber: 'INV-DEMO-2026-0004',
        effectiveStatus: 'PARTIALLY_PAID',
        subtotalMinor: 60000,
        totalMinor: 60000,
        amountPaidMinor: 35000,
        pendingVerificationMinor: 25000,
        balanceDueMinor: 25000,
        items: [
          {
            offeringName: 'Heavy Duty Paper Towels (Carton of 24)',
            description: '2-ply commercial embossed rolls for high-traffic washrooms',
            sku: 'PT-24PK',
            unitOfMeasure: 'carton',
            quantity: 5,
            unitPriceMinor: 4000,
            lineTotalMinor: 20000,
          },
          {
            offeringName: 'Stainless Steel Prep Table 1800mm',
            description: 'Food-grade 304 stainless steel bench with undershelf',
            sku: 'ST-1800',
            unitOfMeasure: 'unit',
            quantity: 1,
            unitPriceMinor: 40000,
            lineTotalMinor: 40000,
          },
        ],
        payments: [
          {
            amountMinor: 35000,
            currency: 'AUD',
            paymentMethod: 'BANK_TRANSFER',
            status: 'CONFIRMED',
            externalReference: 'EFT-DEMO-88540',
            paidAt: '2026-12-03T00:00:00.000Z',
          },
          {
            amountMinor: 25000,
            currency: 'AUD',
            paymentMethod: 'CASH',
            status: 'PENDING_VERIFICATION',
            externalReference: 'CASH-DEMO-019',
            paidAt: '2026-12-05T00:00:00.000Z',
          },
        ],
      }),
    );

    const text = buf.toString('utf8');
    expect(text).toContain('(AUD 600.00) Tj');
    expect(text).toContain('(AUD 350.00) Tj');
    expect(text).toContain('(AUD 250.00) Tj');
    expect(text).toContain('EFT-DEMO-88540');
    expect(text).toContain('CASH-DEMO-019');
    expect(text).toContain('(carton) Tj');
    expect(text).toContain('(SKU: PT-24PK');
  });

  it('paginates multi-page invoices, repeats table headers, and numbers all pages', () => {
    const manyItems = Array.from({ length: 28 }, (_, idx) => ({
      offeringName: `Commercial Bulk Supply Item #${idx + 1} - Industrial Specification`,
      description:
        'Extended specification line item with packaging, batch handling, and delivery instructions for B2B procurement.',
      sku: `SKU-${String(idx + 1).padStart(3, '0')}`,
      unitOfMeasure: 'box',
      quantity: idx + 1,
      unitPriceMinor: 2500,
      lineTotalMinor: (idx + 1) * 2500,
    }));

    const buf = buildVendorInvoicePdfBuffer(
      makeBaseInput({
        invoiceNumber: 'INV-MULTI-2026-0099',
        effectiveStatus: 'SUBMITTED',
        subtotalMinor: 1015000,
        totalMinor: 1015000,
        balanceDueMinor: 1015000,
        items: manyItems,
      }),
    );

    const text = buf.toString('utf8');
    expect(text).toContain('/Count 3');
    expect(text).toContain('(Page 1 of 3) Tj');
    expect(text).toContain('(Page 2 of 3) Tj');
    expect(text).toContain('(Page 3 of 3) Tj');
    // Table header repeated across pages
    const descHeaderMatches = text.match(/\(DESCRIPTION\) Tj/g) ?? [];
    expect(descHeaderMatches.length).toBeGreaterThanOrEqual(2);
    expect(text).toContain('(AUD 10,150.00) Tj');

    // Actual Jesmond logo Image XObject (1059x254 with alpha SMask) & watermark on all 3 pages
    expect(text).toContain('/Subtype /Image /Width 1059 /Height 254');
    expect(text).toContain('/SMask');
    expect(text).toContain('/ca 0.055 /CA 0.055');
    const watermarkMatches = text.match(/\/GS1 gs .* \/Im1 Do/g) ?? [];
    expect(watermarkMatches).toHaveLength(3);
  });
});
