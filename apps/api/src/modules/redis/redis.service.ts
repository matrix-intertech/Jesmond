import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import Redis from 'ioredis';

@Injectable()
export class RedisService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);
  private client: Redis | null = null;
  private isConnected = false;

  onModuleInit() {
    try {
      const host = process.env.REDIS_HOST || 'localhost';
      const port = parseInt(process.env.REDIS_PORT || '6379', 10);

      this.client = new Redis({
        host,
        port,
        maxRetriesPerRequest: 1,
        enableOfflineQueue: false,
        retryStrategy: (times) => {
          if (times > 3) {
            return null; // Stop retrying and remain in fallback mode
          }
          return Math.min(times * 200, 1000);
        },
      });

      this.client.on('connect', () => {
        this.isConnected = true;
        this.logger.log(`Connected to Redis at ${host}:${port}`);
      });

      this.client.on('error', (err) => {
        this.isConnected = false;
        this.logger.warn(
          `Redis connection unavailable: ${err.message}. Falling back to DB.`,
        );
      });
    } catch (e: any) {
      this.logger.warn(
        `Failed to initialize Redis client: ${e.message}. Operating in fallback mode.`,
      );
      this.isConnected = false;
    }
  }

  async get<T>(key: string): Promise<T | null> {
    if (!this.client || !this.isConnected) return null;
    try {
      const data = await this.client.get(key);
      if (!data) return null;
      return JSON.parse(data) as T;
    } catch (e: any) {
      this.logger.warn(`Redis get error for key ${key}: ${e.message}`);
      return null;
    }
  }

  /**
   * Atomically gets the value and deletes the key (GETDEL / burn-on-read).
   * Guaranteed single-use consumption for SSO authorization codes.
   */
  async getDel<T>(key: string): Promise<T | null> {
    if (!this.client || !this.isConnected) return null;
    try {
      let data: string | null = null;
      if (typeof (this.client as any).getdel === 'function') {
        data = await (this.client as any).getdel(key);
      } else {
        const lua = `local val = redis.call('get', KEYS[1]); if val then redis.call('del', KEYS[1]) end; return val`;
        data = (await this.client.eval(lua, 1, key)) as string | null;
      }
      if (!data) return null;
      return JSON.parse(data) as T;
    } catch (e: any) {
      // Fallback in case of version incompatibility or command error
      try {
        const lua = `local val = redis.call('get', KEYS[1]); if val then redis.call('del', KEYS[1]) end; return val`;
        const fallbackData = (await this.client.eval(lua, 1, key)) as string | null;
        if (!fallbackData) return null;
        return JSON.parse(fallbackData) as T;
      } catch (err: any) {
        this.logger.warn(`Redis getDel error for key ${key}: ${err.message}`);
        return null;
      }
    }
  }

  async set(key: string, value: any, ttlSeconds: number = 45): Promise<void> {
    if (!this.client || !this.isConnected) return;
    try {
      const serialized = JSON.stringify(value);
      await this.client.set(key, serialized, 'EX', ttlSeconds);
    } catch (e: any) {
      this.logger.warn(`Redis set error for key ${key}: ${e.message}`);
    }
  }

  async del(key: string): Promise<void> {
    if (!this.client || !this.isConnected) return;
    try {
      await this.client.del(key);
    } catch (e: any) {
      this.logger.warn(`Redis del error for key ${key}: ${e.message}`);
    }
  }

  async delPattern(pattern: string): Promise<void> {
    if (!this.client || !this.isConnected) return;
    try {
      const keys = await this.client.keys(pattern);
      if (keys && keys.length > 0) {
        await this.client.del(...keys);
      }
    } catch (e: any) {
      this.logger.warn(
        `Redis delPattern error for pattern ${pattern}: ${e.message}`,
      );
    }
  }

  async delByPattern(pattern: string): Promise<void> {
    return this.delPattern(pattern);
  }

  async onModuleDestroy() {
    if (this.client) {
      if (this.client.status !== 'ready') {
        this.client.disconnect();
        return;
      }
      try {
        await this.client.quit();
      } catch (error) {
        // The connection can close between the status check and QUIT.
        if (['end', 'close'].includes(this.client.status as string) ||
            (error instanceof Error && error.message.includes("Stream isn't writeable"))) {
          this.client.disconnect();
          return;
        }
        throw error;
      }
    }
  }
}
