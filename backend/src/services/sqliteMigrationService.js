import initSqlJs from 'sql.js';
import mongoose from 'mongoose';
import Family from '../models/Family.js';
import Patient from '../models/Patient.js';
import Visit from '../models/Visit.js';
import LabReport from '../models/LabReport.js';
import Cut from '../models/Cut.js';
import Expense from '../models/Expense.js';
import Counter from '../models/Counter.js';
import { getMasterModel, MASTER_COLLECTION_MAP } from '../models/MasterData.js';

const SYNCED_MASTER_TYPES = [
  'medicine',
  'complaint',
  'area',
  'ipd',
  'investigation',
  'allergy',
  'sos',
  'dietary',
  'lab_name',
  'cut_company',
  'expense_company',
  'expense_category',
];

const LAB_VALUE_KEYS = new Set([
  'hb', 'rbc', 'wbc', 'platelet', 'neutrophils', 'lymphocytes', 'eosinophils', 'monocytes', 'basophils',
  'crp', 'esr', 'mp', 'widal', 'typhidot', 'dengue',
  'sgpt', 'sgot', 'tbillirubin', 'dbillirubin', 'ibillirubin', 'creatinine', 'fbs', 'pp2bs', 'rbs', 'hba1c',
  'cholesterol', 'triglycerides', 'ldl', 'hdl', 't3', 't4', 'tsh', 'vitb12', 'vitd3', 'calcium', 'uricacid', 'rafactor',
]);

const upper = (v) => (v === undefined || v === null ? '' : String(v).trim().toUpperCase());

const safeJsonParse = (str, fallback) => {
  if (!str || typeof str !== 'string') return fallback;
  try {
    return JSON.parse(str);
  } catch {
    return fallback;
  }
};

const toVisitDate = (ts) => {
  if (!ts) return new Date().toISOString().split('T')[0];
  const m = String(ts).trim().match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : new Date().toISOString().split('T')[0];
};

const toDateObj = (ts) => {
  if (!ts) return new Date();
  const s = String(ts).trim();
  const d = new Date(s.includes('T') ? s : s.replace(' ', 'T') + '+05:30');
  return isNaN(d.getTime()) ? new Date() : d;
};

const toSqliteTimestamp = (d) => {
  const dt = d ? new Date(d) : new Date();
  const valid = isNaN(dt.getTime()) ? new Date() : dt;
  // Format in IST (+05:30) to match toDateObj() without timezone drift on round-trip
  const ist = new Date(valid.getTime() + 5.5 * 60 * 60 * 1000);
  return ist.toISOString().slice(0, 19).replace('T', ' ');
};

const parseDoseParts = (doseStr) => {
  const parts = String(doseStr || '0-0-0-0').split('-').map((x) => x.trim());
  return {
    morning: parts[0] || '0',
    noon: parts[1] || '0',
    evening: parts[2] || '0',
    night: parts[3] || '0',
  };
};

const mapTiming = (mealStr, doseStr) => {
  const m = upper(mealStr);
  if (m === 'BEFORE FOOD' || m === 'BF') return { timing: 'BF', sosInstruction: '' };
  if (m === 'AFTER FOOD' || m === 'AF') return { timing: 'AF', sosInstruction: '' };
  if (m === 'WITH FOOD' || m === 'WF') return { timing: 'WF', sosInstruction: '' };
  if (m === 'SOS') return { timing: 'SOS', sosInstruction: '' };
  if (m) return { timing: 'SOS', sosInstruction: m };
  if (String(doseStr || '').trim() === '0-0-0-0') return { timing: 'SOS', sosInstruction: '' };
  return { timing: '', sosInstruction: '' };
};

const timingToSqliteMeal = (timing, sosInstruction) => {
  const t = upper(timing);
  if (t === 'BF') return 'Before Food';
  if (t === 'AF') return 'After Food';
  if (t === 'WF') return 'With Food';
  if (t === 'SOS') return sosInstruction ? String(sosInstruction).trim() : 'SOS';
  return '';
};

const buildLabReportData = (labObj) => {
  const values = {};
  const findings = {};
  const summaryParts = [];
  for (const [rawKey, rawVal] of Object.entries(labObj || {})) {
    const val = String(rawVal ?? '').trim();
    if (!val) continue;
    const k = rawKey.trim().toLowerCase();
    if (LAB_VALUE_KEYS.has(k)) {
      values[k] = val;
    } else {
      findings[k] = val;
    }
    summaryParts.push(`${k.toUpperCase()}: ${val}`);
  }
  return {
    values,
    findings,
    summary: summaryParts.join(', '),
  };
};

