import { IsEnum, IsString, MinLength, MaxLength, IsOptional } from 'class-validator';

export class ReviewAbnExemptionDto {
  @IsEnum(['APPROVED', 'REJECTED', 'MORE_INFO_REQUIRED'], {
    message:
      'Decision must be APPROVED, REJECTED, or MORE_INFO_REQUIRED',
  })
  decision: 'APPROVED' | 'REJECTED' | 'MORE_INFO_REQUIRED';

  @IsString()
  @MinLength(5, { message: 'Notes must provide at least 5 characters of feedback' })
  @MaxLength(1000)
  notes: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  internalNotes?: string;
}
