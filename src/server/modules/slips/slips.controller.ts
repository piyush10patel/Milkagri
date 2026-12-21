import type { Request, Response, NextFunction } from 'express';
import { AppError } from '../../lib/errors.js';
import { analyzeSlipImage, getCloudOcrStatus } from './cloudVisionProvider.js';

export function status(_req: Request, res: Response): void {
  res.json(getCloudOcrStatus());
}

export async function analyze(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!req.file) {
      next(new AppError('An image file is required.', 400, 'VALIDATION_ERROR'));
      return;
    }

    const result = await analyzeSlipImage(req.file.buffer, req.file.mimetype);
    res.json(result);
  } catch (err) {
    next(err);
  }
}
