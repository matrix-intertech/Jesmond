import { Test, TestingModule } from '@nestjs/testing';
import { InventoryController } from './inventory.controller';
import { InventoryService } from './inventory.service';
import { InventoryImportExportService } from './inventory-import-export.service';
import { PrismaService } from '../../prisma/prisma.service';

describe('InventoryController', () => {
  let controller: InventoryController;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [InventoryController],
      providers: [
        { provide: InventoryService, useValue: {} },
        { provide: InventoryImportExportService, useValue: {} },
        {
          provide: PrismaService,
          useValue: { orgStaff: { findUnique: jest.fn() } },
        },
      ],
    }).compile();

    controller = module.get<InventoryController>(InventoryController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });
});
