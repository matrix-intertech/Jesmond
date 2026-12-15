import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  VendorQuotationStatus,
  VendorRfqRecipientStatus,
  VendorRfqStatus,
} from '@prisma/client';

export class CreateRfqItemDto {
  @ApiProperty()
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  title!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  specifications?: string;

  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  quantity!: number;

  @ApiPropertyOptional({ default: 'UNIT' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  unitOfMeasure?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  referenceOfferingId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  displayOrder?: number;
}

export class UpdateRfqItemDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  title?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  specifications?: string | null;

  @ApiPropertyOptional({ minimum: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  quantity?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(32)
  unitOfMeasure?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  referenceOfferingId?: string | null;
}

export class CreateRfqRecipientDto {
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
}

export class CreateVendorRfqDto {
  @ApiPropertyOptional({ description: 'Buyer branch; required for branch-scoped staff' })
  @IsOptional()
  @IsUUID()
  buyerBranchId?: string;

  @ApiProperty()
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  title!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  deliveryNotes?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(16)
  deliveryPostcode?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  requiredByDate?: string;

  @ApiPropertyOptional({ default: 'AUD' })
  @IsOptional()
  @IsString()
  @MinLength(3)
  @MaxLength(3)
  currency?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  expiresAt?: string;

  @ApiPropertyOptional({ type: [CreateRfqItemDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => CreateRfqItemDto)
  items?: CreateRfqItemDto[];

  @ApiPropertyOptional({ type: [CreateRfqRecipientDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => CreateRfqRecipientDto)
  recipients?: CreateRfqRecipientDto[];

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  publishImmediately?: boolean;
}

export class UpdateVendorRfqDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  title?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  description?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  deliveryNotes?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(16)
  deliveryPostcode?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  requiredByDate?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(3)
  @MaxLength(3)
  currency?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  expiresAt?: string | null;
}

export class AddRfqRecipientsDto {
  @ApiProperty({ type: [CreateRfqRecipientDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => CreateRfqRecipientDto)
  recipients!: CreateRfqRecipientDto[];
}

export class AssignRfqBuyerBranchDto {
  @ApiProperty()
  @IsUUID()
  buyerBranchId!: string;
}

export class CancelVendorRfqDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  reason!: string;
}

export class ListVendorRfqsQueryDto {
  @ApiPropertyOptional({ enum: VendorRfqStatus })
  @IsOptional()
  @IsEnum(VendorRfqStatus)
  status?: VendorRfqStatus;

  @ApiPropertyOptional({ enum: VendorRfqRecipientStatus })
  @IsOptional()
  @IsEnum(VendorRfqRecipientStatus)
  recipientStatus?: VendorRfqRecipientStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  page?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  limit?: string;
}

export class DeclineRfqInvitationDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;
}

export class SubmitQuotationItemDto {
  @ApiProperty()
  @IsUUID()
  rfqItemId!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  offeringId?: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  isCustomItem?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  itemName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @ApiPropertyOptional({ default: 'UNIT' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  unitOfMeasure?: string;

  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  quantity!: number;

  @ApiProperty({ minimum: 0 })
  @IsInt()
  @Min(0)
  unitPriceMinor!: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}

export class CreateOrSubmitQuotationDto {
  @ApiProperty()
  @IsDateString()
  validUntil!: string;

  @ApiPropertyOptional({ default: 0, minimum: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  taxMinor?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  vendorNotes?: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  saveAsDraft?: boolean;

  @ApiProperty({ type: [SubmitQuotationItemDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => SubmitQuotationItemDto)
  items!: SubmitQuotationItemDto[];
}

export class WithdrawQuotationDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class AcceptAndCreateOrderDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  buyerNotes?: string;
}

export class RejectQuotationDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  reason!: string;
}

export class ListVendorQuotationsQueryDto {
  @ApiPropertyOptional({ enum: VendorQuotationStatus })
  @IsOptional()
  @IsEnum(VendorQuotationStatus)
  status?: VendorQuotationStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  rfqId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  page?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  limit?: string;
}
