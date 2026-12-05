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
  CreateOrSubmitQuotationDto,
  DeclineRfqInvitationDto,
  ListVendorQuotationsQueryDto,
  ListVendorRfqsQueryDto,
  WithdrawQuotationDto,
} from '../dto/vendor-rfq.dto';
import { AuthenticatedOrgUser } from '../services/vendor-onboarding.service';
import { VendorRfqService } from '../services/vendor-rfq.service';
import { VendorQuotationsService } from '../services/vendor-quotations.service';

@ApiTags('Vendor RFQs & Quotations')
@ApiBearerAuth()
@Controller('vendor')
@UseGuards(JwtAuthGuard, RolesGuard, VendorAccountGuard)
@Roles(UserRole.ORG_STAFF, UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class VendorRfqController {
  constructor(
    private readonly rfqService: VendorRfqService,
    private readonly quotationsService: VendorQuotationsService,
  ) {}

  @Get('rfqs')
  async listInvitations(
    @Request() req: { user: AuthenticatedOrgUser; vendorAccount: VendorAccount },
    @Query() query: ListVendorRfqsQueryDto,
  ) {
    return this.rfqService.listVendorInvitations(
      req.user,
      req.vendorAccount.id,
      query,
    );
  }

  @Get('rfqs/:rfqId')
  async getRfqDetail(
    @Request() req: { user: AuthenticatedOrgUser; vendorAccount: VendorAccount },
    @Param('rfqId') rfqId: string,
  ) {
    return this.rfqService.getVendorRfqDetail(
      req.user,
      req.vendorAccount.id,
      rfqId,
    );
  }

  @Get('rfqs/:rfqId/attachments/:attachmentId/download')
  async downloadAttachment(
    @Request() req: { user: AuthenticatedOrgUser; vendorAccount: VendorAccount },
    @Param('rfqId') rfqId: string,
    @Param('attachmentId') attachmentId: string,
  ) {
    return this.rfqService.getVendorAttachmentDownloadUrl(
      req.user,
      req.vendorAccount.id,
      rfqId,
      attachmentId,
    );
  }

  @Post('rfqs/invitations/:recipientId/accept')
  @RequireApprovedVendor()
  async acceptInvitation(
    @Request() req: { user: AuthenticatedOrgUser; vendorAccount: VendorAccount },
    @Param('recipientId') recipientId: string,
  ) {
    return this.rfqService.acceptInvitation(
      req.user,
      req.vendorAccount.id,
      recipientId,
    );
  }

  @Post('rfqs/invitations/:recipientId/decline')
  async declineInvitation(
    @Request() req: { user: AuthenticatedOrgUser; vendorAccount: VendorAccount },
    @Param('recipientId') recipientId: string,
    @Body() dto: DeclineRfqInvitationDto,
  ) {
    return this.rfqService.declineInvitation(
      req.user,
      req.vendorAccount.id,
      recipientId,
      dto,
    );
  }

  @Post('rfqs/invitations/:recipientId/quotations')
  @RequireApprovedVendor()
  async createOrSubmitQuotation(
    @Request() req: { user: AuthenticatedOrgUser; vendorAccount: VendorAccount },
    @Param('recipientId') recipientId: string,
    @Body() dto: CreateOrSubmitQuotationDto,
  ) {
    return this.quotationsService.createOrReviseQuotation(
      req.user,
      req.vendorAccount.id,
      recipientId,
      dto,
    );
  }

  @Get('quotations')
  async listQuotations(
    @Request() req: { user: AuthenticatedOrgUser; vendorAccount: VendorAccount },
    @Query() query: ListVendorQuotationsQueryDto,
  ) {
    return this.quotationsService.listVendorQuotations(
      req.user,
      req.vendorAccount.id,
      query,
    );
  }

  @Get('quotations/:quotationId')
  async getQuotation(
    @Request() req: { user: AuthenticatedOrgUser; vendorAccount: VendorAccount },
    @Param('quotationId') quotationId: string,
  ) {
    return this.quotationsService.getVendorQuotation(
      req.user,
      req.vendorAccount.id,
      quotationId,
    );
  }

  @Post('quotations/:quotationId/submit')
  @RequireApprovedVendor()
  async submitDraftQuotation(
    @Request() req: { user: AuthenticatedOrgUser; vendorAccount: VendorAccount },
    @Param('quotationId') quotationId: string,
  ) {
    return this.quotationsService.submitDraftQuotation(
      req.user,
      req.vendorAccount.id,
      quotationId,
    );
  }

  @Post('quotations/:quotationId/revise')
  @RequireApprovedVendor()
  async reviseQuotation(
    @Request() req: { user: AuthenticatedOrgUser; vendorAccount: VendorAccount },
    @Param('quotationId') quotationId: string,
    @Body() dto: CreateOrSubmitQuotationDto,
  ) {
    return this.quotationsService.reviseQuotation(
      req.user,
      req.vendorAccount.id,
      quotationId,
      dto,
    );
  }

  @Post('quotations/:quotationId/withdraw')
  async withdrawQuotation(
    @Request() req: { user: AuthenticatedOrgUser; vendorAccount: VendorAccount },
    @Param('quotationId') quotationId: string,
    @Body() dto: WithdrawQuotationDto,
  ) {
    return this.quotationsService.withdrawQuotation(
      req.user,
      req.vendorAccount.id,
      quotationId,
      dto,
    );
  }
}