const queryAll = (db, sql) => {
  const stmt = db.prepare(sql);
  const rows = [];
  while (stmt.step()) {
    rows.push(stmt.getAsObject());
  }
  stmt.free();
  return rows;
};

const insertInBatches = async (Model, docs, batchSize = 1000) => {
  for (let i = 0; i < docs.length; i += batchSize) {
    await Model.insertMany(docs.slice(i, i + batchSize));
  }
};

/**
 * Imports a SQLite (.db) buffer into MongoDB, replacing clinical & synced master collections
 * while preserving doctors, certificates, certificate templates, and navigation shortcuts.
 */
export const importSqliteBuffer = async (buffer, doctorId = null) => {
  const SQL = await initSqlJs();
  const sqlDb = new SQL.Database(new Uint8Array(buffer));

  try {
    const tableRows = queryAll(sqlDb, "SELECT name FROM sqlite_master WHERE type='table'");
    const tables = new Set(tableRows.map((r) => r.name));

    if (!tables.has('patients')) {
      throw new Error('Invalid SQLite file: missing required "patients" table.');
    }

    const readTable = (name) => (tables.has(name) ? queryAll(sqlDb, `SELECT * FROM "${name}"`) : []);

    const sqlitePatients = readTable('patients');
    const sqliteFamilyIds = readTable('master_family_ids');
    const sqliteFamilyAddrs = readTable('master_family_addresses');
    const sqliteCuts = readTable('cut_master_entries');
    const sqliteExpenses = readTable('expense_entries');

    const masterTableSources = [
      ['medicine', 'master_medicines', (r) => ({ value: upper(r.val), shortcut: '' })],
      ['complaint', 'master_complaints', (r) => ({ value: upper(r.val), shortcut: '' })],
      ['area', 'master_societies', (r) => ({ value: upper(r.val), shortcut: '' })],
      ['ipd', 'master_ipd_details_list', (r) => ({ value: upper(r.val), shortcut: '' })],
      ['investigation', 'master_lab_types', (r) => ({ value: upper(r.val), shortcut: '' })],
      ['allergy', 'master_allergies', (r) => ({ value: upper(r.val), shortcut: '' })],
      ['sos', 'master_sos_instructions', (r) => ({ value: upper(r.val), shortcut: '' })],
      ['dietary', 'master_advice_templates', (r) => ({ value: String(r.content || '').trim(), shortcut: upper(r.code) })],
      ['lab_name', 'master_lab_names', (r) => ({ value: upper(r.val), shortcut: '' })],
      ['cut_company', 'master_cut_companies', (r) => ({ value: upper(r.val), shortcut: '' })],
      ['expense_company', 'master_expense_companies', (r) => ({ value: upper(r.val), shortcut: '' })],
      ['expense_category', 'master_expense_categories', (r) => ({ value: upper(r.val), shortcut: '' })],
    ];

    const masterDocsByType = new Map();
    for (const [type, tableName, mapper] of masterTableSources) {
      const rows = readTable(tableName);
      const seen = new Set();
      const docs = [];
      for (const row of rows) {
        const mapped = mapper(row);
        if (!mapped.value || seen.has(mapped.value)) continue;
        seen.add(mapped.value);
        docs.push({ type, value: mapped.value, shortcut: mapped.shortcut });
      }
      masterDocsByType.set(type, docs);
    }

    // Clear existing clinical & synced master collections (preserve doctors, certificates, certificatetemplates, master_navigations)
    await Promise.all([
      Family.deleteMany({}),
      Patient.deleteMany({}),
      Visit.deleteMany({}),
      LabReport.deleteMany({}),
      Cut.deleteMany({}),
      Expense.deleteMany({}),
      ...SYNCED_MASTER_TYPES.map((t) => getMasterModel(t).deleteMany({})),
    ]);

    // 1. Insert Master Data
    const masterCounts = {};
    for (const type of SYNCED_MASTER_TYPES) {
      const docs = masterDocsByType.get(type) || [];
      if (docs.length > 0) {
        await insertInBatches(getMasterModel(type), docs);
      }
      masterCounts[MASTER_COLLECTION_MAP[type]] = docs.length;
    }

    // 2. Build Families from master_family_ids, master_family_addresses, and patients.family_id
    const familyAddrMap = new Map();
    for (const r of sqliteFamilyAddrs) {
      const key = upper(r.family_id);
      if (key) {
        familyAddrMap.set(key, {
          houseNo: upper(r.house_no),
          area: upper(r.society),
        });
      }
    }

    const familyMap = new Map(); // UPPER(headName) -> familyDoc
    const familyDocs = [];
    let familySeq = 0;

    const ensureFamily = (rawHeadName, areaHint = '', phoneHint = '') => {
      const headKey = upper(rawHeadName);
      if (!headKey) return null;
      let fam = familyMap.get(headKey);
      if (!fam) {
        familySeq += 1;
        const addr = familyAddrMap.get(headKey) || {};
        fam = {
          _id: new mongoose.Types.ObjectId(),
          familyId: String(familySeq).padStart(5, '0'),
          headName: headKey,
          headPatientId: null,
          area: upper(areaHint) || addr.area || '',
          phone: String(phoneHint || '').trim(),
          membersCount: 0,
          familyDue: 0,
          familyDeposit: 0,
          registrationDoneBy: 'Self (Head of Family)',
        };
        familyMap.set(headKey, fam);
        familyDocs.push(fam);
      } else {
        if (!fam.area && areaHint) fam.area = upper(areaHint);
        if (!fam.phone && phoneHint) fam.phone = String(phoneHint).trim();
      }
      return fam;
    };

    for (const r of sqliteFamilyIds) {
      if (upper(r.val)) ensureFamily(r.val);
    }

    // 3. Build Patients, Visits, and LabReports from SQLite `patients`
    // Sort chronologically so latest age/phone/area wins naturally
    sqlitePatients.sort((a, b) => Number(a.id || 0) - Number(b.id || 0));

    const patientMap = new Map(); // `${UPPER(name)}::${familyId}` -> patientDoc
    const famPatSeqMap = new Map(); // familyId -> member sequence
    const patientDocs = [];
    const visitDocs = [];
    const labReportDocs = [];

    let indSeq = 0;
    let reportSeq = 0;

    for (const row of sqlitePatients) {
      const pName = upper(row.name) || 'UNKNOWN PATIENT';
      const famHeadName = upper(row.family_id);
      const fam = famHeadName ? ensureFamily(famHeadName, row.society, row.phone) : null;
      const pKey = `${pName}::${fam ? fam.familyId : ''}`;

      const rowAllergies = safeJsonParse(row.allergy, [])
        .map((a) => upper(a))
        .filter(Boolean);
      const rowArea = upper(row.society) || (fam ? fam.area : '') || '';
      const rowHouse = upper(row.house_no) || (fam ? (familyAddrMap.get(fam.headName)?.houseNo || '') : '');
      const rowPhone = String(row.phone || '').trim() || (fam ? fam.phone : '') || '';
      const rowAge = String(row.age || '').trim();
      const rowDob = String(row.dob || '').trim();
      const createdDate = toDateObj(row.date_created);
      const visitDate = toVisitDate(row.date_created);

      let pat = patientMap.get(pKey);
      if (!pat) {
        let patientId;
        let isHead = false;
        if (fam) {
          const nextFamSeq = (famPatSeqMap.get(fam.familyId) || 0) + 1;
          famPatSeqMap.set(fam.familyId, nextFamSeq);
          patientId = `P-${fam.familyId}-${nextFamSeq}`;
          isHead = Boolean(pName === fam.headName || upper(row.relation) === 'SELF');
        } else {
          indSeq += 1;
          patientId = `P-IND-${indSeq}`;
        }

        pat = {
          _id: new mongoose.Types.ObjectId(),
          patientId,
          familyId: fam ? fam.familyId : '',
          familyRef: fam ? fam._id : null,
          isHead,
          name: pName,
          relation: row.relation ? String(row.relation).trim() : (fam ? (isHead ? 'Self' : 'Member') : 'INDIVIDUAL'),
          age: rowAge,
          ageRecordedAt: createdDate,
          dob: rowDob,
          gender: row.gender ? String(row.gender).trim() : '',
          bloodGroup: row.blood_group ? upper(row.blood_group) : '',
          phone: rowPhone,
          houseNo: rowHouse,
          area: rowArea,
          allergies: [...new Set(rowAllergies)],
          deposit: Number(row.deposit || 0),
          totalDue: 0,
          registrationDoneBy: fam ? (isHead ? 'Self (Head of Family)' : 'Family Member') : 'Individual Patient',
          createdAt: createdDate,
          updatedAt: createdDate,
        };
        patientMap.set(pKey, pat);
        patientDocs.push(pat);
        if (fam) {
          fam.membersCount += 1;
          if (isHead || !fam.headPatientId) {
            fam.headPatientId = pat._id;
          }
        }
      } else {
        if (rowAge) {
          pat.age = rowAge;
          pat.ageRecordedAt = createdDate;
        }
        if (rowDob) pat.dob = rowDob;
        if (rowPhone) pat.phone = rowPhone;
        if (rowHouse) pat.houseNo = rowHouse;
        if (rowArea) pat.area = rowArea;
        if (rowAllergies.length > 0) {
          pat.allergies = [...new Set([...pat.allergies, ...rowAllergies])];
        }
        if (row.gender && !pat.gender) pat.gender = String(row.gender).trim();
        if (row.blood_group && !pat.bloodGroup) pat.bloodGroup = upper(row.blood_group);
        pat.updatedAt = createdDate;
      }

      // If exported row is a 0-visit patient placeholder, skip creating a Visit
      if (row.has_visit !== undefined && row.has_visit !== null && Number(row.has_visit) === 0) {
        continue;
      }

      // Parse visit arrays
      const complaints = safeJsonParse(row.complaints, [])
        .map((c) => upper(c))
        .filter((c) => c && c !== 'DUE PAYMENT RECEIVED');
      const rawLabs = safeJsonParse(row.labs, []);
      const investigationList = rawLabs
        .map((l) => {
          if (typeof l === 'string') {
            return { id: '', reportType: upper(l), labName: '' };
          }
          if (l && typeof l === 'object') {
            const hasExplicitType = Boolean(l.reportType || l.type);
            return {
              id: String(l.id || ''),
              reportType: upper(l.reportType || l.type || l.name),
              labName: upper(l.labName || (hasExplicitType ? l.name : '') || ''),
            };
          }
          return null;
        })
        .filter((x) => x && x.reportType);

      const rawIpd = safeJsonParse(row.ipd_details, []);
      const ipdDetails = Array.isArray(rawIpd)
        ? rawIpd.map((x) => (typeof x === 'string' ? upper(x) : x)).filter(Boolean)
        : [];

      const rawClinicMeds = safeJsonParse(row.clinic_medicines, []);
      const treatments = Array.isArray(rawClinicMeds)
        ? rawClinicMeds
            .map((m) => ({
              item: upper(m.name || m.item),
              qty: String(m.qty || '1').trim(),
            }))
            .filter((m) => m.item)
        : [];

      const rawRxMeds = safeJsonParse(row.prescription_medicines, []);
      const prescriptions = Array.isArray(rawRxMeds)
        ? rawRxMeds
            .map((m) => {
              const dose = parseDoseParts(m.dose);
              const { timing, sosInstruction } = mapTiming(m.meal, m.dose);
              return {
                medicine: upper(m.name || m.medicine),
                qty: String(m.qty || '').trim(),
                morning: dose.morning,
                noon: dose.noon,
                evening: dose.evening,
                night: dose.night,
                timing,
                sosInstruction,
              };
            })
            .filter((m) => m.medicine)
        : [];

      const charge = Number(row.charged_amount || 0);
      const received = Number(row.received_amount || 0);

      pat._totalCharge = (pat._totalCharge || 0) + charge;
      pat._totalReceived = (pat._totalReceived || 0) + received;
      if (fam) {
        fam._totalCharge = (fam._totalCharge || 0) + charge;
        fam._totalReceived = (fam._totalReceived || 0) + received;
      }

      const isPureDueCollection =
        charge === 0 &&
        received > 0 &&
        complaints.length === 0 &&
        treatments.length === 0 &&
        prescriptions.length === 0 &&
        ipdDetails.length === 0;

      let visitDue = Math.max(0, charge - received);
      if (received > charge) {
        let extraPaid = received - charge;
        for (const prevV of visitDocs) {
          if (extraPaid <= 0) break;
          if (prevV.patientId !== pat.patientId || prevV.due <= 0) continue;
          const deducted = Math.min(extraPaid, prevV.due);
          prevV.due = Math.max(0, prevV.due - deducted);
          extraPaid -= deducted;
        }
        if (isPureDueCollection) {
          visitDue = -received;
        }
      }

      const visitId = new mongoose.Types.ObjectId();
      let labReportId = null;

      const labDetailsObj = safeJsonParse(row.lab_details, {});
      if (labDetailsObj && typeof labDetailsObj === 'object' && Object.keys(labDetailsObj).length > 0) {
        const { values, findings, summary } = buildLabReportData(labDetailsObj);
        if (summary) {
          reportSeq += 1;
          labReportId = new mongoose.Types.ObjectId();
          labReportDocs.push({
            _id: labReportId,
            reportId: `LAB-${String(reportSeq).padStart(6, '0')}`,
            visitId,
            patientId: pat.patientId,
            patientRef: pat._id,
            familyRef: fam ? fam._id : null,
            doctorRef: doctorId || null,
            entryDate: visitDate,
            labName: String(row.lab_report_name || '').trim() || investigationList[0]?.labName || '',
            values,
            findings,
            summary,
            createdAt: createdDate,
            updatedAt: createdDate,
          });
        }
      }

      visitDocs.push({
        _id: visitId,
        patientId: pat.patientId,
        patientRef: pat._id,
        familyRef: fam ? fam._id : null,
        visitDate,
        bp: String(row.bp || '').trim(),
        sugar: String(row.sugar || '').trim(),
        other: String(row.others || '').trim(),
        reference: String(row.reference || '').trim() || (isPureDueCollection ? 'DUE COLLECTION' : ''),
        investigationList,
        complaintList: complaints,
        treatments,
        prescriptions,
        dietary: String(row.advice || '').trim(),
        ipdDetails,
        charge,
        received,
        due: visitDue,
        labReportId,
        isEdited: Number(row.is_edited) === 1,
        editedAt: row.edited_at ? toDateObj(row.edited_at) : null,
        createdAt: createdDate,
        updatedAt: createdDate,
      });
    }

    // Finalize exact Patient & Family dues/deposits from totalCharge - totalReceived
    for (const pat of patientDocs) {
      const net = (pat._totalCharge || 0) - (pat._totalReceived || 0);
      pat.totalDue = net > 0 ? net : 0;
      pat.deposit = net < 0 ? Math.abs(net) : 0;
      delete pat._totalCharge;
      delete pat._totalReceived;
    }
    for (const fam of familyDocs) {
      const net = (fam._totalCharge || 0) - (fam._totalReceived || 0);
      fam.familyDue = net > 0 ? net : 0;
      fam.familyDeposit = net < 0 ? Math.abs(net) : 0;
      delete fam._totalCharge;
      delete fam._totalReceived;
    }

    // 4. Cuts & Expenses
    const cutDocs = sqliteCuts.map((c) => {
      const dt = toDateObj(c.date_created);
      return {
        date: toVisitDate(c.entry_date || c.date_created),
        centerName: upper(c.company_name) || 'UNKNOWN',
        category: upper(c.category) || 'EXTRA INCOME',
        amount: Number(c.amount || 0),
        status: c.status === 'Unpaid' ? 'Unpaid' : 'Paid',
        reference: String(c.reference || '').trim(),
        createdAt: dt,
        updatedAt: dt,
      };
    });

    const expenseDocs = sqliteExpenses.map((e) => {
      const dt = toDateObj(e.date_created);
      return {
        date: toVisitDate(e.entry_date || e.date_created),
        companyName: upper(e.company_name),
        category: upper(e.category) || 'GENERAL',
        amount: Number(e.amount || 0),
        status: Number(e.is_paid) === 1 ? 'Paid' : 'Unpaid',
        description: String(e.description || '').trim(),
        createdAt: dt,
        updatedAt: dt,
      };
    });

    // 5. Batch insert all documents
    if (familyDocs.length) await insertInBatches(Family, familyDocs);
    if (patientDocs.length) await insertInBatches(Patient, patientDocs);
    if (visitDocs.length) await insertInBatches(Visit, visitDocs);
    if (labReportDocs.length) await insertInBatches(LabReport, labReportDocs);
    if (cutDocs.length) await insertInBatches(Cut, cutDocs);
    if (expenseDocs.length) await insertInBatches(Expense, expenseDocs);

    // 6. Sync counters
    await Promise.all([
      Counter.findOneAndUpdate({ id: 'familyId' }, { $set: { seq: familySeq + 1 } }, { upsert: true }),
      Counter.findOneAndUpdate({ id: 'patientId' }, { $set: { seq: patientDocs.length + 1 } }, { upsert: true }),
      Counter.findOneAndUpdate({ id: 'reportId' }, { $set: { seq: reportSeq + 1 } }, { upsert: true }),
    ]);

    return {
      families: familyDocs.length,
      patients: patientDocs.length,
      visits: visitDocs.length,
      labReports: labReportDocs.length,
      cuts: cutDocs.length,
      expenses: expenseDocs.length,
      masters: masterCounts,
    };
  } finally {
    sqlDb.close();
  }
};

