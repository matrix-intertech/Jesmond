import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, VendorConversationContextType } from '@prisma/client';
import { randomUUID } from 'crypto';
import { BuyerBranchScope, assertOrder, assertRfq, resolveBuyerBranchScope } from '../guards/buyer-adjacent-branch.guard';
import { PrismaService } from '../../prisma/prisma.service';
import { StorageService } from '../../properties/core/storage.service';
import {
  AddConversationParticipantDto,
  CreateOrGetVendorConversationDto,
  ListVendorConversationsQueryDto,
  ListVendorMessagesQueryDto,
  MarkConversationReadDto,
  SendVendorMessageDto,
} from '../dto/vendor-messaging.dto';
import { VendorAccessService } from './vendor-access.service';
import { VendorConversationAccessService } from './vendor-conversation-access.service';
import { VendorNotificationsService } from './vendor-notifications.service';
import { AuthenticatedOrgUser } from './vendor-onboarding.service';

const MAX_MESSAGE_ATTACHMENTS = 5;
const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;

@Injectable()
export class VendorMessagingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storageService: StorageService,
    private readonly vendorAccessService: VendorAccessService,
    private readonly accessService: VendorConversationAccessService,
    private readonly notificationsService: VendorNotificationsService,
  ) {}

  async createOrGetConversation(
    user: AuthenticatedOrgUser,
    side: 'BUYER' | 'VENDOR',
    dto: CreateOrGetVendorConversationDto,
  ) {
    const orgId = await this.accessService.assertActiveOrgStaff(user);

    let conversation;
    if (dto.contextType === VendorConversationContextType.GENERAL) {
      conversation = await this.getOrCreateGeneralConversation(
        user,
        orgId,
        side,
        dto,
      );
    } else if (dto.contextType === VendorConversationContextType.ORDER) {
      conversation = await this.getOrCreateOrderConversation(
        user,
        orgId,
        side,
        dto,
      );
    } else if (dto.contextType === VendorConversationContextType.RFQ) {
      conversation = await this.getOrCreateRfqConversation(
        user,
        orgId,
        side,
        dto,
      );
    } else {
      throw new BadRequestException('Unsupported conversation contextType.');
    }

    await this.prisma.vendorConversationParticipant.upsert({
      where: {
        conversationId_userId: {
          conversationId: conversation.id,
          userId: user.id,
        },
      },
      create: {
        conversationId: conversation.id,
        userId: user.id,
        organizationId: orgId,
      },
      update: {
        removedAt: null,
      },
    });

    if (dto.initialMessage && dto.initialMessage.trim().length > 0) {
      await this.sendMessage(
        user,
        conversation.id,
        { body: dto.initialMessage },
        [],
      );
    }

    return this.getConversation(user, conversation.id);
  }

  private async getOrCreateGeneralConversation(
    user: AuthenticatedOrgUser,
    orgId: string,
    side: 'BUYER' | 'VENDOR',
    dto: CreateOrGetVendorConversationDto,
  ) {
    if (!dto.profileId) {
      throw new BadRequestException(
        'profileId is required for a GENERAL conversation.',
      );
    }
    if (dto.orderId || dto.rfqId || dto.rfqRecipientId) {
      throw new BadRequestException(
        'GENERAL conversation cannot specify orderId, rfqId, or rfqRecipientId.',
      );
    }

    const profile = await this.prisma.vendorBusinessProfile.findUnique({
      where: { id: dto.profileId },
      include: {
        vendorAccount: {
          select: { id: true, organizationId: true, status: true },
        },
      },
    });

    if (!profile || profile.deletedAt) {
      throw new NotFoundException('Vendor business profile not found.');
    }
    if (dto.vendorAccountId && dto.vendorAccountId !== profile.vendorAccountId) {
      throw new BadRequestException(
        'vendorAccountId does not match the specified profileId.',
      );
    }

    let buyerOrganizationId: string;
    if (side === 'BUYER') {
      buyerOrganizationId = orgId;
      const buyerScope = await resolveBuyerBranchScope(this.prisma, user);
      if (!buyerScope.admin && buyerScope.branchIds.length === 0) {
        throw new ForbiddenException(
          'Branch assignment is required to access procurement conversations.',
        );
      }
      if (profile.vendorAccount.organizationId === orgId) {
        throw new BadRequestException(
          'Buyer organization cannot start a vendor conversation with itself.',
        );
      }
      if (profile.vendorAccount.status !== 'APPROVED' || !profile.isActive) {
        throw new BadRequestException(
          'Vendor business profile must be active and approved before messaging.',
        );
      }
    } else {
      if (profile.vendorAccount.organizationId !== orgId) {
        throw new ForbiddenException(
          'You do not have access to this vendor profile.',
        );
      }
      await this.vendorAccessService.assertStaffHasProfileAccess(
        profile.id,
        user,
        { locationId: dto.locationId },
      );
      throw new BadRequestException(
        'Vendors can initiate GENERAL conversations from an existing buyer relationship or reply to buyer threads.',
      );
    }

    const existing = await this.prisma.vendorConversation.findFirst({
      where: {
        contextType: VendorConversationContextType.GENERAL,
        buyerOrganizationId,
        vendorAccountId: profile.vendorAccountId,
        profileId: profile.id,
        status: 'ACTIVE',
      },
    });
    if (existing) {
      return existing;
    }

    try {
      return await this.prisma.vendorConversation.create({
        data: {
          contextType: VendorConversationContextType.GENERAL,
          buyerOrganizationId,
          vendorAccountId: profile.vendorAccountId,
          profileId: profile.id,
          locationId: dto.locationId ?? null,
          status: 'ACTIVE',
        },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        const raced = await this.prisma.vendorConversation.findFirst({
          where: {
            contextType: VendorConversationContextType.GENERAL,
            buyerOrganizationId,
            vendorAccountId: profile.vendorAccountId,
            profileId: profile.id,
            status: 'ACTIVE',
          },
        });
        if (raced) return raced;
      }
      throw error;
    }
  }

  private async getOrCreateOrderConversation(
    user: AuthenticatedOrgUser,
    orgId: string,
    side: 'BUYER' | 'VENDOR',
    dto: CreateOrGetVendorConversationDto,
  ) {
    if (!dto.orderId) {
      throw new BadRequestException(
        'orderId is required for an ORDER conversation.',
      );
    }

    const order = await this.prisma.vendorOrder.findUnique({
      where: { id: dto.orderId },
      include: {
        vendorAccount: { select: { id: true, organizationId: true } },
      },
    });
    if (!order) {
      throw new NotFoundException('Vendor order not found.');
    }

    if (side === 'BUYER') {
      if (order.buyerOrganizationId !== orgId) {
        throw new ForbiddenException('You do not own this order.');
      }
      await assertOrder(this.prisma, await resolveBuyerBranchScope(this.prisma, user), order.id);
    } else {
      if (order.vendorAccount.organizationId !== orgId) {
        throw new ForbiddenException('You do not own this vendor order.');
      }
      await this.vendorAccessService.assertStaffHasProfileAccess(
        order.profileId,
        user,
        { locationId: order.locationId ?? undefined },
      );
    }

    const existing = await this.prisma.vendorConversation.findUnique({
      where: { orderId: order.id },
    });
    if (existing) return existing;

    try {
      return await this.prisma.vendorConversation.create({
        data: {
          contextType: VendorConversationContextType.ORDER,
          buyerOrganizationId: order.buyerOrganizationId,
          vendorAccountId: order.vendorAccountId,
          profileId: order.profileId,
          locationId: order.locationId ?? null,
          orderId: order.id,
          status: 'ACTIVE',
        },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        const raced = await this.prisma.vendorConversation.findUnique({
          where: { orderId: order.id },
        });
        if (raced) return raced;
      }
      throw error;
    }
  }

  private async getOrCreateRfqConversation(
    user: AuthenticatedOrgUser,
    orgId: string,
    side: 'BUYER' | 'VENDOR',
    dto: CreateOrGetVendorConversationDto,
  ) {
    if (!dto.rfqRecipientId && (!dto.rfqId || !dto.vendorAccountId)) {
      throw new BadRequestException(
        'rfqRecipientId (or rfqId + vendorAccountId) is required for an RFQ conversation.',
      );
    }

    const recipient = await this.prisma.vendorRfqRecipient.findFirst({
      where: dto.rfqRecipientId
        ? { id: dto.rfqRecipientId }
        : { rfqId: dto.rfqId, vendorAccountId: dto.vendorAccountId },
      include: {
        rfq: true,
        vendorAccount: { select: { id: true, organizationId: true } },
      },
    });

    if (!recipient) {
      throw new NotFoundException('RFQ recipient not found.');
    }

    if (side === 'BUYER') {
      if (recipient.rfq.buyerOrganizationId !== orgId) {
        throw new ForbiddenException('You do not own this RFQ.');
      }
      await assertRfq(this.prisma, await resolveBuyerBranchScope(this.prisma, user), recipient.rfqId);
    } else {
      if (recipient.vendorAccount.organizationId !== orgId) {
        throw new ForbiddenException(
          'Your vendor account is not a recipient of this RFQ.',
        );
      }
      await this.vendorAccessService.assertStaffHasProfileAccess(
        recipient.profileId,
        user,
      );
    }

    const existing = await this.prisma.vendorConversation.findUnique({
      where: { rfqRecipientId: recipient.id },
    });
    if (existing) return existing;

    try {
      return await this.prisma.vendorConversation.create({
        data: {
          contextType: VendorConversationContextType.RFQ,
          buyerOrganizationId: recipient.rfq.buyerOrganizationId,
          vendorAccountId: recipient.vendorAccountId,
          profileId: recipient.profileId,
          rfqId: recipient.rfqId,
          rfqRecipientId: recipient.id,
          status: 'ACTIVE',
        },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        const raced = await this.prisma.vendorConversation.findUnique({
          where: { rfqRecipientId: recipient.id },
        });
        if (raced) return raced;
      }
      throw error;
    }
  }

  async listConversations(
    user: AuthenticatedOrgUser,
    side: 'BUYER' | 'VENDOR',
    query: ListVendorConversationsQueryDto,
    scope?: BuyerBranchScope,
  ) {
    const orgId = await this.accessService.assertActiveOrgStaff(user);
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const skip = (page - 1) * limit;

    const where: Prisma.VendorConversationWhereInput = {
      ...(query.contextType ? { contextType: query.contextType } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.profileId ? { profileId: query.profileId } : {}),
      NOT: {
        participants: {
          some: {
            userId: user.id,
            removedAt: { not: null },
          },
        },
      },
    };

    if (side === 'BUYER') {
      where.buyerOrganizationId = orgId;
      scope = scope ?? await resolveBuyerBranchScope(this.prisma, user);
      if (scope && !scope.admin) {
        if (scope.branchIds.length === 0) {
          return { items: [], total: 0, page, limit };
        }
        where.AND = [{ OR: [{ contextType: 'GENERAL', orderId: null, rfqId: null }, { contextType: 'ORDER', rfqId: null, order: { buyerBranchId: { in: scope.branchIds } } }, { contextType: 'RFQ', orderId: null, rfq: { buyerBranchId: { in: scope.branchIds } } }] }];
      }
    } else {
      where.vendorAccount = { organizationId: orgId };
      if (!this.vendorAccessService.isOrgAdminOrVendorAdmin(user)) {
        const scopes = await this.prisma.vendorProfileStaff.findMany({
          where: {
            orgStaff: { userId: user.id, organizationId: orgId, deletedAt: null },
          },
          select: { profileId: true, locationId: true },
        });
        if (scopes.length === 0) {
          return { items: [], total: 0, page, limit };
        }
        const profileIds = Array.from(new Set(scopes.map((s) => s.profileId)));
        where.profileId = query.profileId
          ? profileIds.includes(query.profileId)
            ? query.profileId
            : '__none__'
          : { in: profileIds };
      }
    }

    if (query.search && query.search.trim().length > 0) {
      const term = query.search.trim();
      where.OR = [
        { profile: { name: { contains: term, mode: 'insensitive' } } },
        {
          buyerOrganization: {
            name: { contains: term, mode: 'insensitive' },
          },
        },
        { order: { orderNumber: { contains: term, mode: 'insensitive' } } },
        { rfq: { title: { contains: term, mode: 'insensitive' } } },
      ];
    }

    const [items, total] = await Promise.all([
      this.prisma.vendorConversation.findMany({
        where,
        orderBy: [{ lastMessageAt: 'desc' }, { createdAt: 'desc' }],
        skip,
        take: limit,
        include: {
          buyerOrganization: { select: { id: true, name: true } },
          vendorAccount: {
            select: { id: true, organizationId: true },
          },
          profile: {
            select: { id: true, name: true, slug: true },
          },
          order: {
            select: { id: true, orderNumber: true, status: true },
          },
          rfq: {
            select: { id: true, rfqNumber: true, title: true, status: true },
          },
          messages: {
            orderBy: { createdAt: 'desc' },
            take: 1,
            select: {
              id: true,
              body: true,
              senderUserId: true,
              senderOrganizationId: true,
              createdAt: true,
              _count: { select: { attachments: true } },
            },
          },
          readStates: {
            where: { userId: user.id },
            take: 1,
          },
        },
      }),
      this.prisma.vendorConversation.count({ where }),
    ]);

    const enriched = await Promise.all(
      items.map(async (conv) => {
        const readState = conv.readStates[0];
        const unreadCount = await this.prisma.vendorMessage.count({
          where: {
            conversationId: conv.id,
            senderUserId: { not: user.id },
            ...(readState
              ? { createdAt: { gt: readState.lastReadAt } }
              : {}),
          },
        });
        return {
          ...conv,
          lastMessage: conv.messages[0] ?? null,
          unreadCount,
        };
      }),
    );

    return { items: enriched, total, page, limit };
  }

  async getConversation(user: AuthenticatedOrgUser, conversationId: string) {
    await this.accessService.assertCanAccessConversation(conversationId, user);

    const conversation = await this.prisma.vendorConversation.findUnique({
      where: { id: conversationId },
      include: {
        buyerOrganization: { select: { id: true, name: true } },
        vendorAccount: {
          select: { id: true, organizationId: true },
        },
        profile: { select: { id: true, name: true, slug: true } },
        order: { select: { id: true, orderNumber: true, status: true } },
        rfq: {
          select: { id: true, rfqNumber: true, title: true, status: true },
        },
        participants: {
          where: { removedAt: null },
          include: {
            user: {
              select: {
                id: true,
                firstName: true,
                lastName: true,
                email: true,
              },
            },
          },
        },
        readStates: {
          where: { userId: user.id },
          take: 1,
        },
      },
    });

    if (!conversation) {
      throw new NotFoundException('Vendor conversation not found.');
    }

    return conversation;
  }

  async listMessages(
    user: AuthenticatedOrgUser,
    conversationId: string,
    query: ListVendorMessagesQueryDto,
  ) {
    await this.accessService.assertCanAccessConversation(conversationId, user);
    const limit = query.limit ?? 50;

    const messages = await this.prisma.vendorMessage.findMany({
      where: { conversationId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      include: {
        senderUser: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
        attachments: {
          select: {
            id: true,
            fileName: true,
            mimeType: true,
            sizeBytes: true,
            createdAt: true,
          },
        },
      },
    });

    const hasMore = messages.length > limit;
    const sliced = hasMore ? messages.slice(0, limit) : messages;
    const nextCursor = hasMore ? sliced[sliced.length - 1].id : null;

    return {
      items: sliced.reverse(),
      nextCursor,
      hasMore,
    };
  }

  async sendMessage(
    user: AuthenticatedOrgUser,
    conversationId: string,
    dto: SendVendorMessageDto,
    files: Express.Multer.File[] = [],
  ) {
    const conversation = await this.accessService.assertCanAccessConversation(
      conversationId,
      user,
    );

    if (conversation.status === 'ARCHIVED') {
      throw new BadRequestException(
        'Cannot send messages to an archived conversation.',
      );
    }

    const trimmedBody = (dto.body ?? '').trim();
    if (!trimmedBody && files.length === 0) {
      throw new BadRequestException(
        'Message must include text or at least one attachment.',
      );
    }

    if (files.length > MAX_MESSAGE_ATTACHMENTS) {
      throw new BadRequestException(
        `At most ${MAX_MESSAGE_ATTACHMENTS} attachments are allowed per message.`,
      );
    }

    for (const file of files) {
      if (file.size <= 0 || file.size > MAX_ATTACHMENT_BYTES) {
        throw new BadRequestException(
          'Each attachment must be between 1 byte and 10 MB.',
        );
      }
    }

    const messageId = randomUUID();
    const uploadedAttachments: Array<{
      fileName: string;
      storageKey: string;
      mimeType: string;
      sizeBytes: number;
    }> = [];

    try {
      for (const file of files) {
        const uploaded = await this.storageService.uploadVendorMessageAttachment(
          conversationId,
          messageId,
          file,
        );
        uploadedAttachments.push({
          fileName: file.originalname || 'attachment',
          storageKey: uploaded.key,
          mimeType: uploaded.mimeType,
          sizeBytes: uploaded.sizeBytes,
        });
      }

      const now = new Date();
      const orgId = user.organizationId!;

      const created = await this.prisma.$transaction(async (tx) => {
        const msg = await tx.vendorMessage.create({
          data: {
            id: messageId,
            conversationId,
            senderUserId: user.id,
            senderOrganizationId: orgId,
            body: trimmedBody,
            attachments: uploadedAttachments.length
              ? { create: uploadedAttachments }
              : undefined,
          },
          include: {
            senderUser: {
              select: { id: true, firstName: true, lastName: true, email: true },
            },
            attachments: {
              select: {
                id: true,
                fileName: true,
                mimeType: true,
                sizeBytes: true,
                createdAt: true,
              },
            },
          },
        });

        await tx.vendorConversation.update({
          where: { id: conversationId },
          data: { lastMessageAt: now },
        });

        await tx.vendorConversationParticipant.upsert({
          where: {
            conversationId_userId: {
              conversationId,
              userId: user.id,
            },
          },
          create: {
            conversationId,
            userId: user.id,
            organizationId: orgId,
          },
          update: {
            removedAt: null,
          },
        });

        await tx.vendorMessageReadState.upsert({
          where: {
            conversationId_userId: {
              conversationId,
              userId: user.id,
            },
          },
          create: {
            conversationId,
            userId: user.id,
            lastReadMessageId: msg.id,
            lastReadAt: now,
          },
          update: {
            lastReadMessageId: msg.id,
            lastReadAt: now,
          },
        });

        return msg;
      });

      const targetOrgId =
        conversation.callerSide === 'BUYER'
          ? conversation.vendorAccount.organizationId
          : conversation.buyerOrganizationId;
      const actionUrl =
        conversation.callerSide === 'BUYER'
          ? `/portal/vendor/messages?conversationId=${conversationId}`
          : `/portal/procurement/messages?conversationId=${conversationId}`;

      await this.notificationsService.notifyOrganizationAdmins({
        organizationId: targetOrgId,
        type: 'VENDOR_MESSAGE_RECEIVED',
        title: 'New B2B vendor message',
        body:
          trimmedBody.length > 0
            ? trimmedBody.slice(0, 140)
            : `Sent ${uploadedAttachments.length} attachment(s).`,
        actionUrl,
        metadata: {
          conversationId,
          messageId: created.id,
          contextType: conversation.contextType,
        },
        idempotencyPrefix: `vendor_msg:${created.id}`,
      });

      return created;
    } catch (error) {
      await Promise.allSettled(
        uploadedAttachments.map((a) =>
          this.storageService.deleteObjectByKey(a.storageKey),
        ),
      );
      throw error;
    }
  }

  async getAttachmentDownloadUrl(
    user: AuthenticatedOrgUser,
    conversationId: string,
    attachmentId: string,
  ) {
    await this.accessService.assertCanAccessConversation(conversationId, user);

    const attachment = await this.prisma.vendorMessageAttachment.findFirst({
      where: {
        id: attachmentId,
        message: { conversationId },
      },
      select: {
        id: true,
        fileName: true,
        storageKey: true,
        mimeType: true,
        sizeBytes: true,
      },
    });

    if (!attachment) {
      throw new NotFoundException('Message attachment not found.');
    }

    const downloadUrl = await this.storageService.getSignedDownloadUrl(
      attachment.storageKey,
      900,
    );

    return {
      id: attachment.id,
      fileName: attachment.fileName,
      mimeType: attachment.mimeType,
      sizeBytes: attachment.sizeBytes,
      downloadUrl,
      expiresInSeconds: 900,
    };
  }

  async markAsRead(
    user: AuthenticatedOrgUser,
    conversationId: string,
    dto: MarkConversationReadDto,
  ) {
    await this.accessService.assertCanAccessConversation(conversationId, user);

    let lastReadMessageId = dto.lastReadMessageId ?? null;
    if (lastReadMessageId) {
      const msg = await this.prisma.vendorMessage.findFirst({
        where: { id: lastReadMessageId, conversationId },
        select: { id: true },
      });
      if (!msg) {
        throw new BadRequestException(
          'lastReadMessageId does not belong to this conversation.',
        );
      }
    } else {
      const latest = await this.prisma.vendorMessage.findFirst({
        where: { conversationId },
        orderBy: { createdAt: 'desc' },
        select: { id: true },
      });
      lastReadMessageId = latest?.id ?? null;
    }

    const now = new Date();
    return this.prisma.vendorMessageReadState.upsert({
      where: {
        conversationId_userId: {
          conversationId,
          userId: user.id,
        },
      },
      create: {
        conversationId,
        userId: user.id,
        lastReadMessageId,
        lastReadAt: now,
      },
      update: {
        lastReadMessageId,
        lastReadAt: now,
      },
    });
  }

  async addParticipant(
    user: AuthenticatedOrgUser,
    conversationId: string,
    dto: AddConversationParticipantDto,
  ) {
    await this.accessService.assertCanManageParticipants(conversationId, user);
    const orgId = user.organizationId!;

    const staff = await this.prisma.orgStaff.findFirst({
      where: {
        userId: dto.userId,
        organizationId: orgId,
        deletedAt: null,
      },
      select: { id: true, userId: true },
    });
    if (!staff) {
      throw new BadRequestException(
        'Target user must be an active staff member of your organization.',
      );
    }

    return this.prisma.$transaction(async (tx) => {
      const participant = await tx.vendorConversationParticipant.upsert({
        where: {
          conversationId_userId: {
            conversationId,
            userId: dto.userId,
          },
        },
        create: {
          conversationId,
          userId: dto.userId,
          organizationId: orgId,
        },
        update: {
          removedAt: null,
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: user.id,
          actorType: 'USER',
          action: 'VENDOR_CONVERSATION_PARTICIPANT_ADDED',
          resourceType: 'VendorConversation',
          resourceId: conversationId,
          changes: { organizationId: orgId, targetUserId: dto.userId },
        },
      });

      return participant;
    });
  }

  async removeParticipant(
    user: AuthenticatedOrgUser,
    conversationId: string,
    targetUserId: string,
  ) {
    await this.accessService.assertCanManageParticipants(conversationId, user);
    const orgId = user.organizationId!;

    const participant =
      await this.prisma.vendorConversationParticipant.findUnique({
        where: {
          conversationId_userId: {
            conversationId,
            userId: targetUserId,
          },
        },
      });

    if (!participant) {
      throw new NotFoundException('Conversation participant not found.');
    }
    if (participant.organizationId !== orgId) {
      throw new ForbiddenException(
        'Cannot remove participants from the counterparty organization.',
      );
    }

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.vendorConversationParticipant.update({
        where: { id: participant.id },
        data: { removedAt: new Date() },
      });

      await tx.auditLog.create({
        data: {
          actorId: user.id,
          actorType: 'USER',
          action: 'VENDOR_CONVERSATION_PARTICIPANT_REMOVED',
          resourceType: 'VendorConversation',
          resourceId: conversationId,
          changes: { organizationId: orgId, targetUserId },
        },
      });

      return updated;
    });
  }

  async archiveConversation(
    user: AuthenticatedOrgUser,
    conversationId: string,
  ) {
    await this.accessService.assertCanManageParticipants(conversationId, user);

    return this.prisma.$transaction(async (tx) => {
      const archived = await tx.vendorConversation.update({
        where: { id: conversationId },
        data: {
          status: 'ARCHIVED',
          archivedAt: new Date(),
          archivedByUserId: user.id,
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: user.id,
          actorType: 'USER',
          action: 'VENDOR_CONVERSATION_ARCHIVED',
          resourceType: 'VendorConversation',
          resourceId: conversationId,
          changes: { organizationId: user.organizationId! },
        },
      });

      return archived;
    });
  }
}
