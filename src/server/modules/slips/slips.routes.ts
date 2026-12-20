import { Router } from 'express';
import multer from 'multer';
import { authenticate } from '../../middleware/authenticate.js';
import { authorizeRoleOrPermission } from '../../middleware/authorize.js';
import { csrfProtection } from '../../middleware/csrf.js';
import * as controller from './slips.controller.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 }, // 5MB — a cropped slip row, not the whole-page original
  fileFilter: (_req, file, cb) => {
    cb(null, file.mimetype.startsWith('image/'));
  },
});

const router = Router();

router.use(authenticate);

// Same gating as the manual milk-collection entry form — delivery agents
// recording collections from slips need this regardless of their
// milk_collection permission grant.
router.post(
  '/enhance',
  authorizeRoleOrPermission('delivery_agent', 'milk_collection'),
  csrfProtection,
  upload.single('image'),
  controller.enhance,
);

export default router;
