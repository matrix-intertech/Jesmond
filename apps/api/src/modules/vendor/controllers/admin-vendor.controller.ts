import {
  Body,
  Controller,
  Get,
  Optional,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import { UserRole, VendorAccountStatus } from '@prisma/client';
import { AdminService } from '../../admin/admin.service';
import { ListAdminBusinessesDto } from '../../admin/dto/list-admin-businesses.dto';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import { ReviewAbnExemptionDto } from '../../credentials/dto/review-abn-exemption.dto';
import {
  AdminCreateVendorDto,
  RejectOrSuspendVendorDto,
  UpdateVendorAccountStatusDto,
} from '../dto/vendor.dto';
import { AdminCreateVendorWithInviteDto } from '../dto/vendor-onboarding.dto';
import {
  AuthenticatedOrgUser,
  VendorOnboardingService,
} from '../services/vendor-onboarding.service';
import { VendorRegistrationService } from '../services/vendor-registration.service';
import { VendorVerificationService } from '../services/vendor-verification.service';

@Controller('admin/vendors')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class AdminVendorController {
  constructor(
    private readonly onboardingService: VendorOnboardingService,
    private readonly verificationService: VendorVerificationService,
    @Optional() private readonly registrationService?: VendorRegistrationService,
    @Optional() private readonly adminService?: AdminService,
  ) {}

  @Get()
  async listVendors(
    @Query('status') status?: VendorAccountStatus,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query() query?: ListAdminBusinessesDto,
  ) {
    if (this.adminService) {
      return this.adminService.listVendors({
        ...(query ?? {}),
        ...(status ? { status } : {}),
      });
    }

    const parsedPage = page !== undefined ? Number.parseInt(page, 10) : 1;
    const parsedLimit = limit !== undefined ? Number.parseInt(limit, 10) : 20;
    const safePage =
      Number.isFinite(parsedPage) && parsedPage >= 1 ? parsedPage : 1;
    const safeLimit =
      Number.isFinite(parsedLimit) && parsedLimit >= 1
        ? Math.min(100, parsedLimit)
        : 20;

    return this.onboardingService.adminListVendors(
      status,
      safePage,
      safeLimit,
    );
  }

  @Get(':id')
  async getVendor(
    @Param('id', ParseUUIDPipe) id: string,
    @Request() req?: any,
  ) {
    if (this.adminService) {
      return this.adminService.getVendorDetails(id, {
        role: req?.user?.role,
        permissions: req?.user?.permissions,
      });
    }
    return this.onboardingService.adminGetVendor(id);
  }

  @Post()
  async createVendor(
    @Request() req: { user: AuthenticatedOrgUser },
    @Body() dto: AdminCreateVendorDto,
  ) {
    return this.onboardingService.adminCreateVendor(req.user, dto);
  }

  @Post('create-with-invite')
  async createVendorWithInvite(
    @Request() req: { user: AuthenticatedOrgUser },
    @Body() dto: AdminCreateVendorWithInviteDto,
  ) {
    if (!this.registrationService) {
      throw new Error('VendorRegistrationService is not available.');
    }
    return this.registrationService.adminCreateVendorWithInvite(req.user, dto);
  }

  @Post(':id/approve')
  async approveVendor(
    @Param('id') id: string,
    @Request() req: { user: AuthenticatedOrgUser },
    @Body() dto: UpdateVendorAccountStatusDto,
  ) {
    return this.onboardingService.adminTransitionStatus(
      id,
      VendorAccountStatus.APPROVED,
      req.user,
      dto.reason,
    );
  }

  @Post(':id/reject')
  async rejectVendor(
    @Param('id') id: string,
    @Request() req: { user: AuthenticatedOrgUser },
    @Body() dto: RejectOrSuspendVendorDto,
  ) {
    return this.onboardingService.adminTransitionStatus(
      id,
      VendorAccountStatus.REJECTED,
      req.user,
      dto.reason,
    );
  }

  @Post(':id/suspend')
  async suspendVendor(
    @Param('id') id: string,
    @Request() req: { user: AuthenticatedOrgUser },
    @Body() dto: RejectOrSuspendVendorDto,
  ) {
    return this.onboardingService.adminTransitionStatus(
      id,
      VendorAccountStatus.SUSPENDED,
      req.user,
      dto.reason,
    );
  }

  @Post(':id/reactivate')
  async reactivateVendor(
    @Param('id') id: string,
    @Request() req: { user: AuthenticatedOrgUser },
    @Body() dto: UpdateVendorAccountStatusDto,
  ) {
    return this.onboardingService.adminTransitionStatus(
      id,
      VendorAccountStatus.APPROVED,
      req.user,
      dto.reason,
    );
  }

  @Post('abn-exemptions/:orgId/review')
  async reviewAbnExemption(
    @Param('orgId') orgId: string,
    @Request() req: { user: AuthenticatedOrgUser },
    @Body() dto: ReviewAbnExemptionDto,
  ) {
    return this.verificationService.reviewAbnExemption(
      orgId,
      req.user,
      dto,
    );
  }
}
