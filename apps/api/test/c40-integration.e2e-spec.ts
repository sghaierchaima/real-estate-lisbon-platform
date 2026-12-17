import {
  INestApplication,
  ValidationPipe,
} from '@nestjs/common';

import { Test } from '@nestjs/testing';
import { ConfigModule } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';

import {
  Role,
  ProfessionalType,
  VerificationStatus,
} from '@prisma/client';

import request = require('supertest');

import {
  randomUUID,
  createHash,
} from 'crypto';

import * as bcrypt from 'bcrypt';

import { PrismaModule } from '../src/database/prisma.module';
import { PrismaService } from '../src/database/prisma.service';
import { AuthModule } from '../src/modules/auth/auth.module';
import { ChatModule } from '../src/modules/chat/chat.module';
import { CalculatorsModule } from '../src/modules/calculators/calculators.module';
import { validateEnv } from '../src/config/env.validation';

describe('C40 - Integration backend', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  let buyerA: any;
  let buyerB: any;
  let professional: any;
  let room: any;

  const runId = randomUUID();

  const password = 'C40TestPassword2026';
  const newPassword = 'C40NewPassword2026';

  const emailA = `c40-a-${runId}@example.com`;
  const emailB = `c40-b-${runId}@example.com`;
  const emailPro = `c40-pro-${runId}@example.com`;
  const emailReset = `c40-reset-${runId}@example.com`;

  jest.setTimeout(60000);

  // ==================================================
  // SECURITE DE L'ENVIRONNEMENT DE TEST
  // ==================================================

  beforeAll(async () => {
    const databaseUrl = process.env.DATABASE_URL;

    if (!databaseUrl) {
      throw new Error('DATABASE_URL missing');
    }

    const db = new URL(databaseUrl);

    if (
      process.env.NODE_ENV !== 'test' ||
      db.hostname !== '127.0.0.1' ||
      db.port !== '55440' ||
      db.pathname !== '/realestate_c40_test' ||
      db.username !== 'c40_test'
    ) {
      throw new Error(
        'STOP: isolated C40 database required',
      );
    }

    const moduleFixture = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          validate: validateEnv,
        }),

        PrismaModule,
        AuthModule,
        ChatModule,
        CalculatorsModule,
      ],
    }).compile();

    app = moduleFixture.createNestApplication();

    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: {
          enableImplicitConversion: true,
        },
      }),
    );

    await app.init();

    prisma = app.get(PrismaService);

    // Acheteur A
    const responseA = await request(app.getHttpServer())
      .post('/auth/register')
      .send({
        email: emailA,
        password,
        fullName: 'C40 Buyer A',
      })
      .expect(201);

    buyerA = responseA.body;

    // Acheteur B
    const responseB = await request(app.getHttpServer())
      .post('/auth/register')
      .send({
        email: emailB,
        password,
        fullName: 'C40 Buyer B',
      })
      .expect(201);

    buyerB = responseB.body;

    // Professionnel fictif
    professional = await prisma.user.create({
      data: {
        email: emailPro,
        fullName: 'C40 Professional',
        role: Role.PROFESSIONAL,
      },
    });

    const profile =
      await prisma.professionalProfile.create({
        data: {
          userId: professional.id,
          professionalType:
            ProfessionalType.MORTGAGE_BROKER,
          verificationStatus:
            VerificationStatus.ACTIVE,
          languages: ['French'],
        },
      });

    const match = await prisma.match.create({
      data: {
        buyerId: buyerA.user.id,
        professionalId: profile.id,
        score: 90,
      },
    });

    room = await prisma.chatRoom.create({
      data: {
        matchId: match.id,
        buyerId: buyerA.user.id,
        professionalId: professional.id,
      },
    });
  });

  // ==================================================
  // 1. INTEGRATION POSTGRESQL
  // ==================================================

  it('INT-DB-01 - Account persisted with hashed password', async () => {
    const storedUser = await prisma.user.findUnique({
      where: { email: emailA },
    });

    expect(storedUser).not.toBeNull();

    expect(storedUser?.id).toBe(buyerA.user.id);
    expect(storedUser?.role).toBe(Role.BUYER);
    expect(storedUser?.password).not.toBe(password);

    expect(
      await bcrypt.compare(
        password,
        storedUser!.password!,
      ),
    ).toBe(true);
  });

  it('INT-DB-02 - Profile update persists in PostgreSQL', async () => {
    await request(app.getHttpServer())
      .patch('/users/me')
      .set(
        'Authorization',
        `Bearer ${buyerA.accessToken}`,
      )
      .send({
        city: 'Lisbon',
        country: 'Portugal',
      })
      .expect(200);

    const storedUser = await prisma.user.findUnique({
      where: { id: buyerA.user.id },
    });

    expect(storedUser?.city).toBe('Lisbon');
    expect(storedUser?.country).toBe('Portugal');
  });

  it('INT-DB-03 - Duplicate email rejected by API', async () => {
    await request(app.getHttpServer())
      .post('/auth/register')
      .send({
        email: emailA,
        password,
        fullName: 'Duplicate account',
      })
      .expect(400);

    const count = await prisma.user.count({
      where: { email: emailA },
    });

    expect(count).toBe(1);
  });

  it('INT-DB-04 - PostgreSQL unique constraint', async () => {
    await expect(
      prisma.user.create({
        data: {
          email: emailA,
          fullName: 'Duplicate database account',
        },
      }),
    ).rejects.toMatchObject({
      code: 'P2002',
    });
  });

  // ==================================================
  // 2. AUTHENTIFICATION ET AUTORISATIONS
  // ==================================================

  it('INT-AUTH-01 - Valid JWT accepted', async () => {
    const response = await request(app.getHttpServer())
      .get('/auth/me')
      .set(
        'Authorization',
        `Bearer ${buyerA.accessToken}`,
      )
      .expect(200);

    expect(response.body.id).toBe(buyerA.user.id);
    expect(response.body.role).toBe('BUYER');
  });

  it('INT-AUTH-02 - Missing JWT rejected', async () => {
    await request(app.getHttpServer())
      .get('/auth/me')
      .expect(401);
  });

  it('INT-AUTH-03 - Invalid JWT rejected', async () => {
    await request(app.getHttpServer())
      .get('/auth/me')
      .set(
        'Authorization',
        'Bearer invalid-test-token',
      )
      .expect(401);
  });

  it('INT-AUTH-04 - Expired JWT rejected', async () => {
    const jwtService = app.get(JwtService);

    const token = jwtService.sign(
      {
        sub: buyerA.user.id,
        email: emailA,
        role: Role.BUYER,
        sessionVersion: 0,
      },
      { expiresIn: -1 },
    );

    await request(app.getHttpServer())
      .get('/auth/me')
      .set('Authorization', `Bearer ${token}`)
      .expect(401);
  });

  it('INT-AUTH-05 - Conversation participant authorized', async () => {
    const response = await request(app.getHttpServer())
      .get(`/chat/rooms/${room.id}`)
      .set(
        'Authorization',
        `Bearer ${buyerA.accessToken}`,
      )
      .expect(200);

    expect(response.body.id).toBe(room.id);
    expect(response.body.buyerId).toBe(
      buyerA.user.id,
    );
  });

  it('INT-AUTH-06 - Third-party conversation access forbidden', async () => {
    await request(app.getHttpServer())
      .get(`/chat/rooms/${room.id}`)
      .set(
        'Authorization',
        `Bearer ${buyerB.accessToken}`,
      )
      .expect(403);
  });

  it('INT-AUTH-07 - Buyer cannot access administrative user route', async () => {
    await request(app.getHttpServer())
      .get(`/users/${buyerB.user.id}`)
      .set(
        'Authorization',
        `Bearer ${buyerA.accessToken}`,
      )
      .expect(403);
  });

  it('INT-AUTH-08 - Password reset revokes previous session', async () => {
    const registration = await request(
      app.getHttpServer(),
    )
      .post('/auth/register')
      .send({
        email: emailReset,
        password,
        fullName: 'C40 Reset Account',
      })
      .expect(201);

    const userId = registration.body.user.id;
    const oldToken = registration.body.accessToken;

    const resetToken = randomUUID();

    const tokenHash = createHash('sha256')
      .update(resetToken)
      .digest('hex');

    // Jeton fictif prepare directement dans la base de test.
    await prisma.passwordResetToken.create({
      data: {
        userId,
        tokenHash,
        expiresAt: new Date(Date.now() + 900000),
      },
    });

    await request(app.getHttpServer())
      .get('/auth/me')
      .set('Authorization', `Bearer ${oldToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .post('/auth/reset-password')
      .send({
        token: resetToken,
        newPassword,
      })
      .expect(201);

    await request(app.getHttpServer())
      .get('/auth/me')
      .set('Authorization', `Bearer ${oldToken}`)
      .expect(401);

    const storedUser = await prisma.user.findUnique({
      where: { id: userId },
    });

    expect(storedUser?.sessionVersion).toBe(1);

    const login = await request(app.getHttpServer())
      .post('/auth/login')
      .send({
        email: emailReset,
        password: newPassword,
      })
      .expect(201);

    await request(app.getHttpServer())
      .get('/auth/me')
      .set(
        'Authorization',
        `Bearer ${login.body.accessToken}`,
      )
      .expect(200);
  });

  // ==================================================
  // 3. CALCULATEURS FINANCIERS
  // ==================================================

  it('INT-CALC-01 - Standard mortgage result', async () => {
    const response = await request(app.getHttpServer())
      .post('/calculators/mortgage')
      .send({
        propertyPrice: 240000,
        downPayment: 40000,
        interestRate: 3,
        loanTermYears: 25,
      })
      .expect(201);

    expect(response.body.loanAmount).toBe(200000);
    expect(response.body.monthlyPayment).toBe(948);
  });

  it('INT-CALC-02 - Negative property price rejected', async () => {
    await request(app.getHttpServer())
      .post('/calculators/mortgage')
      .send({
        propertyPrice: -240000,
        downPayment: 40000,
        interestRate: 3,
        loanTermYears: 25,
      })
      .expect(400);
  });

  it('INT-CALC-03 - Invalid down payment rejected', async () => {
    await request(app.getHttpServer())
      .post('/calculators/mortgage')
      .send({
        propertyPrice: 240000,
        downPayment: 240000,
        interestRate: 3,
        loanTermYears: 25,
      })
      .expect(400);
  });

  it('INT-CALC-04 - Zero interest mortgage boundary', async () => {
    const response = await request(app.getHttpServer())
      .post('/calculators/mortgage')
      .send({
        propertyPrice: 140000,
        downPayment: 20000,
        interestRate: 0,
        loanTermYears: 10,
      })
      .expect(201);

    expect(response.body.loanAmount).toBe(120000);
    expect(response.body.monthlyPayment).toBe(1000);
    expect(response.body.totalInterest).toBe(0);
  });

  it('INT-CALC-05 - Bank mortgage and LTV threshold', async () => {
    const response = await request(app.getHttpServer())
      .post('/calculators/mortgage/bank')
      .send({
        bank: 'SANTANDER',
        propertyPrice: 200000,
        appraisalValue: 200000,
        downPayment: 20000,
        loanTermYears: 30,
        purpose: 'PRIMARY_RESIDENCE',
      })
      .expect(201);

    expect(response.body.loanAmount).toBe(180000);
    expect(response.body.ltv).toBe(90);
    expect(response.body.ltvEligible).toBe(true);

    expect(
      response.body.initialMonthlyPayment,
    ).toBeCloseTo(739.61, 2);
  });

  it('INT-CALC-06 - LTV above authorized threshold', async () => {
    const response = await request(app.getHttpServer())
      .post('/calculators/mortgage/bank')
      .send({
        bank: 'SANTANDER',
        propertyPrice: 200000,
        appraisalValue: 200000,
        downPayment: 19600,
        loanTermYears: 30,
        purpose: 'PRIMARY_RESIDENCE',
      })
      .expect(201);

    expect(response.body.ltv).toBe(90.2);
    expect(response.body.ltvEligible).toBe(false);
  });

  // ==================================================
  // FERMETURE DE L'ENVIRONNEMENT
  // ==================================================

  afterAll(async () => {
    if (app) {
      await app.close();
    }

    if (prisma) {
      await prisma.$disconnect();
    }
  });
});