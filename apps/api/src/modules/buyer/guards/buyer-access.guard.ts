import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { BuyerAccessContext, BuyerAccessService } from '../services/buyer-access.service';

export const BUYER_PERMISSION_KEY = 'buyer:required_permission';
export const BUYER_ALLOW_INELIGIBLE_KEY = 'buyer:allow_ineligible';
export const BUYER_REQUIRE_VERIFIED_ORDER_KEY = 'buyer:require_verified_order';

export const RequireBuyerPermission = (permission: string) =>
  SetMetadata(BUYER_PERMISSION_KEY, permission);

export const AllowIneligibleBuyerRead = () =>
  SetMetadata(BUYER_ALLOW_INELIGIBLE_KEY, true);

export const RequireVerifiedBuyerOrder = () =>
  SetMetadata(BUYER_REQUIRE_VERIFIED_ORDER_KEY, true);

export interface BuyerRequest {
  user?: any;
  headers: Record<string, string | string[] | undefined>;
  query?: Record<string, any>;
  body?: Record<string, any>;
  buyerContext?: BuyerAccessContext;
}

@Injectable()
export class BuyerAccessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly buyerAccess: BuyerAccessService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<BuyerRequest>();
    const requiredPermission = this.reflector.getAllAndOverride<string>(
      BUYER_PERMISSION_KEY,
      [context.getHandler(), context.getClass()],
    );
    const allowIneligible = Boolean(
      this.reflector.getAllAndOverride<boolean>(BUYER_ALLOW_INELIGIBLE_KEY, [
        context.getHandler(),
        context.getClass(),
      ]),
    );
    const requireVerifiedOrder = Boolean(
      this.reflector.getAllAndOverride<boolean>(
        BUYER_REQUIRE_VERIFIED_ORDER_KEY,
        [context.getHandler(), context.getClass()],
      ),
    );

    const headerBranch = req.headers?.['x-branch-id'];
    if (Array.isArray(headerBranch)) {
      throw new ForbiddenException('Invalid X-Branch-Id header.');
    }

    const rawBranchId =
      typeof headerBranch === 'string' && headerBranch.trim()
        ? headerBranch.trim()
        : typeof req.query?.branchId === 'string' && req.query.branchId.trim()
          ? req.query.branchId.trim()
          : typeof req.body?.branchId === 'string' && req.body.branchId.trim()
            ? req.body.branchId.trim()
            : undefined;

    req.buyerContext = await this.buyerAccess.resolveBuyerContext(req.user, {
      requiredPermission,
      allowIneligible,
      requestedBranchId: rawBranchId,
    });

    if (requireVerifiedOrder && !req.buyerContext.eligibility.canPlaceVendorOrders) {
      throw new ForbiddenException(
        'Verified business status and buyer order permission are required for procurement transactions.',
      );
    }

    return true;
  }
}
