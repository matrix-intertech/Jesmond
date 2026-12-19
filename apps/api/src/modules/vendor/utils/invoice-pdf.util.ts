import * as fs from 'fs';
import * as path from 'path';
import * as zlib from 'zlib';

export interface InvoicePdfInput {
  invoiceNumber: string;
  effectiveStatus: string;
  paymentStatus?: string;
  invoiceDate: Date | string;
  dueDate: Date | string;
  currency: string;
  subtotalMinor: number;
  taxMinor?: number | null;
  totalMinor: number;
  amountPaidMinor: number;
  pendingVerificationMinor: number;
  balanceDueMinor: number;
  notes?: string | null;
  createdByName?: string | null;
  orderNumber: string;
  vendorProfileName: string;
  vendorOrganizationName: string;
  vendorAbn?: string | null;
  vendorLocationName?: string | null;
  vendorLocationAddress?: string | null;
  vendorPostcode?: string | null;
  buyerOrganizationName: string;
  buyerAbn?: string | null;
  items: Array<{
    offeringName: string;
    description?: string | null;
    sku?: string | null;
    unitOfMeasure?: string | null;
    quantity: number;
    unitPriceMinor: number;
    lineTotalMinor: number;
  }>;
  payments?: Array<{
    amountMinor: number;
    currency: string;
    paymentMethod: string;
    status: string;
    externalReference?: string | null;
    paidAt: Date | string;
  }>;
}

// A4 Portrait in PDF points (72 dpi)
export const PAGE_W = 595.28;
export const PAGE_H = 841.89;
export const MARGIN_L = 40;
export const MARGIN_R = 40;
export const CONTENT_W = PAGE_W - MARGIN_L - MARGIN_R; // 515.28
export const BOTTOM_MARGIN = 54;
export const MAX_CONTENT_Y = PAGE_H - BOTTOM_MARGIN;

// Jesmond Brand & UI Palette (0..1 RGB)
export type Rgb = readonly [number, number, number];
export const COLOR_INDIGO: Rgb = [0.184, 0.102, 0.659]; // #2F1AA8
export const COLOR_INK: Rgb = [0.09, 0.071, 0.302]; // #17124D
export const COLOR_BODY: Rgb = [0.176, 0.192, 0.259]; // #2D3142
export const COLOR_MUTED: Rgb = [0.392, 0.455, 0.545]; // #64748B
export const COLOR_GOLD: Rgb = [0.773, 0.608, 0.153]; // #C59B27
export const COLOR_LAVENDER_BG: Rgb = [0.961, 0.949, 1.0]; // #F5F2FF
export const COLOR_SURFACE_ALT: Rgb = [0.976, 0.98, 0.992]; // #F9FAFD
export const COLOR_BORDER: Rgb = [0.863, 0.886, 0.922]; // #DCE2EB

interface StatusStyle {
  label: string;
  bg: Rgb;
  border: Rgb;
  text: Rgb;
}

const STATUS_STYLES: Record<string, StatusStyle> = {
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
  PARTIALLY_PAID: {
    label: 'PARTIALLY PAID',
    bg: [0.996, 0.953, 0.78],
    border: [0.988, 0.827, 0.302],
    text: [0.573, 0.251, 0.055],
  },
  PAID: {
    label: 'PAID',
    bg: [0.863, 0.988, 0.906],
    border: [0.525, 0.937, 0.675],
    text: [0.086, 0.396, 0.204],
  },
  OVERDUE: {
    label: 'OVERDUE',
    bg: [0.996, 0.886, 0.886],
    border: [0.988, 0.647, 0.647],
    text: [0.6, 0.106, 0.106],
  },
  CANCELLED: {
    label: 'CANCELLED',
    bg: [0.953, 0.957, 0.965],
    border: [0.82, 0.835, 0.859],
    text: [0.42, 0.447, 0.502],
  },
};

// =========================================================================
// PNG -> PDF Image XObject (with /SMask alpha support, zero external deps)
// =========================================================================

interface EmbeddedPngXObject {
  width: number;
  height: number;
  rgbCompressed: Buffer;
  alphaCompressed: Buffer | null;
}

