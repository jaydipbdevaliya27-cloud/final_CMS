import Family from '../models/Family.js';
import Patient from '../models/Patient.js';
import Visit from '../models/Visit.js';
import LabReport from '../models/LabReport.js';
import Cut from '../models/Cut.js';
import Expense from '../models/Expense.js';
import {
  importSqliteBuffer,
  exportMongoToSqliteBuffer,
} from '../services/sqliteMigrationService.js';

export const getMigrationStatus = async (req, res) => {
  try {
    const [families, patients, visits, labReports, cuts, expenses] = await Promise.all([
      Family.countDocuments({}),
      Patient.countDocuments({}),
      Visit.countDocuments({}),
      LabReport.countDocuments({}),
      Cut.countDocuments({}),
      Expense.countDocuments({}),
    ]);

    return res.status(200).json({
      success: true,
      counts: { families, patients, visits, labReports, cuts, expenses },
    });
  } catch (error) {
    console.error('Migration status error:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to fetch database stats',
    });
  }
};

export const importSqlite = async (req, res) => {
  try {
    if (!req.file || !req.file.buffer) {
      return res.status(400).json({
        success: false,
        message: 'Please select a valid .db file to upload.',
      });
    }

    const summary = await importSqliteBuffer(req.file.buffer, req.doctor?._id);

    return res.status(200).json({
      success: true,
      message: 'Database imported and replaced successfully.',
      summary,
    });
  } catch (error) {
    console.error('Database import error:', error);
    return res.status(400).json({
      success: false,
      message: error.message || 'Failed to import database.',
    });
  }
};

export const exportSqlite = async (req, res) => {
  try {
    const dbBuffer = await exportMongoToSqliteBuffer();
    const dateStamp = new Date().toISOString().split('T')[0];
    const filename = `clinic_data_${dateStamp}.db`;

    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Content-Length', dbBuffer.length);
    return res.status(200).send(dbBuffer);
  } catch (error) {
    console.error('Database export error:', error);
    return res.status(500).json({
      success: false,
      message: error.message || 'Failed to export database.',
    });
  }
};

