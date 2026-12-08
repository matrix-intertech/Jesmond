export interface InvoicePdfInput {
  invoiceNumber: string;
  effectiveStatus: string;
  invoiceDate: Date | string;
  dueDate: Date | string;
  currency: string;
  subtotalMinor: number;
  totalMinor: number;
  amountPaidMinor: number;
  pendingVerificationMinor: number;
  balanceDueMinor: number;
  notes?: string | null;
  orderNumber: string;
  vendorProfileName: string;
  vendorOrganizationName: string;
  vendorAbn?: string | null;
  buyerOrganizationName: string;
  buyerAbn?: string | null;
  items: Array<{
    offeringName: string;
    quantity: number;
    unitPriceMinor: number;
    lineTotalMinor: number;
  }>;
}

function escapePdfText(value: string): string {
  return value
    .replace(/[^\x20-\x7E]/g, '?')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function formatMoney(minor: number, currency: string): string {
  return `${currency.toUpperCase()} ${(minor / 100).toFixed(2)}`;
}

function formatDateOnly(val: Date | string): string {
  const d = val instanceof Date ? val : new Date(val);
  if (Number.isNaN(d.getTime())) return String(val);
  return d.toISOString().slice(0, 10);
}

/**
 * Generates a self-contained, standards-compliant PDF 1.4 document
 * representing a B2B vendor procurement invoice without external dependencies.
 */
export function buildVendorInvoicePdfBuffer(input: InvoicePdfInput): Buffer {
  const lines: Array<{ text: string; size?: number; bold?: boolean }> = [];

  lines.push({ text: 'INVOICE', size: 18, bold: true });
  lines.push({
    text: `Invoice Number: ${input.invoiceNumber}   |   Status: ${input.effectiveStatus.replace(/_/g, ' ')}`,
    size: 10,
    bold: true,
  });
  lines.push({
    text: `Procurement Order: ${input.orderNumber}   |   Invoice Date: ${formatDateOnly(input.invoiceDate)}   |   Due Date: ${formatDateOnly(input.dueDate)}`,
    size: 9,
  });
  lines.push({ text: '--------------------------------------------------------------------------------', size: 9 });

  lines.push({ text: `From (Vendor): ${input.vendorProfileName} (${input.vendorOrganizationName})`, size: 10, bold: true });
  if (input.vendorAbn) {
    lines.push({ text: `Vendor ABN: ${input.vendorAbn}`, size: 9 });
  }
  lines.push({ text: `Bill To (Buyer): ${input.buyerOrganizationName}`, size: 10, bold: true });
  if (input.buyerAbn) {
    lines.push({ text: `Buyer ABN: ${input.buyerAbn}`, size: 9 });
  }
  lines.push({ text: '--------------------------------------------------------------------------------', size: 9 });

  lines.push({ text: 'Line Items', size: 11, bold: true });
  for (const item of input.items.slice(0, 24)) {
    const name = item.offeringName.slice(0, 38);
    lines.push({
      text: `${name}  |  Qty: ${item.quantity}  |  Unit: ${formatMoney(item.unitPriceMinor, input.currency)}  |  Total: ${formatMoney(item.lineTotalMinor, input.currency)}`,
      size: 9,
    });
  }
  if (input.items.length > 24) {
    lines.push({
      text: `... and ${input.items.length - 24} additional item(s)`,
      size: 9,
    });
  }

  lines.push({ text: '--------------------------------------------------------------------------------', size: 9 });
  lines.push({ text: `Subtotal: ${formatMoney(input.subtotalMinor, input.currency)}`, size: 10 });
  lines.push({ text: `Invoice Total: ${formatMoney(input.totalMinor, input.currency)}`, size: 11, bold: true });
  lines.push({ text: `Amount Paid (Confirmed Offline): ${formatMoney(input.amountPaidMinor, input.currency)}`, size: 10 });
  if (input.pendingVerificationMinor > 0) {
    lines.push({
      text: `Pending Offline Verification: ${formatMoney(input.pendingVerificationMinor, input.currency)}`,
      size: 9,
    });
  }
  lines.push({ text: `Balance Due: ${formatMoney(input.balanceDueMinor, input.currency)}`, size: 11, bold: true });

  if (input.notes) {
    lines.push({ text: '--------------------------------------------------------------------------------', size: 9 });
    lines.push({ text: `Notes: ${input.notes.slice(0, 140)}`, size: 9 });
  }

  lines.push({
    text: 'Settlement: Offline B2B procurement payment only (reconciled via Jesmond Offline Payments).',
    size: 8,
  });

  const streamOps: string[] = [];
  let y = 760;
  for (const line of lines) {
    const fontKey = line.bold ? '/F2' : '/F1';
    const fontSize = line.size ?? 10;
    streamOps.push('BT');
    streamOps.push(`${fontKey} ${fontSize} Tf`);
    streamOps.push(`1 0 0 1 48 ${y} Tm`);
    streamOps.push(`(${escapePdfText(line.text)}) Tj`);
    streamOps.push('ET');
    y -= fontSize + 7;
    if (y < 48) break;
  }

  const contentStream = streamOps.join('\n');
  const objects: string[] = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>\nendobj\n',
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n',
    `6 0 obj\n<< /Length ${Buffer.byteLength(contentStream, 'utf8')} >>\nstream\n${contentStream}\nendstream\nendobj\n`,
  ];

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += obj;
  }
  const xrefStart = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i <= objects.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;

  return Buffer.from(pdf, 'utf8');
}
