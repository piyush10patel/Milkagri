import { describe, it, expect, afterEach } from 'vitest';
import { buildGroqRequestBody, buildPrompt, normalizeModelRows, sanitizeFarmerNames } from './cloudVisionProvider.js';

describe('buildGroqRequestBody', () => {
  afterEach(() => {
    delete process.env.GROQ_REASONING_EFFORT;
  });

  it('hides reasoning for Qwen models so JSON mode is accepted', () => {
    const body = buildGroqRequestBody('qwen/qwen3.8-27b', 'image/jpeg', 'AAAA');
    expect(body).toMatchObject({ reasoning_format: 'hidden', reasoning_effort: 'none', response_format: { type: 'json_object' } });
  });

  it('honours a valid GROQ_REASONING_EFFORT and ignores an invalid one', () => {
    process.env.GROQ_REASONING_EFFORT = 'low';
    expect(buildGroqRequestBody('qwen/qwen3.8-27b', 'image/jpeg', 'AAAA').reasoning_effort).toBe('low');
    process.env.GROQ_REASONING_EFFORT = 'extreme';
    expect(buildGroqRequestBody('qwen/qwen3.8-27b', 'image/jpeg', 'AAAA').reasoning_effort).toBe('none');
  });

  it('sends no reasoning params to non-Qwen models', () => {
    const body = buildGroqRequestBody('meta-llama/llama-4-scout-17b-16e-instruct', 'image/png', 'AAAA');
    expect(body).not.toHaveProperty('reasoning_format');
    expect(body).not.toHaveProperty('reasoning_effort');
  });
});

describe('normalizeModelRows', () => {
  it('keeps well-formed rows as raw strings', () => {
    const rows = normalizeModelRows(JSON.stringify({ rows: [{ name: 'रामलाल', whole: '१२', tally: '||' }] }));
    expect(rows).toEqual([{ name: 'रामलाल', whole: '१२', tally: '||' }]);
  });

  it('keeps English names untouched', () => {
    const rows = normalizeModelRows('{"rows":[{"name":"Ramesh Kumar","whole":"7","tally":""}]}');
    expect(rows).toEqual([{ name: 'Ramesh Kumar', whole: '7', tally: '' }]);
  });

  it('converts numeric whole and a numeric tally count into strings', () => {
    const rows = normalizeModelRows('{"rows":[{"name":"A","whole":5,"tally":3}]}');
    expect(rows).toEqual([{ name: 'A', whole: '5', tally: '|||' }]);
  });

  it('extracts JSON wrapped in prose or code fences', () => {
    const rows = normalizeModelRows('Here you go:\n```json\n{"rows":[{"name":"B","whole":"2","tally":"|"}]}\n```');
    expect(rows).toEqual([{ name: 'B', whole: '2', tally: '|' }]);
  });

  it('drops malformed and fully empty rows', () => {
    const rows = normalizeModelRows('{"rows":[null,"x",{"name":"","whole":"","tally":""},{"name":"C"}]}');
    expect(rows).toEqual([{ name: 'C', whole: '', tally: '' }]);
  });

  it('returns no rows when the rows key is missing', () => {
    expect(normalizeModelRows('{"data":[]}')).toEqual([]);
  });

  it('throws a 502 on unparseable output', () => {
    expect(() => normalizeModelRows('not json at all')).toThrow(/unreadable/);
  });
});

describe('sanitizeFarmerNames', () => {
  it('trims, collapses line breaks and quotes, and dedupes', () => {
    expect(sanitizeFarmerNames(['  रामलाल ', 'Ramesh\nKumar', 'रामलाल', 'A"B'])).toEqual(['रामलाल', 'Ramesh Kumar', 'A B']);
  });

  it('ignores non-strings, empty names and non-array input', () => {
    expect(sanitizeFarmerNames(['', 5, null, 'Mohan'])).toEqual(['Mohan']);
    expect(sanitizeFarmerNames('Mohan')).toEqual([]);
  });

  it('caps name length and list size', () => {
    expect(sanitizeFarmerNames(['x'.repeat(200)])[0]).toHaveLength(80);
    expect(sanitizeFarmerNames(Array.from({ length: 1000 }, (_, i) => `F${i}`))).toHaveLength(400);
  });
});

describe('buildPrompt', () => {
  it('lists farmer names as hints when given', () => {
    const prompt = buildPrompt(['रामलाल', 'Ramesh Kumar']);
    expect(prompt).toContain('- रामलाल\n- Ramesh Kumar');
    expect(prompt.trim().endsWith('{"rows":[{"name":"...","whole":"...","tally":"..."}]}')).toBe(true);
  });

  it('tells the model the slips use Hindi numerals and that १ is not 9', () => {
    const prompt = buildPrompt([]);
    expect(prompt).toContain('० १ २ ३ ४ ५ ६ ७ ८ ९');
    expect(prompt).toContain('ONE (१), not nine');
  });

  it('omits the farmer list when there are no names', () => {
    expect(buildPrompt([])).not.toContain('registered in this village');
  });

  it('puts the hints into the request sent to Groq', () => {
    const body = buildGroqRequestBody('qwen/qwen3.8-27b', 'image/jpeg', 'AAAA', ['Mohan Lal']) as {
      messages: Array<{ content: Array<{ type: string; text?: string }> }>;
    };
    expect(body.messages[0].content[0].text).toContain('- Mohan Lal');
  });
});
