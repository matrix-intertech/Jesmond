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
  getJesmondLogoXObject,
  MARGIN_L,
  MAX_CONTENT_Y,
  measureTextWidth,
  PAGE_W,
  PdfPageCanvas,
  Rgb,
  wrapText,
} from './invoice-pdf.util';

export interface QuotationPdfInput {
  quoteNumber: string;
  version: number;
  status: string;
  createdAt: Date | string;
  validUntil: Date | string;
  currency: string;
  subtotalMinor: number;
  taxMinor: number;
  totalMinor: number;
  vendorNotes?: string | null;
  rfqNumber: string;
  rfqTitle: string;
  vendorProfileName: string;
  vendorOrganizationName: string;
  vendorAbn?: string | null;
  vendorLocationName?: string | null;
  vendorLocationAddress?: string | null;
  vendorPostcode?: string | null;
  buyerOrganizationName: string;
  buyerAbn?: string | null;
  buyerBranchName?: string | null;
  items: Array<{
    itemName: string;
    quantity: number;
    unitOfMeasure?: string | null;
    unitPriceMinor: number;
    lineTotalMinor: number;
    notes?: string | null;
  }>;
}

interface QuoteStatusStyle {
  label: string;
  bg: Rgb;
  border: Rgb;
  text: Rgb;
}

const QUOTE_STATUS_STYLES: Record<string, QuoteStatusStyle> = {
  DRAFT: {
    label: 'DRAFT',
    bg: [0.945, 0.961, 0.976],
    border: [0.796, 0.835, 0.882],
    text: [0.278, 0.333, 0.412],
  },
  SUBMITTED: {
    label: 'SUBMITTED',
    bg: [0.933, 0.949, 1.0],
    border: [0.78, 0.824, 0.996],
    text: [0.216, 0.188, 0.639],
  },
  VIEWED: {
    label: 'VIEWED',
    bg: [0.933, 0.949, 1.0],
    border: [0.78, 0.824, 0.996],
    text: [0.216, 0.188, 0.639],
  },
  ACCEPTED: {
    label: 'ACCEPTED',
    bg: [0.863, 0.988, 0.906],
    border: [0.525, 0.937, 0.675],
    text: [0.086, 0.396, 0.204],
  },
  REJECTED: {
    label: 'REJECTED',
    bg: [0.996, 0.886, 0.886],
    border: [0.988, 0.647, 0.647],
    text: [0.6, 0.106, 0.106],
  },
  WITHDRAWN: {
    label: 'WITHDRAWN',
    bg: [0.996, 0.953, 0.78],
    border: [0.988, 0.827, 0.302],
    text: [0.573, 0.251, 0.055],
  },
  SUPERSEDED: {
    label: 'SUPERSEDED',
    bg: [0.953, 0.957, 0.965],
    border: [0.82, 0.835, 0.859],
    text: [0.42, 0.447, 0.502],
  },
  EXPIRED: {
    label: 'EXPIRED',
    bg: [0.996, 0.886, 0.886],
    border: [0.988, 0.647, 0.647],
    text: [0.6, 0.106, 0.106],
  },
};

