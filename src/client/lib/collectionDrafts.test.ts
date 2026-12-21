import { describe, expect, it } from 'vitest';
import { draftKey, parseQuantity, pendingChanges, pruneDrafts } from './collectionDrafts';

const DATE = '2026-12-21';
const rows = [
  { farmerId: 'f1', morningQuantity: 5, eveningQuantity: 0 },
  { farmerId: 'f2', morningQuantity: 0, eveningQuantity: 3.25 },
];

describe('parseQuantity', () => {
  it('reads litres, treating an empty box as no milk', () => {
    expect(parseQuantity('5')).toBe(5);
    expect(parseQuantity(' 5.25 ')).toBe(5.25);
    expect(parseQuantity('.5')).toBe(0.5);
    expect(parseQuantity('')).toBe(0);
  });

  it('rejects text that is not a usable quantity', () => {
    expect(parseQuantity('5a')).toBeNull();
    expect(parseQuantity('-2')).toBeNull();
    expect(parseQuantity('1.2345')).toBeNull();
    expect(parseQuantity('20000')).toBeNull();
  });
});

describe('pendingChanges', () => {
  it('lists only typed numbers that differ from what is saved', () => {
    const drafts = {
      [draftKey(DATE, 'f1', 'morning')]: '5.0', // same as saved
      [draftKey(DATE, 'f1', 'evening')]: '2',
      [draftKey(DATE, 'f2', 'evening')]: '', // cleared: removes the saved 3.25
      [draftKey('2026-12-20', 'f1', 'morning')]: '9', // another day
    };
    expect(pendingChanges(drafts, DATE, rows)).toEqual({
      changes: [
        { farmerId: 'f1', shift: 'evening', quantity: 2 },
        { farmerId: 'f2', shift: 'evening', quantity: 0 },
      ],
      invalid: [],
    });
  });

  it('reports boxes that need fixing', () => {
    const drafts = { [draftKey(DATE, 'f2', 'morning')]: 'abc' };
    expect(pendingChanges(drafts, DATE, rows)).toEqual({ changes: [], invalid: [draftKey(DATE, 'f2', 'morning')] });
  });
});

describe('pruneDrafts', () => {
  it('drops drafts that now match the saved numbers and keeps the rest', () => {
    const drafts = {
      [draftKey(DATE, 'f1', 'morning')]: '5',
      [draftKey(DATE, 'f1', 'evening')]: '2',
      [draftKey('2026-12-20', 'f1', 'morning')]: '5',
    };
    expect(pruneDrafts(drafts, DATE, rows)).toEqual({
      [draftKey(DATE, 'f1', 'evening')]: '2',
      [draftKey('2026-12-20', 'f1', 'morning')]: '5',
    });
  });

  it('returns the same object when nothing changed, so React does not re-render', () => {
    const drafts = { [draftKey(DATE, 'f1', 'evening')]: '2' };
    expect(pruneDrafts(drafts, DATE, rows)).toBe(drafts);
  });
});
