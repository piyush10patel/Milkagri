import { describe, it, expect } from 'vitest';
import {
  devanagariToArabic,
  parseWholeNumber,
  parseTallyMarks,
  computeTotal,
  parseSlipRow,
  TALLY_VALUES,
} from './numeralParser';

describe('devanagariToArabic', () => {
  it('converts each Devanagari digit 0-9 individually', () => {
    expect(devanagariToArabic('०')).toBe('0');
    expect(devanagariToArabic('१')).toBe('1');
    expect(devanagariToArabic('२')).toBe('2');
    expect(devanagariToArabic('३')).toBe('3');
    expect(devanagariToArabic('४')).toBe('4');
    expect(devanagariToArabic('५')).toBe('5');
    expect(devanagariToArabic('६')).toBe('6');
    expect(devanagariToArabic('७')).toBe('7');
    expect(devanagariToArabic('८')).toBe('8');
    expect(devanagariToArabic('९')).toBe('9');
  });

  it('converts multi-digit numbers', () => {
    expect(devanagariToArabic('१२')).toBe('12');
    expect(devanagariToArabic('१०७')).toBe('107');
    expect(devanagariToArabic('९९९')).toBe('999');
  });

  it('leaves non-Devanagari characters untouched', () => {
    expect(devanagariToArabic('12')).toBe('12');
    expect(devanagariToArabic('abc')).toBe('abc');
  });

  it('handles a mix of Devanagari and ASCII digits in one run', () => {
    expect(devanagariToArabic('1२3')).toBe('123');
  });
});

describe('parseWholeNumber', () => {
  it('parses a plain Devanagari number', () => {
    expect(parseWholeNumber('१२')).toEqual({ value: 12, flags: [] });
  });

  it('parses a plain ASCII number', () => {
    expect(parseWholeNumber('12')).toEqual({ value: 12, flags: [] });
  });

  it('treats an empty/blank field as zero', () => {
    expect(parseWholeNumber('')).toEqual({ value: 0, flags: [] });
    expect(parseWholeNumber('   ')).toEqual({ value: 0, flags: [] });
  });

  it('strips internal whitespace before validating', () => {
    expect(parseWholeNumber(' १ २ ')).toEqual({ value: 12, flags: [] });
  });

  it('flags non-numeric characters instead of guessing', () => {
    const result = parseWholeNumber('1२x');
    expect(result.value).toBeNull();
    expect(result.flags).toContain('non_numeric_whole');
  });

  it('flags stray punctuation', () => {
    const result = parseWholeNumber('१,२');
    expect(result.value).toBeNull();
    expect(result.flags).toContain('non_numeric_whole');
  });
});

describe('parseTallyMarks', () => {
  it('maps the four documented cases exactly', () => {
    expect(parseTallyMarks('').count).toBe(0);
    expect(parseTallyMarks('|').count).toBe(1);
    expect(parseTallyMarks('||').count).toBe(2);
    expect(parseTallyMarks('|||').count).toBe(3);
  });

  it('produces no flags for the four valid cases', () => {
    for (const raw of ['', '|', '||', '|||']) {
      expect(parseTallyMarks(raw).flags).toEqual([]);
    }
  });

  it('treats Devanagari double danda (॥) as two tally strokes', () => {
    expect(parseTallyMarks('॥')).toEqual({ count: 2, normalized: '||', flags: [] });
    expect(parseTallyMarks('॥|')).toEqual({ count: 3, normalized: '|||', flags: [] });
  });

  it('treats Devanagari danda (।) as a tally stroke, not an error', () => {
    expect(parseTallyMarks('।')).toEqual({ count: 1, normalized: '|', flags: [] });
    expect(parseTallyMarks('।।')).toEqual({ count: 2, normalized: '||', flags: [] });
  });

  it('treats a misread १ (Devanagari 1) in the tally column as a stroke', () => {
    expect(parseTallyMarks('१')).toEqual({ count: 1, normalized: '|', flags: [] });
    expect(parseTallyMarks('|१')).toEqual({ count: 2, normalized: '||', flags: [] });
  });

  it('handles a mix of | and false-positive characters in one run', () => {
    expect(parseTallyMarks('|।|')).toEqual({ count: 3, normalized: '|||', flags: [] });
  });

  it('flags more than three strokes for mandatory review, without discarding the count', () => {
    const result = parseTallyMarks('||||');
    expect(result.count).toBe(4);
    expect(result.flags).toContain('tally_overflow');
  });

  it('flags five strokes the same way', () => {
    const result = parseTallyMarks('|||||');
    expect(result.count).toBe(5);
    expect(result.flags).toContain('tally_overflow');
  });

  it('flags genuinely ambiguous characters (not a recognized false positive)', () => {
    const result = parseTallyMarks('|X|');
    expect(result.flags).toContain('ambiguous_tally_chars');
  });

  it('strips whitespace between strokes before counting', () => {
    expect(parseTallyMarks(' | | ')).toEqual({ count: 2, normalized: '||', flags: [] });
  });
});

describe('TALLY_VALUES lookup table', () => {
  it('matches the documented +0.00 / +0.25 / +0.50 / +0.75 progression', () => {
    expect(TALLY_VALUES[0]).toBe(0);
    expect(TALLY_VALUES[1]).toBe(0.25);
    expect(TALLY_VALUES[2]).toBe(0.5);
    expect(TALLY_VALUES[3]).toBe(0.75);
  });
});

describe('computeTotal', () => {
  it('computes whole + tallyCount * 0.25', () => {
    expect(computeTotal(7, 3)).toBe(7.75);
    expect(computeTotal(0, 0)).toBe(0);
    expect(computeTotal(12, 1)).toBe(12.25);
  });

  it('avoids binary floating-point drift', () => {
    // 0.1 + 0.2 !== 0.3 in raw IEEE-754 arithmetic; computeTotal must not
    // inherit that kind of error anywhere in its 0/.25/.5/.75 range.
    expect(computeTotal(10, 1)).toBe(10.25);
    expect(computeTotal(10, 2)).toBe(10.5);
    expect(computeTotal(10, 3)).toBe(10.75);
    expect(computeTotal(99, 3)).toBe(99.75);
  });

  it('still computes a value for an out-of-range tally count rather than throwing', () => {
    expect(computeTotal(5, 4)).toBe(6);
  });
});

describe('parseSlipRow', () => {
  it('combines whole + tally into a clean, review-free row', () => {
    const result = parseSlipRow('७', '|||');
    expect(result).toEqual({
      whole: 7,
      tallyCount: 3,
      tallyNormalized: '|||',
      total: 7.75,
      flags: [],
      needsReview: false,
    });
  });

  it('flags a row needing review when the whole number is non-numeric', () => {
    const result = parseSlipRow('७?', '||');
    expect(result.whole).toBeNull();
    expect(result.total).toBeNull();
    expect(result.needsReview).toBe(true);
    expect(result.flags).toContain('non_numeric_whole');
  });

  it('flags a row needing review when tallyCount exceeds 3, but still reports a total', () => {
    const result = parseSlipRow('५', '||||');
    expect(result.whole).toBe(5);
    expect(result.tallyCount).toBe(4);
    expect(result.total).toBe(6);
    expect(result.needsReview).toBe(true);
    expect(result.flags).toContain('tally_overflow');
  });

  it('carries both flags when whole and tally are both suspect', () => {
    const result = parseSlipRow('a', '|||||');
    expect(result.flags).toEqual(expect.arrayContaining(['non_numeric_whole', 'tally_overflow']));
  });
});
