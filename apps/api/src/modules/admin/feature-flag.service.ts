import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ActorType } from '@prisma/client';

@Injectable()
export class FeatureFlagService {
  constructor(private readonly prisma: PrismaService) {}

  async isEnabled(key: string): Promise<boolean> {
    const flag = await this.prisma.featureFlag.findUnique({
      where: { key },
    });
    // Default to false if missing, ensuring safety for payments
    return flag?.enabled || false;
  }

  async getFeatureState(key: string) {
    const enabled = await this.isEnabled(key);
    return { key, enabled };
  }

  async getAllFeatures() {
    const flags = await this.prisma.featureFlag.findMany({
      orderBy: { key: 'asc' },
    });
    const defaults = [
      { id: 'default-beta-mode', key: 'BETA_MODE' },
      {
        id: 'default-location-based-platform-enabled',
        key: 'LOCATION_BASED_PLATFORM_ENABLED',
      },
      {
        id: 'default-universities-enabled',
        key: 'UNIVERSITIES_ENABLED',
      },
    ];
    let added = false;
    for (const def of defaults) {
      if (!flags.some((flag) => flag.key === def.key)) {
        const now = new Date();
        flags.push({
          id: def.id,
          key: def.key,
          enabled: false,
          updatedBy: null,
          createdAt: now,
          updatedAt: now,
        });
        added = true;
      }
    }
    if (added) {
      flags.sort((a, b) => a.key.localeCompare(b.key));
    }
    return flags;
  }

  async setFeatureState(key: string, enabled: boolean, adminId: string) {
    if (
      (key === 'SUBSCRIPTION_CHECKOUT_ENABLED' ||
        key === 'SUBSCRIPTION_ENFORCEMENT_ENABLED') &&
      enabled
    ) {
      const subscriptionsEnabled = await this.isEnabled(
        'SUBSCRIPTIONS_ENABLED',
      );
      if (!subscriptionsEnabled) {
        throw new BadRequestException(
          `${key} cannot be enabled while SUBSCRIPTIONS_ENABLED is false`,
        );
      }
    }

    if (key === 'SUBSCRIPTIONS_ENABLED' && !enabled) {
      const [enforcementEnabled, checkoutEnabled] = await Promise.all([
        this.isEnabled('SUBSCRIPTION_ENFORCEMENT_ENABLED'),
        this.isEnabled('SUBSCRIPTION_CHECKOUT_ENABLED'),
      ]);
      if (enforcementEnabled || checkoutEnabled) {
        throw new BadRequestException(
          'Disable SUBSCRIPTION_ENFORCEMENT_ENABLED and SUBSCRIPTION_CHECKOUT_ENABLED before disabling SUBSCRIPTIONS_ENABLED',
        );
      }
    }

    try {
      const existing = await this.prisma.featureFlag.findUnique({
        where: { key },
      });
      const previousValue = existing?.enabled ?? false;
      const now = new Date();

      // We use upsert so it gets created if it doesn't exist
      const feature = await this.prisma.featureFlag.upsert({
        where: { key },
        create: { key, enabled, updatedBy: adminId },
        update: { enabled, updatedBy: adminId },
      });

      // Log in AuditLog with actor, timestamp, previous value and new value
      await this.prisma.auditLog.create({
        data: {
          actorId: adminId,
          actorType: ActorType.USER,
          action: 'feature.update',
          resourceType: 'FeatureFlag',
          resourceId: key,
          changes: {
            previousValue,
            newValue: enabled,
            enabled,
            updatedAt: now.toISOString(),
          },
        },
      });

      return { key, enabled: feature.enabled };
    } catch (error) {
      if (error instanceof BadRequestException) {
        throw error;
      }
      throw new InternalServerErrorException('Failed to update feature state');
    }
  }
}
