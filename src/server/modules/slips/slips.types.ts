/**
 * One slip row as transcribed by the cloud model — raw strings only. The
 * model is told never to compute totals; the client runs the same
 * deterministic numeralParser over these strings as it does for offline OCR.
 */
export interface CloudSlipRow {
  /** The name exactly as written on the slip, in its original script. */
  name: string;
  /** The model's pick from the farmer list it was given, copied verbatim; "" if none. */
  match: string;
  whole: string;
  /** One "|" per quarter-litre tally stroke. */
  tally: string;
  /**
   * Set only when a second, independent reading of the quantity column
   * disagreed with this row: what that reading saw. The row needs a person
   * to look at the slip.
   */
  checkWhole?: string;
  checkTally?: string;
}

export interface CloudSlipResult {
  rows: CloudSlipRow[];
  model: string;
  latencyMs: number;
}

export interface CloudOcrStatus {
  configured: boolean;
  provider: 'together';
  model: string;
}
