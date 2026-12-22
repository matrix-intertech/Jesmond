import {
  MiddlewareConsumer,
  Module,
  NestModule,
  RequestMethod,
} from '@nestjs/common';
import rateLimit from 'express-rate-limit';
import { PrismaModule } from '../prisma/prisma.module';
import { AdminModule } from '../admin/admin.module';
import { CredentialsModule } from '../credentials/credentials.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { EmailModule } from '../email/email.module';
import { BuyerModule } from '../buyer/buyer.module';
import { StorageService } from '../properties/core/storage.service';
import { BuyerFinancialBranchGuard, BuyerInvoiceBranchGuard, BuyerMessagingBranchGuard } from './guards/buyer-adjacent-branch.guard';
import { BuyerRfqBranchGuard } from './guards/buyer-rfq-branch.guard';
import { VendorAccountGuard } from './guards/vendor-account.guard';
import { VendorPermissionGuard } from './guards/vendor-permission.guard';
import { VendorEmployeesService } from './services/vendor-employees.service';
import {
  VendorActivityLogsController,
  VendorEmployeeInviteAcceptController,
  VendorEmployeesController,
  VendorRolesController,
} from './controllers/vendor-employees.controller';
import { VendorAccessService } from './services/vendor-access.service';
import { VendorOnboardingService } from './services/vendor-onboarding.service';
import { VendorRegistrationService } from './services/vendor-registration.service';
import { PublicVendorOnboardingController } from './controllers/public-vendor-onboarding.controller';
import { VendorProfilesService } from './services/vendor-profiles.service';
import { VendorLocationsService } from './services/vendor-locations.service';
import { VendorProfileStaffService } from './services/vendor-profile-staff.service';
import { VendorVerificationService } from './services/vendor-verification.service';
import { VendorOfferingsService } from './services/vendor-offerings.service';
import { VendorOfferingMediaService } from './services/vendor-offering-media.service';
import { VendorPricingService } from './services/vendor-pricing.service';
import { VendorPriceHistoryService } from './services/vendor-price-history.service';
import { VendorAvailabilityService } from './services/vendor-availability.service';
import { VendorInventoryService } from './services/vendor-inventory.service';
import { VendorStockMovementService } from './services/vendor-stock-movement.service';
import { VendorNotificationsService } from './services/vendor-notifications.service';
import { VendorFirstOrderAllowanceService } from './services/vendor-first-order-allowance.service';
import { VendorRelationshipsService } from './services/vendor-relationships.service';
import { VendorStockReservationService } from './services/vendor-stock-reservation.service';
import { VendorOrdersService } from './services/vendor-orders.service';
import { VendorRfqService } from './services/vendor-rfq.service';
import { VendorQuotationsService } from './services/vendor-quotations.service';
import { VendorPaymentsService } from './services/vendor-payments.service';
import { VendorReviewsService } from './services/vendor-reviews.service';
import { VendorOnboardingController } from './controllers/vendor-onboarding.controller';
import { VendorProfilesController } from './controllers/vendor-profiles.controller';
import { AdminVendorProcurementController } from './controllers/admin-vendor-procurement.controller';
import { AdminVendorController } from './controllers/admin-vendor.controller';
import { VendorOfferingsController } from './controllers/vendor-offerings.controller';
import { VendorPricingController } from './controllers/vendor-pricing.controller';
import { VendorAvailabilityController } from './controllers/vendor-availability.controller';
import { VendorInventoryController } from './controllers/vendor-inventory.controller';
import { BuyerProcurementController } from './controllers/buyer-procurement.controller';
import { VendorRelationshipsController } from './controllers/vendor-relationships.controller';
import { VendorOrdersController } from './controllers/vendor-orders.controller';
import { BuyerRfqController } from './controllers/buyer-rfq.controller';
import { VendorRfqController } from './controllers/vendor-rfq.controller';
import { BuyerPaymentsReviewsController } from './controllers/buyer-payments-reviews.controller';
import { VendorPaymentsReviewsController } from './controllers/vendor-payments-reviews.controller';
import { BuyerMessagingController } from './controllers/buyer-messaging.controller';
import { VendorMessagingController } from './controllers/vendor-messaging.controller';
import { AdminVendorSubscriptionsController } from './controllers/admin-vendor-subscriptions.controller';
import { VendorSubscriptionsController } from './controllers/vendor-subscriptions.controller';
import { VendorConversationAccessService } from './services/vendor-conversation-access.service';
import { VendorMessagingService } from './services/vendor-messaging.service';
import { VendorTrialService } from './services/vendor-trial.service';
import { VendorEntitlementService } from './services/vendor-entitlement.service';
import { VendorSubscriptionJobsService } from './services/vendor-subscription-jobs.service';
import { VendorInvoicesService } from './services/vendor-invoices.service';
import {
  BuyerInvoicesController,
  VendorInvoicesController,
} from './controllers/vendor-invoices.controller';

