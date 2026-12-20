/**
 * Pluggable cloud-vision provider for the "Enhance with Cloud Vision"
 * upgrade. No real vision API is wired up yet — no provider/credentials
 * were specified when this feature was built. This file is the single
 * seam to implement when one is chosen; nothing elsewhere in the request
 * path needs to change.
 *
 * Whatever provider is used, its API key belongs ONLY in a server-side env
 * var read here — never in client code or a response body.
 */

import type { CloudOcrResult } from './slips.types.js';

export interface CloudVisionProvider {
  analyzeSlipRow(image: Buffer): Promise<CloudOcrResult>;
}

/** True once a real provider has been configured (e.g. an API key env var is set). */
export function isCloudVisionConfigured(): boolean {
  return Boolean(process.env.CLOUD_VISION_API_KEY);
}

export function getCloudVisionProvider(): CloudVisionProvider {
  // TODO: wire up a real provider (e.g. Google Cloud Vision, Azure AI
  // Vision) once one is chosen. Read its key from process.env here.
  throw new Error('No cloud vision provider is configured.');
}
