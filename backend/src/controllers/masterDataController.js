import MasterData, { getMasterModel, getAllMasterModels, MASTER_COLLECTION_MAP } from '../models/MasterData.js';
import Cut from '../models/Cut.js';
import Expense from '../models/Expense.js';
import Patient from '../models/Patient.js';
import Family from '../models/Family.js';
import Visit from '../models/Visit.js';
import { toUpperTrim } from '../utils/textUtils.js';

// Escape regex special characters
const escapeRegex = (str) => {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
};

// Update or remove an exact token inside comma-separated text fields (e.g. complaint, investigation, dietary)
const syncDelimitedField = async (Model, fieldName, exactRegex, partialRegex, newValue, isDelete) => {
  const docs = await Model.find({ [fieldName]: { $regex: partialRegex } }).select(`_id ${fieldName}`).lean();
  if (docs.length === 0) return 0;
  const ops = [];
  for (const doc of docs) {
    const raw = String(doc[fieldName] || '');
    const tokens = raw.split(',').map((t) => t.trim()).filter(Boolean);
    const nextTokens = isDelete
      ? tokens.filter((t) => !exactRegex.test(t))
      : tokens.map((t) => (exactRegex.test(t) ? newValue : t));
    const nextVal = nextTokens.join(', ');
    if (nextVal !== raw) {
      ops.push({
        updateOne: {
          filter: { _id: doc._id },
          update: { $set: { [fieldName]: nextVal } },
        },
      });
    }
  }
  if (ops.length > 0) {
    await Model.bulkWrite(ops);
  }
  return ops.length;
};

