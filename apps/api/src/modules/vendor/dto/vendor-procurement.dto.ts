import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  VendorOrderStatus,
  VendorProcurementPaymentStatus,
  VendorRelationshipStatus,
} from '@prisma/client';

export class RequestVendorRelationshipDto {
  @ApiProperty()
  @IsUUID()
  vendorAccountId!: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  allowedProfileIds?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  allowedLocationIds?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;
}

export class ReviewVendorRelationshipDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  allowedProfileIds?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  allowedLocationIds?: string[];
}

export class RejectVendorRelationshipDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;
}

export class ListVendorRelationshipsQueryDto {
  @ApiPropertyOptional({ enum: VendorRelationshipStatus })
  @IsOptional()
  @IsEnum(VendorRelationshipStatus)
  status?: VendorRelationshipStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  page?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  limit?: string;
}

export class CreateVendorOrderItemDto {
  @ApiProperty()
  @IsUUID()
  offeringId!: string;

  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  quantity!: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}

export class CreateVendorOrderDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  buyerBranchId?: string;

  @ApiProperty()
  @IsUUID()
  vendorAccountId!: string;

  @ApiProperty()
  @IsUUID()
  profileId!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  locationId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  buyerNotes?: string;

  @ApiProperty({ type: [CreateVendorOrderItemDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => CreateVendorOrderItemDto)
  items!: CreateVendorOrderItemDto[];
}

export class AcceptVendorOrderDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  vendorNotes?: string;
}

export class RejectVendorOrderDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  reason!: string;
}

export class CancelVendorOrderDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  reason!: string;
}

export class UpdateOrderFulfilmentDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  vendorNotes?: string;
}

export class CompleteVendorOrderDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  vendorNotes?: string;
}

export class ListVendorOrdersQueryDto {
  @ApiPropertyOptional({ enum: VendorOrderStatus })
  @IsOptional()
  @IsEnum(VendorOrderStatus)
  status?: VendorOrderStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  profileId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  page?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  limit?: string;

  @ApiPropertyOptional({ enum: VendorProcurementPaymentStatus })
  @IsOptional()
  @IsEnum(VendorProcurementPaymentStatus)
  paymentStatus?: VendorProcurementPaymentStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  @Type(() => Boolean)
  isCreditOrder?: boolean;
}

export class UpdateVendorOrderPaymentStatusDto {
  @ApiProperty({ enum: VendorProcurementPaymentStatus })
  @IsEnum(VendorProcurementPaymentStatus)
  paymentStatus!: VendorProcurementPaymentStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  reason?: string;
}

export class UpdateVendorOrderCreditDto {
  @ApiProperty()
  @IsBoolean()
  isCreditOrder!: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  reason?: string;
}
