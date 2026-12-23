import express from 'express';
import { syncOfflineBatch, bootstrapVisitsForOffline } from '../controllers/syncController.js';
import { protectDoctor } from '../middleware/authMiddleware.js';

const router = express.Router();

router.use(protectDoctor);
router.post('/offline-batch', syncOfflineBatch);
router.get('/bootstrap-visits', bootstrapVisitsForOffline);

export default router;
