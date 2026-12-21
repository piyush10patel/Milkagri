/**
 * One slip row as transcribed by the cloud model — raw strings only. The
 * model is told never to compute totals; the client runs the same
 * deterministic numeralParser over these strings as it does for offline OCR.
 */
export interface CloudSlipRow {
  name: string;
  whole: string;
  /** One "|" per quarter-litre tally stroke. */
  tally: string;
}

export interface CloudSlipResult {
  rows: CloudSlipRow[];
  model: string;
  latencyMs: number;
}

export interface CloudOcrStatus {
  configured: boolean;
  provider: 'openrouter';
  model: string;
}
