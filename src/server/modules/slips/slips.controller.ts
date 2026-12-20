import type { Request, Response, NextFunction } from 'express';
import { AppError } from '../../lib/errors.js';
import { getCloudVisionProvider, isCloudVisionConfigured } from './cloudVisionProvider.js';

export async function enhance(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!isCloudVisionConfigured()) {
      next(new AppError('Cloud OCR is not configured on this server.', 503, 'CLOUD_OCR_UNAVAILABLE'));
      return;
    }

    if (!req.file) {
      next(new AppError('An image file is required.', 400, 'VALIDATION_ERROR'));
      return;
    }

    const provider = getCloudVisionProvider();
    const result = await provider.analyzeSlipRow(req.file.buffer);
    res.json(result);
  } catch (err) {
    next(err);
  }
}
