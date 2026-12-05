import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Request,
  UseGuards,
} from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import { RequestAbnExemptionDto } from '../../credentials/dto/request-abn-exemption.dto';
import {
  AcceptVendorInvitationDto,
  CreateVendorAccountDto,
  CreateVendorInvitationDto,
  UpdateVendorAccountStatusDto,
} from '../dto/vendor.dto';
import {
  AllowDeactivatedVendor,
  VendorAccountGuard,
} from '../guards/vendor-account.guard';
import {
  AuthenticatedOrgUser,
  VendorOnboardingService,
} from '../services/vendor-onboarding.service';
import { VendorVerificationService } from '../services/vendor-verification.service';

@Controller('vendor')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ORG_STAFF, UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class VendorOnboardingController {
  constructor(
    private readonly onboardingService: VendorOnboardingService,
    private readonly verificationService: VendorVerificationService,
  ) {}

  @Post('register')
  async selfRegister(
    @Request() req: { user: AuthenticatedOrgUser },
    @Body() dto: CreateVendorAccountDto,
  ) {
    return this.onboardingService.selfRegisterVendor(req.user, dto);
  }

  @Get('account')
  @UseGuards(VendorAccountGuard)
  async getOnboardingStatus(@Request() req: { user: AuthenticatedOrgUser }) {
    return this.onboardingService.getOnboardingStatus(req.user);
  }

  @Post('onboarding/submit')
  @UseGuards(VendorAccountGuard)
  async submitForVerification(
    @Request() req: { user: AuthenticatedOrgUser },
  ) {
    return this.onboardingService.submitForVerification(req.user);
  }

  @Post('account/deactivate')
  @UseGuards(VendorAccountGuard)
  async deactivate(
    @Request() req: { user: AuthenticatedOrgUser },
    @Body() dto: UpdateVendorAccountStatusDto,
  ) {
    return this.onboardingService.voluntaryDeactivate(req.user, dto.reason);
  }

  @Post('account/reactivate')
  @UseGuards(VendorAccountGuard)
  @AllowDeactivatedVendor()
  async reactivate(
    @Request() req: { user: AuthenticatedOrgUser },
    @Body() dto: UpdateVendorAccountStatusDto,
  ) {
    return this.onboardingService.vendorReactivate(req.user, dto.reason);
  }

  @Post('abn-exemption/request')
  @UseGuards(VendorAccountGuard)
  async requestAbnExemption(
    @Request() req: { user: AuthenticatedOrgUser },
    @Body() dto: RequestAbnExemptionDto,
  ) {
    return this.verificationService.requestAbnExemption(req.user, dto);
  }

  @Post('invitations')
  async createInvitation(
    @Request() req: { user: AuthenticatedOrgUser },
    @Body() dto: CreateVendorInvitationDto,
  ) {
    return this.onboardingService.createInvitation(req.user, dto);
  }

  @Get('invitations')
  async listInvitations(@Request() req: { user: AuthenticatedOrgUser }) {
    return this.onboardingService.listInvitations(req.user);
  }

  @Post('invitations/accept')
  async acceptInvitation(
    @Request() req: { user: AuthenticatedOrgUser },
    @Body() dto: AcceptVendorInvitationDto,
  ) {
    return this.onboardingService.acceptInvitation(req.user, dto);
  }

  @Post('invitations/:id/revoke')
  async revokeInvitation(
    @Param('id') id: string,
    @Request() req: { user: AuthenticatedOrgUser },
  ) {
    return this.onboardingService.revokeInvitation(id, req.user);
  }
}
