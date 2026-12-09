import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';

/**
 * Sliding-window per-organization/user rate limiter for Buyer discovery endpoints
 * (120 requests per 60 seconds).
 */
@Injectable()
export class BuyerDiscoveryRateLimitGuard implements CanActivate {
  private readonly hits = new Map<string, number[]>();
  private readonly windowMs = 60_000;
  private readonly maxRequests = 120;

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<any>();
    const key =
      req?.user?.organizationId ||
      req?.user?.id ||
      req?.ip ||
      'anonymous';

    const now = Date.now();
    const cutoff = now - this.windowMs;
    const timestamps = (this.hits.get(key) ?? []).filter((t) => t > cutoff);

    if (timestamps.length >= this.maxRequests) {
      throw new HttpException(
        'Too many supplier discovery requests. Please try again shortly.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    timestamps.push(now);
    this.hits.set(key, timestamps);
    return true;
  }
}
