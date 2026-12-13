import express from 'express';
import multer from 'multer';
import { protectDoctor } from '../middleware/authMiddleware.js';
import {
  getMigrationStatus,
  importSqlite,
  exportSqlite,
} from '../controllers/migrationController.js';

const router = express.Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 100 * 1024 * 1024, // 100 MB max .db upload
  },
});

router.use(protectDoctor);

router.get('/status', getMigrationStatus);
router.post('/import-sqlite', upload.single('file'), importSqlite);
router.get('/export-sqlite', exportSqlite);

export default router;

