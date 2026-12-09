import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import {
  DiscoverSuppliersQueryDto,
  ListSupplierCatalogueQueryDto,
  SaveSupplierDto,
} from '../dto/buyer-marketplace.dto';
import {
  AllowIneligibleBuyerRead,
  BuyerAccessGuard,
  RequireBuyerPermission,
} from '../guards/buyer-access.guard';
import type { BuyerRequest } from '../guards/buyer-access.guard';
import { BuyerDiscoveryRateLimitGuard } from '../guards/buyer-rate-limit.guard';
import { BUYER_PERMISSIONS } from '../services/buyer-access.service';
import { BuyerMarketplaceService } from '../services/buyer-marketplace.service';

@Controller('buyer')
@UseGuards(JwtAuthGuard, BuyerAccessGuard)
export class BuyerMarketplaceController {
  constructor(private readonly marketplaceService: BuyerMarketplaceService) {}

  @Get('me')
  @AllowIneligibleBuyerRead()
  getBuyerMe(@Req() req: BuyerRequest) {
    return this.marketplaceService.getBuyerMe(req.buyerContext!);
  }

  @Get('dashboard')
  @AllowIneligibleBuyerRead()
  @RequireBuyerPermission(BUYER_PERMISSIONS.MARKETPLACE_VIEW)
  getBuyerDashboard(@Req() req: BuyerRequest) {
    return this.marketplaceService.getBuyerDashboard(req.buyerContext!);
  }

  @Get('suppliers/filters')
  @RequireBuyerPermission(BUYER_PERMISSIONS.MARKETPLACE_VIEW)
  @UseGuards(BuyerDiscoveryRateLimitGuard)
  getDiscoveryFilters() {
    return this.marketplaceService.getDiscoveryFilters();
  }

  @Get('suppliers')
  @RequireBuyerPermission(BUYER_PERMISSIONS.MARKETPLACE_VIEW)
  @UseGuards(BuyerDiscoveryRateLimitGuard)
  discoverSuppliers(
    @Req() req: BuyerRequest,
    @Query() query: DiscoverSuppliersQueryDto,
  ) {
    return this.marketplaceService.discoverSuppliers(req.buyerContext!, query);
  }

  @Get('suppliers/:id')
  @RequireBuyerPermission(BUYER_PERMISSIONS.MARKETPLACE_VIEW)
  @UseGuards(BuyerDiscoveryRateLimitGuard)
  getSupplierProfile(
    @Req() req: BuyerRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.marketplaceService.getSupplierProfile(req.buyerContext!, id);
  }

  @Get('suppliers/:id/catalogue')
  @RequireBuyerPermission(BUYER_PERMISSIONS.MARKETPLACE_VIEW)
  @UseGuards(BuyerDiscoveryRateLimitGuard)
  getSupplierCatalogue(
    @Req() req: BuyerRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: ListSupplierCatalogueQueryDto,
  ) {
    return this.marketplaceService.getSupplierCatalogue(req.buyerContext!, id, query);
  }

  @Get('suppliers/:id/catalogue/:offeringId')
  @RequireBuyerPermission(BUYER_PERMISSIONS.MARKETPLACE_VIEW)
  @UseGuards(BuyerDiscoveryRateLimitGuard)
  getSupplierOfferingDetail(
    @Req() req: BuyerRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('offeringId', ParseUUIDPipe) offeringId: string,
  ) {
    return this.marketplaceService.getSupplierOfferingDetail(
      req.buyerContext!,
      id,
      offeringId,
    );
  }

  @Get('saved-suppliers')
  @RequireBuyerPermission(BUYER_PERMISSIONS.MARKETPLACE_VIEW)
  listSavedSuppliers(@Req() req: BuyerRequest) {
    return this.marketplaceService.listSavedSuppliers(req.buyerContext!);
  }

  @Post('saved-suppliers')
  @RequireBuyerPermission(BUYER_PERMISSIONS.SAVED_SUPPLIERS_MANAGE)
  saveSupplier(@Req() req: BuyerRequest, @Body() dto: SaveSupplierDto) {
    return this.marketplaceService.saveSupplier(req.buyerContext!, dto);
  }

  @Delete('saved-suppliers/:supplierId')
  @RequireBuyerPermission(BUYER_PERMISSIONS.SAVED_SUPPLIERS_MANAGE)
  removeSavedSupplier(
    @Req() req: BuyerRequest,
    @Param('supplierId', ParseUUIDPipe) supplierId: string,
  ) {
    return this.marketplaceService.removeSavedSupplier(req.buyerContext!, supplierId);
  }
}
