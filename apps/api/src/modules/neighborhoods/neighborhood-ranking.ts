export type ProfileType = "all" | "family" | "investor" | "expat";
export type GoalType = "all" | "live" | "invest" | "retire";

type RankingNeighborhood = {
  name: string;
  pricePerSqm: number;
  rentYield: number;
  growth: number;
  scores: { schools: number; transport: number; amenities: number; safety: number };
};

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

function normalizeScore(value: number) {
  if (!Number.isFinite(value)) return 0;
  return clamp(value, 0, 5);
}

export function mapRankingNeighborhood(row: {
  name: string;
  pricePerSqm: number | null;
  rentYield: number | null;
  growthPercent: number | null;
  schoolsScore: number | null;
  transportScore: number | null;
  amenitiesScore: number | null;
  safetyScore: number | null;
}): RankingNeighborhood {
  return {
    name: row.name,
    pricePerSqm: Number(row.pricePerSqm || 0),
    rentYield: Number(row.rentYield || 0),
    growth: Number(row.growthPercent || 0),
    scores: {
      schools: normalizeScore(Number(row.schoolsScore || 0)),
      transport: normalizeScore(Number(row.transportScore || 0)),
      amenities: normalizeScore(Number(row.amenitiesScore || 0)),
      safety: normalizeScore(Number(row.safetyScore || 0)),
    },
  };
}

function computeAIScore(
  item: RankingNeighborhood,
  profile: ProfileType,
  goal: GoalType,
  marketAvg: number
) {
  const { schools, transport, amenities, safety } = item.scores;

  const lifestyleScore =
    (schools * 0.2 + transport * 0.25 + amenities * 0.25 + safety * 0.3) * 20;

  const priceScore =
    marketAvg > 0 && item.pricePerSqm > 0
      ? clamp((marketAvg / item.pricePerSqm) * 70, 35, 90)
      : 60;

  const yieldScore = clamp(item.rentYield * 16, 35, 85);
  const growthScore = clamp(item.growth * 5, 35, 90);

  let finalScore =
    lifestyleScore * 0.45 +
    priceScore * 0.2 +
    yieldScore * 0.15 +
    growthScore * 0.2;

  if (profile === "family") {
    finalScore =
      lifestyleScore * 0.6 +
      priceScore * 0.15 +
      yieldScore * 0.05 +
      growthScore * 0.2;
  }

  if (profile === "investor") {
    finalScore =
      lifestyleScore * 0.25 +
      priceScore * 0.25 +
      yieldScore * 0.25 +
      growthScore * 0.25;
  }

  if (profile === "expat") {
    finalScore =
      lifestyleScore * 0.55 +
      priceScore * 0.15 +
      yieldScore * 0.1 +
      growthScore * 0.2;
  }

  if (goal === "invest") {
    finalScore += item.rentYield >= 4.5 ? 5 : -4;
    finalScore += item.growth >= 10 ? 5 : -2;
  }

  if (goal === "live") {
    finalScore += safety >= 4.6 ? 4 : -3;
    finalScore += amenities >= 4.5 ? 3 : -2;
  }

  if (goal === "retire") {
    finalScore += safety >= 4.6 ? 5 : -4;
    finalScore -= item.growth > 14 ? 4 : 0;
  }

  if (marketAvg > 0 && item.pricePerSqm > marketAvg * 1.25) {
    finalScore -= 6;
  }

  if (marketAvg > 0 && item.pricePerSqm < marketAvg * 0.85 && item.growth >= 8) {
    finalScore += 5;
  }

  return clamp(Math.round(finalScore), 45, 92);
}

export function getDisplayScore(
  item: RankingNeighborhood,
  profile: ProfileType,
  goal: GoalType,
  marketAvg: number,
) {
  return computeAIScore(item, profile, goal, marketAvg);
}

export function compareNeighborhoods(
  a: RankingNeighborhood,
  b: RankingNeighborhood,
  profile: ProfileType,
  goal: GoalType,
  marketAvg: number,
) {
  const delta =
    getDisplayScore(b, profile, goal, marketAvg) -
    getDisplayScore(a, profile, goal, marketAvg);
  return delta || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
}
