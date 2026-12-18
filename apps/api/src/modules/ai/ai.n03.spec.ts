
import { AiService } from './ai.service';

describe('N03 - Property search extraction validation', () => {
  let service: AiService;
  let fetchMock: jest.SpyInstance;
  const previousProvider = process.env.AI_EXTRACTION_PROVIDER;

  beforeEach(() => {
    process.env.AI_EXTRACTION_PROVIDER = 'ollama';
    service = new AiService();
    fetchMock = jest.spyOn(globalThis, 'fetch');
  });

  afterEach(() => {
    jest.restoreAllMocks();

    if (previousProvider === undefined) {
      delete process.env.AI_EXTRACTION_PROVIDER;
    } else {
      process.env.AI_EXTRACTION_PROVIDER = previousProvider;
    }
  });

  function mockExtraction(overrides: Record<string, unknown>) {
    const extraction = {
      location: 'Lisbon',
      minBudget: null,
      maxBudget: null,
      propertyType: 'apartment',
      bedrooms: '',
      bathrooms: '',
      minArea: null,
      maxArea: null,
      goal: 'buy',
      mustHave: [],
      ...overrides,
    };

    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({
        response: JSON.stringify(extraction),
      }),
    } as Response);
  }

  it('A - removes invented amenities and corrects the minimum surface', async () => {
    mockExtraction({
      location: 'Oeiras',
      propertyType: 'house',
      bedrooms: '3',
      minBudget: 300000,
      maxBudget: 550000,
      minArea: 110000,
      mustHave: ['Garden', 'Swimming pool'],
    });

    const result = await service.extractPropertySearch({
      searchText:
        'Maison à Oeiras, 3 chambres, entre 300 000 et 550 000 euros, au moins 110 m².',
    });

    expect(result).toMatchObject({
      location: 'Oeiras',
      propertyType: 'house',
      bedrooms: '3',
      minBudget: 300000,
      maxBudget: 550000,
      minArea: 110,
      mustHave: [],
    });
  });

  it('B - removes invented parking', async () => {
    mockExtraction({
      location: 'Porto',
      bedrooms: '2',
      maxBudget: 350000,
      mustHave: ['Parking'],
    });

    const result = await service.extractPropertySearch({
      searchText:
        'Appartement à Porto, au moins 2 chambres, budget maximum 350 000 euros.',
    });

    expect(result).toMatchObject({
      location: 'Porto',
      bedrooms: '2',
      minBudget: null,
      maxBudget: 350000,
      mustHave: [],
    });
  });

  it('C - preserves a valid search without inventing a budget or goal', async () => {
  mockExtraction({
    location: 'Cascais',
    propertyType: 'villa',
    bedrooms: '5',
    goal: 'invest',
  });

  const result = await service.extractPropertySearch({
    searchText: 'Villa à Cascais avec au moins 5 chambres.',
  });

  expect(result).toMatchObject({
    location: 'Cascais',
    propertyType: 'villa',
    bedrooms: '5',
    minBudget: null,
    maxBudget: null,
    mustHave: [],
    goal: 'buy',
  });
});

  it('D - rejects a search requiring clarification', async () => {
    await expect(
      service.extractPropertySearch({
        searchText:
          'Maison à Sintra ou Cascais, avec 3 ou 4 chambres.',
      }),
    ).rejects.toThrow('Please clarify');

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('E - rejects inconsistent budget limits', async () => {
    await expect(
      service.extractPropertySearch({
        searchText:
          'Appartement à Almada, minimum de 500 000 euros, maximum de 300 000 euros.',
      }),
    ).rejects.toThrow(
      'The minimum budget cannot be greater than the maximum budget.',
    );

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('F - rejects a non-property request', async () => {
    await expect(
      service.extractPropertySearch({
        searchText: 'Bonjour, merci pour votre aide.',
      }),
    ).rejects.toThrow('Please specify your property search criteria');

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('preserves an explicitly requested amenity', async () => {
    mockExtraction({
      mustHave: ['Balcony', 'Parking'],
    });

    const result = await service.extractPropertySearch({
      searchText: 'Appartement à Lisbonne avec balcon.',
    });

    expect(result.mustHave).toEqual(['Balcony']);
  });

  it('excludes an explicitly negated amenity', async () => {
    mockExtraction({
      mustHave: ['Parking'],
    });

    const result = await service.extractPropertySearch({
      searchText: 'Appartement à Lisbonne sans garage.',
    });

    expect(result.mustHave).not.toContain('Parking');
  });


  it('corrects an explicit maximum surface', async () => {
  mockExtraction({
    minArea: 50000,
    maxArea: 95000,
    minBudget: null,
    maxBudget: 95000,
  });

  const result = await service.extractPropertySearch({
    searchText: 'Appartement à Lisbonne, au maximum 95 m².',
  });

  expect(result).toMatchObject({
    minArea: null,
    maxArea: 95,
    minBudget: null,
    maxBudget: null,
  });
});

it('corrects an explicit surface range', async () => {
  mockExtraction({
    minArea: 90000,
    maxArea: 140000,
    minBudget: 90000,
maxBudget: 140000,
  });

  const result = await service.extractPropertySearch({
    searchText: 'Appartement à Lisbonne, entre 90 et 140 m².',
  });

  expect(result).toMatchObject({
    minArea: 90,
    maxArea: 140,
    minBudget: null,
    maxBudget: null,
  });
});
  it('preserves an explicit budget alongside a surface constraint', async () => {
    mockExtraction({
      minArea: 50000,
      maxArea: 95000,
      minBudget: null,
      maxBudget: 95000,
    });

    const result = await service.extractPropertySearch({
      searchText: 'Appartement à Lisbonne, budget maximum 250 000 euros, au maximum 95 m².',
    });

    expect(result).toMatchObject({
      minArea: null,
      maxArea: 95,
      minBudget: null,
      maxBudget: 250000,
    });
  });
  it.each([
    [
      'Appartement à Lisbonne pour un investissement locatif.',
      'invest',
    ],
    [
      "Appartement à Lisbonne pour m'installer au Portugal.",
      'relocate',
    ],
    [
      'Appartement à Lisbonne pour ma retraite.',
      'retire',
    ],
  ])('preserves explicit goal: %s', async (searchText, expectedGoal) => {
    mockExtraction({
      goal: 'buy',
    });

    const result = await service.extractPropertySearch({
      searchText,
    });

    expect(result.goal).toBe(expectedGoal);
  });
});
