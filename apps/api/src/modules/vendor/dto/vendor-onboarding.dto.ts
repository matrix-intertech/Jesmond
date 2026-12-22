import {
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEmail,
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { BusinessCategory, VendorFulfilmentType } from '@prisma/client';

export class PublicVendorRegisterDto {
  // Step 1: Business Information
  @IsString()
  @MinLength(2)
  @MaxLength(150)
  legalName!: string;

  @IsOptional()
  @IsString()
  @MaxLength(150)
  tradingName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  abn?: string;

  @IsEnum(BusinessCategory)
  businessCategory!: BusinessCategory;

  @IsEmail()
  @MaxLength(200)
  businessEmail!: string;

  @IsString()
  @MinLength(6)
  @MaxLength(30)
  businessPhone!: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  website?: string;

  // Step 2: Primary Contact
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  contactName!: string;

  @IsOptional()
  @IsEmail()
  @MaxLength(200)
  contactEmail?: string;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  contactPhone?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  contactRole?: string;

  // Step 3: Business Location
  @IsOptional()
  @IsString()
  @MaxLength(100)
  country?: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  state?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  city?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  suburb?: string;

  @IsString()
  @MinLength(3)
  @MaxLength(250)
  address!: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  postcode?: string;

  // Step 4: Vendor Profile
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @IsOptional()
  @IsArray()
  @IsEnum(VendorFulfilmentType, { each: true })
  fulfilmentOptions?: VendorFulfilmentType[];

  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsUUID(undefined, { each: true })
  categoryIds?: string[];

  // Step 6: Account Credentials
  @IsEmail()
  @MaxLength(200)
  email!: string;

  @IsString()
  @MinLength(8, { message: 'Password must be at least 8 characters long.' })
  @MaxLength(128)
  password!: string;

  @IsOptional()
  @IsString()
  @MaxLength(10)
  @Matches(/^\+?[0-9]{1,5}$/)
  countryCode?: string;

  @IsBoolean()
  acceptedTerms!: boolean;

  @IsOptional()
  @IsString()
  turnstileToken?: string;
}

export class AdminCreateVendorWithInviteDto {
  @IsString()
  @MinLength(2)
  @MaxLength(150)
  legalName!: string;

  @IsOptional()
  @IsString()
  @MaxLength(150)
  tradingName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  abn?: string;

  @IsEnum(BusinessCategory)
  businessCategory!: BusinessCategory;

  @IsString()
  @MinLength(2)
  @MaxLength(120)
  contactName!: string;

  @IsEmail()
  @MaxLength(200)
  businessEmail!: string;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  phone?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  country?: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  state?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  city?: string;

  @IsOptional()
  @IsString()
  @MaxLength(250)
  address?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  postcode?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  website?: string;
}

export class PublicAcceptVendorInvitationDto {
  @IsString()
  @MinLength(16)
  @MaxLength(256)
  token!: string;

  @IsString()
  @MinLength(2)
  @MaxLength(120)
  fullName!: string;

  @IsString()
  @MinLength(8, { message: 'Password must be at least 8 characters long.' })
  @MaxLength(128)
  password!: string;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  phone?: string;

  @IsBoolean()
  acceptedTerms!: boolean;
}
