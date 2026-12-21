import type { Request, Response, NextFunction } from 'express';
import { AppError } from '../../lib/errors.js';
import { analyzeSlipImage, getCloudOcrStatus, sanitizeFarmerNames } from './cloudVisionProvider.js';

export function status(_req: Request, res: Response): void {
  res.json(getCloudOcrStatus());
}

export async function analyze(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!req.file) {
      next(new AppError('An image file is required.', 400, 'VALIDATION_ERROR'));
      return;
    }

    let farmerNames: string[] = [];
    if (typeof req.body?.farmerNames === 'string') {
      try {
        farmerNames = sanitizeFarmerNames(JSON.parse(req.body.farmerNames));
      } catch {
        next(new AppError('farmerNames must be a JSON array of strings.', 400, 'VALIDATION_ERROR'));
        return;
      }
    }

    const result = await analyzeSlipImage(req.file.buffer, req.file.mimetype, farmerNames);
    res.json(result);
  } catch (err) {
    next(err);
  }
}
