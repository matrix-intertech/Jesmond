import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Request,
  UseGuards,
} from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import {
  AssignVendorProfileStaffDto,
  CreateVendorLocationDto,
  CreateVendorProfileDto,
  SetProfileActiveDto,
  SetProfileCategoriesDto,
  UpdateVendorLocationDto,
  UpdateVendorProfileDto,
} from '../dto/vendor.dto';
import { VendorAccountGuard } from '../guards/vendor-account.guard';
import { AuthenticatedOrgUser } from '../services/vendor-onboarding.service';
import { VendorProfilesService } from '../services/vendor-profiles.service';
import { VendorLocationsService } from '../services/vendor-locations.service';
import { VendorProfileStaffService } from '../services/vendor-profile-staff.service';

@Controller('vendor')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ORG_STAFF, UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class VendorProfilesController {
  constructor(
    private readonly profilesService: VendorProfilesService,
    private readonly locationsService: VendorLocationsService,
    private readonly staffService: VendorProfileStaffService,
  ) {}

  @Get('categories')
  async listCategories() {
    return this.profilesService.listCategories();
  }

  @Get('profiles')
  @UseGuards(VendorAccountGuard)
  async listProfiles(@Request() req: { user: AuthenticatedOrgUser }) {
    return this.profilesService.listProfiles(req.user);
  }

  @Post('profiles')
  @UseGuards(VendorAccountGuard)
  async createProfile(
    @Request() req: { user: AuthenticatedOrgUser },
    @Body() dto: CreateVendorProfileDto,
  ) {
    return this.profilesService.createProfile(req.user, dto);
  }

  @Get('profiles/:id')
  @UseGuards(VendorAccountGuard)
  async getProfile(
    @Param('id') id: string,
    @Request() req: { user: AuthenticatedOrgUser },
  ) {
    return this.profilesService.getProfile(id, req.user);
  }

  @Patch('profiles/:id')
  @UseGuards(VendorAccountGuard)
  async updateProfile(
    @Param('id') id: string,
    @Request() req: { user: AuthenticatedOrgUser },
    @Body() dto: UpdateVendorProfileDto,
  ) {
    return this.profilesService.updateProfile(id, req.user, dto);
  }

  @Put('profiles/:id/categories')
  @UseGuards(VendorAccountGuard)
  async setProfileCategories(
    @Param('id') id: string,
    @Request() req: { user: AuthenticatedOrgUser },
    @Body() dto: SetProfileCategoriesDto,
  ) {
    return this.profilesService.setProfileCategories(
      id,
      req.user,
      dto.categoryIds,
    );
  }

  @Patch('profiles/:id/status')
  @UseGuards(VendorAccountGuard)
  async setProfileActive(
    @Param('id') id: string,
    @Request() req: { user: AuthenticatedOrgUser },
    @Body() dto: SetProfileActiveDto,
  ) {
    return this.profilesService.setProfileActive(id, req.user, dto.isActive);
  }

  @Get('profiles/:id/locations')
  @UseGuards(VendorAccountGuard)
  async listLocations(
    @Param('id') id: string,
    @Request() req: { user: AuthenticatedOrgUser },
  ) {
    return this.locationsService.listLocations(id, req.user);
  }

  @Post('profiles/:id/locations')
  @UseGuards(VendorAccountGuard)
  async createLocation(
    @Param('id') id: string,
    @Request() req: { user: AuthenticatedOrgUser },
    @Body() dto: CreateVendorLocationDto,
  ) {
    return this.locationsService.createLocation(id, req.user, dto);
  }

  @Patch('profiles/:id/locations/:locationId')
  @UseGuards(VendorAccountGuard)
  async updateLocation(
    @Param('id') id: string,
    @Param('locationId') locationId: string,
    @Request() req: { user: AuthenticatedOrgUser },
    @Body() dto: UpdateVendorLocationDto,
  ) {
    return this.locationsService.updateLocation(
      id,
      locationId,
      req.user,
      dto,
    );
  }

  @Get('profiles/:id/staff')
  @UseGuards(VendorAccountGuard)
  async listProfileStaff(
    @Param('id') id: string,
    @Request() req: { user: AuthenticatedOrgUser },
  ) {
    return this.staffService.listProfileStaff(id, req.user);
  }

  @Post('profiles/:id/staff')
  @UseGuards(VendorAccountGuard)
  async assignProfileStaff(
    @Param('id') id: string,
    @Request() req: { user: AuthenticatedOrgUser },
    @Body() dto: AssignVendorProfileStaffDto,
  ) {
    return this.staffService.assignStaff(id, req.user, dto);
  }

  @Delete('profiles/:id/staff/:assignmentId')
  @UseGuards(VendorAccountGuard)
  async removeProfileStaff(
    @Param('id') id: string,
    @Param('assignmentId') assignmentId: string,
    @Request() req: { user: AuthenticatedOrgUser },
  ) {
    return this.staffService.removeStaffAssignment(id, assignmentId, req.user);
  }
}
