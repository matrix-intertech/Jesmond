import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Patch,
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
  RequireVendorPermission,
  VendorAccessContext,
  VendorPermissionGuard,
} from '../guards/vendor-permission.guard';
import {
  AcceptVendorOrderDto,
  CancelVendorOrderDto,
  CompleteVendorOrderDto,
  ListVendorOrdersQueryDto,
  RejectVendorOrderDto,
  UpdateOrderFulfilmentDto,
  UpdateVendorOrderCreditDto,
  UpdateVendorOrderPaymentStatusDto,
} from '../dto/vendor-procurement.dto';
import { AuthenticatedOrgUser } from '../services/vendor-onboarding.service';
import { VendorOrdersService } from '../services/vendor-orders.service';

@ApiTags('Vendor Orders')
@ApiBearerAuth()
@Controller('vendor/orders')
@UseGuards(JwtAuthGuard, RolesGuard, VendorAccountGuard, VendorPermissionGuard)
@Roles(UserRole.ORG_STAFF, UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class VendorOrdersController {
  constructor(private readonly ordersService: VendorOrdersService) {}

  @Get()
  @RequireVendorPermission('vendor.orders.view')
  async listOrders(
    @Request()
    req: {
      user: AuthenticatedOrgUser;
      vendorAccount: VendorAccount;
      vendorAccessContext?: VendorAccessContext;
    },
    @Query() query: ListVendorOrdersQueryDto,
  ) {
    const res = await this.ordersService.listVendorOrders(
      req.user,
      req.vendorAccount.id,
      query,
    );
    const ctx = req.vendorAccessContext;
    if (ctx && !ctx.isOwner && ctx.branchScope === 'ASSIGNED_BRANCHES') {
      const allowed = new Set(ctx.assignedLocationIds);
      const filtered = (res.items || []).filter(
        (o: any) => !o.locationId || allowed.has(o.locationId),
      );
      return { ...res, items: filtered, total: filtered.length };
    }
    return res;
  }

  @Get(':orderId')
  @RequireVendorPermission('vendor.orders.view')
  async getOrder(
    @Request()
    req: {
      user: AuthenticatedOrgUser;
      vendorAccount: VendorAccount;
      vendorAccessContext?: VendorAccessContext;
    },
    @Param('orderId') orderId: string,
  ) {
    const order = await this.ordersService.getVendorOrder(
      req.user,
      req.vendorAccount.id,
      orderId,
    );
    const ctx = req.vendorAccessContext;
    if (
      ctx &&
      !ctx.isOwner &&
      ctx.branchScope === 'ASSIGNED_BRANCHES' &&
      (order as any)?.locationId &&
      !ctx.assignedLocationIds.includes((order as any).locationId)
    ) {
      throw new ForbiddenException(
        'You do not have branch access to this procurement order.',
      );
    }
    return order;
  }

  @Post(':orderId/accept')
  @RequireApprovedVendor()
  @RequireVendorPermission('vendor.orders.accept')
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
  @RequireVendorPermission('vendor.orders.reject')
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
  @RequireVendorPermission('vendor.orders.update')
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
  @RequireVendorPermission('vendor.orders.update')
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
  @RequireVendorPermission('vendor.orders.update')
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

  @Patch(':orderId/payment-status')
  @RequireVendorPermission('vendor.orders.payment.update')
  async updatePaymentStatus(
    @Request() req: { user: AuthenticatedOrgUser; vendorAccount: VendorAccount },
    @Param('orderId') orderId: string,
    @Body() dto: UpdateVendorOrderPaymentStatusDto,
  ) {
    return this.ordersService.updatePaymentStatus(
      req.user,
      req.vendorAccount.id,
      orderId,
      dto,
    );
  }

  @Patch(':orderId/credit-order')
  @RequireVendorPermission('vendor.orders.credit.update')
  async updateCreditOrder(
    @Request() req: { user: AuthenticatedOrgUser; vendorAccount: VendorAccount },
    @Param('orderId') orderId: string,
    @Body() dto: UpdateVendorOrderCreditDto,
  ) {
    return this.ordersService.updateCreditOrder(
      req.user,
      req.vendorAccount.id,
      orderId,
      dto,
    );
  }
}
