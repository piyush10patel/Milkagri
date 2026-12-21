import { Router } from 'express';
import multer from 'multer';
import { authenticate } from '../../middleware/authenticate.js';
import { authorizeRoleOrPermission } from '../../middleware/authorize.js';
import { csrfProtection } from '../../middleware/csrf.js';
import * as controller from './slips.controller.js';

const upload = multer({
  storage: multer.memoryStorage(),
  // Keep uploads small: vision providers cap image payloads and base64 inflates by ~33%. The
  // client sends a cropped, resized JPEG, normally well under 1MB.
  limits: { fileSize: 3 * 1024 * 1024 },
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

router.post('/analyze', canUseSlipOcr, csrfProtection, upload.single('image'), controller.analyze);

export default router;
