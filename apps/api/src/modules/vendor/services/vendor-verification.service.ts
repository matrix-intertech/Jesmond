import { ForbiddenException, Injectable } from '@nestjs/common';
import { BusinessCredentialsService } from '../../credentials/business-credentials.service';
import { AdminCredentialsService } from '../../credentials/admin-credentials.service';
import { RequestAbnExemptionDto } from '../../credentials/dto/request-abn-exemption.dto';
import { ReviewAbnExemptionDto } from '../../credentials/dto/review-abn-exemption.dto';
import { AuthenticatedOrgUser } from './vendor-onboarding.service';

/**
 * Reuses existing BusinessProfileCompletion + CredentialsModule ABN exemption workflow.
 * ABN exemption approval never automatically approves VendorAccount.
 */
@Injectable()
export class VendorVerificationService {
  constructor(
    private readonly businessCredentials: BusinessCredentialsService,
    private readonly adminCredentials: AdminCredentialsService,
  ) {}

  async requestAbnExemption(
    user: AuthenticatedOrgUser,
    dto: RequestAbnExemptionDto,
  ) {
    if (!user?.organizationId) {
      throw new ForbiddenException('Organization context is required.');
    }
    return this.businessCredentials.requestAbnExemption(
      user.organizationId,
      user.id,
      dto,
    );
  }

  async reviewAbnExemption(
    organizationId: string,
    adminUser: AuthenticatedOrgUser,
    dto: ReviewAbnExemptionDto,
  ) {
    return this.adminCredentials.reviewAbnExemption(
      organizationId,
      adminUser.id,
      dto,
    );
  }
}
