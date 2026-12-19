import {
  Body,
  Controller,
  Get,
  Param,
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
  ConfirmVendorPaymentDto,
  CreateVendorReviewResponseDto,
  DisputeVendorPaymentDto,
  ListVendorPaymentsQueryDto,
  ListVendorReviewsQueryDto,
  RecordVendorRefundDto,
  ResolveDisputeDto,
  UpdateDisputeReviewDto,
} from '../dto/vendor-phase5.dto';
import { AuthenticatedOrgUser } from '../services/vendor-onboarding.service';
import { VendorPaymentsService } from '../services/vendor-payments.service';
import { VendorReviewsService } from '../services/vendor-reviews.service';

@ApiTags('Vendor Payments & Reviews')
@ApiBearerAuth()
@Controller('vendor')
@UseGuards(JwtAuthGuard, RolesGuard, VendorAccountGuard, VendorPermissionGuard)
@Roles(UserRole.ORG_STAFF, UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class VendorPaymentsReviewsController {
  constructor(
    private readonly paymentsService: VendorPaymentsService,
    private readonly reviewsService: VendorReviewsService,
  ) {}

  @Get('payments')
  @RequireVendorPermission('vendor.payments.view')
  async listPayments(
    @Request()
    req: {
      user: AuthenticatedOrgUser;
      vendorAccount: VendorAccount;
      vendorAccessContext?: VendorAccessContext;
    },
    @Query() query: ListVendorPaymentsQueryDto,
  ) {
    return this.paymentsService.listVendorPayments(
      req.user,
      req.vendorAccount.id,
      query,
      req.vendorAccessContext,
    );
  }

  @Get('payments/:paymentId')
  @RequireVendorPermission('vendor.payments.view')
  async getPayment(
    @Request() req: { user: AuthenticatedOrgUser; vendorAccount: VendorAccount },
    @Param('paymentId') paymentId: string,
  ) {
    return this.paymentsService.getVendorPayment(
      req.user,
      req.vendorAccount.id,
      paymentId,
    );
  }

  @Get('payments/:paymentId/receipt/pdf')
  @RequireVendorPermission('vendor.payments.view')
  async downloadPaymentReceiptPdf(
    @Request() req: { user: AuthenticatedOrgUser; vendorAccount: VendorAccount },
    @Param('paymentId') paymentId: string,
    @Res() res: Response,
  ) {
    const { filename, buffer } =
      await this.paymentsService.getVendorPaymentReceiptPdf(
        req.user,
        req.vendorAccount.id,
        paymentId,
      );
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buffer);
  }

  @Get('payments/:paymentId/proof/download')
  @RequireVendorPermission('vendor.payments.view')
  async downloadProof(
    @Request() req: { user: AuthenticatedOrgUser; vendorAccount: VendorAccount },
    @Param('paymentId') paymentId: string,
  ) {
    return this.paymentsService.getVendorProofDownloadUrl(
      req.user,
      req.vendorAccount.id,
      paymentId,
    );
  }

  @Post('payments/:paymentId/confirm')
  @RequireApprovedVendor()
  @RequireVendorPermission('vendor.payments.confirm')
  async confirmPayment(
    @Request() req: { user: AuthenticatedOrgUser; vendorAccount: VendorAccount },
    @Param('paymentId') paymentId: string,
    @Body() dto: ConfirmVendorPaymentDto,
  ) {
    return this.paymentsService.confirmPayment(
      req.user,
      req.vendorAccount.id,
      paymentId,
      dto,
    );
  }

  @Post('payments/:paymentId/dispute')
  @RequireApprovedVendor()
  @RequireVendorPermission('vendor.payments.dispute')
  @UseInterceptors(
    FileInterceptor('evidence', { limits: { fileSize: 10 * 1024 * 1024 } }),
  )
  async disputePayment(
    @Request() req: { user: AuthenticatedOrgUser; vendorAccount: VendorAccount },
    @Param('paymentId') paymentId: string,
    @Body() dto: DisputeVendorPaymentDto,
    @UploadedFile() evidence?: Express.Multer.File,
  ) {
    return this.paymentsService.disputePayment(
      req.user,
      req.vendorAccount.id,
      paymentId,
      dto,
      evidence,
    );
  }

  @Get('payments/:paymentId/dispute')
  @RequireVendorPermission('vendor.payments.view')
  async getPaymentDispute(
    @Request() req: { user: AuthenticatedOrgUser; vendorAccount: VendorAccount },
    @Param('paymentId') paymentId: string,
  ) {
    return this.paymentsService.getVendorPaymentDispute(
      req.user,
      req.vendorAccount.id,
      paymentId,
    );
  }

  @Get('payments/:paymentId/dispute/evidence/download')
  @RequireVendorPermission('vendor.payments.view')
  async downloadPaymentDisputeEvidence(
    @Request() req: { user: AuthenticatedOrgUser; vendorAccount: VendorAccount },
    @Param('paymentId') paymentId: string,
  ) {
    return this.paymentsService.getPaymentDisputeEvidenceDownloadUrl(
      req.user,
      'VENDOR',
      paymentId,
      req.vendorAccount.id,
    );
  }

  @Post('payments/:paymentId/dispute/review')
  @RequireApprovedVendor()
  @RequireVendorPermission('vendor.payments.dispute')
  async reviewPaymentDispute(
    @Request() req: { user: AuthenticatedOrgUser; vendorAccount: VendorAccount },
    @Param('paymentId') paymentId: string,
    @Body() dto: UpdateDisputeReviewDto,
  ) {
    return this.paymentsService.markPaymentDisputeUnderReview(
      req.user,
      req.vendorAccount.id,
      paymentId,
      dto,
    );
  }

  @Post('payments/:paymentId/dispute/resolve')
  @RequireApprovedVendor()
  @RequireVendorPermission('vendor.payments.dispute')
  async resolvePaymentDispute(
    @Request() req: { user: AuthenticatedOrgUser; vendorAccount: VendorAccount },
    @Param('paymentId') paymentId: string,
    @Body() dto: ResolveDisputeDto,
  ) {
    return this.paymentsService.resolvePaymentDispute(
      req.user,
      req.vendorAccount.id,
      paymentId,
      dto,
    );
  }

  @Post('orders/:orderId/refunds')
  @RequireApprovedVendor()
  @RequireVendorPermission('vendor.payments.confirm')
  async recordRefund(
    @Request() req: { user: AuthenticatedOrgUser; vendorAccount: VendorAccount },
    @Param('orderId') orderId: string,
    @Body() dto: RecordVendorRefundDto,
  ) {
    return this.paymentsService.recordRefund(
      req.user,
      req.vendorAccount.id,
      orderId,
      dto,
    );
  }

  @Get('orders/:orderId/refunds')
  @RequireVendorPermission('vendor.payments.view')
  async listOrderRefunds(
    @Request() req: { user: AuthenticatedOrgUser; vendorAccount: VendorAccount },
    @Param('orderId') orderId: string,
  ) {
    return this.paymentsService.listOrderRefunds(
      req.user,
      orderId,
      req.vendorAccount.id,
    );
  }

  @Get('orders/:orderId/payment-summary')
  @RequireVendorPermission('vendor.payments.view')
  async getOrderPaymentSummary(
    @Request() req: { user: AuthenticatedOrgUser; vendorAccount: VendorAccount },
    @Param('orderId') orderId: string,
  ) {
    return this.paymentsService.getVendorOrderPaymentSummary(
      req.user,
      req.vendorAccount.id,
      orderId,
    );
  }

  @Get('reviews')
  @RequireVendorPermission('vendor.reviews.view')
  async listReviews(
    @Request()
    req: {
      user: AuthenticatedOrgUser;
      vendorAccount: VendorAccount;
      vendorAccessContext?: VendorAccessContext;
    },
    @Query() query: ListVendorReviewsQueryDto,
  ) {
    return this.reviewsService.listVendorReviews(
      req.user,
      req.vendorAccount.id,
      query,
      req.vendorAccessContext,
    );
  }

  @Post('reviews/:reviewId/response')
  @RequireApprovedVendor()
  @RequireVendorPermission('vendor.reviews.reply')
  async respondToReview(
    @Request() req: { user: AuthenticatedOrgUser; vendorAccount: VendorAccount },
    @Param('reviewId') reviewId: string,
    @Body() dto: CreateVendorReviewResponseDto,
  ) {
    return this.reviewsService.respondToReview(
      req.user,
      req.vendorAccount.id,
      reviewId,
      dto,
    );
  }
}
