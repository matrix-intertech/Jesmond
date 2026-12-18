import {
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  VendorOfflinePaymentMethod,
  VendorOrderPaymentStatus,
  VendorOrderRefundStatus,
  VendorPaymentDisputeCategory,
  VendorReviewModerationStatus,
} from '@prisma/client';

export class RecordVendorPaymentDto {
  @ApiPropertyOptional({
    description: 'Optional invoice ID to allocate this payment to',
  })
  @IsOptional()
  @IsUUID()
  invoiceId?: string;

  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  amountMinor!: number;

  @ApiPropertyOptional({ default: 'AUD' })
  @IsOptional()
  @IsString()
  @MinLength(3)
  @MaxLength(3)
  currency?: string;

  @ApiProperty({ enum: VendorOfflinePaymentMethod })
  @IsEnum(VendorOfflinePaymentMethod)
  paymentMethod!: VendorOfflinePaymentMethod;

  @ApiProperty()
  @IsDateString()
  paidAt!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(128)
  externalReference?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;
}

export class ConfirmVendorPaymentDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}

export class DisputeVendorPaymentDto {
  @ApiPropertyOptional({ enum: VendorPaymentDisputeCategory })
  @IsOptional()
  @IsEnum(VendorPaymentDisputeCategory)
  category?: VendorPaymentDisputeCategory;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  reason!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(3000)
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  disputedAmountMinor?: number;
}

export class UpdateDisputeReviewDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;
}

export class RespondToDisputeDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(3000)
  response!: string;
}

export class ResolveDisputeDto {
  @ApiProperty({ enum: ['RESOLVED', 'CLOSED'] })
  @IsIn(['RESOLVED', 'CLOSED'])
  resolution!: 'RESOLVED' | 'CLOSED';

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  reason!: string;
}

export class CancelVendorPaymentDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class ResolveDisputedPaymentDto {
  @ApiProperty({ enum: ['CONFIRMED', 'REVERSED'] })
  @IsIn(['CONFIRMED', 'REVERSED'])
  resolution!: 'CONFIRMED' | 'REVERSED';

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  reason!: string;
}

export class ListVendorPaymentsQueryDto {
  @ApiPropertyOptional({ enum: VendorOrderPaymentStatus })
  @IsOptional()
  @IsEnum(VendorOrderPaymentStatus)
  status?: VendorOrderPaymentStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  orderId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  page?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  limit?: string;
}

export class RecordVendorRefundDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  paymentId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  invoiceId?: string;

  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  amountMinor!: number;

  @ApiProperty({ enum: VendorOfflinePaymentMethod })
  @IsEnum(VendorOfflinePaymentMethod)
  refundMethod!: VendorOfflinePaymentMethod;

  @ApiProperty()
  @IsDateString()
  refundedAt!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(128)
  externalReference?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;
}

export class ConfirmVendorRefundDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}

export class DisputeVendorRefundDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  reason!: string;
}

export class ListVendorRefundsQueryDto {
  @ApiPropertyOptional({ enum: VendorOrderRefundStatus })
  @IsOptional()
  @IsEnum(VendorOrderRefundStatus)
  status?: VendorOrderRefundStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  page?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  limit?: string;
}

export class SubmitVendorReviewDto {
  @ApiProperty({ minimum: 1, maximum: 5 })
  @IsInt()
  @Min(1)
  @Max(5)
  qualityRating!: number;

  @ApiProperty({ minimum: 1, maximum: 5 })
  @IsInt()
  @Min(1)
  @Max(5)
  punctualityRating!: number;

  @ApiProperty({ minimum: 1, maximum: 5 })
  @IsInt()
  @Min(1)
  @Max(5)
  communicationRating!: number;

  @ApiProperty({ minimum: 1, maximum: 5 })
  @IsInt()
  @Min(1)
  @Max(5)
  overallRating!: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  comment?: string;
}

export class UpdateVendorReviewDto {
  @ApiPropertyOptional({ minimum: 1, maximum: 5 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5)
  qualityRating?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 5 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5)
  punctualityRating?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 5 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5)
  communicationRating?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 5 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5)
  overallRating?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  comment?: string | null;
}

export class ModerateVendorReviewDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  reason!: string;
}

export class CreateVendorReviewResponseDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  responseText!: string;
}

export class ListVendorReviewsQueryDto {
  @ApiPropertyOptional({ enum: VendorReviewModerationStatus })
  @IsOptional()
  @IsEnum(VendorReviewModerationStatus)
  moderationStatus?: VendorReviewModerationStatus;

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
}
