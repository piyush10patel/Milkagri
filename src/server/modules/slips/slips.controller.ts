import type { Request, Response, NextFunction } from 'express';
import { AppError } from '../../lib/errors.js';
import { analyzeSlipImages, getCloudOcrStatus, sanitizeFarmerNames, type SlipNumerals } from './cloudVisionProvider.js';

export function status(_req: Request, res: Response): void {
  res.json(getCloudOcrStatus());
}

export async function analyze(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const files = req.files as Record<string, Express.Multer.File[]> | undefined;
    const uploads = files?.images?.length ? files.images : (files?.image ?? []);
    if (uploads.length === 0) {
      next(new AppError('An image file is required.', 400, 'VALIDATION_ERROR'));
      return;
    }

    const numerals: SlipNumerals = req.body?.numerals === 'english' ? 'english' : 'hindi';

    let farmerNames: string[] = [];
    if (typeof req.body?.farmerNames === 'string') {
      try {
        farmerNames = sanitizeFarmerNames(JSON.parse(req.body.farmerNames));
      } catch {
        next(new AppError('farmerNames must be a JSON array of strings.', 400, 'VALIDATION_ERROR'));
        return;
      }
    }

    const result = await analyzeSlipImages(
      uploads.map((file) => ({ buffer: file.buffer, mimeType: file.mimetype })),
      { farmerNames, numerals },
    );
    res.json(result);
  } catch (err) {
    next(err);
  }
}
