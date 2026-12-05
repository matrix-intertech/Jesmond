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
import { UserRole } from '@prisma/client';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import {
  ListVendorPaymentsQueryDto,
  ListVendorRefundsQueryDto,
  ListVendorReviewsQueryDto,
  ModerateVendorReviewDto,
  ResolveDisputedPaymentDto,
} from '../dto/vendor-phase5.dto';
import { AuthenticatedOrgUser } from '../services/vendor-onboarding.service';
import { VendorPaymentsService } from '../services/vendor-payments.service';
import { VendorReviewsService } from '../services/vendor-reviews.service';

@ApiTags('Admin Vendor Payments & Reviews')
@ApiBearerAuth()
@Controller('admin/vendors')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class AdminVendorProcurementController {
  constructor(
    private readonly paymentsService: VendorPaymentsService,
    private readonly reviewsService: VendorReviewsService,
  ) {}

  @Get('payments/disputed')
  async listDisputedPayments(
    @Request() req: { user: AuthenticatedOrgUser },
    @Query() query: ListVendorPaymentsQueryDto,
  ) {
    return this.paymentsService.adminListDisputedPayments(req.user, query);
  }

  @Get('payments/:paymentId/proof/download')
  async downloadProof(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('paymentId') paymentId: string,
  ) {
    return this.paymentsService.adminGetProofDownloadUrl(req.user, paymentId);
  }

  @Post('payments/:paymentId/resolve')
  async resolveDisputedPayment(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('paymentId') paymentId: string,
    @Body() dto: ResolveDisputedPaymentDto,
  ) {
    return this.paymentsService.adminResolveDisputedPayment(
      req.user,
      paymentId,
      dto,
    );
  }

  @Get('refunds/disputed')
  async listDisputedRefunds(
    @Request() req: { user: AuthenticatedOrgUser },
    @Query() query: ListVendorRefundsQueryDto,
  ) {
    return this.paymentsService.adminListDisputedRefunds(req.user, query);
  }

  @Get('reviews/pending')
  async listPendingReviews(
    @Request() req: { user: AuthenticatedOrgUser },
    @Query() query: ListVendorReviewsQueryDto,
  ) {
    return this.reviewsService.adminListPendingReviews(req.user, query);
  }

  @Post('reviews/:reviewId/approve')
  async approveReview(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('reviewId') reviewId: string,
    @Body() dto: ModerateVendorReviewDto,
  ) {
    return this.reviewsService.adminModerateReview(
      req.user,
      reviewId,
      'APPROVED',
      dto,
    );
  }

  @Post('reviews/:reviewId/hide')
  async hideReview(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('reviewId') reviewId: string,
    @Body() dto: ModerateVendorReviewDto,
  ) {
    return this.reviewsService.adminModerateReview(
      req.user,
      reviewId,
      'HIDDEN',
      dto,
    );
  }

  @Post('reviews/:reviewId/reject')
  async rejectReview(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('reviewId') reviewId: string,
    @Body() dto: ModerateVendorReviewDto,
  ) {
    return this.reviewsService.adminModerateReview(
      req.user,
      reviewId,
      'REJECTED',
      dto,
    );
  }
}
