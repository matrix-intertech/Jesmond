import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Query,
  Request,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import { VendorAccountGuard } from '../guards/vendor-account.guard';
import {
  RequireVendorPermission,
  VendorPermissionGuard,
} from '../guards/vendor-permission.guard';
import {
  AddConversationParticipantDto,
  CreateOrGetVendorConversationDto,
  ListVendorConversationsQueryDto,
  ListVendorMessagesQueryDto,
  MarkConversationReadDto,
  SendVendorMessageDto,
} from '../dto/vendor-messaging.dto';
import { VendorMessagingService } from '../services/vendor-messaging.service';
import { AuthenticatedOrgUser } from '../services/vendor-onboarding.service';

@ApiTags('Vendor Messaging')
@ApiBearerAuth()
@Controller('vendor/conversations')
@UseGuards(JwtAuthGuard, RolesGuard, VendorAccountGuard, VendorPermissionGuard)
@Roles(UserRole.ORG_STAFF, UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class VendorMessagingController {
  constructor(private readonly messagingService: VendorMessagingService) {}

  @Post()
  @RequireVendorPermission('vendor.messages.send')
  async createOrGet(
    @Request() req: { user: AuthenticatedOrgUser },
    @Body() dto: CreateOrGetVendorConversationDto,
  ) {
    return this.messagingService.createOrGetConversation(
      req.user,
      'VENDOR',
      dto,
    );
  }

  @Get()
  @RequireVendorPermission('vendor.messages.view')
  async list(
    @Request() req: { user: AuthenticatedOrgUser },
    @Query() query: ListVendorConversationsQueryDto,
  ) {
    return this.messagingService.listConversations(req.user, 'VENDOR', query);
  }

  @Get(':id')
  @RequireVendorPermission('vendor.messages.view')
  async getOne(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('id') id: string,
  ) {
    return this.messagingService.getConversation(req.user, id);
  }

  @Get(':id/messages')
  @RequireVendorPermission('vendor.messages.view')
  async listMessages(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('id') id: string,
    @Query() query: ListVendorMessagesQueryDto,
  ) {
    return this.messagingService.listMessages(req.user, id, query);
  }

  @Post(':id/messages')
  @RequireVendorPermission('vendor.messages.send')
  @UseInterceptors(
    FilesInterceptor('attachments', 5, {
      limits: { fileSize: 10 * 1024 * 1024 },
    }),
  )
  async sendMessage(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('id') id: string,
    @Body() dto: SendVendorMessageDto,
    @UploadedFiles() files?: Express.Multer.File[],
  ) {
    return this.messagingService.sendMessage(req.user, id, dto, files ?? []);
  }

  @Get(':id/attachments/:attachmentId/download')
  async downloadAttachment(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('id') id: string,
    @Param('attachmentId') attachmentId: string,
  ) {
    return this.messagingService.getAttachmentDownloadUrl(
      req.user,
      id,
      attachmentId,
    );
  }

  @Post(':id/read')
  async markRead(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('id') id: string,
    @Body() dto: MarkConversationReadDto,
  ) {
    return this.messagingService.markAsRead(req.user, id, dto);
  }

  @Post(':id/participants')
  async addParticipant(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('id') id: string,
    @Body() dto: AddConversationParticipantDto,
  ) {
    return this.messagingService.addParticipant(req.user, id, dto);
  }

  @Delete(':id/participants/:userId')
  async removeParticipant(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('id') id: string,
    @Param('userId') userId: string,
  ) {
    return this.messagingService.removeParticipant(req.user, id, userId);
  }

  @Post(':id/archive')
  async archive(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('id') id: string,
  ) {
    return this.messagingService.archiveConversation(req.user, id);
  }
}
