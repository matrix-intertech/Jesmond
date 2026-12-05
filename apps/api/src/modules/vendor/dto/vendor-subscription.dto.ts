import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUrl,
  Length,
  Min,
} from 'class-validator';
import { Type } from 'class-transformer';
import {
  SubscriptionBillingInterval,
  SubscriptionPlanTier,
} from '@prisma/client';

export class StartVendorCheckoutDto {
  @IsString()
  planId!: string;

  @IsString()
  planPriceId!: string;

  @IsUrl({ require_tld: false })
  successUrl!: string;

  @IsUrl({ require_tld: false })
  cancelUrl!: string;

  @IsOptional()
  @IsString()
  idempotencyKey?: string;
}

export class CreateVendorBillingPortalDto {
  @IsOptional()
  @IsString()
  idempotencyKey?: string;
}

export class ToggleVendorSubscriptionsDto {
  @IsBoolean()
  enabled!: boolean;

  @IsOptional()
  @IsString()
  reason?: string;
}

export class CreateVendorPlanDto {
  @IsString()
  code!: string;

  @IsString()
  name!: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsEnum(SubscriptionPlanTier)
  tier!: SubscriptionPlanTier;

  @IsOptional()
  @IsBoolean()
  isFree?: boolean;

  @IsOptional()
  @IsBoolean()
  isPublic?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  gracePeriodDays?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  sortOrder?: number;
}

export class CreateVendorPlanPriceDto {
  @IsEnum(SubscriptionBillingInterval)
  interval!: SubscriptionBillingInterval;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  unitAmountMinor!: number;

  @IsString()
  @Length(3, 3)
  currency!: string;

  @IsOptional()
  @IsString()
  externalPriceId?: string;
}

export class AssignVendorSubscriptionDto {
  @IsString()
  organizationId!: string;

  @IsString()
  planId!: string;

  @IsOptional()
  @IsEnum(SubscriptionBillingInterval)
  billingInterval?: SubscriptionBillingInterval;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  periodDays?: number;

  @IsOptional()
  @IsString()
  reason?: string;
}

export class UpsertVendorEntitlementOverrideDto {
  @IsString()
  featureKey!: string;

  @IsBoolean()
  enabled!: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  limitValue?: number | null;

  @IsString()
  reason!: string;
}
