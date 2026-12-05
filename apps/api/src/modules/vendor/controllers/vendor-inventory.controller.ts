import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import { VendorAccountGuard } from '../guards/vendor-account.guard';
import {
  AdjustVendorInventoryDto,
  CreateVendorInventoryDto,
  UpdateInventoryThresholdDto,
} from '../dto/vendor-catalogue.dto';
import { AuthenticatedOrgUser } from '../services/vendor-onboarding.service';
import { VendorInventoryService } from '../services/vendor-inventory.service';
import { VendorStockMovementService } from '../services/vendor-stock-movement.service';

@ApiTags('Vendor Inventory')
@ApiBearerAuth()
@Controller('vendor')
@UseGuards(JwtAuthGuard, RolesGuard, VendorAccountGuard)
@Roles(UserRole.ORG_STAFF, UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class VendorInventoryController {
  constructor(
    private readonly inventoryService: VendorInventoryService,
    private readonly movementService: VendorStockMovementService,
  ) {}

  @Get('offerings/:offeringId/inventory')
  async getInventory(
    @Param('offeringId') offeringId: string,
    @Request() req: { user: AuthenticatedOrgUser },
  ) {
    return this.inventoryService.getInventoryForOffering(offeringId, req.user);
  }

  @Post('offerings/:offeringId/inventory')
  async createInventory(
    @Param('offeringId') offeringId: string,
    @Request() req: { user: AuthenticatedOrgUser },
    @Body() dto: CreateVendorInventoryDto,
  ) {
    return this.inventoryService.createInventory(offeringId, req.user, dto);
  }

  @Post('inventory/:inventoryId/adjust')
  async adjustStock(
    @Param('inventoryId') inventoryId: string,
    @Request() req: { user: AuthenticatedOrgUser },
    @Body() dto: AdjustVendorInventoryDto,
  ) {
    return this.inventoryService.adjustStock(inventoryId, req.user, dto);
  }

  @Patch('inventory/:inventoryId/threshold')
  async updateThreshold(
    @Param('inventoryId') inventoryId: string,
    @Request() req: { user: AuthenticatedOrgUser },
    @Body() dto: UpdateInventoryThresholdDto,
  ) {
    return this.inventoryService.updateThreshold(inventoryId, req.user, dto);
  }

  @Get('inventory/:inventoryId/movements')
  async listMovements(
    @Param('inventoryId') inventoryId: string,
    @Request() req: { user: AuthenticatedOrgUser },
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    const parsedPage = page ? Number.parseInt(page, 10) : 1;
    const parsedLimit = limit ? Number.parseInt(limit, 10) : 20;
    return this.movementService.listMovements(
      inventoryId,
      req.user,
      parsedPage,
      parsedLimit,
    );
  }
}
