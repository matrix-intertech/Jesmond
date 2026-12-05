import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { UserRole, VendorAccount } from '@prisma/client';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import {
  RequireApprovedVendor,
  VendorAccountGuard,
} from '../guards/vendor-account.guard';
import {
  ListVendorRelationshipsQueryDto,
  RejectVendorRelationshipDto,
  ReviewVendorRelationshipDto,
} from '../dto/vendor-procurement.dto';
import { AuthenticatedOrgUser } from '../services/vendor-onboarding.service';
import { VendorRelationshipsService } from '../services/vendor-relationships.service';

@ApiTags('Vendor Relationships')
@ApiBearerAuth()
@Controller('vendor/relationships')
@UseGuards(JwtAuthGuard, RolesGuard, VendorAccountGuard)
@Roles(UserRole.ORG_STAFF, UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class VendorRelationshipsController {
  constructor(
    private readonly relationshipsService: VendorRelationshipsService,
  ) {}

  @Get()
  async listRelationships(
    @Request() req: { user: AuthenticatedOrgUser; vendorAccount: VendorAccount },
    @Query() query: ListVendorRelationshipsQueryDto,
  ) {
    return this.relationshipsService.listVendorRelationships(
      req.user,
      req.vendorAccount.id,
      query,
    );
  }

  @Get(':relationshipId')
  async getRelationship(
    @Request() req: { user: AuthenticatedOrgUser; vendorAccount: VendorAccount },
    @Param('relationshipId') relationshipId: string,
  ) {
    return this.relationshipsService.getVendorRelationship(
      req.user,
      req.vendorAccount.id,
      relationshipId,
    );
  }

  @Post(':relationshipId/approve')
  @RequireApprovedVendor()
  async approveRelationship(
    @Request() req: { user: AuthenticatedOrgUser; vendorAccount: VendorAccount },
    @Param('relationshipId') relationshipId: string,
    @Body() dto: ReviewVendorRelationshipDto,
  ) {
    return this.relationshipsService.approveRelationship(
      req.user,
      req.vendorAccount.id,
      relationshipId,
      dto,
    );
  }

  @Post(':relationshipId/reject')
  @RequireApprovedVendor()
  async rejectRelationship(
    @Request() req: { user: AuthenticatedOrgUser; vendorAccount: VendorAccount },
    @Param('relationshipId') relationshipId: string,
    @Body() dto: RejectVendorRelationshipDto,
  ) {
    return this.relationshipsService.rejectRelationship(
      req.user,
      req.vendorAccount.id,
      relationshipId,
      dto,
    );
  }
}