let cachedLogoXObject: EmbeddedPngXObject | null | undefined;

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function decodePngToPdfStreams(pngBuffer: Buffer): EmbeddedPngXObject | null {
  const PNG_SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  if (pngBuffer.length < 33 || !pngBuffer.subarray(0, 8).equals(PNG_SIG)) {
    return null;
  }

  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idatChunks: Buffer[] = [];

  while (offset + 12 <= pngBuffer.length) {
    const length = pngBuffer.readUInt32BE(offset);
    const type = pngBuffer.toString('ascii', offset + 4, offset + 8);
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > pngBuffer.length) break;

    if (type === 'IHDR' && length >= 13) {
      width = pngBuffer.readUInt32BE(dataStart);
      height = pngBuffer.readUInt32BE(dataStart + 4);
      bitDepth = pngBuffer[dataStart + 8];
      colorType = pngBuffer[dataStart + 9];
    } else if (type === 'IDAT') {
      idatChunks.push(pngBuffer.subarray(dataStart, dataEnd));
    } else if (type === 'IEND') {
      break;
    }
    offset = dataEnd + 4;
  }

  if (!width || !height || bitDepth !== 8 || (colorType !== 6 && colorType !== 2)) {
    return null;
  }

  const channels = colorType === 6 ? 4 : 3;
  const raw = zlib.inflateSync(Buffer.concat(idatChunks));
  const stride = width * channels;
  const unfiltered = Buffer.alloc(height * stride);

  let srcOffset = 0;
  for (let row = 0; row < height; row += 1) {
    const filterType = raw[srcOffset++];
    const rowStart = row * stride;
    const prevRowStart = (row - 1) * stride;

    for (let x = 0; x < stride; x += 1) {
      const val = raw[srcOffset++];
      const a = x >= channels ? unfiltered[rowStart + x - channels] : 0;
      const b = row > 0 ? unfiltered[prevRowStart + x] : 0;
      const c = row > 0 && x >= channels ? unfiltered[prevRowStart + x - channels] : 0;

      let recon = val;
      if (filterType === 1) recon = (val + a) & 0xff;
      else if (filterType === 2) recon = (val + b) & 0xff;
      else if (filterType === 3) recon = (val + Math.floor((a + b) / 2)) & 0xff;
      else if (filterType === 4) recon = (val + paethPredictor(a, b, c)) & 0xff;

      unfiltered[rowStart + x] = recon;
    }
  }

  const pixelCount = width * height;
  const rgb = Buffer.allocUnsafe(pixelCount * 3);
  const alpha = colorType === 6 ? Buffer.allocUnsafe(pixelCount) : null;

  for (let i = 0; i < pixelCount; i += 1) {
    const srcIdx = i * channels;
    const dstIdx = i * 3;
    rgb[dstIdx] = unfiltered[srcIdx];
    rgb[dstIdx + 1] = unfiltered[srcIdx + 1];
    rgb[dstIdx + 2] = unfiltered[srcIdx + 2];
    if (alpha) {
      alpha[i] = unfiltered[srcIdx + 3];
    }
  }

  return {
    width,
    height,
    rgbCompressed: zlib.deflateSync(rgb),
    alphaCompressed: alpha ? zlib.deflateSync(alpha) : null,
  };
}

export function getJesmondLogoXObject(): EmbeddedPngXObject | null {
  if (cachedLogoXObject !== undefined) {
    return cachedLogoXObject;
  }

  const candidates = [
    path.resolve(__dirname, '../assets/jesmond-logo.png'),
    path.resolve(process.cwd(), 'apps/api/src/modules/vendor/assets/jesmond-logo.png'),
    path.resolve(process.cwd(), 'src/modules/vendor/assets/jesmond-logo.png'),
    path.resolve(process.cwd(), 'apps/web/public/assets/logo_navbar.png'),
  ];

  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) {
        const parsed = decodePngToPdfStreams(fs.readFileSync(candidate));
        if (parsed) {
          cachedLogoXObject = parsed;
          return parsed;
        }
      }
    } catch {
      // Try next candidate
    }
  }

  cachedLogoXObject = null;
  return null;
}

// =========================================================================
// Standard Adobe Helvetica (F1/F3) and Helvetica-Bold (F2) character widths
// =========================================================================

const HELVETICA_WIDTHS: number[] = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
  1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
  333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556,
  556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];

const HELVETICA_BOLD_WIDTHS: number[] = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611,
  975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556,
  333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611,
  611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584,
];

function sanitizePdfText(value: string): string {
  return value
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2022/g, '*')
    .replace(/\r?\n/g, ' ')
    .replace(/[^\x20-\x7E]/g, '?');
}

