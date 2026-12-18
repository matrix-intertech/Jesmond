import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  VendorInventoryMode,
  VendorOfferingMediaType,
  VendorOfferingStatus,
  VendorOfferingType,
  VendorPricingModel,
  VendorStockMovementType,
} from '@prisma/client';

const HH_MM_REGEX = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;

export class CreateVendorOfferingDto {
  @ApiProperty({ enum: VendorOfferingType })
  @IsEnum(VendorOfferingType)
  type!: VendorOfferingType;

  @ApiProperty()
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  name!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  sku?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @ApiPropertyOptional({ default: 'UNIT' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  unitOfMeasure?: string;

  @ApiProperty({ enum: VendorPricingModel })
  @IsEnum(VendorPricingModel)
  pricingModel!: VendorPricingModel;

  @ApiPropertyOptional({ description: 'Base price in minor units (cents)' })
  @IsOptional()
  @IsInt()
  @Min(0)
  basePriceMinor?: number;

  @ApiPropertyOptional({ default: 'AUD' })
  @IsOptional()
  @IsString()
  @MinLength(3)
  @MaxLength(3)
  currency?: string;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  minOrderQty?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  minOrderValueMinor?: number;

  @ApiPropertyOptional({ enum: VendorInventoryMode })
  @IsOptional()
  @IsEnum(VendorInventoryMode)
  inventoryMode?: VendorInventoryMode;
}

export class UpdateVendorOfferingDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  sku?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  categoryId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(32)
  unitOfMeasure?: string;

  @ApiPropertyOptional({ enum: VendorPricingModel })
  @IsOptional()
  @IsEnum(VendorPricingModel)
  pricingModel?: VendorPricingModel;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  basePriceMinor?: number | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(3)
  @MaxLength(3)
  currency?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  minOrderQty?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  minOrderValueMinor?: number | null;

  @ApiPropertyOptional({ enum: VendorInventoryMode })
  @IsOptional()
  @IsEnum(VendorInventoryMode)
  inventoryMode?: VendorInventoryMode;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class ListVendorOfferingsQueryDto {
  @IsOptional()
  @IsEnum(VendorOfferingStatus)
  status?: VendorOfferingStatus;

  @IsOptional()
  @IsEnum(VendorOfferingType)
  type?: VendorOfferingType;

  @IsOptional()
  @IsString()
  search?: string;

  @IsOptional()
  @IsString()
  page?: string;

  @IsOptional()
  @IsString()
  limit?: string;
}

export class UploadOfferingMediaBodyDto {
  @ApiPropertyOptional({ enum: VendorOfferingMediaType })
  @IsOptional()
  @IsEnum(VendorOfferingMediaType)
  type?: VendorOfferingMediaType;
}

export class UpdateOfferingPricingDto {
  @ApiProperty({ enum: VendorPricingModel })
  @IsEnum(VendorPricingModel)
  pricingModel!: VendorPricingModel;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  basePriceMinor?: number | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(3)
  @MaxLength(3)
  currency?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class PriceTierItemDto {
  @ApiProperty()
  @IsInt()
  @Min(1)
  minQty!: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  maxQty?: number | null;

  @ApiProperty()
  @IsInt()
  @Min(0)
  unitPriceMinor!: number;
}

export class ReplacePriceTiersDto {
  @ApiProperty({ type: [PriceTierItemDto] })
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => PriceTierItemDto)
  tiers!: PriceTierItemDto[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class CreateNegotiatedPriceDto {
  @ApiProperty()
  @IsUUID()
  buyerOrganizationId!: string;

  @ApiProperty()
  @IsInt()
  @Min(0)
  unitPriceMinor!: number;

  @ApiProperty()
  @IsDateString()
  effectiveFrom!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  effectiveTo?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class CreateVendorAvailabilityDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  locationId?: string;

  @ApiProperty({ minimum: 0, maximum: 6 })
  @IsInt()
  @Min(0)
  @Max(6)
  dayOfWeek!: number;

  @ApiProperty({ example: '09:00' })
  @IsString()
  @Matches(HH_MM_REGEX, { message: 'startTime must be HH:mm (24-hour)' })
  startTime!: string;

  @ApiProperty({ example: '17:00' })
  @IsString()
  @Matches(HH_MM_REGEX, { message: 'endTime must be HH:mm (24-hour)' })
  endTime!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  maxCapacity?: number;
}

export class UpdateVendorAvailabilityDto {
  @ApiPropertyOptional({ minimum: 0, maximum: 6 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(6)
  dayOfWeek?: number;

  @ApiPropertyOptional({ example: '09:00' })
  @IsOptional()
  @IsString()
  @Matches(HH_MM_REGEX, { message: 'startTime must be HH:mm (24-hour)' })
  startTime?: string;

  @ApiPropertyOptional({ example: '17:00' })
  @IsOptional()
  @IsString()
  @Matches(HH_MM_REGEX, { message: 'endTime must be HH:mm (24-hour)' })
  endTime?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  maxCapacity?: number | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class CreateVendorInventoryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  locationId?: string;

  @ApiPropertyOptional({ default: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  initialQty?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  lowStockThreshold?: number;

  @ApiPropertyOptional({ default: 'UNIT' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  unitOfMeasure?: string;
}

export class AdjustVendorInventoryDto {
  @ApiProperty({ enum: VendorStockMovementType })
  @IsEnum(VendorStockMovementType)
  type!: VendorStockMovementType;

  @ApiProperty({ description: 'Signed delta for ADJUSTMENT, positive for IN, negative for OUT' })
  @IsInt()
  qtyDelta!: number;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  referenceType?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(128)
  referenceId?: string;
}

export class UpdateInventoryThresholdDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  lowStockThreshold?: number | null;
}

export class ListVendorInventoryQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  profileId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  locationId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @ApiPropertyOptional({ enum: ['IN_STOCK', 'LOW_STOCK', 'OUT_OF_STOCK'] })
  @IsOptional()
  @IsIn(['IN_STOCK', 'LOW_STOCK', 'OUT_OF_STOCK'])
  stockStatus?: 'IN_STOCK' | 'LOW_STOCK' | 'OUT_OF_STOCK';

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  page?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  limit?: string;
}

export class ListVendorMovementsQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  profileId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  locationId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  offeringId?: string;

  @ApiPropertyOptional({ enum: VendorStockMovementType })
  @IsOptional()
  @IsEnum(VendorStockMovementType)
  type?: VendorStockMovementType;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  referenceType?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  dateFrom?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  dateTo?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  page?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  limit?: string;
}
