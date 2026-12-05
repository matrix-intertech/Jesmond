import {
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import {
  Prisma,
  VendorAccount,
  VendorRelationship,
  VendorRelationshipStatus,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

export interface ProcurementEligibilityResult {
  relationship: VendorRelationship | null;
  usedFirstOrderAllowance: boolean;
}

@Injectable()
export class VendorFirstOrderAllowanceService {
  constructor(private readonly prisma: PrismaService) {}

  async checkEligibility(
    tx: Prisma.TransactionClient,
    params: {
      buyerOrganizationId: string;
      vendorAccount: Pick<
        VendorAccount,
        'id' | 'organizationId' | 'status' | 'allowFirstOrderWithoutRelationship'
      >;
      profileId: string;
      locationId?: string | null;
    },
  ): Promise<ProcurementEligibilityResult> {
    const activeRel = await tx.vendorRelationship.findFirst({
      where: {
        buyerOrganizationId: params.buyerOrganizationId,
        vendorAccountId: params.vendorAccount.id,
        status: VendorRelationshipStatus.ACTIVE,
      },
    });

    if (activeRel) {
      if (
        activeRel.allowedProfileIds.length > 0 &&
        !activeRel.allowedProfileIds.includes(params.profileId)
      ) {
        throw new ForbiddenException(
          'Your vendor relationship does not authorize orders for this vendor profile.',
        );
      }
      if (
        activeRel.allowedLocationIds.length > 0 &&
        (!params.locationId ||
          !activeRel.allowedLocationIds.includes(params.locationId))
      ) {
        throw new ForbiddenException(
          'Your vendor relationship does not authorize orders for this vendor location.',
        );
      }
      return {
        relationship: activeRel,
        usedFirstOrderAllowance: false,
      };
    }

    if (!params.vendorAccount.allowFirstOrderWithoutRelationship) {
      throw new ForbiddenException(
        'An active vendor relationship is required before placing orders with this vendor.',
      );
    }

    const existingAllowance = await tx.vendorFirstOrderAllowance.findUnique({
      where: {
        buyerOrganizationId_vendorAccountId: {
          buyerOrganizationId: params.buyerOrganizationId,
          vendorAccountId: params.vendorAccount.id,
        },
      },
    });

    if (existingAllowance && existingAllowance.consumedOrderId !== null) {
      throw new ForbiddenException(
        'First-order allowance has already been used. An active vendor relationship is required for further orders.',
      );
    }

    return {
      relationship: null,
      usedFirstOrderAllowance: true,
    };
  }

  async consumeOnAcceptance(
    tx: Prisma.TransactionClient,
    params: {
      buyerOrganizationId: string;
      vendorAccountId: string;
      orderId: string;
    },
  ) {
    await tx.vendorFirstOrderAllowance.upsert({
      where: {
        buyerOrganizationId_vendorAccountId: {
          buyerOrganizationId: params.buyerOrganizationId,
          vendorAccountId: params.vendorAccountId,
        },
      },
      create: {
        buyerOrganizationId: params.buyerOrganizationId,
        vendorAccountId: params.vendorAccountId,
      },
      update: {},
    });

    if (typeof (tx as any).$queryRaw === 'function') {
      const locked = await tx.$queryRaw<
        Array<{ id: string; consumedOrderId: string | null }>
      >`
        SELECT id, "consumedOrderId"
        FROM "VendorFirstOrderAllowance"
        WHERE "buyerOrganizationId" = ${params.buyerOrganizationId}
          AND "vendorAccountId" = ${params.vendorAccountId}
        FOR UPDATE
      `;
      if (locked[0] && locked[0].consumedOrderId !== null) {
        throw new ConflictException(
          'First-order allowance has already been consumed by another accepted order.',
        );
      }
    } else {
      const current = await tx.vendorFirstOrderAllowance.findUnique({
        where: {
          buyerOrganizationId_vendorAccountId: {
            buyerOrganizationId: params.buyerOrganizationId,
            vendorAccountId: params.vendorAccountId,
          },
        },
      });
      if (current && current.consumedOrderId !== null) {
        throw new ConflictException(
          'First-order allowance has already been consumed by another accepted order.',
        );
      }
    }

    return tx.vendorFirstOrderAllowance.update({
      where: {
        buyerOrganizationId_vendorAccountId: {
          buyerOrganizationId: params.buyerOrganizationId,
          vendorAccountId: params.vendorAccountId,
        },
      },
      data: {
        consumedOrderId: params.orderId,
        consumedAt: new Date(),
      },
    });
  }
}