// Cascade Master Data update or delete across all linked records in the database
const cascadeMasterChange = async ({ resolvedType, oldValue, newValue = '', isDelete = false }) => {
  if (!oldValue || !oldValue.trim()) return 0;
  const escaped = escapeRegex(oldValue.trim());
  const exactRegex = new RegExp(`^${escaped}$`, 'i');
  const partialRegex = new RegExp(escaped, 'i');
  let affected = 0;

  if (resolvedType === 'cut_company') {
    const res = isDelete
      ? await Cut.deleteMany({ centerName: { $regex: exactRegex } })
      : await Cut.updateMany({ centerName: { $regex: exactRegex } }, { $set: { centerName: newValue } });
    affected += res.deletedCount || res.modifiedCount || 0;
  } else if (resolvedType === 'expense_company') {
    const res = isDelete
      ? await Expense.deleteMany({ companyName: { $regex: exactRegex } })
      : await Expense.updateMany({ companyName: { $regex: exactRegex } }, { $set: { companyName: newValue } });
    affected += res.deletedCount || res.modifiedCount || 0;
  } else if (resolvedType === 'expense_category') {
    const res = isDelete
      ? await Expense.deleteMany({ category: { $regex: exactRegex } })
      : await Expense.updateMany({ category: { $regex: exactRegex } }, { $set: { category: newValue } });
    affected += res.deletedCount || res.modifiedCount || 0;
  } else if (resolvedType === 'medicine') {
    if (isDelete) {
      const [trRes, rxRes] = await Promise.all([
        Visit.updateMany({ 'treatments.item': { $regex: exactRegex } }, { $pull: { treatments: { item: { $regex: exactRegex } } } }),
        Visit.updateMany({ 'prescriptions.medicine': { $regex: exactRegex } }, { $pull: { prescriptions: { medicine: { $regex: exactRegex } } } }),
      ]);
      affected += (trRes.modifiedCount || 0) + (rxRes.modifiedCount || 0);
    } else {
      const [trRes, rxRes] = await Promise.all([
        Visit.updateMany(
          { 'treatments.item': { $regex: exactRegex } },
          { $set: { 'treatments.$[t].item': newValue } },
          { arrayFilters: [{ 't.item': { $regex: exactRegex } }] }
        ),
        Visit.updateMany(
          { 'prescriptions.medicine': { $regex: exactRegex } },
          { $set: { 'prescriptions.$[p].medicine': newValue } },
          { arrayFilters: [{ 'p.medicine': { $regex: exactRegex } }] }
        ),
      ]);
      affected += (trRes.modifiedCount || 0) + (rxRes.modifiedCount || 0);
    }
  } else if (resolvedType === 'complaint') {
    if (isDelete) {
      const [listRes, strCount] = await Promise.all([
        Visit.updateMany({ complaintList: { $regex: exactRegex } }, { $pull: { complaintList: { $regex: exactRegex } } }),
        syncDelimitedField(Visit, 'complaint', exactRegex, partialRegex, '', true),
      ]);
      affected += (listRes.modifiedCount || 0) + strCount;
    } else {
      const [listRes, strCount] = await Promise.all([
        Visit.updateMany(
          { complaintList: { $regex: exactRegex } },
          { $set: { 'complaintList.$[c]': newValue } },
          { arrayFilters: [{ c: { $regex: exactRegex } }] }
        ),
        syncDelimitedField(Visit, 'complaint', exactRegex, partialRegex, newValue, false),
      ]);
      affected += (listRes.modifiedCount || 0) + strCount;
    }
  } else if (resolvedType === 'area') {
    const nextVal = isDelete ? '' : newValue;
    const [pAreaRes, pSocRes, fAreaRes, fSocRes] = await Promise.all([
      Patient.updateMany({ area: { $regex: exactRegex } }, { $set: { area: nextVal } }),
      Patient.updateMany({ society: { $regex: exactRegex } }, { $set: { society: nextVal } }),
      Family.updateMany({ area: { $regex: exactRegex } }, { $set: { area: nextVal } }),
      Family.updateMany({ society: { $regex: exactRegex } }, { $set: { society: nextVal } }),
    ]);
    affected += (pAreaRes.modifiedCount || 0) + (pSocRes.modifiedCount || 0) + (fAreaRes.modifiedCount || 0) + (fSocRes.modifiedCount || 0);
  } else if (resolvedType === 'ipd') {
    const res = isDelete
      ? await Visit.updateMany({ ipdDetails: { $regex: exactRegex } }, { $pull: { ipdDetails: { $regex: exactRegex } } })
      : await Visit.updateMany(
          { ipdDetails: { $regex: exactRegex } },
          { $set: { 'ipdDetails.$[i]': newValue } },
          { arrayFilters: [{ i: { $regex: exactRegex } }] }
        );
    affected += res.modifiedCount || 0;
  } else if (resolvedType === 'investigation') {
    if (isDelete) {
      const [listRes, strCount] = await Promise.all([
        Visit.updateMany({ 'investigationList.reportType': { $regex: exactRegex } }, { $pull: { investigationList: { reportType: { $regex: exactRegex } } } }),
        syncDelimitedField(Visit, 'investigation', exactRegex, partialRegex, '', true),
      ]);
      affected += (listRes.modifiedCount || 0) + strCount;
    } else {
      const [listRes, strCount] = await Promise.all([
        Visit.updateMany(
          { 'investigationList.reportType': { $regex: exactRegex } },
          { $set: { 'investigationList.$[inv].reportType': newValue } },
          { arrayFilters: [{ 'inv.reportType': { $regex: exactRegex } }] }
        ),
        syncDelimitedField(Visit, 'investigation', exactRegex, partialRegex, newValue, false),
      ]);
      affected += (listRes.modifiedCount || 0) + strCount;
    }
  } else if (resolvedType === 'lab_name') {
    const nextVal = isDelete ? '' : newValue;
    const res = await Visit.updateMany(
      { 'investigationList.labName': { $regex: exactRegex } },
      { $set: { 'investigationList.$[inv].labName': nextVal } },
      { arrayFilters: [{ 'inv.labName': { $regex: exactRegex } }] }
    );
    affected += res.modifiedCount || 0;
  } else if (resolvedType === 'allergy') {
    if (isDelete) {
      const [pRes, vRes] = await Promise.all([
        Patient.updateMany({ allergies: { $regex: exactRegex } }, { $pull: { allergies: { $regex: exactRegex } } }),
        Visit.updateMany({ allergies: { $regex: exactRegex } }, { $pull: { allergies: { $regex: exactRegex } } }),
      ]);
      affected += (pRes.modifiedCount || 0) + (vRes.modifiedCount || 0);
    } else {
      const [pRes, vRes] = await Promise.all([
        Patient.updateMany(
          { allergies: { $regex: exactRegex } },
          { $set: { 'allergies.$[a]': newValue } },
          { arrayFilters: [{ a: { $regex: exactRegex } }] }
        ),
        Visit.updateMany(
          { allergies: { $regex: exactRegex } },
          { $set: { 'allergies.$[a]': newValue } },
          { arrayFilters: [{ a: { $regex: exactRegex } }] }
        ),
      ]);
      affected += (pRes.modifiedCount || 0) + (vRes.modifiedCount || 0);
    }
  } else if (resolvedType === 'sos') {
    const nextVal = isDelete ? '' : newValue;
    const res = await Visit.updateMany(
      { 'prescriptions.sosInstruction': { $regex: exactRegex } },
      { $set: { 'prescriptions.$[p].sosInstruction': nextVal } },
      { arrayFilters: [{ 'p.sosInstruction': { $regex: exactRegex } }] }
    );
    affected += res.modifiedCount || 0;
  } else if (resolvedType === 'dietary') {
    affected += await syncDelimitedField(Visit, 'dietary', exactRegex, partialRegex, newValue, isDelete);
  }

  return affected;
};

