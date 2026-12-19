import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFile } from 'child_process';
import express from 'express';
import multer from 'multer';
import { protectDoctor } from '../middleware/authMiddleware.js';

const router = express.Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 15 * 1024 * 1024, // 15 MB max PDF upload
  },
});

router.use(protectDoctor);

// Stage PDF into local Windows clipboard so user can press Ctrl+V immediately in wa.me chat without linking WhatsApp
router.post('/stage-clipboard', upload.single('file'), (req, res) => {
  if (process.platform !== 'win32') {
    return res.status(400).json({
      success: false,
      message: 'Clipboard file staging is only supported on Windows.',
    });
  }
  const buffer = req.file?.buffer;
  if (!buffer || !Buffer.isBuffer(buffer) || buffer.length === 0) {
    return res.status(400).json({
      success: false,
      message: 'PDF file payload is empty.',
    });
  }

  try {
    const rawName = String(req.body?.fileName || req.file?.originalname || 'Prescription.pdf');
    let safeName = path.basename(rawName).replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+|_+$/g, '') || 'Prescription.pdf';
    if (!safeName.toLowerCase().endsWith('.pdf')) {
      safeName = `${safeName}.pdf`;
    }
    const stageDir = path.join(os.tmpdir(), 'medicure-rx-clipboard');
    fs.mkdirSync(stageDir, { recursive: true });

    // Prune staged PDFs older than 10 minutes while keeping the newly copied reference intact
    const cutoff = Date.now() - 10 * 60 * 1000;
    for (const entry of fs.readdirSync(stageDir)) {
      const fullPath = path.join(stageDir, entry);
      try {
        if (fs.statSync(fullPath).mtimeMs < cutoff) {
          fs.unlinkSync(fullPath);
        }
      } catch {
        // Ignore cleanup errors
      }
    }

    const targetPath = path.resolve(stageDir, `${Date.now()}_${safeName}`);
    fs.writeFileSync(targetPath, buffer);

    const psCmd = [
      '$ErrorActionPreference = "Stop"',
      '$target = [System.IO.Path]::GetFullPath($env:CLIP_PATH)',
      '$ok = $false',
      '$lastErr = ""',
      'for ($i = 0; $i -lt 6; $i++) {',
      '  try {',
      '    Set-Clipboard -LiteralPath $target',
      '    $drop = Get-Clipboard -Format FileDropList -ErrorAction Stop',
      '    if ($drop -and $drop.Count -eq 1 -and [System.IO.Path]::GetFullPath($drop[0].FullName).Equals($target, [System.StringComparison]::OrdinalIgnoreCase)) {',
      '      $ok = $true',
      '      break',
      '    }',
      '    $lastErr = "Clipboard verification mismatch"',
      '  } catch {',
      '    $lastErr = $_.Exception.Message',
      '  }',
      '  Start-Sleep -Milliseconds 150',
      '}',
      'if (-not $ok) { if ($lastErr) { throw $lastErr } else { throw "Clipboard busy" } }',
    ].join('\n');

    execFile(
      'powershell.exe',
      ['-NoProfile', '-STA', '-Command', psCmd],
      { env: { ...process.env, CLIP_PATH: targetPath }, windowsHide: true, timeout: 15000 },
      (err, _stdout, stderr) => {
        if (err) {
          try {
            if (fs.existsSync(targetPath)) fs.unlinkSync(targetPath);
          } catch {
            // Ignore cleanup errors
          }
          return res.status(500).json({
            success: false,
            message: (stderr && stderr.trim()) || err.message || 'Could not copy PDF to Windows clipboard.',
          });
        }
        return res.json({ success: true, fileName: safeName });
      }
    );
  } catch (err) {
    return res.status(500).json({
      success: false,
      message: err.message || 'Failed to stage PDF in clipboard.',
    });
  }
});

export default router;
