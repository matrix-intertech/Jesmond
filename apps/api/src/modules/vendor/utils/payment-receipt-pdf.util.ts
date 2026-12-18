import {
  assemblePdfDocument,
  COLOR_BODY,
  COLOR_BORDER,
  COLOR_GOLD,
  COLOR_INDIGO,
  COLOR_INK,
  COLOR_LAVENDER_BG,
  COLOR_MUTED,
  COLOR_SURFACE_ALT,
  CONTENT_W,
  formatDisplayDate,
  formatMoney,
  formatPaymentMethod,
  getJesmondLogoXObject,
  MARGIN_L,
  MARGIN_R,
  MAX_CONTENT_Y,
  PAGE_H,
  PAGE_W,
  PdfPageCanvas,
  Rgb,
  wrapText,
} from './invoice-pdf.util';

export interface PaymentReceiptPdfInput {
  paymentId: string;
  receiptReference: string;
  amountMinor: number;
  currency: string;
  paymentMethod: string;
  paymentSource: string;
  status: string;
  externalReference?: string | null;
  paidAt: Date | string;
  createdAt: Date | string;
  vendorProfileName: string;
  vendorLocationName?: string | null;
  vendorLocationAddress?: string | null;
  vendorPostcode?: string | null;
  buyerOrganizationName: string;
  buyerBranchName?: string | null;
  buyerBranchAddress?: string | null;
  order: {
    orderNumber: string;
    status: string;
    orderDate: Date | string;
    totalMinor: number;
    outstandingMinor: number;
    currency: string;
  };
  linkedInvoice?: {
    invoiceNumber: string;
    status: string;
    invoiceDate: Date | string;
    totalMinor: number;
    coveredByThisPaymentMinor: number;
    remainingBalanceMinor: number;
    currency: string;
  } | null;
  verification?: {
    status: string;
    verifiedAt?: Date | string | null;
    verifiedByName?: string | null;
  } | null;
  dispute?: {
    disputeReason?: string | null;
    disputedAt?: Date | string | null;
    resolutionReason?: string | null;
    resolvedAt?: Date | string | null;
    resolvedByName?: string | null;
  } | null;
  generatedAt?: Date;
}

const RECEIPT_STATUS_STYLES: Record<
  string,
  { label: string; bg: Rgb; border: Rgb; text: Rgb }
> = {
  CONFIRMED: {
    label: 'CONFIRMED',
    bg: [0.925, 0.992, 0.961],
    border: [0.431, 0.906, 0.718],
    text: [0.024, 0.471, 0.341],
  },
  PENDING_VERIFICATION: {
    label: 'PENDING VERIFICATION',
    bg: [1.0, 0.984, 0.922],
    border: [0.988, 0.827, 0.302],
    text: [0.706, 0.325, 0.035],
  },
  DISPUTED: {
    label: 'DISPUTED',
    bg: [0.996, 0.949, 0.949],
    border: [0.988, 0.647, 0.647],
    text: [0.725, 0.11, 0.11],
  },
  CANCELLED: {
    label: 'CANCELLED',
    bg: [0.945, 0.961, 0.976],
    border: [0.796, 0.835, 0.882],
    text: [0.278, 0.333, 0.412],
  },
  REVERSED: {
    label: 'REVERSED',
    bg: [0.945, 0.961, 0.976],
    border: [0.796, 0.835, 0.882],
    text: [0.278, 0.333, 0.412],
  },
};