// Auto-save helper: adds new entry if it doesn't exist
// Automatically splits comma-separated values for complaints and investigations
// so composite strings are never stored into Master Data
export const autoSaveMasterItem = async (type, value, shortcut = '', category = '') => {
  if (!value || typeof value !== 'string') return;
  // Dietary items and deprecated society category are not auto-saved to Master Data
  if (!type || type === 'dietary' || type === 'society') return;
  const trimmed = value.trim();
  if (!trimmed) return;

  // If multiple items are separated by comma, process each individual word/term
  if ((type === 'complaint' || type === 'investigation') && trimmed.includes(',')) {
    const tokens = trimmed.split(',').map((t) => t.trim()).filter(Boolean);
    for (const token of tokens) {
      await autoSaveMasterItem(type, token, shortcut, category);
    }
    return;
  }

  try {
    const Model = getMasterModel(type);
    const isDedicated = Boolean(MASTER_COLLECTION_MAP[String(type || '').trim().toLowerCase()]);
    const findQuery = isDedicated
      ? { value: { $regex: new RegExp(`^${escapeRegex(trimmed)}$`, 'i') } }
      : { type, value: { $regex: new RegExp(`^${escapeRegex(trimmed)}$`, 'i') } };

    const existing = await Model.findOne(findQuery);
    if (!existing) {
      await Model.create({
        type,
        value: type === 'dietary' ? trimmed : toUpperTrim(trimmed),
        shortcut: toUpperTrim(shortcut),
        category: toUpperTrim(category),
      });
    } else if (category && !existing.category) {
      existing.category = toUpperTrim(category);
      await existing.save();
    }
  } catch (err) {
    if (err.code !== 11000) {
      console.error(`Error auto-saving master data [${type}]:`, err.message);
    }
  }
};

