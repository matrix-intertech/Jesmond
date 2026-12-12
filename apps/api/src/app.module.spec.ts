import { Writable } from 'stream';
import pino from 'pino';
import {
  createPinoHttpConfig,
  PINO_HTTP_REDACT_PATHS,
} from './app.module';

describe('AppModule Pino HTTP Redaction', () => {
  it('configures redaction for all sensitive HTTP headers and preserves dev pino-pretty transport', () => {
    const devConfig = createPinoHttpConfig('development');
    expect(devConfig.redact).toEqual({
      paths: [
        'req.headers.authorization',
        'req.headers.cookie',
        'req.headers["set-cookie"]',
        'req.headers["proxy-authorization"]',
        'req.headers["x-api-key"]',
        'res.headers["set-cookie"]',
      ],
      censor: '[REDACTED]',
    });
    expect(devConfig.transport).toEqual({
      target: 'pino-pretty',
      options: { singleLine: true },
    });

    const prodConfig = createPinoHttpConfig('production');
    expect(prodConfig.redact).toEqual(devConfig.redact);
    expect(prodConfig.transport).toBeUndefined();
  });

  it('redacts sensitive request and response headers while preserving non-sensitive headers in Pino output', () => {
    const chunks: string[] = [];
    const dest = new Writable({
      write(chunk, _encoding, callback) {
        chunks.push(chunk.toString());
        callback();
      },
    });

    const prodConfig = createPinoHttpConfig('production');
    const logger = pino(
      {
        redact: prodConfig.redact,
      },
      dest,
    );

    logger.info(
      {
        req: {
          headers: {
            authorization: 'Bearer super-secret-jwt',
            cookie: 'session=secret-cookie-value',
            'set-cookie': ['a=1; HttpOnly'],
            'proxy-authorization': 'Basic dXNlcjpwYXNz',
            'x-api-key': 'sk_live_12345',
            'content-type': 'application/json',
          },
        },
        res: {
          headers: {
            'set-cookie': ['sid=abc123; HttpOnly'],
            'content-type': 'application/json',
          },
        },
      },
      'request completed',
    );

    expect(chunks.length).toBeGreaterThan(0);
    const parsed = JSON.parse(chunks.join(''));

    expect(PINO_HTTP_REDACT_PATHS).toHaveLength(6);
    expect(parsed.req.headers.authorization).toBe('[REDACTED]');
    expect(parsed.req.headers.cookie).toBe('[REDACTED]');
    expect(parsed.req.headers['set-cookie']).toBe('[REDACTED]');
    expect(parsed.req.headers['proxy-authorization']).toBe('[REDACTED]');
    expect(parsed.req.headers['x-api-key']).toBe('[REDACTED]');
    expect(parsed.req.headers['content-type']).toBe('application/json');

    expect(parsed.res.headers['set-cookie']).toBe('[REDACTED]');
    expect(parsed.res.headers['content-type']).toBe('application/json');

    const rawOutput = chunks.join('');
    expect(rawOutput).not.toContain('super-secret-jwt');
    expect(rawOutput).not.toContain('secret-cookie-value');
    expect(rawOutput).not.toContain('sk_live_12345');
    expect(rawOutput).not.toContain('sid=abc123');
  });
});
