import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  PublicAcceptVendorInvitationDto,
  PublicVendorRegisterDto,
} from '../dto/vendor-onboarding.dto';
import { VendorProfilesService } from '../services/vendor-profiles.service';
import { VendorRegistrationService } from '../services/vendor-registration.service';

@ApiTags('Public Vendor Onboarding')
@Controller('vendor/public')
export class PublicVendorOnboardingController {
  constructor(
    private readonly registrationService: VendorRegistrationService,
    private readonly profilesService: VendorProfilesService,
  ) {}

  @Get('categories')
  async listPublicCategories() {
    return this.profilesService.listCategories();
  }

  @Post('register')
  async selfRegister(@Body() dto: PublicVendorRegisterDto) {
    return this.registrationService.publicSelfRegister(dto);
  }

  @Get('invitations/:token')
  async inspectInvitation(@Param('token') token: string) {
    return this.registrationService.inspectPublicInvitation(token);
  }

  @Post('invitations/accept')
  async acceptInvitation(@Body() dto: PublicAcceptVendorInvitationDto) {
    return this.registrationService.acceptPublicInvitation(dto);
  }
}
