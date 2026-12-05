import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  NotFoundException,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { VendorAccountStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

export const REQUIRE_APPROVED_VENDOR_KEY = 'requireApprovedVendor';
export const RequireApprovedVendor = () =>
  SetMetadata(REQUIRE_APPROVED_VENDOR_KEY, true);

export const ALLOW_DEACTIVATED_VENDOR_KEY = 'allowDeactivatedVendor';
export const AllowDeactivatedVendor = () =>
  SetMetadata(ALLOW_DEACTIVATED_VENDOR_KEY, true);

/**
 * Resolves the VendorAccount for the authenticated user's Organization context
 * (`req.user.organizationId`) and enforces vendor status checks.
 */
@Injectable()
export class VendorAccountGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const user = request.user;

    if (!user?.organizationId) {
      throw new ForbiddenException(
        'Authenticated organization context is required for vendor access.',
      );
    }

    const vendorAccount = await this.prisma.vendorAccount.findUnique({
      where: { organizationId: user.organizationId },
    });

    if (!vendorAccount) {
      throw new NotFoundException(
        'Vendor account not found for this organization.',
      );
    }

    const requireApproved = this.reflector.getAllAndOverride<boolean>(
      REQUIRE_APPROVED_VENDOR_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (
      requireApproved &&
      vendorAccount.status !== VendorAccountStatus.APPROVED
    ) {
      throw new ForbiddenException(
        `Vendor account must be APPROVED to access this feature (current status: ${vendorAccount.status}).`,
      );
    }

    if (
      vendorAccount.status === VendorAccountStatus.SUSPENDED &&
      request.method !== 'GET'
    ) {
      throw new ForbiddenException(
        'Vendor account is suspended and cannot perform modifications.',
      );
    }

    const allowDeactivated = this.reflector.getAllAndOverride<boolean>(
      ALLOW_DEACTIVATED_VENDOR_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (
      vendorAccount.status === VendorAccountStatus.DEACTIVATED &&
      request.method !== 'GET' &&
      !allowDeactivated
    ) {
      throw new ForbiddenException(
        'Vendor account is deactivated and cannot perform modifications until reactivated.',
      );
    }

    request.vendorAccount = vendorAccount;
    return true;
  }
}
