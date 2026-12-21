import { describe, it, expect } from 'vitest';
import { containsDevanagari, devanagariToLatin, soundKey, soundSimilarity } from './phonetic';

describe('devanagariToLatin', () => {
  it.each([
    ['रामलाल', 'raamlaal'],
    ['राम', 'raam'],
    ['कमल', 'kamal'],
    ['सुनीता', 'suneetaa'],
    ['महेश', 'mahesh'],
    ['राजकुमार', 'raajkumaar'],
    ['कृष्ण', 'krishna'],
    ['धर्मेन्द्र', 'dharmendra'],
    ['शंभु', 'shanbhu'],
    ['गौरव', 'gaurav'],
  ])('%s → %s', (hindi, latin) => {
    expect(devanagariToLatin(hindi)).toBe(latin);
  });

  it('keeps word breaks and leaves English untouched', () => {
    expect(devanagariToLatin('राम कुमार')).toBe('raam kumaar');
    expect(devanagariToLatin('Ramlal')).toBe('Ramlal');
  });

  it('applies nukta sounds', () => {
    // Precomposed फ़ (U+095E) and फ + ़ (U+092B U+093C) read the same.
    expect(devanagariToLatin('\u095E\u093F\u0930\u094B\u095B')).toBe('firoz');
    expect(devanagariToLatin('\u092B\u093C\u093F\u0930\u094B\u091C\u093C')).toBe('firoz');
  });
});

describe('soundKey', () => {
  it('collapses common English spelling variants to the same key', () => {
    expect(soundKey('Raamlaal').joined).toBe(soundKey('Ramlal').joined);
    expect(soundKey('Ram Lal').joined).toBe(soundKey('Ramlal').joined);
    expect(soundKey('Suneeta').joined).toBe(soundKey('Sunita').joined);
    expect(soundKey('Wijay').joined).toBe(soundKey('Vijay').joined);
    expect(soundKey('Gourav').joined).toBe(soundKey('Gaurav').joined);
  });
});

describe('soundSimilarity', () => {
  it.each([
    ['रामलाल', 'Ramlal'],
    ['रामलाल', 'Ram Lal'],
    ['सुनीता', 'Sunita'],
    ['महेश', 'Mahesh'],
    ['राजकुमार', 'Rajkumar'],
    ['श्याम', 'Shyam'],
    ['कृष्ण', 'Krishna'],
    ['गौरव', 'Gourav'],
  ])('matches %s with %s exactly', (hindi, english) => {
    expect(soundSimilarity(hindi, english)).toBe(1);
  });

  it('matches a first name alone against a full name', () => {
    expect(soundSimilarity('रामलाल', 'Ramlal Yadav')).toBeGreaterThanOrEqual(0.6);
  });

  it('keeps different names apart', () => {
    expect(soundSimilarity('रामलाल', 'Sunita')).toBeLessThan(0.4);
    expect(soundSimilarity('महेश', 'Ramesh')).toBeLessThan(soundSimilarity('महेश', 'Mahesh'));
  });

  it('is 0 for empty input', () => {
    expect(soundSimilarity('', 'Ramlal')).toBe(0);
  });
});

describe('containsDevanagari', () => {
  it('detects Hindi script', () => {
    expect(containsDevanagari('रामलाल')).toBe(true);
    expect(containsDevanagari('Ramlal')).toBe(false);
  });
});