@Module({
  imports: [PrismaModule, AdminModule, CredentialsModule, NotificationsModule, EmailModule, BuyerModule],
  controllers: [
    VendorOnboardingController,
    PublicVendorOnboardingController,
    VendorProfilesController,
    AdminVendorProcurementController,
    AdminVendorSubscriptionsController,
    AdminVendorController,
    VendorOfferingsController,
    VendorPricingController,
    VendorAvailabilityController,
    VendorInventoryController,
    BuyerProcurementController,
    VendorRelationshipsController,
    VendorOrdersController,
    BuyerRfqController,
    VendorRfqController,
    BuyerPaymentsReviewsController,
    VendorPaymentsReviewsController,
    BuyerMessagingController,
    VendorMessagingController,
    VendorSubscriptionsController,
    VendorInvoicesController,
    BuyerInvoicesController,
    VendorEmployeeInviteAcceptController,
    VendorEmployeesController,
    VendorRolesController,
    VendorActivityLogsController,
  ],
  providers: [
    StorageService,
    VendorAccountGuard,
    BuyerRfqBranchGuard,
    BuyerFinancialBranchGuard,
    BuyerInvoiceBranchGuard,
    BuyerMessagingBranchGuard,
    VendorPermissionGuard,
    VendorEmployeesService,
    VendorAccessService,
    VendorOnboardingService,
    VendorRegistrationService,
    VendorProfilesService,
    VendorLocationsService,
    VendorProfileStaffService,
    VendorVerificationService,
    VendorOfferingsService,
    VendorOfferingMediaService,
    VendorPricingService,
    VendorPriceHistoryService,
    VendorAvailabilityService,
    VendorInventoryService,
    VendorStockMovementService,
    VendorNotificationsService,
    VendorFirstOrderAllowanceService,
    VendorRelationshipsService,
    VendorStockReservationService,
    VendorOrdersService,
    VendorRfqService,
    VendorQuotationsService,
    VendorPaymentsService,
    VendorReviewsService,
    VendorConversationAccessService,
    VendorMessagingService,
    VendorTrialService,
    VendorEntitlementService,
    VendorSubscriptionJobsService,
    VendorInvoicesService,
  ],
  exports: [
    VendorAccountGuard,
    VendorPermissionGuard,
    VendorEmployeesService,
    VendorAccessService,
    VendorOnboardingService,
    VendorRegistrationService,
    VendorProfilesService,
    VendorLocationsService,
    VendorProfileStaffService,
    VendorVerificationService,
    VendorOfferingsService,
    VendorPricingService,
    VendorPriceHistoryService,
    VendorAvailabilityService,
    VendorInventoryService,
    VendorStockMovementService,
    VendorFirstOrderAllowanceService,
    VendorRelationshipsService,
    VendorStockReservationService,
    VendorOrdersService,
    VendorRfqService,
    VendorQuotationsService,
    VendorPaymentsService,
    VendorReviewsService,
    VendorConversationAccessService,
    VendorMessagingService,
    VendorTrialService,
    VendorEntitlementService,
  ],
})
export class VendorModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    const invitationLimiter = rateLimit({
      windowMs: 15 * 60 * 1000,
      max: process.env.NODE_ENV === 'test' ? 1000 : 20,
      standardHeaders: true,
      legacyHeaders: true,
      message:
        'Too many vendor invitation requests from this IP, please try again later.',
    });

    consumer
      .apply(invitationLimiter)
      .forRoutes(
        { path: 'vendor/invitations', method: RequestMethod.POST },
        { path: 'vendor/invitations/accept', method: RequestMethod.POST },
        { path: 'vendor/public/register', method: RequestMethod.POST },
        { path: 'vendor/public/invitations/accept', method: RequestMethod.POST },
      );
  }
}
