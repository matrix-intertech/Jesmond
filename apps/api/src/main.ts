import { NestFactory } from '@nestjs/core';
import type { Type } from '@nestjs/common';
import { AppModule } from './app.module';
import { notificationProcessMode } from './modules/notifications/notification-process-mode';
import helmet from 'helmet';
import { Logger } from 'nestjs-pino';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { ValidationPipe } from '@nestjs/common';
import rateLimit from 'express-rate-limit';
import { Request, Response, NextFunction } from 'express';

async function bootstrap() {
  const processMode = notificationProcessMode();
  if (processMode !== 'api') {
    let WorkerModule: Type<unknown>;
    if (processMode === 'general-worker') {
      WorkerModule = (
        await import('./modules/notifications/general-notification-worker.module.js')
      ).GeneralNotificationWorkerModule;
    } else if (processMode === 'appointment-worker') {
      WorkerModule = (
        await import('./modules/notifications/appointment-notification-worker.module.js')
      ).AppointmentNotificationWorkerModule;
    } else {
      WorkerModule = (
        await import('./modules/notifications/notification-worker.module.js')
      ).NotificationWorkerModule;
    }
    const worker = await NestFactory.createApplicationContext(
      WorkerModule,
    );
    worker.enableShutdownHooks();
    return;
  }

  const app = await NestFactory.create(AppModule, {
    bufferLogs: true,
    rawBody: true,
  });
  app.enableShutdownHooks();

  const expressApp = app.getHttpAdapter().getInstance();
  expressApp.set('trust proxy', 1);
  expressApp.set('etag', false);

  // 1. Request Logging via Pino
  app.useLogger(app.get(Logger));

  // 2. Request ID Middleware (Basic implementation for scaffolding)
  app.use((req: Request, res: Response, next: NextFunction) => {
    const requestId = req.headers['x-request-id'] || crypto.randomUUID();
    req.id = requestId;
    res.setHeader('X-Request-Id', requestId);
    next();
  });

  // 3. Security: Helmet
  app.use(helmet());

  // Support comma-separated list of allowed origins in CORS_ORIGIN
  const corsOriginEnv = process.env.CORS_ORIGIN || 'http://localhost:3000';
  const corsOrigins = corsOriginEnv
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  const allowedOrigins = [
    ...corsOrigins,
    'https://jesmond.com.au',
    'https://business.jesmond.com.au',
    'http://127.0.0.1:3000',
    'http://localhost:3000',
    'http://business.localhost:3000',
  ];
  app.enableCors({
    origin: (
      origin: string | undefined,
      callback: (err: Error | null, allow?: boolean) => void,
    ) => {
      if (!origin) return callback(null, true);
      if (
        allowedOrigins.includes(origin) ||
        /^https:\/\/[a-zA-Z0-9-]+\.jesmond\.com\.au$/.test(origin) ||
        /^http:\/\/[a-zA-Z0-9-]+\.localhost:3000$/.test(origin)
      ) {
        return callback(null, true);
      }
      return callback(null, false);
    },
    methods: 'GET,HEAD,PUT,PATCH,POST,DELETE,OPTIONS',
    credentials: true,
  });

  // 5. Security: Rate Limiting
  app.use(
    rateLimit({
      windowMs: 15 * 60 * 1000, // 15 minutes
      max: process.env.RATE_LIMIT_MAX
        ? parseInt(process.env.RATE_LIMIT_MAX, 10)
        : 1000, // limit each client IP
      standardHeaders: true,
      legacyHeaders: true,
      message: 'Too many requests, please try again later.',
    }),
  );

  // 6. Global Validation Pipe
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  // 7. Global Prefix
  app.setGlobalPrefix('api/v1');

  // 8. Swagger Configuration
  if (process.env.NODE_ENV !== 'production') {
    const config = new DocumentBuilder()
      .setTitle('Jesmond 2.0 API')
      .setDescription('The Jesmond Student Accommodation Platform API')
      .setVersion('1.0')
      .addBearerAuth()
      .build();
    const document = SwaggerModule.createDocument(app, config);
    SwaggerModule.setup('docs', app, document);
  }

  // 9. Start Server
  const port = process.env.PORT || 3001;
  await app.listen(port, '0.0.0.0');
  console.log(`🚀 Application is running on: http://localhost:${port}/api/v1`);
  console.log(
    `📚 Swagger documentation available at: http://localhost:${port}/docs`,
  );
}
bootstrap();
