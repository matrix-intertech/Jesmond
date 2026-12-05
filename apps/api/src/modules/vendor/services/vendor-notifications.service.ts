import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationsService } from '../../notifications/notifications.service';

@Injectable()
export class VendorNotificationsService {
  private readonly logger = new Logger(VendorNotificationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationsService: NotificationsService,
  ) {}

  async notifyOrganizationAdmins(params: {
    organizationId: string;
    type: string;
    title: string;
    body: string;
    actionUrl?: string;
    metadata?: Record<string, unknown>;
    idempotencyPrefix?: string;
  }) {
    try {
      const staffList = await this.prisma.orgStaff.findMany({
        where: {
          organizationId: params.organizationId,
          deletedAt: null,
        },
        include: {
          user: { select: { id: true, email: true, firstName: true } },
        },
        take: 10,
      });

      const recipients = staffList.filter(
        (s) =>
          s.role === 'ADMIN' ||
          s.permissions.includes('*') ||
          s.permissions.includes('vendor.admin') ||
          s.permissions.includes('vendor.*'),
      );
      const targets = recipients.length > 0 ? recipients : staffList.slice(0, 3);

      await Promise.allSettled(
        targets.map(async (staff) => {
          const idempotencyKey = params.idempotencyPrefix
            ? `${params.idempotencyPrefix}:${staff.user.id}`
            : undefined;
          await this.notificationsService.createNotification({
            recipientId: staff.user.id,
            organizationId: params.organizationId,
            type: params.type,
            title: params.title,
            body: params.body,
            actionUrl: params.actionUrl,
            metadata: params.metadata,
            idempotencyKey,
          });
        }),
      );
    } catch (err: any) {
      this.logger.warn(
        `Failed to dispatch vendor notifications for org ${params.organizationId}: ${err?.message}`,
      );
    }
  }
}