// Clean up any legacy composite entries with commas in Master Data
export const cleanupCompositeMasterData = async () => {
  try {
    const compositeItems = await MasterData.find({
      type: { $in: ['complaint', 'investigation'] },
      value: { $regex: /,/ },
    });
    for (const item of compositeItems) {
      const parts = item.value.split(',').map((p) => p.trim()).filter(Boolean);
      for (const part of parts) {
        await autoSaveMasterItem(item.type, part);
      }
      await MasterData.findByIdAndDelete(item._id);
    }
    if (compositeItems.length > 0) {
      console.log(`[Master Data] Cleaned up ${compositeItems.length} composite items.`);
    }

    // Seed default clinical dietary suggestions if none exist
    const DietaryModel = getMasterModel('dietary');
    const dietaryCount = await DietaryModel.countDocuments({});
    if (dietaryCount === 0) {
      const defaultDietary = [
        { value: 'Light & easily digestible diet (Khichdi, Soup, Dalia)', shortcut: 'DIET-LIGHT' },
        { value: 'Strict diabetic diet (Avoid sugar, sweets, potatoes, rice)', shortcut: 'DIET-DIAB' },
        { value: 'Low salt diet - Avoid papad, pickles, processed snacks (BP Care)', shortcut: 'DIET-BP' },
        { value: 'Avoid spicy, sour, oily & fried foods (Acidity / Gastritis Care)', shortcut: 'DIET-ACID' },
        { value: 'Drink plenty of boiled warm water (2-3 Litres daily)', shortcut: 'DIET-WATER' },
        { value: 'High fiber diet - Green leafy vegetables, salads & fresh fruits', shortcut: 'DIET-FIBER' },
        { value: 'Avoid cold beverages, refrigerated items & ice', shortcut: 'DIET-COLD' },
        { value: 'Soft bland diet with adequate oral hydration (ORS / Liquids)', shortcut: 'DIET-ORS' },
      ];
      for (const d of defaultDietary) {
        await DietaryModel.create({
          type: 'dietary',
          value: d.value,
          shortcut: d.shortcut,
        });
      }
      console.log('[Master Data] Seeded default clinical dietary advice items.');
    }

    // Ensure all 11 Sidebar Navigation shortcuts (F1–F11) + workflow shortcuts exist without collisions
    const NavModel = getMasterModel('navigation');
    const sidebarNavDefaults = [
      { value: 'Dashboard (Clinical Overview & OPD Stats)', shortcut: 'F1', match: /dashboard/i },
      { value: 'Family Head Reg. (Register Family Head)', shortcut: 'F2', match: /family\s*head/i },
      { value: 'Add Member (Add Patient to Existing Family)', shortcut: 'F3', match: /add\s*member|family\s*member/i },
      { value: 'Patient Record (OPD Consultation & Clinical History)', shortcut: 'F4', match: /patient\s*record|opd\s*consultation/i },
      { value: 'Recent History (View Past Patient Visits & Billing)', shortcut: 'F5', match: /recent\s*history/i },
      { value: 'Reports & Due (Financial, Billing & Patient Logs)', shortcut: 'F6', match: /^reports/i },
      { value: 'Master Data (Medicines, Diagnoses & Configuration)', shortcut: 'F7', match: /master\s*data/i },
      { value: 'Cut Master (Diagnostic Center Commission Tracker)', shortcut: 'F8', match: /cut\s*master|commission/i },
      { value: 'Expense Master (Clinic Expenses & Cash Ledger)', shortcut: 'F9', match: /expense\s*master/i },
      { value: 'Medical Certificate (Generate & Print Certificates)', shortcut: 'F10', match: /medical\s*certificate/i },
      { value: 'Doctor Profile (Manage Credentials & Clinic Settings)', shortcut: 'F11', match: /doctor\s*profile/i },
    ];
    const existingNavs = await NavModel.find({}).lean();
    const fKeys = existingNavs.map((n) => String(n.shortcut || '').trim().toUpperCase()).filter((k) => /^F\d+$/.test(k));
    const hasCollision = new Set(fKeys).size !== fKeys.length;
    const missingSidebar = sidebarNavDefaults.some((def) => !existingNavs.some((n) => def.match.test(n.value || '')));

    if (existingNavs.length === 0) {
      const defaultNav = [
        ...sidebarNavDefaults.map(({ value, shortcut }) => ({ value, shortcut })),
        { value: 'Universal Search Bar (Search Patient, FAM ID, Mobile, Area)', shortcut: '/' },
        { value: 'New Case Entry (Open New Visit in Patient Record)', shortcut: 'Alt+N' },
        { value: 'Save Case Entry (Save Clinical Visit without Printing)', shortcut: 'Ctrl+S' },
        { value: 'Save & Print Prescription (Save Visit & Open Clean Letterhead)', shortcut: 'Ctrl+Enter' },
      ];
      for (const n of defaultNav) {
        await NavModel.create({
          type: 'navigation',
          value: n.value,
          shortcut: n.shortcut,
        });
      }
      console.log('[Master Data] Seeded default navigation shortcuts (F1-F11).');
    } else if (hasCollision || missingSidebar) {
      for (const def of sidebarNavDefaults) {
        const existing = existingNavs.find((n) => def.match.test(n.value || ''));
        if (existing) {
          if (hasCollision && String(existing.shortcut || '').trim().toUpperCase() !== def.shortcut) {
            await NavModel.findByIdAndUpdate(existing._id, { shortcut: def.shortcut });
          }
        } else {
          await NavModel.create({
            type: 'navigation',
            value: def.value,
            shortcut: def.shortcut,
          });
        }
      }
      console.log('[Master Data] Synchronized sidebar navigation shortcuts (F1-F11) without collisions.');
    }

    // Migrate legacy 'center' and 'company' MasterData entries to dedicated collections
    const legacyCenters = await MasterData.find({ type: 'center' });
    for (const c of legacyCenters) {
      await autoSaveMasterItem('cut_company', c.value, c.shortcut);
      await MasterData.findByIdAndDelete(c._id);
    }
    const legacyCompanies = await MasterData.find({ type: 'company' });
    for (const comp of legacyCompanies) {
      await autoSaveMasterItem('expense_company', comp.value, comp.shortcut);
      await MasterData.findByIdAndDelete(comp._id);
    }

    // Remove deprecated individual expense_category / cut_category master records
    await MasterData.deleteMany({ type: { $in: ['expense_category', 'cut_category'] } });
    try {
      const cols = await MasterData.db.db.listCollections({ name: 'master_expense_categories' }).toArray();
      if (cols.length > 0) {
        await MasterData.db.db.dropCollection('master_expense_categories');
      }
    } catch (dropErr) {
      // Ignore if collection does not exist
    }

    // Sync existing Cut & Expense records into Master Data if their collections are empty
    const CutCompanyModel = getMasterModel('cut_company');
    if ((await CutCompanyModel.countDocuments({})) === 0) {
      const cutCenters = await Cut.distinct('centerName');
      for (const center of cutCenters) {
        if (center && String(center).trim()) {
          await autoSaveMasterItem('cut_company', String(center));
        }
      }
    }

    const ExpenseCompanyModel = getMasterModel('expense_company');
    if ((await ExpenseCompanyModel.countDocuments({})) === 0) {
      const expDocs = await Expense.find({ companyName: { $ne: '' } }).select('companyName category').lean();
      for (const exp of expDocs) {
        if (exp.companyName && String(exp.companyName).trim()) {
          await autoSaveMasterItem('expense_company', String(exp.companyName), '', String(exp.category || ''));
        }
      }
    } else {
      // Backfill missing category on any existing expense_company items from Expense history
      const missingCatCompanies = await ExpenseCompanyModel.find({
        $or: [{ category: { $exists: false } }, { category: '' }, { category: null }],
      });
      for (const compDoc of missingCatCompanies) {
        if (!compDoc.value) continue;
        const latestExp = await Expense.findOne({
          companyName: { $regex: new RegExp(`^${escapeRegex(compDoc.value.trim())}$`, 'i') },
          category: { $nin: ['', null] },
        })
          .sort({ createdAt: -1 })
          .select('category')
          .lean();
        if (latestExp?.category) {
          compDoc.category = toUpperTrim(latestExp.category);
          await compDoc.save();
        }
      }
    }
  } catch (e) {
    console.error('Error cleaning composite master data:', e.message);
  }
};