function escapePdfText(value: string): string {
  return sanitizePdfText(value)
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

export function measureTextWidth(text: string, fontSize: number, bold = false): number {
  const clean = sanitizePdfText(text);
  const table = bold ? HELVETICA_BOLD_WIDTHS : HELVETICA_WIDTHS;
  let total = 0;
  for (let i = 0; i < clean.length; i += 1) {
    const code = clean.charCodeAt(i);
    const w = code >= 32 && code <= 126 ? (table[code - 32] ?? 556) : 556;
    total += w;
  }
  return (total * fontSize) / 1000;
}

export function wrapText(text: string, maxWidth: number, fontSize: number, bold = false): string[] {
  const clean = sanitizePdfText(text).trim();
  if (!clean) return [];
  const words = clean.split(/\s+/);
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (measureTextWidth(candidate, fontSize, bold) <= maxWidth) {
      current = candidate;
    } else {
      if (current) {
        lines.push(current);
        current = '';
      }
      if (measureTextWidth(word, fontSize, bold) <= maxWidth) {
        current = word;
      } else {
        let chunk = '';
        for (const ch of word) {
          if (measureTextWidth(chunk + ch, fontSize, bold) > maxWidth && chunk) {
            lines.push(chunk);
            chunk = ch;
          } else {
            chunk += ch;
          }
        }
        current = chunk;
      }
    }
  }
  if (current) lines.push(current);
  return lines;
}

