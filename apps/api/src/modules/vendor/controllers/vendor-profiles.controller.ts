import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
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
import {
  assertVendorProfileAccess,
  RequireVendorPermission,
  VendorAccessContext,
  VendorPermissionGuard,
} from '../guards/vendor-permission.guard';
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
  @UseGuards(VendorAccountGuard, VendorPermissionGuard)
  @RequireVendorPermission('vendor.profile.view')
  async listProfiles(
    @Request()
    req: { user: AuthenticatedOrgUser; vendorAccessContext?: VendorAccessContext },
  ) {
    return this.profilesService.listProfiles(req.user, req.vendorAccessContext);
  }

  @Post('profiles')
  @UseGuards(VendorAccountGuard, VendorPermissionGuard)
  @RequireVendorPermission('vendor.profile.update')
  async createProfile(
    @Request() req: { user: AuthenticatedOrgUser },
    @Body() dto: CreateVendorProfileDto,
  ) {
    return this.profilesService.createProfile(req.user, dto);
  }

  @Get('profiles/:id')
  @UseGuards(VendorAccountGuard, VendorPermissionGuard)
  @RequireVendorPermission('vendor.profile.view')
  async getProfile(
    @Param('id') id: string,
    @Request()
    req: { user: AuthenticatedOrgUser; vendorAccessContext?: VendorAccessContext },
  ) {
    assertVendorProfileAccess(req.vendorAccessContext, id);
    return this.profilesService.getProfile(id, req.user);
  }

  @Patch('profiles/:id')
  @UseGuards(VendorAccountGuard, VendorPermissionGuard)
  @RequireVendorPermission('vendor.profile.update')
  async updateProfile(
    @Param('id') id: string,
    @Request()
    req: { user: AuthenticatedOrgUser; vendorAccessContext?: VendorAccessContext },
    @Body() dto: UpdateVendorProfileDto,
  ) {
    assertVendorProfileAccess(req.vendorAccessContext, id);
    return this.profilesService.updateProfile(id, req.user, dto);
  }

  @Put('profiles/:id/categories')
  @UseGuards(VendorAccountGuard, VendorPermissionGuard)
  @RequireVendorPermission('vendor.profile.update')
  async setProfileCategories(
    @Param('id') id: string,
    @Request()
    req: { user: AuthenticatedOrgUser; vendorAccessContext?: VendorAccessContext },
    @Body() dto: SetProfileCategoriesDto,
  ) {
    assertVendorProfileAccess(req.vendorAccessContext, id);
    return this.profilesService.setProfileCategories(
      id,
      req.user,
      dto.categoryIds,
    );
  }

  @Patch('profiles/:id/status')
  @UseGuards(VendorAccountGuard, VendorPermissionGuard)
  @RequireVendorPermission('vendor.profile.update')
  async setProfileActive(
    @Param('id') id: string,
    @Request()
    req: { user: AuthenticatedOrgUser; vendorAccessContext?: VendorAccessContext },
    @Body() dto: SetProfileActiveDto,
  ) {
    assertVendorProfileAccess(req.vendorAccessContext, id);
    return this.profilesService.setProfileActive(id, req.user, dto.isActive);
  }

  @Get('profiles/:id/locations')
  @UseGuards(VendorAccountGuard, VendorPermissionGuard)
  @RequireVendorPermission('vendor.branches.view')
  async listLocations(
    @Param('id') id: string,
    @Request()
    req: {
      user: AuthenticatedOrgUser;
      vendorAccessContext?: VendorAccessContext;
    },
  ) {
    assertVendorProfileAccess(req.vendorAccessContext, id);
    const locations = await this.locationsService.listLocations(id, req.user);
    const ctx = req.vendorAccessContext;
    if (ctx && !ctx.isOwner && ctx.branchScope === 'ASSIGNED_BRANCHES') {
      const allowed = new Set(ctx.assignedLocationIds);
      return locations.filter((l: any) => allowed.has(l.id));
    }
    return locations;
  }

  @Post('profiles/:id/locations')
  @UseGuards(VendorAccountGuard, VendorPermissionGuard)
  @RequireVendorPermission('vendor.branches.create')
  async createLocation(
    @Param('id') id: string,
    @Request()
    req: { user: AuthenticatedOrgUser; vendorAccessContext?: VendorAccessContext },
    @Body() dto: CreateVendorLocationDto,
  ) {
    assertVendorProfileAccess(req.vendorAccessContext, id);
    return this.locationsService.createLocation(id, req.user, dto);
  }

  @Patch('profiles/:id/locations/:locationId')
  @UseGuards(VendorAccountGuard, VendorPermissionGuard)
  @RequireVendorPermission('vendor.branches.update')
  async updateLocation(
    @Param('id') id: string,
    @Param('locationId') locationId: string,
    @Request()
    req: {
      user: AuthenticatedOrgUser;
      vendorAccessContext?: VendorAccessContext;
    },
    @Body() dto: UpdateVendorLocationDto,
  ) {
    assertVendorProfileAccess(req.vendorAccessContext, id);
    const ctx = req.vendorAccessContext;
    if (
      ctx &&
      !ctx.isOwner &&
      ctx.branchScope === 'ASSIGNED_BRANCHES' &&
      !ctx.assignedLocationIds.includes(locationId)
    ) {
      throw new ForbiddenException(
        'You do not have access to modify this branch.',
      );
    }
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