// @desc    Get Master Data items with pagination & search
// @route   GET /api/master-data
// @access  Private (Doctor)
export const getMasterItems = async (req, res) => {
  try {
    const { type, search } = req.query;
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.max(1, parseInt(req.query.limit) || 10);
    const skip = (page - 1) * limit;

    const query = {};
    const Model = type ? getMasterModel(type) : MasterData;
    const isDedicated = Boolean(type && MASTER_COLLECTION_MAP[String(type).trim().toLowerCase()]);

    if (type) {
      if (!isDedicated) query.type = type;
      if (type === 'navigation') {
        const navCount = await Model.countDocuments(query);
        if (navCount === 0) {
          const defaultNav = [
            { value: 'Family Head Reg. (Register Family Head)', shortcut: 'F1' },
            { value: 'Add Member (Add Patient to Existing Family)', shortcut: 'F2' },
            { value: 'Patient Record (OPD Consultation & Clinical History)', shortcut: 'F3' },
            { value: 'Dashboard (Clinical Overview & OPD Stats)', shortcut: 'F4' },
            { value: 'Reports (Financial, Billing & Patient Logs)', shortcut: 'F5' },
            { value: 'Medical Certificate (Generate & Print Certificates)', shortcut: 'F6' },
            { value: 'Master Data (Medicines, Diagnoses & Configuration)', shortcut: 'F7' },
            { value: 'Doctor Profile (Manage Credentials & Clinic Settings)', shortcut: 'F8' },
            { value: 'Universal Search Bar (Search Patient, FAM ID, Mobile, Area)', shortcut: '/' },
            { value: 'New Case Entry (Open New Visit in Patient Record)', shortcut: 'Alt+N' },
            { value: 'Save Case Entry (Save Clinical Visit without Printing)', shortcut: 'Ctrl+S' },
            { value: 'Save & Print Prescription (Save Visit & Open Clean Letterhead)', shortcut: 'Ctrl+Enter' },
          ];
          for (const n of defaultNav) {
            await Model.create({
              type: 'navigation',
              value: n.value,
              shortcut: n.shortcut,
            });
          }
        }
      }
    }

    if (search && search.trim()) {
      const regex = new RegExp(escapeRegex(search.trim()), 'i');
      query.$or = [
        { value: regex },
        { shortcut: regex },
        { category: regex },
      ];
    }

    const total = await Model.countDocuments(query);
    let items = await Model.find(query)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit);

    if (search && search.trim()) {
      const term = search.trim().toUpperCase();
      items.sort((a, b) => {
        const aShort = (a.shortcut || '').toUpperCase();
        const bShort = (b.shortcut || '').toUpperCase();
        const aVal = (a.value || '').toUpperCase();
        const bVal = (b.value || '').toUpperCase();

        const aExact = aShort === term ? 0 : 1;
        const bExact = bShort === term ? 0 : 1;
        if (aExact !== bExact) return aExact - bExact;

        const aShortStarts = aShort.startsWith(term) ? 0 : 1;
        const bShortStarts = bShort.startsWith(term) ? 0 : 1;
        if (aShortStarts !== bShortStarts) return aShortStarts - bShortStarts;

        const aValStarts = aVal.startsWith(term) ? 0 : 1;
        const bValStarts = bVal.startsWith(term) ? 0 : 1;
        if (aValStarts !== bValStarts) return aValStarts - bValStarts;

        return 0;
      });
    }

    return res.status(200).json({
      success: true,
      count: items.length,
      total,
      page,
      totalPages: Math.ceil(total / limit) || 1,
      data: items,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Failed to retrieve master data',
      error: error.message,
    });
  }
};

