import { Test } from '@nestjs/testing';
import type { TestingModule } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { PrismaService } from './modules/prisma/prisma.service';

const { configureDisposableTestDatabase } = require('../scripts/disposable-test-database.cjs') as {
  configureDisposableTestDatabase: (
    env: NodeJS.ProcessEnv,
    options?: { allowLegacyMutation?: boolean },
  ) => unknown;
};

configureDisposableTestDatabase(process.env, { allowLegacyMutation: true });

// Load the database-backed application only after the disposable target guard passes.
const { AppModule } = require('./app.module') as typeof import('./app.module');
const { PrismaService } = require('./modules/prisma/prisma.service') as typeof import('./modules/prisma/prisma.service');

describe('API Tests', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api/v1');
    prisma = app.get(PrismaService);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('should withdraw app', async () => {
    const user = await prisma.user.findFirst({
      where: { email: 'student@jesmond.demo' },
    });
    if (!user) return console.log('no user');
    const resLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'student@jesmond.demo', password: 'Jesmond@Demo2026!' });

    const token = resLogin.body.accessToken || resLogin.body.access_token;
    expect(token).toBeDefined();

    let appRecord = await prisma.application.findFirst({
      where: { studentId: user.id, status: 'PENDING_REVIEW' },
    });
    if (!appRecord) {
      const roomType = await prisma.roomType.findFirst();
      appRecord = await prisma.application.create({
        data: {
          studentId: user.id,
          roomTypeId: roomType!.id,
          status: 'PENDING_REVIEW',
          moveInDate: new Date(),
          durationMonths: 12,
          lockedPrice: 10000,
        },
      });
    }

    const res = await request(app.getHttpServer())
      .post(`/api/v1/applications/${appRecord.id}/withdraw`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(201); // Created or 200 OK
  });
});
