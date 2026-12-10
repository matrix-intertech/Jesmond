import {
  Body,
  Controller,
  Get,
  Param,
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
import {
  BuyerAccessGuard,
  RequireBuyerPermission,
  RequireVerifiedBuyerOrder,
} from '../../buyer/guards/buyer-access.guard';
import { BUYER_PERMISSIONS } from '../../buyer/services/buyer-access.service';
import {
  CancelVendorOrderDto,
  CreateVendorOrderDto,
  ListVendorOrdersQueryDto,
  ListVendorRelationshipsQueryDto,
  RequestVendorRelationshipDto,
} from '../dto/vendor-procurement.dto';
import { AuthenticatedOrgUser } from '../services/vendor-onboarding.service';
import { VendorRelationshipsService } from '../services/vendor-relationships.service';
import { VendorOrdersService } from '../services/vendor-orders.service';

@ApiTags('Buyer Vendor Procurement')
@ApiBearerAuth()
@Controller('buyer/vendor')
@UseGuards(JwtAuthGuard, RolesGuard, BuyerAccessGuard)
@Roles(UserRole.ORG_STAFF, UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class BuyerProcurementController {
  constructor(
    private readonly relationshipsService: VendorRelationshipsService,
    private readonly ordersService: VendorOrdersService,
  ) {}

  @Post('relationships')
  @RequireBuyerPermission(BUYER_PERMISSIONS.ORDERS_CREATE)
  @RequireVerifiedBuyerOrder()
  async requestRelationship(
    @Request() req: { user: AuthenticatedOrgUser },
    @Body() dto: RequestVendorRelationshipDto,
  ) {
    return this.relationshipsService.requestRelationship(req.user, dto);
  }

  @Get('relationships')
  @RequireBuyerPermission(BUYER_PERMISSIONS.MARKETPLACE_VIEW)
  async listRelationships(
    @Request() req: { user: AuthenticatedOrgUser },
    @Query() query: ListVendorRelationshipsQueryDto,
  ) {
    return this.relationshipsService.listBuyerRelationships(req.user, query);
  }

  @Get('relationships/:relationshipId')
  @RequireBuyerPermission(BUYER_PERMISSIONS.MARKETPLACE_VIEW)
  async getRelationship(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('relationshipId') relationshipId: string,
  ) {
    return this.relationshipsService.getBuyerRelationship(
      req.user,
      relationshipId,
    );
  }

  @Post('orders')
  @RequireBuyerPermission(BUYER_PERMISSIONS.ORDERS_CREATE)
  @RequireVerifiedBuyerOrder()
  async createOrder(
    @Request() req: { user: AuthenticatedOrgUser },
    @Body() dto: CreateVendorOrderDto,
  ) {
    return this.ordersService.createOrder(req.user, dto);
  }

  @Get('orders')
  @RequireBuyerPermission(BUYER_PERMISSIONS.MARKETPLACE_VIEW)
  async listOrders(
    @Request() req: { user: AuthenticatedOrgUser },
    @Query() query: ListVendorOrdersQueryDto,
  ) {
    return this.ordersService.listBuyerOrders(req.user, query);
  }

  @Get('orders/:orderId')
  @RequireBuyerPermission(BUYER_PERMISSIONS.MARKETPLACE_VIEW)
  async getOrder(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('orderId') orderId: string,
  ) {
    return this.ordersService.getBuyerOrder(req.user, orderId);
  }

  @Post('orders/:orderId/cancel')
  @RequireBuyerPermission(BUYER_PERMISSIONS.ORDERS_CREATE)
  @RequireVerifiedBuyerOrder()
  async cancelOrder(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('orderId') orderId: string,
    @Body() dto: CancelVendorOrderDto,
  ) {
    return this.ordersService.cancelOrderByBuyer(req.user, orderId, dto);
  }
}