function formatDateTime(val: Date | string): string {
  const d = val instanceof Date ? val : new Date(val);
  if (Number.isNaN(d.getTime())) return String(val);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${formatDisplayDate(d)} ${hh}:${mm} UTC`;
}

export function buildVendorPaymentReceiptPdfBuffer(
  input: PaymentReceiptPdfInput,
): Buffer {
  const logo = getJesmondLogoXObject();
  const pages: PdfPageCanvas[] = [];
  let page = new PdfPageCanvas();
  pages.push(page);
  let y = 0;

  if (logo) {
    page.drawCenteredWatermark(logo);
  }

  const ensureSpace = (needed: number) => {
    if (y + needed <= MAX_CONTENT_Y) return;
    page = new PdfPageCanvas();
    pages.push(page);
    if (logo) {
      page.drawCenteredWatermark(logo);
    }
    page.rectFill(0, 0, PAGE_W, 5, COLOR_INDIGO);
    page.text('JESMOND PAYMENT RECEIPT (CONTINUED)', MARGIN_L, 24, {
      size: 9,
      bold: true,
      color: COLOR_INDIGO,
    });
    page.textRight(`Ref: ${input.receiptReference}`, PAGE_W - MARGIN_R, 24, {
      size: 9,
      color: COLOR_MUTED,
    });
    page.line(MARGIN_L, 33, PAGE_W - MARGIN_R, 33, COLOR_BORDER, 0.75);
    y = 48;
  };

  // Top Header Bar
  page.rectFill(0, 0, PAGE_W, 6, COLOR_INDIGO);
  page.rectFill(0, 6, PAGE_W, 2, COLOR_GOLD);
  y = 26;

  let textStartX = MARGIN_L;
  if (logo) {
    const logoH = 42;
    page.drawLogoImage(MARGIN_L, y, logoH, logo);
    textStartX = MARGIN_L + logoH * (logo.width / logo.height) + 12;
  }

  page.text('Jesmond', textStartX, y + 14, {
    size: 18,
    bold: true,
    color: COLOR_INDIGO,
  });
  page.text('B2B Procurement Payment Receipt', textStartX, y + 30, {
    size: 8.5,
    color: COLOR_MUTED,
  });

  page.textRight('PAYMENT RECEIPT', PAGE_W - MARGIN_R, y + 16, {
    size: 20,
    bold: true,
    color: COLOR_INK,
  });

  const statusStyle = RECEIPT_STATUS_STYLES[input.status] ?? {
    label: input.status.replace(/_/g, ' '),
    bg: [0.945, 0.961, 0.976] as Rgb,
    border: [0.796, 0.835, 0.882] as Rgb,
    text: [0.278, 0.333, 0.412] as Rgb,
  };
  const badgeW = Math.max(106, statusStyle.label.length * 6.2 + 22);
  page.rectFillStroke(
    PAGE_W - MARGIN_R - badgeW,
    y + 24,
    badgeW,
    18,
    statusStyle.bg,
    statusStyle.border,
    0.8,
  );
  page.textRight(statusStyle.label, PAGE_W - MARGIN_R - 10, y + 36, {
    size: 8,
    bold: true,
    color: statusStyle.text,
  });

  y += 56;
  page.line(MARGIN_L, y, PAGE_W - MARGIN_R, y, COLOR_BORDER, 0.85);
  y += 14;

  // Accounting distinction notice
  page.rectFillStroke(
    MARGIN_L,
    y,
    CONTENT_W,
    24,
    COLOR_LAVENDER_BG,
    COLOR_BORDER,
    0.75,
  );
  page.text(
    'Official Payment Receipt - This document records a payment transaction and does not replace a tax invoice.',
    MARGIN_L + 10,
    y + 15,
    { size: 8.5, italic: true, color: COLOR_INK },
  );
  y += 32;

  // Disputed Payment Warning Banner (if disputed)
  if (input.status === 'DISPUTED') {
    const disputeNote =
      'DISPUTED PAYMENT NOTICE: This payment transaction is currently disputed and has NOT been settled or confirmed.';
    const dLines = wrapText(disputeNote, CONTENT_W - 20, 8.5, true);
    const boxH = 16 + dLines.length * 12;
    page.rectFillStroke(
      MARGIN_L,
      y,
      CONTENT_W,
      boxH,
      [0.996, 0.949, 0.949],
      [0.988, 0.647, 0.647],
      1.0,
    );
    dLines.forEach((line, idx) => {
      page.text(line, MARGIN_L + 10, y + 14 + idx * 12, {
        size: 8.5,
        bold: true,
        color: [0.725, 0.11, 0.11],
      });
    });
    y += boxH + 10;
  }

  // Prominent Payment Summary Box
  page.rectFillStroke(
    MARGIN_L,
    y,
    CONTENT_W,
    74,
    COLOR_SURFACE_ALT,
    COLOR_BORDER,
    0.9,
  );
  page.text('AMOUNT RECORDED', MARGIN_L + 14, y + 18, {
    size: 8,
    bold: true,
    color: COLOR_MUTED,
  });
  page.text(formatMoney(input.amountMinor, input.currency), MARGIN_L + 14, y + 42, {
    size: 20,
    bold: true,
    color: COLOR_INK,
  });
  page.text(
    `Method: ${formatPaymentMethod(input.paymentMethod)}  |  Source: ${formatPaymentMethod(input.paymentSource)}`,
    MARGIN_L + 14,
    y + 60,
    { size: 8.5, color: COLOR_BODY },
  );

  const rightMetaX = PAGE_W - MARGIN_R - 14;
  page.textRight(`Receipt Ref: ${input.receiptReference}`, rightMetaX, y + 20, {
    size: 9,
    bold: true,
    color: COLOR_INK,
  });
  page.textRight(`Paid At: ${formatDateTime(input.paidAt)}`, rightMetaX, y + 36, {
    size: 8.5,
    color: COLOR_BODY,
  });
  page.textRight(
    `External Ref: ${input.externalReference || 'Not provided'}`,
    rightMetaX,
    y + 52,
    { size: 8.5, color: COLOR_BODY },
  );
  y += 88;

  // Two-column Vendor & Buyer cards
  const colGap = 14;
  const colW = (CONTENT_W - colGap) / 2;
  const vendorLines = [
    ...wrapText(input.vendorProfileName, colW - 24, 10, true),
    ...(input.vendorLocationName
      ? wrapText(`Location: ${input.vendorLocationName}`, colW - 24, 8.5)
      : []),
    ...(input.vendorLocationAddress
      ? wrapText(input.vendorLocationAddress, colW - 24, 8.5)
      : []),
    ...(input.vendorPostcode ? [`Postcode: ${input.vendorPostcode}`] : []),
  ];
  const buyerLines = [
    ...wrapText(input.buyerOrganizationName, colW - 24, 10, true),
    ...(input.buyerBranchName
      ? wrapText(`Branch: ${input.buyerBranchName}`, colW - 24, 8.5)
      : []),
    ...(input.buyerBranchAddress
      ? wrapText(input.buyerBranchAddress, colW - 24, 8.5)
      : []),
  ];
  const partyBoxH = Math.max(
    70,
    28 + Math.max(vendorLines.length, buyerLines.length) * 13,
  );
  ensureSpace(partyBoxH + 14);

  page.rectFillStroke(MARGIN_L, y, colW, partyBoxH, [1, 1, 1], COLOR_BORDER, 0.8);
  page.text('VENDOR', MARGIN_L + 12, y + 16, {
    size: 8,
    bold: true,
    color: COLOR_INDIGO,
  });
  vendorLines.forEach((line, idx) => {
    page.text(line, MARGIN_L + 12, y + 32 + idx * 13, {
      size: idx === 0 ? 10 : 8.5,
      bold: idx === 0,
      color: idx === 0 ? COLOR_INK : COLOR_BODY,
    });
  });

  const buyerX = MARGIN_L + colW + colGap;
  page.rectFillStroke(buyerX, y, colW, partyBoxH, [1, 1, 1], COLOR_BORDER, 0.8);
  page.text('BUYER', buyerX + 12, y + 16, {
    size: 8,
    bold: true,
    color: COLOR_INDIGO,
  });
  buyerLines.forEach((line, idx) => {
    page.text(line, buyerX + 12, y + 32 + idx * 13, {
      size: idx === 0 ? 10 : 8.5,
      bold: idx === 0,
      color: idx === 0 ? COLOR_INK : COLOR_BODY,
    });
  });
  y += partyBoxH + 14;

  const drawKeyValueSection = (
    title: string,
    rows: Array<[string, string]>,
    accentBg?: Rgb,
  ) => {
    const wrappedRows = rows.map(([k, v]) => ({
      key: k,
      lines: wrapText(v, CONTENT_W - 185, 8.5, false),
    }));
    const totalLines = wrappedRows.reduce(
      (acc, r) => acc + Math.max(1, r.lines.length),
      0,
    );
    const boxH = 30 + totalLines * 14 + 6;
    ensureSpace(boxH + 12);

    page.rectFillStroke(
      MARGIN_L,
      y,
      CONTENT_W,
      boxH,
      accentBg ?? [1, 1, 1],
      COLOR_BORDER,
      0.8,
    );
    page.text(title, MARGIN_L + 12, y + 17, {
      size: 8.5,
      bold: true,
      color: COLOR_INDIGO,
    });
    page.line(MARGIN_L + 12, y + 23, PAGE_W - MARGIN_R - 12, y + 23, COLOR_BORDER, 0.6);

    let ry = y + 36;
    for (const r of wrappedRows) {
      page.text(r.key, MARGIN_L + 12, ry, {
        size: 8.5,
        bold: true,
        color: COLOR_MUTED,
      });
      r.lines.forEach((line, i) => {
        page.text(line, MARGIN_L + 175, ry + i * 13, {
          size: 8.5,
          color: COLOR_BODY,
        });
      });
      ry += Math.max(1, r.lines.length) * 14;
    }
    y += boxH + 12;
  };

  // Procurement Order Section
  drawKeyValueSection('RELATED PROCUREMENT ORDER', [
    ['Order Number', input.order.orderNumber],
    ['Order Status', input.order.status.replace(/_/g, ' ')],
    ['Order Date', formatDisplayDate(input.order.orderDate)],
    ['Order Total', formatMoney(input.order.totalMinor, input.order.currency)],
    [
      'Order Outstanding Balance',
      formatMoney(input.order.outstandingMinor, input.order.currency),
    ],
  ]);

  // Linked Invoice Section (if linked)
  if (input.linkedInvoice) {
    drawKeyValueSection('RELATED INVOICE', [
      ['Invoice Number', input.linkedInvoice.invoiceNumber],
      ['Invoice Status', input.linkedInvoice.status.replace(/_/g, ' ')],
      ['Invoice Date', formatDisplayDate(input.linkedInvoice.invoiceDate)],
      [
        'Invoice Total',
        formatMoney(input.linkedInvoice.totalMinor, input.linkedInvoice.currency),
      ],
      [
        'Covered by This Payment',
        formatMoney(
          input.linkedInvoice.coveredByThisPaymentMinor,
          input.linkedInvoice.currency,
        ),
      ],
      [
        'Remaining Invoice Balance',
        formatMoney(
          input.linkedInvoice.remainingBalanceMinor,
          input.linkedInvoice.currency,
        ),
      ],
    ]);
  }

  // Verification Section
  if (input.verification) {
    const vRows: Array<[string, string]> = [
      ['Verification Status', input.verification.status.replace(/_/g, ' ')],
    ];
    if (input.verification.verifiedAt) {
      vRows.push(['Confirmed At', formatDateTime(input.verification.verifiedAt)]);
    }
    if (input.verification.verifiedByName) {
      vRows.push(['Confirmed By', input.verification.verifiedByName]);
    }
    drawKeyValueSection('PAYMENT VERIFICATION', vRows);
  }

  // Dispute Section (if disputed or has dispute history)
  if (
    input.dispute &&
    (input.dispute.disputeReason ||
      input.dispute.disputedAt ||
      input.dispute.resolutionReason)
  ) {
    const dRows: Array<[string, string]> = [];
    if (input.dispute.disputeReason) {
      dRows.push(['Dispute Reason', input.dispute.disputeReason]);
    }
    if (input.dispute.disputedAt) {
      dRows.push(['Disputed At', formatDateTime(input.dispute.disputedAt)]);
    }
    if (input.dispute.resolutionReason) {
      dRows.push(['Resolution', input.dispute.resolutionReason]);
    }
    if (input.dispute.resolvedAt) {
      dRows.push(['Resolved At', formatDateTime(input.dispute.resolvedAt)]);
    }
    if (input.dispute.resolvedByName) {
      dRows.push(['Resolved By', input.dispute.resolvedByName]);
    }
    drawKeyValueSection('DISPUTE INFORMATION', dRows, [0.996, 0.949, 0.949]);
  }

  // Footer on all pages
  const generatedText = `Generated on ${formatDateTime(input.generatedAt ?? new Date())}  |  Payment ID: ${input.paymentId}`;
  pages.forEach((p, idx) => {
    const fy = PAGE_H - 28;
    p.line(MARGIN_L, fy - 10, PAGE_W - MARGIN_R, fy - 10, COLOR_BORDER, 0.6);
    p.text(generatedText, MARGIN_L, fy + 2, { size: 7.5, color: COLOR_MUTED });
    p.textRight(`Page ${idx + 1} of ${pages.length}`, PAGE_W - MARGIN_R, fy + 2, {
      size: 7.5,
      color: COLOR_MUTED,
    });
  });

  return assemblePdfDocument(pages, logo);
}
