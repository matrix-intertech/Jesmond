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
import { UserRole, VendorAccount } from '@prisma/client';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import {
  RequireApprovedVendor,
  VendorAccountGuard,
} from '../guards/vendor-account.guard';
import {
  AcceptVendorOrderDto,
  CancelVendorOrderDto,
  CompleteVendorOrderDto,
  ListVendorOrdersQueryDto,
  RejectVendorOrderDto,
  UpdateOrderFulfilmentDto,
} from '../dto/vendor-procurement.dto';
import { AuthenticatedOrgUser } from '../services/vendor-onboarding.service';
import { VendorOrdersService } from '../services/vendor-orders.service';

@ApiTags('Vendor Orders')
@ApiBearerAuth()
@Controller('vendor/orders')
@UseGuards(JwtAuthGuard, RolesGuard, VendorAccountGuard)
@Roles(UserRole.ORG_STAFF, UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class VendorOrdersController {
  constructor(private readonly ordersService: VendorOrdersService) {}

  @Get()
  async listOrders(
    @Request() req: { user: AuthenticatedOrgUser; vendorAccount: VendorAccount },
    @Query() query: ListVendorOrdersQueryDto,
  ) {
    return this.ordersService.listVendorOrders(
      req.user,
      req.vendorAccount.id,
      query,
    );
  }

  @Get(':orderId')
  async getOrder(
    @Request() req: { user: AuthenticatedOrgUser; vendorAccount: VendorAccount },
    @Param('orderId') orderId: string,
  ) {
    return this.ordersService.getVendorOrder(
      req.user,
      req.vendorAccount.id,
      orderId,
    );
  }

  @Post(':orderId/accept')
  @RequireApprovedVendor()
  async acceptOrder(
    @Request() req: { user: AuthenticatedOrgUser; vendorAccount: VendorAccount },
    @Param('orderId') orderId: string,
    @Body() dto: AcceptVendorOrderDto,
  ) {
    return this.ordersService.acceptOrder(
      req.user,
      req.vendorAccount.id,
      orderId,
      dto,
    );
  }

  @Post(':orderId/reject')
  async rejectOrder(
    @Request() req: { user: AuthenticatedOrgUser; vendorAccount: VendorAccount },
    @Param('orderId') orderId: string,
    @Body() dto: RejectVendorOrderDto,
  ) {
    return this.ordersService.rejectOrder(
      req.user,
      req.vendorAccount.id,
      orderId,
      dto,
    );
  }

  @Post(':orderId/cancel')
  async cancelOrder(
    @Request() req: { user: AuthenticatedOrgUser; vendorAccount: VendorAccount },
    @Param('orderId') orderId: string,
    @Body() dto: CancelVendorOrderDto,
  ) {
    return this.ordersService.cancelOrderByVendor(
      req.user,
      req.vendorAccount.id,
      orderId,
      dto,
    );
  }

  @Post(':orderId/fulfilment')
  @RequireApprovedVendor()
  async startFulfilment(
    @Request() req: { user: AuthenticatedOrgUser; vendorAccount: VendorAccount },
    @Param('orderId') orderId: string,
    @Body() dto: UpdateOrderFulfilmentDto,
  ) {
    return this.ordersService.startFulfilment(
      req.user,
      req.vendorAccount.id,
      orderId,
      dto,
    );
  }

  @Post(':orderId/complete')
  @RequireApprovedVendor()
  async completeOrder(
    @Request() req: { user: AuthenticatedOrgUser; vendorAccount: VendorAccount },
    @Param('orderId') orderId: string,
    @Body() dto: CompleteVendorOrderDto,
  ) {
    return this.ordersService.completeOrder(
      req.user,
      req.vendorAccount.id,
      orderId,
      dto,
    );
  }
}
