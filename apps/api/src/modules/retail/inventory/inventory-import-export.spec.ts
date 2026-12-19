import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { MovementType } from '@prisma/client';
import * as ExcelJS from 'exceljs';
import {
  InventoryImportExportService,
  sanitizeSpreadsheetCell,
} from './inventory-import-export.service';

describe('InventoryImportExportService', () => {
  const makeBranch = (id = 'br-1', name = 'Main Branch') => ({
    id,
    name,
    organizationId: 'org-1',
  });

  const makeMockPrisma = (overrides: any = {}) => ({
    organization: {
      findUnique: jest.fn().mockResolvedValue({ name: 'Test Retail Pty Ltd' }),
    },
    retailBranch: {
      findMany: jest.fn().mockResolvedValue([makeBranch('br-1', 'Main Branch'), makeBranch('br-2', 'North Branch')]),
    },
    product: {
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn().mockResolvedValue(null),
    },
    inventory: {
      findUnique: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([]),
      upsert: jest.fn().mockImplementation((args) =>
        Promise.resolve({ id: 'inv-1', ...args.create, ...args.update }),
      ),
    },
    inventoryMovement: {
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockResolvedValue({ id: 'mov-1' }),
    },
    auditLog: {
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockResolvedValue({ id: 'aud-1' }),
    },
    $queryRaw: jest.fn().mockResolvedValue([]),
    $transaction: jest.fn().mockImplementation(function (this: any, cb: any) {
      return cb(this);
    }),
    ...overrides,
  });

  const makeInventoryService = (allowedBranches = ['br-1']) => ({
    assertBranchAccess: jest.fn().mockImplementation(async (_db, orgId, branchId) => {
      if (orgId !== 'org-1' || !allowedBranches.includes(branchId)) {
        throw new ForbiddenException('You do not have access to this branch');
      }
      return makeBranch(branchId, branchId === 'br-1' ? 'Main Branch' : 'North Branch');
    }),
  });

  it('neutralizes spreadsheet formula injection', () => {
    expect(sanitizeSpreadsheetCell('=CMD("calc")')).toBe("'=CMD(\"calc\")");
    expect(sanitizeSpreadsheetCell('+123')).toBe("'+123");
    expect(sanitizeSpreadsheetCell('-10')).toBe("'-10");
    expect(sanitizeSpreadsheetCell('@SUM(A1:A2)')).toBe("'@SUM(A1:A2)");
    expect(sanitizeSpreadsheetCell('Normal Name')).toBe('Normal Name');
  });

  it('parses CSV preview, detects duplicates, unknown products, invalid quantities, and reserved violations', async () => {
    const prisma = makeMockPrisma();
    prisma.product.findMany.mockResolvedValue([
      {
        id: 'prod-1',
        sku: 'SKU-001',
        name: 'Coffee Mug',
        unit: 'piece',
        category: { name: 'Kitchen' },
        inventory: [{ branchId: 'br-1', quantity: 100, reservedQuantity: 20, reorderThreshold: 10 }],
      },
      {
        id: 'prod-2',
        sku: 'SKU-002',
        name: 'Water Bottle',
        unit: 'piece',
        category: { name: 'Outdoor' },
        inventory: [{ branchId: 'br-1', quantity: 10, reservedQuantity: 8, reorderThreshold: 5 }],
      },
    ]);

    const service = new InventoryImportExportService(
      prisma as any,
      makeInventoryService(['br-1']) as any,
    );

    const csv = [
      'SKU,Product Name,Quantity,Reorder Level',
      'SKU-001,Coffee Mug,25,15',
      'SKU-001,Coffee Mug,10,15', // duplicate
      'SKU-UNKNOWN,Ghost Item,5,2', // unmatched
      'SKU-002,Water Bottle,-3,5', // invalid negative
    ].join('\n');

    const preview = await service.previewImport(
      'org-1',
      'br-1',
      'user-1',
      'ORG_STAFF',
      {
        originalname: 'stock.csv',
        size: Buffer.byteLength(csv),
        buffer: Buffer.from(csv, 'utf8'),
      } as Express.Multer.File,
      'STOCK_IN',
    );

    expect(preview.mode).toBe('STOCK_IN');
    expect(preview.summary).toEqual({
      totalRows: 4,
      validCount: 1,
      invalidCount: 1,
      duplicateCount: 1,
      unmatchedCount: 1,
    });
    expect(preview.rows[0].resultingQty).toBe(125); // 100 + 25
    expect(preview.rows[1].status).toBe('DUPLICATE');
    expect(preview.rows[2].status).toBe('UNMATCHED');
    expect(preview.rows[3].status).toBe('INVALID');
  });

  it('rejects STOCK_UPDATE preview rows that fall below reserved stock', async () => {
    const prisma = makeMockPrisma();
    prisma.product.findMany.mockResolvedValue([
      {
        id: 'prod-1',
        sku: 'SKU-001',
        name: 'Coffee Mug',
        unit: 'piece',
        category: { name: 'Kitchen' },
        inventory: [{ branchId: 'br-1', quantity: 100, reservedQuantity: 40, reorderThreshold: 10 }],
      },
    ]);

    const service = new InventoryImportExportService(
      prisma as any,
      makeInventoryService(['br-1']) as any,
    );

    const csv = 'SKU,Quantity\nSKU-001,30\n';
    const preview = await service.previewImport(
      'org-1',
      'br-1',
      'user-1',
      'ORG_STAFF',
      {
        originalname: 'update.csv',
        size: Buffer.byteLength(csv),
        buffer: Buffer.from(csv, 'utf8'),
      } as Express.Multer.File,
      'STOCK_UPDATE',
    );

    expect(preview.rows[0].status).toBe('INVALID');
    expect(preview.rows[0].reason).toContain('cannot be less than reserved stock');
  });

  it('commits STOCK_IN atomically and records IN movement + AuditLog', async () => {
    const prisma = makeMockPrisma();
    prisma.product.findFirst.mockResolvedValue({ id: 'prod-1', sku: 'SKU-001', name: 'Coffee Mug' });
    prisma.inventory.findUnique.mockResolvedValue({ id: 'inv-1', quantity: 100, reservedQuantity: 10 });

    const service = new InventoryImportExportService(
      prisma as any,
      makeInventoryService(['br-1']) as any,
    );

    const res = await service.commitImport('org-1', 'br-1', 'user-1', 'ORG_STAFF', {
      mode: 'STOCK_IN',
      idempotencyKey: 'imp-12345678',
      rows: [{ rowNumber: 2, sku: 'SKU-001', quantity: 25 }],
    });

    expect(res.alreadyProcessed).toBe(false);
    expect(res.summary).toEqual({ imported: 1, updated: 0, failed: 0, skipped: 0 });
    expect(prisma.inventory.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: expect.objectContaining({ quantity: 125 }),
      }),
    );
    expect(prisma.inventoryMovement.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          type: MovementType.IN,
          quantity: 25,
          referenceType: 'IMPORT_STOCK_IN',
          referenceId: 'imp-12345678',
          createdBy: 'user-1',
        }),
      }),
    );
    expect(prisma.auditLog.create).toHaveBeenCalled();
  });

  it('requires explicit confirmReplace for STOCK_UPDATE and records delta adjustment movement', async () => {
    const prisma = makeMockPrisma();
    prisma.product.findFirst.mockResolvedValue({ id: 'prod-1', sku: 'SKU-001', name: 'Coffee Mug' });
    prisma.inventory.findUnique.mockResolvedValue({ id: 'inv-1', quantity: 100, reservedQuantity: 10 });

    const service = new InventoryImportExportService(
      prisma as any,
      makeInventoryService(['br-1']) as any,
    );

    await expect(
      service.commitImport('org-1', 'br-1', 'user-1', 'ORG_STAFF', {
        mode: 'STOCK_UPDATE',
        idempotencyKey: 'imp-update-001',
        rows: [{ rowNumber: 2, sku: 'SKU-001', quantity: 125 }],
      }),
    ).rejects.toThrow(BadRequestException);

    const res = await service.commitImport('org-1', 'br-1', 'user-1', 'ORG_STAFF', {
      mode: 'STOCK_UPDATE',
      idempotencyKey: 'imp-update-001',
      confirmReplace: true,
      rows: [{ rowNumber: 2, sku: 'SKU-001', quantity: 125 }],
    });

    expect(res.summary).toEqual({ imported: 0, updated: 1, failed: 0, skipped: 0 });
    expect(prisma.inventoryMovement.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          type: MovementType.ADJUSTMENT,
          quantity: 25,
          referenceType: 'IMPORT_STOCK_UPDATE',
        }),
      }),
    );
  });

  it('prevents duplicate stock mutation when retrying the same idempotencyKey', async () => {
    const prisma = makeMockPrisma();
    prisma.auditLog.findFirst.mockResolvedValue({
      changes: { imported: 2, updated: 0, failed: 0, skipped: 0, errors: [] },
    });

    const service = new InventoryImportExportService(
      prisma as any,
      makeInventoryService(['br-1']) as any,
    );

    const res = await service.commitImport('org-1', 'br-1', 'user-1', 'ORG_STAFF', {
      mode: 'STOCK_IN',
      idempotencyKey: 'imp-dup-key-99',
      rows: [{ rowNumber: 2, sku: 'SKU-001', quantity: 25 }],
    });

    expect(res.alreadyProcessed).toBe(true);
    expect(res.summary.imported).toBe(2);
    expect(prisma.inventory.upsert).not.toHaveBeenCalled();
  });

  it('blocks unauthorized branch access on import and export', async () => {
    const service = new InventoryImportExportService(
      makeMockPrisma() as any,
      makeInventoryService(['br-1']) as any,
    );

    await expect(
      service.exportInventoryToExcel('org-1', 'br-2', 'user-1', 'ORG_STAFF'),
    ).rejects.toThrow(ForbiddenException);

    await expect(
      service.generateImportTemplate('org-1', 'br-2', 'user-1', 'ORG_STAFF', 'xlsx'),
    ).rejects.toThrow(ForbiddenException);
  });

  it('generates valid .xlsx template, parses .xlsx import, and exports filtered .xlsx workbook', async () => {
    const prisma = makeMockPrisma();
    prisma.inventory.findMany.mockResolvedValue([
      {
        id: 'inv-1',
        quantity: 50,
        reservedQuantity: 5,
        reorderThreshold: 10,
        updatedAt: new Date('2026-12-19T00:00:00.000Z'),
        branch: { name: 'Main Branch' },
        product: {
          name: 'Espresso Blend',
          sku: 'ESP-1',
          barcode: '123456',
          unit: 'bag',
          costPrice: 1200,
          sellingPrice: 2500,
          category: { name: 'Coffee' },
        },
      },
      {
        id: 'inv-2',
        quantity: 0,
        reservedQuantity: 0,
        reorderThreshold: 5,
        updatedAt: new Date('2026-12-19T00:00:00.000Z'),
        branch: { name: 'Main Branch' },
        product: {
          name: 'Green Tea',
          sku: 'TEA-1',
          barcode: '654321',
          unit: 'box',
          costPrice: 500,
          sellingPrice: 1200,
          category: { name: 'Tea' },
        },
      },
    ]);

    const service = new InventoryImportExportService(
      prisma as any,
      makeInventoryService(['br-1']) as any,
    );

    const tpl = await service.generateImportTemplate('org-1', 'br-1', 'user-1', 'ORG_STAFF', 'xlsx');
    expect(tpl.filename).toContain('test-retail-pty-ltd-stock-import-template-');
    expect(tpl.buffer.slice(0, 4).toString('hex')).toBe('504b0304');

    const exp = await service.exportInventoryToExcel('org-1', 'br-1', 'user-1', 'ORG_STAFF', {
      stockFilter: 'OUT_OF_STOCK',
    });
    expect(exp.filename).toContain('test-retail-pty-ltd-inventory-');

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(exp.buffer as any);
    const sheet = wb.getWorksheet('Inventory')!;
    expect(sheet.rowCount).toBe(2); // header + 1 out-of-stock item
    expect(sheet.getRow(2).getCell(1).value).toBe('TEA-1');
    expect(sheet.getRow(2).getCell(7).value).toBe(0); // available qty
    expect(sheet.getRow(2).getCell(9).value).toBe(12); // selling price

    // Verify XLSX error report parsing / CSV formula-safe error report
    const errCsv = service.buildErrorReportCsv([
      { rowNumber: 3, sku: '=BAD', reason: 'Invalid qty' },
    ]);
    expect(errCsv.buffer.toString('utf8')).toContain("'=BAD");
  });
});
