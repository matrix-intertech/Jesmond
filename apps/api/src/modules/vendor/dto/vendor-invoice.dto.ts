import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  VendorInvoiceStatus,
  VendorOfflinePaymentMethod,
} from '@prisma/client';
import {
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
} from 'class-validator';

export class CreateVendorInvoiceDto {
  @ApiProperty()
  @IsUUID()
  orderId!: string;

  @ApiProperty()
  @IsDateString()
  dueDate!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  submitImmediately?: boolean;

  @ApiPropertyOptional({
    description: 'Invoice amount in minor currency units (defaults to remaining uninvoiced order balance)',
    minimum: 1,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  invoiceAmountMinor?: number;

  @ApiPropertyOptional({
    description: 'Amount already received in minor currency units (e.g. cents)',
    minimum: 0,
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  amountReceivedMinor?: number;

  @ApiPropertyOptional({
    description: 'Explicit confirmation that payment was already received directly by the vendor',
  })
  @IsOptional()
  @IsBoolean()
  confirmDirectPayment?: boolean;

  @ApiPropertyOptional({ enum: VendorOfflinePaymentMethod })
  @IsOptional()
  @IsEnum(VendorOfflinePaymentMethod)
  paymentMethod?: VendorOfflinePaymentMethod;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  paymentReference?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  paymentDate?: string;
}

export class UpdateVendorInvoiceDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  dueDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;
}

export class CancelVendorInvoiceDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  reason?: string;
}

export class RecordInvoiceDirectPaymentDto {
  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  amountMinor!: number;

  @ApiPropertyOptional({ enum: VendorOfflinePaymentMethod })
  @IsOptional()
  @IsEnum(VendorOfflinePaymentMethod)
  paymentMethod?: VendorOfflinePaymentMethod;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  paymentReference?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  paymentDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}

export class ListVendorInvoicesQueryDto {
  @ApiPropertyOptional({ enum: VendorInvoiceStatus })
  @IsOptional()
  @IsEnum(VendorInvoiceStatus)
  status?: VendorInvoiceStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  orderId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  fromDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  toDate?: string;
}

export class ListVendorCreditSalesQueryDto {
  @ApiPropertyOptional({ enum: VendorInvoiceStatus })
  @IsOptional()
  @IsEnum(VendorInvoiceStatus)
  status?: VendorInvoiceStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  dueFrom?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  dueTo?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  overdueOnly?: string;
}
