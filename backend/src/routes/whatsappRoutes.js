import express from 'express';
import multer from 'multer';
import { protectDoctor } from '../middleware/authMiddleware.js';
import {
  connectWhatsApp,
  getWhatsAppStatus,
  logoutWhatsApp,
  sendWhatsAppDocument,
  sendWhatsAppText,
} from '../services/whatsappService.js';

const router = express.Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 15 * 1024 * 1024, // 15 MB max PDF upload
  },
});

router.use(protectDoctor);

router.get('/status', (req, res) => {
  res.json({ success: true, ...getWhatsAppStatus() });
});

router.post('/connect', async (req, res) => {
  try {
    const forceFresh = Boolean(req.body?.forceFresh);
    const data = await connectWhatsApp({ forceFresh });
    res.json({ success: true, ...data });
  } catch (err) {
    res.status(500).json({
      success: false,
      message: err.message || 'Failed to start WhatsApp connection.',
    });
  }
});

router.post('/logout', async (req, res) => {
  try {
    const data = await logoutWhatsApp();
    res.json({ success: true, ...data });
  } catch (err) {
    res.status(500).json({
      success: false,
      message: err.message || 'Failed to disconnect WhatsApp.',
    });
  }
});

router.post('/send-text', async (req, res) => {
  try {
    const { phone, message } = req.body || {};
    const result = await sendWhatsAppText(phone, message);
    res.json({
      success: true,
      message: `Sent directly to +${result.digits}`,
      ...result,
    });
  } catch (err) {
    res.status(err.statusCode || 500).json({
      success: false,
      message: err.message || 'Failed to send WhatsApp message.',
    });
  }
});

router.post('/send-document', upload.single('file'), async (req, res) => {
  try {
    const phone = req.body?.phone;
    const fileName = req.body?.fileName || req.file?.originalname || 'Prescription.pdf';
    const caption = req.body?.caption || '';
    const result = await sendWhatsAppDocument(phone, req.file?.buffer, fileName, caption);
    res.json({
      success: true,
      message: `Prescription PDF sent directly to +${result.digits}`,
      ...result,
    });
  } catch (err) {
    res.status(err.statusCode || 500).json({
      success: false,
      message: err.message || 'Failed to send WhatsApp PDF.',
    });
  }
});

export default router;
