import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { VendorOfferingMediaType } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { StorageService } from '../../properties/core/storage.service';
import { AuthenticatedOrgUser } from './vendor-onboarding.service';
import { VendorOfferingsService } from './vendor-offerings.service';

@Injectable()
export class VendorOfferingMediaService {
  private readonly logger = new Logger(VendorOfferingMediaService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly offeringsService: VendorOfferingsService,
  ) {}

  async uploadMedia(
    offeringId: string,
    user: AuthenticatedOrgUser,
    file: Express.Multer.File,
    type: VendorOfferingMediaType = VendorOfferingMediaType.IMAGE,
  ) {
    const { offering } = await this.offeringsService.assertOfferingAccess(
      offeringId,
      user,
    );

    const uploaded = await this.storage.uploadVendorOfferingMedia(
      offering.vendorAccountId,
      offeringId,
      file,
    );

    try {
      const agg = await this.prisma.vendorOfferingMedia.aggregate({
        where: { offeringId },
        _max: { displayOrder: true },
      });
      const nextOrder = (agg._max.displayOrder ?? 0) + 1;

      return await this.prisma.vendorOfferingMedia.create({
        data: {
          offeringId,
          url: uploaded.url,
          key: uploaded.key,
          mimeType: uploaded.mimeType,
          type,
          displayOrder: nextOrder,
        },
      });
    } catch (err) {
      await this.storage.deleteObjectByKey(uploaded.key).catch((cleanupErr) => {
        this.logger.error(
          `Failed to clean up orphaned R2 object ${uploaded.key}: ${cleanupErr?.message}`,
        );
      });
      throw err;
    }
  }

  async deleteMedia(
    offeringId: string,
    mediaId: string,
    user: AuthenticatedOrgUser,
  ) {
    await this.offeringsService.assertOfferingAccess(offeringId, user);

    const media = await this.prisma.vendorOfferingMedia.findFirst({
      where: { id: mediaId, offeringId },
    });
    if (!media) {
      throw new NotFoundException('Offering media not found.');
    }

    await this.storage.deleteObjectByKey(media.key).catch((err) => {
      this.logger.warn(
        `Failed to delete R2 object ${media.key}: ${err?.message}`,
      );
    });
    await this.prisma.vendorOfferingMedia.delete({ where: { id: mediaId } });

    return { success: true };
  }
}
