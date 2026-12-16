import { IsNotEmpty, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';

export class BootstrapOrganizationAdminDto {
  @IsUUID()
  userId!: string;

  @IsUUID()
  membershipId!: string;

  @IsString()
  @IsNotEmpty()
  @MinLength(10)
  @MaxLength(500)
  reason!: string;
}
