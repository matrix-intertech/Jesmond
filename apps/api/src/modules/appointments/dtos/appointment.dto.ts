import {
  IsString,
  IsNotEmpty,
  IsDateString,
  IsOptional,
  IsEnum,
  IsNumber,
  IsBoolean,
  IsArray,
  IsEmail,
  ValidateIf,
  ValidateNested,
  Matches,
  Min,
  Max,
  MaxLength,
} from 'class-validator';
import { Type } from 'class-transformer';
import { AppointmentStatus, ServiceLocationType } from '@prisma/client';
import { CreateCustomerAddressDto } from '../../customer-addresses/dtos/customer-address.dto';

export class CreateAppointmentDto {
  @IsString()
  @IsNotEmpty()
  branchId: string;

  @IsString()
  @IsNotEmpty()
  serviceId: string;

  @IsDateString({ strict: true })
  @Matches(/(?:Z|[+-]\d{2}:\d{2})$/)
  startTime: string;

  @IsDateString({ strict: true })
  @Matches(/(?:Z|[+-]\d{2}:\d{2})$/)
  endTime: string;

  @IsOptional()
  @IsString()
  slotToken?: string;

  @IsString()
  @IsNotEmpty()
  timezone: string;

  @IsString()
  @IsOptional()
  customerNotes?: string;

  @IsEnum(ServiceLocationType)
  @IsOptional()
  locationType?: ServiceLocationType;

  @IsString()
  @IsOptional()
  customerAddressId?: string;

  @ValidateNested()
  @Type(() => CreateCustomerAddressDto)
  @IsOptional()
  newAddress?: CreateCustomerAddressDto;
}

export class RescheduleAppointmentDto {
  @IsDateString({ strict: true })
  @Matches(/(?:Z|[+-]\d{2}:\d{2})$/)
  newStartTime: string;

  @IsDateString({ strict: true })
  @Matches(/(?:Z|[+-]\d{2}:\d{2})$/)
  newEndTime: string;

  @IsOptional()
  @IsString()
  timezone?: string;

  @IsOptional()
  @IsString()
  reason?: string;
}

export class ApproveAppointmentDto {
  @IsString()
  @IsNotEmpty()
  staffId: string;
}

export class RejectAppointmentDto {
  @IsString()
  @IsOptional()
  reason?: string;
}

export class UpdateAppointmentStatusDto {
  @IsEnum(AppointmentStatus)
  @IsNotEmpty()
  status: AppointmentStatus;

  @IsString()
  @IsOptional()
  reason?: string;
}

export class CreateBusinessServiceDto {
  @IsString()
  @IsOptional()
  branchId?: string;

  @IsString()
  @IsOptional()
  categoryId?: string;

  @IsString()
  @IsNotEmpty()
  name: string;

  @IsString()
  @IsOptional()
  description?: string;

  @IsNumber()
  @IsNotEmpty()
  durationMins: number;

  @IsNumber()
  @IsOptional()
  price?: number; // in cents AUD

  @IsString()
  @IsOptional()
  currency?: string;

  @IsNumber()
  @IsOptional()
  bufferBeforeMins?: number;

  @IsNumber()
  @IsOptional()
  bufferAfterMins?: number;

  @IsBoolean()
  @IsOptional()
  isActive?: boolean;

  @IsEnum(ServiceLocationType)
  @IsOptional()
  locationType?: ServiceLocationType;

  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  staffIds?: string[];
}

export class UpdateBusinessServiceDto {
  @IsString()
  @IsOptional()
  categoryId?: string | null;

  @IsString()
  @IsOptional()
  name?: string;

  @IsString()
  @IsOptional()
  description?: string;

  @IsNumber()
  @IsOptional()
  durationMins?: number;

  @IsNumber()
  @IsOptional()
  price?: number;

  @IsString()
  @IsOptional()
  currency?: string;

  @IsNumber()
  @IsOptional()
  bufferBeforeMins?: number;

  @IsNumber()
  @IsOptional()
  bufferAfterMins?: number;

  @IsBoolean()
  @IsOptional()
  isActive?: boolean;

  @IsEnum(ServiceLocationType)
  @IsOptional()
  locationType?: ServiceLocationType;

  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  staffIds?: string[];
}

export class CreateServiceCategoryDto {
  @IsString()
  @IsNotEmpty()
  name: string;

  @IsString()
  @IsOptional()
  description?: string;

  @IsBoolean()
  @IsOptional()
  isActive?: boolean;
}

export class UpdateServiceCategoryDto {
  @IsString()
  @IsOptional()
  name?: string;

  @IsString()
  @IsOptional()
  description?: string;

  @IsBoolean()
  @IsOptional()
  isActive?: boolean;
}

export class AssignServiceCategoryDto {
  @ValidateIf((o) => o.categoryId !== null && o.categoryId !== undefined)
  @IsString()
  @IsNotEmpty()
  categoryId?: string | null;
}

export class CreateTimeOffDto {
  @IsString()
  @IsNotEmpty()
  staffId: string;

  @IsDateString({ strict: true })
  @Matches(/(?:Z|[+-]\d{2}:\d{2})$/)
  @IsNotEmpty()
  startTime: string;

  @IsDateString({ strict: true })
  @Matches(/(?:Z|[+-]\d{2}:\d{2})$/)
  @IsNotEmpty()
  endTime: string;

