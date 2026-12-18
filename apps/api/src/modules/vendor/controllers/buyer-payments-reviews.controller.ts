import {
  Body,
  Controller,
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
import { BuyerFinancialBranchGuard } from '../guards/buyer-adjacent-branch.guard';
import {
  BuyerAccessGuard,
  RequireBuyerPermission,
} from '../../buyer/guards/buyer-access.guard';
import { BUYER_PERMISSIONS } from '../../buyer/services/buyer-access.service';
import { Roles } from '../../auth/decorators/roles.decorator';
import {
  CancelVendorPaymentDto,
  ConfirmVendorRefundDto,
  DisputeVendorRefundDto,
  ListVendorReviewsQueryDto,
  RecordVendorPaymentDto,
  RespondToDisputeDto,
  SubmitVendorReviewDto,
  UpdateVendorReviewDto,
} from '../dto/vendor-phase5.dto';
import { AuthenticatedOrgUser } from '../services/vendor-onboarding.service';
import { VendorPaymentsService } from '../services/vendor-payments.service';
import { VendorReviewsService } from '../services/vendor-reviews.service';

@ApiTags('Buyer Vendor Payments & Reviews')
@ApiBearerAuth()
@Controller('buyer/vendor')
@UseGuards(JwtAuthGuard, RolesGuard, BuyerAccessGuard, BuyerFinancialBranchGuard)
@Roles(UserRole.ORG_STAFF, UserRole.ADMIN, UserRole.SUPER_ADMIN)
@RequireBuyerPermission(BUYER_PERMISSIONS.MARKETPLACE_VIEW)
export class BuyerPaymentsReviewsController {
  constructor(
    private readonly paymentsService: VendorPaymentsService,
    private readonly reviewsService: VendorReviewsService,
  ) {}

  @Post('orders/:orderId/payments')
  @RequireBuyerPermission(BUYER_PERMISSIONS.ORDERS_CREATE)
  @UseInterceptors(
    FileInterceptor('proof', { limits: { fileSize: 10 * 1024 * 1024 } }),
  )
  async recordPayment(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('orderId') orderId: string,
    @Body() dto: RecordVendorPaymentDto,
    @UploadedFile() proof?: Express.Multer.File,
  ) {
    return this.paymentsService.recordPayment(req.user, orderId, dto, proof);
  }

  @Get('orders/:orderId/payments')
  async listOrderPayments(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('orderId') orderId: string,
  ) {
    return this.paymentsService.listBuyerOrderPayments(req.user, orderId);
  }

  @Get('payments/:paymentId')
  async getPayment(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('paymentId') paymentId: string,
  ) {
    return this.paymentsService.getBuyerPayment(req.user, paymentId);
  }

  @Get('payments/:paymentId/proof/download')
  async downloadProof(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('paymentId') paymentId: string,
  ) {
    return this.paymentsService.getBuyerProofDownloadUrl(req.user, paymentId);
  }

  @Get('payments/:paymentId/dispute')
  async getPaymentDispute(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('paymentId') paymentId: string,
  ) {
    return this.paymentsService.getBuyerPaymentDispute(req.user, paymentId);
  }

  @Get('payments/:paymentId/dispute/evidence/download')
  async downloadPaymentDisputeEvidence(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('paymentId') paymentId: string,
  ) {
    return this.paymentsService.getPaymentDisputeEvidenceDownloadUrl(
      req.user,
      'BUYER',
      paymentId,
    );
  }

  @Post('payments/:paymentId/dispute/respond')
  @RequireBuyerPermission(BUYER_PERMISSIONS.ORDERS_CREATE)
  async respondToPaymentDispute(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('paymentId') paymentId: string,
    @Body() dto: RespondToDisputeDto,
  ) {
    return this.paymentsService.respondToPaymentDispute(
      req.user,
      paymentId,
      dto,
    );
  }

  @Post('payments/:paymentId/cancel')
  @RequireBuyerPermission(BUYER_PERMISSIONS.ORDERS_CREATE)
  async cancelPayment(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('paymentId') paymentId: string,
    @Body() dto: CancelVendorPaymentDto,
  ) {
    return this.paymentsService.cancelPaymentByBuyer(req.user, paymentId, dto);
  }

  @Get('orders/:orderId/payment-summary')
  async getPaymentSummary(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('orderId') orderId: string,
  ) {
    return this.paymentsService.getBuyerOrderPaymentSummary(req.user, orderId);
  }

  @Get('orders/:orderId/refunds')
  async listOrderRefunds(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('orderId') orderId: string,
  ) {
    return this.paymentsService.listOrderRefunds(req.user, orderId);
  }

  @Post('orders/:orderId/refunds/:refundId/confirm')
  @RequireBuyerPermission(BUYER_PERMISSIONS.ORDERS_CREATE)
  async confirmRefund(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('orderId') orderId: string,
    @Param('refundId') refundId: string,
    @Body() dto: ConfirmVendorRefundDto,
  ) {
    return this.paymentsService.confirmRefundByBuyer(
      req.user,
      orderId,
      refundId,
      dto,
    );
  }

  @Post('orders/:orderId/refunds/:refundId/dispute')
  @RequireBuyerPermission(BUYER_PERMISSIONS.ORDERS_CREATE)
  async disputeRefund(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('orderId') orderId: string,
    @Param('refundId') refundId: string,
    @Body() dto: DisputeVendorRefundDto,
  ) {
    return this.paymentsService.disputeRefundByBuyer(
      req.user,
      orderId,
      refundId,
      dto,
    );
  }

  @Post('orders/:orderId/reviews')
  @RequireBuyerPermission(BUYER_PERMISSIONS.ORDERS_CREATE)
  async submitReview(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('orderId') orderId: string,
    @Body() dto: SubmitVendorReviewDto,
  ) {
    return this.reviewsService.submitReview(req.user, orderId, dto);
  }

  @Patch('reviews/:reviewId')
  @RequireBuyerPermission(BUYER_PERMISSIONS.ORDERS_CREATE)
  async editPendingReview(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('reviewId') reviewId: string,
    @Body() dto: UpdateVendorReviewDto,
  ) {
    return this.reviewsService.editPendingReview(req.user, reviewId, dto);
  }

  @Get('reviews/:reviewId')
  async getOwnReview(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('reviewId') reviewId: string,
  ) {
    return this.reviewsService.getBuyerOwnReview(req.user, reviewId);
  }

  @Get('vendors/:vendorAccountId/reviews')
  async listPublicVendorReviews(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('vendorAccountId') vendorAccountId: string,
    @Query() query: ListVendorReviewsQueryDto,
  ) {
    return this.reviewsService.listApprovedReviewsForBusiness(
      req.user,
      vendorAccountId,
      query,
    );
  }
}
