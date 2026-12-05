import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  SubscriptionActorType,
  SubscriptionBillingInterval,
  SubscriptionPaymentStatus,
  SubscriptionProfileType,
  SubscriptionSource,
  SubscriptionStatus,
  UserRole,
} from '@prisma/client';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import { FeatureFlagService } from '../../admin/feature-flag.service';
import { PrismaService } from '../../prisma/prisma.service';
import { EnterpriseOverrideService } from '../../subscriptions/services/enterprise-override.service';
import { SubscriptionLifecycleService } from '../../subscriptions/services/subscription-lifecycle.service';
import {
  AssignVendorSubscriptionDto,
  CreateVendorPlanDto,
  CreateVendorPlanPriceDto,
  ToggleVendorSubscriptionsDto,
  UpsertVendorEntitlementOverrideDto,
} from '../dto/vendor-subscription.dto';
import { VENDOR_SUBSCRIPTIONS_ENABLED_FLAG } from '../services/vendor-entitlement.service';
import { AuthenticatedOrgUser } from '../services/vendor-onboarding.service';

@ApiTags('Admin Vendor Subscriptions')
@ApiBearerAuth()
@Controller('admin/vendors/subscriptions')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class AdminVendorSubscriptionsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly featureFlagService: FeatureFlagService,
    private readonly lifecycleService: SubscriptionLifecycleService,
    private readonly overrideService: EnterpriseOverrideService,
  ) {}

  @Get('feature-flag')
  async getFeatureFlag() {
    const enabled = await this.featureFlagService.isEnabled(
      VENDOR_SUBSCRIPTIONS_ENABLED_FLAG,
    );
    const state = await this.featureFlagService.getFeatureState(
      VENDOR_SUBSCRIPTIONS_ENABLED_FLAG,
    );
    return {
      key: VENDOR_SUBSCRIPTIONS_ENABLED_FLAG,
      enabled,
      record: state,
    };
  }

  @Patch('feature-flag')
  async setFeatureFlag(
    @Request() req: { user: AuthenticatedOrgUser },
    @Body() dto: ToggleVendorSubscriptionsDto,
  ) {
    const updated = await this.featureFlagService.setFeatureState(
      VENDOR_SUBSCRIPTIONS_ENABLED_FLAG,
      dto.enabled,
      req.user.id,
    );

    await this.prisma.auditLog.create({
      data: {
        actorId: req.user.id,
        actorType: 'USER',
        action: 'VENDOR_SUBSCRIPTIONS_FLAG_UPDATED',
        resourceType: 'FeatureFlag',
        resourceId: VENDOR_SUBSCRIPTIONS_ENABLED_FLAG,
        changes: { enabled: dto.enabled, reason: dto.reason ?? null },
      },
    });

    return {
      key: VENDOR_SUBSCRIPTIONS_ENABLED_FLAG,
      enabled: updated.enabled,
      record: updated,
    };
  }

  @Get('plans')
  async listPlans() {
    return this.prisma.subscriptionPlan.findMany({
      where: { profileType: SubscriptionProfileType.VENDOR },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }],
      include: {
        prices: { orderBy: [{ interval: 'asc' }, { priceVersion: 'desc' }] },
      },
    });
  }

  @Post('plans')
  async createPlan(@Body() dto: CreateVendorPlanDto) {
    return this.prisma.subscriptionPlan.create({
      data: {
        profileType: SubscriptionProfileType.VENDOR,
        code: dto.code.trim().toUpperCase(),
        name: dto.name.trim(),
        description: dto.description?.trim() ?? null,
        tier: dto.tier,
        isFree: dto.isFree ?? false,
        isPublic: dto.isPublic ?? true,
        gracePeriodDays: dto.gracePeriodDays ?? 7,
        sortOrder: dto.sortOrder ?? 0,
      },
    });
  }

  @Post('plans/:planId/prices')
  async createPlanPrice(
    @Param('planId') planId: string,
    @Body() dto: CreateVendorPlanPriceDto,
  ) {
    const plan = await this.prisma.subscriptionPlan.findUnique({
      where: { id: planId },
    });
    if (!plan || plan.profileType !== SubscriptionProfileType.VENDOR) {
      throw new NotFoundException('Vendor subscription plan not found.');
    }

    const latest = await this.prisma.subscriptionPlanPrice.findFirst({
      where: {
        planId,
        interval: dto.interval,
        currency: dto.currency.toUpperCase(),
      },
      orderBy: { priceVersion: 'desc' },
    });

    return this.prisma.subscriptionPlanPrice.create({
      data: {
        planId,
        priceVersion: (latest?.priceVersion ?? 0) + 1,
        interval: dto.interval,
        unitAmountMinor: dto.unitAmountMinor,
        currency: dto.currency.toUpperCase(),
        externalPriceId: dto.externalPriceId?.trim() || null,
        isActive: true,
      },
    });
  }

  @Get()
  async listVendorSubscriptions(
    @Query('status') status?: SubscriptionStatus,
    @Query('billingFailureOnly') billingFailureOnly?: string,
  ) {
    const onlyFailures = billingFailureOnly === 'true';
    const [subscriptions, trials, failedTransactions] = await Promise.all([
      this.prisma.organizationSubscription.findMany({
        where: {
          profileType: SubscriptionProfileType.VENDOR,
          ...(status ? { status } : {}),
          ...(onlyFailures
            ? {
                paymentTransactions: {
                  some: { status: SubscriptionPaymentStatus.FAILED },
                },
              }
            : {}),
        },
        orderBy: { createdAt: 'desc' },
        take: 100,
        include: {
          organization: { select: { id: true, name: true } },
          plan: { select: { id: true, code: true, name: true, tier: true } },
          overrides: {
            include: {
              feature: { select: { key: true, name: true, valueType: true } },
            },
          },
          paymentTransactions: {
            where: { status: SubscriptionPaymentStatus.FAILED },
            orderBy: { createdAt: 'desc' },
            take: 5,
            select: {
              id: true,
              amountMinor: true,
              currency: true,
              status: true,
              createdAt: true,
            },
          },
        },
      }),
      this.prisma.vendorTrialHistory.findMany({
        orderBy: { createdAt: 'desc' },
        take: 100,
        include: {
          vendorAccount: {
            select: {
              id: true,
              status: true,
              organization: { select: { id: true, name: true } },
            },
          },
        },
      }),
      this.prisma.subscriptionPaymentTransaction.findMany({
        where: {
          status: SubscriptionPaymentStatus.FAILED,
          subscription: { profileType: SubscriptionProfileType.VENDOR },
        },
        orderBy: { createdAt: 'desc' },
        take: 50,
        include: {
          organization: { select: { id: true, name: true } },
        },
      }),
    ]);

    return { subscriptions, trials, failedTransactions };
  }

  @Post(':subscriptionId/overrides')
  async upsertOverride(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('subscriptionId') subscriptionId: string,
    @Body() dto: UpsertVendorEntitlementOverrideDto,
  ) {
    const sub = await this.prisma.organizationSubscription.findUnique({
      where: { id: subscriptionId },
      select: { id: true, organizationId: true, profileType: true },
    });
    if (!sub || sub.profileType !== SubscriptionProfileType.VENDOR) {
      throw new NotFoundException('Vendor subscription not found.');
    }

    return this.overrideService.upsertOverride({
      organizationId: sub.organizationId,
      subscriptionId: sub.id,
      featureKey: dto.featureKey,
      enabled: dto.enabled,
      limitValue: dto.limitValue ?? null,
      reason: dto.reason,
      actorId: req.user.id,
      actorType: SubscriptionActorType.USER,
    });
  }

  @Delete(':subscriptionId/overrides/:featureKey')
  async removeOverride(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('subscriptionId') subscriptionId: string,
    @Param('featureKey') featureKey: string,
    @Query('reason') reason?: string,
  ) {
    const sub = await this.prisma.organizationSubscription.findUnique({
      where: { id: subscriptionId },
      select: { id: true, organizationId: true, profileType: true },
    });
    if (!sub || sub.profileType !== SubscriptionProfileType.VENDOR) {
      throw new NotFoundException('Vendor subscription not found.');
    }

    return this.overrideService.removeOverride({
      organizationId: sub.organizationId,
      subscriptionId: sub.id,
      featureKey,
      reason: reason?.trim() || 'Admin removed vendor entitlement override',
      actorId: req.user.id,
      actorType: SubscriptionActorType.USER,
    });
  }

  @Post('assign')
  async assignSubscription(
    @Request() req: { user: AuthenticatedOrgUser },
    @Body() dto: AssignVendorSubscriptionDto,
  ) {
    const plan = await this.prisma.subscriptionPlan.findUnique({
      where: { id: dto.planId },
    });
    if (!plan || plan.profileType !== SubscriptionProfileType.VENDOR) {
      throw new BadRequestException('Invalid VENDOR subscription plan.');
    }

    const now = new Date();
    const periodDays = dto.periodDays ?? 30;
    const periodEnd = new Date(now.getTime() + periodDays * 24 * 60 * 60 * 1000);

    return this.lifecycleService.replaceSubscription({
      organizationId: dto.organizationId,
      newPlanId: plan.id,
      billingInterval: dto.billingInterval ?? SubscriptionBillingInterval.MONTHLY,
      source: SubscriptionSource.MANUAL_ADMIN,
      profileType: SubscriptionProfileType.VENDOR,
      currentPeriodStart: now,
      currentPeriodEnd: periodEnd,
      actor: {
        actorId: req.user.id,
        actorType: SubscriptionActorType.USER,
        reason: dto.reason || 'Admin assigned vendor subscription',
      },
    });
  }
}
