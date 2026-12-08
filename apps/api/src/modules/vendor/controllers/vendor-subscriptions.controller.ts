import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Post,
  Request,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { SubscriptionProfileType, UserRole, VendorAccount } from '@prisma/client';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import { SubscriptionBillingService } from '../../subscriptions/services/subscription-billing.service';
import { VendorAccountGuard } from '../guards/vendor-account.guard';
import {
  RequireVendorPermission,
  VendorPermissionGuard,
} from '../guards/vendor-permission.guard';
import {
  CreateVendorBillingPortalDto,
  StartVendorCheckoutDto,
} from '../dto/vendor-subscription.dto';
import { VendorAccessService } from '../services/vendor-access.service';
import { VendorEntitlementService } from '../services/vendor-entitlement.service';
import { AuthenticatedOrgUser } from '../services/vendor-onboarding.service';
import { VendorTrialService } from '../services/vendor-trial.service';

@ApiTags('Vendor Subscriptions')
@ApiBearerAuth()
@Controller('vendor/subscription')
@UseGuards(JwtAuthGuard, RolesGuard, VendorAccountGuard, VendorPermissionGuard)
@RequireVendorPermission('vendor.subscriptions.manage')
@Roles(UserRole.ORG_STAFF, UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class VendorSubscriptionsController {
  constructor(
    private readonly entitlementService: VendorEntitlementService,
    private readonly trialService: VendorTrialService,
    private readonly billingService: SubscriptionBillingService,
    private readonly vendorAccessService: VendorAccessService,
  ) {}

  @Get()
  async getOverview(
    @Request() req: { user: AuthenticatedOrgUser; vendorAccount: VendorAccount },
  ) {
    return this.entitlementService.getVendorSubscriptionOverview(
      req.vendorAccount.id,
      req.vendorAccount.organizationId,
    );
  }

  @Post('trial')
  async startTrial(
    @Request() req: { user: AuthenticatedOrgUser; vendorAccount: VendorAccount },
  ) {
    this.vendorAccessService.assertOrgAdminOrVendorAdmin(req.user);
    return this.trialService.startVendorTrial(
      req.vendorAccount.id,
      req.vendorAccount.organizationId,
      req.user.id,
    );
  }

  @Post('checkout')
  async createCheckout(
    @Request() req: { user: AuthenticatedOrgUser; vendorAccount: VendorAccount },
    @Body() dto: StartVendorCheckoutDto,
  ) {
    this.vendorAccessService.assertOrgAdminOrVendorAdmin(req.user);
    const enabled = await this.entitlementService.isVendorSubscriptionsEnabled();
    if (!enabled) {
      throw new BadRequestException(
        'Vendor subscriptions are currently disabled by platform administration.',
      );
    }
    return this.billingService.createCheckoutSession({
      organizationId: req.vendorAccount.organizationId,
      userId: req.user.id,
      userEmail: req.user.email,
      planId: dto.planId,
      planPriceId: dto.planPriceId,
      profileType: SubscriptionProfileType.VENDOR,
      successUrl: dto.successUrl,
      cancelUrl: dto.cancelUrl,
      idempotencyKey: dto.idempotencyKey,
    });
  }

  @Post('billing-portal')
  async createBillingPortal(
    @Request() req: { user: AuthenticatedOrgUser; vendorAccount: VendorAccount },
    @Body() dto: CreateVendorBillingPortalDto,
  ) {
    this.vendorAccessService.assertOrgAdminOrVendorAdmin(req.user);
    const enabled = await this.entitlementService.isVendorSubscriptionsEnabled();
    if (!enabled) {
      throw new ForbiddenException(
        'Vendor subscriptions are currently disabled by platform administration.',
      );
    }
    return this.billingService.createBillingPortalSession({
      organizationId: req.vendorAccount.organizationId,
      profileType: SubscriptionProfileType.VENDOR,
      idempotencyKey: dto.idempotencyKey,
    });
  }

  @Get('billing-history')
  async billingHistory(
    @Request() req: { user: AuthenticatedOrgUser; vendorAccount: VendorAccount },
  ) {
    return this.billingService.listOrganizationBillingHistory(
      req.vendorAccount.organizationId,
    );
  }
}
