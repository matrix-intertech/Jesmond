import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Request,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import type { Response } from 'express';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import {
  BuyerAccessGuard,
  RequireBuyerPermission,
  RequireVerifiedBuyerOrder,
} from '../../buyer/guards/buyer-access.guard';
import { BUYER_PERMISSIONS } from '../../buyer/services/buyer-access.service';
import { BuyerAccessContext } from '../../buyer/services/buyer-access.service';
import { BuyerRfqBranchGuard } from '../guards/buyer-rfq-branch.guard';
import {
  AcceptAndCreateOrderDto,
  AssignRfqBuyerBranchDto,
  AddRfqRecipientsDto,
  CancelVendorRfqDto,
  CreateRfqItemDto,
  CreateVendorRfqDto,
  ListVendorRfqsQueryDto,
  RejectQuotationDto,
  UpdateRfqItemDto,
  UpdateVendorRfqDto,
} from '../dto/vendor-rfq.dto';
import { AuthenticatedOrgUser } from '../services/vendor-onboarding.service';
import { VendorRfqService } from '../services/vendor-rfq.service';
import { VendorQuotationsService } from '../services/vendor-quotations.service';

@ApiTags('Buyer RFQs & Quotations')
@ApiBearerAuth()
@Controller('buyer/vendor/rfqs')
@UseGuards(JwtAuthGuard, RolesGuard, BuyerAccessGuard, BuyerRfqBranchGuard)
@Roles(UserRole.ORG_STAFF, UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class BuyerRfqController {
  constructor(
    private readonly rfqService: VendorRfqService,
    private readonly quotationsService: VendorQuotationsService,
  ) {}

  @Post()
  @RequireBuyerPermission(BUYER_PERMISSIONS.ORDERS_CREATE)
  @RequireVerifiedBuyerOrder()
  async createRfq(
    @Request() req: { user: AuthenticatedOrgUser; buyerContext: BuyerAccessContext },
    @Body() dto: CreateVendorRfqDto,
  ) {
    return this.rfqService.createRfq(req.user, dto);
  }

  @Get()
  @RequireBuyerPermission(BUYER_PERMISSIONS.MARKETPLACE_VIEW)
  async listRfqs(
    @Request() req: { user: AuthenticatedOrgUser; buyerContext: BuyerAccessContext },
    @Query() query: ListVendorRfqsQueryDto,
  ) {
    return this.rfqService.listBuyerRfqs(req.user, query, req.buyerContext);
  }

  @Get('buyer-branches')
  @RequireBuyerPermission(BUYER_PERMISSIONS.MARKETPLACE_VIEW)
  async listBuyerBranches(@Request() req: { buyerContext: BuyerAccessContext }) {
    return this.rfqService.listBuyerBranches(req.buyerContext);
  }

  @Get(':rfqId')
  @RequireBuyerPermission(BUYER_PERMISSIONS.MARKETPLACE_VIEW)
  async getRfq(
    @Request() req: { user: AuthenticatedOrgUser; buyerContext: BuyerAccessContext },
    @Param('rfqId') rfqId: string,
  ) {
    return this.rfqService.getBuyerRfq(req.user, rfqId, req.buyerContext);
  }

  @Patch(':rfqId')
  @RequireBuyerPermission(BUYER_PERMISSIONS.ORDERS_CREATE)
  @RequireVerifiedBuyerOrder()
  async updateDraftRfq(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('rfqId') rfqId: string,
    @Body() dto: UpdateVendorRfqDto,
  ) {
    return this.rfqService.updateDraftRfq(req.user, rfqId, dto);
  }

  @Patch(':rfqId/buyer-branch')
  @RequireBuyerPermission(BUYER_PERMISSIONS.ORDERS_CREATE)
  @RequireVerifiedBuyerOrder()
  async assignBuyerBranch(
    @Request() req: { user: AuthenticatedOrgUser; buyerContext: BuyerAccessContext },
    @Param('rfqId') rfqId: string,
    @Body() dto: AssignRfqBuyerBranchDto,
  ) {
    if (req.buyerContext.orgRole !== 'ADMIN' && !req.buyerContext.permissions.includes('*')) throw new ForbiddenException('Organization administrator access required.');
    return this.rfqService.assignBuyerBranch(req.user, rfqId, dto.buyerBranchId);
  }

  @Post(':rfqId/items')
  @RequireBuyerPermission(BUYER_PERMISSIONS.ORDERS_CREATE)
  @RequireVerifiedBuyerOrder()
  async addItem(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('rfqId') rfqId: string,
    @Body() dto: CreateRfqItemDto,
  ) {
    return this.rfqService.addRfqItem(req.user, rfqId, dto);
  }

  @Patch(':rfqId/items/:itemId')
  @RequireBuyerPermission(BUYER_PERMISSIONS.ORDERS_CREATE)
  @RequireVerifiedBuyerOrder()
  async updateItem(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('rfqId') rfqId: string,
    @Param('itemId') itemId: string,
    @Body() dto: UpdateRfqItemDto,
  ) {
    return this.rfqService.updateRfqItem(req.user, rfqId, itemId, dto);
  }

  @Delete(':rfqId/items/:itemId')
  @RequireBuyerPermission(BUYER_PERMISSIONS.ORDERS_CREATE)
  @RequireVerifiedBuyerOrder()
  async removeItem(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('rfqId') rfqId: string,
    @Param('itemId') itemId: string,
  ) {
    return this.rfqService.removeRfqItem(req.user, rfqId, itemId);
  }

  @Post(':rfqId/recipients')
  @RequireBuyerPermission(BUYER_PERMISSIONS.ORDERS_CREATE)
  @RequireVerifiedBuyerOrder()
  async inviteRecipients(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('rfqId') rfqId: string,
    @Body() dto: AddRfqRecipientsDto,
  ) {
    return this.rfqService.inviteRecipients(req.user, rfqId, dto);
  }

  @Post(':rfqId/publish')
  @RequireBuyerPermission(BUYER_PERMISSIONS.ORDERS_CREATE)
  @RequireVerifiedBuyerOrder()
  async publishRfq(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('rfqId') rfqId: string,
  ) {
    return this.rfqService.publishRfq(req.user, rfqId);
  }

  @Post(':rfqId/cancel')
  @RequireBuyerPermission(BUYER_PERMISSIONS.ORDERS_CREATE)
  @RequireVerifiedBuyerOrder()
  async cancelRfq(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('rfqId') rfqId: string,
    @Body() dto: CancelVendorRfqDto,
  ) {
    return this.rfqService.cancelRfq(req.user, rfqId, dto);
  }

  @Post(':rfqId/attachments')
  @RequireBuyerPermission(BUYER_PERMISSIONS.ORDERS_CREATE)
  @RequireVerifiedBuyerOrder()
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }),
  )
  async uploadAttachment(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('rfqId') rfqId: string,
    @UploadedFile() file: Express.Multer.File,
  ) {
    return this.rfqService.uploadAttachment(req.user, rfqId, file);
  }

  @Delete(':rfqId/attachments/:attachmentId')
  @RequireBuyerPermission(BUYER_PERMISSIONS.ORDERS_CREATE)
  @RequireVerifiedBuyerOrder()
  async deleteAttachment(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('rfqId') rfqId: string,
    @Param('attachmentId') attachmentId: string,
  ) {
    return this.rfqService.deleteAttachment(req.user, rfqId, attachmentId);
  }

  @Get(':rfqId/attachments/:attachmentId/download')
  @RequireBuyerPermission(BUYER_PERMISSIONS.MARKETPLACE_VIEW)
  async downloadAttachment(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('rfqId') rfqId: string,
    @Param('attachmentId') attachmentId: string,
  ) {
    return this.rfqService.getBuyerAttachmentDownloadUrl(
      req.user,
      rfqId,
      attachmentId,
    );
  }

  @Get(':rfqId/quotations')
  @RequireBuyerPermission(BUYER_PERMISSIONS.MARKETPLACE_VIEW)
  async listQuotations(
    @Request() req: { user: AuthenticatedOrgUser; buyerContext: BuyerAccessContext },
    @Param('rfqId') rfqId: string,
  ) {
    return this.quotationsService.listBuyerQuotationsForRfq(
      req.user,
      rfqId,
      req.buyerContext,
    );
  }

  @Get(':rfqId/quotations/:quotationId/pdf')
  @RequireBuyerPermission(BUYER_PERMISSIONS.MARKETPLACE_VIEW)
  async downloadQuotationPdf(
    @Request() req: { user: AuthenticatedOrgUser; buyerContext: BuyerAccessContext },
    @Param('rfqId') rfqId: string,
    @Param('quotationId') quotationId: string,
    @Query('disposition') disposition: string | undefined,
    @Res() res: Response,
  ) {
    const { filename, buffer } =
      await this.quotationsService.getBuyerQuotationPdf(
        req.user,
        rfqId,
        quotationId,
        req.buyerContext,
      );
    const disp = disposition === 'inline' ? 'inline' : 'attachment';
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `${disp}; filename="${filename}"`);
    res.send(buffer);
  }

  @Get(':rfqId/quotations/:quotationId')
  @RequireBuyerPermission(BUYER_PERMISSIONS.MARKETPLACE_VIEW)
  async getQuotation(
    @Request() req: { user: AuthenticatedOrgUser; buyerContext: BuyerAccessContext },
    @Param('rfqId') rfqId: string,
    @Param('quotationId') quotationId: string,
  ) {
    return this.quotationsService.getBuyerQuotationAndMarkViewed(
      req.user,
      rfqId,
      quotationId,
      req.buyerContext,
    );
  }

  @Post(':rfqId/quotations/:quotationId/view')
  @RequireBuyerPermission(BUYER_PERMISSIONS.MARKETPLACE_VIEW)
  async markQuotationViewed(
    @Request() req: { user: AuthenticatedOrgUser; buyerContext: BuyerAccessContext },
    @Param('rfqId') rfqId: string,
    @Param('quotationId') quotationId: string,
  ) {
    return this.quotationsService.getBuyerQuotationAndMarkViewed(
      req.user,
      rfqId,
      quotationId,
      req.buyerContext,
    );
  }

  @Post(':rfqId/quotations/:quotationId/reject')
  @RequireBuyerPermission(BUYER_PERMISSIONS.ORDERS_CREATE)
  @RequireVerifiedBuyerOrder()
  async rejectQuotation(
    @Request() req: { user: AuthenticatedOrgUser; buyerContext: BuyerAccessContext },
    @Param('rfqId') rfqId: string,
    @Param('quotationId') quotationId: string,
    @Body() dto: RejectQuotationDto,
  ) {
    return this.quotationsService.rejectQuotation(
      req.user,
      rfqId,
      quotationId,
      dto,
      req.buyerContext,
    );
  }

  @Post(':rfqId/quotations/:quotationId/accept-and-create-order')
  @RequireBuyerPermission(BUYER_PERMISSIONS.ORDERS_CREATE)
  @RequireVerifiedBuyerOrder()
  async acceptAndCreateOrder(
    @Request() req: { user: AuthenticatedOrgUser; buyerContext: BuyerAccessContext },
    @Param('rfqId') rfqId: string,
    @Param('quotationId') quotationId: string,
    @Body() dto: AcceptAndCreateOrderDto,
  ) {
    return this.quotationsService.acceptAndCreateOrder(
      req.user,
      rfqId,
      quotationId,
      dto,
      req.buyerContext,
    );
  }
}
