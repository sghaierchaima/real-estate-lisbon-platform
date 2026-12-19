import { BadRequestException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { NeighborhoodsService } from './neighborhoods.service';

describe('NeighborhoodsService deterministic ranking', () => {
  const sample = {
    zone: 'Lisbon',
    pricePerSqm: 3000,
    avgPrice: 300000,
    rentYield: 5,
    growthPercent: 9,
    schoolsScore: 5,
    transportScore: 5,
    amenitiesScore: 5,
    safetyScore: 4.8,
    tags: ['transport'],
  };
  const rows = [
    { ...sample, name: 'Benfica', aiScore: 92 },
    { ...sample, name: 'Amadora', aiScore: 45 },
    { ...sample, name: 'Cascais', avgPrice: 600000, aiScore: 99 },
  ];
  const findMany = jest.fn();
  const service = new NeighborhoodsService({
    neighborhood: { findMany },
  } as unknown as PrismaService);

  beforeEach(() => {
    findMany.mockReset();
    findMany.mockResolvedValue(rows);
  });

  it('returns the catalog without sorting by the model score', async () => {
    await service.findAll();
    expect(findMany).toHaveBeenCalledWith({ orderBy: { name: 'asc' } });
  });

  it('breaks ties alphabetically independent of the stored model score and row order', async () => {
    const first = await service.recommend({ profile: 'family', goal: 'live' });
    findMany.mockResolvedValue([...rows].reverse().map(r => ({ ...r, aiScore: 100 - r.aiScore })));
    const second = await service.recommend({ profile: 'family', goal: 'live' });
    expect(first.map(r => r.name)).toEqual(['Amadora', 'Benfica', 'Cascais']);
    expect(second.map(r => r.name)).toEqual(first.map(r => r.name));
  });

  it('filters by maximum budget and tag', async () => {
    const result = await service.recommend({ budgetMax: '400000', search: 'transport' });
    expect(result.map(r => r.name)).toEqual(['Amadora', 'Benfica']);
  });

  it('rejects invalid maximum budgets', async () => {
    await expect(service.recommend({ budgetMax: '-1' })).rejects.toThrow(BadRequestException);
    expect(findMany).not.toHaveBeenCalled();
  });
});
