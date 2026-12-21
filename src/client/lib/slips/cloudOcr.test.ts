import { describe, it, expect, vi } from 'vitest';

vi.mock('@/lib/api', () => ({ api: { get: vi.fn(), postForm: vi.fn() } }));

import { chooseFarmer, farmerHint, fixLookalikeDigits, isNoMilkRow } from './cloudOcr';
import type { FarmerRosterEntry } from './types';

function farmer(id: string, name: string, hindiName: string | null = null): FarmerRosterEntry {
  return { id, name_hi: name, hindiName, village: 'Anandpur', villageId: 'v1', aliases: [], isActive: true, updatedAt: '' };
}

const roster = [
  farmer('f1', 'Ramlal'),
  farmer('f2', 'Sunita Devi', 'सुनीता देवी'),
  farmer('f3', 'Mahesh'),
  farmer('f4', 'Ramesh'),
];

describe('farmerHint', () => {
  it('adds the Hindi name when known', () => {
    expect(farmerHint(roster[0])).toBe('Ramlal');
    expect(farmerHint(roster[1])).toBe('Sunita Devi (सुनीता देवी)');
  });
});

describe('chooseFarmer', () => {
  it('matches a Hindi slip name to an English farmer even without an AI pick', () => {
    expect(chooseFarmer({ name: 'रामलाल', match: '' }, roster, 'v1').farmer?.id).toBe('f1');
    expect(chooseFarmer({ name: 'महेश', match: '' }, roster, 'v1').farmer?.id).toBe('f3');
  });

  it('uses the AI pick, including one copied with its Hindi hint', () => {
    expect(chooseFarmer({ name: 'सुनीता', match: 'Sunita Devi (सुनीता देवी)' }, roster, 'v1').farmer?.id).toBe('f2');
    expect(chooseFarmer({ name: '???', match: 'Ramlal' }, roster, 'v1').farmer?.id).toBe('f1');
  });

  it('trusts a clear reading over a conflicting AI pick', () => {
    expect(chooseFarmer({ name: 'महेश', match: 'Ramesh' }, roster, 'v1').farmer?.id).toBe('f3');
  });

  it('ignores an AI pick that is not on the list and leaves unknown names unmatched', () => {
    const choice = chooseFarmer({ name: 'गोपाल', match: 'Gopal' }, roster, 'v1');
    expect(choice.farmer).toBeNull();
  });
});

describe('fixLookalikeDigits', () => {
  it('maps English lookalikes back to Hindi digits on a Hindi slip and flags the row', () => {
    expect(fixLookalikeDigits('9', 'hindi')).toEqual({ whole: '१', flags: ['english_digits_on_hindi_slip'] });
    expect(fixLookalikeDigits('8', 'hindi')).toEqual({ whole: '४', flags: ['english_digits_on_hindi_slip'] });
    expect(fixLookalikeDigits('19', 'hindi').whole).toBe('1१');
  });

  it('leaves Hindi digits, and English slips, alone', () => {
    expect(fixLookalikeDigits('१२', 'hindi')).toEqual({ whole: '१२', flags: [] });
    expect(fixLookalikeDigits('9', 'english')).toEqual({ whole: '9', flags: [] });
  });
});

describe('isNoMilkRow', () => {
  it('skips a clean zero row so it never blocks recording', () => {
    expect(isNoMilkRow(0, 0)).toBe(true);
  });

  it('keeps a zero that was flagged as doubtful for review', () => {
    expect(isNoMilkRow(0, 1)).toBe(false);
  });

  it('keeps rows with milk or an unreadable total', () => {
    expect(isNoMilkRow(2.5, 0)).toBe(false);
    expect(isNoMilkRow(null, 0)).toBe(false);
  });
});