// @desc    Create new Master Data item
// @route   POST /api/master-data
// @access  Private
export const addMasterItem = async (req, res) => {
  try {
    const { type, value, shortcut, category } = req.body;

    if (!type || !value) {
      return res.status(400).json({
        success: false,
        message: 'Category type and name/value are required',
      });
    }

    const trimmedValue = type === 'dietary' ? value.trim() : toUpperTrim(value);
    const trimmedShortcut = toUpperTrim(shortcut);
    const trimmedCategory = toUpperTrim(category);
    const Model = getMasterModel(type);
    const isDedicated = Boolean(MASTER_COLLECTION_MAP[String(type || '').trim().toLowerCase()]);

    const findQuery = isDedicated
      ? { value: { $regex: new RegExp(`^${escapeRegex(trimmedValue)}$`, 'i') } }
      : { type, value: { $regex: new RegExp(`^${escapeRegex(trimmedValue)}$`, 'i') } };

    const existing = await Model.findOne(findQuery);

    if (existing) {
      return res.status(400).json({
        success: false,
        message: `"${trimmedValue}" already exists under ${type}`,
        item: existing,
      });
    }

    const newItem = await Model.create({
      type,
      value: trimmedValue,
      shortcut: trimmedShortcut,
      category: trimmedCategory,
    });

    return res.status(201).json({
      success: true,
      message: 'Master item added successfully',
      data: newItem,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Failed to add master item',
      error: error.message,
    });
  }
};

