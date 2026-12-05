import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { VendorAccessService } from './vendor-access.service';
import { AuthenticatedOrgUser } from './vendor-onboarding.service';

export interface AccessibleVendorConversation {
  id: string;
  contextType: 'GENERAL' | 'ORDER' | 'RFQ';
  buyerOrganizationId: string;
  vendorAccountId: string;
  profileId: string;
  locationId: string | null;
  orderId: string | null;
  rfqId: string | null;
  rfqRecipientId: string | null;
  status: 'ACTIVE' | 'ARCHIVED';
  lastMessageAt: Date | null;
  archivedAt: Date | null;
  archivedByUserId: string | null;
  createdAt: Date;
  updatedAt: Date;
  vendorAccount: {
    id: string;
    organizationId: string;
  };
  callerSide: 'BUYER' | 'VENDOR';
}

@Injectable()
export class VendorConversationAccessService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly vendorAccessService: VendorAccessService,
  ) {}

  async assertActiveOrgStaff(user: AuthenticatedOrgUser): Promise<string> {
    if (!user?.organizationId) {
      throw new ForbiddenException('Organization context is required.');
    }
    const staff = await this.prisma.orgStaff.findFirst({
      where: {
        userId: user.id,
        organizationId: user.organizationId,
        deletedAt: null,
      },
      select: { id: true },
    });
    if (!staff) {
      throw new ForbiddenException(
        'Active organization staff membership is required.',
      );
    }
    return user.organizationId;
  }

  async assertCanAccessConversation(
    conversationId: string,
    user: AuthenticatedOrgUser,
  ): Promise<AccessibleVendorConversation> {
    const orgId = await this.assertActiveOrgStaff(user);

    const conversation = await this.prisma.vendorConversation.findUnique({
      where: { id: conversationId },
      include: {
        vendorAccount: {
          select: {
            id: true,
            organizationId: true,
          },
        },
      },
    });

    if (!conversation) {
      throw new NotFoundException('Vendor conversation not found.');
    }

    const isBuyerOrg = conversation.buyerOrganizationId === orgId;
    const isVendorOrg = conversation.vendorAccount.organizationId === orgId;

    if (!isBuyerOrg && !isVendorOrg) {
      throw new ForbiddenException(
        'You do not have permission to access this conversation.',
      );
    }

    if (isVendorOrg) {
      await this.vendorAccessService.assertStaffHasProfileAccess(
        conversation.profileId,
        user,
        { locationId: conversation.locationId ?? undefined },
      );
    }

    const participant =
      await this.prisma.vendorConversationParticipant.findUnique({
        where: {
          conversationId_userId: {
            conversationId,
            userId: user.id,
          },
        },
        select: { id: true, removedAt: true },
      });

    if (participant && participant.removedAt !== null) {
      throw new ForbiddenException(
        'You have been removed from this conversation.',
      );
    }

    return {
      ...conversation,
      callerSide: isBuyerOrg ? 'BUYER' : 'VENDOR',
    };
  }

  async assertCanManageParticipants(
    conversationId: string,
    user: AuthenticatedOrgUser,
  ): Promise<AccessibleVendorConversation> {
    const conversation = await this.assertCanAccessConversation(
      conversationId,
      user,
    );
    this.vendorAccessService.assertOrgAdminOrVendorAdmin(user);
    return conversation;
  }
}
