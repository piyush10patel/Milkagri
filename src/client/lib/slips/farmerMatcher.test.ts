import { describe, it, expect } from 'vitest';
import { levenshteinDistance, levenshteinSimilarity, tokenSimilarity, matchFarmer } from './farmerMatcher';
import type { FarmerRosterEntry } from './types';

function farmer(overrides: Partial<FarmerRosterEntry>): FarmerRosterEntry {
  return {
    id: 'f1',
    name_hi: 'राम कुमार',
    village: 'Anandpur',
    villageId: 'v1',
    aliases: [],
    isActive: true,
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

describe('levenshteinDistance', () => {
  it('is 0 for identical strings', () => {
    expect(levenshteinDistance('राम', 'राम')).toBe(0);
  });

  it('is the string length when one side is empty', () => {
    expect(levenshteinDistance('', 'राम')).toBe(3);
    expect(levenshteinDistance('राम', '')).toBe(3);
  });

  it('counts a single substitution as distance 1', () => {
    expect(levenshteinDistance('राम', 'रास')).toBe(1);
  });
});

describe('levenshteinSimilarity', () => {
  it('is 1 for an exact match', () => {
    expect(levenshteinSimilarity('राम कुमार', 'राम कुमार')).toBe(1);
  });

  it('is high but below 1 for a one-character OCR slip', () => {
    const score = levenshteinSimilarity('राम कुमार', 'राम कुमाप');
    expect(score).toBeGreaterThan(0.8);
    expect(score).toBeLessThan(1);
  });

  it('is low for an unrelated name', () => {
    const score = levenshteinSimilarity('राम कुमार', 'सुनीता देवी');
    expect(score).toBeLessThan(0.3);
  });
});

describe('tokenSimilarity', () => {
  it('scores full overlap as 1', () => {
    expect(tokenSimilarity('राम कुमार', 'राम कुमार')).toBe(1);
  });

  it('rewards partial word overlap even with extra/missing words', () => {
    const score = tokenSimilarity('राम कुमार शर्मा', 'राम कुमार');
    expect(score).toBeGreaterThan(0.5);
    expect(score).toBeLessThan(1);
  });

  it('is 0 when there is no shared word', () => {
    expect(tokenSimilarity('राम कुमार', 'सुनीता देवी')).toBe(0);
  });
});

describe('matchFarmer', () => {
  const roster: FarmerRosterEntry[] = [
    farmer({ id: 'f1', name_hi: 'राम कुमार', villageId: 'v1' }),
    farmer({ id: 'f2', name_hi: 'श्याम कुमार', villageId: 'v1' }),
    farmer({ id: 'f3', name_hi: 'सुनीता देवी', villageId: 'v1' }),
    farmer({ id: 'f4', name_hi: 'राम कुमार', villageId: 'v2', aliases: ['रामू'] }),
  ];

  it('ranks an exact match first with score 1', () => {
    const results = matchFarmer('राम कुमार', roster, { villageId: 'v1' });
    expect(results[0].farmer.id).toBe('f1');
    expect(results[0].score).toBe(1);
  });

  it('still finds a farmer through a one-character OCR misread', () => {
    const results = matchFarmer('राम कुमाप', roster, { villageId: 'v1' });
    expect(results[0].farmer.id).toBe('f1');
    expect(results[0].score).toBeGreaterThan(0.8);
  });

  it('scopes candidates to the given village', () => {
    const results = matchFarmer('राम कुमार', roster, { villageId: 'v2' });
    expect(results).toHaveLength(1);
    expect(results[0].farmer.id).toBe('f4');
  });

  it('matches on a registered alias', () => {
    const results = matchFarmer('रामू', roster, { villageId: 'v2' });
    expect(results[0].farmer.id).toBe('f4');
    expect(results[0].matchedOn).toBe('alias');
  });

  it('excludes candidates below the minimum score', () => {
    const results = matchFarmer('पूरी तरह अलग नाम', roster, { villageId: 'v1', minScore: 0.6 });
    expect(results).toHaveLength(0);
  });

  it('matches a Hindi slip name to a farmer saved in English', () => {
    const english = [farmer({ id: 'e1', name_hi: 'Ramlal' }), farmer({ id: 'e2', name_hi: 'Sunita Devi' })];
    const results = matchFarmer('रामलाल', english, { villageId: 'v1' });
    expect(results[0].farmer.id).toBe('e1');
    expect(results[0].score).toBe(1);
  });

  it('matches on a farmer\'s saved Hindi name', () => {
    const withHindi = [farmer({ id: 'h1', name_hi: 'Bhola', hindiName: 'भोला नाथ' })];
    const results = matchFarmer('भोला नाथ', withHindi, { villageId: 'v1' });
    expect(results[0].matchedOn).toBe('hindi_name');
    expect(results[0].score).toBe(1);
  });

  it('respects the result limit and keeps best-first order', () => {
    const results = matchFarmer('राम कुमार', roster, { limit: 2 });
    expect(results.length).toBeLessThanOrEqual(2);
    expect(results[0].score).toBeGreaterThanOrEqual(results[results.length - 1].score);
  });
});
