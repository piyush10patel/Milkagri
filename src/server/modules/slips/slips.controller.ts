import type { Request, Response, NextFunction } from 'express';
import { AppError } from '../../lib/errors.js';
import { analyzeSlipImages, getCloudOcrStatus, sanitizeFarmerNames, type DigitCorrection, type SlipNumerals } from './cloudVisionProvider.js';
import { getRecentDigitCorrections } from '../milk-collections/milk-collections.service.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Digits people corrected on this village's earlier slips; none if unknown or the lookup fails. */
async function correctionsFor(villageId: unknown): Promise<DigitCorrection[]> {
  if (typeof villageId !== 'string' || !UUID.test(villageId)) return [];
  try {
    return await getRecentDigitCorrections(villageId);
  } catch {
    return [];
  }
}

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

    const corrections = await correctionsFor(req.body?.villageId);
    const result = await analyzeSlipImages(
      uploads.map((file) => ({ buffer: file.buffer, mimeType: file.mimetype })),
      { farmerNames, numerals, corrections },
    );
    res.json(result);
  } catch (err) {
    next(err);
  }
}
