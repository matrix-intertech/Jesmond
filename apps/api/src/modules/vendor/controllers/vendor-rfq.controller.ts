import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  Request,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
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
  RequireVendorPermission,
  VendorAccessContext,
  VendorPermissionGuard,
} from '../guards/vendor-permission.guard';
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
@UseGuards(JwtAuthGuard, RolesGuard, VendorAccountGuard, VendorPermissionGuard)
@Roles(UserRole.ORG_STAFF, UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class VendorRfqController {
  constructor(
    private readonly rfqService: VendorRfqService,
    private readonly quotationsService: VendorQuotationsService,
  ) {}

  @Get('rfqs')
  @RequireVendorPermission('vendor.rfqs.view')
  async listInvitations(
    @Request()
    req: {
      user: AuthenticatedOrgUser;
      vendorAccount: VendorAccount;
      vendorAccessContext?: VendorAccessContext;
    },
    @Query() query: ListVendorRfqsQueryDto,
  ) {
    return this.rfqService.listVendorInvitations(
      req.user,
      req.vendorAccount.id,
      query,
      req.vendorAccessContext,
    );
  }

  @Get('rfqs/:rfqId')
  @RequireVendorPermission('vendor.rfqs.view')
  async getRfqDetail(
    @Request() req: { user: AuthenticatedOrgUser; vendorAccount: VendorAccount },
    @Param('rfqId') rfqId: string,
    @Query('recipientId') recipientId?: string,
  ) {
    return this.rfqService.getVendorRfqDetail(
      req.user,
      req.vendorAccount.id,
      rfqId,
      recipientId,
    );
  }

  @Get('rfqs/:rfqId/attachments/:attachmentId/download')
  @RequireVendorPermission('vendor.rfqs.view')
  async downloadAttachment(
    @Request() req: { user: AuthenticatedOrgUser; vendorAccount: VendorAccount },
    @Param('rfqId') rfqId: string,
    @Param('attachmentId') attachmentId: string,
    @Query('recipientId') recipientId?: string,
  ) {
    return this.rfqService.getVendorAttachmentDownloadUrl(
      req.user,
      req.vendorAccount.id,
      rfqId,
      attachmentId,
      recipientId,
    );
  }

  @Post('rfqs/invitations/:recipientId/accept')
  @RequireApprovedVendor()
  @RequireVendorPermission('vendor.rfqs.update')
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
  @RequireVendorPermission('vendor.rfqs.update')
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
  @RequireVendorPermission('vendor.rfqs.create')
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
  @RequireVendorPermission('vendor.rfqs.view')
  async listQuotations(
    @Request()
    req: {
      user: AuthenticatedOrgUser;
      vendorAccount: VendorAccount;
      vendorAccessContext?: VendorAccessContext;
    },
    @Query() query: ListVendorQuotationsQueryDto,
  ) {
    return this.quotationsService.listVendorQuotations(
      req.user,
      req.vendorAccount.id,
      query,
      req.vendorAccessContext,
    );
  }

  @Get('quotations/:quotationId/pdf')
  @RequireVendorPermission('vendor.rfqs.view')
  async downloadQuotationPdf(
    @Request() req: { user: AuthenticatedOrgUser; vendorAccount: VendorAccount },
    @Param('quotationId') quotationId: string,
    @Query('disposition') disposition: string | undefined,
    @Res() res: Response,
  ) {
    const { filename, buffer } =
      await this.quotationsService.getVendorQuotationPdf(
        req.user,
        req.vendorAccount.id,
        quotationId,
      );
    const disp = disposition === 'inline' ? 'inline' : 'attachment';
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `${disp}; filename="${filename}"`);
    res.send(buffer);
  }

  @Get('quotations/:quotationId')
  @RequireVendorPermission('vendor.rfqs.view')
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
  @RequireVendorPermission('vendor.rfqs.submit')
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
  @RequireVendorPermission('vendor.rfqs.update')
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
  @RequireVendorPermission('vendor.rfqs.update')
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
