import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { VendorBranchScope, VendorBusinessScope } from '@prisma/client';
import {
  ArrayUnique,
  IsArray,
  IsEmail,
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';

export class InviteVendorEmployeeDto {
  @ApiProperty()
  @IsEmail()
  email!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  firstName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  lastName?: string;

  @ApiProperty()
  @IsUUID()
  vendorRoleId!: string;

  @ApiPropertyOptional({ enum: VendorBranchScope })
  @IsOptional()
  @IsEnum(VendorBranchScope)
  branchScope?: VendorBranchScope;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsUUID(undefined, { each: true })
  locationIds?: string[];

  @ApiPropertyOptional({ enum: VendorBusinessScope })
  @IsOptional()
  @IsEnum(VendorBusinessScope)
  businessScope?: VendorBusinessScope;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsUUID(undefined, { each: true })
  profileIds?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  invitationMessage?: string;
}

export class AcceptVendorEmployeeInviteDto {
  @ApiProperty()
  @IsString()
  @MinLength(16)
  token!: string;
}

export class UpdateVendorEmployeeDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  firstName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  lastName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  vendorRoleId?: string;

  @ApiPropertyOptional({ enum: VendorBranchScope })
  @IsOptional()
  @IsEnum(VendorBranchScope)
  branchScope?: VendorBranchScope;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsUUID(undefined, { each: true })
  locationIds?: string[];

  @ApiPropertyOptional({ enum: VendorBusinessScope })
  @IsOptional()
  @IsEnum(VendorBusinessScope)
  businessScope?: VendorBusinessScope;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsUUID(undefined, { each: true })
  profileIds?: string[];
}

export class DeactivateVendorEmployeeDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class CreateVendorRoleDto {
  @ApiProperty()
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  name!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayUnique()
  @IsString({ each: true })
  permissions!: string[];
}

export class UpdateVendorRoleDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsString({ each: true })
  permissions?: string[];
}