export function formatMoney(minor: number, currency: string): string {
  const neg = minor < 0 ? '-' : '';
  const abs = Math.abs(minor);
  const fixed = (abs / 100).toFixed(2);
  const [whole, dec] = fixed.split('.');
  const withCommas = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${neg}${currency.toUpperCase()} ${withCommas}.${dec}`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function formatDisplayDate(val: Date | string): string {
  const d = val instanceof Date ? val : new Date(val);
  if (Number.isNaN(d.getTime())) return String(val);
  const day = String(d.getUTCDate()).padStart(2, '0');
  const mon = MONTHS[d.getUTCMonth()] ?? 'Jan';
  const year = d.getUTCFullYear();
  return `${day} ${mon} ${year}`;
}

export function formatPaymentMethod(method: string): string {
  return method
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

/** Converts top-down Y (0 at top of A4) to PDF bottom-up Y. */
function py(topY: number): number {
  return Number((PAGE_H - topY).toFixed(2));
}

function fmtRgb(rgb: Rgb): string {
  return `${rgb[0].toFixed(3)} ${rgb[1].toFixed(3)} ${rgb[2].toFixed(3)}`;
}

export class PdfPageCanvas {
  readonly ops: string[] = [];

  rectFill(x: number, topY: number, w: number, h: number, fill: Rgb): void {
    const bottomY = PAGE_H - (topY + h);
    this.ops.push(
      `q ${fmtRgb(fill)} rg ${x.toFixed(2)} ${bottomY.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f Q`,
    );
  }

  rectStroke(x: number, topY: number, w: number, h: number, stroke: Rgb, lineWidth = 0.75): void {
    const bottomY = PAGE_H - (topY + h);
    this.ops.push(
      `q ${lineWidth} w ${fmtRgb(stroke)} RG ${x.toFixed(2)} ${bottomY.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re S Q`,
    );
  }

  rectFillStroke(
    x: number,
    topY: number,
    w: number,
    h: number,
    fill: Rgb,
    stroke: Rgb,
    lineWidth = 0.75,
  ): void {
    const bottomY = PAGE_H - (topY + h);
    this.ops.push(
      `q ${lineWidth} w ${fmtRgb(fill)} rg ${fmtRgb(stroke)} RG ${x.toFixed(2)} ${bottomY.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re B Q`,
    );
  }

  line(x1: number, topY1: number, x2: number, topY2: number, stroke: Rgb, lineWidth = 0.75): void {
    this.ops.push(
      `q ${lineWidth} w ${fmtRgb(stroke)} RG ${x1.toFixed(2)} ${py(topY1)} m ${x2.toFixed(2)} ${py(topY2)} l S Q`,
    );
  }

  text(
    str: string,
    x: number,
    baselineTopY: number,
    opts: { size?: number; bold?: boolean; italic?: boolean; color?: Rgb } = {},
  ): void {
    const size = opts.size ?? 9.5;
    const font = opts.bold ? '/F2' : opts.italic ? '/F3' : '/F1';
    const color = opts.color ?? COLOR_BODY;
    this.ops.push(
      `BT ${font} ${size} Tf ${fmtRgb(color)} rg 1 0 0 1 ${x.toFixed(2)} ${py(baselineTopY)} Tm (${escapePdfText(str)}) Tj ET`,
    );
  }

  textRight(
    str: string,
    rightX: number,
    baselineTopY: number,
    opts: { size?: number; bold?: boolean; italic?: boolean; color?: Rgb } = {},
  ): void {
    const size = opts.size ?? 9.5;
    const w = measureTextWidth(str, size, Boolean(opts.bold));
    this.text(str, rightX - w, baselineTopY, opts);
  }

  drawLogoImage(x: number, topY: number, targetHeight: number, logo: EmbeddedPngXObject): void {
    const aspect = logo.width / logo.height;
    const w = targetHeight * aspect;
    const bottomY = PAGE_H - (topY + targetHeight);
    this.ops.push(
      `q ${w.toFixed(2)} 0 0 ${targetHeight.toFixed(2)} ${x.toFixed(2)} ${bottomY.toFixed(2)} cm /Im1 Do Q`,
    );
  }

  drawCenteredWatermark(logo: EmbeddedPngXObject): void {
    const wmW = 350;
    const wmH = wmW * (logo.height / logo.width);
    const wmX = (PAGE_W - wmW) / 2;
    const wmBottomY = (PAGE_H - wmH) / 2;
    this.ops.push(
      `q /GS1 gs ${wmW.toFixed(2)} 0 0 ${wmH.toFixed(2)} ${wmX.toFixed(2)} ${wmBottomY.toFixed(2)} cm /Im1 Do Q`,
    );
  }
}

/**
 * Generates a polished, multi-page A4 PDF 1.4 document representing an
 * Australian B2B vendor procurement invoice with embedded Jesmond logo
 * and low-opacity centered watermark on every page.
 */
export function buildVendorInvoicePdfBuffer(input: InvoicePdfInput): Buffer {
  const logo = getJesmondLogoXObject();
  const pages: PdfPageCanvas[] = [];

  const createPageCanvas = (): PdfPageCanvas => {
    const p = new PdfPageCanvas();
    // Draw centered low-opacity watermark FIRST so it remains behind all content
    if (logo) {
      p.drawCenteredWatermark(logo);
    }
    return p;
  };

  let page = createPageCanvas();
  pages.push(page);

  const startNewPage = (): PdfPageCanvas => {
    page = createPageCanvas();
    pages.push(page);
    // Top brand accent strip on continuation pages
    page.rectFill(0, 0, PAGE_W, 3.5, COLOR_INDIGO);
    page.rectFill(0, 3.5, PAGE_W, 1.5, COLOR_GOLD);
    page.text(`INVOICE ${input.invoiceNumber}`, MARGIN_L, 28, {
      size: 10,
      bold: true,
      color: COLOR_INK,
    });
    page.textRight(`Order: ${input.orderNumber}  (Continued)`, MARGIN_L + CONTENT_W, 28, {
      size: 8.5,
      color: COLOR_MUTED,
    });
    page.line(MARGIN_L, 36, MARGIN_L + CONTENT_W, 36, COLOR_BORDER, 0.75);
    return page;
  };

  // =========================================================================
  // 1. TOP BRAND BAR & INVOICE HEADER (Page 1)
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

  // Right-aligned INVOICE title + Status pill
  page.textRight('INVOICE', MARGIN_L + CONTENT_W, 42, {
    size: 22,
    bold: true,
    color: COLOR_INK,
  });

  const statusKey = (input.effectiveStatus || 'DRAFT').toUpperCase();
  const statusStyle = STATUS_STYLES[statusKey] ?? {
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
  page.rectFillStroke(badgeX, badgeTopY, badgeW, badgeH, statusStyle.bg, statusStyle.border, 0.75);
  page.text(statusStyle.label, badgeX + 8, badgeTopY + 11, {
    size: 8,
    bold: true,
    color: statusStyle.text,
  });

  // Compact Metadata Bar
  const metaTopY = 76;
  const metaH = 38;
  page.rectFillStroke(MARGIN_L, metaTopY, CONTENT_W, metaH, COLOR_SURFACE_ALT, COLOR_BORDER, 0.75);
  const colW = CONTENT_W / 4;
  const metaCols = [
    { label: 'INVOICE NUMBER', value: input.invoiceNumber },
    { label: 'PROCUREMENT ORDER', value: input.orderNumber },
    { label: 'INVOICE DATE', value: formatDisplayDate(input.invoiceDate) },
    { label: 'DUE DATE', value: formatDisplayDate(input.dueDate) },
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
    page.text(col.label, cx, metaTopY + 13, { size: 7, bold: true, color: COLOR_MUTED });
    const valSize = measureTextWidth(col.value, 9, true) > colW - 18 ? 7.8 : 9;
    page.text(col.value, cx, metaTopY + 28, { size: valSize, bold: true, color: COLOR_INK });
  });

  const generatedByText = `Generated By: ${input.createdByName?.trim() || 'Not available'}`;
  page.text(generatedByText, MARGIN_L + 2, 124, {
    size: 8.2,
    bold: true,
    color: COLOR_BODY,
  });

  // =========================================================================
  // 2. FROM (VENDOR) & BILL TO (BUYER) CARDS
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

  const maxPartyLines = Math.max(vendorDetailLines.length, buyerDetailLines.length, 2);
  const partyCardH = 26 + maxPartyLines * 13 + 8;

  // Draw Vendor Card (border-only body so watermark stays subtly visible if overlapping)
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

  // Draw Buyer Card
  const buyerX = MARGIN_L + cardW + gap;
  page.rectFill(buyerX + 0.5, partyTopY + 0.5, cardW - 1, 20, COLOR_LAVENDER_BG);
  page.rectStroke(buyerX, partyTopY, cardW, partyCardH, COLOR_BORDER, 0.75);
  page.line(buyerX, partyTopY + 20.5, buyerX + cardW, partyTopY + 20.5, COLOR_BORDER, 0.5);
  page.text('BILL TO - BUYER', buyerX + 10, partyTopY + 13.5, {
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
  // 3. INVOICE ITEMS TABLE (Multi-page with Repeated Header)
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
    targetPage.text('DESCRIPTION', colDescX, textY, { size: 7.8, bold: true, color: COLOR_INDIGO });
    targetPage.textRight('QTY', colQtyRightX, textY, { size: 7.8, bold: true, color: COLOR_INDIGO });
    targetPage.text('UNIT', colUnitX, textY, { size: 7.8, bold: true, color: COLOR_INDIGO });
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
    const emptyH = 28;
    page.text('No line items recorded on this procurement order.', colDescX, cursorY + 17, {
      size: 9,
      italic: true,
      color: COLOR_MUTED,
    });
    page.line(MARGIN_L, cursorY + emptyH, MARGIN_L + CONTENT_W, cursorY + emptyH, COLOR_BORDER, 0.6);
    cursorY += emptyH;
  } else {
    input.items.forEach((item) => {
      const nameLines = wrapText(item.offeringName || 'Item', colDescW, 9, true);
      const subParts: string[] = [];
      if (item.sku) subParts.push(`SKU: ${item.sku}`);
      if (item.description && item.description.trim()) subParts.push(item.description.trim());
      const subText = subParts.join(' - ');
      const subLines = subText ? wrapText(subText, colDescW, 7.8, false) : [];

      const rowH = Math.max(24, 10 + nameLines.length * 11.5 + subLines.length * 10 + 6);

      if (cursorY + rowH > MAX_CONTENT_Y) {
        page = startNewPage();
        cursorY = drawItemsTableHeader(page, 48);
      }

      let lineY = cursorY + 15;
      for (const nl of nameLines) {
        page.text(nl, colDescX, lineY, { size: 9, bold: true, color: COLOR_INK });
        lineY += 11.5;
      }
      for (const sl of subLines) {
        page.text(sl, colDescX, lineY, { size: 7.8, color: COLOR_MUTED });
        lineY += 10;
      }

      const numBaselineY = cursorY + 15;
      page.textRight(String(item.quantity), colQtyRightX, numBaselineY, {
        size: 9,
        color: COLOR_BODY,
      });
      const unitLabel = (item.unitOfMeasure || 'unit').slice(0, 12);
      page.text(unitLabel, colUnitX, numBaselineY, { size: 8.5, color: COLOR_MUTED });
      page.textRight(formatMoney(item.unitPriceMinor, input.currency), colUnitPriceRightX, numBaselineY, {
        size: 9,
        color: COLOR_BODY,
      });
      page.textRight(formatMoney(item.lineTotalMinor, input.currency), colTotalRightX, numBaselineY, {
        size: 9,
        bold: true,
        color: COLOR_INK,
      });

      page.line(MARGIN_L, cursorY + rowH, MARGIN_L + CONTENT_W, cursorY + rowH, COLOR_BORDER, 0.5);
      cursorY += rowH;
    });
  }

  // =========================================================================
  // 4. PAYMENT INFORMATION & FINANCIAL SUMMARY
  // =========================================================================
  const summaryRows: Array<{ label: string; value: string; bold?: boolean; highlight?: boolean }> = [
    { label: 'Subtotal', value: formatMoney(input.subtotalMinor, input.currency) },
  ];
  if (typeof input.taxMinor === 'number' && input.taxMinor > 0) {
    summaryRows.push({ label: 'GST / Tax', value: formatMoney(input.taxMinor, input.currency) });
  }
  summaryRows.push(
    { label: 'Invoice Total', value: formatMoney(input.totalMinor, input.currency), bold: true },
    { label: 'Amount Paid (Confirmed)', value: formatMoney(input.amountPaidMinor, input.currency) },
    {
      label: 'Balance Due',
      value: formatMoney(input.balanceDueMinor, input.currency),
      bold: true,
      highlight: true,
    },
  );

  const visiblePayments = (input.payments ?? []).slice(0, 3);
  const paymentLinesCount =
    3 +
    (input.paymentStatus ? 1 : 0) +
    (input.pendingVerificationMinor > 0 ? 1 : 0) +
    (visiblePayments.length > 0 ? visiblePayments.length + 1 : 0);
  const paymentCardH = 26 + paymentLinesCount * 12.5 + 8;
  const summaryCardH = 12 + (summaryRows.length - 1) * 18 + 26 + 8;
  const lowerSectionH = Math.max(paymentCardH, summaryCardH);

  const noteLines = input.notes?.trim()
    ? wrapText(input.notes.trim(), CONTENT_W - 20, 8.5, false)
    : [];
  const notesCardH = noteLines.length > 0 ? 28 + noteLines.length * 11.5 + 8 : 0;
  const neededBottomH = 16 + lowerSectionH + (notesCardH > 0 ? 12 + notesCardH : 0);

  if (cursorY + neededBottomH > MAX_CONTENT_Y) {
    page = startNewPage();
    cursorY = 48;
  } else {
    cursorY += 16;
  }

  const blockTopY = cursorY;
  const leftW = 262;
  const rightW = CONTENT_W - leftW - 14;
  const rightX = MARGIN_L + leftW + 14;

  // Left: Payment Information Card
  page.rectStroke(MARGIN_L, blockTopY, leftW, lowerSectionH, COLOR_BORDER, 0.75);
  page.text('PAYMENT INFORMATION', MARGIN_L + 10, blockTopY + 15, {
    size: 7.8,
    bold: true,
    color: COLOR_INDIGO,
  });
  page.line(MARGIN_L + 10, blockTopY + 21, MARGIN_L + leftW - 10, blockTopY + 21, COLOR_BORDER, 0.5);

  let payY = blockTopY + 34;
  page.text('Method: Offline B2B Settlement (Jesmond Payments)', MARGIN_L + 10, payY, {
    size: 8.3,
    bold: true,
    color: COLOR_BODY,
  });
  payY += 13;
  page.text(`Confirmed Received: ${formatMoney(input.amountPaidMinor, input.currency)}`, MARGIN_L + 10, payY, {
    size: 8.3,
    color: COLOR_BODY,
  });
  payY += 13;
  if (input.paymentStatus) {
    page.text(`Payment Status: ${input.paymentStatus.replace(/_/g, ' ')}`, MARGIN_L + 10, payY, {
      size: 8.3,
      bold: true,
      color: COLOR_BODY,
    });
    payY += 13;
  }
  if (input.pendingVerificationMinor > 0) {
    page.text(
      `Pending Verification: ${formatMoney(input.pendingVerificationMinor, input.currency)}`,
      MARGIN_L + 10,
      payY,
      { size: 8.3, color: COLOR_MUTED },
    );
    payY += 13;
  }
  page.text(`Outstanding Balance: ${formatMoney(input.balanceDueMinor, input.currency)}`, MARGIN_L + 10, payY, {
    size: 8.3,
    bold: true,
    color: COLOR_INK,
  });
  payY += 14;

  if (visiblePayments.length > 0) {
    page.text('Payment References:', MARGIN_L + 10, payY, {
      size: 7.8,
      bold: true,
      color: COLOR_MUTED,
    });
    payY += 11.5;
    for (const p of visiblePayments) {
      const ref = p.externalReference ? ` (${p.externalReference})` : '';
      const dateStr = p.paidAt ? ` • ${formatDisplayDate(p.paidAt)}` : '';
      const line = `* ${formatPaymentMethod(p.paymentMethod)}${ref}${dateStr} - ${formatMoney(p.amountMinor, p.currency)} [${p.status}]`;
      const wrapped = wrapText(line, leftW - 20, 7.6, false);
      if (wrapped[0]) {
        page.text(wrapped[0], MARGIN_L + 10, payY, { size: 7.6, color: COLOR_BODY });
        payY += 11;
      }
    }
  }

  // Right: Financial Summary Box
  page.rectStroke(rightX, blockTopY, rightW, lowerSectionH, COLOR_BORDER, 0.75);
  let sumY = blockTopY + 18;
  summaryRows.forEach((row) => {
    if (row.highlight) {
      const boxTop = blockTopY + lowerSectionH - 30;
      page.rectFill(rightX + 0.5, boxTop, rightW - 1, 29.5, COLOR_LAVENDER_BG);
      page.line(rightX, boxTop, rightX + rightW, boxTop, COLOR_GOLD, 1.25);
      page.text(row.label, rightX + 10, boxTop + 19, {
        size: 10,
        bold: true,
        color: COLOR_INK,
      });
      page.textRight(row.value, rightX + rightW - 10, boxTop + 19, {
        size: 10.5,
        bold: true,
        color: COLOR_INDIGO,
      });
    } else {
      page.text(row.label, rightX + 10, sumY, {
        size: row.bold ? 9.5 : 8.8,
        bold: row.bold,
        color: row.bold ? COLOR_INK : COLOR_BODY,
      });
      page.textRight(row.value, rightX + rightW - 10, sumY, {
        size: row.bold ? 9.5 : 8.8,
        bold: row.bold,
        color: row.bold ? COLOR_INK : COLOR_BODY,
      });
      sumY += 18;
    }
  });

  cursorY = blockTopY + lowerSectionH;

  // =========================================================================
  // 5. VENDOR NOTES (Optional)
  // =========================================================================
  if (noteLines.length > 0) {
    cursorY += 12;
    page.rectStroke(MARGIN_L, cursorY, CONTENT_W, notesCardH, COLOR_BORDER, 0.75);
    page.text('NOTES & INSTRUCTIONS', MARGIN_L + 10, cursorY + 14, {
      size: 7.5,
      bold: true,
      color: COLOR_INDIGO,
    });
    noteLines.forEach((nl, i) => {
      page.text(nl, MARGIN_L + 10, cursorY + 28 + i * 11.5, { size: 8.5, color: COLOR_BODY });
    });
  }

  // =========================================================================
  // 6. STAMP FOOTER & PAGE NUMBERS ON ALL PAGES
  // =========================================================================
  const totalPages = pages.length;
  pages.forEach((p, idx) => {
    const footerRuleY = PAGE_H - 36;
    p.line(MARGIN_L, footerRuleY, MARGIN_L + CONTENT_W, footerRuleY, COLOR_BORDER, 0.75);
    p.text('Thank you for your business.', MARGIN_L, footerRuleY + 13, {
      size: 8.2,
      bold: true,
      color: COLOR_INK,
    });
    p.text('Jesmond Business * Australian B2B Procurement', MARGIN_L, footerRuleY + 23, {
      size: 7.5,
      color: COLOR_MUTED,
    });
    p.textRight(`Page ${idx + 1} of ${totalPages}`, MARGIN_L + CONTENT_W, footerRuleY + 18, {
      size: 8,
      color: COLOR_MUTED,
    });
  });

  // =========================================================================
  // 7. ASSEMBLE MULTI-PAGE PDF 1.4 DOCUMENT (Binary-safe Buffer assembly)
  // =========================================================================
  return assemblePdfDocument(pages, logo);
}

export function assemblePdfDocument(
  pages: PdfPageCanvas[],
  logo: EmbeddedPngXObject | null,
): Buffer {
  // Fixed object IDs:
  // 1: Catalog
  // 2: Pages
  // 3: Font /F1 (Helvetica)
  // 4: Font /F2 (Helvetica-Bold)
  // 5: Font /F3 (Helvetica-Oblique)
  // 6: ExtGState /GS1 (5.5% opacity for watermark)
  // 7: (optional) Image /SMask for logo alpha
  // 8: (optional) Image /Im1 for logo RGB
  const hasLogo = Boolean(logo);
  const smaskObjId = hasLogo && logo!.alphaCompressed ? 7 : null;
  const imgObjId = hasLogo ? (smaskObjId ? 8 : 7) : null;
  const firstPageObjId = imgObjId ? imgObjId + 1 : 7;

  const pageObjIds = pages.map((_, idx) => firstPageObjId + idx * 2);

  const objectBuffers: Buffer[] = [];
  objectBuffers.push(Buffer.from('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n', 'utf8'));
  objectBuffers.push(
    Buffer.from(
      `2 0 obj\n<< /Type /Pages /Kids [${pageObjIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>\nendobj\n`,
      'utf8',
    ),
  );
  objectBuffers.push(
    Buffer.from(
      '3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n',
      'utf8',
    ),
  );
  objectBuffers.push(
    Buffer.from(
      '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj\n',
      'utf8',
    ),
  );
  objectBuffers.push(
    Buffer.from(
      '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Oblique /Encoding /WinAnsiEncoding >>\nendobj\n',
      'utf8',
    ),
  );
  objectBuffers.push(
    Buffer.from('6 0 obj\n<< /Type /ExtGState /ca 0.055 /CA 0.055 >>\nendobj\n', 'utf8'),
  );

  if (logo && imgObjId) {
    if (logo.alphaCompressed && smaskObjId) {
      objectBuffers.push(
        Buffer.concat([
          Buffer.from(
            `${smaskObjId} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${logo.width} /Height ${logo.height} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /Length ${logo.alphaCompressed.length} >>\nstream\n`,
            'utf8',
          ),
          logo.alphaCompressed,
          Buffer.from('\nendstream\nendobj\n', 'utf8'),
        ]),
      );
    }

    const smaskRef = smaskObjId ? ` /SMask ${smaskObjId} 0 R` : '';
    objectBuffers.push(
      Buffer.concat([
        Buffer.from(
          `${imgObjId} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${logo.width} /Height ${logo.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode${smaskRef} /Length ${logo.rgbCompressed.length} >>\nstream\n`,
          'utf8',
        ),
        logo.rgbCompressed,
        Buffer.from('\nendstream\nendobj\n', 'utf8'),
      ]),
    );
  }

  const xObjectRes = imgObjId ? ` /XObject << /Im1 ${imgObjId} 0 R >>` : '';
  pages.forEach((p, idx) => {
    const pageId = firstPageObjId + idx * 2;
    const contentId = pageId + 1;
    const streamBuf = Buffer.from(p.ops.join('\n'), 'utf8');
    objectBuffers.push(
      Buffer.from(
        `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R >> /ExtGState << /GS1 6 0 R >>${xObjectRes} >> /Contents ${contentId} 0 R >>\nendobj\n`,
        'utf8',
      ),
    );
    objectBuffers.push(
      Buffer.concat([
        Buffer.from(`${contentId} 0 obj\n<< /Length ${streamBuf.length} >>\nstream\n`, 'utf8'),
        streamBuf,
        Buffer.from('\nendstream\nendobj\n', 'utf8'),
      ]),
    );
  });

  const parts: Buffer[] = [Buffer.from('%PDF-1.4\n', 'utf8')];
  let byteOffset = parts[0].length;
  const offsets: number[] = [0];

  for (const objBuf of objectBuffers) {
    offsets.push(byteOffset);
    parts.push(objBuf);
    byteOffset += objBuf.length;
  }

  const xrefStart = byteOffset;
  let xref = `xref\n0 ${objectBuffers.length + 1}\n`;
  xref += '0000000000 65535 f \n';
  for (let i = 1; i <= objectBuffers.length; i += 1) {
    xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  xref += `trailer\n<< /Size ${objectBuffers.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  parts.push(Buffer.from(xref, 'utf8'));

  return Buffer.concat(parts);
}
