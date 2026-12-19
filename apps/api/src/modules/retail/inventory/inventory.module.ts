import { Module } from '@nestjs/common';
import { InventoryService } from './inventory.service';
import { InventoryImportExportService } from './inventory-import-export.service';
import { InventoryController } from './inventory.controller';

@Module({
  controllers: [InventoryController],
  providers: [InventoryService, InventoryImportExportService],
  exports: [InventoryService, InventoryImportExportService],
})
export class InventoryModule {}
