import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';

/**
 * Sliding-window per-(organization, user) rate limiter for Buyer discovery endpoints
 * (120 requests per 60 seconds) with expired-key eviction.
 *
 * Deployment note: Uses process-local memory rather than Redis; in multi-replica
 * deployments each API instance enforces the 120 req/60s cap independently.
 */
@Injectable()
export class BuyerDiscoveryRateLimitGuard implements CanActivate {
  private readonly hits = new Map<string, number[]>();
  private readonly windowMs = 60_000;
  private readonly maxRequests = 120;
  private lastSweepAt = Date.now();

  private sweepExpired(cutoff: number): void {
    for (const [key, timestamps] of this.hits.entries()) {
      const valid = timestamps.filter((t) => t > cutoff);
      if (valid.length === 0) {
        this.hits.delete(key);
      } else {
        this.hits.set(key, valid);
      }
    }
  }

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<any>();
    const orgId = req?.user?.organizationId;
    const userId = req?.user?.id;
    const key =
      orgId && userId
        ? `${orgId}:${userId}`
        : userId || orgId || req?.ip || 'anonymous';

    const now = Date.now();
    const cutoff = now - this.windowMs;

    if (now - this.lastSweepAt >= this.windowMs || this.hits.size > 1000) {
      this.sweepExpired(cutoff);
      this.lastSweepAt = now;
    }

    const timestamps = (this.hits.get(key) ?? []).filter((t) => t > cutoff);

    if (timestamps.length >= this.maxRequests) {
      this.hits.set(key, timestamps);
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
