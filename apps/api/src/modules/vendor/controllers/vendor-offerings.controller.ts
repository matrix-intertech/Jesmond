import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Request,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import {
  RequireApprovedVendor,
  VendorAccountGuard,
} from '../guards/vendor-account.guard';
import {
  RequireVendorPermission,
  VendorPermissionGuard,
} from '../guards/vendor-permission.guard';
import {
  CreateVendorOfferingDto,
  ListVendorOfferingsQueryDto,
  UpdateVendorOfferingDto,
  UploadOfferingMediaBodyDto,
} from '../dto/vendor-catalogue.dto';
import { AuthenticatedOrgUser } from '../services/vendor-onboarding.service';
import { VendorOfferingsService } from '../services/vendor-offerings.service';
import { VendorOfferingMediaService } from '../services/vendor-offering-media.service';

@ApiTags('Vendor Catalogue')
@ApiBearerAuth()
@Controller('vendor')
@UseGuards(JwtAuthGuard, RolesGuard, VendorAccountGuard, VendorPermissionGuard)
@Roles(UserRole.ORG_STAFF, UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class VendorOfferingsController {
  constructor(
    private readonly offeringsService: VendorOfferingsService,
    private readonly mediaService: VendorOfferingMediaService,
  ) {}

  @Post('profiles/:profileId/offerings')
  @RequireVendorPermission('vendor.catalogue.create')
  async createOffering(
    @Param('profileId') profileId: string,
    @Request() req: { user: AuthenticatedOrgUser },
    @Body() dto: CreateVendorOfferingDto,
  ) {
    return this.offeringsService.createOffering(profileId, req.user, dto);
  }

  @Get('profiles/:profileId/offerings')
  @RequireVendorPermission('vendor.catalogue.view')
  async listOfferings(
    @Param('profileId') profileId: string,
    @Request() req: { user: AuthenticatedOrgUser },
    @Query() query: ListVendorOfferingsQueryDto,
  ) {
    return this.offeringsService.listOfferings(profileId, req.user, query);
  }

  @Get('offerings/:offeringId')
  @RequireVendorPermission('vendor.catalogue.view')
  async getOffering(
    @Param('offeringId') offeringId: string,
    @Request() req: { user: AuthenticatedOrgUser },
  ) {
    return this.offeringsService.getOffering(offeringId, req.user);
  }

  @Patch('offerings/:offeringId')
  @RequireVendorPermission('vendor.catalogue.update')
  async updateOffering(
    @Param('offeringId') offeringId: string,
    @Request() req: { user: AuthenticatedOrgUser },
    @Body() dto: UpdateVendorOfferingDto,
  ) {
    return this.offeringsService.updateOffering(offeringId, req.user, dto);
  }

  @Post('offerings/:offeringId/publish')
  @RequireApprovedVendor()
  @RequireVendorPermission('vendor.catalogue.update')
  async publishOffering(
    @Param('offeringId') offeringId: string,
    @Request() req: { user: AuthenticatedOrgUser },
  ) {
    return this.offeringsService.publishOffering(offeringId, req.user);
  }

  @Post('offerings/:offeringId/unpublish')
  @RequireVendorPermission('vendor.catalogue.update')
  async unpublishOffering(
    @Param('offeringId') offeringId: string,
    @Request() req: { user: AuthenticatedOrgUser },
  ) {
    return this.offeringsService.unpublishOffering(offeringId, req.user);
  }

  @Post('offerings/:offeringId/archive')
  @RequireVendorPermission('vendor.catalogue.delete')
  async archiveOffering(
    @Param('offeringId') offeringId: string,
    @Request() req: { user: AuthenticatedOrgUser },
  ) {
    return this.offeringsService.archiveOffering(offeringId, req.user);
  }

  @Delete('offerings/:offeringId')
  @RequireVendorPermission('vendor.catalogue.delete')
  async softDeleteOffering(
    @Param('offeringId') offeringId: string,
    @Request() req: { user: AuthenticatedOrgUser },
  ) {
    return this.offeringsService.softDeleteOffering(offeringId, req.user);
  }

  @Post('offerings/:offeringId/media')
  @RequireVendorPermission('vendor.catalogue.update')
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }),
  )
  async uploadMedia(
    @Param('offeringId') offeringId: string,
    @Request() req: { user: AuthenticatedOrgUser },
    @UploadedFile() file: Express.Multer.File,
    @Body() body: UploadOfferingMediaBodyDto,
  ) {
    return this.mediaService.uploadMedia(offeringId, req.user, file, body.type);
  }

  @Delete('offerings/:offeringId/media/:mediaId')
  @RequireVendorPermission('vendor.catalogue.update')
  async deleteMedia(
    @Param('offeringId') offeringId: string,
    @Param('mediaId') mediaId: string,
    @Request() req: { user: AuthenticatedOrgUser },
  ) {
    return this.mediaService.deleteMedia(offeringId, mediaId, req.user);
  }
}
