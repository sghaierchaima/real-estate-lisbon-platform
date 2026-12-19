import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import {
  compareNeighborhoods,
  mapRankingNeighborhood,
  type ProfileType,
  type GoalType,
} from './neighborhood-ranking';

@Injectable()
export class NeighborhoodsService {
  constructor(private readonly prisma: PrismaService) {}

  findAll() {
    return this.prisma.neighborhood.findMany({
      orderBy: { name: 'asc' },
    });
  }

  async findOne(id: string) {
    const neighborhood = await this.prisma.neighborhood.findUnique({
      where: { id },
    });

    if (!neighborhood) {
      throw new NotFoundException('Neighborhood not found');
    }

    return neighborhood;
  }

  async recommend(query: {
    budgetMax?: string;
    profile?: string;
    goal?: string;
    search?: string;
  }) {
    const budgetMax = query.budgetMax?.trim()
      ? Number(query.budgetMax)
      : undefined;
    if (budgetMax !== undefined && (!Number.isFinite(budgetMax) || budgetMax <= 0)) {
      throw new BadRequestException('Budget must be a positive amount.');
    }

    const profile: ProfileType =
      query.profile === 'family' || query.profile === 'investor' || query.profile === 'expat'
        ? query.profile
        : 'all';
    const goal: GoalType =
      query.goal === 'live' || query.goal === 'invest' || query.goal === 'retire'
        ? query.goal
        : 'all';

    const rows = await this.findAll();
    const entries = rows.map(row => ({ row, scoring: mapRankingNeighborhood(row) }));
    const marketAvg = entries.length
      ? entries.reduce((sum, item) => sum + item.scoring.pricePerSqm, 0) / entries.length
      : 0;
    const search = query.search?.trim().toLowerCase() || '';

    return entries
      .filter(({ row }) => budgetMax === undefined || (row.avgPrice !== null && row.avgPrice <= budgetMax))
      .filter(({ row }) => !search ||
        row.name.toLowerCase().includes(search) ||
        (row.zone || '').toLowerCase().includes(search) ||
        row.tags.some(tag => tag.toLowerCase().includes(search)))
      .sort((a, b) => compareNeighborhoods(a.scoring, b.scoring, profile, goal, marketAvg))
      .slice(0, 10)
      .map(({ row }) => row);
  }
}
