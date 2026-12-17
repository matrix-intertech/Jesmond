import {
  IsEmail,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { BugReportCategory } from '@prisma/client';

export class CreateBugReportDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  title: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(5000)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  description: string;

  @IsEnum(BugReportCategory)
  category: BugReportCategory;

  @IsOptional()
  @IsEmail()
  @MaxLength(254)
  @Transform(({ value }) =>
    typeof value === 'string' && value.trim() === '' ? undefined : value?.trim(),
  )
  reporterEmail?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  pageUrl?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  pageRoute?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  browserInfo?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  deviceInfo?: string;
}
