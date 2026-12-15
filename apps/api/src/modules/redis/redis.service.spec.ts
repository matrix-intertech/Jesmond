import { Test, TestingModule } from '@nestjs/testing';
import { RedisService } from './redis.service';

describe('RedisService', () => {
  let service: RedisService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [RedisService],
    }).compile();

    service = module.get<RedisService>(RedisService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('should handle get gracefully when Redis client is disconnected', async () => {
    const val = await service.get('test-key');
    expect(val).toBeNull();
  });

  it('should handle set gracefully when Redis client is disconnected', async () => {
    await expect(service.set('test-key', { a: 1 })).resolves.not.toThrow();
  });

  it('should handle del and delPattern gracefully when Redis client is disconnected', async () => {
    await expect(service.del('test-key')).resolves.not.toThrow();
    await expect(service.delPattern('test-*')).resolves.not.toThrow();
  });

  it('disconnects an already closed client without sending QUIT', async () => {
    const client = { status: 'end', disconnect: jest.fn(), quit: jest.fn() };
    (service as any).client = client;
    await service.onModuleDestroy();
    expect(client.disconnect).toHaveBeenCalled();
    expect(client.quit).not.toHaveBeenCalled();
  });

  it('handles a closed stream race but propagates unrelated QUIT errors', async () => {
    const client = { status: 'ready', disconnect: jest.fn(), quit: jest.fn().mockRejectedValueOnce(new Error("Stream isn't writeable and enableOfflineQueue options is false")).mockRejectedValueOnce(new Error('unexpected failure')) };
    (service as any).client = client;
    await expect(service.onModuleDestroy()).resolves.toBeUndefined();
    expect(client.disconnect).toHaveBeenCalled();
    await expect(service.onModuleDestroy()).rejects.toThrow('unexpected failure');
  });
});