export function buildVendorQuotationPdfBuffer(input: QuotationPdfInput): Buffer {
  const logo = getJesmondLogoXObject();
  const pages: PdfPageCanvas[] = [];

  const createPageCanvas = (): PdfPageCanvas => {
    const c = new PdfPageCanvas();
    if (logo) {
      c.drawCenteredWatermark(logo);
    }
    return c;
  };

  let page = createPageCanvas();
  pages.push(page);

  const startNewPage = (): PdfPageCanvas => {
    page = createPageCanvas();
    pages.push(page);
    page.rectFill(0, 0, PAGE_W, 3.5, COLOR_INDIGO);
    page.rectFill(0, 3.5, PAGE_W, 1.5, COLOR_GOLD);
    page.text(`QUOTATION ${input.quoteNumber} (v${input.version})`, MARGIN_L, 28, {
      size: 10,
      bold: true,
      color: COLOR_INK,
    });
    page.textRight(`RFQ: ${input.rfqNumber}  (Continued)`, MARGIN_L + CONTENT_W, 28, {
      size: 8.5,
      color: COLOR_MUTED,
    });
    page.line(MARGIN_L, 36, MARGIN_L + CONTENT_W, 36, COLOR_BORDER, 0.75);
    return page;
  };

  // =========================================================================
  // 1. TOP BRAND BAR & QUOTATION HEADER (Page 1)
  // =========================================================================
  page.rectFill(0, 0, PAGE_W, 4, COLOR_INDIGO);
  page.rectFill(0, 4, PAGE_W, 1.5, COLOR_GOLD);

  if (logo) {
    page.drawLogoImage(MARGIN_L, 20, 32, logo);
    page.text('AUSTRALIAN B2B PROCUREMENT', MARGIN_L + 2, 62, {
      size: 6.8,
      bold: true,
      color: COLOR_MUTED,
    });
  } else {
    page.text('JESMOND', MARGIN_L, 42, { size: 16, bold: true, color: COLOR_INK });
    page.text('AUSTRALIAN B2B PROCUREMENT', MARGIN_L, 54, {
      size: 7,
      bold: true,
      color: COLOR_MUTED,
    });
  }

  page.textRight('QUOTATION', MARGIN_L + CONTENT_W, 42, {
    size: 22,
    bold: true,
    color: COLOR_INK,
  });

  const statusKey = (input.status || 'DRAFT').toUpperCase();
  const statusStyle = QUOTE_STATUS_STYLES[statusKey] ?? {
    label: statusKey.replace(/_/g, ' '),
    bg: COLOR_LAVENDER_BG,
    border: COLOR_BORDER,
    text: COLOR_INK,
  };
  const badgeTextW = measureTextWidth(statusStyle.label, 8, true);
  const badgeW = badgeTextW + 16;
  const badgeH = 16;
  const badgeX = MARGIN_L + CONTENT_W - badgeW;
  const badgeTopY = 50;
  page.rectFillStroke(
    badgeX,
    badgeTopY,
    badgeW,
    badgeH,
    statusStyle.bg,
    statusStyle.border,
    0.75,
  );
  page.text(statusStyle.label, badgeX + 8, badgeTopY + 11, {
    size: 8,
    bold: true,
    color: statusStyle.text,
  });

  // Compact Metadata Bar
  const metaTopY = 76;
  const metaH = 38;
  page.rectFillStroke(
    MARGIN_L,
    metaTopY,
    CONTENT_W,
    metaH,
    COLOR_SURFACE_ALT,
    COLOR_BORDER,
    0.75,
  );
  const colW = CONTENT_W / 4;
  const metaCols = [
    { label: 'QUOTATION NUMBER', value: `${input.quoteNumber} (v${input.version})` },
    { label: 'RFQ NUMBER', value: input.rfqNumber },
    { label: 'ISSUED DATE', value: formatDisplayDate(input.createdAt) },
    { label: 'VALID UNTIL', value: formatDisplayDate(input.validUntil) },
  ];
  metaCols.forEach((col, idx) => {
    const cx = MARGIN_L + idx * colW + 10;
    if (idx > 0) {
      page.line(
        MARGIN_L + idx * colW,
        metaTopY + 6,
        MARGIN_L + idx * colW,
        metaTopY + metaH - 6,
        COLOR_BORDER,
        0.5,
      );
    }
    page.text(col.label, cx, metaTopY + 13, {
      size: 7,
      bold: true,
      color: COLOR_MUTED,
    });
    const valSize = measureTextWidth(col.value, 9, true) > colW - 18 ? 7.8 : 9;
    page.text(col.value, cx, metaTopY + 28, {
      size: valSize,
      bold: true,
      color: COLOR_INK,
    });
  });

  page.text(`RFQ: ${input.rfqTitle}`, MARGIN_L + 2, 124, {
    size: 8.5,
    bold: true,
    color: COLOR_BODY,
  });

  // =========================================================================
  // 2. FROM (VENDOR) & QUOTED FOR (BUYER) CARDS
  // =========================================================================
  const partyTopY = 134;
  const gap = 15;
  const cardW = (CONTENT_W - gap) / 2;

  const profileName = (input.vendorProfileName || '').trim();
  const orgName = (input.vendorOrganizationName || '').trim();
  const primaryVendorName = profileName || orgName || 'Vendor';
  const showLegalEntity =
    Boolean(orgName) &&
    Boolean(profileName) &&
    orgName.toLowerCase() !== profileName.toLowerCase();

  const vendorDetailLines: Array<{ text: string; bold?: boolean; color?: Rgb }> = [];
  for (const l of wrapText(primaryVendorName, cardW - 20, 10, true)) {
    vendorDetailLines.push({ text: l, bold: true, color: COLOR_INK });
  }
  if (showLegalEntity) {
    for (const l of wrapText(`Legal Entity: ${orgName}`, cardW - 20, 8.5, false)) {
      vendorDetailLines.push({ text: l, color: COLOR_BODY });
    }
  }
  if (input.vendorAbn) {
    vendorDetailLines.push({ text: `ABN: ${input.vendorAbn}`, color: COLOR_BODY });
  }
  if (input.vendorLocationName) {
    for (const l of wrapText(`Branch: ${input.vendorLocationName}`, cardW - 20, 8.5, false)) {
      vendorDetailLines.push({ text: l, color: COLOR_BODY });
    }
  }
  if (input.vendorLocationAddress) {
    const addr = input.vendorPostcode
      ? `${input.vendorLocationAddress}, ${input.vendorPostcode}`
      : input.vendorLocationAddress;
    for (const l of wrapText(addr, cardW - 20, 8.5, false)) {
      vendorDetailLines.push({ text: l, color: COLOR_MUTED });
    }
  }

  const buyerDetailLines: Array<{ text: string; bold?: boolean; color?: Rgb }> = [];
  for (const l of wrapText(input.buyerOrganizationName || 'Buyer', cardW - 20, 10, true)) {
    buyerDetailLines.push({ text: l, bold: true, color: COLOR_INK });
  }
  if (input.buyerAbn) {
    buyerDetailLines.push({ text: `ABN: ${input.buyerAbn}`, color: COLOR_BODY });
  }
  if (input.buyerBranchName) {
    for (const l of wrapText(`Branch: ${input.buyerBranchName}`, cardW - 20, 8.5, false)) {
      buyerDetailLines.push({ text: l, color: COLOR_BODY });
    }
  }

  const maxPartyLines = Math.max(vendorDetailLines.length, buyerDetailLines.length, 2);
  const partyCardH = 26 + maxPartyLines * 13 + 8;

  page.rectFill(MARGIN_L + 0.5, partyTopY + 0.5, cardW - 1, 20, COLOR_LAVENDER_BG);
  page.rectStroke(MARGIN_L, partyTopY, cardW, partyCardH, COLOR_BORDER, 0.75);
  page.line(MARGIN_L, partyTopY + 20.5, MARGIN_L + cardW, partyTopY + 20.5, COLOR_BORDER, 0.5);
  page.text('FROM - VENDOR', MARGIN_L + 10, partyTopY + 13.5, {
    size: 7.5,
    bold: true,
    color: COLOR_INDIGO,
  });
  vendorDetailLines.forEach((line, i) => {
    page.text(line.text, MARGIN_L + 10, partyTopY + 35 + i * 13, {
      size: line.bold ? 10 : 8.5,
      bold: line.bold,
      color: line.color ?? COLOR_BODY,
    });
  });

  const buyerX = MARGIN_L + cardW + gap;
  page.rectFill(buyerX + 0.5, partyTopY + 0.5, cardW - 1, 20, COLOR_LAVENDER_BG);
  page.rectStroke(buyerX, partyTopY, cardW, partyCardH, COLOR_BORDER, 0.75);
  page.line(buyerX, partyTopY + 20.5, buyerX + cardW, partyTopY + 20.5, COLOR_BORDER, 0.5);
  page.text('QUOTED FOR - BUYER', buyerX + 10, partyTopY + 13.5, {
    size: 7.5,
    bold: true,
    color: COLOR_INDIGO,
  });
  buyerDetailLines.forEach((line, i) => {
    page.text(line.text, buyerX + 10, partyTopY + 35 + i * 13, {
      size: line.bold ? 10 : 8.5,
      bold: line.bold,
      color: line.color ?? COLOR_BODY,
    });
  });

  // =========================================================================
  // 3. QUOTATION ITEMS TABLE
  // =========================================================================
  const colDescX = MARGIN_L + 8;
  const colDescW = 228;
  const colQtyRightX = MARGIN_L + 286;
  const colUnitX = MARGIN_L + 298;
  const colUnitPriceRightX = MARGIN_L + 424;
  const colTotalRightX = MARGIN_L + CONTENT_W - 8;

  const drawItemsTableHeader = (targetPage: PdfPageCanvas, topY: number): number => {
    const h = 23;
    targetPage.rectFill(MARGIN_L, topY, CONTENT_W, h, COLOR_LAVENDER_BG);
    targetPage.line(MARGIN_L, topY, MARGIN_L + CONTENT_W, topY, COLOR_BORDER, 0.75);
    targetPage.line(MARGIN_L, topY + h, MARGIN_L + CONTENT_W, topY + h, COLOR_GOLD, 1.25);

    const textY = topY + 15;
    targetPage.text('ITEM / DESCRIPTION', colDescX, textY, {
      size: 7.8,
      bold: true,
      color: COLOR_INDIGO,
    });
    targetPage.textRight('QTY', colQtyRightX, textY, {
      size: 7.8,
      bold: true,
      color: COLOR_INDIGO,
    });
    targetPage.text('UNIT', colUnitX, textY, {
      size: 7.8,
      bold: true,
      color: COLOR_INDIGO,
    });
    targetPage.textRight('UNIT PRICE', colUnitPriceRightX, textY, {
      size: 7.8,
      bold: true,
      color: COLOR_INDIGO,
    });
    targetPage.textRight('LINE TOTAL', colTotalRightX, textY, {
      size: 7.8,
      bold: true,
      color: COLOR_INDIGO,
    });
    return topY + h;
  };

  let cursorY = partyTopY + partyCardH + 16;
  cursorY = drawItemsTableHeader(page, cursorY);

  if (input.items.length === 0) {
    page.text('No line items recorded on this quotation.', colDescX, cursorY + 17, {
      size: 9,
      color: COLOR_MUTED,
    });
    page.line(MARGIN_L, cursorY + 28, MARGIN_L + CONTENT_W, cursorY + 28, COLOR_BORDER, 0.5);
    cursorY += 28;
  } else {
    input.items.forEach((item) => {
      const nameLines = wrapText(item.itemName || 'Item', colDescW, 9, true);
      const noteLines = item.notes
        ? wrapText(item.notes, colDescW, 7.6, false)
        : [];
      const rowH = Math.max(24, 11 + nameLines.length * 11.5 + noteLines.length * 10 + 4);

      if (cursorY + rowH > MAX_CONTENT_Y - 120) {
        startNewPage();
        cursorY = drawItemsTableHeader(page, 48);
      }

      let ty = cursorY + 14;
      nameLines.forEach((nl) => {
        page.text(nl, colDescX, ty, { size: 9, bold: true, color: COLOR_INK });
        ty += 11.5;
      });
      noteLines.forEach((nl) => {
        page.text(nl, colDescX, ty, { size: 7.6, color: COLOR_MUTED });
        ty += 10;
      });

      const numY = cursorY + 14;
      page.textRight(String(item.quantity), colQtyRightX, numY, {
        size: 9,
        color: COLOR_BODY,
      });
      page.text((item.unitOfMeasure || 'unit').slice(0, 12), colUnitX, numY, {
        size: 8.5,
        color: COLOR_MUTED,
      });
      page.textRight(formatMoney(item.unitPriceMinor, input.currency), colUnitPriceRightX, numY, {
        size: 9,
        color: COLOR_BODY,
      });
      page.textRight(formatMoney(item.lineTotalMinor, input.currency), colTotalRightX, numY, {
        size: 9,
        bold: true,
        color: COLOR_INK,
      });

      cursorY += rowH;
      page.line(MARGIN_L, cursorY, MARGIN_L + CONTENT_W, cursorY, COLOR_BORDER, 0.45);
    });
  }

  // =========================================================================
  // 4. TOTALS SUMMARY & NOTES
  // =========================================================================
  cursorY += 16;
  if (cursorY + 110 > MAX_CONTENT_Y) {
    startNewPage();
    cursorY = 52;
  }

  const totalsW = 228;
  const totalsX = MARGIN_L + CONTENT_W - totalsW;
  const totalsRows = [
    { label: 'Subtotal', value: formatMoney(input.subtotalMinor, input.currency) },
    { label: 'Tax / GST', value: formatMoney(input.taxMinor, input.currency) },
  ];
  const totalsH = 18 + totalsRows.length * 16 + 26;

  page.rectFillStroke(totalsX, cursorY, totalsW, totalsH, COLOR_SURFACE_ALT, COLOR_BORDER, 0.75);
  let rowY = cursorY + 18;
  totalsRows.forEach((row) => {
    page.text(row.label, totalsX + 12, rowY, { size: 8.8, color: COLOR_MUTED });
    page.textRight(row.value, totalsX + totalsW - 12, rowY, {
      size: 9,
      bold: true,
      color: COLOR_INK,
    });
    rowY += 16;
  });

  page.line(totalsX + 10, rowY - 4, totalsX + totalsW - 10, rowY - 4, COLOR_GOLD, 1);
  page.text('QUOTATION TOTAL', totalsX + 12, rowY + 12, {
    size: 9.5,
    bold: true,
    color: COLOR_INDIGO,
  });
  page.textRight(formatMoney(input.totalMinor, input.currency), totalsX + totalsW - 12, rowY + 12, {
    size: 11,
    bold: true,
    color: COLOR_INK,
  });

  if (input.vendorNotes?.trim()) {
    const notesW = CONTENT_W - totalsW - 18;
    const noteLines = wrapText(input.vendorNotes.trim(), notesW - 16, 8.2, false);
    const notesH = Math.max(totalsH, 24 + noteLines.length * 11 + 8);
    page.rectStroke(MARGIN_L, cursorY, notesW, notesH, COLOR_BORDER, 0.75);
    page.text('VENDOR NOTES', MARGIN_L + 10, cursorY + 15, {
      size: 7.5,
      bold: true,
      color: COLOR_INDIGO,
    });
    noteLines.forEach((nl, i) => {
      page.text(nl, MARGIN_L + 10, cursorY + 30 + i * 11, {
        size: 8.2,
        color: COLOR_BODY,
      });
    });
  }

  // Footer on every page
  const totalPages = pages.length;
  pages.forEach((p, idx) => {
    const fy = 841.89 - 26;
    p.line(MARGIN_L, fy - 10, MARGIN_L + CONTENT_W, fy - 10, COLOR_BORDER, 0.5);
    p.text(
      `Generated by Jesmond B2B Procurement  |  Quotation ${input.quoteNumber} (v${input.version})`,
      MARGIN_L,
      fy,
      { size: 7.5, color: COLOR_MUTED },
    );
    p.textRight(`Page ${idx + 1} of ${totalPages}`, MARGIN_L + CONTENT_W, fy, {
      size: 7.5,
      color: COLOR_MUTED,
    });
  });

  return assemblePdfDocument(pages, logo);
}
