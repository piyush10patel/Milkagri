// Client for the optional AI (Groq) slip OCR. The model call and its API key
// live server-side only (see src/server/modules/slips) — this module never
// sees a credential.

import { api } from '@/lib/api';
import type { CloudOcrStatus, CloudSlipResult } from './types';

export function getCloudOcrStatus(): Promise<CloudOcrStatus> {
  return api.get<CloudOcrStatus>('/api/slips/cloud-status');
}

/** Sends the whole cropped slip photo to the server for AI transcription. Online only. */
export function analyzeSlipWithCloud(image: Blob): Promise<CloudSlipResult> {
  const formData = new FormData();
  formData.append('image', image, image.type === 'image/png' ? 'slip.png' : 'slip.jpg');
  return api.postForm<CloudSlipResult>('/api/slips/analyze', formData);
}