  @IsString()
  @IsOptional()
  timezone?: string;

  @IsEnum(['LEAVE', 'BREAK', 'OFFLINE_WORK', 'COMMITMENT', 'OTHER'])
  @IsOptional()
  type?: 'LEAVE' | 'BREAK' | 'OFFLINE_WORK' | 'COMMITMENT' | 'OTHER';

  @IsString()
  @IsOptional()
  reason?: string;

  @IsEnum(['NONE', 'DAILY', 'WEEKLY'], {
    message:
      'recurrence must be one of: NONE, DAILY, WEEKLY (CUSTOM recurrence is not supported in Phase 5)',
  })
  @IsOptional()
  recurrence?: 'NONE' | 'DAILY' | 'WEEKLY';

  @IsDateString({ strict: true })
  @Matches(/(?:Z|[+-]\d{2}:\d{2})$/)
  @IsOptional()
  recurrenceEnd?: string;
}

export class UpdateTimeOffDto {
  @IsDateString({ strict: true })
  @Matches(/(?:Z|[+-]\d{2}:\d{2})$/)
  @IsOptional()
  startTime?: string;

  @IsDateString({ strict: true })
  @Matches(/(?:Z|[+-]\d{2}:\d{2})$/)
  @IsOptional()
  endTime?: string;

  @IsString()
  @IsOptional()
  timezone?: string;

  @IsEnum(['LEAVE', 'BREAK', 'OFFLINE_WORK', 'COMMITMENT', 'OTHER'])
  @IsOptional()
  type?: 'LEAVE' | 'BREAK' | 'OFFLINE_WORK' | 'COMMITMENT' | 'OTHER';

  @IsString()
  @IsOptional()
  reason?: string;

  @IsEnum(['NONE', 'DAILY', 'WEEKLY'], {
    message:
      'recurrence must be one of: NONE, DAILY, WEEKLY (CUSTOM recurrence is not supported in Phase 5)',
  })
  @IsOptional()
  recurrence?: 'NONE' | 'DAILY' | 'WEEKLY';

  @IsDateString({ strict: true })
  @Matches(/(?:Z|[+-]\d{2}:\d{2})$/)
  @IsOptional()
  recurrenceEnd?: string;
}

export class CreateOfflineAppointmentDto {
  @IsString()
  @IsNotEmpty()
  branchId: string;

  @IsString()
  @IsNotEmpty()
  serviceId: string;

  @IsString()
  @IsNotEmpty()
  staffId: string;

  @IsDateString({ strict: true })
  @Matches(/(?:Z|[+-]\d{2}:\d{2})$/)
  @IsNotEmpty()
  startTime: string;

  @IsDateString({ strict: true })
  @Matches(/(?:Z|[+-]\d{2}:\d{2})$/)
  @IsNotEmpty()
  endTime: string;

  @IsString()
  @IsOptional()
  timezone?: string;

  @IsString()
  @IsOptional()
  customerName?: string;

  @IsString()
  @IsOptional()
  customerPhone?: string;

  @IsString()
  @IsOptional()
  customerEmail?: string;

  @IsString()
  @IsOptional()
  notes?: string;

  @IsBoolean()
  @IsOptional()
  overrideSchedule?: boolean;

  @IsString()
  @MaxLength(500)
  @IsOptional()
  overrideReason?: string;
}

export class WorkingHoursEntryDto {
  @IsNumber()
  @Min(0)
  @Max(6)
  dayOfWeek: number;

  @IsString()
  @IsNotEmpty()
  startTime: string; // "09:00" 24h format

  @IsString()
  @IsNotEmpty()
  endTime: string; // "17:00" 24h format

  @IsBoolean()
  isWorking: boolean;
}

export class AddBusinessStaffDto {
  @IsEmail()
  @IsNotEmpty()
  email: string;

  @IsString()
  @IsNotEmpty()
  firstName: string;

  @IsString()
  @IsOptional()
  lastName?: string;

  @IsString()
  @IsOptional()
  phone?: string;

  /** Optional: IDs of existing BusinessServices this staff member is qualified for */
  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  serviceIds?: string[];

  /** Optional: weekly working hours. Only days with isWorking=true are stored. */
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => WorkingHoursEntryDto)
  @IsOptional()
  workingHours?: WorkingHoursEntryDto[];
}

export class UpdateStaffWorkingHoursDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => WorkingHoursEntryDto)
  workingHours: WorkingHoursEntryDto[];

  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  serviceIds?: string[];
}

export class OperatingHoursPeriodDto {
  @IsString()
  @IsNotEmpty()
  openTime: string;

  @IsString()
  @IsNotEmpty()
  closeTime: string;
}

export class BranchOperatingHoursDayDto {
  @IsNumber()
  @Min(0)
  @Max(6)
  dayOfWeek: number;

  @IsBoolean()
  isOpen: boolean;

  @IsString()
  @IsOptional()
  openTime?: string;

  @IsString()
  @IsOptional()
  closeTime?: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => OperatingHoursPeriodDto)
  @IsOptional()
  periods?: OperatingHoursPeriodDto[];
}

export class UpdateBranchOperatingHoursDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => BranchOperatingHoursDayDto)
  operatingHours: BranchOperatingHoursDayDto[];
}
