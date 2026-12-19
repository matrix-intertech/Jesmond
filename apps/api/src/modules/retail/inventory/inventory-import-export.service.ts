import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { MovementType, Prisma } from '@prisma/client';
import * as ExcelJS from 'exceljs';
import { createHash } from 'crypto';
import { Readable } from 'stream';
import { PrismaService } from '../../prisma/prisma.service';
import { InventoryService } from './inventory.service';

export type StockImportMode = 'STOCK_IN' | 'STOCK_UPDATE';

export interface StockImportPreviewRow {
  rowNumber: number;
  sku: string;
  productName: string;
  category: string;
  unit: string;
  branchInput: string;
  branchId: string;
  branchName: string;
  productId: string | null;
  currentQty: number | null;
  reservedQty: number | null;
  importedQty: number | null;
  resultingQty: number | null;
  delta: number | null;
  reorderLevel: number | null;
  status: 'VALID' | 'INVALID' | 'DUPLICATE' | 'UNMATCHED';
  reason: string | null;
}

export interface StockImportPreviewResult {
  importBatchId: string;
  fileName: string;
  fileHash: string;
  mode: StockImportMode;
  branchId: string;
  branchName: string;
  alreadyImported: boolean;
  summary: {
    totalRows: number;
    validCount: number;
    invalidCount: number;
    duplicateCount: number;
    unmatchedCount: number;
  };
  rows: StockImportPreviewRow[];
}

export interface StockImportCommitRowInput {
  rowNumber: number;
  sku: string;
  quantity: number;
  unit?: string;
  reorderLevel?: number | null;
  branchId?: string;
}

export interface StockImportCommitResult {
  idempotencyKey: string;
  alreadyProcessed: boolean;
  mode: StockImportMode;
  branchId: string;
  summary: {
    imported: number;
    updated: number;
    failed: number;
    skipped: number;
  };
  errors: Array<{ rowNumber: number; sku: string; reason: string }>;
}

const MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB
const MAX_IMPORT_ROWS = 5000;

const TEMPLATE_COLUMNS = [
  'SKU',
  'Product Name',
  'Category',
  'Unit',
  'Quantity',
  'Purchase Price',
  'Selling Price',
  'Reorder Level',
  'Branch',
] as const;

/**
 * Neutralize spreadsheet formula injection (`=`, `+`, `-`, `@`, tab, CR).
 */
export function sanitizeSpreadsheetCell(value: unknown): string {
  const str = String(value ?? '').replace(/\r\n/g, ' ').replace(/[\r\n]/g, ' ');
  if (str.length > 0 && /^[=+\-@\t\r]/.test(str)) {
    return `'${str}`;
  }
  return str;
}

function escapeCsvCell(value: unknown): string {
  const safe = sanitizeSpreadsheetCell(value);
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

function normalizeHeader(raw: unknown): string {
  return String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function cellToString(val: ExcelJS.CellValue): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'object') {
    if ('result' in val && val.result !== undefined && val.result !== null) {
      return String(val.result).trim();
    }
    if ('text' in val && typeof val.text === 'string') {
      return val.text.trim();
    }
    if ('richText' in val && Array.isArray(val.richText)) {
      return val.richText.map((r) => r.text).join('').trim();
    }
    if (val instanceof Date) {
      return val.toISOString();
    }
    return '';
  }
  return String(val).trim();
}

function parseStrictNonNegativeInt(raw: string): number | null {
  if (!raw || !/^\d+$/.test(raw.trim())) return null;
  const num = Number.parseInt(raw.trim(), 10);
  if (!Number.isSafeInteger(num) || num < 0) return null;
  return num;
}

function sanitizeFilenameSegment(input: string): string {
  return (
    input
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'business'
  );
}

