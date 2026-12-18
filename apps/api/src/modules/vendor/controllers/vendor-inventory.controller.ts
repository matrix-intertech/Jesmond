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
  RequireVendorPermission,
  VendorAccessContext,
  VendorPermissionGuard,
} from '../guards/vendor-permission.guard';
import {
  AdjustVendorInventoryDto,
  CreateVendorInventoryDto,
  ListVendorInventoryQueryDto,
  ListVendorMovementsQueryDto,
  UpdateInventoryThresholdDto,
} from '../dto/vendor-catalogue.dto';
import { AuthenticatedOrgUser } from '../services/vendor-onboarding.service';
import { VendorInventoryService } from '../services/vendor-inventory.service';
import { VendorStockMovementService } from '../services/vendor-stock-movement.service';

interface VendorAuthedRequest {
  user: AuthenticatedOrgUser;
  vendorAccount: { id: string; organizationId: string };
  vendorAccessContext?: VendorAccessContext;
}

@ApiTags('Vendor Inventory')
@ApiBearerAuth()
@Controller('vendor')
@UseGuards(JwtAuthGuard, RolesGuard, VendorAccountGuard, VendorPermissionGuard)
@Roles(UserRole.ORG_STAFF, UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class VendorInventoryController {
  constructor(
    private readonly inventoryService: VendorInventoryService,
    private readonly movementService: VendorStockMovementService,
  ) {}

  @Get('inventory')
  @RequireVendorPermission('vendor.catalogue.view')
  async getInventoryDashboard(
    @Request() req: VendorAuthedRequest,
    @Query() query: ListVendorInventoryQueryDto,
  ) {
    return this.inventoryService.getInventoryDashboard(
      req.vendorAccount.id,
      req.user,
      query,
      req.vendorAccessContext,
    );
  }

  @Get('inventory/movements')
  @RequireVendorPermission('vendor.catalogue.view')
  async listVendorMovements(
    @Request() req: VendorAuthedRequest,
    @Query() query: ListVendorMovementsQueryDto,
  ) {
    return this.movementService.listVendorMovements(
      req.vendorAccount.id,
      req.user,
      query,
      req.vendorAccessContext,
    );
  }

  @Get('offerings/:offeringId/inventory')
  @RequireVendorPermission('vendor.catalogue.view')
  async getInventory(
    @Param('offeringId') offeringId: string,
    @Request() req: VendorAuthedRequest,
  ) {
    return this.inventoryService.getInventoryForOffering(
      offeringId,
      req.user,
      req.vendorAccessContext,
    );
  }

  @Post('offerings/:offeringId/inventory')
  @RequireVendorPermission('vendor.catalogue.update')
  async createInventory(
    @Param('offeringId') offeringId: string,
    @Request() req: VendorAuthedRequest,
    @Body() dto: CreateVendorInventoryDto,
  ) {
    return this.inventoryService.createInventory(
      offeringId,
      req.user,
      dto,
      req.vendorAccessContext,
    );
  }

  @Post('inventory/:inventoryId/adjust')
  @RequireVendorPermission('vendor.catalogue.update')
  async adjustStock(
    @Param('inventoryId') inventoryId: string,
    @Request() req: VendorAuthedRequest,
    @Body() dto: AdjustVendorInventoryDto,
  ) {
    return this.inventoryService.adjustStock(
      inventoryId,
      req.user,
      dto,
      req.vendorAccessContext,
    );
  }

  @Patch('inventory/:inventoryId/threshold')
  @RequireVendorPermission('vendor.catalogue.update')
  async updateThreshold(
    @Param('inventoryId') inventoryId: string,
    @Request() req: VendorAuthedRequest,
    @Body() dto: UpdateInventoryThresholdDto,
  ) {
    return this.inventoryService.updateThreshold(
      inventoryId,
      req.user,
      dto,
      req.vendorAccessContext,
    );
  }

  @Get('inventory/:inventoryId/movements')
  @RequireVendorPermission('vendor.catalogue.view')
  async listMovements(
    @Param('inventoryId') inventoryId: string,
    @Request() req: VendorAuthedRequest,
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
      req.vendorAccessContext,
    );
  }
}
