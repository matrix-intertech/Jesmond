import {
  IsEnum,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { BugReportPriority, BugReportStatus } from '@prisma/client';

export class UpdateBugReportDto {
  @IsOptional()
  @IsEnum(BugReportStatus)
  status?: BugReportStatus;

  @IsOptional()
  @IsEnum(BugReportPriority)
  priority?: BugReportPriority;

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  internalNotes?: string;
}
