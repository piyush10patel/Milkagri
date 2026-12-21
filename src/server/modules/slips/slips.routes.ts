import { Router } from 'express';
import multer from 'multer';
import { authenticate } from '../../middleware/authenticate.js';
import { authorizeRoleOrPermission } from '../../middleware/authorize.js';
import { csrfProtection } from '../../middleware/csrf.js';
import * as controller from './slips.controller.js';
import { MAX_SLIP_PARTS } from './cloudVisionProvider.js';

const upload = multer({
  storage: multer.memoryStorage(),
  // Keep uploads small: vision providers cap image payloads and base64 inflates by ~33%. The
  // client sends cropped, cleaned-up grayscale JPEGs, normally a few hundred KB each.
  limits: { fileSize: 3 * 1024 * 1024, files: MAX_SLIP_PARTS },
  fileFilter: (_req, file, cb) => {
    cb(null, file.mimetype.startsWith('image/'));
  },
});

const router = Router();

router.use(authenticate);

// Same gating as the manual milk-collection entry form — delivery agents
// recording collections from slips need this regardless of their
// milk_collection permission grant.
const canUseSlipOcr = authorizeRoleOrPermission('delivery_agent', 'milk_collection');

router.get('/cloud-status', canUseSlipOcr, controller.status);

// "images": a tall slip cut into strips, top to bottom. "image": one whole slip (older clients).
router.post(
  '/analyze',
  canUseSlipOcr,
  csrfProtection,
  upload.fields([
    { name: 'images', maxCount: MAX_SLIP_PARTS },
    { name: 'image', maxCount: 1 },
  ]),
  controller.analyze,
);

export default router;
