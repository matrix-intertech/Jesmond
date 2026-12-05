import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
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
  CreateNegotiatedPriceDto,
  ReplacePriceTiersDto,
  UpdateOfferingPricingDto,
} from '../dto/vendor-catalogue.dto';
import { AuthenticatedOrgUser } from '../services/vendor-onboarding.service';
import { VendorPricingService } from '../services/vendor-pricing.service';
import { VendorPriceHistoryService } from '../services/vendor-price-history.service';

@ApiTags('Vendor Pricing')
@ApiBearerAuth()
@Controller('vendor/offerings/:offeringId/pricing')
@UseGuards(JwtAuthGuard, RolesGuard, VendorAccountGuard)
@Roles(UserRole.ORG_STAFF, UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class VendorPricingController {
  constructor(
    private readonly pricingService: VendorPricingService,
    private readonly historyService: VendorPriceHistoryService,
  ) {}

  @Patch('base')
  async updateBasePricing(
    @Param('offeringId') offeringId: string,
    @Request() req: { user: AuthenticatedOrgUser },
    @Body() dto: UpdateOfferingPricingDto,
  ) {
    return this.pricingService.updateBasePricing(offeringId, req.user, dto);
  }

  @Put('tiers')
  async replaceTiers(
    @Param('offeringId') offeringId: string,
    @Request() req: { user: AuthenticatedOrgUser },
    @Body() dto: ReplacePriceTiersDto,
  ) {
    return this.pricingService.replacePriceTiers(offeringId, req.user, dto);
  }

  @Post('negotiated')
  async createNegotiatedPrice(
    @Param('offeringId') offeringId: string,
    @Request() req: { user: AuthenticatedOrgUser },
    @Body() dto: CreateNegotiatedPriceDto,
  ) {
    return this.pricingService.createNegotiatedPrice(offeringId, req.user, dto);
  }

  @Delete('negotiated/:priceId')
  async deactivateNegotiatedPrice(
    @Param('offeringId') offeringId: string,
    @Param('priceId') priceId: string,
    @Request() req: { user: AuthenticatedOrgUser },
  ) {
    return this.pricingService.deactivateNegotiatedPrice(
      offeringId,
      priceId,
      req.user,
    );
  }

  @Get('history')
  async listPriceHistory(
    @Param('offeringId') offeringId: string,
    @Request() req: { user: AuthenticatedOrgUser },
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    const parsedPage = page ? Number.parseInt(page, 10) : 1;
    const parsedLimit = limit ? Number.parseInt(limit, 10) : 20;
    return this.historyService.listPriceHistory(
      offeringId,
      req.user,
      parsedPage,
      parsedLimit,
    );
  }
}