/**
 * Exports current MongoDB clinic data into a SQLite (.db) buffer matching the clinic_data.db schema.
 */
export const exportMongoToSqliteBuffer = async () => {
  const SQL = await initSqlJs();
  const sqlDb = new SQL.Database();

  try {
    // Create exact SQLite schema matching clinic_data.db
    sqlDb.run(`
      CREATE TABLE patients (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT,
        age TEXT,
        dob TEXT,
        bp TEXT,
        sugar TEXT,
        others TEXT,
        phone TEXT,
        family_id TEXT,
        house_no TEXT,
        society TEXT,
        allergy TEXT,
        complaints TEXT,
        labs TEXT,
        lab_details TEXT,
        ipd_details TEXT,
        clinic_medicines TEXT,
        prescription_medicines TEXT,
        advice TEXT,
        charged_amount REAL,
        received_amount REAL,
        total_due REAL,
        date_created TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        gender TEXT,
        blood_group TEXT,
        relation TEXT,
        deposit REAL DEFAULT 0,
        reference TEXT,
        is_edited INTEGER DEFAULT 0,
        edited_at TEXT,
        lab_report_name TEXT,
        has_visit INTEGER DEFAULT 1
      );
      CREATE TABLE cut_master_entries (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        entry_date TEXT,
        company_name TEXT,
        amount REAL,
        date_created TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        category TEXT,
        status TEXT,
        reference TEXT
      );
      CREATE TABLE expense_entries (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        entry_date TEXT,
        company_name TEXT,
        category TEXT,
        amount REAL,
        is_paid INTEGER DEFAULT 1,
        date_created TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        description TEXT
      );
      CREATE TABLE master_advice_templates (code TEXT PRIMARY KEY, content TEXT);
      CREATE TABLE master_allergies (val TEXT PRIMARY KEY);
      CREATE TABLE master_bps (val TEXT PRIMARY KEY);
      CREATE TABLE master_complaints (val TEXT PRIMARY KEY);
      CREATE TABLE master_cut_companies (val TEXT PRIMARY KEY);
      CREATE TABLE master_expense_categories (val TEXT PRIMARY KEY);
      CREATE TABLE master_expense_companies (val TEXT PRIMARY KEY);
      CREATE TABLE master_family_addresses (family_id TEXT PRIMARY KEY, house_no TEXT, society TEXT);
      CREATE TABLE master_family_ids (val TEXT PRIMARY KEY);
      CREATE TABLE master_houses (val TEXT PRIMARY KEY);
      CREATE TABLE master_ipd_details_list (val TEXT PRIMARY KEY);
      CREATE TABLE master_lab_names (val TEXT PRIMARY KEY);
      CREATE TABLE master_lab_types (val TEXT PRIMARY KEY);
      CREATE TABLE master_medicines (val TEXT PRIMARY KEY);
      CREATE TABLE master_names (val TEXT PRIMARY KEY);
      CREATE TABLE master_others_list (val TEXT PRIMARY KEY);
      CREATE TABLE master_phones (val TEXT PRIMARY KEY);
      CREATE TABLE master_societies (val TEXT PRIMARY KEY);
      CREATE TABLE master_sos_instructions (val TEXT PRIMARY KEY);
      CREATE TABLE master_sugars (val TEXT PRIMARY KEY);
    `);

    // Load MongoDB collections
    const [families, patients, visits, labReports, cuts, expenses] = await Promise.all([
      Family.find({}).lean(),
      Patient.find({}).lean(),
      Visit.find({}).sort({ visitDate: 1, createdAt: 1 }).lean(),
      LabReport.find({}).lean(),
      Cut.find({}).sort({ date: 1, createdAt: 1 }).lean(),
      Expense.find({}).sort({ date: 1, createdAt: 1 }).lean(),
    ]);

    const familyById = new Map();
    const familyByCode = new Map();
    for (const f of families) {
      familyById.set(String(f._id), f);
      if (f.familyId) familyByCode.set(f.familyId, f);
    }

    const patientById = new Map();
    const patientByCode = new Map();
    for (const p of patients) {
      patientById.set(String(p._id), p);
      if (p.patientId) patientByCode.set(p.patientId, p);
    }

    const labById = new Map();
    for (const lr of labReports) {
      labById.set(String(lr._id), lr);
    }

    // Export visits -> patients rows
    sqlDb.run('BEGIN TRANSACTION;');

    const insertPatientStmt = sqlDb.prepare(`
      INSERT INTO patients (
        name, age, dob, bp, sugar, others, phone, family_id, house_no, society,
        allergy, complaints, labs, lab_details, ipd_details, clinic_medicines,
        prescription_medicines, advice, charged_amount, received_amount, total_due, date_created,
        gender, blood_group, relation, deposit, reference, is_edited, edited_at, lab_report_name, has_visit
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const exportedPatientIds = new Set();
    const runningDueByPatient = new Map();

    for (const v of visits) {
      const pat = patientById.get(String(v.patientRef)) || patientByCode.get(v.patientId) || {};
      if (pat._id) exportedPatientIds.add(String(pat._id));
      const patKey = String(pat._id || v.patientRef || v.patientId || '');
      const prevRunningDue = runningDueByPatient.get(patKey) || 0;
      const runningTotalDue = Math.max(0, prevRunningDue + Number(v.charge || 0) - Number(v.received || 0));
      runningDueByPatient.set(patKey, runningTotalDue);
      const fam =
        familyById.get(String(v.familyRef)) ||
        familyById.get(String(pat.familyRef)) ||
        familyByCode.get(pat.familyId) ||
        {};
      const lab = v.labReportId ? labById.get(String(v.labReportId)) : null;

      const labDetailsObj = {};
      if (lab) {
        for (const sourceObj of [lab.values, lab.findings]) {
          if (!sourceObj || typeof sourceObj !== 'object') continue;
          for (const [k, val] of Object.entries(sourceObj)) {
            if (val !== undefined && val !== null && String(val).trim() !== '') {
              labDetailsObj[k] = String(val).trim();
            }
          }
        }
      }

      const labsArr = (v.investigationList || [])
        .filter((i) => i && i.reportType)
        .map((i) => ({
          type: i.reportType,
          name: i.labName || '',
        }));
      const clinicMeds = (v.treatments || []).map((t) => ({
        name: t.item || '',
        qty: t.qty || '1',
      }));
      const rxMeds = (v.prescriptions || []).map((p) => ({
        name: p.medicine || '',
        qty: p.qty || '',
        dose: `${p.morning || '0'}-${p.noon || '0'}-${p.evening || '0'}-${p.night || '0'}`,
        meal: timingToSqliteMeal(p.timing, p.sosInstruction),
      }));

      const visitTimestamp = v.createdAt
        ? (v.visitDate && toVisitDate(v.createdAt) !== v.visitDate
            ? `${v.visitDate} ${toSqliteTimestamp(v.createdAt).slice(11)}`
            : toSqliteTimestamp(v.createdAt))
        : (v.visitDate ? `${v.visitDate} 00:00:00` : toSqliteTimestamp(new Date()));

      const isDueCollectionExport =
        Number(v.charge || 0) === 0 &&
        Number(v.received || 0) > 0 &&
        (!v.complaintList || v.complaintList.length === 0) &&
        (!v.treatments || v.treatments.length === 0) &&
        (!v.prescriptions || v.prescriptions.length === 0) &&
        (!v.ipdDetails || v.ipdDetails.length === 0);
      const exportedComplaints = isDueCollectionExport
        ? ['DUE PAYMENT RECEIVED']
        : (v.complaintList || []);

      insertPatientStmt.run([
        pat.name || '',
        pat.age || '',
        pat.dob || '',
        v.bp || '',
        v.sugar || '',
        v.other || '',
        pat.phone || fam.phone || '',
        fam.headName || fam.familyId || '',
        pat.houseNo || '',
        pat.area || fam.area || '',
        JSON.stringify(pat.allergies || []),
        JSON.stringify(exportedComplaints),
        JSON.stringify(labsArr),
        JSON.stringify(labDetailsObj),
        JSON.stringify(v.ipdDetails || []),
        JSON.stringify(clinicMeds),
        JSON.stringify(rxMeds),
        v.dietary || '',
        Number(v.charge || 0),
        Number(v.received || 0),
        runningTotalDue,
        visitTimestamp,
        pat.gender || '',
        pat.bloodGroup || '',
        pat.relation || '',
        Number(pat.deposit || 0),
        v.reference || '',
        v.isEdited ? 1 : 0,
        v.editedAt ? toSqliteTimestamp(v.editedAt) : '',
        lab?.labName || '',
        1,
      ]);
    }

    // Export non-head patients who have 0 visits (family heads with 0 visits live in master_family_ids/master_names, not as blank patient rows)
    for (const pat of patients) {
      if (exportedPatientIds.has(String(pat._id))) continue;
      const fam = familyById.get(String(pat.familyRef)) || familyByCode.get(pat.familyId) || {};
      if (pat.isHead || (fam.headPatientId && String(fam.headPatientId) === String(pat._id))) {
        continue;
      }
      insertPatientStmt.run([
        pat.name || '',
        pat.age || '',
        pat.dob || '',
        '',
        '',
        '',
        pat.phone || fam.phone || '',
        fam.headName || fam.familyId || '',
        pat.houseNo || '',
        pat.area || fam.area || '',
        JSON.stringify(pat.allergies || []),
        '[]',
        '[]',
        '{}',
        '[]',
        '[]',
        '[]',
        '',
        0,
        0,
        0,
        toSqliteTimestamp(pat.createdAt),
        pat.gender || '',
        pat.bloodGroup || '',
        pat.relation || '',
        Number(pat.deposit || 0),
        '',
        0,
        '',
        '',
        0,
      ]);
    }
    insertPatientStmt.free();

    // Export cuts
    const insertCutStmt = sqlDb.prepare(
      'INSERT INTO cut_master_entries (entry_date, company_name, amount, date_created, category, status, reference) VALUES (?, ?, ?, ?, ?, ?, ?)'
    );
    for (const c of cuts) {
      insertCutStmt.run([
        c.date || '',
        c.centerName || '',
        Number(c.amount || 0),
        toSqliteTimestamp(c.createdAt),
        c.category || 'EXTRA INCOME',
        c.status || 'Paid',
        c.reference || '',
      ]);
    }
    insertCutStmt.free();

    // Export expenses
    const insertExpStmt = sqlDb.prepare(
      'INSERT INTO expense_entries (entry_date, company_name, category, amount, is_paid, date_created, description) VALUES (?, ?, ?, ?, ?, ?, ?)'
    );
    for (const e of expenses) {
      insertExpStmt.run([
        e.date || '',
        e.companyName || '',
        e.category || '',
        Number(e.amount || 0),
        e.status === 'Paid' ? 1 : 0,
        toSqliteTimestamp(e.createdAt),
        e.description || '',
      ]);
    }
    insertExpStmt.free();

    // Export Master collections
    const masterExportMap = [
      ['medicine', 'master_medicines'],
      ['complaint', 'master_complaints'],
      ['area', 'master_societies'],
      ['ipd', 'master_ipd_details_list'],
      ['investigation', 'master_lab_types'],
      ['allergy', 'master_allergies'],
      ['sos', 'master_sos_instructions'],
      ['lab_name', 'master_lab_names'],
      ['cut_company', 'master_cut_companies'],
      ['expense_company', 'master_expense_companies'],
      ['expense_category', 'master_expense_categories'],
    ];

    for (const [type, table] of masterExportMap) {
      const docs = await getMasterModel(type).find({}).lean();
      const stmt = sqlDb.prepare(`INSERT OR IGNORE INTO "${table}" (val) VALUES (?)`);
      for (const d of docs) {
        if (d.value) stmt.run([String(d.value)]);
      }
      stmt.free();
    }

    // Export dietary -> master_advice_templates
    const dietaryDocs = await getMasterModel('dietary').find({}).lean();
    const adviceStmt = sqlDb.prepare('INSERT OR IGNORE INTO master_advice_templates (code, content) VALUES (?, ?)');
    dietaryDocs.forEach((d, idx) => {
      const code = d.shortcut || `ADV${idx + 1}`;
      if (d.value) adviceStmt.run([code, d.value]);
    });
    adviceStmt.free();

    // Reconstruct master_family_ids, master_family_addresses, master_names, master_houses, master_phones
    const famIdStmt = sqlDb.prepare('INSERT OR IGNORE INTO master_family_ids (val) VALUES (?)');
    const famAddrStmt = sqlDb.prepare(
      'INSERT OR IGNORE INTO master_family_addresses (family_id, house_no, society) VALUES (?, ?, ?)'
    );
    for (const f of families) {
      const key = f.headName || f.familyId;
      if (!key) continue;
      famIdStmt.run([key]);
      const headPat = patients.find((p) => String(p.familyRef) === String(f._id) && p.houseNo);
      famAddrStmt.run([key, headPat?.houseNo || '', f.area || '']);
    }
    famIdStmt.free();
    famAddrStmt.free();

    const nameStmt = sqlDb.prepare('INSERT OR IGNORE INTO master_names (val) VALUES (?)');
    const houseStmt = sqlDb.prepare('INSERT OR IGNORE INTO master_houses (val) VALUES (?)');
    const phoneStmt = sqlDb.prepare('INSERT OR IGNORE INTO master_phones (val) VALUES (?)');
    for (const p of patients) {
      if (p.name) nameStmt.run([p.name]);
      if (p.houseNo) houseStmt.run([p.houseNo]);
      if (p.phone) phoneStmt.run([p.phone]);
    }
    for (const f of families) {
      if (f.headName) nameStmt.run([f.headName]);
      if (f.phone) phoneStmt.run([f.phone]);
    }
    nameStmt.free();
    houseStmt.free();
    phoneStmt.free();

    sqlDb.run('COMMIT;');

    const exported = sqlDb.export();
    return Buffer.from(exported);
  } finally {
    sqlDb.close();
  }
};

