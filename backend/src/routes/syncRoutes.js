import express from 'express';
import { syncOfflineBatch } from '../controllers/syncController.js';
import { protectDoctor } from '../middleware/authMiddleware.js';

const router = express.Router();

router.use(protectDoctor);
router.post('/offline-batch', syncOfflineBatch);

export default router;
