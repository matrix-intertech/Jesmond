import {
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { Type } from 'class-transformer';
import {
  VendorConversationContextType,
  VendorConversationStatus,
} from '@prisma/client';

export class CreateOrGetVendorConversationDto {
  @IsEnum(VendorConversationContextType)
  contextType!: VendorConversationContextType;

  @IsOptional()
  @IsString()
  vendorAccountId?: string;

  @IsOptional()
  @IsString()
  profileId?: string;

  @IsOptional()
  @IsString()
  locationId?: string;

  @IsOptional()
  @IsString()
  orderId?: string;

  @IsOptional()
  @IsString()
  rfqId?: string;

  @IsOptional()
  @IsString()
  rfqRecipientId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  initialMessage?: string;
}

export class ListVendorConversationsQueryDto {
  @IsOptional()
  @IsEnum(VendorConversationContextType)
  contextType?: VendorConversationContextType;

  @IsOptional()
  @IsEnum(VendorConversationStatus)
  status?: VendorConversationStatus;

  @IsOptional()
  @IsString()
  profileId?: string;

  @IsOptional()
  @IsString()
  search?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class ListVendorMessagesQueryDto {
  @IsOptional()
  @IsString()
  cursor?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class SendVendorMessageDto {
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  body?: string;
}

export class MarkConversationReadDto {
  @IsOptional()
  @IsString()
  lastReadMessageId?: string;
}

export class AddConversationParticipantDto {
  @IsString()
  userId!: string;
}
