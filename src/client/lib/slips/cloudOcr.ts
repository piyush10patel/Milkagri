// Client for the optional "Enhance with Cloud Vision" upgrade. The actual
// vision-provider call and its API key live server-side only (see
// src/server/modules/slips) — this module never sees a credential.

import { api, type ApiError } from '@/lib/api';
import type { CloudOcrResult } from './types';

export class CloudOcrUnavailableError extends Error {}

/**
 * Sends a cropped row image to the backend for cloud-vision refinement.
 * Only meaningful when online — callers should gate this behind the
 * "Enhance with Cloud Vision" toggle and a connectivity check.
 */
export async function enhanceSlipRow(image: Blob): Promise<CloudOcrResult> {
  const formData = new FormData();
  formData.append('image', image, 'row.png');

  try {
    return await api.postForm<CloudOcrResult>('/api/slips/enhance', formData);
  } catch (err) {
    const apiErr = err as ApiError;
    if (apiErr.status === 503) {
      throw new CloudOcrUnavailableError('Cloud OCR is not configured on this server.');
    }
    throw err;
  }
}
