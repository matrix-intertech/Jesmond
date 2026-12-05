import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Request,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import { VendorAccountGuard } from '../guards/vendor-account.guard';
import {
  CreateVendorAvailabilityDto,
  UpdateVendorAvailabilityDto,
} from '../dto/vendor-catalogue.dto';
import { AuthenticatedOrgUser } from '../services/vendor-onboarding.service';
import { VendorAvailabilityService } from '../services/vendor-availability.service';

@ApiTags('Vendor Availability')
@ApiBearerAuth()
@Controller('vendor/offerings/:offeringId/availability')
@UseGuards(JwtAuthGuard, RolesGuard, VendorAccountGuard)
@Roles(UserRole.ORG_STAFF, UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class VendorAvailabilityController {
  constructor(
    private readonly availabilityService: VendorAvailabilityService,
  ) {}

  @Get()
  async listSlots(
    @Param('offeringId') offeringId: string,
    @Request() req: { user: AuthenticatedOrgUser },
  ) {
    return this.availabilityService.listSlots(offeringId, req.user);
  }

  @Post()
  async createSlot(
    @Param('offeringId') offeringId: string,
    @Request() req: { user: AuthenticatedOrgUser },
    @Body() dto: CreateVendorAvailabilityDto,
  ) {
    return this.availabilityService.createSlot(offeringId, req.user, dto);
  }

  @Patch(':slotId')
  async updateSlot(
    @Param('offeringId') offeringId: string,
    @Param('slotId') slotId: string,
    @Request() req: { user: AuthenticatedOrgUser },
    @Body() dto: UpdateVendorAvailabilityDto,
  ) {
    return this.availabilityService.updateSlot(
      offeringId,
      slotId,
      req.user,
      dto,
    );
  }
}
