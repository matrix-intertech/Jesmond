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
  ConfirmVendorPaymentDto,
  CreateVendorReviewResponseDto,
  DisputeVendorPaymentDto,
  ListVendorPaymentsQueryDto,
  ListVendorReviewsQueryDto,
  RecordVendorRefundDto,
} from '../dto/vendor-phase5.dto';
import { AuthenticatedOrgUser } from '../services/vendor-onboarding.service';
import { VendorPaymentsService } from '../services/vendor-payments.service';
import { VendorReviewsService } from '../services/vendor-reviews.service';

@ApiTags('Vendor Payments & Reviews')
@ApiBearerAuth()
@Controller('vendor')
@UseGuards(JwtAuthGuard, RolesGuard, VendorAccountGuard)
@Roles(UserRole.ORG_STAFF, UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class VendorPaymentsReviewsController {
  constructor(
    private readonly paymentsService: VendorPaymentsService,
    private readonly reviewsService: VendorReviewsService,
  ) {}

  @Get('payments')
  async listPayments(
    @Request() req: { user: AuthenticatedOrgUser; vendorAccount: VendorAccount },
    @Query() query: ListVendorPaymentsQueryDto,
  ) {
    return this.paymentsService.listVendorPayments(
      req.user,
      req.vendorAccount.id,
      query,
    );
  }

  @Get('payments/:paymentId')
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

  @Get('payments/:paymentId/proof/download')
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
  async disputePayment(
    @Request() req: { user: AuthenticatedOrgUser; vendorAccount: VendorAccount },
    @Param('paymentId') paymentId: string,
    @Body() dto: DisputeVendorPaymentDto,
  ) {
    return this.paymentsService.disputePayment(
      req.user,
      req.vendorAccount.id,
      paymentId,
      dto,
    );
  }

  @Post('orders/:orderId/refunds')
  @RequireApprovedVendor()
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
  async listReviews(
    @Request() req: { user: AuthenticatedOrgUser; vendorAccount: VendorAccount },
    @Query() query: ListVendorReviewsQueryDto,
  ) {
    return this.reviewsService.listVendorReviews(
      req.user,
      req.vendorAccount.id,
      query,
    );
  }

  @Post('reviews/:reviewId/response')
  @RequireApprovedVendor()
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
