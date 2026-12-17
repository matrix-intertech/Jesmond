import { Type } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  AbnExemptionStatus,
  BusinessCategory,
  BusinessVerificationStatus,
  OrgStatus,
  VendorAccountStatus,
} from '@prisma/client';

export class ListAdminBusinessesDto {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  abn?: string;

  @IsOptional()
  @IsEnum(BusinessCategory)
  businessCategory?: BusinessCategory;

  @IsOptional()
  @IsEnum(BusinessVerificationStatus)
  verificationStatus?: BusinessVerificationStatus;

  @IsOptional()
  @IsEnum(OrgStatus)
  orgStatus?: OrgStatus;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  state?: string;

  @IsOptional()
  @IsEnum(AbnExemptionStatus)
  abnExemptionStatus?: AbnExemptionStatus;

  @IsOptional()
  @IsEnum(VendorAccountStatus)
  status?: VendorAccountStatus;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 20;
}
