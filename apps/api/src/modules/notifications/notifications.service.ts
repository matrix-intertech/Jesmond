import {
  Injectable,
  NotFoundException,
  BadRequestException,
  Logger,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import {
  NotificationChannel,
  NotificationCategory,
  DeliveryStatus,
  Prisma,
} from '@prisma/client';
import * as webpush from 'web-push';
import { ProcurementNotificationAccess } from './procurement-notification-access';
import { notificationBaseSql, notificationVisibilitySql } from './notification-visibility-sql';
import { ProcurementNotificationDiagnostics } from './procurement-notification-diagnostics';

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  private readonly procurementAccess: ProcurementNotificationAccess;
  private readonly procurementDiagnostics: ProcurementNotificationDiagnostics;
  constructor(private prisma: PrismaService) {
    this.procurementAccess = new ProcurementNotificationAccess(prisma);
    this.procurementDiagnostics = new ProcurementNotificationDiagnostics(prisma);
  }

  async getUserNotifications(
    userId: string,
    organizationId?: string,
    page: number = 1,
    limit: number = 20,
    unreadOnly: boolean = false,
  ) {
    const pageNum = Math.max(1, page);
    const limitNum = Math.min(50, Math.max(1, limit));
    const skip = (pageNum - 1) * limitNum;
    const where = Prisma.sql`${notificationBaseSql(userId, organizationId, unreadOnly)} AND ${notificationVisibilitySql()}`;
    const [pageIds, counts] = await Promise.all([
      this.prisma.$queryRaw<Array<{ id: string }>>`SELECT n.id FROM "Notification" n WHERE ${where} ORDER BY n."createdAt" DESC, n.id DESC OFFSET ${skip} LIMIT ${limitNum}`,
      this.prisma.$queryRaw<Array<{ total: bigint }>>`SELECT count(*) AS total FROM "Notification" n WHERE ${where}`,
    ]);
    const ids = pageIds.map((row) => row.id);
    const rows = ids.length ? await this.prisma.notification.findMany({
      where: { id: { in: ids }, recipientId: userId, deletedAt: null },
      include: { deliveries: { select: { channel: true, status: true, deliveredAt: true } } },
    }) : [];
    const byId = new Map(rows.map((row) => [row.id, row]));
    const data = ids.map((id) => byId.get(id)).filter((row): row is (typeof rows)[number] => Boolean(row));
    const total = Number(counts[0]?.total ?? 0);
    this.procurementDiagnostics.schedule(userId, organizationId);

    return {
      data,
      meta: {
        page: pageNum,
        limit: limitNum,
        total,
        totalPages: Math.ceil(total / limitNum),
      },
    };
  }

  async getUnreadCount(userId: string, organizationId?: string) {
    const where = Prisma.sql`${notificationBaseSql(userId, organizationId, true)} AND ${notificationVisibilitySql()}`;
    const rows = await this.prisma.$queryRaw<Array<{ count: bigint }>>`SELECT count(*) AS count FROM "Notification" n WHERE ${where}`;
    this.procurementDiagnostics.schedule(userId, organizationId);
    return { count: Number(rows[0]?.count ?? 0) };
  }

  async markAsRead(userId: string, notificationId: string) {
    const notification = await this.prisma.notification.findFirst({
      where: { id: notificationId, recipientId: userId, deletedAt: null },
    });

    if (!notification) {
      throw new NotFoundException('Notification not found');
    }
    if (!(await this.procurementAccess.canRead(notification))) {
      throw new NotFoundException('Notification not found');
    }

    return this.prisma.notification.update({
      where: { id: notificationId },
      data: { isRead: true, readAt: new Date() },
    });
  }

  async markAllAsRead(userId: string, organizationId?: string) {
    const where = Prisma.sql`${notificationBaseSql(userId, organizationId, true)} AND ${notificationVisibilitySql()}`;
    const markedCount = await this.prisma.$executeRaw`UPDATE "Notification" n SET "isRead" = true, "readAt" = now(), "updatedAt" = now() WHERE ${where}`;
    this.procurementDiagnostics.schedule(userId, organizationId);
    return { success: true, markedCount };
  }

  /**
   * Retrieves granular user notification preferences.
   * If none exist, seeds and returns defaults (enabled: true across all channels and categories).
   */
  async getPreferences(userId: string) {
    const existing = await this.prisma.notificationPreference.findMany({
      where: { userId },
    });

    const allCategories: NotificationCategory[] = [
      NotificationCategory.APPOINTMENT_TRANSACTIONAL,
      NotificationCategory.APPOINTMENT_REMINDERS,
      NotificationCategory.SYSTEM_SECURITY,
    ];
    const allChannels: NotificationChannel[] = [
      NotificationChannel.IN_APP,
      NotificationChannel.EMAIL,
    ];

    const preferences = [...existing];
    const missing: Array<{
      userId: string;
      category: NotificationCategory;
      channel: NotificationChannel;
      enabled: boolean;
    }> = [];

    for (const cat of allCategories) {
      for (const ch of allChannels) {
        const found = preferences.find(
          (p) => p.category === cat && p.channel === ch,
        );
        if (!found) {
          missing.push({
            userId,
            category: cat,
            channel: ch,
            enabled: true,
          });
        }
      }
    }

    if (missing.length > 0) {
      for (const m of missing) {
        const created = await this.prisma.notificationPreference.create({
          data: m,
        });
        preferences.push(created);
      }
    }

    return {
      preferences: preferences.map((p) => ({
        category: p.category,
        channel: p.channel,
        enabled: p.enabled,
      })),
    };
  }

  /**
   * Updates granular user notification preferences.
   * Rejects any attempt to disable SYSTEM_SECURITY.
   */
  async updatePreferences(
    userId: string,
    updates: Array<{
      category: NotificationCategory;
      channel: NotificationChannel;
      enabled: boolean;
    }>,
  ) {
    if (!Array.isArray(updates)) {
      throw new BadRequestException('Preferences payload must be an array');
    }

    // Validate that SYSTEM_SECURITY cannot be opted out
    for (const item of updates) {
      if (
        item.category === NotificationCategory.SYSTEM_SECURITY &&
        item.enabled === false
      ) {
        throw new BadRequestException(
          'System security notifications cannot be disabled',
        );
      }
    }

    for (const item of updates) {
      await this.prisma.notificationPreference.upsert({
        where: {
          userId_category_channel: {
            userId,
            category: item.category,
            channel: item.channel,
          },
        },
        create: {
          userId,
          category: item.category,
          channel: item.channel,
          enabled: item.enabled,
        },
        update: {
          enabled: item.enabled,
        },
      });
    }

    return this.getPreferences(userId);
  }

  async subscribePush(userId: string, payload: any) {
    const { endpoint, keys } = payload;

    return this.prisma.pushSubscription.upsert({
      where: { endpoint },
      create: {
        userId,
        endpoint,
        p256dh: keys.p256dh,
        auth: keys.auth,
      },
      update: {
        userId,
        p256dh: keys.p256dh,
        auth: keys.auth,
      },
    });
  }

  async unsubscribePush(userId: string, endpoint: string) {
    return this.prisma.pushSubscription.deleteMany({
      where: { userId, endpoint },
    });
  }

  async createNotification(payload: {
    recipientId: string;
    organizationId?: string;
    type: string;
    title: string;
    body: string;
    actionUrl?: string;
    metadata?: any;
    idempotencyKey?: string;
  }) {
    const notification = await this.prisma.notification.create({
      data: {
        recipientId: payload.recipientId,
        organizationId: payload.organizationId || null,
        type: payload.type,
        title: payload.title,
        body: payload.body,
        actionUrl: payload.actionUrl,
        metadata: payload.metadata,
        idempotencyKey: payload.idempotencyKey,
        deliveries: {
          create: {
            channel: NotificationChannel.IN_APP,
            status: DeliveryStatus.DELIVERED,
            recipientAddress: payload.recipientId,
            sentAt: new Date(),
            deliveredAt: new Date(),
          },
        },
      },
    });

    this.sendPushNotification(payload.recipientId, notification).catch(
      (err) => this.logger.warn(`Failed sending push: ${err.message}`),
    );

    return notification;
  }

  private async sendPushNotification(userId: string, notification: any) {
    try {
      const subscriptions = await this.prisma.pushSubscription.findMany({
        where: { userId },
      });
      if (subscriptions.length === 0) return;

      const vapidPublic = process.env.VAPID_PUBLIC_KEY;
      const vapidPrivate = process.env.VAPID_PRIVATE_KEY;
      const vapidSubject = process.env.VAPID_SUBJECT;

      if (!vapidPublic || !vapidPrivate || !vapidSubject) {
        return;
      }

      webpush.setVapidDetails(vapidSubject, vapidPublic, vapidPrivate);

      const sendPromises = subscriptions.map(async (sub) => {
        // Re-read persisted linkage and membership at provider handoff, including each retry/subscription.
        let current = notification;
        if (this.procurementAccess.isProcurement(notification.type)) {
          current = await this.prisma.notification.findFirst({ where: { id: notification.id, recipientId: userId, deletedAt: null } });
          if (!current || !(await this.procurementAccess.canRead(current))) {
            this.logger.log(`Push withheld for inaccessible notification ${notification.id}`);
            return;
          }
        }
        const payload = JSON.stringify({ title: current.title, body: current.body, actionUrl: current.actionUrl, notificationId: current.id, type: current.type });
        return webpush
          .sendNotification(
            {
              endpoint: sub.endpoint,
              keys: {
                p256dh: sub.p256dh,
                auth: sub.auth,
              },
            },
            payload,
          )
          .catch(async (error) => {
            if (error.statusCode === 410 || error.statusCode === 404) {
              await this.prisma.pushSubscription.delete({
                where: { id: sub.id },
              });
            } else {
              this.logger.warn(this.procurementAccess.isProcurement(current.type) ? `Push delivery failed for procurement notification ${current.id}.` : `Push notification failed: ${error.message}`);
            }
          });
      });

      const results = await Promise.allSettled(sendPromises);
      for (const result of results) {
        if (result.status === 'rejected') this.logger.warn(`Push handoff failed for notification ${notification.id}; authorization or delivery requires retry.`);
      }
    } catch (e: any) {
      this.logger.warn(this.procurementAccess.isProcurement(notification.type) ? `Push processing failed for procurement notification ${notification.id}.` : `Unexpected error in sendPushNotification: ${e.message}`);
    }
  }
}