@Injectable()
export class InventoryImportExportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventoryService: InventoryService,
  ) {}

  private validateUploadedFile(file?: Express.Multer.File): 'xlsx' | 'csv' {
    if (!file || !file.buffer || file.buffer.length === 0) {
      throw new BadRequestException('Please upload a non-empty .xlsx or .csv file.');
    }
    if (file.size > MAX_FILE_SIZE_BYTES || file.buffer.length > MAX_FILE_SIZE_BYTES) {
      throw new BadRequestException('File size exceeds the 5 MB limit.');
    }

    const originalName = (file.originalname || '').toLowerCase().trim();
    const isXlsxExt = originalName.endsWith('.xlsx');
    const isCsvExt = originalName.endsWith('.csv');

    if (!isXlsxExt && !isCsvExt) {
      throw new BadRequestException(
        'Unsupported file format. Only .xlsx and .csv files are accepted.',
      );
    }

    if (isXlsxExt) {
      // XLSX files are ZIP archives starting with PK\x03\x04
      const buf = file.buffer;
      if (
        buf.length < 4 ||
        buf[0] !== 0x50 ||
        buf[1] !== 0x4b ||
        buf[2] !== 0x03 ||
        buf[3] !== 0x04
      ) {
        throw new BadRequestException(
          'Invalid .xlsx file content. Please upload a valid Excel workbook.',
        );
      }
      return 'xlsx';
    }

    // CSV must not contain NUL bytes (reject disguised binaries)
    if (file.buffer.includes(0x00)) {
      throw new BadRequestException(
        'Invalid .csv file content. Binary files are not allowed.',
      );
    }
    return 'csv';
  }

  private async parseSpreadsheetRows(
    buffer: Buffer,
    format: 'xlsx' | 'csv',
  ): Promise<
    Array<{
      rowNumber: number;
      sku: string;
      productName: string;
      category: string;
      unit: string;
      quantityRaw: string;
      reorderLevelRaw: string;
      branchRaw: string;
    }>
  > {
    const workbook = new ExcelJS.Workbook();
    try {
      if (format === 'xlsx') {
        await workbook.xlsx.load(buffer as any);
      } else {
        const csvText = buffer.toString('utf8').replace(/^\uFEFF/, '');
        await workbook.csv.read(Readable.from([csvText]));
      }
    } catch {
      throw new BadRequestException(
        `Unable to parse the uploaded .${format} file. Please check the file format and try again.`,
      );
    }

    const sheet = workbook.worksheets[0];
    if (!sheet) {
      throw new BadRequestException('The uploaded file contains no worksheet data.');
    }

    const headerMap = new Map<string, number>();
    const headerRow = sheet.getRow(1);
    headerRow.eachCell({ includeEmpty: false }, (cell, colNum) => {
      const key = normalizeHeader(cellToString(cell.value));
      if (key) headerMap.set(key, colNum);
    });

    const findCol = (aliases: string[]): number | undefined => {
      for (const alias of aliases) {
        const found = headerMap.get(alias);
        if (found) return found;
      }
      return undefined;
    };

    const skuCol = findCol(['sku', 'sku product code', 'product code', 'code']);
    const qtyCol = findCol(['quantity', 'qty', 'stock quantity', 'on hand quantity']);
    if (!skuCol || !qtyCol) {
      throw new BadRequestException(
        'Missing required header columns. The file must include "SKU" and "Quantity" columns.',
      );
    }

    const nameCol = findCol(['product name', 'name', 'title']);
    const catCol = findCol(['category', 'product category']);
    const unitCol = findCol(['unit', 'unit of measure', 'uom']);
    const reorderCol = findCol(['reorder level', 'reorder threshold', 'reorder']);
    const branchCol = findCol(['branch', 'branch location', 'location']);

    const parsed: Array<{
      rowNumber: number;
      sku: string;
      productName: string;
      category: string;
      unit: string;
      quantityRaw: string;
      reorderLevelRaw: string;
      branchRaw: string;
    }> = [];

    for (let r = 2; r <= sheet.rowCount; r += 1) {
      const row = sheet.getRow(r);
      const sku = cellToString(row.getCell(skuCol).value);
      const quantityRaw = cellToString(row.getCell(qtyCol).value);
      const productName = nameCol ? cellToString(row.getCell(nameCol).value) : '';
      const category = catCol ? cellToString(row.getCell(catCol).value) : '';
      const unit = unitCol ? cellToString(row.getCell(unitCol).value) : '';
      const reorderLevelRaw = reorderCol
        ? cellToString(row.getCell(reorderCol).value)
        : '';
      const branchRaw = branchCol ? cellToString(row.getCell(branchCol).value) : '';

      // Skip completely blank trailing rows
      if (
        !sku &&
        !quantityRaw &&
        !productName &&
        !category &&
        !unit &&
        !reorderLevelRaw &&
        !branchRaw
      ) {
        continue;
      }

      if (parsed.length >= MAX_IMPORT_ROWS) {
        throw new BadRequestException(
          `Import exceeds maximum limit of ${MAX_IMPORT_ROWS} rows per upload.`,
        );
      }

      parsed.push({
        rowNumber: r,
        sku,
        productName,
        category,
        unit,
        quantityRaw,
        reorderLevelRaw,
        branchRaw,
      });
    }

    if (parsed.length === 0) {
      throw new BadRequestException(
        'The uploaded file contains no data rows to import.',
      );
    }

    return parsed;
  }

  async generateImportTemplate(
    organizationId: string,
    branchId: string,
    userId: string,
    globalRole: string | undefined,
    format: 'xlsx' | 'csv' = 'xlsx',
  ): Promise<{ filename: string; contentType: string; buffer: Buffer }> {
    const branch = await this.inventoryService.assertBranchAccess(
      this.prisma,
      organizationId,
      branchId,
      userId,
      globalRole,
    );

    const org = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      select: { name: true },
    });
    const datePart = new Date().toISOString().slice(0, 10);
    const slug = sanitizeFilenameSegment(org?.name || 'retail');

    if (format === 'csv') {
      const lines = [
        TEMPLATE_COLUMNS.map(escapeCsvCell).join(','),
        [
          'SKU-EXAMPLE-001',
          'Example Product (replace or remove before importing)',
          'General',
          'piece',
          '25',
          '10.00',
          '19.99',
          '5',
          branch.name,
        ]
          .map(escapeCsvCell)
          .join(','),
      ];
      return {
        filename: `${slug}-stock-import-template-${datePart}.csv`,
        contentType: 'text/csv; charset=utf-8',
        buffer: Buffer.from('\uFEFF' + lines.join('\r\n'), 'utf8'),
      };
    }

    const wb = new ExcelJS.Workbook();
    wb.creator = 'Jesmond 2.0';
    wb.created = new Date();

    const sheet = wb.addWorksheet('Stock Import', {
      views: [{ state: 'frozen', ySplit: 1 }],
    });
    sheet.columns = [
      { header: 'SKU', key: 'sku', width: 20 },
      { header: 'Product Name', key: 'productName', width: 32 },
      { header: 'Category', key: 'category', width: 20 },
      { header: 'Unit', key: 'unit', width: 12 },
      { header: 'Quantity', key: 'quantity', width: 14 },
      { header: 'Purchase Price', key: 'purchasePrice', width: 16 },
      { header: 'Selling Price', key: 'sellingPrice', width: 16 },
      { header: 'Reorder Level', key: 'reorderLevel', width: 15 },
      { header: 'Branch', key: 'branch', width: 26 },
    ];

    const hdr = sheet.getRow(1);
    hdr.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    hdr.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF2F1AA8' },
    };
    hdr.alignment = { vertical: 'middle', horizontal: 'left' };
    hdr.height = 24;

    const sample = sheet.addRow({
      sku: 'SKU-EXAMPLE-001',
      productName: 'Example Product (replace before importing)',
      category: 'General',
      unit: 'piece',
      quantity: 25,
      purchasePrice: 10.0,
      sellingPrice: 19.99,
      reorderLevel: 5,
      branch: sanitizeSpreadsheetCell(branch.name),
    });
    sample.font = { italic: true, color: { argb: 'FF64748B' } };
    sheet.getColumn('quantity').numFmt = '#,##0';
    sheet.getColumn('purchasePrice').numFmt = '#,##0.00';
    sheet.getColumn('sellingPrice').numFmt = '#,##0.00';
    sheet.getColumn('reorderLevel').numFmt = '#,##0';

    const info = wb.addWorksheet('Instructions');
    info.columns = [
      { header: 'Field', key: 'field', width: 20 },
      { header: 'Notes', key: 'notes', width: 80 },
    ];
    info.getRow(1).font = { bold: true };
    info.addRows([
      {
        field: 'SKU',
        notes: 'Required. Products are matched strictly by SKU within your business (never by name alone).',
      },
      {
        field: 'Quantity',
        notes: 'Required. Non-negative whole number. Stock In adds to existing on-hand quantity; Stock Update replaces on-hand quantity.',
      },
      {
        field: 'Reorder Level',
        notes: 'Optional. Whole number >= 0. Updates branch reorder threshold when provided.',
      },
      {
        field: 'Branch',
        notes: `Optional. Defaults to "${branch.name}". If provided, must match a branch you are authorized to access.`,
      },
      {
        field: 'Prices / Category / Unit',
        notes: 'Reference columns shown for convenience. Stock import updates inventory quantities and optional reorder levels only; unknown products are rejected.',
      },
    ]);

    const arr = await wb.xlsx.writeBuffer();
    return {
      filename: `${slug}-stock-import-template-${datePart}.xlsx`,
      contentType:
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: Buffer.from(arr),
    };
  }

  async previewImport(
    organizationId: string,
    branchId: string,
    userId: string,
    globalRole: string | undefined,
    file: Express.Multer.File | undefined,
    modeRaw?: string,
  ): Promise<StockImportPreviewResult> {
    const defaultBranch = await this.inventoryService.assertBranchAccess(
      this.prisma,
      organizationId,
      branchId,
      userId,
      globalRole,
    );

    const mode: StockImportMode =
      modeRaw === 'STOCK_UPDATE' ? 'STOCK_UPDATE' : 'STOCK_IN';
    const format = this.validateUploadedFile(file);
    const rawRows = await this.parseSpreadsheetRows(file!.buffer, format);

    const fileHash = createHash('sha256')
      .update(`${organizationId}:${branchId}:${mode}:`)
      .update(file!.buffer)
      .digest('hex');
    const importBatchId = `imp-${fileHash.slice(0, 24)}`;

    const existingAudit = await this.prisma.auditLog.findFirst({
      where: {
        action: 'inventory.import',
        resourceType: 'InventoryImport',
        resourceId: importBatchId,
      },
      select: { id: true },
    });

    const orgBranches = await this.prisma.retailBranch.findMany({
      where: { organizationId },
      select: { id: true, name: true },
    });
    const branchById = new Map(orgBranches.map((b) => [b.id, b]));
    const branchByName = new Map(
      orgBranches.map((b) => [b.name.trim().toLowerCase(), b]),
    );

    const skusLower = Array.from(
      new Set(
        rawRows
          .map((r) => r.sku.trim().toLowerCase())
          .filter(Boolean),
      ),
    );

    const products = skusLower.length
      ? await this.prisma.product.findMany({
          where: {
            organizationId,
            sku: { in: rawRows.map((r) => r.sku.trim()).filter(Boolean), mode: 'insensitive' },
          },
          include: {
            category: { select: { name: true } },
            inventory: {
              where: { branch: { organizationId } },
              select: {
                branchId: true,
                quantity: true,
                reservedQuantity: true,
                reorderThreshold: true,
              },
            },
          },
        })
      : [];

    const productBySku = new Map(
      products
        .filter((p) => p.sku)
        .map((p) => [p.sku!.trim().toLowerCase(), p]),
    );

    const seenKeys = new Set<string>();
    const branchAccessCache = new Map<string, boolean>();
    branchAccessCache.set(defaultBranch.id, true);

    const rows: StockImportPreviewRow[] = [];
    let validCount = 0;
    let invalidCount = 0;
    let duplicateCount = 0;
    let unmatchedCount = 0;

    for (const raw of rawRows) {
      const skuTrim = raw.sku.trim();
      const skuKey = skuTrim.toLowerCase();

      // Resolve target branch
      let targetBranch = defaultBranch;
      let branchError: string | null = null;
      if (raw.branchRaw) {
        const matched =
          branchById.get(raw.branchRaw.trim()) ||
          branchByName.get(raw.branchRaw.trim().toLowerCase());
        if (!matched) {
          branchError = `Branch "${sanitizeSpreadsheetCell(raw.branchRaw)}" not found in your business.`;
        } else {
          if (!branchAccessCache.has(matched.id)) {
            try {
              await this.inventoryService.assertBranchAccess(
                this.prisma,
                organizationId,
                matched.id,
                userId,
                globalRole,
              );
              branchAccessCache.set(matched.id, true);
            } catch {
              branchAccessCache.set(matched.id, false);
            }
          }
          if (!branchAccessCache.get(matched.id)) {
            branchError = `You do not have access to branch "${sanitizeSpreadsheetCell(matched.name)}".`;
          } else {
            targetBranch = matched as any;
          }
        }
      }

      if (!skuTrim) {
        invalidCount += 1;
        rows.push({
          rowNumber: raw.rowNumber,
          sku: '',
          productName: sanitizeSpreadsheetCell(raw.productName),
          category: sanitizeSpreadsheetCell(raw.category),
          unit: sanitizeSpreadsheetCell(raw.unit),
          branchInput: sanitizeSpreadsheetCell(raw.branchRaw),
          branchId: targetBranch.id,
          branchName: targetBranch.name,
          productId: null,
          currentQty: null,
          reservedQty: null,
          importedQty: null,
          resultingQty: null,
          delta: null,
          reorderLevel: null,
          status: 'INVALID',
          reason: 'SKU is required.',
        });
        continue;
      }

      if (branchError) {
        invalidCount += 1;
        rows.push({
          rowNumber: raw.rowNumber,
          sku: sanitizeSpreadsheetCell(skuTrim),
          productName: sanitizeSpreadsheetCell(raw.productName),
          category: sanitizeSpreadsheetCell(raw.category),
          unit: sanitizeSpreadsheetCell(raw.unit),
          branchInput: sanitizeSpreadsheetCell(raw.branchRaw),
          branchId: targetBranch.id,
          branchName: targetBranch.name,
          productId: null,
          currentQty: null,
          reservedQty: null,
          importedQty: null,
          resultingQty: null,
          delta: null,
          reorderLevel: null,
          status: 'INVALID',
          reason: branchError,
        });
        continue;
      }

      // Duplicate SKU + Branch detection within the uploaded file
      const dupKey = `${skuKey}::${targetBranch.id}`;
      if (seenKeys.has(dupKey)) {
        duplicateCount += 1;
        rows.push({
          rowNumber: raw.rowNumber,
          sku: sanitizeSpreadsheetCell(skuTrim),
          productName: sanitizeSpreadsheetCell(raw.productName),
          category: sanitizeSpreadsheetCell(raw.category),
          unit: sanitizeSpreadsheetCell(raw.unit),
          branchInput: sanitizeSpreadsheetCell(raw.branchRaw),
          branchId: targetBranch.id,
          branchName: targetBranch.name,
          productId: productBySku.get(skuKey)?.id ?? null,
          currentQty: null,
          reservedQty: null,
          importedQty: null,
          resultingQty: null,
          delta: null,
          reorderLevel: null,
          status: 'DUPLICATE',
          reason: `Duplicate SKU "${sanitizeSpreadsheetCell(skuTrim)}" for branch "${targetBranch.name}" in uploaded file.`,
        });
        continue;
      }
      seenKeys.add(dupKey);

      const product = productBySku.get(skuKey);
      if (!product) {
        unmatchedCount += 1;
        rows.push({
          rowNumber: raw.rowNumber,
          sku: sanitizeSpreadsheetCell(skuTrim),
          productName: sanitizeSpreadsheetCell(raw.productName),
          category: sanitizeSpreadsheetCell(raw.category),
          unit: sanitizeSpreadsheetCell(raw.unit),
          branchInput: sanitizeSpreadsheetCell(raw.branchRaw),
          branchId: targetBranch.id,
          branchName: targetBranch.name,
          productId: null,
          currentQty: null,
          reservedQty: null,
          importedQty: null,
          resultingQty: null,
          delta: null,
          reorderLevel: null,
          status: 'UNMATCHED',
          reason: `Unknown product SKU "${sanitizeSpreadsheetCell(skuTrim)}". Products are not auto-created during stock import.`,
        });
        continue;
      }

      const inv = product.inventory.find((i) => i.branchId === targetBranch.id);
      const currentQty = inv?.quantity ?? 0;
      const reservedQty = inv?.reservedQuantity ?? 0;

      const importedQty = parseStrictNonNegativeInt(raw.quantityRaw);
      if (importedQty === null) {
        invalidCount += 1;
        rows.push({
          rowNumber: raw.rowNumber,
          sku: sanitizeSpreadsheetCell(product.sku || skuTrim),
          productName: product.name,
          category: product.category?.name || '',
          unit: product.unit,
          branchInput: sanitizeSpreadsheetCell(raw.branchRaw),
          branchId: targetBranch.id,
          branchName: targetBranch.name,
          productId: product.id,
          currentQty,
          reservedQty,
          importedQty: null,
          resultingQty: null,
          delta: null,
          reorderLevel: inv?.reorderThreshold ?? null,
          status: 'INVALID',
          reason: `Invalid quantity "${sanitizeSpreadsheetCell(raw.quantityRaw)}". Must be a non-negative whole number.`,
        });
        continue;
      }

      if (mode === 'STOCK_IN' && importedQty === 0) {
        invalidCount += 1;
        rows.push({
          rowNumber: raw.rowNumber,
          sku: sanitizeSpreadsheetCell(product.sku || skuTrim),
          productName: product.name,
          category: product.category?.name || '',
          unit: product.unit,
          branchInput: sanitizeSpreadsheetCell(raw.branchRaw),
          branchId: targetBranch.id,
          branchName: targetBranch.name,
          productId: product.id,
          currentQty,
          reservedQty,
          importedQty,
          resultingQty: currentQty,
          delta: 0,
          reorderLevel: inv?.reorderThreshold ?? null,
          status: 'INVALID',
          reason: 'Stock In quantity must be greater than 0.',
        });
        continue;
      }

      let reorderLevel: number | null = null;
      if (raw.reorderLevelRaw.trim() !== '') {
        reorderLevel = parseStrictNonNegativeInt(raw.reorderLevelRaw);
        if (reorderLevel === null) {
          invalidCount += 1;
          rows.push({
            rowNumber: raw.rowNumber,
            sku: sanitizeSpreadsheetCell(product.sku || skuTrim),
            productName: product.name,
            category: product.category?.name || '',
            unit: product.unit,
            branchInput: sanitizeSpreadsheetCell(raw.branchRaw),
            branchId: targetBranch.id,
            branchName: targetBranch.name,
            productId: product.id,
            currentQty,
            reservedQty,
            importedQty,
            resultingQty: null,
            delta: null,
            reorderLevel: null,
            status: 'INVALID',
            reason: `Invalid reorder level "${sanitizeSpreadsheetCell(raw.reorderLevelRaw)}". Must be a non-negative whole number.`,
          });
          continue;
        }
      }

      if (raw.unit && raw.unit.trim().length > 40) {
        invalidCount += 1;
        rows.push({
          rowNumber: raw.rowNumber,
          sku: sanitizeSpreadsheetCell(product.sku || skuTrim),
          productName: product.name,
          category: product.category?.name || '',
          unit: sanitizeSpreadsheetCell(raw.unit),
          branchInput: sanitizeSpreadsheetCell(raw.branchRaw),
          branchId: targetBranch.id,
          branchName: targetBranch.name,
          productId: product.id,
          currentQty,
          reservedQty,
          importedQty,
          resultingQty: null,
          delta: null,
          reorderLevel,
          status: 'INVALID',
          reason: 'Unit value is too long (maximum 40 characters).',
        });
        continue;
      }

      const resultingQty =
        mode === 'STOCK_IN' ? currentQty + importedQty : importedQty;
      const delta = resultingQty - currentQty;

      if (resultingQty < reservedQty) {
        invalidCount += 1;
        rows.push({
          rowNumber: raw.rowNumber,
          sku: sanitizeSpreadsheetCell(product.sku || skuTrim),
          productName: product.name,
          category: product.category?.name || '',
          unit: product.unit,
          branchInput: sanitizeSpreadsheetCell(raw.branchRaw),
          branchId: targetBranch.id,
          branchName: targetBranch.name,
          productId: product.id,
          currentQty,
          reservedQty,
          importedQty,
          resultingQty,
          delta,
          reorderLevel,
          status: 'INVALID',
          reason: `Resulting stock (${resultingQty}) cannot be less than reserved stock (${reservedQty}).`,
        });
        continue;
      }

      validCount += 1;
      rows.push({
        rowNumber: raw.rowNumber,
        sku: sanitizeSpreadsheetCell(product.sku || skuTrim),
        productName: product.name,
        category: product.category?.name || '',
        unit: product.unit,
        branchInput: sanitizeSpreadsheetCell(raw.branchRaw),
        branchId: targetBranch.id,
        branchName: targetBranch.name,
        productId: product.id,
        currentQty,
        reservedQty,
        importedQty,
        resultingQty,
        delta,
        reorderLevel,
        status: 'VALID',
        reason: null,
      });
    }

    return {
      importBatchId,
      fileName: file!.originalname || `import.${format}`,
      fileHash,
      mode,
      branchId: defaultBranch.id,
      branchName: defaultBranch.name,
      alreadyImported: Boolean(existingAudit),
      summary: {
        totalRows: rows.length,
        validCount,
        invalidCount,
        duplicateCount,
        unmatchedCount,
      },
      rows,
    };
  }

  async commitImport(
    organizationId: string,
    defaultBranchId: string,
    userId: string,
    globalRole: string | undefined,
    payload: {
      mode: StockImportMode;
      idempotencyKey: string;
      confirmReplace?: boolean;
      rows: StockImportCommitRowInput[];
    },
  ): Promise<StockImportCommitResult> {
    if (!payload?.idempotencyKey || payload.idempotencyKey.trim().length < 8) {
      throw new BadRequestException('A valid idempotencyKey is required.');
    }
    const mode: StockImportMode =
      payload.mode === 'STOCK_UPDATE' ? 'STOCK_UPDATE' : 'STOCK_IN';
    if (mode === 'STOCK_UPDATE' && payload.confirmReplace !== true) {
      throw new BadRequestException(
        'Stock Update replaces existing on-hand quantities and requires explicit confirmation (confirmReplace: true).',
      );
    }
    if (!Array.isArray(payload.rows) || payload.rows.length === 0) {
      throw new BadRequestException('No rows provided to import.');
    }
    if (payload.rows.length > MAX_IMPORT_ROWS) {
      throw new BadRequestException(
        `Import exceeds maximum limit of ${MAX_IMPORT_ROWS} rows.`,
      );
    }

    const idempotencyKey = payload.idempotencyKey.trim().slice(0, 120);

    return this.prisma.$transaction(
      async (tx) => {
        await this.inventoryService.assertBranchAccess(
          tx,
          organizationId,
          defaultBranchId,
          userId,
          globalRole,
        );

        // Idempotency guard: prevent duplicate stock mutations on retry
        const existingImport = await tx.auditLog.findFirst({
          where: {
            action: 'inventory.import',
            resourceType: 'InventoryImport',
            resourceId: idempotencyKey,
          },
          select: { changes: true },
        });
        if (existingImport) {
          const prev = (existingImport.changes as any) ?? {};
          return {
            idempotencyKey,
            alreadyProcessed: true,
            mode,
            branchId: defaultBranchId,
            summary: {
              imported: Number(prev.imported ?? 0),
              updated: Number(prev.updated ?? 0),
              failed: Number(prev.failed ?? 0),
              skipped: Number(prev.skipped ?? 0),
            },
            errors: Array.isArray(prev.errors) ? prev.errors : [],
          };
        }

        const existingMovement = await tx.inventoryMovement.findFirst({
          where: {
            referenceId: idempotencyKey,
            referenceType: { in: ['IMPORT_STOCK_IN', 'IMPORT_STOCK_UPDATE'] },
          },
          select: { id: true },
        });
        if (existingMovement) {
          return {
            idempotencyKey,
            alreadyProcessed: true,
            mode,
            branchId: defaultBranchId,
            summary: { imported: 0, updated: 0, failed: 0, skipped: payload.rows.length },
            errors: [],
          };
        }

        let imported = 0;
        let updated = 0;
        let failed = 0;
        let skipped = 0;
        const errors: Array<{ rowNumber: number; sku: string; reason: string }> = [];
        const seenKeys = new Set<string>();
        const branchAccessVerified = new Set<string>([defaultBranchId]);

        for (const row of payload.rows) {
          const sku = String(row?.sku ?? '').trim();
          const rowNumber = Number(row?.rowNumber ?? 0);
          const targetBranchId = row?.branchId?.trim() || defaultBranchId;

          if (!sku) {
            failed += 1;
            errors.push({ rowNumber, sku: '', reason: 'SKU is required.' });
            continue;
          }

          if (!branchAccessVerified.has(targetBranchId)) {
            try {
              await this.inventoryService.assertBranchAccess(
                tx,
                organizationId,
                targetBranchId,
                userId,
                globalRole,
              );
              branchAccessVerified.add(targetBranchId);
            } catch {
              failed += 1;
              errors.push({
                rowNumber,
                sku: sanitizeSpreadsheetCell(sku),
                reason: 'Unauthorized or invalid branch.',
              });
              continue;
            }
          }

          const dupKey = `${sku.toLowerCase()}::${targetBranchId}`;
          if (seenKeys.has(dupKey)) {
            skipped += 1;
            errors.push({
              rowNumber,
              sku: sanitizeSpreadsheetCell(sku),
              reason: 'Duplicate SKU/branch combination skipped.',
            });
            continue;
          }
          seenKeys.add(dupKey);

          const qty = Number(row?.quantity);
          if (!Number.isSafeInteger(qty) || qty < 0 || (mode === 'STOCK_IN' && qty === 0)) {
            failed += 1;
            errors.push({
              rowNumber,
              sku: sanitizeSpreadsheetCell(sku),
              reason:
                mode === 'STOCK_IN'
                  ? 'Stock In quantity must be a positive whole number.'
                  : 'Stock Update quantity must be a non-negative whole number.',
            });
            continue;
          }

          const product = await tx.product.findFirst({
            where: {
              organizationId,
              sku: { equals: sku, mode: 'insensitive' },
            },
            select: { id: true, sku: true, name: true },
          });
          if (!product) {
            failed += 1;
            errors.push({
              rowNumber,
              sku: sanitizeSpreadsheetCell(sku),
              reason: `Unknown product SKU "${sanitizeSpreadsheetCell(sku)}".`,
            });
            continue;
          }

          // Row-level lock when supported (concurrency safety)
          if (typeof (tx as any).$queryRaw === 'function') {
            await (tx as any).$queryRaw`
              SELECT id, quantity, "reservedQuantity"
              FROM "Inventory"
              WHERE "branchId" = ${targetBranchId} AND "productId" = ${product.id}
              FOR UPDATE
            `;
          }

          const current = await tx.inventory.findUnique({
            where: {
              branchId_productId: {
                branchId: targetBranchId,
                productId: product.id,
              },
            },
          });

          const currentQty = current?.quantity ?? 0;
          const reservedQty = current?.reservedQuantity ?? 0;
          const newQty = mode === 'STOCK_IN' ? currentQty + qty : qty;

          if (newQty < reservedQty) {
            failed += 1;
            errors.push({
              rowNumber,
              sku: sanitizeSpreadsheetCell(product.sku || sku),
              reason: `Resulting stock (${newQty}) cannot be less than reserved stock (${reservedQty}).`,
            });
            continue;
          }

          const reorderValid =
            row.reorderLevel !== undefined &&
            row.reorderLevel !== null &&
            Number.isSafeInteger(Number(row.reorderLevel)) &&
            Number(row.reorderLevel) >= 0;

          const delta = newQty - currentQty;

          await tx.inventory.upsert({
            where: {
              branchId_productId: {
                branchId: targetBranchId,
                productId: product.id,
              },
            },
            update: {
              quantity: newQty,
              ...(reorderValid ? { reorderThreshold: Number(row.reorderLevel) } : {}),
            },
            create: {
              branchId: targetBranchId,
              productId: product.id,
              quantity: newQty,
              ...(reorderValid ? { reorderThreshold: Number(row.reorderLevel) } : {}),
            },
          });

          if (mode === 'STOCK_IN') {
            await tx.inventoryMovement.create({
              data: {
                branchId: targetBranchId,
                productId: product.id,
                type: MovementType.IN,
                quantity: qty,
                referenceType: 'IMPORT_STOCK_IN',
                referenceId: idempotencyKey,
                reason: `Stock Import (Stock In: +${qty})`,
                createdBy: userId,
              },
            });
            imported += 1;
          } else {
            await tx.inventoryMovement.create({
              data: {
                branchId: targetBranchId,
                productId: product.id,
                type: MovementType.ADJUSTMENT,
                quantity: delta,
                referenceType: 'IMPORT_STOCK_UPDATE',
                referenceId: idempotencyKey,
                reason: `Stock Import (Stock Update: ${currentQty} -> ${newQty})`,
                createdBy: userId,
              },
            });
            updated += 1;
          }
        }

        await tx.auditLog.create({
          data: {
            actorId: userId,
            actorType: 'USER',
            action: 'inventory.import',
            resourceType: 'InventoryImport',
            resourceId: idempotencyKey,
            changes: {
              organizationId,
              branchId: defaultBranchId,
              mode,
              imported,
              updated,
              failed,
              skipped,
              errors,
            } as Prisma.InputJsonValue,
          },
        });

        return {
          idempotencyKey,
          alreadyProcessed: false,
          mode,
          branchId: defaultBranchId,
          summary: { imported, updated, failed, skipped },
          errors,
        };
      },
      { timeout: 30000 },
    );
  }

  buildErrorReportCsv(
    errors: Array<{ rowNumber: number; sku: string; reason: string }>,
  ): { filename: string; contentType: string; buffer: Buffer } {
    const header = ['Row Number', 'SKU', 'Failure Reason']
      .map(escapeCsvCell)
      .join(',');
    const lines = (Array.isArray(errors) ? errors : []).map((e) =>
      [e.rowNumber, e.sku, e.reason].map(escapeCsvCell).join(','),
    );
    const datePart = new Date().toISOString().slice(0, 10);
    return {
      filename: `stock-import-errors-${datePart}.csv`,
      contentType: 'text/csv; charset=utf-8',
      buffer: Buffer.from('\uFEFF' + [header, ...lines].join('\r\n'), 'utf8'),
    };
  }

  async exportInventoryToExcel(
    organizationId: string,
    branchId: string,
    userId: string,
    globalRole: string | undefined,
    filters?: {
      search?: string;
      stockFilter?: string;
      categoryId?: string;
    },
  ): Promise<{ filename: string; contentType: string; buffer: Buffer }> {
    const branch = await this.inventoryService.assertBranchAccess(
      this.prisma,
      organizationId,
      branchId,
      userId,
      globalRole,
    );

    const org = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      select: { name: true },
    });

    const records = await this.prisma.inventory.findMany({
      where: {
        branchId,
        branch: { organizationId },
        ...(filters?.categoryId
          ? { product: { categoryId: filters.categoryId } }
          : {}),
      },
      include: {
        product: {
          include: {
            category: true,
          },
        },
        branch: {
          select: { name: true },
        },
      },
      orderBy: [{ product: { name: 'asc' } }],
    });

    const q = (filters?.search || '').trim().toLowerCase();
    const stockFilter = (filters?.stockFilter || 'ALL').toUpperCase();

    const filtered = records.filter((item) => {
      if (q) {
        const hay = `${item.product.name} ${item.product.sku || ''} ${item.product.barcode || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      const threshold = item.reorderThreshold ?? 5;
      if (stockFilter === 'OUT_OF_STOCK') return item.quantity <= 0;
      if (stockFilter === 'LOW_STOCK') return item.quantity > 0 && item.quantity <= threshold;
      if (stockFilter === 'IN_STOCK') return item.quantity > threshold;
      return true;
    });

    const wb = new ExcelJS.Workbook();
    wb.creator = 'Jesmond 2.0';
    wb.created = new Date();

    const sheet = wb.addWorksheet('Inventory', {
      views: [{ state: 'frozen', ySplit: 1 }],
    });

    sheet.columns = [
      { header: 'SKU', key: 'sku', width: 18 },
      { header: 'Product Name', key: 'productName', width: 32 },
      { header: 'Category', key: 'category', width: 20 },
      { header: 'Unit', key: 'unit', width: 12 },
      { header: 'On-hand Quantity', key: 'onHandQty', width: 18 },
      { header: 'Reserved Quantity', key: 'reservedQty', width: 18 },
      { header: 'Available Quantity', key: 'availableQty', width: 18 },
      { header: 'Purchase Price', key: 'purchasePrice', width: 16 },
      { header: 'Selling Price', key: 'sellingPrice', width: 16 },
      { header: 'Reorder Level', key: 'reorderLevel', width: 15 },
      { header: 'Branch', key: 'branch', width: 26 },
      { header: 'Last Updated', key: 'lastUpdated', width: 22 },
    ];

    const headerRow = sheet.getRow(1);
    headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    headerRow.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF2F1AA8' },
    };
    headerRow.alignment = { vertical: 'middle', horizontal: 'left' };
    headerRow.height = 24;

    for (const item of filtered) {
      const available = Math.max(0, item.quantity - item.reservedQuantity);
      sheet.addRow({
        sku: sanitizeSpreadsheetCell(item.product.sku || ''),
        productName: sanitizeSpreadsheetCell(item.product.name),
        category: sanitizeSpreadsheetCell(item.product.category?.name || ''),
        unit: sanitizeSpreadsheetCell(item.product.unit || 'piece'),
        onHandQty: item.quantity,
        reservedQty: item.reservedQuantity,
        availableQty: available,
        purchasePrice:
          item.product.costPrice !== null && item.product.costPrice !== undefined
            ? Number((item.product.costPrice / 100).toFixed(2))
            : null,
        sellingPrice: Number((item.product.sellingPrice / 100).toFixed(2)),
        reorderLevel: item.reorderThreshold ?? null,
        branch: sanitizeSpreadsheetCell(item.branch?.name || branch.name),
        lastUpdated: item.updatedAt ? new Date(item.updatedAt).toISOString() : '',
      });
    }

    sheet.getColumn('onHandQty').numFmt = '#,##0';
    sheet.getColumn('reservedQty').numFmt = '#,##0';
    sheet.getColumn('availableQty').numFmt = '#,##0';
    sheet.getColumn('purchasePrice').numFmt = '#,##0.00';
    sheet.getColumn('sellingPrice').numFmt = '#,##0.00';
    sheet.getColumn('reorderLevel').numFmt = '#,##0';

    const datePart = new Date().toISOString().slice(0, 10);
    const bizSlug = sanitizeFilenameSegment(org?.name || 'retail');
    const arr = await wb.xlsx.writeBuffer();
    return {
      filename: `${bizSlug}-inventory-${datePart}.xlsx`,
      contentType:
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: Buffer.from(arr),
    };
  }
}
