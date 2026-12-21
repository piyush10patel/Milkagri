import { describe, it, expect, vi } from 'vitest';

vi.mock('tesseract.js', () => ({ createWorker: vi.fn() }));
vi.mock('@/lib/perfMonitor', () => ({ measureAsync: (_label: string, fn: () => unknown) => fn() }));

import { splitSlipLine } from './ocrService';

describe('splitSlipLine', () => {
  it('splits a Devanagari row', () => {
    expect(splitSlipLine('रामलाल १२ ||')).toEqual({ name: 'रामलाल', whole: '१२', tally: '||' });
  });

  it('splits an English-name row', () => {
    expect(splitSlipLine('Ramesh Kumar 7 |')).toEqual({ name: 'Ramesh Kumar', whole: '7', tally: '|' });
  });

  it('peels off a double danda (two strokes as OCR reads them) as tally, not as part of the name', () => {
    expect(splitSlipLine('Ramesh Kumar 7 ॥')).toEqual({ name: 'Ramesh Kumar', whole: '7', tally: '॥' });
  });

  it('handles a row with no tally marks', () => {
    expect(splitSlipLine('Mohan Lal 15')).toEqual({ name: 'Mohan Lal', whole: '15', tally: '' });
  });
});
