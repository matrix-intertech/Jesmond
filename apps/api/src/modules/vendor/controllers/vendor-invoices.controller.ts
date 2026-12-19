import {
  Body,
  Controller,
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
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { UserRole } from '@prisma/client';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { BuyerInvoiceBranchGuard, BuyerBranchScope } from '../guards/buyer-adjacent-branch.guard';
import {
  BuyerAccessGuard,
  RequireBuyerPermission,
} from '../../buyer/guards/buyer-access.guard';
import { BUYER_PERMISSIONS } from '../../buyer/services/buyer-access.service';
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
import { AuthenticatedOrgUser } from '../services/vendor-onboarding.service';
import { VendorInvoicesService } from '../services/vendor-invoices.service';
import {
  CancelVendorInvoiceDto,
  CreateVendorInvoiceDto,
  ListVendorCreditSalesQueryDto,
  ListVendorInvoicesQueryDto,
  RaiseInvoiceDisputeDto,
  RecordInvoiceDirectPaymentDto,
  UpdateVendorInvoiceDto,
} from '../dto/vendor-invoice.dto';
import {
  ResolveDisputeDto,
  RespondToDisputeDto,
  UpdateDisputeReviewDto,
} from '../dto/vendor-phase5.dto';

@Controller('vendor/invoices')
@UseGuards(JwtAuthGuard, RolesGuard, VendorAccountGuard, VendorPermissionGuard)
@Roles(UserRole.ORG_STAFF, UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class VendorInvoicesController {
  constructor(private readonly invoicesService: VendorInvoicesService) {}

  @Get()
  @RequireVendorPermission('vendor.invoices.view')
  async listInvoices(
    @Request()
    req: {
      user: AuthenticatedOrgUser;
      vendorAccessContext?: VendorAccessContext;
    },
    @Query() query: ListVendorInvoicesQueryDto,
  ) {
    return this.invoicesService.listVendorInvoices(
      req.user,
      query,
      req.vendorAccessContext,
    );
  }

  @Get('credit-sales')
  @RequireVendorPermission('vendor.credit_sales.view')
  async listCreditSales(
    @Request()
    req: {
      user: AuthenticatedOrgUser;
      vendorAccessContext?: VendorAccessContext;
    },
    @Query() query: ListVendorCreditSalesQueryDto,
  ) {
    return this.invoicesService.listVendorCreditSales(
      req.user,
      query,
      req.vendorAccessContext,
    );
  }

  @Get('eligible-orders')
  @RequireVendorPermission('vendor.invoices.view')
  async listEligibleOrders(
    @Request()
    req: {
      user: AuthenticatedOrgUser;
      vendorAccessContext?: VendorAccessContext;
    },
  ) {
    const ctx = req.vendorAccessContext;
    const allowedLocationIds =
      ctx && !ctx.isOwner && ctx.branchScope === 'ASSIGNED_BRANCHES'
        ? ctx.assignedLocationIds
        : undefined;
    const allowedProfileIds =
      ctx && !ctx.isOwner && ctx.businessScope === 'ASSIGNED_BUSINESSES'
        ? ctx.assignedProfileIds
        : undefined;
    return this.invoicesService.listEligibleOrders(
      req.user,
      allowedLocationIds,
      allowedProfileIds,
    );
  }

  @Post()
  @RequireVendorPermission('vendor.invoices.create')
  async createInvoice(
    @Request()
    req: {
      user: AuthenticatedOrgUser;
      vendorAccessContext?: VendorAccessContext;
    },
    @Body() dto: CreateVendorInvoiceDto,
  ) {
    return this.invoicesService.createInvoice(
      req.user,
      dto,
      req.vendorAccessContext,
    );
  }

  @Get(':id')
  @RequireVendorPermission('vendor.invoices.view')
  async getInvoice(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('id') id: string,
  ) {
    return this.invoicesService.getVendorInvoice(req.user, id);
  }

  @Patch(':id')
  @RequireVendorPermission('vendor.invoices.update')
  async updateDraftInvoice(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('id') id: string,
    @Body() dto: UpdateVendorInvoiceDto,
  ) {
    return this.invoicesService.updateDraftInvoice(req.user, id, dto);
  }

  @Post(':id/submit')
  @RequireVendorPermission('vendor.invoices.submit')
  async submitInvoice(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('id') id: string,
  ) {
    return this.invoicesService.submitInvoice(req.user, id);
  }

  @Post(':id/cancel')
  @RequireVendorPermission('vendor.invoices.cancel')
  async cancelInvoice(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('id') id: string,
    @Body() dto: CancelVendorInvoiceDto,
  ) {
    return this.invoicesService.cancelInvoice(req.user, id, dto?.reason);
  }

  @Post(':id/payments')
  @RequireApprovedVendor()
  @RequireVendorPermission('vendor.payments.confirm')
  async recordDirectPayment(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('id') id: string,
    @Body() dto: RecordInvoiceDirectPaymentDto,
  ) {
    return this.invoicesService.recordDirectInvoicePayment(req.user, id, dto);
  }

  @Get(':id/pdf')
  @RequireVendorPermission('vendor.invoices.view')
  async downloadPdf(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('id') id: string,
    @Res() res: Response,
  ) {
    const { filename, buffer } = await this.invoicesService.getVendorInvoicePdf(
      req.user,
      id,
    );
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${filename}"`,
    );
    res.send(buffer);
  }

  @Get(':id/dispute')
  @RequireVendorPermission('vendor.invoices.view')
  async getInvoiceDispute(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('id') id: string,
  ) {
    return this.invoicesService.getVendorInvoiceDispute(req.user, id);
  }

  @Get(':id/dispute/evidence/download')
  @RequireVendorPermission('vendor.invoices.view')
  async downloadInvoiceDisputeEvidence(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('id') id: string,
  ) {
    return this.invoicesService.getInvoiceDisputeEvidenceDownloadUrl(
      req.user,
      'VENDOR',
      id,
    );
  }

  @Post(':id/dispute/review')
  @RequireApprovedVendor()
  @RequireVendorPermission('vendor.invoices.update')
  async reviewInvoiceDispute(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('id') id: string,
    @Body() dto: UpdateDisputeReviewDto,
  ) {
    return this.invoicesService.markInvoiceDisputeUnderReview(req.user, id, dto);
  }

  @Post(':id/dispute/respond')
  @RequireApprovedVendor()
  @RequireVendorPermission('vendor.invoices.update')
  async respondToInvoiceDispute(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('id') id: string,
    @Body() dto: RespondToDisputeDto,
  ) {
    return this.invoicesService.respondToInvoiceDispute(req.user, id, dto);
  }

  @Post(':id/dispute/resolve')
  @RequireApprovedVendor()
  @RequireVendorPermission('vendor.invoices.update')
  async resolveInvoiceDispute(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('id') id: string,
    @Body() dto: ResolveDisputeDto,
  ) {
    return this.invoicesService.resolveInvoiceDispute(
      req.user,
      'VENDOR',
      id,
      dto,
    );
  }
}

@Controller('procurement/invoices')
@UseGuards(JwtAuthGuard, RolesGuard, BuyerAccessGuard, BuyerInvoiceBranchGuard)
@Roles(UserRole.ORG_STAFF, UserRole.ADMIN, UserRole.SUPER_ADMIN)
@RequireBuyerPermission(BUYER_PERMISSIONS.MARKETPLACE_VIEW)
export class BuyerInvoicesController {
  constructor(private readonly invoicesService: VendorInvoicesService) {}

  @Get()
  async listBuyerInvoices(@Request() req: { user: AuthenticatedOrgUser; buyerBranchScope: BuyerBranchScope }) {
    return this.invoicesService.listBuyerInvoices(req.user, req.buyerBranchScope);
  }

  @Get(':id')
  async getBuyerInvoice(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('id') id: string,
  ) {
    return this.invoicesService.getBuyerInvoice(req.user, id);
  }

  @Get(':id/pdf')
  async downloadBuyerPdf(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('id') id: string,
    @Res() res: Response,
  ) {
    const { filename, buffer } = await this.invoicesService.getBuyerInvoicePdf(
      req.user,
      id,
    );
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${filename}"`,
    );
    res.send(buffer);
  }

  @Post(':id/dispute')
  @RequireBuyerPermission(BUYER_PERMISSIONS.ORDERS_CREATE)
  @UseInterceptors(
    FileInterceptor('evidence', { limits: { fileSize: 10 * 1024 * 1024 } }),
  )
  async raiseInvoiceDispute(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('id') id: string,
    @Body() dto: RaiseInvoiceDisputeDto,
    @UploadedFile() evidence?: Express.Multer.File,
  ) {
    return this.invoicesService.raiseBuyerInvoiceDispute(
      req.user,
      id,
      dto,
      evidence,
    );
  }

  @Get(':id/dispute')
  async getBuyerInvoiceDispute(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('id') id: string,
  ) {
    return this.invoicesService.getBuyerInvoiceDispute(req.user, id);
  }

  @Get(':id/dispute/evidence/download')
  async downloadBuyerInvoiceDisputeEvidence(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('id') id: string,
  ) {
    return this.invoicesService.getInvoiceDisputeEvidenceDownloadUrl(
      req.user,
      'BUYER',
      id,
    );
  }

  @Post(':id/dispute/resolve')
  @RequireBuyerPermission(BUYER_PERMISSIONS.ORDERS_CREATE)
  async resolveBuyerInvoiceDispute(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('id') id: string,
    @Body() dto: ResolveDisputeDto,
  ) {
    return this.invoicesService.resolveInvoiceDispute(
      req.user,
      'BUYER',
      id,
      dto,
    );
  }
}
