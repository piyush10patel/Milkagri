import { describe, it, expect, afterEach } from 'vitest';
import { buildRequestBody, buildPrompt, failureMessage, normalizeModelRows, sanitizeFarmerNames } from './cloudVisionProvider.js';

describe('buildRequestBody', () => {
  afterEach(() => {
    delete process.env.TOGETHER_REASONING;
  });

  it('constrains output to the slip row schema with reasoning off by default', () => {
    const body = buildRequestBody('Qwen/Qwen3.5-9B', 'image/jpeg', 'AAAA');
    expect(body).toMatchObject({
      model: 'Qwen/Qwen3.5-9B',
      temperature: 0,
      reasoning: { enabled: false },
      response_format: { type: 'json_schema', json_schema: { name: 'slip_rows' } },
    });
    const schema = (body.response_format as { json_schema: { schema: { required: string[] } } }).json_schema.schema;
    expect(schema.required).toEqual(['rows']);
  });

  it('sends the image as a base64 data URL', () => {
    const body = buildRequestBody('Qwen/Qwen3.5-9B', 'image/png', 'AAAA') as {
      messages: Array<{ content: Array<{ type: string; image_url?: { url: string } }> }>;
    };
    expect(body.messages[0].content[1].image_url?.url).toBe('data:image/png;base64,AAAA');
  });

  it('leaves reasoning to the model when TOGETHER_REASONING is "default"', () => {
    process.env.TOGETHER_REASONING = 'default';
    expect(buildRequestBody('moonshotai/Kimi-K3', 'image/png', 'AAAA')).not.toHaveProperty('reasoning');
  });
});

describe('failureMessage', () => {
  it('explains the common Together AI failures', () => {
    expect(failureMessage(401)).toMatch(/TOGETHER_API_KEY/);
    expect(failureMessage(402)).toMatch(/out of credits/);
    expect(failureMessage(429)).toMatch(/rate limit/);
    expect(failureMessage(503)).toMatch(/busy/);
    expect(failureMessage(500)).toBe('AI OCR request failed (500).');
    expect(failureMessage(NaN)).toBe('AI OCR request failed.');
  });
});

describe('normalizeModelRows', () => {
  it('keeps the model\'s pick from the farmer list separately from the written name', () => {
    const rows = normalizeModelRows(JSON.stringify({ rows: [{ name: 'रामलाल', match: 'Ramlal', whole: '५', tally: '|' }] }));
    expect(rows).toEqual([{ name: 'रामलाल', match: 'Ramlal', whole: '५', tally: '|' }]);
  });

  it('ignores inline <think> reasoning before the JSON', () => {
    const rows = normalizeModelRows('<think>row {1} looks like...</think>\n{"rows":[{"name":"Ram","whole":"१","tally":""}]}');
    expect(rows).toEqual([{ name: 'Ram', match: '', whole: '१', tally: '' }]);
  });

  it('keeps well-formed rows as raw strings', () => {
    const rows = normalizeModelRows(JSON.stringify({ rows: [{ name: 'रामलाल', whole: '१२', tally: '||' }] }));
    expect(rows).toEqual([{ name: 'रामलाल', match: '', whole: '१२', tally: '||' }]);
  });

  it('keeps English names untouched', () => {
    const rows = normalizeModelRows('{"rows":[{"name":"Ramesh Kumar","whole":"7","tally":""}]}');
    expect(rows).toEqual([{ name: 'Ramesh Kumar', match: '', whole: '7', tally: '' }]);
  });

  it('converts numeric whole and a numeric tally count into strings', () => {
    const rows = normalizeModelRows('{"rows":[{"name":"A","whole":5,"tally":3}]}');
    expect(rows).toEqual([{ name: 'A', match: '', whole: '5', tally: '|||' }]);
  });

  it('extracts JSON wrapped in prose or code fences', () => {
    const rows = normalizeModelRows('Here you go:\n```json\n{"rows":[{"name":"B","whole":"2","tally":"|"}]}\n```');
    expect(rows).toEqual([{ name: 'B', match: '', whole: '2', tally: '|' }]);
  });

  it('drops malformed and fully empty rows', () => {
    const rows = normalizeModelRows('{"rows":[null,"x",{"name":"","whole":"","tally":""},{"name":"C"}]}');
    expect(rows).toEqual([{ name: 'C', match: '', whole: '', tally: '' }]);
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
    expect(prompt.trim().endsWith('{"rows":[{"name":"...","match":"...","whole":"...","tally":"..."}]}')).toBe(true);
  });

  it('asks for the name as written plus a separate pick from the list', () => {
    const prompt = buildPrompt(['Ramlal']);
    expect(prompt).toContain('"name": the farmer\'s name exactly as written');
    expect(prompt).toContain('"रामलाल" on the slip is "Ramlal" in the list');
    expect(buildPrompt([])).toContain('"match": always ""');
  });

  it('tells the model the slips use Hindi numerals and that १ is not 9', () => {
    const prompt = buildPrompt([]);
    expect(prompt).toContain('० १ २ ३ ४ ५ ६ ७ ८ ९');
    expect(prompt).toContain('ONE (१), not nine');
  });

  it('omits the farmer list when there are no names', () => {
    expect(buildPrompt([])).not.toContain('registered in this village');
  });

  it('puts the hints into the request sent to the AI', () => {
    const body = buildRequestBody('qwen/qwen3.8-27b', 'image/jpeg', 'AAAA', ['Mohan Lal']) as {
      messages: Array<{ content: Array<{ type: string; text?: string }> }>;
    };
    expect(body.messages[0].content[0].text).toContain('- Mohan Lal');
  });
});