// @desc    Update Master Data item
// @route   PUT /api/master-data/:id
// @access  Private
export const updateMasterItem = async (req, res) => {
  try {
    const { value, shortcut, category, type } = req.body;
    let item = null;
    let resolvedType = type ? String(type).trim().toLowerCase() : '';
    if (resolvedType && MASTER_COLLECTION_MAP[resolvedType]) {
      item = await getMasterModel(resolvedType).findById(req.params.id);
    }
    if (!item) {
      for (const { type: t, model } of getAllMasterModels()) {
        item = await model.findById(req.params.id);
        if (item) {
          resolvedType = t;
          break;
        }
      }
    }
    if (!item) {
      item = await MasterData.findById(req.params.id);
      if (item && item.type) resolvedType = String(item.type).trim().toLowerCase();
    }

    if (!item) {
      return res.status(404).json({
        success: false,
        message: 'Master item not found',
      });
    }

    const oldValue = item.value;
    const oldCategory = item.category || '';
    if (value && value.trim()) {
      item.value = item.type === 'dietary' ? value.trim() : toUpperTrim(value);
    }
    if (shortcut !== undefined) {
      item.shortcut = toUpperTrim(shortcut);
    }
    if (category !== undefined) {
      item.category = toUpperTrim(category);
    }

    await item.save();

    // Cascade rename/category update to all linked records across collections for consistency
    if (oldValue && item.value && oldValue !== item.value) {
      await cascadeMasterChange({
        resolvedType,
        oldValue,
        newValue: item.value,
        isDelete: false,
      });
    }
    if (resolvedType === 'expense_company' && item.value && item.category && oldCategory !== item.category) {
      const companyRegex = new RegExp(`^${escapeRegex(item.value.trim())}$`, 'i');
      await Expense.updateMany({ companyName: { $regex: companyRegex } }, { $set: { category: item.category } });
    }

    return res.status(200).json({
      success: true,
      message: 'Master item updated successfully',
      data: item,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Failed to update master item',
      error: error.message,
    });
  }
};

// @desc    Delete Master Data item
// @route   DELETE /api/master-data/:id
// @access  Private
export const deleteMasterItem = async (req, res) => {
  try {
    const type = req.query.type || req.body?.type;
    let item = null;
    let resolvedType = type ? String(type).trim().toLowerCase() : '';
    if (resolvedType && MASTER_COLLECTION_MAP[resolvedType]) {
      item = await getMasterModel(resolvedType).findByIdAndDelete(req.params.id);
    }
    if (!item) {
      for (const { type: t, model } of getAllMasterModels()) {
        item = await model.findByIdAndDelete(req.params.id);
        if (item) {
          resolvedType = t;
          break;
        }
      }
    }
    if (!item) {
      item = await MasterData.findByIdAndDelete(req.params.id);
      if (item && item.type) resolvedType = String(item.type).trim().toLowerCase();
    }

    if (!item) {
      return res.status(404).json({
        success: false,
        message: 'Master item not found',
      });
    }

    // Cascade delete across all linked records using this deleted Master Data item
    const deletedLinkedCount = await cascadeMasterChange({
      resolvedType,
      oldValue: item.value,
      isDelete: true,
    });

    return res.status(200).json({
      success: true,
      deletedLinkedCount,
      message:
        deletedLinkedCount > 0
          ? `Master item deleted along with ${deletedLinkedCount} linked record(s)`
          : 'Master item deleted successfully',
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Failed to delete master item',
      error: error.message,
    });
  }
};
