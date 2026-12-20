import {
  Lead,
  LeadStatus,
  MatchStatus,
  Prisma,
  ProfessionalType,
  Role,
  VerificationStatus,
} from '@prisma/client';

import { randomUUID } from 'crypto';

import { PrismaService } from '../src/database/prisma.service';
import { AutoMatchingService } from '../src/modules/matching/auto-matching.service';
import { MatchingEngineService } from '../src/modules/matching/matching-engine.service';
import { NotificationsService } from '../src/modules/notifications/notifications.service';

describe('C33 - Matching integration PostgreSQL', () => {
  let prisma: PrismaService;

  const engine = new MatchingEngineService();

  jest.setTimeout(60000);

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
      throw new Error('STOP: isolated test database required');
    }

    prisma = new PrismaService();
    await prisma.$connect();
  });

  async function withFixture(
    run: (
      tx: Prisma.TransactionClient,
      lead: Lead,
      service: AutoMatchingService,
    ) => Promise<void>,
  ) {
    const rollback = new Error('C33_TEST_ROLLBACK');

    try {
      await prisma.$transaction(
        async (tx) => {
          const existing = await tx.professionalProfile.count({
            where: {
              professionalType: ProfessionalType.HOME_INSPECTOR,
              verificationStatus: VerificationStatus.ACTIVE,
            },
          });

          if (existing !== 0) {
            throw new Error(
              'STOP: existing active inspectors in test database',
            );
          }

          const buyer = await tx.user.create({
            data: {
              email: `c33-${randomUUID()}@example.test`,
              fullName: 'C33 Test Buyer',
              role: Role.BUYER,
            },
          });

          const lead = await tx.lead.create({
            data: {
              userId: buyer.id,
              source: 'Home inspection',
              interest: 'Property inspection',
              location: 'Lisbon',
              mustHave: [],
            },
          });

          const testPrisma = tx as unknown as PrismaService;

          const service = new AutoMatchingService(
            testPrisma,
            engine,
            new NotificationsService(testPrisma),
          );

          await run(tx, lead, service);

          // Roll back all synthetic test data.
          throw rollback;
        },
        { timeout: 30000 },
      );
    } catch (error) {
      if (error !== rollback) {
        throw error;
      }
    }
  }

  async function addCandidate(
    tx: Prisma.TransactionClient,
    lead: Lead,
    label: string,
    options: {
      city?: string;
      rating?: number;
      completion?: number;
      clients?: number;
      featured?: boolean;
      status?: VerificationStatus;
      type?: ProfessionalType;
    } = {},
  ) {
    const user = await tx.user.create({
      data: {
        email: `c33-${lead.id}-${label}@example.test`,
        fullName: `C33 Professional ${label}`,
        role: Role.PROFESSIONAL,
        city: options.city ?? 'Lisbon',
        country: 'Portugal',
      },
    });

    return tx.professionalProfile.create({
      data: {
        id: `${lead.id}-${label}`,
        userId: user.id,
        professionalType:
          options.type ?? ProfessionalType.HOME_INSPECTOR,
        verificationStatus:
          options.status ?? VerificationStatus.ACTIVE,
        languages: ['English'],
        rating: options.rating ?? 4.8,
        profileCompletion: options.completion ?? 0,
        clientsCount: options.clients ?? 0,
        isFeatured: options.featured ?? false,
      },
      include: {
        user: true,
      },
    });
  }

  async function verifyNoMatch(
    tx: Prisma.TransactionClient,
    lead: Lead,
    service: AutoMatchingService,
    expectedReason: string,
  ) {
    const result = await service.matchLead(lead.id);

    expect(result.matched).toBe(false);
    expect(result.reason).toBe(expectedReason);
    expect(result.matches).toHaveLength(0);

    expect(
      await tx.match.count({
        where: { leadId: lead.id },
      }),
    ).toBe(0);

    const storedLead = await tx.lead.findUnique({
      where: { id: lead.id },
    });

    expect(storedLead?.status).toBe(LeadStatus.NEW);

    expect(
      await tx.notification.count({
        where: { userId: lead.userId! },
      }),
    ).toBe(0);

    console.log('Expected reason:', expectedReason);
    console.log('Persisted matches: 0');
  }

  // C33-01 and C33-02: ranking and deterministic tie.

  it.each([
    ['C33-01', 'D', 'C'],
    ['C33-02', 'C', 'D'],
  ])(
    '%s - Reference ranking with insertion order %s then %s',
    async (_testId, first, second) => {
      await withFixture(async (tx, lead, service) => {
        const a = await addCandidate(tx, lead, 'A', {
          completion: 90,
          clients: 100,
          featured: true,
        });

        const b = await addCandidate(tx, lead, 'B', {
          completion: 70,
        });

        const tiedFirst = await addCandidate(
          tx, lead, first,
        );

        const tiedSecond = await addCandidate(
          tx, lead, second,
        );

        const suspended = await addCandidate(
          tx, lead, 'G',
          {
            completion: 90,
            clients: 100,
            featured: true,
            status: VerificationStatus.SUSPENDED,
          },
        );

        const pending = await addCandidate(
          tx, lead, 'H',
          {
            completion: 90,
            clients: 100,
            featured: true,
            status: VerificationStatus.PENDING,
          },
        );

        const wrongType = await addCandidate(
          tx, lead, 'I',
          {
            type: ProfessionalType.MORTGAGE_BROKER,
          },
        );

        // Independent reference scores.
        const reference = [
          { profile: a, expected: 100 },
          { profile: b, expected: 90 },
          { profile: tiedFirst, expected: 85 },
          { profile: tiedSecond, expected: 85 },
          { profile: suspended, expected: 90 },
          { profile: pending, expected: 90 },
          { profile: wrongType, expected: 0 },
        ];

        for (const item of reference) {
          const score = engine.calculateDetailedScore(
            lead,
            item.profile,
          ).score;

          expect(score).toBe(item.expected);

          console.log(
            `${item.profile.user.fullName}: ` +
            `expected=${item.expected}, actual=${score}`,
          );
        }

        const result = await service.matchLead(lead.id);

        expect(result.matched).toBe(true);

        expect(
          result.matches.map((match) => ({
            id: match.professionalId,
            score: match.score,
          })),
        ).toEqual([
          { id: `${lead.id}-A`, score: 100 },
          { id: `${lead.id}-B`, score: 90 },
          { id: `${lead.id}-C`, score: 85 },
        ]);

        const stored = await tx.match.findMany({
          where: { leadId: lead.id },
          orderBy: [
            { score: 'desc' },
            { professionalId: 'asc' },
          ],
        });

        expect(stored).toHaveLength(3);

        expect(
          stored.map((match) => match.professionalId),
        ).toEqual([
          `${lead.id}-A`,
          `${lead.id}-B`,
          `${lead.id}-C`,
        ]);

        for (const match of stored) {
          expect(match.status).toBe(MatchStatus.ACTIVE);
          expect(match.buyerId).toBe(lead.userId);
        }

        const updatedLead = await tx.lead.findUnique({
          where: { id: lead.id },
        });

        expect(updatedLead?.status).toBe(
          LeadStatus.MATCHED,
        );

        console.log('Top 3: A=100, B=90, C=85');
        console.log('Persisted matches: 3');
        console.log('Ineligible professionals excluded');
      });
    },
  );

  // C33-03: exact threshold.

  it('C33-03 - Score 70 accepted and score 69 rejected', async () => {
    await withFixture(async (tx, lead, service) => {
      const e = await addCandidate(tx, lead, 'E', {
        city: 'Porto',
        rating: 4.8,
      });

      const f = await addCandidate(tx, lead, 'F', {
        city: 'Porto',
        rating: 4.5,
        completion: 1,
      });

      expect(
        engine.calculateDetailedScore(lead, e).score,
      ).toBe(70);

      expect(
        engine.calculateDetailedScore(lead, f).score,
      ).toBe(69);

      const result = await service.matchLead(lead.id);

      expect(result.matched).toBe(true);
      expect(result.matches).toHaveLength(1);

      expect(result.matches[0].professionalId).toBe(e.id);
      expect(result.matches[0].score).toBe(70);

      const stored = await tx.match.findMany({
        where: { leadId: lead.id },
      });

      expect(stored).toHaveLength(1);
      expect(stored[0].professionalId).toBe(e.id);

      console.log('Score 70: accepted');
      console.log('Score 69: rejected');
      console.log('Persisted matches: 1');
    });
  });

  // C33-04: no eligible professional.

  it('C33-04 - No eligible professional', async () => {
    await withFixture(async (tx, lead, service) => {
      await addCandidate(tx, lead, 'G', {
        status: VerificationStatus.SUSPENDED,
      });

      await addCandidate(tx, lead, 'H', {
        status: VerificationStatus.PENDING,
      });

      await addCandidate(tx, lead, 'I', {
        type: ProfessionalType.MORTGAGE_BROKER,
      });

      await addCandidate(tx, lead, 'J', {
        status: VerificationStatus.REJECTED,
      });

      await verifyNoMatch(
        tx,
        lead,
        service,
        'NO_ELIGIBLE_PROFESSIONAL',
      );
    });
  });

  // C33-05: eligible but below threshold.

  it('C33-05 - No candidate reaches the threshold', async () => {
    await withFixture(async (tx, lead, service) => {
      const f = await addCandidate(tx, lead, 'F', {
        city: 'Porto',
        rating: 4.5,
        completion: 1,
      });

      expect(
        engine.calculateDetailedScore(lead, f).score,
      ).toBe(69);

      await verifyNoMatch(
        tx,
        lead,
        service,
        'NO_CANDIDATE_ABOVE_THRESHOLD',
      );
    });
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.$disconnect();
    }
  });
});