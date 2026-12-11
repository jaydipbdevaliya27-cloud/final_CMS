import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useAuth } from '../context/AuthContext';
import { patientAPI, visitAPI, masterDataAPI, familyAPI, labReportAPI } from '../services/api';
import {
  MasterDataInput,
  preloadMasterData,
  invalidateMasterCache,
  resolveMasterShortcut,
} from '../components/common/MasterDataInput';
import {
  preloadPatients,
  searchPatientsInMemory,
  searchFamiliesInMemory,
  updateCachedPatient,
  removeCachedPatient,
} from '../utils/patientCache';
import { useDebounce } from '../hooks/useDebounce';
import { calculateContinuousAge, getPatientDisplayAge } from '../utils/ageUtils';
import { InvestigationReportModal } from '../components/reports/InvestigationReportModal';
import {
  ALL_LAB_TESTS,
  LAB_FINDING_BOXES,
  extractFlatLabValues,
  extractFlatLabFindings,
} from '../utils/labReportConfig';
import {
  Search,
  User,
  Trash2,
  Edit3,
  Calendar,
  FileText,
  Plus,
  Minus,
  Printer,
  X,
  CheckCircle,
  AlertCircle,
  Save,
  Columns,
  Rows,
  GripHorizontal,
  GripVertical,
  Activity,
  Pill,
  Stethoscope,
  Receipt,
  Users,
  UserPlus,
  ExternalLink,
  Languages,
  UtensilsCrossed,
  Syringe,
  FlaskConical,
  ShieldAlert,
  ChevronDown,
  ChevronRight,
  Clock,
  Eye,
} from 'lucide-react';

// Format human-readable dosage instructions in selected language
const formatDoseInstruction = (m, n, e, ng, timing, langKey, sosInstruction = '') => {
  const mVal = String(m ?? '').trim();
  const nVal = String(n ?? '').trim();
  const eVal = String(e ?? '').trim();
  const ngVal = String(ng ?? '').trim();
  const isBf = timing === 'BF';
  const isSos = timing === 'SOS';

  if (isSos) {
    const customText = sosInstruction ? ` (${sosInstruction})` : '';
    if (langKey === 'hi') return `ज़रूरत पड़ने पर (SOS)${customText}`;
    if (langKey === 'gu') return `જરૂર પડ્યે (SOS)${customText}`;
    return `As Needed (SOS)${customText}`;
  }

  const parts = [];

  if (langKey === 'hi') {
    if (mVal && mVal !== '0') parts.push(`${mVal} सुबह (Morning)`);
    if (nVal && nVal !== '0') parts.push(`${nVal} दोपहर (Afternoon)`);
    if (eVal && eVal !== '0') parts.push(`${eVal} शाम (Evening)`);
    if (ngVal && ngVal !== '0') parts.push(`${ngVal} रात (Night)`);
    const timingStr = isBf ? 'खाने से पहले (भूखे पेट)' : 'खाने के बाद';
    const doseText = parts.length > 0 ? parts.join(', ') : 'डॉक्टर के निर्देशानुसार';
    return `${doseText} — ${timingStr}`;
  }

  if (langKey === 'gu') {
    if (mVal && mVal !== '0') parts.push(`${mVal} સવારે (Morning)`);
    if (nVal && nVal !== '0') parts.push(`${nVal} બપોરે (Afternoon)`);
    if (eVal && eVal !== '0') parts.push(`${eVal} સાંજે (Evening)`);
    if (ngVal && ngVal !== '0') parts.push(`${ngVal} રાત્રે (Night)`);
    const timingStr = isBf ? 'જમ્યા પહેલાં (ભૂખ્યા પેટે)' : 'જમ્યા પછી';
    const doseText = parts.length > 0 ? parts.join(', ') : 'ડોક્ટરની સલાહ મુજબ';
    return `${doseText} — ${timingStr}`;
  }

  // English default
  if (mVal && mVal !== '0') parts.push(`${mVal} Morning`);
  if (nVal && nVal !== '0') parts.push(`${nVal} Afternoon`);
  if (eVal && eVal !== '0') parts.push(`${eVal} Evening`);
  if (ngVal && ngVal !== '0') parts.push(`${ngVal} Night`);
  const timingStr = isBf ? 'Before Food' : 'After Food';
  const doseText = parts.length > 0 ? parts.join(', ') : 'As Directed';
  return `${doseText} — ${timingStr}`;
};

const RX_TRANSLATIONS = {
  en: {
    langKey: 'en',
    langName: 'English',
    flag: '',
    patientLabel: 'Patient:',
    dateLabel: 'Date:',
    ageLabel: 'Age:',
    bpLabel: 'B.P.:',
    mobileLabel: 'Mobile:',
    sugarLabel: 'Sugar:',
    colMedicine: 'Medicine Name',
    colQty: 'Qty',
    colDose: 'Dose',
    colInstruction: 'Instruction',
    morning: 'Morning',
    noon: 'Noon',
    evening: 'Evening',
    night: 'Night',
    beforeFood: 'Before Food',
    afterFood: 'After Food',
    asNeeded: 'As Needed (SOS)',
    feverSos: 'When Fever / SOS',
    dietaryTitle: 'DIETARY SUGGESTIONS',
    adviceTitle: 'ADVICE / PRECAUTIONS:',
    defaultAdvice: '---Avoid heavy grains (Roti, Bhakhri), potatoes, milk. Have Dal-Rice, Khichdi, Buttermilk, Curd, Lemon water, Sweet lime/Pineapple juice, Lassi in plenty.---',
    noPrescription: 'No medical store prescription prescribed for this visit.',
    footerAdvice: '* Please take medicines on time as prescribed.',
    opdTimings: 'OPD Hours: Mon - Sat (9:00 AM - 1:00 PM, 5:00 PM - 9:00 PM)',
    timingHelp: (m, n, e, ng, timing, sosInstruction) => formatDoseInstruction(m, n, e, ng, timing, 'en', sosInstruction),
  },
  hi: {
    langKey: 'hi',
    langName: 'हिंदी',
    flag: '',
    patientLabel: 'मरीज़ का नाम:',
    dateLabel: 'दिनांक:',
    ageLabel: 'उम्र:',
    bpLabel: 'बी.पी.:',
    mobileLabel: 'मोबाइल:',
    sugarLabel: 'शुगर:',
    colMedicine: 'दवा का नाम',
    colQty: 'मात्रा',
    colDose: 'खुराक',
    colInstruction: 'निर्देश',
    morning: 'सुबह',
    noon: 'दोपहर',
    evening: 'शाम',
    night: 'रात',
    beforeFood: 'खाने से पहले (भूखे पेट)',
    afterFood: 'खाने के बाद',
    asNeeded: 'ज़रूरत पड़ने पर (SOS)',
    feverSos: 'बुखार आने पर (SOS)',
    dietaryTitle: 'आहार एवं परहेज़ संबंधी सलाह:',
    adviceTitle: 'सलाह एवं परहेज़ (ADVICE):',
    defaultAdvice: '---अनाज [रोटी, भाखरी, रोटला], आलू, दूध न लें----- ---दाल-चावल, खिचड़ी, छाछ, दही, नींबू पानी, मौसंबी का जूस, पाइनएप्पल का जूस, लस्सी ज्यादा लें---',
    noPrescription: 'इस विज़िट के लिए कोई दवा नहीं लिखी गई है।',
    footerAdvice: '* कृपया दवाइयाँ समय पर और निर्देशानुसार लें।',
    opdTimings: 'ओपीडी समय: सोम - शनि (सुबह 9:00 - 1:00, शाम 5:00 - 9:00)',
    timingHelp: (m, n, e, ng, timing, sosInstruction) => formatDoseInstruction(m, n, e, ng, timing, 'hi', sosInstruction),
  },
  gu: {
    langKey: 'gu',
    langName: 'ગુજરાતી',
    flag: '',
    patientLabel: 'દર્દીનું નામ:',
    dateLabel: 'તારીખ:',
    ageLabel: 'ઉંમર:',
    bpLabel: 'બી.પી.:',
    mobileLabel: 'મોબાઇલ:',
    sugarLabel: 'શુગર:',
    colMedicine: 'દવાનું નામ',
    colQty: 'જથ્થો',
    colDose: 'માત્રા',
    colInstruction: 'સૂચના',
    morning: 'સવાર',
    noon: 'બપોર',
    evening: 'સાંજ',
    night: 'રાત',
    beforeFood: 'જમ્યા પહેલા',
    afterFood: 'જમ્યા પછી',
    asNeeded: 'જરૂર પડ્યે (SOS)',
    feverSos: 'તાવ આવે ત્યારે (SOS)',
    dietaryTitle: 'ખોરાક અને પરેજી અંગેની સૂચનાઓ:',
    adviceTitle: 'સૂચન / પરહેજ (ADVICE):',
    defaultAdvice: '---અનાજ [ રોટલી , ભાખરી , રોટલો ] , બટાકા , દૂધ ના લેવુ----- --- દાળ ભાત, ખીચડી , છાશ, દહીં, લીંબુ પાણી, મોસંબી નુ જ્યુસ, પાઈનેપલ નુ જ્યુસ, લસ્સી વધારે લેવી---',
    noPrescription: 'આ મુલાકાત માટે કોઈ દવા લખેલ નથી.',
    footerAdvice: '* કૃપા કરીને દવાઓ સમયસર અને સૂચના મુજબ લો.',
    opdTimings: 'ઓપીડી સમય: સોમ - શનિ (સવારે 9:00 - 1:00, સાંજે 5:00 - 9:00)',
    timingHelp: (m, n, e, ng, timing, sosInstruction) => formatDoseInstruction(m, n, e, ng, timing, 'gu', sosInstruction),
  },
};

const formatRxDate = (dateVal) => {
  if (!dateVal) return new Date().toLocaleDateString('en-GB');
  try {
    const d = new Date(dateVal);
    if (isNaN(d.getTime())) return dateVal;
    return d.toLocaleDateString('en-GB');
  } catch (e) {
    return dateVal;
  }
};

const PRINT_LANGUAGES = [
  {
    key: 'gu',
    title: 'ગુજરાતી (Gujarati)',
    sub: 'સવાર-બપોર-સાંજ-રાત, જમ્યા પહેલા / જમ્યા પછી, પરહેજ',
    code: 'IN',
    color: '#166534',
    bg: '#F0FDF4',
    border: '#86EFAC',
  },
  {
    key: 'hi',
    title: 'हिंदी (Hindi)',
    sub: 'सुबह-दोपहर-शाम-रात, खाने से पहले / खाने के बाद, परहेज़',
    code: 'IN',
    color: '#9A3412',
    bg: '#FFF7ED',
    border: '#FED7AA',
  },
  {
    key: 'en',
    title: 'English',
    sub: 'Morning-Noon-Evening-Night, Before/After Food, Advice',
    code: 'GB',
    color: '#1E40AF',
    bg: '#EFF6FF',
    border: '#BFDBFE',
  },
];

export const PatientRecord = ({
  selectedPatientId,
  onNavigateToAddMember,
  isActiveTab = true,
  initialPatientForNewCase = null,
  initialVisitToEdit = null,
  onClearNavigationCase = null,
}) => {
  const { doctor } = useAuth();
  // --- Search & Patient State ---
  const [patientSearch, setPatientSearch] = useState('');
  const debouncedSearch = useDebounce(patientSearch, 50);
  const [searchResults, setSearchResults] = useState([]);
  const [isSearching, setIsSearching] = useState(false);
  const [showSearchDropdown, setShowSearchDropdown] = useState(false);
  const [patientHighlightIndex, setPatientHighlightIndex] = useState(0);
  const searchWrapRef = useRef(null);
  const patientDropdownRef = useRef(null);
  const [patientDropdownPos, setPatientDropdownPos] = useState(null);
  const patientSearchInputRef = useRef(null);
  const ageInputRef = useRef(null);
  const genderSelectRef = useRef(null);
  const dobInputRef = useRef(null);
  const phoneInputRef = useRef(null);
  const houseNoInputRef = useRef(null);
  const societyInputRef = useRef(null);
  const [recentPatientsList, setRecentPatientsList] = useState([]);

  // --- Family Head Selection State for New Patients ---
  const [familyHeadName, setFamilyHeadName] = useState('');
  const [selectedFamily, setSelectedFamily] = useState(null);
  const [familyHeadResults, setFamilyHeadResults] = useState([]);
  const [showFamilyHeadDropdown, setShowFamilyHeadDropdown] = useState(false);
  const [familyHeadHighlightIndex, setFamilyHeadHighlightIndex] = useState(-1);
  const familyHeadWrapRef = useRef(null);
  const familyHeadInputRef = useRef(null);

  const [currentPatient, setCurrentPatient] = useState(null);
  const [patientVisits, setPatientVisits] = useState([]);
  const [dropdownVisitsMap, setDropdownVisitsMap] = useState({});
  const [loadingVisits, setLoadingVisits] = useState(false);
  const [toastMessage, setToastMessage] = useState({ text: '', type: 'success' });

  // --- Layout Mode State ---
  // 'stacked' = Top Case Entry + Bottom History
  // 'side-by-side' = Left Case Entry + Right History
  const [layoutMode, setLayoutMode] = useState('stacked');
  const splitContainerRef = useRef(null);
  const bpInputRef = useRef(null);
  const sugarInputRef = useRef(null);
  const otherInputRef = useRef(null);
  const caseFormPaneRef = useRef(null);

  const handlePatientDetailEnter = (e, value, nextRef) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.altKey && String(value || '').trim()) {
      e.preventDefault();
      nextRef?.current?.focus();
      nextRef?.current?.select?.();
    }
  };

  // Refs for keyboard navigation: Left Column Clinical Cards & Billing
  const allergyInputRef = useRef(null);
  const complaintInputRef = useRef(null);
  const investigationInputRef = useRef(null);
  const labNameInputRef = useRef(null);
  const ipdInputRef = useRef(null);
  const chargeInputRef = useRef(null);
  const receivedInputRef = useRef(null);
  const saveBtnRef = useRef(null);
  const savePrintBtnRef = useRef(null);

  // Refs for keyboard navigation: Clinic Medicine
  const clinicMedInputRef = useRef(null);
  const clinicMedQtyRef = useRef(null);
  const clinicMedMorningRef = useRef(null);
  const clinicMedNoonRef = useRef(null);
  const clinicMedEveningRef = useRef(null);

  // Refs for keyboard navigation: Prescription
  const rxMedInputRef = useRef(null);
  const rxQtyRef = useRef(null);
  const rxMorningRef = useRef(null);
  const rxNoonRef = useRef(null);
  const rxEveningRef = useRef(null);
  const rxNightRef = useRef(null);
  const rxTimingRef = useRef(null);

  // --- Modals State ---
  const [showEditModal, setShowEditModal] = useState(false);
  const [editFormData, setEditFormData] = useState({});
  const [editHeadSearch, setEditHeadSearch] = useState('');
  const [editHeadResults, setEditHeadResults] = useState([]);
  const [showEditHeadDropdown, setShowEditHeadDropdown] = useState(false);
  const [editSelectedFamily, setEditSelectedFamily] = useState(null);
  const [editFamilyAction, setEditFamilyAction] = useState('keep');
  const [pendingHeadChange, setPendingHeadChange] = useState(null);
  const [savingHeadChange, setSavingHeadChange] = useState(false);
  const [editSaving, setEditSaving] = useState(false);

  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [deletingPatient, setDeletingPatient] = useState(false);

  const [printVisit, setPrintVisit] = useState(null);
  const [showPrintModal, setShowPrintModal] = useState(false);
  const [showLanguageModal, setShowLanguageModal] = useState(false);
  const [languageHighlightIndex, setLanguageHighlightIndex] = useState(0);
  const languageHighlightIndexRef = useRef(0);
  const [pendingPrintVisit, setPendingPrintVisit] = useState(null);
  const [printLanguage, setPrintLanguage] = useState(() => {
    try {
      return localStorage.getItem('cms_print_lang') || 'gu';
    } catch (e) {
      return 'gu';
    }
  });

  // Keep keyboard highlight index synchronized with current active language when modal opens
  useEffect(() => {
    if (showLanguageModal) {
      const idx = PRINT_LANGUAGES.findIndex((l) => l.key === printLanguage);
      const chosenIdx = idx >= 0 ? idx : 0;
      setLanguageHighlightIndex(chosenIdx);
      languageHighlightIndexRef.current = chosenIdx;
      // Blur any active element so arrow keys & Enter navigate the modal immediately without input interference
      if (document.activeElement && typeof document.activeElement.blur === 'function') {
        document.activeElement.blur();
      }
    }
  }, [showLanguageModal, printLanguage]);
  const [printMode, setPrintMode] = useState(() => {
    try {
      return localStorage.getItem('cms_print_mode') || 'padOnly';
    } catch (e) {
      return 'padOnly';
    }
  });

  const handlePrintModeChange = (mode) => {
    setPrintMode(mode);
    try {
      localStorage.setItem('cms_print_mode', mode);
    } catch (e) { }
  };
  const [printDietary, setPrintDietary] = useState('');
  const [masterDietaryList, setMasterDietaryList] = useState([]);

  // Trigger print in selected language (Gujarati, Hindi, English)
  const triggerPrintInLanguage = (langKey, autoTrigger = true) => {
    setPrintLanguage(langKey);
    try {
      localStorage.setItem('cms_print_lang', langKey);
    } catch (e) { }

    const targetVisit = pendingPrintVisit || printVisit;
    if (targetVisit) {
      setPrintVisit(targetVisit);
      setPrintDietary(targetVisit.dietary || '');
    }
    setShowLanguageModal(false);
    setShowPrintModal(true);

    if (autoTrigger) {
      setTimeout(() => {
        try {
          window.print();
        } catch (e) {
          console.warn('Auto print error:', e);
        }
      }, 180);
    }
  };

  // Dietary state
  const [dietaryCodeInput, setDietaryCodeInput] = useState('');
  const [dietaryTextInput, setDietaryTextInput] = useState('');
  const [dietaryMasterList, setDietaryMasterList] = useState([]);
  const [dietarySuggestions, setDietarySuggestions] = useState([]);
  const [showDietaryDropdown, setShowDietaryDropdown] = useState(false);
  const [dietaryHighlightIndex, setDietaryHighlightIndex] = useState(0);
  const dietaryCodeWrapRef = useRef(null);
  const dietaryCodeInputRef = useRef(null);
  const dietaryAdviceInputRef = useRef(null);

  // Fetch Master Data Dietary suggestions when print modal opens
  useEffect(() => {
    if (showPrintModal) {
      if (dietaryMasterList && dietaryMasterList.length > 0) {
        setMasterDietaryList(dietaryMasterList);
      } else if (masterDataCache['dietary'] && masterDataCache['dietary'].length > 0) {
        setMasterDietaryList(masterDataCache['dietary']);
      } else {
        masterDataAPI
          .getItems('dietary', '', 1, 50)
          .then((res) => {
            if (res && res.success && res.data) {
              setMasterDietaryList(res.data);
            }
          })
          .catch((err) => console.error('Error fetching dietary master items:', err));
      }
    }
  }, [showPrintModal, dietaryMasterList]);

  const handleToggleDietaryChip = (chipValue) => {
    const currentTokens = (printDietary || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const exists = currentTokens.some(
      (t) => t.toLowerCase() === chipValue.toLowerCase()
    );
    let newTokens;
    if (exists) {
      newTokens = currentTokens.filter(
        (t) => t.toLowerCase() !== chipValue.toLowerCase()
      );
    } else {
      newTokens = [...currentTokens, chipValue];
    }
    const updated = newTokens.join(', ');
    setPrintDietary(updated);

    if (printVisit?._id) {
      visitAPI.update(printVisit._id, { dietary: updated }).catch(() => { });
    }
  };

  const handleDietaryInputChange = (val) => {
    setPrintDietary(val);
    if (printVisit?._id) {
      visitAPI.update(printVisit._id, { dietary: val }).catch(() => { });
    }
  };

  // --- New Case Visibility & Edit Mode State ---
  const [showNewCaseForm, setShowNewCaseForm] = useState(false);
  const [editingVisitId, setEditingVisitId] = useState(null);
  const [editingVisit, setEditingVisit] = useState(null);

  // --- Case Lab Report State (Attached to Visit in MongoDB) ---
  const [showAddReportModal, setShowAddReportModal] = useState(false);
  const [attachedReport, setAttachedReport] = useState(null);
  const [viewingPastReport, setViewingPastReport] = useState(null);

  // --- Due Breakdown Modals State ---
  const [showTotalDueModal, setShowTotalDueModal] = useState(false);
  const [totalDueFilter, setTotalDueFilter] = useState('all'); // 'all' or 'dueOnly'
  const [showFamilyDueModal, setShowFamilyDueModal] = useState(false);
  const [loadingFamilyDue, setLoadingFamilyDue] = useState(false);
  const [familyData, setFamilyData] = useState(null);
  const [familyVisits, setFamilyVisits] = useState([]);
  const [familyDueTab, setFamilyDueTab] = useState('members'); // 'members' or 'visits'
  const [showHistoryModal, setShowHistoryModal] = useState(false);
  const [collapsedHistoryIds, setCollapsedHistoryIds] = useState({});
  const [showInlineHistory, setShowInlineHistory] = useState(false);

  // Editable Demographics & Auto-calculated Age
  const [patientDob, setPatientDob] = useState('');
  const [patientAge, setPatientAge] = useState('');
  const [patientGender, setPatientGender] = useState('');
  const [patientAgeRecordedAt, setPatientAgeRecordedAt] = useState(null);
  const [ageManuallyEdited, setAgeManuallyEdited] = useState(false);
  const [patientPhone, setPatientPhone] = useState('');
  const [patientHouseNo, setPatientHouseNo] = useState('');
  const [patientArea, setPatientArea] = useState('');

  // Automatically vanish case history when switching to another tab, and focus Patient Full Name when opening with no patient selected
  useEffect(() => {
    if (!isActiveTab) {
      setShowInlineHistory(false);
    } else if (!currentPatient && !selectedPatientId && !initialPatientForNewCase && !initialVisitToEdit) {
      setTimeout(() => {
        patientSearchInputRef.current?.focus();
      }, 60);
    }
  }, [isActiveTab]);

  // Age calculation helper in Years, Months, and Days (relative to Entry Date)
  const calculateDetailedAge = (dobString) => {
    const baseAge =
      !ageManuallyEdited && currentPatient && !currentPatient.isNewPatient && currentPatient.age !== undefined && currentPatient.age !== null
        ? String(currentPatient.age)
        : patientAge;
    return calculateContinuousAge(baseAge, patientAgeRecordedAt, dobString, visitForm.visitDate || null);
  };

  const handleDobChange = (dobVal) => {
    setPatientDob(dobVal);
    setAgeManuallyEdited(false);
    if (dobVal) {
      const detailed = calculateContinuousAge('', null, dobVal, visitForm.visitDate || null);
      const yMatch = detailed.match(/^(\d+)Y/i);
      if (yMatch) {
        setPatientAge(yMatch[1]);
        setPatientAgeRecordedAt(null);
      }
    }
  };

  // Quick inputs state for new layout cards
  const [tempAllergy, setTempAllergy] = useState('');
  const [isAllergyInputOpen, setIsAllergyInputOpen] = useState(false);
  const allergyWrapRef = useRef(null);
  const openAllergyInput = () => {
    setIsAllergyInputOpen(true);
    setTimeout(() => {
      allergyInputRef.current?.focus();
      allergyInputRef.current?.select?.();
    }, 20);
  };
  const [tempComplaint, setTempComplaint] = useState('');
  const [tempInvestigation, setTempInvestigation] = useState('');
  const [tempLabName, setTempLabName] = useState('');
  const [tempIpd, setTempIpd] = useState('');
  const [clinicMedForm, setClinicMedForm] = useState({
    medicine: '',
    qty: '',
    morning: '',
    noon: '',
    evening: '',
  });
  const [rxForm, setRxForm] = useState({
    medicine: '',
    qty: '',
    morning: '',
    noon: '',
    evening: '',
    night: '',
    timing: '',
    sosInstruction: '',
  });
  const [editingTreatmentId, setEditingTreatmentId] = useState(null);
  const [editingRxId, setEditingRxId] = useState(null);

  // --- New Visit Entry Form State (Matching Image) ---
  const getTodayDateStr = () => {
    const today = new Date();
    const yyyy = today.getFullYear();
    const mm = String(today.getMonth() + 1).padStart(2, '0');
    const dd = String(today.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  };

  const initialVisitForm = {
    visitDate: getTodayDateStr(),
    bp: '',
    sugar: '',
    other: '',
    reference: '',
    investigation: '',
    investigationList: [],
    complaint: '',
    complaintList: [],
    allergyList: [],
    ipdDetails: [],
    treatments: [],
    prescriptions: [],
    dietary: '',
    charge: '',
    received: '',
  };

  const [visitForm, setVisitForm] = useState(initialVisitForm);
  const [receivedManuallyEdited, setReceivedManuallyEdited] = useState(false);
  const [isSavingVisit, setIsSavingVisit] = useState(false);

  // Preload master data in memory on component mount for zero-latency shortcut auto-resolve
  useEffect(() => {
    preloadMasterData('medicine');
    preloadMasterData('complaint');
    preloadMasterData('investigation');
    preloadMasterData('lab_name');
    preloadMasterData('allergy');
    preloadMasterData('ipd');
    preloadMasterData('sos');
    preloadMasterData('area');
    preloadMasterData('dietary').then((items) => {
      if (Array.isArray(items) && items.length > 0) {
        setDietaryMasterList(items);
      }
    });

    // Also fetch fresh dietary items directly from API to guarantee latest codes
    masterDataAPI
      .getItems('dietary', '', 1, 200)
      .then((res) => {
        if (res && res.success && Array.isArray(res.data) && res.data.length > 0) {
          setDietaryMasterList(res.data);
        }
      })
      .catch(() => { });
  }, []);

  // Synchronous references to eliminate stale closures in keyboard shortcuts
  const visitFormRef = useRef(visitForm);
  useEffect(() => {
    visitFormRef.current = visitForm;
  }, [visitForm]);

  const editingVisitIdRef = useRef(editingVisitId);
  useEffect(() => {
    editingVisitIdRef.current = editingVisitId;
  }, [editingVisitId]);

  const editingVisitRef = useRef(editingVisit);
  useEffect(() => {
    editingVisitRef.current = editingVisit;
  }, [editingVisit]);

  const currentPatientRef = useRef(currentPatient);
  useEffect(() => {
    currentPatientRef.current = currentPatient;
  }, [currentPatient]);

  const attachedReportRef = useRef(attachedReport);
  useEffect(() => {
    attachedReportRef.current = attachedReport;
  }, [attachedReport]);

  const showNewCaseFormRef = useRef(showNewCaseForm);
  useEffect(() => {
    showNewCaseFormRef.current = showNewCaseForm;
  }, [showNewCaseForm]);

  // --- Ensure no drafts or clinical data are stored in localStorage; all clinical data resides strictly in MongoDB ---
  useEffect(() => {
    try {
      localStorage.removeItem('cms_patient_record_draft');
    } catch (e) { }
  }, []);

  const handleSaveVisitRef = useRef();
  const isSavingVisitRef = useRef(false);

  // Helper to reliably update form field and sync ref immediately
  const updateFormField = (field, value) => {
    setVisitForm((prev) => {
      const current = prev || visitFormRef.current || visitForm;
      const updated = { ...current, [field]: value };
      visitFormRef.current = updated;
      return updated;
    });
  };

  const showToast = (text, type = 'success') => {
    setToastMessage({ text, type });
    setTimeout(() => setToastMessage({ text: '', type: 'success' }), 4000);
  };

  // --- Auto Focus BP Field on New Case Form Open ---
  useEffect(() => {
    if (showNewCaseForm) {
      setTimeout(() => {
        if (bpInputRef.current) {
          bpInputRef.current.focus();
          bpInputRef.current.select?.();
        }
      }, 60);
    }
  }, [showNewCaseForm]);

  // --- Global Keyboard Shortcuts: Alt+N/F3 for New Case, Ctrl+S for Save Case, Ctrl+Enter for Save & Print ---
  useEffect(() => {
    const handleGlobalShortcuts = (e) => {
      // 0. Language Modal Keyboard Navigation: Up, Down, Enter, Esc, 1, 2, 3, P (preview)
      if (showLanguageModal) {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          e.stopPropagation();
          setLanguageHighlightIndex((prev) => {
            const next = (prev + 1) % PRINT_LANGUAGES.length;
            languageHighlightIndexRef.current = next;
            return next;
          });
          return;
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          e.stopPropagation();
          setLanguageHighlightIndex((prev) => {
            const next = (prev - 1 + PRINT_LANGUAGES.length) % PRINT_LANGUAGES.length;
            languageHighlightIndexRef.current = next;
            return next;
          });
          return;
        }
        if (e.key === 'Enter') {
          e.preventDefault();
          e.stopPropagation();
          const currentIdx = languageHighlightIndexRef.current;
          const selected = PRINT_LANGUAGES[currentIdx] || PRINT_LANGUAGES[0];
          if (selected) {
            triggerPrintInLanguage(selected.key, true);
          }
          return;
        }
        if (e.key === 'p' || e.key === 'P') {
          e.preventDefault();
          e.stopPropagation();
          const currentIdx = languageHighlightIndexRef.current;
          const selected = PRINT_LANGUAGES[currentIdx] || PRINT_LANGUAGES[0];
          if (selected) {
            triggerPrintInLanguage(selected.key, false);
          }
          return;
        }
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          setShowLanguageModal(false);
          return;
        }
        if (e.key === '1' || e.key === '2' || e.key === '3') {
          e.preventDefault();
          e.stopPropagation();
          const numIdx = parseInt(e.key, 10) - 1;
          const chosen = PRINT_LANGUAGES[numIdx];
          if (chosen) {
            languageHighlightIndexRef.current = numIdx;
            triggerPrintInLanguage(chosen.key, true);
          }
          return;
        }
        return;
      }

      // If print modal is open, let Escape close it
      if (showPrintModal && e.key === 'Escape') {
        e.preventDefault();
        setShowPrintModal(false);
        return;
      }

      // Don't intercept if an overlay modal is open
      if (showAddReportModal || showTotalDueModal || showFamilyDueModal || showPrintModal || showLanguageModal) {
        return;
      }

      // 1. Open New Case: Alt+N or F3
      const isAltN = e.altKey && (e.key === 'n' || e.key === 'N');
      const isF3 = e.key === 'F3';
      if (isAltN || isF3) {
        if (!showNewCaseFormRef.current) {
          e.preventDefault();
          e.stopPropagation();
          handleOpenNewCase();
        } else {
          // If already open, focus BP without wiping data
          e.preventDefault();
          e.stopPropagation();
          if (bpInputRef.current) {
            bpInputRef.current.focus();
            bpInputRef.current.select?.();
          }
        }
        return;
      }

      // 2. Case Form Shortcuts: Active when New Case / Edit Visit Form is visible
      if (showNewCaseFormRef.current) {
        // A. Save Case without print: Ctrl+S or Alt+S
        const isCtrlS = (e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'S');
        const isAltS = e.altKey && (e.key === 's' || e.key === 'S');
        if (isCtrlS || isAltS) {
          e.preventDefault();
          e.stopPropagation();
          if (document.activeElement && typeof document.activeElement.blur === 'function') {
            document.activeElement.blur();
          }
          setTimeout(() => {
            if (handleSaveVisitRef.current && !isSavingVisitRef.current) {
              handleSaveVisitRef.current(false);
            }
          }, 35);
          return;
        }

        // B. Save & Print Case: Ctrl+Enter or Alt+P
        const isCtrlEnter = (e.ctrlKey || e.metaKey) && e.key === 'Enter';
        const isAltP = e.altKey && (e.key === 'p' || e.key === 'P');
        if (isCtrlEnter || isAltP) {
          e.preventDefault();
          e.stopPropagation();
          if (document.activeElement && typeof document.activeElement.blur === 'function') {
            document.activeElement.blur();
          }
          setTimeout(() => {
            if (handleSaveVisitRef.current && !isSavingVisitRef.current) {
              handleSaveVisitRef.current(true);
            }
          }, 35);
          return;
        }
      }
    };

    window.addEventListener('keydown', handleGlobalShortcuts);
    return () => window.removeEventListener('keydown', handleGlobalShortcuts);
  }, [showAddReportModal, showTotalDueModal, showFamilyDueModal, showPrintModal, showLanguageModal, languageHighlightIndex]);

  // --- 1. Load Initial / Pre-selected Patient ---
  useEffect(() => {
    const initPatient = async () => {
      try {
        if (initialPatientForNewCase || initialVisitToEdit || editingVisitIdRef.current) {
          return; // Managed by dedicated navigation / edit effects
        }
        if (selectedPatientId) {
          const res = await patientAPI.getById(selectedPatientId);
          if (res?.success && res.patient) {
            handleSelectPatient(res.patient, true);
            return;
          }
        }
        // Do NOT auto-load any patient by default!
        // Start in search mode so doctor can search by patient name first.
        if (!currentPatientRef.current) {
          setCurrentPatient(null);
          setShowNewCaseForm(false);
          showNewCaseFormRef.current = false;
        }
      } catch (err) {
        console.error('Error loading initial patient:', err);
      }
    };
    initPatient();
  }, [selectedPatientId]);

  useEffect(() => {
    if (initialPatientForNewCase) {
      const pat = initialPatientForNewCase;
      try {
        // 1. Immediately select patient and open new case form with 0ms delay
        handleSelectPatient(pat, true);
        handleOpenNewCase(pat);
        if (onClearNavigationCase) onClearNavigationCase();

        // 2. Background non-blocking fetch to enrich patient demographics if available
        if (pat.patientId && pat.patientId !== 'NEW' && (!pat.age || !pat.family)) {
          patientAPI.getById(pat.patientId).then((res) => {
            if (res?.success && res.patient) {
              setCurrentPatient(res.patient);
              currentPatientRef.current = res.patient;
              const fetchedHead = res.patient.family?.headName || (res.patient.isHead ? res.patient.name : '');
              if (fetchedHead) setFamilyHeadName(fetchedHead);
              if (res.patient.family || res.patient.familyId) {
                setSelectedFamily(
                  res.patient.family || { familyId: res.patient.familyId, headName: fetchedHead }
                );
              }
              if (res.patient.dob) setPatientDob(res.patient.dob);
              if (res.patient.gender && res.patient.gender !== 'Not Specified') {
                setPatientGender(res.patient.gender);
              }
              const recAt = res.patient.ageRecordedAt || res.patient.createdAt || res.patient.updatedAt || null;
              setPatientAgeRecordedAt(recAt);
              const rawAge = res.patient.age !== undefined && res.patient.age !== null ? String(res.patient.age) : '';
              const calcAge = calculateContinuousAge(rawAge, recAt, res.patient.dob || '', visitForm.visitDate || null);
              const yMatch = calcAge.match(/^(\d+)Y/i);
              if (yMatch) setPatientAge(yMatch[1]);
              else if (rawAge) setPatientAge(rawAge);
              const resolvedPhone = res.patient.phone || res.patient.family?.phone || '';
              if (resolvedPhone) setPatientPhone(resolvedPhone);
              const resolvedHouseNo = res.patient.houseNo || res.patient.family?.houseNo || '';
              if (resolvedHouseNo) setPatientHouseNo(resolvedHouseNo);
              const resolvedLoc = res.patient.area || res.patient.family?.area || '';
              if (resolvedLoc) {
                setPatientArea(resolvedLoc);
              }
              if (Array.isArray(res.patient.allergies) && res.patient.allergies.length > 0) {
                updateFormField(
                  'allergyList',
                  res.patient.allergies.map((a) => String(a).toUpperCase()).filter(Boolean)
                );
              }
            }
          }).catch((err) => {
            console.warn('Background patient fetch for new case:', err);
          });
        }
      } catch (err) {
        console.error('Error handling new case navigation:', err);
        if (onClearNavigationCase) onClearNavigationCase();
      }
    }
  }, [initialPatientForNewCase]);

  useEffect(() => {
    if (initialVisitToEdit) {
      const visit = initialVisitToEdit;
      try {
        // 1. Immediately select patient and populate edit form with 0ms delay
        const fallbackPatient = {
          patientId: visit.patientId,
          familyId: visit.familyId,
          name: visit.patientName,
          allergies: Array.isArray(visit.allergies) ? visit.allergies : [],
        };
        handleSelectPatient(fallbackPatient, false);
        handleStartEditVisit(visit);
        if (onClearNavigationCase) onClearNavigationCase();

        // 2. Background non-blocking fetch to enrich patient demographics without resetting editing mode
        if (visit.patientId) {
          patientAPI.getById(visit.patientId).then((res) => {
            if (res?.success && res.patient) {
              setCurrentPatient(res.patient);
              currentPatientRef.current = res.patient;
              const fetchedHead = res.patient.family?.headName || (res.patient.isHead ? res.patient.name : '');
              if (fetchedHead) setFamilyHeadName(fetchedHead);
              if (res.patient.family || res.patient.familyId) {
                setSelectedFamily(
                  res.patient.family || { familyId: res.patient.familyId, headName: fetchedHead }
                );
              }
              if (res.patient.dob) setPatientDob(res.patient.dob);
              if (res.patient.gender && res.patient.gender !== 'Not Specified') {
                setPatientGender(res.patient.gender);
              }
              const recAt = res.patient.ageRecordedAt || res.patient.createdAt || res.patient.updatedAt || null;
              setPatientAgeRecordedAt(recAt);
              const rawAge = res.patient.age !== undefined && res.patient.age !== null ? String(res.patient.age) : '';
              const calcAge = calculateContinuousAge(rawAge, recAt, res.patient.dob || '', visitForm.visitDate || null);
              const yMatch = calcAge.match(/^(\d+)Y/i);
              if (yMatch) setPatientAge(yMatch[1]);
              else if (rawAge) setPatientAge(rawAge);
              const resolvedPhone = res.patient.phone || res.patient.family?.phone || '';
              if (resolvedPhone) setPatientPhone(resolvedPhone);
              const resolvedHouseNo = res.patient.houseNo || res.patient.family?.houseNo || '';
              if (resolvedHouseNo) setPatientHouseNo(resolvedHouseNo);
              const resolvedLoc = res.patient.area || res.patient.family?.area || '';
              if (resolvedLoc) {
                setPatientArea(resolvedLoc);
              }
            }
          }).catch((err) => {
            console.warn('Background patient fetch for edit:', err);
          });
        }
      } catch (e) {
        console.error('Error loading visit for edit:', e);
        if (onClearNavigationCase) onClearNavigationCase();
      }
    }
  }, [initialVisitToEdit]);

  // --- Persistent Recently Searched OPD Patients Helpers ---
  const RECENT_SEARCHED_KEY = 'cms_recent_opd_searched_patients';

  const getStoredSearchedPatients = () => {
    try {
      const raw = localStorage.getItem(RECENT_SEARCHED_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch (e) {
      console.error('Error reading recent searches from storage:', e);
    }
    return [];
  };

  const addToRecentSearched = (patient) => {
    if (!patient || (!patient.patientId && !patient._id)) return;
    try {
      const pidToMatch = patient.patientId || patient._id;
      const currentList = getStoredSearchedPatients();
      const filtered = currentList.filter(
        (p) => (p.patientId || p._id) !== pidToMatch
      );

      const itemToAdd = {
        _id: patient._id,
        patientId: patient.patientId,
        name: patient.name,
        relation: patient.relation,
        isHead: patient.isHead,
        age: patient.age,
        gender: patient.gender,
        bloodGroup: patient.bloodGroup,
        phone: patient.phone,
        area: patient.area || patient.family?.area || '',
        allergies: patient.allergies,
        familyId: patient.familyId,
        family: patient.family,
        searchedAt: Date.now(),
        isRecentlySearched: true,
      };

      const updated = [itemToAdd, ...filtered].slice(0, 15);
      localStorage.setItem(RECENT_SEARCHED_KEY, JSON.stringify(updated));

      // Update state immediately if landing page is open
      setRecentPatientsList((prev) => {
        const remaining = prev.filter((p) => (p.patientId || p._id) !== pidToMatch);
        return [itemToAdd, ...remaining].slice(0, 8);
      });
    } catch (err) {
      console.error('Error saving recent searched patient:', err);
    }
  };

  // --- Load Recent Patients for Landing Search View (At least 6 items guaranteed) ---
  const loadRecentOPDPatients = async () => {
    try {
      const searched = getStoredSearchedPatients();

      // If we already have 6 or more searched patients, show top 8
      if (searched.length >= 6) {
        setRecentPatientsList(searched.slice(0, 8));
        return;
      }

      // If fewer than 6, backfill with clinic's registered/visited patients to ensure at least 6
      const patientsRes = await patientAPI.getAll('');
      const allPatients =
        patientsRes.success && Array.isArray(patientsRes.data)
          ? patientsRes.data
          : [];

      const existingPids = new Set(searched.map((p) => p.patientId || p._id));
      const fillList = [];

      for (const p of allPatients) {
        const pid = p.patientId || p._id;
        if (!existingPids.has(pid)) {
          existingPids.add(pid);
          fillList.push(p);
          if (searched.length + fillList.length >= 8) {
            break;
          }
        }
      }

      const combined = [...searched, ...fillList];
      setRecentPatientsList(combined.slice(0, 8));
    } catch (err) {
      console.error('Error loading recent OPD patients:', err);
    }
  };

  useEffect(() => {
    if (!currentPatient) {
      loadRecentOPDPatients();
    }
  }, [currentPatient]);

  // --- Auto-focus Search Bar when in Search Mode ---
  useEffect(() => {
    if (!currentPatient) {
      setTimeout(() => {
        patientSearchInputRef.current?.focus();
      }, 100);
    }
  }, [currentPatient]);

  // --- 2. Live Instant In-Memory + Debounced Search for Patients ---
  useEffect(() => {
    preloadPatients().catch(() => { });
  }, []);

  const handlePatientSearchChange = (val) => {
    setPatientSearch(val);
    if (!val || !val.trim()) {
      setSearchResults([]);
      setShowSearchDropdown(false);
      return;
    }
    // Instant 0ms synchronous in-memory search from RAM
    const instantMatches = searchPatientsInMemory(val, 35);
    setSearchResults(instantMatches);
    setPatientHighlightIndex(0);
    setShowSearchDropdown(true);
  };

  useEffect(() => {
    let active = true;
    const searchPatients = async () => {
      const q = debouncedSearch.trim();
      if (!q) {
        setSearchResults([]);
        setIsSearching(false);
        return;
      }

      // Check RAM cache first for 0ms immediate responsiveness
      const instantMatches = searchPatientsInMemory(q, 35);
      if (instantMatches.length > 0) {
        setSearchResults(instantMatches);
        setShowSearchDropdown(true);
      }

      try {
        setIsSearching(true);
        const res = await patientAPI.getAll(q);
        if (active && res.success && Array.isArray(res.data)) {
          setSearchResults(res.data);
          setShowSearchDropdown(true);
          res.data.forEach((p) => {
            updateCachedPatient(p);
            if (p.patientId && Array.isArray(p.recentVisits) && p.recentVisits.length > 0) {
              setDropdownVisitsMap((prev) => ({
                ...prev,
                [p.patientId]: p.recentVisits,
              }));
            }
          });
        }
      } catch (err) {
        console.error('Search error:', err);
      } finally {
        if (active) setIsSearching(false);
      }
    };
    searchPatients();
    return () => {
      active = false;
    };
  }, [debouncedSearch]);

  // Populate already attached recentVisits for displayed search results without firing redundant network requests
  useEffect(() => {
    if (!showSearchDropdown || !Array.isArray(searchResults) || searchResults.length === 0) return;
    const targets = searchResults.slice(0, 8);
    targets.forEach((p) => {
      if (p.patientId && Array.isArray(p.recentVisits) && p.recentVisits.length > 0 && !dropdownVisitsMap[p.patientId]) {
        setDropdownVisitsMap((prev) => ({
          ...prev,
          [p.patientId]: p.recentVisits,
        }));
      }
    });
  }, [searchResults, showSearchDropdown]);

  useEffect(() => {
    const updateDropdownPos = () => {
      if (!showSearchDropdown || !patientSearchInputRef.current) return;
      const rect = patientSearchInputRef.current.getBoundingClientRect();
      const width = Math.min(680, window.innerWidth - 24);
      const left = Math.max(12, Math.min(rect.left, window.innerWidth - width - 12));
      const top = rect.bottom + 4;
      setPatientDropdownPos({
        top,
        left,
        width,
        maxHeight: Math.max(220, Math.min(460, window.innerHeight - top - 16)),
      });
    };
    updateDropdownPos();
    if (showSearchDropdown) {
      window.addEventListener('resize', updateDropdownPos);
      window.addEventListener('scroll', updateDropdownPos, true);
      return () => {
        window.removeEventListener('resize', updateDropdownPos);
        window.removeEventListener('scroll', updateDropdownPos, true);
      };
    }
  }, [showSearchDropdown, patientSearch]);

  useEffect(() => {
    const handleClickOutside = (e) => {
      const inSearchWrap = searchWrapRef.current && searchWrapRef.current.contains(e.target);
      const inDropdown = patientDropdownRef.current && patientDropdownRef.current.contains(e.target);
      if (!inSearchWrap && !inDropdown) {
        setShowSearchDropdown(false);
      }
      if (familyHeadWrapRef.current && !familyHeadWrapRef.current.contains(e.target)) {
        setShowFamilyHeadDropdown(false);
      }
      if (dietaryCodeWrapRef.current && !dietaryCodeWrapRef.current.contains(e.target)) {
        setShowDietaryDropdown(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // --- 3. Load Visits when currentPatient changes ---
  const loadPatientVisits = async (patientId) => {
    if (!patientId) return;
    try {
      setLoadingVisits(true);
      const res = await visitAPI.getByPatient(patientId);
      if (res.success) {
        setPatientVisits(res.data || []);
      }
    } catch (err) {
      console.error('Error loading patient visits:', err);
    } finally {
      setLoadingVisits(false);
    }
  };

  useEffect(() => {
    if (currentPatient?.patientId && currentPatient.patientId !== 'NEW') {
      loadPatientVisits(currentPatient.patientId);
    } else if (currentPatient?.patientId === 'NEW') {
      setPatientVisits([]);
    }
  }, [currentPatient?.patientId]);

  const handleSelectPatient = (patient, autoStartCase = true) => {
    if (!patient) return;
    if (!patient.isNewPatient) {
      addToRecentSearched(patient);
      let resolvedFam = patient.family || null;
      if (!resolvedFam?.headName && patient.familyId) {
        const ramFam = searchFamiliesInMemory(patient.familyId, 10).find((f) => f.familyId === patient.familyId);
        if (ramFam) resolvedFam = ramFam;
      }
      const existingHead = resolvedFam?.headName || (patient.isHead ? patient.name : '');
      setFamilyHeadName(existingHead);
      setSelectedFamily(
        resolvedFam || (patient.familyId ? { familyId: patient.familyId, headName: existingHead } : null)
      );
      setShowFamilyHeadDropdown(false);
      if (!existingHead && patient.familyId && patient.patientId && patient.patientId !== 'NEW') {
        patientAPI.getById(patient.patientId).then((res) => {
          if (res?.success && res.patient) {
            const fetchedHead = res.patient.family?.headName || (res.patient.isHead ? res.patient.name : '');
            if (fetchedHead) setFamilyHeadName(fetchedHead);
            if (res.patient.family) setSelectedFamily(res.patient.family);
          }
        }).catch(() => { });
      }
    }
    setCurrentPatient(patient);
    setPatientDob(patient.dob || '');
    const recAt = patient.ageRecordedAt || patient.createdAt || patient.updatedAt || null;
    const rawAge = patient.age !== undefined && patient.age !== null ? String(patient.age) : '';
    const calcAge = calculateContinuousAge(rawAge, recAt, patient.dob || '', visitForm.visitDate || null);
    const yMatch = calcAge.match(/^(\d+)Y/i);
    setPatientAge(yMatch ? yMatch[1] : rawAge);
    setPatientGender(patient.gender && patient.gender !== 'Not Specified' ? patient.gender : '');
    setPatientAgeRecordedAt(recAt);
    setAgeManuallyEdited(false);
    setPatientPhone(patient.phone || '');
    setPatientHouseNo(patient.houseNo || patient.family?.houseNo || '');
    setPatientArea(patient.area || patient.family?.area || '');
    setShowInlineHistory(false);
    setShowSearchDropdown(false);
    setPatientSearch('');
    if (autoStartCase) {
      handleOpenNewCase(patient);
      if (!patient.isNewPatient) {
        setTimeout(() => {
          bpInputRef.current?.focus();
          bpInputRef.current?.select?.();
        }, 60);
      }
    }
  };

  const focusAgeField = () => {
    setTimeout(() => {
      if (ageInputRef.current) {
        ageInputRef.current.focus();
        ageInputRef.current.select?.();
      }
    }, 30);
  };

  // --- Search & Select Family Head for New Patient ---
  const handleFamilyHeadSearchChange = async (val) => {
    setFamilyHeadName(val);
    setSelectedFamily(null);
    setFamilyHeadHighlightIndex(-1);
    const instantFams = searchFamiliesInMemory(val, 20);
    setFamilyHeadResults(instantFams);
    setShowFamilyHeadDropdown(true);

    if (val && val.trim().length >= 2) {
      try {
        const res = await familyAPI.getAll(val.trim());
        if (res?.success && Array.isArray(res.data)) {
          const mapped = res.data.slice(0, 20).map((f) => ({
            familyId: f.familyId,
            headName: f.headName || 'Family Head',
            area: f.area || '',
            houseNo: f.houseNo || '',
            phone: f.phone || '',
            familyDue: f.familyDue ?? 0,
          }));
          setFamilyHeadResults(mapped);
        }
      } catch (err) {
        // Keep instant RAM matches on network failure
      }
    }
  };

  const applyFamilyContactDefaults = (fam) => {
    if (!fam) return;
    const famPhone = fam.phone || fam.headPatientId?.phone || '';
    const famHouse = fam.houseNo || fam.headPatientId?.houseNo || '';
    const famArea = fam.area || fam.headPatientId?.area || '';
    if (famPhone) setPatientPhone(famPhone);
    if (famHouse) setPatientHouseNo(famHouse);
    if (famArea) {
      setPatientArea(famArea);
    }
  };

  const handleSelectExistingFamilyHead = (fam) => {
    if (!fam) return;
    const activePat = currentPatientRef.current || currentPatient;
    if (activePat && !activePat.isNewPatient) {
      setShowFamilyHeadDropdown(false);
      if (fam.familyId === activePat.familyId) {
        setSelectedFamily(fam);
        setFamilyHeadName(fam.headName || '');
        applyFamilyContactDefaults(fam);
        focusAgeField();
        return;
      }
      setPendingHeadChange({
        action: 'link-existing',
        family: fam,
        title: 'Confirm Family Head Change',
        message: `Link "${activePat.name}" to Family Head "${fam.headName}" (FAM-${fam.familyId})?`,
      });
      return;
    }
    setSelectedFamily(fam);
    setFamilyHeadName(fam.headName || '');
    applyFamilyContactDefaults(fam);
    setShowFamilyHeadDropdown(false);
    focusAgeField();
  };

  const restoreExistingPatientHeadState = (pat) => {
    if (!pat || pat.isNewPatient) return;
    const existingHead = pat.family?.headName || (pat.isHead ? pat.name : '');
    setFamilyHeadName(existingHead);
    setSelectedFamily(
      pat.family || (pat.familyId ? { familyId: pat.familyId, headName: existingHead } : null)
    );
  };

  const cancelPendingHeadChange = () => {
    setPendingHeadChange(null);
    restoreExistingPatientHeadState(currentPatientRef.current || currentPatient);
  };

  const confirmPendingHeadChange = async () => {
    if (!pendingHeadChange) return;
    const activePat = currentPatientRef.current || currentPatient;
    if (!activePat || activePat.isNewPatient) {
      setPendingHeadChange(null);
      return;
    }
    try {
      setSavingHeadChange(true);
      const payload = { familyAction: pendingHeadChange.action };
      if (pendingHeadChange.action === 'link-existing' && pendingHeadChange.family?.familyId) {
        payload.familyId = pendingHeadChange.family.familyId;
      } else if (pendingHeadChange.action === 'create-head' && pendingHeadChange.newHeadName) {
        payload.newFamilyHeadName = pendingHeadChange.newHeadName.trim().toUpperCase();
      }
      const res = await patientAPI.update(activePat._id, payload);
      if (res.success && res.patient) {
        const updatedPatient = {
          ...activePat,
          ...res.patient,
          family: res.family !== undefined ? res.family : null,
        };
        setCurrentPatient(updatedPatient);
        currentPatientRef.current = updatedPatient;
        setPatientPhone(res.patient.phone || '');
        setPatientHouseNo(res.patient.houseNo || '');
        const resolvedArea = res.patient.area || res.family?.area || '';
        setPatientArea(resolvedArea);
        updateCachedPatient(updatedPatient);
        restoreExistingPatientHeadState(updatedPatient);
        showToast('Family Head updated successfully!');
      } else {
        showToast(res.message || 'Failed to update Family Head', 'error');
        restoreExistingPatientHeadState(activePat);
      }
    } catch (err) {
      showToast(err.response?.data?.message || 'Failed to update Family Head', 'error');
      restoreExistingPatientHeadState(activePat);
    } finally {
      setSavingHeadChange(false);
      setPendingHeadChange(null);
    }
  };

  // --- Immediate inline creation of a new patient directly from search input ---
  const handleCreateNewPatientEntry = (nameToUse = null) => {
    const raw = (nameToUse || patientSearch || '').trim();
    if (!raw) return;
    const newName = raw.toUpperCase();
    setShowSearchDropdown(false);
    setPatientSearch('');
    setFamilyHeadName('');
    setSelectedFamily(null);
    setFamilyHeadHighlightIndex(-1);
    setFamilyHeadResults(searchFamiliesInMemory('', 20));
    setShowFamilyHeadDropdown(false);
    const newPat = {
      name: newName,
      patientId: 'NEW',
      familyId: 'UNLINKED',
      isNewPatient: true,
      totalDue: 0,
      deposit: 0,
    };
    handleSelectPatient(newPat, true);
    showToast(`New patient "${newName}" initialized. Select Family Head or leave blank and press Enter for Age.`);
    setTimeout(() => {
      if (familyHeadInputRef.current) {
        familyHeadInputRef.current.focus();
        familyHeadInputRef.current.select?.();
      } else if (ageInputRef.current) {
        ageInputRef.current.focus();
      }
    }, 100);
  };

  // --- Cleanly clear active patient and reset all clinical form fields to pristine state ---
  const handleClearActivePatient = () => {
    setCurrentPatient(null);
    currentPatientRef.current = null;
    setFamilyHeadName('');
    setSelectedFamily(null);
    setFamilyHeadResults([]);
    setShowFamilyHeadDropdown(false);
    setPatientDob('');
    setPatientAge('');
    setPatientGender('');
    setPatientAgeRecordedAt(null);
    setAgeManuallyEdited(false);
    setPatientPhone('');
    setPatientHouseNo('');
    setPatientArea('');
    setPatientVisits([]);
    setEditingVisitId(null);
    editingVisitIdRef.current = null;
    setEditingVisit(null);
    editingVisitRef.current = null;
    setReceivedManuallyEdited(false);
    setAttachedReport(null);
    attachedReportRef.current = null;
    const cleanForm = {
      ...initialVisitForm,
      visitDate: getTodayDateStr(),
      bp: '',
      sugar: '',
      other: '',
      reference: '',
      allergyList: [],
      complaintList: [],
      investigationList: [],
      ipdDetails: [],
      treatments: [],
      prescriptions: [],
      dietary: '',
      charge: '',
      received: '',
      due: '',
    };
    setVisitForm(cleanForm);
    visitFormRef.current = cleanForm;
  };

  // --- Open Family Due Details Modal ---
  const handleOpenFamilyDueModal = async () => {
    const famId = currentPatient?.familyId || currentPatient?.family?.familyId;
    if (!famId) {
      showToast('No family ID associated with this patient', 'error');
      return;
    }
    setShowFamilyDueModal(true);
    setLoadingFamilyDue(true);
    try {
      const [famRes, visitsRes] = await Promise.all([
        familyAPI.getById(famId),
        visitAPI.getByFamily(famId),
      ]);
      setFamilyData(famRes);
      setFamilyVisits(visitsRes.data || []);
    } catch (err) {
      console.error('Failed to load family due details:', err);
      showToast('Failed to load family due details', 'error');
    } finally {
      setLoadingFamilyDue(false);
    }
  };

  // --- Calculated Due vs Deposit for current case and patient overall ---
  const chargeNum = currentPatient ? Math.max(0, Number(visitForm.charge) || 0) : 0;
  const receivedNum = currentPatient ? Math.max(0, Number(visitForm.received) || 0) : 0;
  const computedDue = Math.max(0, chargeNum - receivedNum);

  // Existing recorded patient balance before this session (positive = due, negative = deposit)
  const recordedPatientDue = currentPatient ? Math.max(0, Number(currentPatient?.totalDue) || 0) : 0;
  const recordedPatientDeposit = currentPatient ? Math.max(0, Number(currentPatient?.deposit) || 0) : 0;
  const recordedPatientBalance = recordedPatientDue - recordedPatientDeposit;

  // If editing an existing stored visit, subtract its original net impact (charge - received)
  // so that we don't double count the visit that is ALREADY stored in recordedPatientBalance!
  const activeEditingVisit = editingVisit || (editingVisitId ? (patientVisits || []).find((v) => v._id === editingVisitId) : null);
  const origVisitNet = activeEditingVisit
    ? ((Math.max(0, Number(activeEditingVisit.charge) || 0)) - (Math.max(0, Number(activeEditingVisit.received) || 0)))
    : 0;

  // Baseline patient balance prior to this visit (strictly 0 if no patient selected)
  const baselinePatientBalance = currentPatient ? (recordedPatientBalance - origVisitNet) : 0;

  // Net projected patient balance after current form's charge and received are applied:
  const newNetBalance = currentPatient ? (baselinePatientBalance + (chargeNum - receivedNum)) : 0;
  const finalPatientDue = currentPatient && newNetBalance > 0 ? newNetBalance : 0;
  const finalPatientDeposit = currentPatient && newNetBalance < 0 ? Math.abs(newNetBalance) : 0;

  // Personal Due & Family Due values for display in Billing Details section (0 when no patient)
  const personalDue = currentPatient ? recordedPatientDue : 0;
  const personalDeposit = currentPatient ? recordedPatientDeposit : 0;

  const familyDue = currentPatient ? Math.max(0, Number(
    currentPatient?.family?.familyDue !== undefined
      ? currentPatient.family.familyDue
      : (currentPatient?.familyDue || familyData?.family?.familyDue || 0)
  )) : 0;
  const familyDeposit = currentPatient ? Math.max(0, Number(
    currentPatient?.family?.familyDeposit !== undefined
      ? currentPatient.family.familyDeposit
      : (currentPatient?.familyDeposit || familyData?.family?.familyDeposit || 0)
  )) : 0;

  // Projected Family balance after this visit's charges/payments are applied:
  const recordedFamilyBalance = familyDue - familyDeposit;
  const baselineFamilyBalance = currentPatient ? (recordedFamilyBalance - origVisitNet) : 0;
  const newNetFamilyBalance = currentPatient ? (baselineFamilyBalance + (chargeNum - receivedNum)) : 0;
  const finalFamilyDue = currentPatient && newNetFamilyBalance > 0 ? newNetFamilyBalance : 0;
  const finalFamilyDeposit = currentPatient && newNetFamilyBalance < 0 ? Math.abs(newNetFamilyBalance) : 0;

  // --- New Card Quick Handlers for Exact Photo Layout ---
  const handleAddAllergy = (valToAdd = null) => {
    const raw = (typeof valToAdd === 'string' && valToAdd.trim() ? valToAdd : tempAllergy).trim();
    if (!raw) return;
    setVisitForm((prev) => {
      const current = prev || visitFormRef.current || visitForm;
      const list = current.allergyList || [];
      if (!list.includes(raw.toUpperCase())) {
        const updated = { ...current, allergyList: [...list, raw.toUpperCase()] };
        visitFormRef.current = updated;
        return updated;
      }
      return current;
    });
    setTempAllergy('');
  };

  const handleRemoveAllergy = (itemToRemove) => {
    setVisitForm((prev) => {
      const current = prev || visitFormRef.current || visitForm;
      const list = (current.allergyList || []).filter((i) => i !== itemToRemove);
      const updated = { ...current, allergyList: list };
      visitFormRef.current = updated;
      return updated;
    });
  };

  const handleAddComplaint = (valToAdd = null) => {
    const raw = (typeof valToAdd === 'string' && valToAdd.trim() ? valToAdd : tempComplaint).trim();
    if (!raw) return;
    const tokens = raw.split(',').map((t) => t.trim().toUpperCase()).filter(Boolean);
    setVisitForm((prev) => {
      const current = prev || visitFormRef.current || visitForm;
      const list = current.complaintList || [];
      const merged = [...list];
      tokens.forEach((tok) => {
        if (!merged.includes(tok)) merged.push(tok);
      });
      const updated = {
        ...current,
        complaintList: merged,
        complaint: merged.join(', '),
      };
      visitFormRef.current = updated;
      return updated;
    });
    setTempComplaint('');
  };

  const handleRemoveComplaint = (itemToRemove) => {
    setVisitForm((prev) => {
      const current = prev || visitFormRef.current || visitForm;
      const list = (current.complaintList || []).filter((i) => i !== itemToRemove);
      const updated = {
        ...current,
        complaintList: list,
        complaint: list.join(', '),
      };
      visitFormRef.current = updated;
      return updated;
    });
  };

  const handleAddInvestigation = (valToAdd = null, labToAdd = null) => {
    const repType = (typeof valToAdd === 'string' && valToAdd.trim() ? valToAdd : tempInvestigation).trim().toUpperCase();
    if (!repType) return;
    const rawLab = (typeof labToAdd === 'string' && labToAdd.trim() ? labToAdd : tempLabName).trim();
    const labName = (rawLab ? resolveMasterShortcut('lab_name', rawLab) : '').trim().toUpperCase();
    setVisitForm((prev) => {
      const current = prev || visitFormRef.current || visitForm;
      const list = current.investigationList || [];
      const updatedList = [...list, { id: Date.now() + '-' + Math.random(), reportType: repType, labName }];
      const updated = {
        ...current,
        investigationList: updatedList,
        investigation: updatedList.map((i) => i.reportType).join(', '),
      };
      visitFormRef.current = updated;
      return updated;
    });
    setTempInvestigation('');
    setTempLabName('');
  };

  const handleRemoveInvestigation = (idToRemove) => {
    setVisitForm((prev) => {
      const current = prev || visitFormRef.current || visitForm;
      const list = (current.investigationList || []).filter((i) => i.id !== idToRemove);
      const updated = {
        ...current,
        investigationList: list,
        investigation: list.map((i) => i.reportType).join(', '),
      };
      visitFormRef.current = updated;
      return updated;
    });
  };

  const handleAddIpdDetail = (valToAdd = null) => {
    const raw = (typeof valToAdd === 'string' && valToAdd.trim() ? valToAdd : tempIpd).trim();
    if (!raw) return;
    const resolvedIpd = resolveMasterShortcut('ipd', raw);
    setVisitForm((prev) => {
      const current = prev || visitFormRef.current || visitForm;
      const list = current.ipdDetails || [];
      const updatedList = [...list, resolvedIpd];
      const updated = { ...current, ipdDetails: updatedList };
      visitFormRef.current = updated;
      return updated;
    });
    setTempIpd('');
  };

  const handleRemoveIpdDetail = (idxToRemove) => {
    setVisitForm((prev) => {
      const current = prev || visitFormRef.current || visitForm;
      const list = (current.ipdDetails || []).filter((_, idx) => idx !== idxToRemove);
      const updated = { ...current, ipdDetails: list };
      visitFormRef.current = updated;
      return updated;
    });
  };

  const handleAddClinicMedicine = () => {
    const med = (clinicMedForm.medicine || '').trim();
    if (!med) return;
    const resolvedMed = resolveMasterShortcut('medicine', med);
    const updatedItem = {
      id: editingTreatmentId || Date.now() + '-' + Math.random(),
      item: resolvedMed,
      qty: String(clinicMedForm.qty || '').trim(),
      morning: String(clinicMedForm.morning || '').trim(),
      noon: String(clinicMedForm.noon || '').trim(),
      evening: String(clinicMedForm.evening || '').trim(),
    };
    setVisitForm((prev) => {
      const current = prev || visitFormRef.current || visitForm;
      const list = current.treatments || [];
      const treatments = editingTreatmentId
        ? list.map((tr, i) => ((tr.id || i) === editingTreatmentId ? { ...tr, ...updatedItem } : tr))
        : [...list, updatedItem];
      const updated = { ...current, treatments };
      visitFormRef.current = updated;
      return updated;
    });
    setEditingTreatmentId(null);
    setClinicMedForm({ medicine: '', qty: '', morning: '', noon: '', evening: '' });
    setTimeout(() => {
      clinicMedInputRef.current?.focus();
    }, 40);
  };

  const handleEditClinicMedicine = (tr, idx) => {
    setEditingTreatmentId(tr.id || idx);
    setClinicMedForm({
      medicine: tr.item || '',
      qty: String(tr.qty || '1'),
      morning: String(tr.morning ?? '1'),
      noon: String(tr.noon ?? '0'),
      evening: String(tr.evening ?? '1'),
    });
    setTimeout(() => {
      clinicMedInputRef.current?.focus();
    }, 30);
  };

  const handleAddPrescriptionItem = () => {
    const med = (rxForm.medicine || '').trim();
    if (!med) return;
    const resolvedMed = resolveMasterShortcut('medicine', med);
    const rawSos = (rxForm.sosInstruction || '').trim();
    const resolvedSos = rawSos ? resolveMasterShortcut('sos', rawSos) : '';
    const updatedRx = {
      id: editingRxId || Date.now() + '-' + Math.random(),
      medicine: resolvedMed,
      qty: String(rxForm.qty || '').trim(),
      morning: String(rxForm.morning || '').trim(),
      noon: String(rxForm.noon || '').trim(),
      evening: String(rxForm.evening || '').trim(),
      night: String(rxForm.night || '').trim(),
      timing: rxForm.timing || '',
      sosInstruction: resolvedSos,
    };
    setVisitForm((prev) => {
      const current = prev || visitFormRef.current || visitForm;
      const list = current.prescriptions || [];
      const prescriptions = editingRxId
        ? list.map((rx, i) => ((rx.id || i) === editingRxId ? { ...rx, ...updatedRx } : rx))
        : [...list, updatedRx];
      const updated = { ...current, prescriptions };
      visitFormRef.current = updated;
      return updated;
    });
    setEditingRxId(null);
    setRxForm({ medicine: '', qty: '', morning: '', noon: '', evening: '', night: '', timing: '', sosInstruction: '' });
    setTimeout(() => {
      rxMedInputRef.current?.focus();
    }, 40);
  };

  const handleEditPrescriptionItem = (rx, idx) => {
    setEditingRxId(rx.id || idx);
    setRxForm({
      medicine: rx.medicine || '',
      qty: String(rx.qty || '10'),
      morning: String(rx.morning ?? '1'),
      noon: String(rx.noon ?? '0'),
      evening: String(rx.evening ?? '1'),
      night: String(rx.night ?? '0'),
      timing: rx.timing || 'AF',
      sosInstruction: rx.sosInstruction || '',
    });
    setTimeout(() => {
      rxMedInputRef.current?.focus();
    }, 30);
  };

  const handleDietaryCodeChange = (rawVal) => {
    const code = rawVal.toUpperCase();
    setDietaryCodeInput(code);
    const token = code.trim();
    if (!token) {
      setDietarySuggestions([]);
      setShowDietaryDropdown(false);
      return;
    }
    const list = masterDataCache['dietary'] || dietaryMasterList || [];
    const matches = list.filter((item) => {
      const short = (item.shortcut || '').toUpperCase();
      const val = (item.value || '').toUpperCase();
      return short.startsWith(token) || short.includes(token) || val.includes(token);
    });
    setDietarySuggestions(matches);
    setDietaryHighlightIndex(0);
    setShowDietaryDropdown(matches.length > 0);

    // Auto-fill advice text if exact shortcut matches!
    const exactMatch = list.find((i) => i.shortcut && i.shortcut.trim().toUpperCase() === token);
    if (exactMatch) {
      setDietaryTextInput(exactMatch.value);
    }
  };

  const handleSelectDietarySuggestion = (item) => {
    setDietaryCodeInput(item.shortcut || '');
    setDietaryTextInput(item.value || '');
    setShowDietaryDropdown(false);
    handleApplyDietaryItem(item.value);
  };

  const handleApplyDietary = async () => {
    let advice = (dietaryTextInput || '').trim();
    const code = (dietaryCodeInput || '').trim().toUpperCase();

    // If advice is empty but code is given, resolve code from Master Data
    if (!advice && code) {
      const list = masterDataCache['dietary'] || dietaryMasterList || [];
      let match = list.find(
        (i) => (i.shortcut && i.shortcut.trim().toUpperCase() === code) ||
          (i.value && i.value.trim().toUpperCase() === code)
      );
      if (!match) {
        try {
          const res = await masterDataAPI.getItems('dietary', code, 1, 10);
          if (res && res.success && Array.isArray(res.data) && res.data.length > 0) {
            match = res.data.find(
              (i) => (i.shortcut && i.shortcut.trim().toUpperCase() === code) ||
                (i.value && i.value.trim().toUpperCase() === code)
            ) || res.data[0];
          }
        } catch (e) { }
      }
      if (match) {
        advice = match.value;
      } else {
        advice = code;
      }
    } else if (code && !advice) {
      const list = masterDataCache['dietary'] || dietaryMasterList || [];
      const match = list.find((i) => i.shortcut && i.shortcut.trim().toUpperCase() === code);
      if (match) advice = match.value;
    }

    if (!advice) return;
    handleApplyDietaryItem(advice);
  };

  const handleApplyDietaryItem = (adviceText) => {
    if (!adviceText || !adviceText.trim()) return;
    const clean = adviceText.trim();
    setVisitForm((prev) => {
      const current = prev || visitFormRef.current || visitForm;
      const currentList = (current.dietary || '')
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);
      if (!currentList.includes(clean)) {
        const updatedList = [...currentList, clean];
        const updatedStr = updatedList.join('\n');
        const updated = { ...current, dietary: updatedStr };
        visitFormRef.current = updated;
        return updated;
      }
      return current;
    });
    setDietaryCodeInput('');
    setDietaryTextInput('');
    setShowDietaryDropdown(false);
  };

  const handleRemoveDietaryItem = (itemToRemove) => {
    setVisitForm((prev) => {
      const current = prev || visitFormRef.current || visitForm;
      const currentList = (current.dietary || '')
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);
      const updatedList = currentList.filter((i) => i !== itemToRemove);
      const updatedStr = updatedList.join('\n');
      const updated = { ...current, dietary: updatedStr };
      visitFormRef.current = updated;
      return updated;
    });
  };

  // --- Treatment Row Handlers (with Auto-Add on typing) ---
  const handleAddTreatment = () => {
    setVisitForm((prev) => {
      const current = prev || visitFormRef.current || visitForm;
      const updated = {
        ...current,
        treatments: [
          ...(current.treatments || []),
          { id: Date.now() + '-' + Math.random(), item: '', qty: '1' },
        ],
      };
      visitFormRef.current = updated;
      return updated;
    });
  };

  const handleUpdateTreatment = (id, field, value) => {
    setVisitForm((prev) => {
      const current = prev || visitFormRef.current || visitForm;
      const treatments = current.treatments || [];
      const idx = treatments.findIndex((t) => t.id === id);
      const isLast = idx === treatments.length - 1;
      const updated = treatments.map((t) =>
        t.id === id ? { ...t, [field]: value } : t
      );

      // Auto add new row when writing in the item field of the last row
      if (isLast && field === 'item' && value && String(value).trim().length > 0) {
        updated.push({
          id: Date.now() + '-' + Math.random(),
          item: '',
          qty: '1',
        });
      }

      const res = { ...current, treatments: updated };
      visitFormRef.current = res;
      return res;
    });
  };

  const handleRemoveTreatment = (id, index) => {
    setVisitForm((prev) => {
      const current = prev || visitFormRef.current || visitForm;
      const list = current.treatments || [];
      const filtered = list.filter((t, idx) => {
        if (id !== undefined && id !== null && (t.id === id || t._id === id)) return false;
        if (index !== undefined && index !== null && idx === index) return false;
        return true;
      });
      const res = {
        ...current,
        treatments: filtered,
      };
      visitFormRef.current = res;
      return res;
    });
  };

  // --- Prescription Row Handlers (with Auto-Add on typing) ---
  const handleAddPrescription = () => {
    setVisitForm((prev) => {
      const current = prev || visitFormRef.current || visitForm;
      const updated = {
        ...current,
        prescriptions: [
          ...(current.prescriptions || []),
          {
            id: Date.now() + '-' + Math.random(),
            medicine: '',
            qty: '',
            morning: '1',
            noon: '0',
            evening: '1',
            night: '0',
            timing: 'AF',
          },
        ],
      };
      visitFormRef.current = updated;
      return updated;
    });
  };

  const handleUpdatePrescription = (id, field, value) => {
    setVisitForm((prev) => {
      const current = prev || visitFormRef.current || visitForm;
      const prescriptions = current.prescriptions || [];
      const idx = prescriptions.findIndex((p) => p.id === id);
      const isLast = idx === prescriptions.length - 1;
      const updated = prescriptions.map((p) =>
        p.id === id ? { ...p, [field]: value } : p
      );

      // Auto add new row when writing in the medicine field of the last row
      if (isLast && field === 'medicine' && value && String(value).trim().length > 0) {
        updated.push({
          id: Date.now() + '-' + Math.random(),
          medicine: '',
          qty: '',
          morning: '1',
          noon: '0',
          evening: '1',
          night: '0',
          timing: 'AF',
        });
      }

      const res = { ...current, prescriptions: updated };
      visitFormRef.current = res;
      return res;
    });
  };

  const handleRemovePrescription = (id, index) => {
    setVisitForm((prev) => {
      const current = prev || visitFormRef.current || visitForm;
      const list = current.prescriptions || [];
      const filtered = list.filter((p, idx) => {
        if (id !== undefined && id !== null && (p.id === id || p._id === id)) return false;
        if (index !== undefined && index !== null && idx === index) return false;
        return true;
      });
      const res = {
        ...current,
        prescriptions: filtered,
      };
      visitFormRef.current = res;
      return res;
    });
  };

  // --- Open New Case Form ---
  const handleOpenNewCase = (targetPatient = null) => {
    const patientToUse = targetPatient || currentPatientRef.current || currentPatient;
    if (!patientToUse) {
      showToast('Please search and select a patient first to start a new case visit.', 'error');
      return;
    }
    setEditingVisitId(null);
    editingVisitIdRef.current = null;
    setEditingVisit(null);
    editingVisitRef.current = null;
    setReceivedManuallyEdited(false);
    setAttachedReport(null);
    attachedReportRef.current = null;

    const patientAllergies = Array.isArray(patientToUse.allergies)
      ? patientToUse.allergies.map((a) => String(a).toUpperCase())
      : patientToUse.allergies
        ? [String(patientToUse.allergies).toUpperCase()]
        : [];

    const freshForm = {
      ...initialVisitForm,
      visitDate: getTodayDateStr(),
      bp: '',
      sugar: '',
      other: '',
      reference: '',
      allergyList: patientAllergies,
      complaintList: [],
      investigationList: [],
      ipdDetails: [],
      treatments: [],
      prescriptions: [],
      dietary: '',
      charge: '',
      received: '',
      due: '',
    };
    visitFormRef.current = freshForm;
    setVisitForm(freshForm);
    setShowNewCaseForm(true);
    showNewCaseFormRef.current = true;
  };

  // --- Start New Case (Alias for handleOpenNewCase) ---
  const handleStartNewCase = (targetPatient = null) => {
    handleOpenNewCase(targetPatient);
  };

  // --- Start Edit on an Existing Past Visit ---
  const handleStartEditVisit = (visit) => {
    setEditingVisitId(visit._id);
    editingVisitIdRef.current = visit._id;
    setEditingVisit(visit);
    editingVisitRef.current = visit;
    const compList = Array.isArray(visit.complaintList) && visit.complaintList.length > 0
      ? visit.complaintList
      : (visit.complaint
        ? visit.complaint.split(',').map((c) => c.trim().toUpperCase()).filter(Boolean)
        : []);
    const invList = Array.isArray(visit.investigationList) && visit.investigationList.length > 0
      ? visit.investigationList
      : (visit.investigation
        ? visit.investigation.split(',').map((i, idx) => ({
          id: `${Date.now()}-${idx}`,
          reportType: i.trim().toUpperCase(),
          labName: '',
        }))
        : []);
    const ipdList = Array.isArray(visit.ipdDetails)
      ? visit.ipdDetails.map((i) => (typeof i === 'string' ? i : i?.item || '')).filter(Boolean)
      : (typeof visit.ipdDetails === 'string' && visit.ipdDetails.trim()
        ? visit.ipdDetails.split(',').map((s) => s.trim()).filter(Boolean)
        : []);
    const algList = Array.isArray(visit.allergies) && visit.allergies.length > 0
      ? visit.allergies
      : Array.isArray(currentPatient?.allergies)
        ? currentPatient.allergies
        : [];

    const formVals = {
      visitDate: visit.visitDate ? String(visit.visitDate).split('T')[0] : getTodayDateStr(),
      bp: visit.bp || '',
      sugar: visit.sugar || '',
      other: visit.other || '',
      reference: visit.reference || '',
      investigation: visit.investigation || '',
      investigationList: invList,
      complaint: visit.complaint || '',
      complaintList: compList,
      allergyList: algList,
      ipdDetails: ipdList,
      treatments:
        visit.treatments && visit.treatments.length > 0
          ? visit.treatments.map((t, idx) => ({
            id: t._id || `${Date.now()}-${idx}`,
            item: t.item,
            qty: t.qty !== undefined && t.qty !== null ? String(t.qty) : '1',
            morning: t.morning || '1',
            noon: t.noon || '0',
            evening: t.evening || '1',
          }))
          : [],
      prescriptions:
        visit.prescriptions && visit.prescriptions.length > 0
          ? visit.prescriptions.map((p, idx) => ({
            id: p._id || `${Date.now()}-${idx}`,
            medicine: p.medicine,
            qty: p.qty !== undefined && p.qty !== null ? String(p.qty) : '',
            morning: p.morning !== undefined && p.morning !== null ? String(p.morning) : '',
            noon: p.noon !== undefined && p.noon !== null ? String(p.noon) : '',
            evening: p.evening !== undefined && p.evening !== null ? String(p.evening) : '',
            night: p.night !== undefined && p.night !== null ? String(p.night) : '',
            timing: p.timing || '',
            sosInstruction: p.sosInstruction || '',
          }))
          : [],
      dietary: visit.dietary || '',
      charge: String(visit.charge || 0),
      received: String(visit.received || 0),
    };
    setVisitForm(formVals);
    visitFormRef.current = formVals;
    setReceivedManuallyEdited(String(visit.received ?? '') !== String(visit.charge ?? ''));
    setAttachedReport(visit.labReport || null);
    attachedReportRef.current = visit.labReport || null;
    if (!visit.labReport && visit.labReportId) {
      labReportAPI
        .getById(visit.labReportId)
        .then((res) => {
          const rep = res?.data || res?.report || null;
          if (rep && editingVisitIdRef.current === visit._id) {
            setAttachedReport(rep);
            attachedReportRef.current = rep;
          }
        })
        .catch(() => { });
    }
    setShowNewCaseForm(true);
    showNewCaseFormRef.current = true;
    setShowHistoryModal(false);
    showToast('Loaded visit from ' + (visit.visitDate || 'past record') + ' into form for editing.');
  };

  // --- Save / Update Visit & Optional Print ---
  const handleSaveVisit = async (andPrint = false) => {
    if (isSavingVisitRef.current) return;

    const patient = currentPatientRef.current || currentPatient;
    if (!patient) {
      showToast('Please search and select a patient first.', 'error');
      return;
    }

    // Always read from the synchronous ref to guarantee the freshest user-entered values
    const form = visitFormRef.current || visitForm;
    const editingId =
      editingVisitIdRef.current !== undefined && editingVisitIdRef.current !== null
        ? editingVisitIdRef.current
        : editingVisitId;
    const labReport = attachedReportRef.current || attachedReport;

    const formCharge = Math.max(0, Number(form.charge) || 0);
    const formReceived = Math.max(0, Number(form.received) || 0);

    // Auto-resolve any shortcuts typed in treatments & prescriptions using master data cache
    const validTreatments = (form.treatments || [])
      .map((t) => {
        const rawItem = (t?.item || '').trim();
        const resolvedItem = resolveMasterShortcut('medicine', rawItem);
        return {
          item: resolvedItem,
          qty: String(t?.qty || '').trim() || '1',
          morning: String(t?.morning || '1').trim(),
          noon: String(t?.noon || '0').trim(),
          evening: String(t?.evening || '1').trim(),
        };
      })
      .filter((t) => t && t.item && String(t.item).trim());

    const validPrescriptions = (form.prescriptions || [])
      .map((p) => {
        const rawMed = (p?.medicine || '').trim();
        const resolvedMed = resolveMasterShortcut('medicine', rawMed);
        return {
          medicine: resolvedMed,
          qty: String(p?.qty || '').trim(),
          morning: String(p?.morning ?? '').trim(),
          noon: String(p?.noon ?? '').trim(),
          evening: String(p?.evening ?? '').trim(),
          night: String(p?.night ?? '').trim(),
          timing: p?.timing || '',
          sosInstruction: (p?.sosInstruction || '').trim(),
        };
      })
      .filter((p) => p && p.medicine && String(p.medicine).trim());

    const cleanAllergies = form.allergyList || [];
    const cleanComplaints = (form.complaintList && form.complaintList.length > 0)
      ? form.complaintList.join(', ')
      : (form.complaint || '').trim();
    const cleanInvestigations = (form.investigationList && form.investigationList.length > 0)
      ? form.investigationList.map((i) => i.reportType).join(', ')
      : (form.investigation || '').trim();
    const cleanIpd = form.ipdDetails || [];

    const hasAnyData =
      (form.bp && form.bp.trim()) ||
      (form.sugar && form.sugar.trim()) ||
      (form.other && form.other.trim()) ||
      (form.reference && form.reference.trim()) ||
      cleanInvestigations ||
      cleanComplaints ||
      cleanAllergies.length > 0 ||
      cleanIpd.length > 0 ||
      validTreatments.length > 0 ||
      validPrescriptions.length > 0 ||
      (form.dietary && form.dietary.trim()) ||
      formCharge > 0 ||
      labReport;

    const resetCaseFormAfterSave = () => {
      setCurrentPatient(null);
      currentPatientRef.current = null;
      setPatientSearch('');
      setPatientDob('');
      setPatientAge('');
      setPatientPhone('');
      setPatientHouseNo('');
      setPatientArea('');
      setSelectedFamily(null);
      setFamilyHeadName('');
      setTempAllergy('');
      setTempComplaint('');
      setTempInvestigation('');
      setTempLabName('');
      setTempIpd('');
      setDietaryTextInput('');
      setDietaryCodeInput('');
      setClinicMedForm({ medicine: '', qty: '', morning: '', noon: '', evening: '' });
      setRxForm({
        medicine: '',
        qty: '',
        morning: '',
        noon: '',
        evening: '',
        night: '',
        timing: '',
        sosInstruction: '',
      });
      setShowInlineHistory(false);
      setReceivedManuallyEdited(false);
      setVisitForm(initialVisitForm);
      visitFormRef.current = initialVisitForm;
      setEditingVisitId(null);
      editingVisitIdRef.current = null;
      setEditingVisit(null);
      editingVisitRef.current = null;
      setAttachedReport(null);
      attachedReportRef.current = null;
    };

    if (!hasAnyData) {
      if (patient.isNewPatient) {
        const hasAgeOrDob = Boolean(String(patientAge || '').trim() || String(patientDob || '').trim());
        const hasLocation = Boolean(String(patientArea || '').trim());
        if (!hasAgeOrDob || !hasLocation) {
          showToast('Please enter Age and Society / Area to save new patient entry.', 'error');
          if (!hasAgeOrDob) {
            ageInputRef.current?.focus();
          } else {
            societyInputRef.current?.focus();
          }
          return;
        }

        try {
          isSavingVisitRef.current = true;
          setIsSavingVisit(true);
          const resolvedAgeRecordedAt = ageManuallyEdited
            ? new Date().toISOString()
            : (patientAgeRecordedAt || (patientAge ? new Date().toISOString() : null));

          let regRes;
          const upper = (v) => String(v || '').trim().toUpperCase();
          if (selectedFamily?.familyId) {
            regRes = await patientAPI.addMember({
              familyId: selectedFamily.familyId,
              name: upper(patient.name),
              age: upper(patientAge),
              dob: patientDob,
              ageRecordedAt: resolvedAgeRecordedAt,
              gender: patientGender || '',
              phone: String(patientPhone || '').trim(),
              houseNo: upper(patientHouseNo),
              area: upper(patientArea),
            });
          } else if (familyHeadName && familyHeadName.trim()) {
            regRes = await familyAPI.registerHead({
              headName: upper(familyHeadName),
              age: upper(patientAge),
              dob: patientDob,
              ageRecordedAt: resolvedAgeRecordedAt,
              gender: patientGender || '',
              phone: String(patientPhone || '').trim(),
              houseNo: upper(patientHouseNo),
              area: upper(patientArea),
            });
          } else {
            regRes = await patientAPI.addMember({
              familyId: 'UNLINKED',
              name: upper(patient.name),
              age: upper(patientAge),
              dob: patientDob,
              ageRecordedAt: resolvedAgeRecordedAt,
              gender: patientGender || '',
              phone: String(patientPhone || '').trim(),
              houseNo: upper(patientHouseNo),
              area: upper(patientArea),
            });
          }

          if (regRes.success && regRes.patient) {
            const savedPatientObj = {
              ...regRes.patient,
              isNewPatient: false,
              family: regRes.family || selectedFamily || null,
            };
            addToRecentSearched(savedPatientObj);
            updateCachedPatient(savedPatientObj);
            invalidateMasterCache('area');
            preloadMasterData('area');
            showToast('New patient registered successfully (patient entry only, not added to Recent History).');
            resetCaseFormAfterSave();
            setTimeout(() => patientSearchInputRef.current?.focus(), 40);
          } else {
            showToast(regRes.message || 'Failed to register new patient', 'error');
          }
        } catch (err) {
          console.error('Error registering patient:', err);
          showToast('Error registering patient: ' + (err.response?.data?.message || err.message || 'Server error'), 'error');
        } finally {
          setIsSavingVisit(false);
          isSavingVisitRef.current = false;
        }
        return;
      }

      showToast('Please enter at least one clinical detail, complaint, injection/IPD, or medicine before saving.', 'error');
      return;
    }

    try {
      isSavingVisitRef.current = true;
      setIsSavingVisit(true);
      const resolvedFamilyId = patient.isNewPatient
        ? (selectedFamily?.familyId || (familyHeadName && familyHeadName.trim() ? 'NEW' : 'UNLINKED'))
        : patient.familyId;
      const resolvedHeadName = (familyHeadName && familyHeadName.trim())
        ? familyHeadName.trim()
        : '';

      const upper = (v) => String(v || '').trim().toUpperCase();
      const ageToSave = (!ageManuallyEdited && !patient.isNewPatient && patient.age !== undefined && patient.age !== null && String(patient.age).trim())
        ? String(patient.age)
        : patientAge;
      const payload = {
        patientId: patient.patientId,
        familyId: resolvedFamilyId,
        familyHeadName: upper(resolvedHeadName),
        patientName: upper(patient.name),
        visitDate: form.visitDate || getTodayDateStr(),
        dob: patientDob,
        age: upper(ageToSave),
        gender: patientGender || '',
        ageRecordedAt: ageManuallyEdited ? (form.visitDate || new Date().toISOString()) : patientAgeRecordedAt,
        ageManuallyEdited,
        phone: String(patientPhone || '').trim(),
        houseNo: upper(patientHouseNo),
        area: upper(patientArea),
        bp: upper(form.bp),
        sugar: upper(form.sugar),
        other: upper(form.other),
        reference: upper(form.reference),
        investigation: upper(cleanInvestigations),
        investigationList: (form.investigationList || []).map((i) => ({
          ...i,
          reportType: upper(i?.reportType),
          labName: upper(i?.labName || ''),
        })),
        complaint: upper(cleanComplaints),
        complaintList: (form.complaintList || []).map((c) => upper(c)).filter(Boolean),
        allergies: cleanAllergies.map((a) => upper(a)).filter(Boolean),
        ipdDetails: cleanIpd.map((i) => upper(i)).filter(Boolean),
        treatments: validTreatments.map((t) => ({ ...t, item: upper(t.item), qty: upper(t.qty) })),
        prescriptions: validPrescriptions.map((p) => ({
          ...p,
          medicine: upper(p.medicine),
          qty: upper(p.qty),
          sosInstruction: upper(p.sosInstruction),
        })),
        dietary: upper(form.dietary),
        charge: formCharge,
        received: formReceived,
        labReport: labReport || null,
      };

      let res;
      // When editing an existing visit, update that case directly in-place without creating a duplicate/redundant copy
      if (editingId) {
        res = await visitAPI.update(editingId, payload);
      } else {
        res = await visitAPI.create({
          ...payload,
          visitDate: form.visitDate || getTodayDateStr(),
        });
      }

      if (res.success) {
        // Clear Recent History cache and trigger live refresh across all components
        try {
          window.dispatchEvent(new CustomEvent('cms_visit_saved', { detail: res.visit }));
        } catch (e) { }
        ['medicine', 'complaint', 'investigation', 'ipd', 'allergy', 'area', 'sos'].forEach((t) => {
          invalidateMasterCache(t);
          preloadMasterData(t);
        });

        showToast(
          editingId
            ? 'Visit record updated successfully!'
            : 'New visit saved successfully and dues updated!'
        );

        const savedPatientObj = {
          ...patient,
          patientId: res.visit?.patientId || patient.patientId,
          familyId: res.visit?.familyId || resolvedFamilyId,
          isNewPatient: false,
          isHead: !selectedFamily && resolvedHeadName.toUpperCase() === (patient.name || '').trim().toUpperCase(),
          age: patientAge || patient.age,
          gender: patientGender || (patient.gender && patient.gender !== 'Not Specified' ? patient.gender : ''),
          dob: patientDob || patient.dob,
          ageRecordedAt: ageManuallyEdited ? new Date().toISOString() : (patientAgeRecordedAt || patient.ageRecordedAt || new Date().toISOString()),
          phone: patientPhone || patient.phone,
          houseNo: patientHouseNo || patient.houseNo,
          area: patientArea || patient.area,
          family: selectedFamily
            ? {
              ...selectedFamily,
              familyDue: res.familyDue !== undefined ? res.familyDue : selectedFamily.familyDue,
            }
            : {
              familyId: res.visit?.familyId || resolvedFamilyId,
              headName: resolvedHeadName,
              area: patientArea,
              houseNo: patientHouseNo,
              phone: patientPhone,
              familyDue: res.familyDue !== undefined ? res.familyDue : 0,
            },
          totalDue: res.totalDue !== undefined ? res.totalDue : patient.totalDue,
          deposit: res.deposit !== undefined ? res.deposit : (patient.deposit || 0),
        };

        if (patient.isNewPatient && res.visit?.patientId) {
          setCurrentPatient(savedPatientObj);
          currentPatientRef.current = savedPatientObj;
        }

        addToRecentSearched(savedPatientObj);

        // Update cached patient directly in memory with new due / deposit balances
        updateCachedPatient(savedPatientObj);

        if (andPrint) {
          const visitForPrint = res.visit || {
            ...payload,
            _id: editingId || 'printed-case',
          };
          const preparedVisit = {
            ...visitForPrint,
            patientName: visitForPrint.patientName || payload.patientName,
            age: visitForPrint.age || payload.age,
            dob: visitForPrint.dob || payload.dob,
            ageRecordedAt: visitForPrint.ageRecordedAt || payload.ageRecordedAt,
            phone: visitForPrint.phone || payload.phone,
            bp: visitForPrint.bp !== undefined ? visitForPrint.bp : payload.bp,
            sugar: visitForPrint.sugar !== undefined ? visitForPrint.sugar : payload.sugar,
            patient: savedPatientObj,
          };
          setPendingPrintVisit(preparedVisit);
          setPrintVisit(preparedVisit);
          setPrintDietary(form.dietary || '');
          setShowLanguageModal(true);
        }

        // Cleanly reset form fields and active patient in one synchronous batch for 0ms response
        resetCaseFormAfterSave();
      } else {
        showToast(res.message || 'Failed to save visit', 'error');
      }
    } catch (err) {
      console.error('Error saving visit:', err);
      showToast('Error saving visit: ' + (err.message || 'Server error'), 'error');
    } finally {
      setIsSavingVisit(false);
      isSavingVisitRef.current = false;
    }
  };

  handleSaveVisitRef.current = handleSaveVisit;

  const handleDeleteVisit = async (visitId) => {
    if (!window.confirm('Are you sure you want to delete this visit record?')) return;
    try {
      const res = await visitAPI.delete(visitId);
      if (res.success) {
        showToast('Visit record deleted and dues updated');
        const patRes = await patientAPI.getById(currentPatient.patientId);
        if (patRes.success && patRes.patient) {
          setCurrentPatient(patRes.patient);
        }
        loadPatientVisits(currentPatient.patientId);
      }
    } catch (err) {
      showToast('Failed to delete visit', 'error');
    }
  };

  const handleOpenEditModal = () => {
    if (!currentPatient) return;
    setEditFormData({
      name: currentPatient.name || '',
      relation: currentPatient.relation || 'Member',
      age: currentPatient.age || patientAge || '',
      dob: currentPatient.dob || patientDob || '',
      gender:
        currentPatient.gender && currentPatient.gender !== 'Not Specified'
          ? currentPatient.gender
          : patientGender || '',
      bloodGroup: currentPatient.bloodGroup || '',
      allergies: Array.isArray(currentPatient.allergies)
        ? currentPatient.allergies.join(', ')
        : currentPatient.allergies || '',
      houseNo: currentPatient.houseNo || patientHouseNo || currentPatient.family?.houseNo || '',
      area: currentPatient.area || patientArea || '',
      phone: currentPatient.phone || patientPhone || '',
    });
    const curHeadName = currentPatient.family?.headName || (currentPatient.isHead ? currentPatient.name : '');
    setEditHeadSearch(curHeadName);
    setEditSelectedFamily(
      currentPatient.familyId
        ? { familyId: currentPatient.familyId, headName: curHeadName || `FAM-${currentPatient.familyId}` }
        : null
    );
    setEditFamilyAction('keep');
    setEditHeadResults([]);
    setShowEditHeadDropdown(false);
    setShowEditModal(true);
  };

  const handleSaveEditPatient = async (e) => {
    e.preventDefault();
    if (!editFormData.name.trim()) {
      showToast('Patient name is required', 'error');
      return;
    }
    try {
      setEditSaving(true);
      const updatePayload = {
        ...editFormData,
      };
      if (String(editFormData.age || '').trim() !== String(currentPatient.age || '').trim()) {
        updatePayload.ageRecordedAt = new Date().toISOString();
      }
      if (editFamilyAction === 'link-existing' && editSelectedFamily?.familyId) {
        updatePayload.familyAction = 'link-existing';
        updatePayload.familyId = editSelectedFamily.familyId;
      } else if (editFamilyAction === 'create-head' && editHeadSearch.trim()) {
        updatePayload.familyAction = 'create-head';
        updatePayload.newFamilyHeadName = editHeadSearch.trim().toUpperCase();
      } else if (editFamilyAction === 'unlink') {
        updatePayload.familyAction = 'unlink';
      }

      const res = await patientAPI.update(currentPatient._id, updatePayload);
      if (res.success && res.patient) {
        const updatedPatient = {
          ...currentPatient,
          ...res.patient,
          family: res.family !== undefined ? res.family : currentPatient.family,
        };
        setCurrentPatient(updatedPatient);
        currentPatientRef.current = updatedPatient;
        updateCachedPatient(updatedPatient);

        const nextDob = res.patient.dob || '';
        const nextRecAt = res.patient.ageRecordedAt || res.patient.createdAt || res.patient.updatedAt || null;
        const nextRawAge = res.patient.age !== undefined && res.patient.age !== null ? String(res.patient.age) : '';
        const calc = calculateContinuousAge(nextRawAge, nextRecAt, nextDob, visitForm.visitDate || null);
        const yMatch = calc.match(/^(\d+)Y/i);

        setPatientDob(nextDob);
        setPatientAge(yMatch ? yMatch[1] : nextRawAge);
        setPatientAgeRecordedAt(nextRecAt);
        setAgeManuallyEdited(false);
        setPatientGender(res.patient.gender && res.patient.gender !== 'Not Specified' ? res.patient.gender : '');
        setPatientPhone(res.patient.phone || '');
        setPatientHouseNo(res.patient.houseNo || '');
        const resolvedLoc = res.patient.area || '';
        setPatientArea(resolvedLoc);
        restoreExistingPatientHeadState(updatedPatient);
        if (Array.isArray(res.patient.allergies)) {
          updateFormField('allergyList', res.patient.allergies);
        }

        setShowEditModal(false);
        showToast('Patient details updated successfully!');
      }
    } catch (err) {
      showToast(err.response?.data?.message || 'Failed to update patient', 'error');
    } finally {
      setEditSaving(false);
    }
  };

  const handleDeletePatient = async () => {
    try {
      setDeletingPatient(true);
      const deletedPid = currentPatient.patientId;
      const deletedMongoId = currentPatient._id;
      const deletedName = currentPatient.name;

      const res = await patientAPI.delete(deletedMongoId);
      if (res.success) {
        setShowDeleteModal(false);
        // Immediately purge from RAM cache, recent searches, and dropdown visit cache
        removeCachedPatient(deletedPid, deletedMongoId);
        setRecentPatientsList((prev) => {
          const updated = prev.filter((item) => item.patientId !== deletedPid && item._id !== deletedMongoId);
          try {
            localStorage.setItem('cms_recent_patients_v1', JSON.stringify(updated));
          } catch (e) { }
          return updated;
        });
        setDropdownVisitsMap((prev) => {
          const next = { ...prev };
          if (deletedPid) delete next[deletedPid];
          return next;
        });
        setSearchResults((prev) => prev.filter((item) => item.patientId !== deletedPid && item._id !== deletedMongoId));
        handleClearActivePatient();
        setPatientSearch('');
        showToast(`Patient ${deletedName} and all related records deleted successfully.`);
      }
    } catch (err) {
      showToast(err.response?.data?.message || 'Failed to delete patient', 'error');
    } finally {
      setDeletingPatient(false);
    }
  };

  return (
    <div className="patient-record-container" style={styles.container}>
      {/* Toast Notification */}
      {toastMessage.text && (
        <div
          style={{
            ...styles.toast,
            backgroundColor:
              toastMessage.type === 'error' ? 'var(--danger)' : 'var(--primary)',
          }}
        >
          {toastMessage.type === 'error' ? (
            <AlertCircle size={16} color="#FFF" />
          ) : (
            <CheckCircle size={16} color="#FFF" />
          )}
          <span>{toastMessage.text}</span>
        </div>
      )}

      {/* 2-COLUMN MAIN CLINICAL WORKSPACE (FULL RESPONSIVE & FULL SPACE UTILIZATION) */}
      <div className="patient-record-main" style={styles.photoLayoutMain}>
        {/* LEFT COLUMN (~50% width on desktop, 100% on mobile/tablet) */}
        <div className="patient-record-left-col" style={styles.photoLeftCol}>
          {/* CARD 1: Patient Details (System Theme) */}
          <div className="pr-section-card" style={{ ...styles.photoCard, borderColor: '#5FA899', position: 'relative', zIndex: 50, overflow: 'visible' }}>
            <div style={styles.photoHeaderBlue}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <User size={14} color="#146B5C" />
                <span style={styles.photoHeaderTitle}>Patient Details</span>
              </div>
              {currentPatient && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <button
                    type="button"
                    onClick={handleOpenEditModal}
                    style={styles.photoMiniActionBtn}
                    title="Edit Patient Demographics"
                  >
                    <Edit3 size={11} />
                    <span>Edit Patient</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      handleClearActivePatient();
                      setPatientSearch('');
                      setSearchResults([]);
                    }}
                    style={styles.photoMiniActionBtn}
                    title="Switch / Search another patient"
                  >
                    <Search size={11} />
                    <span>Change</span>
                  </button>
                </div>
              )}
            </div>

            <div style={styles.photoCardBody}>
              {/* EDITING CASE ACTIVE BANNER */}
              {editingVisitId && (
                <div style={{
                  backgroundColor: '#FEF3C7',
                  border: '1px solid #F59E0B',
                  borderRadius: '6px',
                  padding: '7px 12px',
                  marginBottom: '10px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '8px'
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <span style={{ backgroundColor: '#D97706', color: '#FFFFFF', padding: '2px 8px', borderRadius: '4px', fontSize: '10px', fontWeight: 800, letterSpacing: '0.5px' }}>
                      EDITING RECORDED CASE OF {visitForm.visitDate || 'past visit'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      handleOpenNewCase(currentPatient);
                      showToast('Cancelled case edit. Now in new consultation mode.');
                    }}
                    style={{
                      padding: '3px 8px',
                      fontSize: '11px',
                      fontWeight: 700,
                      backgroundColor: '#FFFFFF',
                      color: '#B45309',
                      border: '1px solid #D97706',
                      borderRadius: '4px',
                      cursor: 'pointer',
                      whiteSpace: 'nowrap'
                    }}
                    title="Exit edit mode and start a brand new consultation"
                  >
                    Cancel Edit (New Case)
                  </button>
                </div>
              )}

              {/* Row 1: Entry Date & Patient Full Name */}
              <div style={styles.photoRow2Col}>
                <div style={{ ...styles.photoFieldGroup, width: '138px', flex: '0 0 138px' }}>
                  <label style={styles.photoLabel}>Entry Date:</label>
                  <input
                    type="date"
                    value={visitForm.visitDate}
                    onChange={(e) => {
                      const nextDate = e.target.value;
                      updateFormField('visitDate', nextDate);
                      const baseAge =
                        !ageManuallyEdited && currentPatient && !currentPatient.isNewPatient && currentPatient.age !== undefined && currentPatient.age !== null
                          ? String(currentPatient.age)
                          : patientAge;
                      if (patientDob || patientAgeRecordedAt) {
                        const detailed = calculateContinuousAge(baseAge, patientAgeRecordedAt, patientDob, nextDate || null);
                        const yMatch = detailed.match(/^(\d+)Y/i);
                        if (yMatch) setPatientAge(yMatch[1]);
                      }
                    }}
                    onKeyDown={(e) => handlePatientDetailEnter(e, visitForm.visitDate, patientSearchInputRef)}
                    style={{
                      ...styles.photoInput,
                      height: '30px',
                      padding: '2px 6px',
                      fontSize: '14px',
                      fontWeight: 700,
                    }}
                  />
                </div>

                <div style={{ ...styles.photoFieldGroup, flex: 1, minWidth: '220px', position: 'relative' }} ref={searchWrapRef}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <label style={{ ...styles.photoLabel, fontSize: '12px' }}>
                        Patient Full Name: <span style={{ color: '#DC2626' }}>*</span>
                      </label>
                      {currentPatient?.isNewPatient && (
                        <span style={{ fontSize: 10, fontWeight: 800, color: '#047857', backgroundColor: '#DCFCE7', border: '1px solid #86EFAC', padding: '1px 6px', borderRadius: 4 }}>
                          NEW PATIENT
                        </span>
                      )}
                    </div>
                    {currentPatient && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <button
                          type="button"
                          onClick={() => {
                            handleClearActivePatient();
                            setTimeout(() => patientSearchInputRef.current?.focus(), 50);
                          }}
                          style={{
                            fontSize: 10,
                            fontWeight: 700,
                            color: '#64748B',
                            backgroundColor: '#F1F5F9',
                            border: '1px solid #CBD5E1',
                            borderRadius: 4,
                            padding: '1px 7px',
                            cursor: 'pointer',
                          }}
                          title="Clear current patient and search another"
                        >
                          ✕ Clear
                        </button>
                        {!currentPatient.isNewPatient && (
                          <button
                            type="button"
                            onClick={() => setShowHistoryModal(true)}
                            style={styles.photoHistoryLinkBtn}
                            title="Click to view full past visits & case history in modal"
                          >
                            *(History {patientVisits.length > 0 ? `(${patientVisits.length})` : ''})*
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                  <input
                    ref={patientSearchInputRef}
                    type="text"
                    value={currentPatient ? currentPatient.name : patientSearch}
                    onChange={(e) => {
                      if (currentPatient) {
                        handleClearActivePatient();
                      }
                      handlePatientSearchChange(e.target.value);
                    }}
                    onFocus={() => {
                      if (patientSearch.trim()) setShowSearchDropdown(true);
                    }}
                    onKeyDown={(e) => {
                      const list = Array.isArray(searchResults) ? searchResults : [];
                      if (e.key === 'ArrowDown') {
                        if (list.length > 0) {
                          e.preventDefault();
                          if (!showSearchDropdown) setShowSearchDropdown(true);
                          setPatientHighlightIndex((prev) => (prev < list.length - 1 ? prev + 1 : 0));
                        }
                      } else if (e.key === 'ArrowUp') {
                        if (list.length > 0) {
                          e.preventDefault();
                          if (!showSearchDropdown) setShowSearchDropdown(true);
                          setPatientHighlightIndex((prev) => (prev > 0 ? prev - 1 : list.length - 1));
                        }
                      } else if (e.key === 'Enter') {
                        e.preventDefault();
                        if (list.length > 0) {
                          const chosen = list[patientHighlightIndex] || list[0];
                          if (chosen) handleSelectPatient(chosen);
                        } else if (patientSearch && patientSearch.trim()) {
                          handleCreateNewPatientEntry(patientSearch);
                        }
                      } else if (e.key === 'Escape') {
                        setShowSearchDropdown(false);
                      }
                    }}
                    style={{
                      ...styles.photoInput,
                      height: '30px',
                      fontSize: '13px',
                      fontWeight: currentPatient ? 800 : 600,
                      color: currentPatient ? (currentPatient.isNewPatient ? '#047857' : '#1E40AF') : '#0F172A',
                      backgroundColor: currentPatient ? (currentPatient.isNewPatient ? '#F0FDF4' : '#F0F9FF') : '#FFFFFF',
                      border: currentPatient ? (currentPatient.isNewPatient ? '1.5px solid #16A34A' : '1.5px solid #2563EB') : '1.5px solid #94A3B8',
                      padding: '3px 8px',
                    }}
                  />

                  {/* Dropdown suggestions: Matching Patients OR Quick New Patient Registration */}
                  {showSearchDropdown && Boolean(patientSearch && patientSearch.trim()) && patientDropdownPos && createPortal(
                    <div
                      ref={patientDropdownRef}
                      style={{
                        ...styles.photoPatientDropdown,
                        position: 'fixed',
                        top: patientDropdownPos.top,
                        left: patientDropdownPos.left,
                        width: patientDropdownPos.width,
                        minWidth: 0,
                        maxWidth: 'calc(100vw - 24px)',
                        boxSizing: 'border-box',
                        maxHeight: patientDropdownPos.maxHeight,
                        zIndex: 9999,
                        marginTop: 0,
                      }}
                    >
                      {searchResults.length === 0 ? (
                        <div
                          onClick={() => handleCreateNewPatientEntry(patientSearch)}
                          style={styles.newPatientNoResultsCard}
                          title="Click or press Enter to register this new patient"
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                            <div style={styles.newPatientPlusCircle}>
                              <UserPlus size={18} color="#047857" />
                            </div>
                            <div style={{ flex: 1 }}>
                              <div style={{ fontSize: 13, fontWeight: 800, color: '#0F172A' }}>
                                Register New Patient: <span style={{ color: '#0D5C4E' }}>"{patientSearch.trim().toUpperCase()}"</span>
                              </div>
                            </div>
                            <span style={styles.newPatientQuickActionBtn}>
                              + Create Entry
                            </span>
                          </div>
                        </div>
                      ) : (
                        <>
                          {searchResults.map((p, idx) => {
                            const isHighlighted = idx === patientHighlightIndex;
                            const rawVisits = (p.recentVisits && p.recentVisits.length > 0)
                              ? p.recentVisits
                              : (dropdownVisitsMap[p.patientId] || []);

                            // 1. Sort visits so latest updated / edited consultation is ALWAYS first at the top
                            const sortedVisits = [...rawVisits].sort((a, b) => {
                              const aTime = new Date(a.updatedAt || a.createdAt || a.visitDate || 0).getTime();
                              const bTime = new Date(b.updatedAt || b.createdAt || b.visitDate || 0).getTime();
                              return bTime - aTime;
                            });

                            // Show up to 3 most recent visits for this patient
                            const uniqueVisits = [];
                            const seenVisitIds = new Set();
                            for (const v of sortedVisits) {
                              const vId = String(v._id || '');
                              if (vId && seenVisitIds.has(vId)) continue;
                              if (vId) seenVisitIds.add(vId);
                              uniqueVisits.push(v);
                            }
                            const displayedPastVisits = uniqueVisits.slice(0, 3);

                            // Gender validation: omit "Not Specified", "-", "Unknown"
                            const genderVal = p.gender && !['NOT SPECIFIED', 'UNKNOWN', '-', 'NOT_SPECIFIED'].includes(String(p.gender).trim().toUpperCase())
                              ? String(p.gender).trim()
                              : null;

                            // Demographics: only written, non-empty data
                            const demoItems = [];
                            const dispAge = getPatientDisplayAge(p);
                            if (dispAge) demoItems.push(`Age ${dispAge}`);
                            if (p.phone && String(p.phone).trim() && String(p.phone).trim() !== '-') demoItems.push(String(p.phone).trim());
                            const areaStr = p.area || p.family?.area || '';
                            if (areaStr && areaStr.trim() && areaStr.trim() !== '-') demoItems.push(areaStr.trim());

                            // Real allergies (ignore NONE, NIL, NO)
                            const realAllergies = (Array.isArray(p.allergies) ? p.allergies : [])
                              .filter((a) => a && typeof a === 'string' && a.trim() && !['NONE', 'NIL', 'NO', 'NO ALLERGIES', 'NA'].includes(a.trim().toUpperCase()));

                            return (
                              <div
                                key={p._id || p.patientId}
                                onClick={() => handleSelectPatient(p)}
                                onMouseEnter={() => setPatientHighlightIndex(idx)}
                                style={{
                                  ...styles.photoDropdownItem,
                                  backgroundColor: isHighlighted ? '#F0FDF4' : '#FFFFFF',
                                  borderLeft: isHighlighted ? '4px solid #0D5C4E' : '4px solid transparent',
                                  transition: 'all 0.15s ease',
                                }}
                              >
                                {/* Patient Top Row: Name, ID, Badges, Dues, Visit Count */}
                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                                    <span style={{ fontWeight: 800, fontSize: 14, color: '#0F172A', letterSpacing: '-0.2px' }}>
                                      {p.name}
                                    </span>
                                    <span style={styles.photoMiniBadge}>{p.patientId}</span>
                                    {p.isHead && <span style={styles.photoHeadBadge}>HEAD</span>}
                                    {genderVal && (
                                      <span style={{ fontSize: 10, color: '#475569', fontWeight: 600, backgroundColor: '#F1F5F9', padding: '1px 6px', borderRadius: 4, border: '1px solid #E2E8F0' }}>
                                        {genderVal}
                                      </span>
                                    )}
                                  </div>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                                    {Number(p.totalDue || 0) > 0 && (
                                      <span style={{ fontSize: 11, fontWeight: 800, color: '#DC2626', backgroundColor: '#FEE2E2', padding: '2px 8px', borderRadius: 5, border: '1px solid #FECACA' }}>
                                        Due: ₹{p.totalDue}
                                      </span>
                                    )}
                                    <span style={{ fontSize: 10, color: '#0D5C4E', fontWeight: 700, backgroundColor: '#E6F4F1', padding: '2px 8px', borderRadius: 5, border: '1px solid #B2DFDB' }}>
                                      {displayedPastVisits.length > 0 ? `${displayedPastVisits.length} Visit${displayedPastVisits.length > 1 ? 's' : ''}` : 'New Patient'}
                                    </span>
                                  </div>
                                </div>

                                {/* Demographics Row: Only written data */}
                                {demoItems.length > 0 && (
                                  <div style={{ fontSize: 11, color: '#64748B', display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginTop: 3 }}>
                                    {demoItems.map((item, dIdx) => (
                                      <React.Fragment key={dIdx}>
                                        {dIdx > 0 && <span style={{ color: '#CBD5E1' }}>&bull;</span>}
                                        <span>{item}</span>
                                      </React.Fragment>
                                    ))}
                                  </div>
                                )}

                                {/* Allergies Badge: Sleek high-contrast warning pill */}
                                {realAllergies.length > 0 && (
                                  <div style={{ marginTop: 4, display: 'inline-flex', alignItems: 'center', gap: 6, backgroundColor: '#FEF2F2', border: '1px solid #FCA5A5', padding: '2px 8px', borderRadius: 4 }}>
                                    <span style={{ fontSize: 9, fontWeight: 800, color: '#DC2626', letterSpacing: '0.4px' }}>ALLERGY:</span>
                                    <span style={{ fontSize: 11, color: '#991B1B', fontWeight: 700 }}>{realAllergies.join(', ')}</span>
                                  </div>
                                )}

                                {/* Past 2 to 3 Case Records Preview: Modern Consistent Timeline Box */}
                                <div style={{ marginTop: 6, padding: '7px 10px', backgroundColor: isHighlighted ? '#FFFFFF' : '#F8FAFC', borderRadius: 8, border: '1px solid #E2E8F0' }}>
                                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 5 }}>
                                    <span style={{ fontSize: 10, fontWeight: 800, color: '#0D5C4E', letterSpacing: '0.3px', textTransform: 'uppercase' }}>
                                      Past Consultations {displayedPastVisits.length > 0 ? `(${displayedPastVisits.length})` : ''}
                                    </span>
                                    <span style={{ fontSize: 10, color: '#64748B', fontWeight: 500 }}>
                                      {displayedPastVisits.length > 0 ? 'Click to select patient' : 'No past visits recorded'}
                                    </span>
                                  </div>

                                  {displayedPastVisits.length === 0 ? (
                                    <div style={{ fontSize: 11, color: '#64748B', padding: '4px 0', display: 'flex', alignItems: 'center', gap: 6 }}>
                                      <span style={{ color: '#0D9488', fontWeight: 800 }}>•</span>
                                      <span>First Consultation (New Case)</span>
                                    </div>
                                  ) : (
                                      <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
                                        {displayedPastVisits.map((v, vIdx) => {
                                          const clinicMeds = (v.treatments || [])
                                            .map((t) => (typeof t === 'string' ? t.trim() : (t?.item || t?.medicine || '').trim()))
                                            .filter(Boolean);
                                          const rxMeds = (v.prescriptions || [])
                                            .map((rx) => (typeof rx === 'string' ? rx.trim() : (rx?.medicine || rx?.item || '').trim()))
                                            .filter(Boolean);
                                          const ipdMeds = (Array.isArray(v.ipdDetails) ? v.ipdDetails : (typeof v.ipdDetails === 'string' ? v.ipdDetails.split(',') : []))
                                            .map((i) => (typeof i === 'string' ? i.trim() : (i?.item || '').trim()))
                                            .filter(Boolean);
                                          const labInfo = v.investigation || (typeof v.labReport === 'string' ? v.labReport : (v.labReport?.reportType || v.labReport?.title || ''));
                                          const complaintText = (v.complaint || '').trim();

                                          const formattedDate = v.visitDate
                                            ? (v.visitDate.includes('-')
                                              ? v.visitDate.split('-').reverse().join('-')
                                              : new Date(v.visitDate).toLocaleDateString('en-GB'))
                                            : '-';

                                          const timeStr = (v.createdAt || v.updatedAt)
                                            ? new Date(v.createdAt || v.updatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true })
                                            : null;

                                          const isEdited = Boolean(
                                            v.isEdited ||
                                            (v.updatedAt && v.createdAt && new Date(v.updatedAt).getTime() - new Date(v.createdAt).getTime() > 2000)
                                          );
                                          const isEvenCase = vIdx % 2 === 0;
                                          const accentColor = isEvenCase ? '#0D5C4E' : '#0D5C4E';
                                          const cardBg = isEvenCase ? '#FFFFFF' : '#F8FAFC';

                                          return (
                                            <div
                                              key={v._id || vIdx}
                                              onClick={(e) => {
                                                e.stopPropagation();
                                                handleSelectPatient(p, false);
                                                handleStartEditVisit(v);
                                              }}
                                              style={{
                                                display: 'flex',
                                                flexDirection: 'column',
                                                gap: 3,
                                                fontSize: 11,
                                                backgroundColor: '#FFFFFF',
                                                padding: '6px 9px',
                                                borderRadius: 6,
                                                border: '1px solid #E2E8F0',
                                                boxShadow: '0 1px 2px rgba(0,0,0,0.02)',
                                                gap: 4,
                                                fontSize: 11.5,
                                                backgroundColor: cardBg,
                                                padding: '8px 11px',
                                                borderRadius: 8,
                                                border: '1px solid #CBD5E1',
                                                borderLeft: `4px solid ${accentColor}`,
                                                boxShadow: '0 1px 3px rgba(15, 23, 42, 0.06)',
                                                cursor: 'pointer',
                                                transition: 'all 0.15s ease',
                                              }}
                                              title="Click to edit this recorded consultation"
                                            >
                                              {/* Top Row: Date, Time, Edited Badge, Vitals (BP, Sugar), and Edit Action Pill */}
                                              {/* Top Row: Case #, Date, Time, Vitals (BP, Sugar), and Edit Action Pill */}
                                              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
                                                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                                                  <span style={{ fontWeight: 700, color: '#0D5C4E', backgroundColor: '#E6F4F1', padding: '1px 7px', borderRadius: 4, border: '1px solid #B2DFDB', fontSize: 10 }}>
                                                    <span
                                                      style={{
                                                        fontWeight: 800,
                                                        color: '#FFFFFF',
                                                        backgroundColor: accentColor,
                                                        padding: '1.5px 6px',
                                                        borderRadius: 4,
                                                        fontSize: 10,
                                                        letterSpacing: '0.2px',
                                                      }}
                                                    >
                                                      #{vIdx + 1}
                                                    </span>

                                                    <span style={{ fontWeight: 700, color: '#0D5C4E', backgroundColor: '#E6F4F1', padding: '1.5px 7px', borderRadius: 4, border: '1px solid #B2DFDB', fontSize: 10.5 }}>
                                                      Date: {formattedDate}
                                                    </span>

                                                    {timeStr && (
                                                  <span style={{ fontSize: 9.5, color: '#0284C7', backgroundColor: '#F0F9FF', border: '1px solid #BAE6FD', padding: '1px 5px', borderRadius: 4, fontWeight: 700 }}>
                                                  <span style={{ fontSize: 10, color: '#0284C7', backgroundColor: '#F0F9FF', border: '1px solid #BAE6FD', padding: '1.5px 6px', borderRadius: 4, fontWeight: 700 }}>
                                                    {timeStr}
                                                  </span>
                                                )}

                                                {isEdited && (
                                                  <span style={styles.editedBadge} title="Case Edited / Updated">
                                                    EDITED
                                                  </span>
                                                )}

                                                {v.bp && (
                                                  <span style={{ fontSize: 9.5, fontWeight: 700, color: '#0369A1', backgroundColor: '#F0F9FF', border: '1px solid #BAE6FD', padding: '1px 5px', borderRadius: 4 }}>
                                                    BP: {v.bp}
                                                  </span>
                                                )}

                                                {v.sugar && (
                                                  <span style={{ fontSize: 9.5, fontWeight: 700, color: '#B45309', backgroundColor: '#FFFBEB', border: '1px solid #FDE68A', padding: '1px 5px', borderRadius: 4 }}>
                                                    Sugar: {v.sugar}
                                                  </span>
                                                )}
                                              </div>

                                              <span style={{ fontSize: 10, fontWeight: 700, color: '#D97706', backgroundColor: '#FEF3C7', border: '1px solid #FDE68A', padding: '1px 6px', borderRadius: 4, display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                                                <Edit3 size={10} /> Edit
                                              </span>
                                            </div>

                                                {/* Clinical Details Rows */}
                                                <div style={{ display: 'flex', flexDirection: 'column', gap: 2, marginTop: 2 }}>
                                                  {complaintText && (
                                                    <div style={{ color: '#1E293B', lineHeight: 1.35 }}>
                                                      <strong style={{ color: '#0F766E' }}>Complaint:</strong> {complaintText}
                                                    </div>
                                                  )}

                                                  {labInfo && (
                                                    <div style={{ color: '#1E293B', lineHeight: 1.35 }}>
                                                      <strong style={{ color: '#92400E' }}>Lab:</strong> {labInfo}
                                                    </div>
                                                  )}

                                                  {ipdMeds.length > 0 && (
                                                    <div style={{ color: '#1E293B', lineHeight: 1.35 }}>
                                                      <strong style={{ color: '#C2410C' }}>IPD:</strong> {ipdMeds.join(', ')}
                                                    </div>
                                                  )}

                                                  {clinicMeds.length > 0 && (
                                                    <div style={{ color: '#1E293B', lineHeight: 1.35 }}>
                                                      <strong style={{ color: '#0D5C4E' }}>Clinic Medicine:</strong> {clinicMeds.join(', ')}
                                                    </div>
                                                  )}

                                                  {rxMeds.length > 0 && (
                                                    <div style={{ color: '#1E293B', lineHeight: 1.35 }}>
                                                      <strong style={{ color: '#1E3A8A' }}>Prescription:</strong> {rxMeds.join(', ')}
                                                    </div>
                                                  )}

                                                  {!complaintText && !labInfo && ipdMeds.length === 0 && clinicMeds.length === 0 && rxMeds.length === 0 && (
                                                    <div style={{ color: '#64748B', fontStyle: 'italic', fontSize: 10.5 }}>
                                                      {v.dietary && v.dietary.trim() ? `Advice: ${v.dietary.trim()}` : 'Routine Consultation / Checkup'}
                                                    </div>
                                                  )}
                                                </div>
                                              </div>
                                              );
                                      })}
                                            </div>
                                          )
                                        }
                                </div>
                                    </div>
                                  );
                          })}

                                  {/* Quick New Patient Option below existing matches */}
                                  <div
                                    onClick={() => handleCreateNewPatientEntry(patientSearch)}
                                    style={{
                                      ...styles.newPatientQuickHeader,
                                      borderBottom: 'none',
                                      borderTop: '1px solid #CBD5E1',
                                      marginTop: 4,
                                    }}
                                    title="Register a brand new patient with this typed name instead of choosing existing"
                                  >
                                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                      <UserPlus size={14} color="#0D5C4E" />
                                      <span>
                                        Not in list? Register New Patient: <strong>"{patientSearch.trim().toUpperCase()}"</strong>
                                      </span>
                                    </div>
                                    <span style={styles.newPatientQuickHint}>+ New Entry</span>
                                  </div>
                                </>
                      )}
                              </div>,
                              document.body
                            )
                          }
                </div>
                    </div>

              {/* Row 2: Family Head / ID: (Auto address & due) */ }
                    < div style = { styles.photoRow1Col } >
                    <div style={{ ...styles.photoFieldGroup, position: 'relative' }} ref={familyHeadWrapRef}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                        <label style={styles.photoLabel}>Family Head / ID:</label>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                          {currentPatient && !currentPatient.isNewPatient && (() => {
                            const patDue = Math.max(0, Number(currentPatient.totalDue || 0));
                            const famDue = Math.max(0, Number(selectedFamily?.familyDue ?? currentPatient.family?.familyDue ?? 0));
                            if (patDue <= 0 && famDue <= 0) return null;
                            const label = famDue > patDue
                              ? (patDue > 0 ? `Due: ₹${patDue} (Family Due: ₹${famDue})` : `Family Due: ₹${famDue}`)
                              : `Total Due: ₹${patDue}`;
                            return (
                              <button
                                type="button"
                                onClick={handleOpenFamilyDueModal}
                                style={styles.photoDueLink}
                                title="Click to view family due breakdown"
                              >
                                {label}
                              </button>
                            );
                          })()}
                          {currentPatient && (
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                              {selectedFamily ? (
                                <>
                                  <span style={{ fontSize: '10.5px', fontWeight: 700, color: '#1D4ED8', backgroundColor: '#EFF6FF', border: '1px solid #BFDBFE', padding: '1px 6px', borderRadius: 4 }}>
                                    FAM-{selectedFamily.familyId}
                                    {Number(selectedFamily.familyDue || 0) > 0 ? ` (Due: ₹${selectedFamily.familyDue})` : ''}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (!currentPatient.isNewPatient) {
                                        setPendingHeadChange({
                                          action: 'unlink',
                                          title: 'Confirm Unlink Family Head',
                                          message: `Remove Family Head "${selectedFamily.headName || familyHeadName}" from "${currentPatient.name}"?`,
                                        });
                                      } else {
                                        setSelectedFamily(null);
                                        setFamilyHeadName('');
                                      }
                                    }}
                                    style={{ fontSize: '10.5px', color: '#DC2626', background: 'none', border: 'none', cursor: 'pointer', fontWeight: 700, padding: 0 }}
                                    title="Unlink Family Head"
                                  >
                                    × Unlink
                                  </button>
                                </>
                              ) : currentPatient.isNewPatient ? (
                                familyHeadName && familyHeadName.trim() ? (
                                  <span style={{ fontSize: '10.5px', fontWeight: 700, color: '#047857' }}>
                                    New Family Head
                                  </span>
                                ) : null
                              ) : (
                                <span style={{ fontSize: '10.5px', fontWeight: 700, color: '#64748B' }}>
                                  Unlinked
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      </div>

                      {currentPatient ? (
                        <>
                          <input
                            ref={familyHeadInputRef}
                            type="text"
                            value={familyHeadName}
                            onChange={(e) => handleFamilyHeadSearchChange(e.target.value)}
                            onFocus={() => {
                              const instantFams = searchFamiliesInMemory(familyHeadName, 20);
                              setFamilyHeadResults(instantFams);
                              setFamilyHeadHighlightIndex(-1);
                              setShowFamilyHeadDropdown(true);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'ArrowDown' && familyHeadResults.length > 0) {
                                e.preventDefault();
                                setShowFamilyHeadDropdown(true);
                                setFamilyHeadHighlightIndex((prev) => (prev < familyHeadResults.length - 1 ? prev + 1 : 0));
                              } else if (e.key === 'ArrowUp' && familyHeadResults.length > 0) {
                                e.preventDefault();
                                setShowFamilyHeadDropdown(true);
                                setFamilyHeadHighlightIndex((prev) => (prev > 0 ? prev - 1 : -1));
                              } else if (e.key === 'Enter') {
                                e.preventDefault();
                                if (showFamilyHeadDropdown && familyHeadHighlightIndex >= 0 && familyHeadResults[familyHeadHighlightIndex]) {
                                  handleSelectExistingFamilyHead(familyHeadResults[familyHeadHighlightIndex]);
                                } else if (!currentPatient.isNewPatient) {
                                  setShowFamilyHeadDropdown(false);
                                  const typed = familyHeadName.trim().toUpperCase();
                                  const currentHead = (currentPatient.family?.headName || (currentPatient.isHead ? currentPatient.name : '')).trim().toUpperCase();
                                  if (!typed && currentPatient.familyId) {
                                    setPendingHeadChange({
                                      action: 'unlink',
                                      title: 'Confirm Unlink Family Head',
                                      message: `Remove Family Head from "${currentPatient.name}"?`,
                                    });
                                  } else if (typed && typed !== currentHead) {
                                    setPendingHeadChange({
                                      action: 'create-head',
                                      newHeadName: typed,
                                      title: 'Confirm Family Head Change',
                                      message: `Create and link new Family Head "${typed}" for "${currentPatient.name}"?`,
                                    });
                                  } else {
                                    focusAgeField();
                                  }
                                } else {
                                  setSelectedFamily(null);
                                  setShowFamilyHeadDropdown(false);
                                  focusAgeField();
                                }
                              } else if (e.key === 'Tab') {
                                setShowFamilyHeadDropdown(false);
                              } else if (e.key === 'Escape') {
                                setShowFamilyHeadDropdown(false);
                                if (!currentPatient.isNewPatient) {
                                  restoreExistingPatientHeadState(currentPatient);
                                }
                              }
                            }}
                            style={{
                              ...styles.photoInput,
                              backgroundColor: selectedFamily ? '#EFF6FF' : (currentPatient.isNewPatient ? '#F0FDF4' : '#FFFFFF'),
                              color: selectedFamily ? '#1E40AF' : '#0F172A',
                              borderColor: selectedFamily ? '#3B82F6' : (currentPatient.isNewPatient ? '#16A34A' : '#94A3B8'),
                              fontWeight: 700,
                            }}
                          />

                          {showFamilyHeadDropdown && (
                            <div style={{
                              position: 'absolute',
                              top: '100%',
                              left: 0,
                              right: 0,
                              zIndex: 60,
                              backgroundColor: '#FFFFFF',
                              border: '1px solid #CBD5E1',
                              borderRadius: '6px',
                              boxShadow: '0 8px 20px rgba(15, 23, 42, 0.14)',
                              maxHeight: '220px',
                              overflowY: 'auto',
                              marginTop: '2px',
                            }}>
                              {familyHeadName.trim() && (
                                <div
                                  onClick={() => {
                                    if (!currentPatient.isNewPatient) {
                                      const typed = familyHeadName.trim().toUpperCase();
                                      setShowFamilyHeadDropdown(false);
                                      setPendingHeadChange({
                                        action: 'create-head',
                                        newHeadName: typed,
                                        title: 'Confirm Family Head Change',
                                        message: `Create and link new Family Head "${typed}" for "${currentPatient.name}"?`,
                                      });
                                    } else {
                                      setSelectedFamily(null);
                                      setShowFamilyHeadDropdown(false);
                                      focusAgeField();
                                    }
                                  }}
                                  style={{
                                    padding: '7px 10px',
                                    borderBottom: '1px solid #E2E8F0',
                                    backgroundColor: familyHeadHighlightIndex === -1 ? '#DCFCE7' : '#F0FDF4',
                                    cursor: 'pointer',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'space-between',
                                    fontSize: '11.5px',
                                    color: '#065F46',
                                    fontWeight: 700,
                                  }}
                                >
                                  <span>+ Use New Family Head: "{familyHeadName.trim().toUpperCase()}"</span>
                                </div>
                              )}

                              {familyHeadResults.length === 0 ? (
                                <div style={{ padding: '8px 10px', fontSize: '11px', color: '#64748B' }}>
                                  No matching existing family heads.
                                </div>
                              ) : (
                                familyHeadResults.map((fam, fIdx) => (
                                  <div
                                    key={fam.familyId}
                                    onClick={() => handleSelectExistingFamilyHead(fam)}
                                    onMouseEnter={() => setFamilyHeadHighlightIndex(fIdx)}
                                    style={{
                                      padding: '7px 10px',
                                      borderBottom: '1px solid #F1F5F9',
                                      cursor: 'pointer',
                                      backgroundColor: fIdx === familyHeadHighlightIndex ? '#EFF6FF' : '#FFFFFF',
                                      display: 'flex',
                                      alignItems: 'center',
                                      justifyContent: 'space-between',
                                      gap: 8,
                                    }}
                                  >
                                    <div style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                                      <div style={{ fontSize: '12px', fontWeight: 700, color: '#0F172A' }}>
                                        {fam.headName} <span style={{ fontSize: '10.5px', fontWeight: 700, color: '#1D4ED8' }}>(FAM-{fam.familyId})</span>
                                      </div>
                                      <div style={{ fontSize: '10.5px', color: '#64748B' }}>
                                        {[fam.area, fam.phone].filter(Boolean).join(' • ') || 'Existing Family'}
                                      </div>
                                    </div>
                                    {Number(fam.familyDue || 0) > 0 && (
                                      <span style={{ fontSize: '10.5px', fontWeight: 700, color: '#DC2626', backgroundColor: '#FEF2F2', padding: '1px 6px', borderRadius: 4 }}>
                                        Due: ₹{fam.familyDue}
                                      </span>
                                    )}
                                  </div>
                                ))
                              )}
                            </div>
                          )}
                        </>
                      ) : (
                        <input
                          type="text"
                          disabled
                          value=""
                          style={{
                            ...styles.photoInput,
                            backgroundColor: '#F8FAFC',
                            color: '#64748B',
                          }}
                        />
                      )}
                    </div>
              </div>

                {/* Row 3: Age, DOB (Select), Gender, Mobile No */}
                <div style={styles.photoRow3Col}>
                  <div style={styles.photoFieldGroup}>
                    <label style={styles.photoLabel}>Age: <span style={{ color: '#DC2626' }}>*</span></label>
                    <div style={{ display: 'flex', gap: '3px' }}>
                      <input
                        ref={ageInputRef}
                        type="text"
                        value={patientAge}
                        onChange={(e) => {
                          setPatientAge(e.target.value);
                          setPatientAgeRecordedAt(visitForm.visitDate || new Date().toISOString());
                          setAgeManuallyEdited(true);
                        }}
                        onKeyDown={(e) => handlePatientDetailEnter(e, patientAge, dobInputRef)}
                        style={{ ...styles.photoInput, width: '42px', flexShrink: 0 }}
                      />
                      <input
                        type="text"
                        readOnly
                        value={calculateDetailedAge(patientDob)}
                        title="Auto-calculated exact age in Years, Months, and Days from DOB"
                        style={{ ...styles.photoInput, flex: 1, backgroundColor: '#F8FAFC', color: '#1E40AF', fontWeight: 700, fontSize: '12px' }}
                      />
                    </div>
                  </div>

                  <div style={styles.photoFieldGroup}>
                    <label style={styles.photoLabel}>DOB:</label>
                    <input
                      ref={dobInputRef}
                      type="date"
                      value={patientDob}
                      onChange={(e) => handleDobChange(e.target.value)}
                      onKeyDown={(e) => handlePatientDetailEnter(e, patientDob, genderSelectRef)}
                      style={styles.photoInput}
                    />
                  </div>

                  <div style={{ ...styles.photoFieldGroup, flex: '0 0 90px', minWidth: '85px' }}>
                    <label style={styles.photoLabel}>Gender:</label>
                    <select
                      ref={genderSelectRef}
                      value={patientGender}
                      onChange={(e) => setPatientGender(e.target.value)}
                      onKeyDown={(e) => handlePatientDetailEnter(e, patientGender, phoneInputRef)}
                      style={styles.photoSelect}
                    >
                      <option value="">-- Select --</option>
                      <option value="Male">Male</option>
                      <option value="Female">Female</option>
                      <option value="Other">Other</option>
                    </select>
                  </div>

                  <div style={styles.photoFieldGroup}>
                    <label style={styles.photoLabel}>Mobile No:</label>
                    <input
                      ref={phoneInputRef}
                      type="tel"
                      inputMode="tel"
                      pattern="[0-9]*"
                      maxLength={15}
                      value={patientPhone}
                      onChange={(e) => setPatientPhone(e.target.value)}
                      onKeyDown={(e) => handlePatientDetailEnter(e, patientPhone, houseNoInputRef)}
                      style={styles.photoInput}
                    />
                  </div>
                </div>

                {/* Row 4: House No, Society / Area */}
                <div style={styles.photoRow2Col}>
                  <div style={{ ...styles.photoFieldGroup, flex: 1, minWidth: 0 }}>
                    <label style={styles.photoLabel}>House No:</label>
                    <input
                      ref={houseNoInputRef}
                      type="text"
                      value={patientHouseNo}
                      onChange={(e) => setPatientHouseNo(e.target.value)}
                      onKeyDown={(e) => handlePatientDetailEnter(e, patientHouseNo, societyInputRef)}
                      style={styles.photoInput}
                    />
                  </div>

                  <div style={{ ...styles.photoFieldGroup, flex: 1, minWidth: 0, position: 'relative' }}>
                    <label style={styles.photoLabel}>Society / Area: <span style={{ color: '#DC2626' }}>*</span></label>
                    <MasterDataInput
                      ref={societyInputRef}
                      inputRef={societyInputRef}
                      type="area"
                      value={patientArea}
                      onChange={(val) => setPatientArea(val)}
                      onSelectCallback={(chosen) => setPatientArea(chosen)}
                      onEnterNext={(chosen) => {
                        const val = chosen !== undefined ? chosen : patientArea;
                        if (chosen) setPatientArea(chosen);
                        if (String(val || '').trim()) {
                          openAllergyInput();
                        }
                      }}
                      onTabEmptyNext={() => {
                        openAllergyInput();
                      }}
                      inputStyle={styles.photoInput}
                    />
                  </div>
                </div>

                {/* Row 5: Allergy (Input opens only when clicked or navigated to) */}
                <div
                  ref={allergyWrapRef}
                  onBlur={() => {
                    setTimeout(() => {
                      if (
                        allergyWrapRef.current &&
                        !allergyWrapRef.current.contains(document.activeElement) &&
                        !tempAllergy.trim()
                      ) {
                        setIsAllergyInputOpen(false);
                      }
                    }, 220);
                  }}
                  style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '4px 6px', width: '100%', position: 'relative' }}
                >
                  {isAllergyInputOpen || tempAllergy.trim() ? (
                    <>
                      <label style={{ ...styles.photoLabel, display: 'inline-flex', alignItems: 'center', gap: 3, color: '#991B1B', flexShrink: 0, margin: 0 }}>

                        <span>Allergy:</span>
                      </label>
                      <div style={{ flex: (visitForm.allergyList || []).length > 0 ? '0 1 135px' : '1 1 160px', minWidth: '110px' }}>
                        <MasterDataInput
                          ref={allergyInputRef}
                          inputRef={allergyInputRef}
                          type="allergy"
                          value={tempAllergy}
                          onChange={(val) => setTempAllergy(val)}
                          onTabEmptyNext={() => {
                            setIsAllergyInputOpen(false);
                            bpInputRef.current?.focus();
                          }}
                          onEnterNext={(chosen) => {
                            handleAddAllergy(chosen);
                          }}
                          onSelectCallback={(chosen) => setTempAllergy(chosen)}
                          inputStyle={{ ...styles.photoInput, height: '26px' }}
                        />
                      </div>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={openAllergyInput}
                      onFocus={openAllergyInput}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '4px',
                        backgroundColor: '#FEF2F2',
                        border: '1px solid #FCA5A5',
                        color: '#991B1B',
                        borderRadius: '4px',
                        padding: '2px 8px',
                        fontSize: '13px',
                        fontWeight: 800,
                        cursor: 'pointer',
                        flexShrink: 0,
                      }}
                      title="Click or Tab here to add allergy"
                    >
                      <span>Allergy :</span>
                    </button>
                  )}
                  {(visitForm.allergyList || []).map((alg, idx) => (
                    <span key={idx} style={styles.photoPillRed}>
                      <span>{alg}</span>
                      <button
                        type="button"
                        tabIndex={-1}
                        onClick={() => handleRemoveAllergy(alg)}
                        style={styles.photoPillCloseBtn}
                      >
                        <X size={10} />
                      </button>
                    </span>
                  ))}
                </div>
              </div>
            </div>

            {/* CARD 2: Vitals - B.P., Blood Sugar, Others (Dynamic Case Data) */}
            <div className="pr-section-card" style={{ ...styles.photoCard, borderColor: '#5FA899', position: 'relative', zIndex: 40, overflow: 'visible' }}>
              <div style={styles.photoHeaderRed}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Activity size={14} color="#146B5C" />
                  <span style={styles.photoHeaderTitle}>Vitals</span>
                </div>
              </div>
              <div style={{ ...styles.photoCardBody, overflow: 'visible' }}>
                <div style={styles.photoRow3Col}>
                  <div style={styles.photoFieldGroup}>
                    <label style={styles.photoLabel}>B.P.:</label>
                    <input
                      ref={bpInputRef}
                      type="text"
                      value={visitForm.bp}
                      onChange={(e) => updateFormField('bp', e.target.value)}
                      onKeyDown={(e) => handlePatientDetailEnter(e, visitForm.bp, sugarInputRef)}
                      style={styles.photoInput}
                    />
                  </div>

                  <div style={styles.photoFieldGroup}>
                    <label style={styles.photoLabel}>Blood Sugar:</label>
                    <input
                      ref={sugarInputRef}
                      type="text"
                      value={visitForm.sugar}
                      onChange={(e) => updateFormField('sugar', e.target.value)}
                      onKeyDown={(e) => handlePatientDetailEnter(e, visitForm.sugar, otherInputRef)}
                      style={styles.photoInput}
                    />
                  </div>

                  <div style={styles.photoFieldGroup}>
                    <label style={styles.photoLabel}>Others:</label>
                    <input
                      ref={otherInputRef}
                      type="text"
                      value={visitForm.other}
                      onChange={(e) => updateFormField('other', e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Tab' && !e.shiftKey) {
                          e.preventDefault();
                          complaintInputRef.current?.focus();
                        } else {
                          handlePatientDetailEnter(e, visitForm.other, complaintInputRef);
                        }
                      }}
                      style={styles.photoInput}
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* CARD 3: Complaints */}
            <div className="pr-section-card patient-card-left-equal" style={{ ...styles.photoCard, ...styles.photoCardIpd, borderColor: '#5FA899', position: 'relative', zIndex: 30, overflow: 'visible' }}>
              <div style={styles.photoHeaderGreen}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Stethoscope size={14} color="#146B5C" />
                  <span style={styles.photoHeaderTitle}>Complaints</span>
                </div>
              </div>
              <div style={{ ...styles.photoCardBody, flex: 1, minHeight: 0, overflow: 'visible' }}>
                <div style={{ ...styles.photoInputAddRow, position: 'relative' }}>
                  <div style={{ flex: 1 }}>
                    <MasterDataInput
                      ref={complaintInputRef}
                      inputRef={complaintInputRef}
                      type="complaint"
                      value={tempComplaint}
                      onChange={(val) => setTempComplaint(val)}
                      onTabEmptyNext={() => {
                        investigationInputRef.current?.focus();
                      }}
                      onEnterNext={(chosen) => handleAddComplaint(chosen)}
                      onSelectCallback={(chosen) => setTempComplaint(chosen)}
                      placeholder="Complaint..."
                      inputStyle={{ ...styles.photoInput, fontSize: '16px', height: '34px' }}
                    />
                  </div>
                </div>

                {/* Pills row */}
                {(visitForm.complaintList || []).length > 0 && (
                  <div style={styles.photoPillsContainer}>
                    {(visitForm.complaintList || []).map((cmp, idx) => (
                      <span key={idx} style={styles.photoPillGreen}>
                        <span>{cmp}</span>
                        <button
                          type="button"
                          tabIndex={-1}
                          onClick={() => handleRemoveComplaint(cmp)}
                          style={styles.photoPillCloseBtn}
                        >
                          <X size={15} />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* CARD 4: Lab Investigation */}
            <div className="pr-section-card patient-card-left-equal" style={{ ...styles.photoCard, ...styles.photoCardIpd, borderColor: '#5FA899', position: 'relative', zIndex: 20, overflow: 'visible' }}>
              <div style={styles.photoHeaderPurple}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <FlaskConical size={14} color="#146B5C" />
                  <span style={styles.photoHeaderTitle}>Lab Investigation</span>
                </div>
              </div>
              <div style={{ ...styles.photoCardBody, flex: 1, minHeight: 0, overflow: 'visible' }}>
                <div style={{ ...styles.photoInputAddRow, position: 'relative' }}>
                  <div style={{ flex: '1.1 1 120px', minWidth: '115px' }}>
                    <MasterDataInput
                      ref={investigationInputRef}
                      inputRef={investigationInputRef}
                      type="investigation"
                      value={tempInvestigation}
                      onChange={(val) => setTempInvestigation(val)}
                      onTabEmptyNext={() => {
                        ipdInputRef.current?.focus();
                      }}
                      onEnterNext={(chosen) => {
                        if (chosen) {
                          setTempInvestigation(chosen);
                          labNameInputRef.current?.focus();
                        }
                      }}
                      onSelectCallback={(chosen) => setTempInvestigation(chosen)}
                      placeholder="Report Type..."
                      inputStyle={styles.photoInput}
                    />
                  </div>
                  <div style={{ flex: '0.9 1 135px', minWidth: '130px' }}>
                    <MasterDataInput
                      ref={labNameInputRef}
                      inputRef={labNameInputRef}
                      type="lab_name"
                      value={tempLabName}
                      onChange={(val) => setTempLabName(val)}
                      onSelectCallback={(chosen) => setTempLabName(chosen)}
                      onEnterNext={(chosen) => {
                        const labVal = typeof chosen === 'string' && chosen.trim() ? chosen.trim() : tempLabName;
                        handleAddInvestigation(null, labVal);
                        investigationInputRef.current?.focus();
                      }}
                      onTabEmptyNext={() => {
                        if (!tempInvestigation.trim()) {
                          ipdInputRef.current?.focus();
                        }
                      }}
                      placeholder="Lab Name..."
                      inputStyle={styles.photoInput}
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowAddReportModal(true)}
                    onKeyDown={(e) => {
                      if (e.key === 'Tab' && !e.shiftKey) {
                        e.preventDefault();
                        ipdInputRef.current?.focus();
                      }
                    }}
                    style={styles.photoLabEntryBtn}
                    title="Open Detailed Lab Report Values Modal"
                  >
                    <FileText size={12} />
                    <span>Lab Entry</span>
                  </button>
                </div>

                {/* Table of Added Investigations */}
                <div
                  style={{
                    ...styles.photoTableWrap,
                    border: '1px solid #CBD5E1',
                    borderRadius: '8px',
                    overflow: 'hidden',
                  }}
                >
                  <table style={styles.photoTable}>
                    <thead>
                      <tr style={{ ...styles.photoTableThTr, backgroundColor: '#CEEBE5', borderBottom: '1.5px solid #5FA899' }}>
                        <th style={{ ...styles.photoTh, width: '48%', padding: '5px 8px', color: '#0A3D34', fontSize: '11px', fontWeight: 800 }}>Report Type</th>
                        <th style={{ ...styles.photoTh, padding: '5px 6px', color: '#0A3D34', fontSize: '11px', fontWeight: 800 }}>Lab Name</th>
                        <th style={{ ...styles.photoTh, width: '36px', textAlign: 'center', padding: '5px 4px', color: '#0A3D34', fontSize: '11px', fontWeight: 800 }}>X</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(visitForm.investigationList || []).length === 0 ? (
                        <tr>
                          <td colSpan={3} style={styles.photoTableEmptyTd}>
                            No investigations
                          </td>
                        </tr>
                      ) : (
                        (visitForm.investigationList || []).map((inv, idx) => (
                          <tr
                            key={inv.id}
                            style={{
                              ...styles.photoTableTr,
                              backgroundColor: idx % 2 === 1 ? '#F8FAFC' : '#FFFFFF',
                              borderBottom: '1px solid #E2E8F0',
                            }}
                          >
                            <td style={{ ...styles.photoTdBold, padding: '5px 8px', fontSize: '12px', fontWeight: 800, color: '#0F172A' }}>
                              {inv.reportType}
                            </td>
                            <td style={{ ...styles.photoTd, padding: '4px 6px' }}>
                              {inv.labName ? (
                                <span
                                  style={{
                                    display: 'inline-block',
                                    backgroundColor: '#F1F5F9',
                                    border: '1px solid #CBD5E1',
                                    borderRadius: '4px',
                                    padding: '1px 6px',
                                    fontSize: '11px',
                                    fontWeight: 700,
                                    color: '#1E293B',
                                  }}
                                >
                                  {inv.labName}
                                </span>
                              ) : (
                                <span style={{ fontWeight: 700, color: '#64748B' }}>-</span>
                              )}
                            </td>
                            <td style={{ ...styles.photoTd, textAlign: 'center', padding: '4px' }}>
                              <button
                                type="button"
                                tabIndex={-1}
                                onClick={() => handleRemoveInvestigation(inv.id)}
                                style={{
                                  ...styles.photoRowDeleteBtn,
                                  width: '22px',
                                  height: '22px',
                                  borderRadius: '5px',
                                  backgroundColor: '#FEF2F2',
                                  border: '1px solid #FECACA',
                                }}
                                title="Remove investigation"
                              >
                                <X size={11} color="#DC2626" />
                              </button>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            {/* CARD 5: IPD Detail - Injections & IV Bottles */}
            <div className="pr-section-card patient-card-ipd" style={{ ...styles.photoCard, ...styles.photoCardIpd, borderColor: '#5FA899', position: 'relative', zIndex: 10, overflow: 'visible' }}>
              <div style={styles.photoHeaderAmber}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Syringe size={14} color="#146B5C" />
                  <span style={styles.photoHeaderTitle}>IPD Detail</span>
                </div>
              </div>
              <div style={{ ...styles.photoCardBody, flex: 1, minHeight: 0, overflow: 'visible' }}>
                <div style={{ ...styles.photoInputAddRow, position: 'relative' }}>
                  <div style={{ flex: 1 }}>
                    <MasterDataInput
                      ref={ipdInputRef}
                      inputRef={ipdInputRef}
                      type="ipd"
                      value={tempIpd}
                      onChange={(val) => setTempIpd(val)}
                      onTabEmptyNext={() => {
                        clinicMedInputRef.current?.focus();
                      }}
                      onEnterNext={(chosen) => handleAddIpdDetail(chosen)}
                      onSelectCallback={(chosen) => setTempIpd(chosen)}
                      placeholder="IPD Detail / Injection..."
                      inputStyle={{ ...styles.photoInput, fontSize: '16px', height: '34px' }}
                    />
                  </div>
                </div>

                {/* Pills row */}
                {(visitForm.ipdDetails || []).length > 0 && (
                  <div style={styles.photoIpdPillsContainer}>
                    {(visitForm.ipdDetails || []).map((ipd, idx) => (
                      <span key={idx} style={styles.photoPillAmber}>
                        <Syringe size={15} color="#146B5C" />
                        <span>{typeof ipd === 'string' ? ipd : ipd?.item}</span>
                        <button
                          type="button"
                          tabIndex={-1}
                          onClick={() => handleRemoveIpdDetail(idx)}
                          style={styles.photoPillCloseBtn}
                        >
                          <X size={15} />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* RIGHT COLUMN (~50% width on desktop, 100% on mobile/tablet) */}
          <div className="patient-record-right-col" style={styles.photoRightCol}>
            {/* CARD 1: 1. Clinic Medicine */}
            <div className="pr-section-card patient-card-clinic-med" style={{ ...styles.photoCard, ...styles.photoCardClinicMed, borderColor: '#5FA899', position: 'relative', zIndex: 40, overflow: 'visible' }}>
              <div style={styles.photoHeaderBlue}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Pill size={14} color="#146B5C" />
                  <span style={styles.photoHeaderTitle}>Clinic Medicine</span>
                </div>
              </div>
              <div style={{ ...styles.photoCardBody, flex: 1, minHeight: 0, overflow: 'visible' }}>
                <div style={{ ...styles.photoInputAddRow, position: 'relative' }}>
                  <div style={{ flex: '1 1 200px' }}>
                    <MasterDataInput
                      ref={clinicMedInputRef}
                      inputRef={clinicMedInputRef}
                      type="medicine"
                      value={clinicMedForm.medicine}
                      onChange={(val) => setClinicMedForm((prev) => ({ ...prev, medicine: val }))}
                      onTabEmptyNext={() => {
                        rxMedInputRef.current?.focus();
                      }}
                      onEnterNext={(chosen) => {
                        const med = chosen || clinicMedForm.medicine;
                        if (med && med.trim()) {
                          setClinicMedForm((prev) => ({ ...prev, medicine: med }));
                          setTimeout(() => {
                            clinicMedQtyRef.current?.focus();
                            clinicMedQtyRef.current?.select();
                          }, 30);
                        }
                      }}
                      onSelectCallback={(chosen) => {
                        if (chosen) {
                          setClinicMedForm((prev) => ({ ...prev, medicine: chosen }));
                        }
                        setTimeout(() => {
                          clinicMedQtyRef.current?.focus();
                          clinicMedQtyRef.current?.select();
                        }, 30);
                      }}
                      placeholder="MEDICINE..."
                      inputStyle={styles.photoInput}
                    />
                  </div>
                  <div style={{ width: '44px', flexShrink: 0 }}>
                    <input
                      ref={clinicMedQtyRef}
                      type="text"
                      min="1"
                      value={clinicMedForm.qty}
                      onChange={(e) => setClinicMedForm((prev) => ({ ...prev, qty: e.target.value }))}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          clinicMedMorningRef.current?.focus();
                          clinicMedMorningRef.current?.select();
                        }
                      }}
                      placeholder="QTY"
                      style={{ ...styles.photoInput, textAlign: 'center', fontSize: '12px', fontWeight: 700, padding: '0 2px' }}
                    />
                  </div>
                  {/* M, N, E dosage inputs */}
                  <div style={{ width: '28px', flexShrink: 0 }}>
                    <input
                      ref={clinicMedMorningRef}
                      type="text"
                      value={clinicMedForm.morning}
                      onChange={(e) => setClinicMedForm((prev) => ({ ...prev, morning: e.target.value }))}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          clinicMedNoonRef.current?.focus();
                          clinicMedNoonRef.current?.select();
                        }
                      }}
                      placeholder="M"
                      style={{ ...styles.photoInput, textAlign: 'center', fontSize: '12px', fontWeight: 700, padding: '2px 0' }}
                      title="Morning"
                    />
                  </div>
                  <div style={{ width: '28px', flexShrink: 0 }}>
                    <input
                      ref={clinicMedNoonRef}
                      type="text"
                      value={clinicMedForm.noon}
                      onChange={(e) => setClinicMedForm((prev) => ({ ...prev, noon: e.target.value }))}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          clinicMedEveningRef.current?.focus();
                          clinicMedEveningRef.current?.select();
                        }
                      }}
                      placeholder="N"
                      style={{ ...styles.photoInput, textAlign: 'center', fontSize: '12px', fontWeight: 700, padding: '2px 0' }}
                      title="Noon"
                    />
                  </div>
                  <div style={{ width: '28px', flexShrink: 0 }}>
                    <input
                      ref={clinicMedEveningRef}
                      type="text"
                      value={clinicMedForm.evening}
                      onChange={(e) => setClinicMedForm((prev) => ({ ...prev, evening: e.target.value }))}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleAddClinicMedicine();
                        } else if (e.key === 'Tab' && !e.shiftKey) {
                          if (clinicMedForm.medicine && clinicMedForm.medicine.trim()) {
                            e.preventDefault();
                            handleAddClinicMedicine();
                          }
                        }
                      }}
                      placeholder="E"
                      style={{ ...styles.photoInput, textAlign: 'center', fontSize: '12px', fontWeight: 700, padding: '2px 0' }}
                      title="Evening"
                    />
                  </div>
                  {editingTreatmentId !== null && (
                    <>
                      <button
                        type="button"
                        onClick={handleAddClinicMedicine}
                        onKeyDown={(e) => {
                          if (e.key === 'Tab' && !e.shiftKey) {
                            e.preventDefault();
                            if (clinicMedForm.medicine && clinicMedForm.medicine.trim()) {
                              handleAddClinicMedicine();
                            } else {
                              clinicMedInputRef.current?.focus();
                            }
                          }
                        }}
                        style={{
                          ...styles.photoAddBtnBlue,
                          width: 'auto',
                          padding: '0 10px',
                          backgroundColor: '#D97706',
                        }}
                        title="Update selected clinic medicine"
                      >
                        Update
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingTreatmentId(null);
                          setClinicMedForm({ medicine: '', qty: '', morning: '', noon: '', evening: '' });
                        }}
                        style={{ ...styles.photoRowDeleteBtn, height: '28px', width: '28px', border: '1px solid #CBD5E1', borderRadius: '4px' }}
                        title="Cancel edit"
                      >
                        <X size={13} color="#475569" />
                      </button>
                    </>
                  )}
                </div>

                {/* Clinic Medicines Table (Expands to fill available space) */}
                <div
                  style={{
                    ...styles.photoTableWrapFlex,
                    border: '1px solid #CBD5E1',
                    borderRadius: '8px',
                    overflow: 'hidden',
                  }}
                >
                  <table style={{ ...styles.photoTable, tableLayout: 'fixed' }}>
                    <thead>
                      <tr style={{ ...styles.photoTableThTr, backgroundColor: '#CEEBE5', borderBottom: '1.5px solid #5FA899' }}>
                        <th style={{ ...styles.photoTh, width: '44%', padding: '5px 4px 5px 8px', color: '#0A3D34', fontSize: '11px', fontWeight: 800 }}>Medicine</th>
                        <th style={{ ...styles.photoTh, width: '14%', textAlign: 'center', padding: '5px 3px', color: '#0A3D34', fontSize: '11px', fontWeight: 800 }}>Qty</th>
                        <th style={{ ...styles.photoTh, width: '24%', textAlign: 'center', padding: '5px 4px', color: '#0A3D34', fontSize: '11px', fontWeight: 800 }}>M N E</th>
                        <th style={{ ...styles.photoTh, width: '18%', textAlign: 'center', padding: '5px 4px', color: '#0A3D34', fontSize: '11px', fontWeight: 800 }}>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(visitForm.treatments || []).filter((tr) => tr && tr.item && tr.item.trim()).length === 0 ? (
                        <tr>
                          <td colSpan={4} style={styles.photoTableEmptyTdFlex}>
                            No clinic medicines
                          </td>
                        </tr>
                      ) : (
                        (visitForm.treatments || [])
                          .filter((tr) => tr && tr.item && tr.item.trim())
                          .map((tr, idx) => {
                            const isEditingRow = editingTreatmentId !== null && (tr.id || idx) === editingTreatmentId;
                            const hasDose =
                              (tr.morning && tr.morning !== '0') ||
                              (tr.noon && tr.noon !== '0') ||
                              (tr.evening && tr.evening !== '0');
                            const doseText = hasDose ? `${tr.morning || '0'}-${tr.noon || '0'}-${tr.evening || '0'}` : '-';
                            return (
                              <tr
                                key={tr.id || idx}
                                style={{
                                  ...styles.photoTableTr,
                                  backgroundColor: isEditingRow ? '#FEF3C7' : idx % 2 === 1 ? '#F8FAFC' : '#FFFFFF',
                                  borderBottom: '1px solid #E2E8F0',
                                }}
                              >
                                <td style={{ ...styles.photoTdBold, padding: '5px 4px 5px 8px', fontSize: '12px', fontWeight: 800, color: '#0F172A', wordBreak: 'break-word' }}>
                                  {tr.item}
                                </td>
                                <td style={{ ...styles.photoTd, textAlign: 'center', padding: '4px 3px' }}>
                                  <span
                                    style={{
                                      display: 'inline-block',
                                      backgroundColor: '#F1F5F9',
                                      border: '1px solid #CBD5E1',
                                      borderRadius: '4px',
                                      padding: '1px 6px',
                                      fontSize: '11.5px',
                                      fontWeight: 800,
                                      color: '#0F172A',
                                    }}
                                  >
                                    {tr.qty || '-'}
                                  </span>
                                </td>
                                <td style={{ ...styles.photoTd, textAlign: 'center', padding: '4px 3px' }}>
                                  {doseText !== '-' ? (
                                    <span
                                      style={{
                                        display: 'inline-block',
                                        backgroundColor: '#EFF6FF',
                                        border: '1px solid #BFDBFE',
                                        borderRadius: '4px',
                                        padding: '1px 6px',
                                        fontSize: '11.5px',
                                        fontWeight: 800,
                                        color: '#1D4ED8',
                                        whiteSpace: 'nowrap',
                                      }}
                                    >
                                      {doseText}
                                    </span>
                                  ) : (
                                    <span style={{ fontWeight: 700, color: '#64748B' }}>-</span>
                                  )}
                                </td>
                                <td style={{ ...styles.photoTd, textAlign: 'center', padding: '4px 4px' }}>
                                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                    <button
                                      type="button"
                                      tabIndex={-1}
                                      onClick={() => handleEditClinicMedicine(tr, idx)}
                                      style={{
                                        ...styles.photoRowDeleteBtn,
                                        width: '22px',
                                        height: '22px',
                                        borderRadius: '5px',
                                        backgroundColor: '#FFFBEB',
                                        border: '1px solid #FDE68A',
                                      }}
                                      title="Edit / Update medicine"
                                    >
                                      <Edit3 size={11} color="#D97706" />
                                    </button>
                                    <button
                                      type="button"
                                      tabIndex={-1}
                                      onClick={() => {
                                        if (isEditingRow) {
                                          setEditingTreatmentId(null);
                                          setClinicMedForm({ medicine: '', qty: '1', morning: '1', noon: '0', evening: '1' });
                                        }
                                        handleRemoveTreatment(tr.id, idx);
                                      }}
                                      style={{
                                        ...styles.photoRowDeleteBtn,
                                        width: '22px',
                                        height: '22px',
                                        borderRadius: '5px',
                                        backgroundColor: '#FEF2F2',
                                        border: '1px solid #FECACA',
                                      }}
                                      title="Delete medicine"
                                    >
                                      <Trash2 size={11} color="#DC2626" />
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            );
                          })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            {/* CARD 2: 2. Prescription */}
            <div className="pr-section-card patient-card-prescription" style={{ ...styles.photoCard, ...styles.photoCardPrescription, borderColor: '#5FA899', position: 'relative', zIndex: 30, overflow: 'visible' }}>
              <div style={styles.photoHeaderBlue}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <FileText size={14} color="#146B5C" />
                  <span style={styles.photoHeaderTitle}>Prescription</span>
                </div>
              </div>
              <div style={{ ...styles.photoCardBody, flex: 1, minHeight: 0, overflow: 'visible' }}>
                <div style={{ ...styles.photoInputAddRow, position: 'relative' }}>
                  <div style={{ flex: '1 1 120px', minWidth: '115px' }}>
                    <MasterDataInput
                      ref={rxMedInputRef}
                      inputRef={rxMedInputRef}
                      type="medicine"
                      value={rxForm.medicine}
                      onChange={(val) => setRxForm((prev) => ({ ...prev, medicine: val }))}
                      onTabEmptyNext={() => {
                        dietaryCodeInputRef.current?.focus();
                      }}
                      onEnterNext={(chosen) => {
                        const med = chosen || rxForm.medicine;
                        if (med && med.trim()) {
                          setRxForm((prev) => ({ ...prev, medicine: med }));
                          setTimeout(() => {
                            rxQtyRef.current?.focus();
                            rxQtyRef.current?.select();
                          }, 30);
                        }
                      }}
                      onSelectCallback={(chosen) => {
                        if (chosen) {
                          setRxForm((prev) => ({ ...prev, medicine: chosen }));
                        }
                        setTimeout(() => {
                          rxQtyRef.current?.focus();
                          rxQtyRef.current?.select();
                        }, 30);
                      }}
                      placeholder="MEDICINE..."
                      inputStyle={styles.photoInput}
                    />
                  </div>
                  <div style={{ width: '42px', flexShrink: 0 }}>
                    <input
                      ref={rxQtyRef}
                      type="text"
                      min="1"
                      value={rxForm.qty}
                      onChange={(e) => setRxForm((prev) => ({ ...prev, qty: e.target.value }))}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          rxMorningRef.current?.focus();
                          rxMorningRef.current?.select();
                        }
                      }}
                      placeholder="QTY"
                      style={{ ...styles.photoInput, textAlign: 'center', fontSize: '12px', fontWeight: 700, padding: '0 2px' }}
                    />
                  </div>
                  {/* M, N, E, NT */}
                  <div style={{ width: '26px', flexShrink: 0 }}>
                    <input
                      ref={rxMorningRef}
                      type="text"
                      value={rxForm.morning}
                      onChange={(e) => setRxForm((prev) => ({ ...prev, morning: e.target.value }))}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          rxNoonRef.current?.focus();
                          rxNoonRef.current?.select();
                        }
                      }}
                      placeholder="M"
                      style={{ ...styles.photoInput, textAlign: 'center', padding: '2px 0', fontSize: '12px', fontWeight: 700 }}
                      title="Morning"
                    />
                  </div>
                  <div style={{ width: '26px', flexShrink: 0 }}>
                    <input
                      ref={rxNoonRef}
                      type="text"
                      value={rxForm.noon}
                      onChange={(e) => setRxForm((prev) => ({ ...prev, noon: e.target.value }))}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          rxEveningRef.current?.focus();
                          rxEveningRef.current?.select();
                        }
                      }}
                      placeholder="N"
                      style={{ ...styles.photoInput, textAlign: 'center', padding: '2px 0', fontSize: '12px', fontWeight: 700 }}
                      title="Noon"
                    />
                  </div>
                  <div style={{ width: '26px', flexShrink: 0 }}>
                    <input
                      ref={rxEveningRef}
                      type="text"
                      value={rxForm.evening}
                      onChange={(e) => setRxForm((prev) => ({ ...prev, evening: e.target.value }))}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          rxNightRef.current?.focus();
                          rxNightRef.current?.select();
                        }
                      }}
                      placeholder="E"
                      style={{ ...styles.photoInput, textAlign: 'center', padding: '2px 0', fontSize: '12px', fontWeight: 700 }}
                      title="Evening"
                    />
                  </div>
                  <div style={{ width: '26px', flexShrink: 0 }}>
                    <input
                      ref={rxNightRef}
                      type="text"
                      value={rxForm.night}
                      onChange={(e) => setRxForm((prev) => ({ ...prev, night: e.target.value }))}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          rxTimingRef.current?.focus();
                        }
                      }}
                      placeholder="NT"
                      style={{ ...styles.photoInput, textAlign: 'center', padding: '2px 0', fontSize: '12px', fontWeight: 700 }}
                      title="Night"
                    />
                  </div>
                  {/* Meal Instruction select with AF, BF, SOS */}
                  <div style={{ width: rxForm.timing === 'SOS' ? '68px' : '98px', flexShrink: 0 }}>
                    <select
                      ref={rxTimingRef}
                      value={rxForm.timing}
                      onChange={(e) => setRxForm((prev) => ({ ...prev, timing: e.target.value }))}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && rxForm.timing !== 'SOS') {
                          e.preventDefault();
                          handleAddPrescriptionItem();
                        } else if (e.key === 'Tab' && !e.shiftKey && rxForm.timing !== 'SOS') {
                          if (rxForm.medicine && rxForm.medicine.trim()) {
                            e.preventDefault();
                            handleAddPrescriptionItem();
                          }
                        }
                      }}
                      style={{ ...styles.photoSelect, fontSize: '11.5px', fontWeight: 700, padding: '0 4px' }}
                    >
                      <option value="">-- Select --</option>
                      <option value="AF">After Food</option>
                      <option value="BF">Before Food</option>
                      <option value="SOS">SOS</option>
                    </select>
                  </div>

                  {/* Custom SOS MasterData Input (Shown when SOS is selected) */}
                  {rxForm.timing === 'SOS' && (
                    <div style={{ width: '165px', flexShrink: 0 }}>
                      <MasterDataInput
                        type="sos"
                        value={rxForm.sosInstruction || ''}
                        onChange={(val) => setRxForm((prev) => ({ ...prev, sosInstruction: val }))}
                        onSelectCallback={(chosen) => setRxForm((prev) => ({ ...prev, sosInstruction: chosen }))}
                        onEnterNext={(chosen) => {
                          const val = typeof chosen === 'string' && chosen.trim() ? chosen.trim() : (rxForm.sosInstruction || '').trim();
                          if (val) {
                            rxForm.sosInstruction = resolveMasterShortcut('sos', val);
                          }
                          handleAddPrescriptionItem();
                        }}
                        onTabEmptyNext={() => {
                          if (rxForm.medicine && rxForm.medicine.trim()) {
                            handleAddPrescriptionItem();
                          }
                        }}
                        placeholder="SOS Instruction..."
                        inputStyle={styles.photoInput}
                      />
                    </div>
                  )}
                  {editingRxId !== null && (
                    <>
                      <button
                        type="button"
                        onClick={handleAddPrescriptionItem}
                        onKeyDown={(e) => {
                          if (e.key === 'Tab' && !e.shiftKey) {
                            e.preventDefault();
                            if (rxForm.medicine && rxForm.medicine.trim()) {
                              handleAddPrescriptionItem();
                            } else {
                              rxMedInputRef.current?.focus();
                            }
                          }
                        }}
                        style={{
                          ...styles.photoAddBtnBlue,
                          width: 'auto',
                          padding: '0 10px',
                          backgroundColor: '#D97706',
                        }}
                        title="Update selected prescription"
                      >
                        Update
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingRxId(null);
                          setRxForm({ medicine: '', qty: '', morning: '', noon: '', evening: '', night: '', timing: '', sosInstruction: '' });
                        }}
                        style={{ ...styles.photoRowDeleteBtn, height: '28px', width: '28px', border: '1px solid #CBD5E1', borderRadius: '4px' }}
                        title="Cancel edit"
                      >
                        <X size={13} color="#475569" />
                      </button>
                    </>
                  )}
                </div>

                {/* Prescription Table (Expands to fill available space) */}
                <div
                  style={{
                    ...styles.photoTableWrapFlex,
                    border: '1px solid #CBD5E1',
                    borderRadius: '8px',
                    overflow: 'hidden',
                  }}
                >
                  <table style={{ ...styles.photoTable, tableLayout: 'fixed' }}>
                    <thead>
                      <tr style={{ ...styles.photoTableThTr, backgroundColor: '#CEEBE5', borderBottom: '1.5px solid #5FA899' }}>
                        <th style={{ ...styles.photoTh, width: '36%', padding: '5px 4px 5px 8px', color: '#0A3D34', fontSize: '11px', fontWeight: 800 }}>Medicine</th>
                        <th style={{ ...styles.photoTh, width: '11%', textAlign: 'center', padding: '5px 2px', color: '#0A3D34', fontSize: '11px', fontWeight: 800 }}>Qty</th>
                        <th style={{ ...styles.photoTh, width: '18%', textAlign: 'center', padding: '5px 3px', color: '#0A3D34', fontSize: '11px', fontWeight: 800 }}>M-N-E-Nt</th>
                        <th style={{ ...styles.photoTh, width: '21%', textAlign: 'center', padding: '5px 3px', color: '#0A3D34', fontSize: '11px', fontWeight: 800 }}>Instruction</th>
                        <th style={{ ...styles.photoTh, width: '14%', textAlign: 'center', padding: '5px 3px', color: '#0A3D34', fontSize: '11px', fontWeight: 800 }}>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(visitForm.prescriptions || []).filter((rx) => rx && rx.medicine && rx.medicine.trim()).length === 0 ? (
                        <tr>
                          <td colSpan={5} style={styles.photoTableEmptyTdFlex}>
                            No prescriptions
                          </td>
                        </tr>
                      ) : (
                        (visitForm.prescriptions || [])
                          .filter((rx) => rx && rx.medicine && rx.medicine.trim())
                          .map((rx, idx) => {
                            const isEditingRow = editingRxId !== null && (rx.id || idx) === editingRxId;
                            const hasNonZeroDose =
                              (rx.morning && rx.morning !== '0') ||
                              (rx.noon && rx.noon !== '0') ||
                              (rx.evening && rx.evening !== '0') ||
                              (rx.night && rx.night !== '0');
                            const doseLabel = hasNonZeroDose
                              ? `${rx.morning || '0'}-${rx.noon || '0'}-${rx.evening || '0'}-${rx.night || '0'}`
                              : '-';
                            const timingPill =
                              rx.timing === 'SOS'
                                ? {
                                  text: `SOS${rx.sosInstruction ? ` (${rx.sosInstruction})` : ''}`,
                                  bg: '#FEF2F2',
                                  border: '#FECACA',
                                  color: '#DC2626',
                                }
                                : rx.timing === 'BF'
                                  ? { text: 'Before Food', bg: '#FFFBEB', border: '#FDE68A', color: '#B45309' }
                                  : rx.timing === 'AF'
                                    ? { text: 'After Food', bg: '#ECFDF5', border: '#A7F3D0', color: '#047857' }
                                    : null;
                            return (
                              <tr
                                key={rx.id || idx}
                                style={{
                                  ...styles.photoTableTr,
                                  backgroundColor: isEditingRow ? '#FEF3C7' : idx % 2 === 1 ? '#F8FAFC' : '#FFFFFF',
                                  borderBottom: '1px solid #E2E8F0',
                                }}
                              >
                                <td style={{ ...styles.photoTdBold, padding: '5px 4px 5px 8px', fontSize: '12px', fontWeight: 800, color: '#0F172A', wordBreak: 'break-word' }}>
                                  {rx.medicine}
                                </td>
                                <td style={{ ...styles.photoTd, textAlign: 'center', padding: '4px 3px' }}>
                                  <span
                                    style={{
                                      display: 'inline-block',
                                      backgroundColor: '#F1F5F9',
                                      border: '1px solid #CBD5E1',
                                      borderRadius: '4px',
                                      padding: '1px 6px',
                                      fontSize: '11.5px',
                                      fontWeight: 800,
                                      color: '#0F172A',
                                    }}
                                  >
                                    {rx.qty || '-'}
                                  </span>
                                </td>
                                <td style={{ ...styles.photoTd, textAlign: 'center', padding: '4px 3px' }}>
                                  {doseLabel !== '-' ? (
                                    <span
                                      style={{
                                        display: 'inline-block',
                                        backgroundColor: '#EFF6FF',
                                        border: '1px solid #BFDBFE',
                                        borderRadius: '4px',
                                        padding: '1px 6px',
                                        fontSize: '11.5px',
                                        fontWeight: 800,
                                        color: '#1D4ED8',
                                        whiteSpace: 'nowrap',
                                      }}
                                    >
                                      {doseLabel}
                                    </span>
                                  ) : (
                                    <span style={{ fontWeight: 700, color: '#64748B' }}>-</span>
                                  )}
                                </td>
                                <td style={{ ...styles.photoTd, textAlign: 'center', padding: '4px 3px' }}>
                                  {timingPill ? (
                                    <span
                                      style={{
                                        display: 'inline-block',
                                        backgroundColor: timingPill.bg,
                                        border: `1px solid ${timingPill.border}`,
                                        borderRadius: '4px',
                                        padding: '1px 6px',
                                        fontSize: '11px',
                                        fontWeight: 800,
                                        color: timingPill.color,
                                        whiteSpace: 'nowrap',
                                      }}
                                    >
                                      {timingPill.text}
                                    </span>
                                  ) : (
                                    <span style={{ fontWeight: 700, color: '#64748B' }}>-</span>
                                  )}
                                </td>
                                <td style={{ ...styles.photoTd, textAlign: 'center', padding: '4px 4px' }}>
                                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                    <button
                                      type="button"
                                      tabIndex={-1}
                                      onClick={() => handleEditPrescriptionItem(rx, idx)}
                                      style={{
                                        ...styles.photoRowDeleteBtn,
                                        width: '22px',
                                        height: '22px',
                                        borderRadius: '5px',
                                        backgroundColor: '#FFFBEB',
                                        border: '1px solid #FDE68A',
                                      }}
                                      title="Edit / Update prescription"
                                    >
                                      <Edit3 size={11} color="#D97706" />
                                    </button>
                                    <button
                                      type="button"
                                      tabIndex={-1}
                                      onClick={() => {
                                        if (isEditingRow) {
                                          setEditingRxId(null);
                                          setRxForm({ medicine: '', qty: '', morning: '', noon: '', evening: '', night: '', timing: '', sosInstruction: '' });
                                        }
                                        handleRemovePrescription(rx.id, idx);
                                      }}
                                      style={{
                                        ...styles.photoRowDeleteBtn,
                                        width: '22px',
                                        height: '22px',
                                        borderRadius: '5px',
                                        backgroundColor: '#FEF2F2',
                                        border: '1px solid #FECACA',
                                      }}
                                      title="Delete prescription"
                                    >
                                      <Trash2 size={11} color="#DC2626" />
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            );
                          })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            {/* CARD 3: 3. Advice / Diet / Food Instructions */}
            <div className="pr-section-card" style={{ ...styles.photoCard, borderColor: '#5FA899', position: 'relative', zIndex: 20, overflow: 'visible' }}>
              <div style={styles.photoHeaderGreen}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <UtensilsCrossed size={14} color="#146B5C" />
                  <span style={styles.photoHeaderTitle}>
                    3. Advice / Diet / Food Instructions
                  </span>
                </div>
                {dietaryMasterList.length > 0 && (
                  <span style={{ fontSize: '10px', color: '#166534', fontWeight: 600 }}>

                  </span>
                )}
              </div>
              <div style={{ ...styles.photoCardBody, overflow: 'visible' }}>
                <div style={{ ...styles.photoInputAddRow, position: 'relative', zIndex: 60 }}>
                  {/* Dietary Code Input with Suggestions Dropdown */}
                  <div style={{ width: '135px', flexShrink: 0, position: 'relative' }} ref={dietaryCodeWrapRef}>
                    <input
                      ref={dietaryCodeInputRef}
                      type="text"
                      value={dietaryCodeInput}
                      onChange={(e) => handleDietaryCodeChange(e.target.value)}
                      onFocus={() => {
                        const token = dietaryCodeInput.trim().toUpperCase();
                        if (!token) {
                          setDietarySuggestions([]);
                          setShowDietaryDropdown(false);
                          return;
                        }
                        const list = masterDataCache['dietary'] || dietaryMasterList || [];
                        const matches = list.filter(
                          (i) =>
                            (i.shortcut || '').toUpperCase().includes(token) ||
                            (i.value || '').toUpperCase().includes(token)
                        );
                        setDietarySuggestions(matches);
                        setShowDietaryDropdown(matches.length > 0);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'ArrowDown') {
                          if (dietarySuggestions.length > 0) {
                            e.preventDefault();
                            if (!showDietaryDropdown) setShowDietaryDropdown(true);
                            setDietaryHighlightIndex((prev) => (prev < dietarySuggestions.length - 1 ? prev + 1 : 0));
                          }
                        } else if (e.key === 'ArrowUp') {
                          if (dietarySuggestions.length > 0) {
                            e.preventDefault();
                            setDietaryHighlightIndex((prev) => (prev > 0 ? prev - 1 : dietarySuggestions.length - 1));
                          }
                        } else if (e.key === 'Enter') {
                          e.preventDefault();
                          if (showDietaryDropdown && dietarySuggestions.length > 0 && dietaryHighlightIndex >= 0) {
                            handleSelectDietarySuggestion(dietarySuggestions[dietaryHighlightIndex]);
                          } else {
                            handleApplyDietary();
                          }
                        } else if (e.key === 'Tab' && !e.shiftKey) {
                          setShowDietaryDropdown(false);
                          if (dietaryCodeInput.trim() && showDietaryDropdown && dietarySuggestions.length > 0 && dietaryHighlightIndex >= 0) {
                            const item = dietarySuggestions[dietaryHighlightIndex];
                            setDietaryCodeInput(item.shortcut || '');
                            setDietaryTextInput(item.value || '');
                          }
                          e.preventDefault();
                          dietaryAdviceInputRef.current?.focus();
                        } else if (e.key === 'Escape') {
                          setShowDietaryDropdown(false);
                        }
                      }}
                      placeholder="Code..."
                      style={styles.photoInput}
                      title="Type dietary shortcut code from Master Data"
                    />

                    {/* Dropdown suggestions list for dietary codes */}
                    {showDietaryDropdown && dietarySuggestions.length > 0 && (
                      <ul style={styles.photoDietaryDropdown}>
                        {dietarySuggestions.map((item, idx) => {
                          const isHighlighted = idx === dietaryHighlightIndex;
                          return (
                            <li
                              key={item._id || idx}
                              onMouseDown={(e) => {
                                e.preventDefault();
                                handleSelectDietarySuggestion(item);
                              }}
                              onMouseEnter={() => setDietaryHighlightIndex(idx)}
                              style={{
                                ...styles.photoDietaryDropdownItem,
                                backgroundColor: isHighlighted ? '#DCFCE7' : '#FFFFFF',
                                color: isHighlighted ? '#14532D' : '#0F172A',
                                fontWeight: isHighlighted ? 800 : 700,
                                borderLeft: isHighlighted ? '3px solid #16A34A' : '3px solid transparent',
                              }}
                            >
                              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', width: '100%' }}>
                                <span style={{ fontWeight: 800, color: '#166534', backgroundColor: '#F0FDF4', padding: '1px 5px', borderRadius: '3px', border: '1px solid #BBF7D0', fontSize: '10.5px' }}>
                                  {item.shortcut || 'CODE'}
                                </span>
                                <span style={{ flex: 1, fontSize: '11px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textAlign: 'left' }}>
                                  {item.value}
                                </span>
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>

                  {/* Specific Food Advice Input */}
                  <div style={{ flex: 1, position: 'relative' }}>
                    <input
                      ref={dietaryAdviceInputRef}
                      type="text"
                      value={dietaryTextInput}
                      onChange={(e) => setDietaryTextInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleApplyDietary();
                        } else if (e.key === 'Tab' && !e.shiftKey && !dietaryTextInput.trim()) {
                          e.preventDefault();
                          if (chargeInputRef.current && !chargeInputRef.current.disabled) {
                            chargeInputRef.current.focus();
                          }
                        }
                      }}
                      placeholder="Dietary / Food Advice..."
                      style={styles.photoInput}
                    />
                  </div>

                  {/* <button
                  type="button"
                  onClick={handleApplyDietary}
                  onKeyDown={(e) => {
                    if (e.key === 'Tab' && !e.shiftKey) {
                      e.preventDefault();
                      if (chargeInputRef.current && !chargeInputRef.current.disabled) {
                        chargeInputRef.current.focus();
                      }
                    }
                  }}
                  style={styles.photoApplyBtnGreen}
                  title="Apply dietary instruction to case"
                >
                  + Apply
                </button> */}
                </div>

                {/* Applied Dietary Advice Rows (1 full advice per single-line row, never split on commas) */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', width: '100%' }}>
                  {(visitForm.dietary || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean).length === 0 ? (
                    <span style={styles.photoNoItemsText}>
                      No dietary advice
                    </span>
                  ) : (
                    (visitForm.dietary || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean).map((item, idx) => (
                      <div
                        key={idx}
                        title={item}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: '8px',
                          width: '100%',
                          boxSizing: 'border-box',
                          backgroundColor: '#DCEFEA',
                          border: '1px solid #5FA899',
                          color: '#0A3D34',
                          borderRadius: '5px',
                          padding: '4px 9px',
                          fontSize: '12.5px',
                          fontWeight: 800,
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', minWidth: 0, flex: 1 }}>
                          <UtensilsCrossed size={12} color="#146B5C" style={{ flexShrink: 0 }} />
                          <span
                            style={{
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                              display: 'block',
                            }}
                          >
                            {item}
                          </span>
                        </div>
                        <button
                          type="button"
                          tabIndex={-1}
                          onClick={() => handleRemoveDietaryItem(item)}
                          style={{ ...styles.photoPillCloseBtn, flexShrink: 0 }}
                          title="Remove this advice"
                        >
                          <X size={12} />
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>

            {/* CARD 4: Billing Details */}
            <div className="pr-section-card" style={{ ...styles.photoCard, borderColor: '#5FA899', position: 'relative', zIndex: 10, overflow: 'visible' }}>
              <div style={styles.photoHeaderAmber}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Receipt size={14} color="#146B5C" />
                  <span style={styles.photoHeaderTitle}>Billing Details</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  {activeEditingVisit && (
                    <button
                      type="button"
                      onClick={() => handleOpenNewCase()}
                      style={styles.photoCancelEditBtn}
                      title="Cancel editing and switch to fresh new case entry"
                    >
                      Cancel Edit
                    </button>
                  )}

                  {/* Patient Due Badge in Billing Details Row */}
                  <button
                    type="button"
                    onClick={currentPatient && finalPatientDue > 0 ? () => setShowTotalDueModal(true) : undefined}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 4,
                      padding: '2px 8px',
                      borderRadius: 4,
                      fontSize: 11,
                      fontWeight: 700,
                      cursor: currentPatient && finalPatientDue > 0 ? 'pointer' : 'default',
                      border: '1px solid',
                      backgroundColor: finalPatientDue > 0 ? '#FEE2E2' : '#F1F5F9',
                      borderColor: finalPatientDue > 0 ? '#FCA5A5' : '#CBD5E1',
                      color: finalPatientDue > 0 ? '#B91C1C' : '#475569',
                    }}
                    title={currentPatient && finalPatientDue > 0 ? "Click to view patient's pending visits" : ''}
                  >
                    <span>
                      Patient Due: ₹{currentPatient ? finalPatientDue : 0}
                    </span>
                  </button>

                  {/* Family Due Badge in Billing Details Row */}
                  <button
                    type="button"
                    onClick={currentPatient ? handleOpenFamilyDueModal : undefined}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 4,
                      padding: '2px 8px',
                      borderRadius: 4,
                      fontSize: 11,
                      fontWeight: 700,
                      cursor: currentPatient ? 'pointer' : 'default',
                      border: '1px solid',
                      backgroundColor: finalFamilyDue > 0 ? '#FEF3C7' : '#F1F5F9',
                      borderColor: finalFamilyDue > 0 ? '#FCD34D' : '#CBD5E1',
                      color: finalFamilyDue > 0 ? '#92400E' : '#475569',
                    }}
                    title={currentPatient ? "Click to view full family breakdown across members" : ''}
                  >
                    <span>
                      Family Due: ₹{currentPatient ? finalFamilyDue : 0}
                    </span>
                  </button>
                </div>
              </div>

              <div style={styles.photoCardBody}>
                {/* Charge Field Row: Charged Amount, Received Amount, and Patient Due */}
                <div style={styles.photoRow3Col}>
                  <div style={styles.photoFieldGroup}>
                    <label style={{ ...styles.photoLabel, fontSize: '11.5px', fontWeight: 800 }}>Charged Amount (₹):</label>
                    <input
                      ref={chargeInputRef}
                      type="number"
                      min="0"
                      value={currentPatient ? visitForm.charge : ''}
                      onChange={(e) => {
                        const nextCharge = e.target.value;
                        setVisitForm((prev) => {
                          const updated = {
                            ...prev,
                            charge: nextCharge,
                            ...(receivedManuallyEdited ? {} : { received: nextCharge }),
                          };
                          visitFormRef.current = updated;
                          return updated;
                        });
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          receivedInputRef.current?.focus();
                          receivedInputRef.current?.select?.();
                        }
                      }}
                      style={{ ...styles.photoInput, height: '34px', fontSize: '16px', fontWeight: 800 }}
                      disabled={!currentPatient}
                    />
                  </div>

                  <div style={styles.photoFieldGroup}>
                    <label style={{ ...styles.photoLabel, fontSize: '11.5px', fontWeight: 800 }}>Received Amount (₹):</label>
                    <input
                      ref={receivedInputRef}
                      type="number"
                      min="0"
                      value={currentPatient ? visitForm.received : ''}
                      onChange={(e) => {
                        setReceivedManuallyEdited(true);
                        updateFormField('received', e.target.value);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          saveBtnRef.current?.focus();
                        }
                      }}
                      style={{ ...styles.photoInput, height: '34px', fontSize: '16px', fontWeight: 800 }}
                      disabled={!currentPatient}
                    />
                  </div>

                  <div style={styles.photoFieldGroup}>
                    <label style={{ ...styles.photoLabel, fontSize: '11.5px', fontWeight: 800 }}>Patient Due (₹):</label>
                    <input
                      type="text"
                      readOnly
                      tabIndex={-1}
                      value={currentPatient ? String(finalPatientDue) : ''}
                      style={{
                        ...styles.photoInput,
                        height: '34px',
                        fontSize: '16px',
                        fontWeight: 800,
                        backgroundColor: finalPatientDue > 0 ? '#FEF2F2' : '#F8FAFC',
                        color: finalPatientDue > 0 ? '#DC2626' : '#0F172A',
                        borderColor: finalPatientDue > 0 ? '#FCA5A5' : '#64748B',
                      }}
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* BOTTOM ACTION BUTTONS */}
            <div style={styles.photoBottomActionsRow}>
              <button
                ref={saveBtnRef}
                type="button"
                onClick={() => handleSaveVisit(false)}
                disabled={isSavingVisit}
                style={{
                  ...styles.photoSaveActionBtn,
                  backgroundColor: editingVisitId ? '#D97706' : styles.photoSaveActionBtn.backgroundColor,
                }}
                title={editingVisitId ? "Update existing case (Ctrl+S / Alt+S)" : "Save clinical case (Ctrl+S / Alt+S)"}
              >
                <Save size={15} />
                <span>{isSavingVisit ? (editingVisitId ? 'UPDATING...' : 'SAVING...') : (editingVisitId ? 'UPDATE CASE' : 'SAVE')}</span>
              </button>

              <button
                ref={savePrintBtnRef}
                type="button"
                onClick={() => handleSaveVisit(true)}
                onKeyDown={(e) => {
                  if (e.key === 'Tab' && !e.shiftKey) {
                    e.preventDefault();
                  }
                }}
                disabled={isSavingVisit}
                style={{
                  ...styles.photoSavePrintActionBtn,
                  backgroundColor: editingVisitId ? '#B45309' : styles.photoSavePrintActionBtn.backgroundColor,
                }}
                title={editingVisitId ? "Update existing case and print prescription" : "Save case and open printable prescription"}
              >
                <Printer size={15} />
                <span>{isSavingVisit ? (editingVisitId ? 'UPDATING...' : 'SAVING...') : (editingVisitId ? 'UPDATE & PRINT' : 'SAVE & PRINT')}</span>
              </button>
            </div>
          </div>
        </div>

        {/* HISTORY MODAL / SLIDE-OVER DRAWER (CLICKING *(History)* NEXT TO PATIENT NAME) */}
        {showHistoryModal && (
          <div style={styles.modalOverlay} onClick={() => setShowHistoryModal(false)}>
            <div
              style={{
                ...styles.modalCard,
                maxWidth: '900px',
                width: '94%',
                maxHeight: '90vh',
                display: 'flex',
                flexDirection: 'column',
                borderRadius: '12px',
                overflow: 'hidden',
                border: '1.5px solid #5FA899',
                boxShadow: '0 24px 48px -12px rgba(14, 79, 68, 0.30)',
              }}
              onClick={(e) => e.stopPropagation()}
            >
              {/* Modal Header */}
              <div
                style={{
                  ...styles.modalHeader,
                  background: 'linear-gradient(90deg, #B8DFD7 0%, #CFEBE5 100%)',
                  borderBottom: '2px solid #3E9282',
                  padding: '11px 18px',
                }}
              >
                <div style={{ ...styles.modalHeaderTitle, gap: '10px', flexWrap: 'wrap' }}>
                  <div
                    style={{
                      width: '30px',
                      height: '30px',
                      borderRadius: '8px',
                      backgroundColor: '#146B5C',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      boxShadow: '0 2px 6px rgba(20, 107, 92, 0.28)',
                    }}
                  >
                    <Clock size={16} color="#FFFFFF" />
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '1px' }}>
                    <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 900, color: '#0A3D34' }}>
                      Past Consultations &amp; Visits — {currentPatient?.name || 'Patient'}
                    </h3>
                    <span style={{ fontSize: '11px', fontWeight: 700, color: '#0E4F44' }}>
                      Click any card header to expand/collapse details, or edit/print directly
                    </span>
                  </div>
                  <span
                    style={{
                      backgroundColor: '#FFFFFF',
                      color: '#0A3D34',
                      border: '1px solid #5FA899',
                      borderRadius: '999px',
                      padding: '3px 10px',
                      fontSize: '11.5px',
                      fontWeight: 800,
                    }}
                  >
                    {patientVisits.length} {patientVisits.length === 1 ? 'Visit' : 'Visits'}
                  </span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  {patientVisits.length > 0 && (
                    <button
                      type="button"
                      className="pr-history-action-btn"
                      onClick={() => {
                        const allCollapsed = patientVisits.every((v) => collapsedHistoryIds[v._id]);
                        if (allCollapsed) {
                          setCollapsedHistoryIds({});
                        } else {
                          const next = {};
                          patientVisits.forEach((v) => { next[v._id] = true; });
                          setCollapsedHistoryIds(next);
                        }
                      }}
                      style={{
                        padding: '5px 10px',
                        borderRadius: '6px',
                        fontSize: '11.5px',
                        fontWeight: 800,
                        backgroundColor: '#FFFFFF',
                        color: '#0A3D34',
                        border: '1px solid #5FA899',
                        cursor: 'pointer',
                      }}
                      title="Expand or Collapse all visit cards"
                    >
                      {patientVisits.every((v) => collapsedHistoryIds[v._id]) ? 'Expand All' : 'Collapse All'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowHistoryModal(false)}
                    style={{
                      ...styles.closeModalBtn,
                      backgroundColor: '#FFFFFF',
                      color: '#0A3D34',
                      border: '1px solid #5FA899',
                      borderRadius: '8px',
                      width: '30px',
                      height: '30px',
                    }}
                  >
                    <X size={16} />
                  </button>
                </div>
              </div>

              {/* Scrollable Cards List */}
              <div
                style={{
                  flex: 1,
                  minHeight: 0,
                  overflowY: 'auto',
                  padding: '14px 18px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '12px',
                  backgroundColor: '#EBF3F1',
                }}
              >
                {loadingVisits ? (
                  <div style={styles.emptyState}>Loading visits...</div>
                ) : patientVisits.length === 0 ? (
                  <div style={styles.emptyState}>No previous visits recorded for this patient.</div>
                ) : (
                  patientVisits.map((visit, vIdx) => {
                    const visitTimeStr = (visit.createdAt || visit.updatedAt)
                      ? new Date(visit.createdAt || visit.updatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true })
                      : '';
                    const complaintText = (visit.complaint && visit.complaint.trim())
                      ? visit.complaint.trim()
                      : (Array.isArray(visit.complaintList) && visit.complaintList.length > 0 ? visit.complaintList.join(', ') : '');
                    const investigationText = (Array.isArray(visit.investigationList) && visit.investigationList.length > 0)
                      ? visit.investigationList.map((i) => (typeof i === 'string' ? i : `${i.reportType}${i.labName ? ` (${i.labName})` : ''}`)).join(', ')
                      : (visit.investigation && visit.investigation.trim() ? visit.investigation.trim() : '');
                    const ipdItems = Array.isArray(visit.ipdDetails)
                      ? visit.ipdDetails.map((i) => (typeof i === 'string' ? i.trim() : (i?.item || '').trim())).filter(Boolean)
                      : (typeof visit.ipdDetails === 'string' && visit.ipdDetails.trim()
                        ? visit.ipdDetails.split(',').map((s) => s.trim()).filter(Boolean)
                        : []);
                    const treatmentItems = Array.isArray(visit.treatments)
                      ? visit.treatments.filter((t) => t && (typeof t === 'string' ? t.trim() : (t.item || t.medicine || '').trim()))
                      : [];
                    const rxItems = Array.isArray(visit.prescriptions)
                      ? visit.prescriptions.filter((p) => p && (p.medicine || '').trim())
                      : [];
                    const labEntryItems = [];
                    if (visit.labReport && typeof visit.labReport === 'object') {
                      const handledLabKeys = new Set();
                      ALL_LAB_TESTS.forEach((t) => {
                        handledLabKeys.add(t.key.toLowerCase());
                        handledLabKeys.add(t.label.toLowerCase());
                        if (t.legacyKey) handledLabKeys.add(t.legacyKey.toLowerCase());
                      });
                      LAB_FINDING_BOXES.forEach((b) => {
                        handledLabKeys.add(b.key.toLowerCase());
                        handledLabKeys.add(b.label.replace(/:$/, '').trim().toLowerCase());
                        if (b.legacyKey) handledLabKeys.add(b.legacyKey.toLowerCase());
                        if (Array.isArray(b.legacyKeys)) b.legacyKeys.forEach((lk) => handledLabKeys.add(lk.toLowerCase()));
                      });
                      const flatVals = extractFlatLabValues(visit.labReport);
                      ALL_LAB_TESTS.forEach((t) => {
                        const val = (flatVals[t.key] || '').trim();
                        if (val) labEntryItems.push(`${t.label}: ${val}`);
                      });
                      const flatFindings = extractFlatLabFindings(visit.labReport);
                      LAB_FINDING_BOXES.forEach((b) => {
                        const nStr = String(flatFindings[b.key] || '').trim();
                        if (nStr) {
                          const cleanLabel = b.label.replace(/:$/, '').trim().toUpperCase();
                          labEntryItems.push(`${cleanLabel}: ${nStr}`);
                        }
                      });
                    }
                    const hasVitals = Boolean(visit.bp || visit.sugar || visit.other);
                    const isDueCollection = Boolean(
                      (visit.reference && visit.reference.toUpperCase().includes('DUE COLLECTION')) ||
                      (Number(visit.charge || 0) === 0 && Number(visit.received || 0) > 0)
                    );
                    const isCollapsed = Boolean(collapsedHistoryIds[visit._id]);

                    return (
                      <div
                        key={visit._id}
                        className="pr-history-card"
                        style={{
                          flexShrink: 0,
                          backgroundColor: '#FFFFFF',
                          border: '1.5px solid #5FA899',
                          borderLeft: '4px solid #146B5C',
                          borderRadius: '9px',
                          overflow: 'visible',
                          boxShadow: '0 3px 10px rgba(14, 79, 68, 0.10)',
                        }}
                      >
                        {/* CARD HEADER (Clickable to Collapse/Expand) */}
                        <div
                          onClick={() =>
                            setCollapsedHistoryIds((prev) => ({ ...prev, [visit._id]: !prev[visit._id] }))
                          }
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            flexWrap: 'wrap',
                            gap: '8px',
                            padding: '8px 14px',
                            background: 'linear-gradient(90deg, #B8DFD7 0%, #CFEBE5 100%)',
                            borderTopLeftRadius: '5px',
                            borderTopRightRadius: '8px',
                            borderBottomLeftRadius: isCollapsed ? '5px' : '0',
                            borderBottomRightRadius: isCollapsed ? '8px' : '0',
                            borderBottom: isCollapsed ? 'none' : '2px solid #3E9282',
                            cursor: 'pointer',
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: '7px', flexWrap: 'wrap' }}>
                            <span
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                backgroundColor: '#146B5C',
                                color: '#FFFFFF',
                                borderRadius: '5px',
                                padding: '2px 7px',
                                fontSize: '11px',
                                fontWeight: 900,
                              }}
                            >
                              #{patientVisits.length - vIdx}
                            </span>
                            <span
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '5px',
                                backgroundColor: '#FFFFFF',
                                border: '1px solid #5FA899',
                                borderRadius: '6px',
                                padding: '2px 9px',
                                color: '#0A3D34',
                                fontSize: '12.5px',
                                fontWeight: 800,
                              }}
                            >
                              <Calendar size={13} color="#146B5C" />
                              <span>
                                {new Date(visit.visitDate).toLocaleDateString('en-GB', {
                                  day: '2-digit',
                                  month: 'short',
                                  year: 'numeric',
                                })}
                              </span>
                            </span>
                            {visitTimeStr && (
                              <span
                                style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '4px',
                                  fontSize: '11.5px',
                                  fontWeight: 700,
                                  color: '#0E4F44',
                                  backgroundColor: '#EEF6F4',
                                  border: '1px solid #9CD0C5',
                                  borderRadius: '6px',
                                  padding: '2px 8px',
                                }}
                              >
                                <Clock size={11} color="#146B5C" />
                                <span>{visitTimeStr}</span>
                              </span>
                            )}
                            <span
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                color: '#0A3D34',
                                marginLeft: '2px',
                              }}
                              title={isCollapsed ? 'Click to expand' : 'Click to collapse'}
                            >
                              {isCollapsed ? <ChevronRight size={15} /> : <ChevronDown size={15} />}
                            </span>
                          </div>

                          <div
                            style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}
                            onClick={(e) => e.stopPropagation()}
                          >
                            {(isDueCollection || Number(visit.due || 0) > 0) && (
                              <span
                                style={{
                                  fontSize: '11.5px',
                                  fontWeight: 800,
                                  padding: '3px 9px',
                                  borderRadius: '6px',
                                  border: '1px solid',
                                  backgroundColor: isDueCollection ? '#ECFDF5' : '#FEF2F2',
                                  borderColor: isDueCollection ? '#A7F3D0' : '#FECACA',
                                  color: isDueCollection ? '#15803D' : '#DC2626',
                                }}
                              >
                                {isDueCollection
                                  ? `Due Collected: ₹${visit.received || 0}`
                                  : `Due: ₹${visit.due}`}
                              </span>
                            )}

                            {visit.labReport && (
                              <button
                                type="button"
                                className="pr-history-action-btn"
                                onClick={() => setViewingPastReport(visit.labReport)}
                                style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '5px',
                                  padding: '4px 10px',
                                  borderRadius: '6px',
                                  fontSize: '11.5px',
                                  fontWeight: 800,
                                  backgroundColor: '#F0FDFA',
                                  color: '#0F766E',
                                  border: '1px solid #99F6E4',
                                  cursor: 'pointer',
                                }}
                                title="Click to View Diagnostic Lab Report"
                              >
                                <FileText size={12} />
                                <span>Lab Report</span>
                              </button>
                            )}

                            <button
                              type="button"
                              className="pr-history-action-btn"
                              onClick={() => handleStartEditVisit(visit)}
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '5px',
                                padding: '4px 10px',
                                borderRadius: '6px',
                                fontSize: '11.5px',
                                fontWeight: 700,
                                backgroundColor: '#FFFFFF',
                                color: '#1E293B',
                                border: '1px solid #CBD5E1',
                                boxShadow: '0 1px 2px rgba(15, 23, 42, 0.04)',
                                cursor: 'pointer',
                              }}
                              title="Edit this recorded case"
                            >
                              <Edit3 size={12} />
                              <span>Edit</span>
                            </button>

                            <button
                              type="button"
                              className="pr-history-action-btn"
                              onClick={() => {
                                const prepared = { ...visit, patient: currentPatient };
                                setPendingPrintVisit(prepared);
                                setPrintVisit(prepared);
                                setPrintDietary(visit.dietary || '');
                                setShowLanguageModal(true);
                              }}
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '5px',
                                padding: '4px 10px',
                                borderRadius: '6px',
                                fontSize: '11.5px',
                                fontWeight: 700,
                                backgroundColor: '#FFFFFF',
                                color: '#1E293B',
                                border: '1px solid #CBD5E1',
                                boxShadow: '0 1px 2px rgba(15, 23, 42, 0.04)',
                                cursor: 'pointer',
                              }}
                              title="Print Prescription (Select Language)"
                            >
                              <Printer size={12} />
                              <span>Print</span>
                            </button>

                            <button
                              type="button"
                              className="pr-history-action-btn"
                              onClick={() => handleDeleteVisit(visit._id)}
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '5px',
                                padding: '4px 10px',
                                borderRadius: '6px',
                                fontSize: '11.5px',
                                fontWeight: 700,
                                backgroundColor: '#FEF2F2',
                                color: '#DC2626',
                                border: '1px solid #FECACA',
                                cursor: 'pointer',
                              }}
                              title="Delete this visit record"
                            >
                              <Trash2 size={12} />
                              <span>Delete</span>
                            </button>
                          </div>
                        </div>

                        {/* CARD BODY (Clean, Refined, Fit-Size Structured Rows) */}
                        {!isCollapsed && (
                          <div style={{ padding: '11px 14px', display: 'flex', flexDirection: 'column', gap: '8px', fontSize: '12.5px', fontWeight: 700, color: '#0F172A', lineHeight: 1.45 }}>
                            {/* VITALS (only if written) */}
                            {hasVitals && (
                              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', alignItems: 'center' }}>
                                <span style={{ fontSize: '11px', fontWeight: 800, color: '#475569', letterSpacing: '0.04em', textTransform: 'uppercase', minWidth: '108px', flexShrink: 0 }}>
                                  Vitals
                                </span>
                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', flex: 1 }}>
                                  {[
                                    visit.bp ? `BP: ${visit.bp}` : '',
                                    visit.sugar ? `Sugar: ${visit.sugar}` : '',
                                    visit.other ? `Other: ${visit.other}` : '',
                                  ]
                                    .filter(Boolean)
                                    .map((vitalText, vIdx) => (
                                      <span
                                        key={vIdx}
                                        style={{
                                          backgroundColor: '#F8FAFC',
                                          border: '1px solid #CBD5E1',
                                          borderRadius: '5px',
                                          padding: '2px 8px',
                                          fontSize: '12px',
                                          fontWeight: 800,
                                          color: '#0F172A',
                                        }}
                                      >
                                        {vitalText}
                                      </span>
                                    ))}
                                </div>
                              </div>
                            )}

                            {/* COMPLAINTS (only if written) */}
                            {complaintText && (
                              <div style={{ display: 'flex', gap: '12px', alignItems: 'baseline' }}>
                                <span style={{ fontSize: '11px', fontWeight: 800, color: '#475569', letterSpacing: '0.04em', textTransform: 'uppercase', minWidth: '108px', flexShrink: 0 }}>
                                  Complaints
                                </span>
                                <span style={{ fontWeight: 800, color: '#0F172A' }}>{complaintText}</span>
                              </div>
                            )}

                            {/* LAB INVESTIGATION & LAB ENTRIES (only if written) */}
                            {(investigationText || labEntryItems.length > 0) && (
                              <div style={{ display: 'flex', gap: '12px', alignItems: 'baseline' }}>
                                <span style={{ fontSize: '11px', fontWeight: 800, color: '#475569', letterSpacing: '0.04em', textTransform: 'uppercase', minWidth: '108px', flexShrink: 0 }}>
                                  Lab Details
                                </span>
                                <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', flex: 1 }}>
                                  {investigationText && (
                                    <span style={{ fontWeight: 800, color: '#0F172A' }}>{investigationText}</span>
                                  )}
                                  {labEntryItems.length > 0 && (
                                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '5px 8px' }}>
                                      {labEntryItems.map((entry, idx) => (
                                        <span
                                          key={idx}
                                          style={{
                                            backgroundColor: '#F8FAFC',
                                            border: '1px solid #CBD5E1',
                                            borderRadius: '5px',
                                            padding: '2px 8px',
                                            fontSize: '12px',
                                            fontWeight: 700,
                                            color: '#1E293B',
                                          }}
                                        >
                                          {entry}
                                        </span>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              </div>
                            )}

                            {/* IPD DETAILS (only if written) */}
                            {ipdItems.length > 0 && (
                              <div style={{ display: 'flex', gap: '12px', alignItems: 'baseline' }}>
                                <span style={{ fontSize: '11px', fontWeight: 800, color: '#475569', letterSpacing: '0.04em', textTransform: 'uppercase', minWidth: '108px', flexShrink: 0 }}>
                                  IPD Details
                                </span>
                                <span style={{ fontWeight: 800, color: '#0F172A' }}>{ipdItems.join(', ')}</span>
                              </div>
                            )}

                            {/* CLINIC MEDICINES (only if written, no dosage) */}
                            {treatmentItems.length > 0 && (
                              <div style={{ display: 'flex', gap: '12px', alignItems: 'center' }}>
                                <span style={{ fontSize: '11px', fontWeight: 800, color: '#475569', letterSpacing: '0.04em', textTransform: 'uppercase', minWidth: '108px', flexShrink: 0 }}>
                                  Clinic Meds
                                </span>
                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '5px 7px', flex: 1 }}>
                                  {treatmentItems.map((tr, idx) => {
                                    const itemName = typeof tr === 'string' ? tr : (tr.item || tr.medicine);
                                    return (
                                      <span
                                        key={idx}
                                        style={{
                                          backgroundColor: '#DCEFEA',
                                          border: '1px solid #5FA899',
                                          borderRadius: '5px',
                                          padding: '2px 9px',
                                          fontSize: '12px',
                                          fontWeight: 800,
                                          color: '#0A3D34',
                                        }}
                                      >
                                        {itemName}
                                      </span>
                                    );
                                  })}
                                </div>
                              </div>
                            )}

                            {/* PRESCRIBED MEDICINES (only if written, no dosage) */}
                            {rxItems.length > 0 && (
                              <div style={{ display: 'flex', gap: '12px', alignItems: 'center' }}>
                                <span style={{ fontSize: '11px', fontWeight: 800, color: '#0E4F44', letterSpacing: '0.04em', textTransform: 'uppercase', minWidth: '108px', flexShrink: 0 }}>
                                  Prescription
                                </span>
                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '5px 7px', flex: 1 }}>
                                  {rxItems.map((p, idx) => (
                                    <span
                                      key={idx}
                                      style={{
                                        backgroundColor: '#EEF6F4',
                                        border: '1px solid #9CD0C5',
                                        borderRadius: '5px',
                                        padding: '2px 9px',
                                        fontSize: '12px',
                                        fontWeight: 800,
                                        color: '#0F172A',
                                      }}
                                    >
                                      {p.medicine}
                                    </span>
                                  ))}
                                </div>
                              </div>
                            )}

                            {/* ADVICE / DIETARY (only if written) */}
                            {visit.dietary && visit.dietary.trim() && (
                              <div style={{ display: 'flex', gap: '12px', alignItems: 'baseline' }}>
                                <span style={{ fontSize: '11px', fontWeight: 800, color: '#475569', letterSpacing: '0.04em', textTransform: 'uppercase', minWidth: '108px', flexShrink: 0 }}>
                                  Advice / Diet
                                </span>
                                <span style={{ fontWeight: 800, color: '#0F172A' }}>{visit.dietary.trim()}</span>
                              </div>
                            )}

                            {/* BILLING DETAILS */}
                            {(Number(visit.charge || 0) > 0 || Number(visit.received || 0) > 0 || Number(visit.due || 0) > 0) && (
                              <div
                                style={{
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'space-between',
                                  flexWrap: 'wrap',
                                  gap: '8px',
                                  marginTop: '3px',
                                  padding: '6px 10px',
                                  backgroundColor: '#EEF6F4',
                                  border: '1px solid #9CD0C5',
                                  borderRadius: '6px',
                                  fontSize: '12px',
                                  fontWeight: 700,
                                  color: '#0E4F44',
                                }}
                              >
                                <div style={{ display: 'flex', gap: '12px', alignItems: 'center', flexWrap: 'wrap' }}>
                                  <span style={{ fontSize: '11px', fontWeight: 800, color: '#0E4F44', letterSpacing: '0.04em', textTransform: 'uppercase', minWidth: '98px' }}>
                                    Billing
                                  </span>
                                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', fontWeight: 800, color: '#0F172A' }}>
                                    <span
                                      style={{
                                        backgroundColor: '#FFFFFF',
                                        border: '1px solid #CBD5E1',
                                        borderRadius: '4px',
                                        padding: '1px 8px',
                                      }}
                                    >
                                      Charged: ₹{visit.charge || 0}
                                    </span>
                                    <span
                                      style={{
                                        color: '#0F766E',
                                        backgroundColor: '#ECFDF5',
                                        border: '1px solid #A7F3D0',
                                        borderRadius: '4px',
                                        padding: '1px 8px',
                                      }}
                                    >
                                      Received: ₹{visit.received || 0}
                                    </span>
                                    {Number(visit.due || 0) > 0 && (
                                      <span
                                        style={{
                                          color: '#DC2626',
                                          backgroundColor: '#FEF2F2',
                                          border: '1px solid #FECACA',
                                          borderRadius: '4px',
                                          padding: '1px 8px',
                                        }}
                                      >
                                        Due: ₹{visit.due}
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>

              <div style={{ ...styles.dueModalFooter, backgroundColor: '#F6FAF9', borderTop: '1.5px solid #B8DBD3', padding: '10px 18px' }}>
                <span style={{ fontSize: '11.5px', fontWeight: 700, color: '#0E4F44' }}>
                  {patientVisits.length} {patientVisits.length === 1 ? 'Visit' : 'Visits'} total &bull; Click any card header to collapse/expand
                </span>
                <button
                  type="button"
                  onClick={() => setShowHistoryModal(false)}
                  style={{
                    ...styles.cancelDraftBtn,
                    padding: '6px 18px',
                    fontWeight: 800,
                    backgroundColor: '#146B5C',
                    color: '#FFFFFF',
                    border: '1px solid #0E4F44',
                    borderRadius: '6px',
                  }}
                >
                  Close History
                </button>
              </div>
            </div>
          </div>
        )}
        {/* CONFIRM FAMILY HEAD CHANGE DIALOG */}
        {pendingHeadChange && (
          <div style={styles.modalOverlay} onClick={cancelPendingHeadChange}>
            <div style={{ ...styles.modalCard, maxWidth: '430px', width: '92%' }} onClick={(e) => e.stopPropagation()}>
              <div style={styles.modalHeader}>
                <div style={styles.modalHeaderTitle}>
                  <Users size={16} color="var(--primary)" />
                  <h3>{pendingHeadChange.title || 'Confirm Family Head Change'}</h3>
                </div>
                <button
                  type="button"
                  onClick={cancelPendingHeadChange}
                  style={styles.closeModalBtn}
                >
                  <X size={16} />
                </button>
              </div>
              <div style={{ padding: '16px 18px', fontSize: '13.5px', color: '#1E293B', lineHeight: 1.55, fontWeight: 600 }}>
                {pendingHeadChange.message}
              </div>
              <div style={{ ...styles.modalFooter, padding: '0 18px 14px 18px', marginTop: 0 }}>
                <button
                  type="button"
                  onClick={cancelPendingHeadChange}
                  disabled={savingHeadChange}
                  style={styles.modalCancelBtn}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={confirmPendingHeadChange}
                  disabled={savingHeadChange}
                  style={styles.modalSubmitBtn}
                >
                  {savingHeadChange ? 'Updating...' : 'Confirm & Update'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* MODAL 1: EDIT PATIENT DETAILS */}
        {showEditModal && (
          <div style={styles.modalOverlay}>
            <div style={styles.modalCard}>
              <div style={styles.modalHeader}>
                <div style={styles.modalHeaderTitle}>
                  <Edit3 size={16} color="var(--primary)" />
                  <h3>Edit Patient Demographics</h3>
                </div>
                <button
                  type="button"
                  onClick={() => setShowEditModal(false)}
                  style={styles.closeModalBtn}
                >
                  <X size={16} />
                </button>
              </div>

              <form onSubmit={handleSaveEditPatient} style={styles.modalForm}>
                <div style={styles.formGroup}>
                  <label style={styles.formLabel}>Patient Full Name *</label>
                  <input
                    type="text"
                    required
                    value={editFormData.name}
                    onChange={(e) =>
                      setEditFormData({ ...editFormData, name: e.target.value })
                    }
                    style={styles.modalInput}
                  />
                </div>

                <div className="cms-grid-responsive" style={{ display: 'grid', gridTemplateColumns: '1fr 0.75fr 1fr', gap: '10px' }}>
                  <div style={styles.formGroup}>
                    <label style={styles.formLabel}>Relation to Family Head</label>
                    <input
                      type="text"
                      value={editFormData.relation}
                      onChange={(e) =>
                        setEditFormData({
                          ...editFormData,
                          relation: e.target.value,
                        })
                      }
                      style={styles.modalInput}
                    />
                  </div>

                  <div style={styles.formGroup}>
                    <label style={styles.formLabel}>Age (e.g. 45, 6M)</label>
                    <input
                      type="text"
                      value={editFormData.age}
                      onChange={(e) =>
                        setEditFormData({ ...editFormData, age: e.target.value })
                      }
                      style={styles.modalInput}
                    />
                  </div>

                  <div style={styles.formGroup}>
                    <label style={styles.formLabel}>DOB</label>
                    <input
                      type="date"
                      value={editFormData.dob || ''}
                      onChange={(e) => {
                        const dobVal = e.target.value;
                        let nextAge = editFormData.age;
                        if (dobVal) {
                          const calc = calculateContinuousAge('', null, dobVal, visitForm.visitDate || null);
                          const yMatch = calc.match(/^(\d+)Y/i);
                          if (yMatch) nextAge = yMatch[1];
                        }
                        setEditFormData({ ...editFormData, dob: dobVal, age: nextAge });
                      }}
                      style={styles.modalInput}
                    />
                  </div>
                </div>

                <div style={styles.formGrid2}>
                  <div style={styles.formGroup}>
                    <label style={styles.formLabel}>Gender</label>
                    <select
                      value={editFormData.gender || ''}
                      onChange={(e) =>
                        setEditFormData({
                          ...editFormData,
                          gender: e.target.value,
                        })
                      }
                      style={styles.modalInput}
                    >
                      <option value="">-- Select --</option>
                      <option value="Male">Male</option>
                      <option value="Female">Female</option>
                      <option value="Other">Other</option>
                    </select>
                  </div>

                  <div style={styles.formGroup}>
                    <label style={styles.formLabel}>Blood Group</label>
                    <select
                      value={editFormData.bloodGroup}
                      onChange={(e) =>
                        setEditFormData({
                          ...editFormData,
                          bloodGroup: e.target.value,
                        })
                      }
                      style={styles.modalInput}
                    >
                      <option value="">-- Select --</option>
                      <option value="A+">A+</option>
                      <option value="A-">A-</option>
                      <option value="B+">B+</option>
                      <option value="B-">B-</option>
                      <option value="O+">O+</option>
                      <option value="O-">O-</option>
                      <option value="AB+">AB+</option>
                      <option value="AB-">AB-</option>
                    </select>
                  </div>
                </div>

                <div style={styles.formGroup}>
                  <label style={styles.formLabel}>Contact Phone</label>
                  <input
                    type="text"
                    value={editFormData.phone}
                    onChange={(e) =>
                      setEditFormData({ ...editFormData, phone: e.target.value })
                    }
                    style={styles.modalInput}
                  />
                </div>

                <div style={styles.formGroup}>
                  <label style={styles.formLabel}>Known Allergies</label>
                  <MasterDataInput
                    type="allergy"
                    value={editFormData.allergies}
                    onChange={(val) =>
                      setEditFormData({ ...editFormData, allergies: val })
                    }
                    placeholder="e.g. Penicillin, Sulfa"
                    inputStyle={styles.modalInput}
                  />
                </div>

                <div style={styles.formGrid2}>
                  <div style={styles.formGroup}>
                    <label style={styles.formLabel}>House No.</label>
                    <input
                      type="text"
                      value={editFormData.houseNo || ''}
                      onChange={(e) =>
                        setEditFormData({ ...editFormData, houseNo: e.target.value })
                      }
                      placeholder="House #"
                      style={styles.modalInput}
                    />
                  </div>

                  <div style={styles.formGroup}>
                    <label style={styles.formLabel}>Area / Location</label>
                    <MasterDataInput
                      type="area"
                      value={editFormData.area}
                      onChange={(val) =>
                        setEditFormData({ ...editFormData, area: val })
                      }
                      placeholder="e.g. Vastrapur"
                      inputStyle={styles.modalInput}
                    />
                  </div>
                </div>

                {/* Family Head Link / Edit */}
                <div style={{ ...styles.formGroup, position: 'relative' }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                    <label style={styles.formLabel}>Family Head / Link Family</label>
                    {editFamilyAction !== 'unlink' && (editSelectedFamily || (editFamilyAction === 'create-head' && editHeadSearch.trim())) && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditFamilyAction('unlink');
                          setEditSelectedFamily(null);
                          setEditHeadSearch('');
                          setShowEditHeadDropdown(false);
                        }}
                        style={{ fontSize: '11px', color: '#DC2626', background: 'none', border: 'none', cursor: 'pointer', fontWeight: 700, padding: 0 }}
                      >
                        × Unlink Head
                      </button>
                    )}
                  </div>
                  <input
                    type="text"
                    value={editHeadSearch}
                    placeholder="Search existing Family Head or type new Head Name..."
                    onFocus={() => {
                      setEditHeadResults(searchFamiliesInMemory(editHeadSearch, 20));
                      setShowEditHeadDropdown(true);
                    }}
                    onChange={(e) => {
                      const val = e.target.value;
                      setEditHeadSearch(val);
                      setEditHeadResults(searchFamiliesInMemory(val, 20));
                      setShowEditHeadDropdown(true);
                      if (!val.trim()) {
                        setEditSelectedFamily(null);
                        setEditFamilyAction('unlink');
                      } else {
                        setEditSelectedFamily(null);
                        setEditFamilyAction('create-head');
                      }
                    }}
                    style={styles.modalInput}
                  />
                  {editFamilyAction === 'link-existing' && editSelectedFamily && (
                    <span style={{ fontSize: '11px', color: '#1D4ED8', fontWeight: 700, marginTop: '3px' }}>
                      Will link to: {editSelectedFamily.headName} (FAM-{editSelectedFamily.familyId})
                    </span>
                  )}
                  {editFamilyAction === 'create-head' && editHeadSearch.trim() && (
                    <span style={{ fontSize: '11px', color: '#047857', fontWeight: 700, marginTop: '3px' }}>
                      Will create & link new Family Head: "{editHeadSearch.trim().toUpperCase()}"
                    </span>
                  )}
                  {editFamilyAction === 'unlink' && (
                    <span style={{ fontSize: '11px', color: '#64748B', fontWeight: 600, marginTop: '3px' }}>
                      No Family Head linked (Individual patient)
                    </span>
                  )}

                  {showEditHeadDropdown && (
                    <div style={{
                      position: 'absolute',
                      top: '100%',
                      left: 0,
                      right: 0,
                      zIndex: 80,
                      backgroundColor: '#FFFFFF',
                      border: '1px solid #CBD5E1',
                      borderRadius: '6px',
                      boxShadow: '0 8px 20px rgba(15, 23, 42, 0.16)',
                      maxHeight: '180px',
                      overflowY: 'auto',
                      marginTop: '2px',
                    }}>
                      {editHeadSearch.trim() && (
                        <div
                          onClick={() => {
                            setEditSelectedFamily(null);
                            setEditFamilyAction('create-head');
                            setShowEditHeadDropdown(false);
                          }}
                          style={{
                            padding: '7px 10px',
                            borderBottom: '1px solid #E2E8F0',
                            backgroundColor: '#F0FDF4',
                            cursor: 'pointer',
                            fontSize: '11.5px',
                            fontWeight: 700,
                            color: '#065F46',
                          }}
                        >
                          + Create & Link New Family Head: "{editHeadSearch.trim().toUpperCase()}"
                        </div>
                      )}
                      {editHeadResults.map((fam) => (
                        <div
                          key={fam.familyId}
                          onClick={() => {
                            setEditSelectedFamily(fam);
                            setEditHeadSearch(fam.headName);
                            setEditFamilyAction('link-existing');
                            setShowEditHeadDropdown(false);
                            setEditFormData((prev) => ({
                              ...prev,
                              phone: fam.phone || fam.headPatientId?.phone || prev.phone,
                              houseNo: fam.houseNo || fam.headPatientId?.houseNo || prev.houseNo,
                              area: fam.area || fam.headPatientId?.area || fam.society || prev.area,
                            }));
                          }}
                          style={{
                            padding: '7px 10px',
                            borderBottom: '1px solid #F1F5F9',
                            cursor: 'pointer',
                            fontSize: '12px',
                          }}
                        >
                          <strong>{fam.headName}</strong>{' '}
                          <span style={{ color: '#1D4ED8', fontWeight: 700 }}>(FAM-{fam.familyId})</span>
                          {fam.area ? <span style={{ color: '#64748B', fontSize: '11px' }}> • {fam.area}</span> : null}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div style={{ ...styles.modalFooter, justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
                  <button
                    type="button"
                    onClick={() => {
                      setShowEditModal(false);
                      setShowDeleteModal(true);
                    }}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                      padding: '7px 12px',
                      borderRadius: '6px',
                      border: '1px solid #FCA5A5',
                      backgroundColor: '#FEF2F2',
                      color: '#DC2626',
                      fontSize: '12.5px',
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
                    title="Permanently delete this patient and all their records"
                  >
                    <Trash2 size={14} />
                    <span>Delete Patient</span>
                  </button>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <button
                      type="button"
                      onClick={() => setShowEditModal(false)}
                      style={styles.modalCancelBtn}
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={editSaving}
                      style={styles.modalSubmitBtn}
                    >
                      {editSaving ? 'Updating...' : 'Save Changes'}
                    </button>
                  </div>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* MODAL 2: DELETE PATIENT CONFIRMATION */}
        {showDeleteModal && (
          <div style={styles.modalOverlay} onClick={() => !deletingPatient && setShowDeleteModal(false)}>
            <div
              style={{
                ...styles.modalCard,
                maxWidth: '450px',
                borderRadius: '12px',
                border: '1px solid #FECACA',
                boxShadow: '0 20px 35px -10px rgba(15, 23, 42, 0.25)',
              }}
              onClick={(e) => e.stopPropagation()}
            >
              <div
                style={{
                  ...styles.modalHeader,
                  padding: '13px 18px',
                  backgroundColor: '#FEF2F2',
                  borderBottom: '1px solid #FECACA',
                }}
              >
                <div style={styles.modalHeaderTitle}>
                  <AlertCircle size={18} color="#DC2626" />
                  <h3 style={{ margin: 0, color: '#991B1B', fontSize: '15px', fontWeight: 800 }}>
                    Confirm Patient Deletion
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setShowDeleteModal(false)}
                  style={styles.closeModalBtn}
                >
                  <X size={16} />
                </button>
              </div>

              <div style={{ padding: '18px 20px', fontSize: '13.5px', color: '#0F172A', lineHeight: 1.5 }}>
                <p style={{ margin: 0, fontWeight: 600 }}>
                  Delete patient <strong style={{ fontWeight: 800 }}>{currentPatient?.name}</strong>{' '}
                  <span style={{ color: '#475569' }}>({currentPatient?.patientId})</span>?
                </p>
                <p style={{ margin: '8px 0 0 0', fontSize: '12px', color: '#64748B', fontWeight: 500 }}>
                  This removes the patient profile and all associated visits. Family dues will recalculate automatically.
                </p>
              </div>

              <div
                style={{
                  ...styles.modalFooter,
                  marginTop: 0,
                  padding: '12px 20px',
                  backgroundColor: '#F8FAFC',
                  borderTop: '1px solid #E2E8F0',
                  gap: '10px',
                }}
              >
                <button
                  type="button"
                  onClick={() => setShowDeleteModal(false)}
                  style={{
                    ...styles.modalCancelBtn,
                    height: '34px',
                    padding: '0 16px',
                    fontSize: '12.5px',
                    fontWeight: 700,
                    borderRadius: '6px',
                  }}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleDeletePatient}
                  disabled={deletingPatient}
                  style={{
                    ...styles.dangerConfirmBtn,
                    height: '34px',
                    padding: '0 18px',
                    fontSize: '12.5px',
                    fontWeight: 700,
                    borderRadius: '6px',
                    backgroundColor: '#DC2626',
                  }}
                >
                  {deletingPatient ? 'Deleting...' : 'Confirm Delete'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* MODAL: SELECT PRESCRIPTION PRINT LANGUAGE (GUJARATI, HINDI, ENGLISH) */}
        {showLanguageModal && (
          <div style={styles.modalOverlay} onClick={() => setShowLanguageModal(false)}>
            <div
              style={{
                backgroundColor: '#FFFFFF',
                borderRadius: '12px',
                boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.35)',
                width: '92%',
                maxWidth: '460px',
                overflow: 'hidden',
                animation: 'modalSlideDown 0.18s ease-out',
              }}
              onClick={(e) => e.stopPropagation()}
            >
              {/* Header */}
              <div
                style={{
                  padding: '14px 18px',
                  backgroundColor: '#F0FDF4',
                  borderBottom: '1.5px solid #BBF7D0',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '9px' }}>
                  <Languages size={20} color="#15803D" />
                  <div>
                    <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 800, color: '#166534' }}>
                      Select Prescription Language
                    </h3>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowLanguageModal(false)}
                  style={styles.closeModalBtn}
                  title="Cancel (Esc)"
                >
                  <X size={16} />
                </button>
              </div>

              {/* Language Choice Cards with Keyboard Navigation */}
              <div style={{ padding: '16px 18px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                {PRINT_LANGUAGES.map((lang, idx) => {
                  const isCurrent = printLanguage === lang.key;
                  const isHighlighted = idx === languageHighlightIndex;

                  return (
                    <button
                      key={lang.key}
                      type="button"
                      onClick={() => triggerPrintInLanguage(lang.key, true)}
                      onMouseEnter={() => {
                        setLanguageHighlightIndex(idx);
                        languageHighlightIndexRef.current = idx;
                      }}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        padding: '12px 16px',
                        backgroundColor: isHighlighted ? '#FFFFFF' : lang.bg,
                        border: isHighlighted
                          ? `2.5px solid ${lang.color}`
                          : isCurrent
                            ? `2px solid ${lang.color}`
                            : `1.5px solid ${lang.border}`,
                        borderRadius: '8px',
                        cursor: 'pointer',
                        transition: 'all 0.12s ease',
                        textAlign: 'left',
                        boxShadow: isHighlighted ? '0 6px 18px rgba(0,0,0,0.12)' : 'none',
                        transform: isHighlighted ? 'translateY(-2px)' : 'none',
                        outline: isHighlighted ? `2px solid ${lang.color}40` : 'none',
                        position: 'relative',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
                        <span
                          style={{
                            fontSize: '15px',
                            fontWeight: 900,
                            color: '#0F172A',
                            letterSpacing: '0.5px',
                            fontFamily: 'monospace',
                            width: '28px',
                            textAlign: 'center',
                          }}
                        >
                          {lang.code}
                        </span>
                        <div>
                          <div style={{ fontWeight: 800, fontSize: '14px', color: lang.color, display: 'flex', alignItems: 'center', gap: 6 }}>
                            <span>{lang.title}</span>
                            {isCurrent && (
                              <span style={{ fontSize: '10px', backgroundColor: lang.color, color: '#FFFFFF', padding: '1px 6px', borderRadius: 4, fontWeight: 700 }}>
                                Default
                              </span>
                            )}
                          </div>
                          <div style={{ fontSize: '11px', color: '#64748B', marginTop: '2px' }}>
                            {lang.sub}
                          </div>
                        </div>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        {isHighlighted && (
                          <span
                            style={{
                              fontSize: '11px',
                              fontWeight: 700,
                              color: lang.color,
                              backgroundColor: lang.bg,
                              border: `1px solid ${lang.border}`,
                              padding: '2px 8px',
                              borderRadius: '4px',
                              display: 'flex',
                              alignItems: 'center',
                              gap: '4px',
                            }}
                          >

                          </span>
                        )}
                        <Printer size={18} color={lang.color} />
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Bottom Footer with Preview Option & Key Hints */}
              <div
                style={{
                  padding: '12px 18px',
                  backgroundColor: '#F8FAFC',
                  borderTop: '1px solid #E2E8F0',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                }}
              >
                <button
                  type="button"
                  onClick={() => {
                    const targetLang = PRINT_LANGUAGES[languageHighlightIndex]?.key || printLanguage || 'gu';
                    triggerPrintInLanguage(targetLang, false);
                  }}
                  style={{
                    background: 'none',
                    border: 'none',
                    color: '#2563EB',
                    fontSize: '12px',
                    fontWeight: 700,
                    cursor: 'pointer',
                    textDecoration: 'underline',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 4,
                  }}
                >
                  <Eye size={13} style={{ marginRight: 4 }} />
                  <span>Preview On Screen First</span>
                </button>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ fontSize: '11px', color: '#64748B' }}>
                    <kbd style={{ padding: '1px 5px', backgroundColor: '#FFFFFF', border: '1px solid #CBD5E1', borderRadius: '3px', fontWeight: 700 }}>1</kbd> Guj &bull; <kbd style={{ padding: '1px 5px', backgroundColor: '#FFFFFF', border: '1px solid #CBD5E1', borderRadius: '3px', fontWeight: 700 }}>2</kbd> Hin &bull; <kbd style={{ padding: '1px 5px', backgroundColor: '#FFFFFF', border: '1px solid #CBD5E1', borderRadius: '3px', fontWeight: 700 }}>3</kbd> Eng
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowLanguageModal(false)}
                    style={{
                      padding: '6px 14px',
                      backgroundColor: '#FFFFFF',
                      border: '1px solid #CBD5E1',
                      borderRadius: '6px',
                      fontSize: '12px',
                      fontWeight: 600,
                      color: '#475569',
                      cursor: 'pointer',
                    }}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* MODAL 3: PRINTABLE PRESCRIPTION PREVIEW (CLEAN LETTERHEAD MODE WITH LANGUAGE & DIETARY SUPPORT) */}
        {showPrintModal && printVisit && (() => {
          const t = RX_TRANSLATIONS[printLanguage] || RX_TRANSLATIONS.en;
          const formattedDate = formatRxDate(printVisit.visitDate);
          const visitTime = printVisit.createdAt
            ? new Date(printVisit.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true })
            : '';
          const dateTimeDisplay = visitTime ? `${formattedDate}  ${visitTime}` : formattedDate;
          const validTreatments = Array.isArray(printVisit.treatments)
            ? printVisit.treatments.filter((tr) => tr && tr.item && String(tr.item).trim())
            : [];
          const hasTreatments = validTreatments.length > 0;
          const dietaryItems = (printDietary || '')
            .split(/\r?\n/)
            .map((item) => item.trim())
            .filter(Boolean);

          return (
            <div style={styles.modalOverlay} onClick={() => setShowPrintModal(false)}>
              <div style={styles.printModalCard} onClick={(e) => e.stopPropagation()}>
                {/* MODAL TOP HEADER (NON-PRINTABLE) */}
                <div style={styles.printModalHeader} className="no-print">
                  <div style={styles.printClinicBadge}>
                    <Printer size={16} color="var(--primary)" />
                    <span>Prescription Print Center</span>
                  </div>
                  <div style={styles.printActionButtons}>
                    <button
                      type="button"
                      onClick={() => window.print()}
                      style={styles.printTriggerBtn}
                      title="Click or press Ctrl+P to Print Prescription"
                    >
                      <Printer size={14} />
                      <span>Print Prescription</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowPrintModal(false)}
                      style={styles.closeModalBtn}
                      title="Close (Esc)"
                    >
                      <X size={16} />
                    </button>
                  </div>
                </div>

                {/* CONTROLS BAR: LANGUAGE SELECTION, STATIONERY MODE & DIETARY SUGGESTIONS (NON-PRINTABLE) */}
                <div style={styles.printControlPanel} className="no-print">
                  {/* 1. Language Preference & Stationery Mode Selector */}
                  <div style={styles.printOptionRow}>
                    <div style={styles.printOptionLabelCol}>
                      <Languages size={15} color="var(--primary)" />
                      <span style={styles.printOptionHeading}>Prescription Language:</span>
                    </div>
                    <div style={styles.langPillsGroup}>
                      {[
                        { key: 'en', label: 'English' },
                        { key: 'hi', label: 'हिंदी (Hindi)' },
                        { key: 'gu', label: 'ગુજરાતી (Gujarati)' },
                      ].map((lang) => {
                        const isActive = printLanguage === lang.key;
                        return (
                          <button
                            key={lang.key}
                            type="button"
                            onClick={() => setPrintLanguage(lang.key)}
                            style={{
                              ...styles.langPillBtn,
                              backgroundColor: isActive ? 'var(--primary)' : 'var(--surface)',
                              color: isActive ? '#FFFFFF' : 'var(--text)',
                              borderColor: isActive ? 'var(--primary-dark)' : 'var(--border)',
                              fontWeight: isActive ? 700 : 500,
                              boxShadow: isActive ? '0 2px 6px rgba(20, 107, 92, 0.25)' : 'none',
                            }}
                          >
                            <span>{lang.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* 2. Letterpad Paper Print Mode Selector */}
                  <div style={styles.printOptionRow}>
                    <div style={styles.printOptionLabelCol}>
                      <Printer size={15} color="var(--primary)" />
                      <span style={styles.printOptionHeading}>Print Stationery Mode:</span>
                    </div>
                    <div style={styles.langPillsGroup}>
                      <button
                        type="button"
                        onClick={() => handlePrintModeChange('padOnly')}
                        style={{
                          ...styles.langPillBtn,
                          backgroundColor: printMode === 'padOnly' ? 'var(--primary)' : 'var(--surface)',
                          color: printMode === 'padOnly' ? '#FFFFFF' : 'var(--text)',
                          borderColor: printMode === 'padOnly' ? 'var(--primary-dark)' : 'var(--border)',
                          fontWeight: printMode === 'padOnly' ? 700 : 500,
                        }}
                        title="Default: Hides printed letterhead graphics so you can feed your physical clinic letterpad into the printer"
                      >
                        <Printer size={14} style={{ marginRight: 5, verticalAlign: 'middle' }} />
                        <span>Pre-Printed Letterpad (Default - Only Prints Rx & Advice)</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handlePrintModeChange('full')}
                        style={{
                          ...styles.langPillBtn,
                          backgroundColor: printMode === 'full' ? 'var(--primary)' : 'var(--surface)',
                          color: printMode === 'full' ? '#FFFFFF' : 'var(--text)',
                          borderColor: printMode === 'full' ? 'var(--primary-dark)' : 'var(--border)',
                          fontWeight: printMode === 'full' ? 700 : 500,
                        }}
                        title="Prints full Dr. Chirag Paghdal letterhead with address, Caduceus watermark & medical store footer"
                      >
                        <FileText size={14} style={{ marginRight: 5, verticalAlign: 'middle' }} />
                        <span>Full Letterhead (Plain Paper / PDF)</span>
                      </button>
                    </div>
                  </div>

                  {/* 3. Dietary Suggestions Selection from Master Data */}
                  <div style={styles.dietaryControlBox}>
                    <div style={styles.dietaryControlHeader}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <UtensilsCrossed size={14} color="var(--primary)" />
                        <span style={styles.printOptionHeading}>Dietary Advice & Lifestyle (From Master Data):</span>
                      </div>
                      {dietaryItems.length > 0 && (
                        <button
                          type="button"
                          onClick={() => handleDietaryInputChange('')}
                          style={styles.clearDietaryBtn}
                        >
                          Clear All
                        </button>
                      )}
                    </div>

                    {/* Autocomplete Input */}
                    <MasterDataInput
                      type="dietary"
                      allowMultiple={true}
                      value={printDietary}
                      onChange={(val) => handleDietaryInputChange(val)}
                      placeholder="Search or enter dietary advice (e.g. Low Salt, Diabetic Diet, Warm Water)..."
                      inputStyle={styles.dietarySearchInput}
                    />

                    {/* Quick Master Data Chips (Loaded from clinic_management_db) */}
                    {masterDietaryList.length > 0 && (
                      <div style={styles.quickChipsWrapper}>
                        {/* <span style={styles.quickChipsLabel}>Click Master Data items to add/remove:</span>
                      <div style={styles.quickChipsRow}>
                        {masterDietaryList.map((d) => {
                          const isSelected = dietaryItems.some(
                            (it) => it.toLowerCase() === d.value.toLowerCase()
                          );
                          return (
                            <button
                              key={d._id || d.value}
                              type="button"
                              onClick={() => handleToggleDietaryChip(d.value)}
                              style={{
                                ...styles.masterDietaryChip,
                                backgroundColor: isSelected ? 'var(--primary)' : 'var(--surface-alt)',
                                color: isSelected ? '#FFFFFF' : 'var(--primary-dark)',
                                borderColor: isSelected ? 'var(--primary-dark)' : 'var(--border)',
                              }}
                              title={d.shortcut ? `Shortcut: ${d.shortcut}` : ''}
                            >
                              <span>{isSelected ? '✓ ' : '+ '}</span>
                              {d.shortcut && <span style={{ opacity: 0.85, marginRight: '4px' }}>[{d.shortcut}]</span>}
                              <span>{d.value}</span>
                            </button>
                          );
                        })}
                      </div> */}
                      </div>
                    )}

                    {/* Active Selected Dietary Items Badges */}
                    {dietaryItems.length > 0 && (
                      <div style={styles.selectedDietaryPillsRow}>
                        <span style={{ fontSize: '10px', fontWeight: 700, color: '#047857' }}>
                          Selected on Prescription:
                        </span>
                        {dietaryItems.map((item, idx) => (
                          <span key={idx} style={styles.activeDietaryTag}>
                            <span>{item}</span>
                            <button
                              type="button"
                              onClick={() => handleToggleDietaryChip(item)}
                              style={styles.removeDietaryTagBtn}
                              title="Remove"
                            >
                              &times;
                            </button>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* <div style={styles.printHelpNotice}>
                  {printMode === 'full' ? (
                    <span>ℹ️ <strong>Full Letterhead Mode</strong>: Prints complete <strong>Dr. Chirag Paghdal</strong> letterpad with watermark, patient details, converted Rx dosage, dietary advice & Harsh Medical footer.</span>
                  ) : (
                    <span><strong>Pre-Printed Pad Mode</strong>: Letterhead graphics are hidden during print so you can insert your <strong>physical printed paper pad</strong> directly into printer!</span>
                  )}
                </div> */}
                </div>

                {/* PRINTABLE PRESCRIPTION PAPER (#printable-rx) */}
                <div
                  style={styles.cleanRxPaper}
                  id="printable-rx"
                  className={printMode === 'padOnly' ? 'pad-only-mode' : 'full-pad-mode'}
                >
                  {/* WATERMARK: CADUCEUS SEAL OF DR. CHIRAG PAGHDAL (DHYEY CLINIC) */}
                  <div
                    className="letterpad-watermark"
                    style={{
                      position: 'absolute',
                      top: '50%',
                      left: '50%',
                      transform: 'translate(-50%, -50%)',
                      pointerEvents: 'none',
                      zIndex: 0,
                      opacity: 0.08,
                      display: printMode === 'padOnly' ? 'none' : 'block',
                    }}
                  >
                    <svg width="270" height="270" viewBox="0 0 300 300">
                      <defs>
                        <path id="watermarkTopArc" d="M 45,150 A 105,105 0 0,1 255,150" fill="none" />
                        <path id="watermarkBottomArc" d="M 255,150 A 105,105 0 0,1 45,150" fill="none" />
                      </defs>
                      <circle cx="150" cy="150" r="138" fill="none" stroke="#0B63AC" strokeWidth="2.5" />
                      <circle cx="150" cy="150" r="128" fill="none" stroke="#0B63AC" strokeWidth="1" strokeDasharray="4 3" />
                      <circle cx="150" cy="150" r="86" fill="none" stroke="#0B63AC" strokeWidth="1.5" />
                      <text fill="#0B63AC" fontSize="13" fontWeight="900" letterSpacing="3.5" textAnchor="middle">
                        <textPath href="#watermarkTopArc" startOffset="50%">
                          DR. CHIRAG PAGHDAL
                        </textPath>
                      </text>
                      <text fill="#0B63AC" fontSize="12" fontWeight="800" letterSpacing="4" textAnchor="middle">
                        <textPath href="#watermarkBottomArc" startOffset="50%">
                          â˜… DHYEY CLINIC â˜…
                        </textPath>
                      </text>
                      <g transform="translate(150, 150) scale(0.9) translate(-50, -60)" stroke="#0B63AC" fill="none" strokeLinecap="round" strokeLinejoin="round">
                        <line x1="50" y1="15" x2="50" y2="105" strokeWidth="3" />
                        <circle cx="50" cy="12" r="4.5" fill="#0B63AC" />
                        <polygon points="50,110 47,104 53,104" fill="#0B63AC" />
                        <path d="M 50,25 C 32,15 15,18 8,28 C 18,32 30,34 50,38" fill="none" strokeWidth="2.2" />
                        <path d="M 50,25 C 68,15 85,18 92,28 C 82,32 70,34 50,38" fill="none" strokeWidth="2.2" />
                        <path d="M 50,32 C 36,25 22,27 16,35 C 25,38 36,40 50,44" fill="none" strokeWidth="1.8" />
                        <path d="M 50,32 C 64,25 78,27 84,35 C 75,38 64,40 50,44" fill="none" strokeWidth="1.8" />
                        <path d="M 50,42 C 30,48 28,62 50,68 C 72,74 70,88 50,96" strokeWidth="2.2" />
                        <path d="M 50,42 C 70,48 72,62 50,68 C 28,74 30,88 50,96" strokeWidth="2.2" />
                        <circle cx="43" cy="40" r="2" fill="#0B63AC" />
                        <circle cx="57" cy="40" r="2" fill="#0B63AC" />
                      </g>
                    </svg>
                  </div>

                  {/* 1. DOCTOR'S LETTERPAD HEADER (MATCHING AUTHENTIC CLINIC PRESCRIPTION) */}
                  <div
                    className="letterpad-preprinted-header"
                    style={{
                      position: 'relative',
                      zIndex: 1,
                      display: printMode === 'padOnly' ? 'none' : 'block',
                      marginBottom: '4px',
                    }}
                  >
                    <div style={styles.letterpadTopRow}>
                      <div>
                        <div className="letterpadDocName" style={styles.letterpadDocName}>
                          {doctor?.name || 'Dr. Chirag Paghdal'}
                          <span className="letterpadDocDegree" style={styles.letterpadDocDegree}> ({doctor?.degree || 'B.H.M.S.'})</span>
                        </div>
                        <div className="letterpadDocSpecialty" style={styles.letterpadDocSpecialty}>
                          {doctor?.specialization?.includes('B.H.M.S') ? 'FAMILY PHYSICIAN' : (doctor?.specialization || 'FAMILY PHYSICIAN')}
                        </div>
                      </div>

                      <div style={styles.letterpadRightContact}>
                        <div className="letterpadContactLine" style={styles.letterpadContactLine}>
                          <span>Mo.: </span>
                          <strong>{doctor?.phone || '98793 80508'}</strong>
                        </div>
                        <div className="letterpadContactLine" style={styles.letterpadContactLine}>
                          <span>Reg. No. </span>
                          <strong>{doctor?.regNo || 'G-9035'}</strong>
                        </div>
                      </div>
                    </div>

                    {/* Sleek Grey Clinic Address Banner */}
                    <div className="letterpadAddressBar" style={styles.letterpadAddressBar}>
                      {doctor?.clinicName || 'Dhyey Clinic & Nursing Home'} : {doctor?.address || 'Shop No. 1, Mahavir Heights, New Kosad Road, Amroli, Surat.'}
                    </div>

                    {/* Subheader: FOR, _________________ DATE : ______________ */}
                    <div className="letterpadForDateRow" style={styles.letterpadForDateRow}>
                      <span style={{ fontWeight: 800, fontSize: '13px', color: '#000000' }}>FOR,</span>
                      <span style={{ fontWeight: 800, fontSize: '13px', color: '#000000' }}>DATE :</span>
                    </div>
                  </div>

                  {/* 2. PATIENT INFO BLOCK (ALWAYS ENGLISH) */}
                  {(() => {
                    const rxPatient = printVisit.patient || currentPatient || {};
                    const resolvedAge =
                      calculateContinuousAge(
                        rxPatient.age || printVisit.age,
                        rxPatient.ageRecordedAt || rxPatient.createdAt || rxPatient.updatedAt || printVisit.ageRecordedAt,
                        rxPatient.dob || printVisit.dob || patientDob,
                        printVisit.visitDate || visitForm.visitDate || null
                      ) ||
                      rxPatient.age ||
                      printVisit.age ||
                      '—';
                    const resolvedPhone = rxPatient.phone || printVisit.phone || '-';

                    return (
                      <div className="photoPatientInfoBlock" style={styles.photoPatientInfoBlock}>
                        <div style={styles.photoPatientInfoRow}>
                          <div style={styles.photoPatientColLeft}>
                            <span style={styles.photoPatientLabel}>Patient:</span>{' '}
                            <span style={styles.photoPatientValueBold}>
                              {printVisit.patientName || rxPatient.name || '—'}
                            </span>
                          </div>
                          <div style={styles.photoPatientColRight}>
                            <span style={styles.photoPatientLabel}>Date:</span>{' '}
                            <span style={styles.photoPatientValue}>
                              {(() => {
                                let dPart = '';
                                const rawDate = printVisit.visitDate;
                                if (rawDate && rawDate.includes('-')) {
                                  const p = rawDate.split('-');
                                  if (p.length === 3 && p[0].length === 4) {
                                    dPart = `${p[2]}-${p[1]}-${p[0]}`;
                                  } else {
                                    dPart = rawDate;
                                  }
                                } else {
                                  const now = new Date();
                                  const pad = (n) => String(n).padStart(2, '0');
                                  dPart = `${pad(now.getDate())}-${pad(now.getMonth() + 1)}-${now.getFullYear()}`;
                                }
                                let tPart = '';
                                if (printVisit.createdAt) {
                                  try {
                                    tPart = new Date(printVisit.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true });
                                  } catch (e) { }
                                }
                                if (!tPart) {
                                  tPart = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true });
                                }
                                return `${dPart}, ${tPart}`;
                              })()}
                            </span>
                          </div>
                        </div>

                        <div style={styles.photoPatientInfoRow}>
                          <div style={styles.photoPatientColLeft}>
                            <span style={styles.photoPatientLabel}>Age:</span>{' '}
                            <span style={styles.photoPatientValue}>{resolvedAge}</span>
                          </div>
                          <div style={styles.photoPatientColRight}>
                            <span style={styles.photoPatientLabel}>B.P.:</span>{' '}
                            <span style={styles.photoPatientValue}>
                              {printVisit.bp ? printVisit.bp : '-'}
                            </span>
                          </div>
                        </div>

                        <div style={styles.photoPatientInfoRow}>
                          <div style={styles.photoPatientColLeft}>
                            <span style={styles.photoPatientLabel}>Mobile:</span>{' '}
                            <span style={styles.photoPatientValue}>{resolvedPhone}</span>
                          </div>
                          <div style={styles.photoPatientColRight}>
                            <span style={styles.photoPatientLabel}>Sugar:</span>{' '}
                            <span style={styles.photoPatientValue}>
                              {printVisit.sugar ? printVisit.sugar : '-'}
                            </span>
                          </div>
                        </div>
                      </div>
                    );
                  })()}

                  {/* Solid horizontal line across page */}
                  <div style={styles.photoBlackDivider} />

                  {/* 3. ℞ SYMBOL & PRESCRIPTION TABLE */}
                  <div style={styles.photoRxRow}>
                    <span style={styles.photoRxSymbol}>&#8478;</span>
                  </div>

                  <table className="photoRxTable" style={styles.photoRxTable}>
                    <thead>
                      <tr>
                        <th style={{ ...styles.photoRxTh, width: '32%', textAlign: 'left', paddingRight: '4px' }}>{t.colMedicine || 'Medicine Name'}</th>
                        <th style={{ ...styles.photoRxTh, width: '9%', textAlign: 'center', paddingLeft: '2px', paddingRight: '4px' }}>{t.colQty || 'Qty'}</th>
                        <th style={{ ...styles.photoRxTh, width: '33%', textAlign: 'center' }}>{t.colDose || 'Dose'}</th>
                        <th style={{ ...styles.photoRxTh, width: '26%', textAlign: 'left', paddingLeft: '8px' }}>{t.colInstruction || 'Instruction'}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {printVisit.prescriptions && printVisit.prescriptions.length > 0 ? (
                        printVisit.prescriptions.map((rx, idx) => {
                          const isSos = rx.timing === 'SOS';
                          const hasDosageNumbers =
                            (rx.morning && rx.morning !== '0') ||
                            (rx.noon && rx.noon !== '0') ||
                            (rx.evening && rx.evening !== '0') ||
                            (rx.night && rx.night !== '0');

                          // Multilingual instruction text
                          let instructionText = '-';
                          if (isSos) {
                            instructionText = rx.sosInstruction?.trim() || '-';
                          } else if (rx.timing === 'BF') {
                            instructionText = t.beforeFood || 'Before Food';
                          } else if (rx.timing === 'AF') {
                            instructionText = t.afterFood || 'After Food';
                          }

                          return (
                            <tr key={idx} style={styles.photoRxTr}>
                              {/* 1. Medicine Name */}
                              <td style={styles.photoRxTdMedName}>
                                {rx.medicine}
                              </td>

                              {/* 2. Qty */}
                              <td style={styles.photoRxTdQty}>
                                {rx.qty || '-'}
                              </td>

                              {/* 3. Dose (4-column mini-grid or dash) */}
                              <td style={styles.photoRxTdDose}>
                                {!hasDosageNumbers ? (
                                  <span style={styles.photoDashText}>-</span>
                                ) : (
                                  <table className="photoDoseMiniTable" style={styles.photoDoseMiniTable}>
                                    <thead>
                                      <tr>
                                        <th className="photoDoseMiniTh" style={styles.photoDoseMiniTh}>{t.morning || 'M'}</th>
                                        <th className="photoDoseMiniTh" style={styles.photoDoseMiniTh}>{t.noon || 'N'}</th>
                                        <th className="photoDoseMiniTh" style={styles.photoDoseMiniTh}>{t.evening || 'E'}</th>
                                        <th className="photoDoseMiniTh" style={{ ...styles.photoDoseMiniTh, borderRight: 'none' }}>{t.night || 'Nt'}</th>
                                      </tr>
                                    </thead>
                                    <tbody>
                                      <tr>
                                        <td className="photoDoseMiniTd" style={styles.photoDoseMiniTd}>
                                          {rx.morning && rx.morning !== '0' ? rx.morning : ''}
                                        </td>
                                        <td className="photoDoseMiniTd" style={styles.photoDoseMiniTd}>
                                          {rx.noon && rx.noon !== '0' ? rx.noon : ''}
                                        </td>
                                        <td className="photoDoseMiniTd" style={styles.photoDoseMiniTd}>
                                          {rx.evening && rx.evening !== '0' ? rx.evening : ''}
                                        </td>
                                        <td className="photoDoseMiniTd" style={{ ...styles.photoDoseMiniTd, borderRight: 'none' }}>
                                          {rx.night && rx.night !== '0' ? rx.night : ''}
                                        </td>
                                      </tr>
                                    </tbody>
                                  </table>
                                )}
                              </td>

                              {/* 4. Instruction */}
                              <td style={styles.photoRxTdInstruction}>
                                {instructionText}
                              </td>
                            </tr>
                          );
                        })
                      ) : (
                        <tr>
                          <td colSpan={4} style={{ textAlign: 'center', padding: '16px', color: '#64748B', fontStyle: 'italic' }}>
                            No prescription medicines recorded
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>

                  {/* 4. ADVICE BOX (સૂચન / પરહેજ (ADVICE)) - ONLY IF GIVEN */}
                  {Boolean(printDietary && printDietary.trim()) && (
                    <div className="photoAdviceBox" style={styles.photoAdviceBox}>
                      <span style={styles.photoAdviceTitle}>
                        {t.adviceTitle || 'સૂચન / પરહેજ (ADVICE):'}{' '}
                      </span>
                      <span style={styles.photoAdviceText}>
                        {printDietary.trim()}
                      </span>
                    </div>
                  )}

                  {/* Separator line above footer */}
                  <div
                    className="photoFooterDivider"
                    style={{
                      ...styles.photoFooterDivider,
                      display: printMode === 'padOnly' ? 'none' : 'block',
                    }}
                  />

                  {/* 5. PHARMACY FOOTER: + Harsh Medical & General Stores + */}
                  <div
                    className="letterpad-preprinted-footer photoPharmacyBar"
                    style={{
                      ...styles.photoPharmacyBar,
                      display: printMode === 'padOnly' ? 'none' : 'flex',
                    }}
                  >
                    <span style={styles.photoPharmacyPlus}>+</span>
                    <span style={styles.photoPharmacyText}>
                      {doctor?.medicalStore || 'Harsh Medical & General Stores'}
                    </span>
                    <span style={styles.photoPharmacyPlus}>+</span>
                  </div>
                </div>

                {/* MODAL BOTTOM ACTION BAR (NON-PRINTABLE) */}
                <div style={{ ...styles.printModalFooter, justifyContent: 'flex-end' }} className="no-print">
                  <div style={{ display: 'flex', gap: '8px' }}>
                    <button
                      type="button"
                      onClick={() => setShowPrintModal(false)}
                      style={styles.printFooterCloseBtn}
                    >
                      Close
                    </button>
                    <button
                      type="button"
                      onClick={() => window.print()}
                      style={styles.printTriggerBtn}
                    >
                      <Printer size={14} />
                      <span>Print Prescription</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          );
        })()}
        {/* MODAL 4: INVESTIGATION & LAB REPORT FORM */}
        <InvestigationReportModal
          isOpen={showAddReportModal}
          onClose={() => setShowAddReportModal(false)}
          patient={currentPatient}
          doctor={{ name: doctor?.name || 'Dr. Chirag Paghdal' }}
          initialReport={attachedReport}
          onReportSaved={(reportData) => {
            setAttachedReport(reportData);
            attachedReportRef.current = reportData;
            showToast('✓ Diagnostic Lab Report saved & attached to current case!');
          }}
        />

        {/* MODAL 5: VIEWING PAST CASE'S ATTACHED LAB REPORT */}
        {viewingPastReport && (
          <InvestigationReportModal
            isOpen={!!viewingPastReport}
            onClose={() => setViewingPastReport(null)}
            patient={currentPatient}
            doctor={{ name: viewingPastReport.doctorName || 'Dr. Chirag Paghdal' }}
            initialReport={viewingPastReport}
            onReportSaved={() => {
              setViewingPastReport(null);
              showToast('✓ Attached Lab Report updated!');
              if (currentPatient?.patientId) {
                loadPatientVisits(currentPatient.patientId);
              }
            }}
          />
        )}

        {/* MODAL 6: TOTAL DUE BREAKDOWN MODAL */}
        {showTotalDueModal && (
          <div style={styles.modalOverlay}>
            <div style={styles.dueModalCard}>
              {/* Header */}
              <div style={styles.dueModalHeader}>
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Receipt size={16} color="#B3524A" />
                    <h3 style={styles.dueModalTitle}>Patient Due Breakdown</h3>
                  </div>
                  <p style={styles.dueModalSubtitle}>
                    {currentPatient.name} &bull; PID: {currentPatient.patientId} &bull; Phone: {currentPatient.phone || 'N/A'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowTotalDueModal(false)}
                  style={styles.closeModalBtn}
                >
                  <X size={16} />
                </button>
              </div>

              {/* Summary KPI Cards */}
              <div style={styles.dueModalStatsRow}>
                <div style={styles.dueKpiCard}>
                  <span style={styles.dueKpiLabel}>TOTAL CHARGED</span>
                  <span style={styles.dueKpiValue}>
                    ₹{patientVisits.reduce((acc, v) => acc + (v.charge || 0), 0)}
                  </span>
                </div>
                <div style={styles.dueKpiCard}>
                  <span style={styles.dueKpiLabel}>TOTAL RECEIVED</span>
                  <span style={{ ...styles.dueKpiValue, color: '#16A34A' }}>
                    ₹{patientVisits.reduce((acc, v) => acc + (v.received || 0), 0)}
                  </span>
                </div>
                <div
                  style={{
                    ...styles.dueKpiCard,
                    borderColor: (currentPatient.totalDue || 0) > 0 ? '#FECACA' : '#BBF7D0',
                    backgroundColor: (currentPatient.totalDue || 0) > 0 ? '#FEF2F2' : '#F0FDF4',
                  }}
                >
                  <span
                    style={{
                      ...styles.dueKpiLabel,
                      color: (currentPatient.totalDue || 0) > 0 ? '#DC2626' : '#16A34A',
                    }}
                  >
                    OUTSTANDING DUE
                  </span>
                  <span
                    style={{
                      ...styles.dueKpiValue,
                      color: (currentPatient.totalDue || 0) > 0 ? '#DC2626' : '#16A34A',
                    }}
                  >
                    ₹{currentPatient.totalDue || 0}
                  </span>
                </div>
              </div>

              {/* Filter Tabs */}
              <div style={styles.dueFilterRow}>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    type="button"
                    onClick={() => setTotalDueFilter('all')}
                    style={{
                      ...styles.dueFilterBtn,
                      backgroundColor: totalDueFilter === 'all' ? '#146B5C' : '#F1F5F9',
                      color: totalDueFilter === 'all' ? '#FFFFFF' : '#475569',
                    }}
                  >
                    All Visits ({patientVisits.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setTotalDueFilter('dueOnly')}
                    style={{
                      ...styles.dueFilterBtn,
                      backgroundColor: totalDueFilter === 'dueOnly' ? '#DC2626' : '#F1F5F9',
                      color: totalDueFilter === 'dueOnly' ? '#FFFFFF' : '#475569',
                    }}
                  >
                    Visits with Due ({patientVisits.filter((v) => (v.due || 0) > 0).length})
                  </button>
                </div>
                <span style={{ fontSize: 11, color: '#64748B' }}>
                  Showing {totalDueFilter === 'dueOnly' ? patientVisits.filter((v) => (v.due || 0) > 0).length : patientVisits.length} record(s)
                </span>
              </div>

              {/* Table of Visits */}
              <div style={styles.dueTableWrap}>
                {patientVisits.filter((v) => totalDueFilter === 'all' || (v.due || 0) > 0).length === 0 ? (
                  <div style={styles.dueEmptyBox}>
                    <CheckCircle size={24} color="#16A34A" />
                    <p style={{ margin: 0, fontWeight: 600, color: '#166534', fontSize: 12 }}>
                      {totalDueFilter === 'dueOnly'
                        ? 'No pending dues! All past visits for this patient are fully settled.'
                        : 'No visits recorded for this patient yet.'}
                    </p>
                  </div>
                ) : (
                  <table style={styles.dueTable}>
                    <thead>
                      <tr style={styles.dueTableHeadTr}>
                        <th style={styles.dueTh}>DATE</th>
                        <th style={styles.dueTh}>COMPLAINT / RX</th>
                        <th style={{ ...styles.dueTh, textAlign: 'right' }}>CHARGE</th>
                        <th style={{ ...styles.dueTh, textAlign: 'right' }}>PAID</th>
                        <th style={{ ...styles.dueTh, textAlign: 'right' }}>DUE</th>
                        <th style={{ ...styles.dueTh, textAlign: 'center' }}>STATUS</th>
                        <th style={{ ...styles.dueTh, textAlign: 'center' }}>ACTION</th>
                      </tr>
                    </thead>
                    <tbody>
                      {patientVisits
                        .filter((v) => totalDueFilter === 'all' || (v.due || 0) > 0)
                        .map((v) => {
                          const isDue = (v.due || 0) > 0;
                          return (
                            <tr
                              key={v._id}
                              style={{
                                ...styles.dueTableTr,
                                backgroundColor: isDue ? '#FFFBFB' : '#FFFFFF',
                              }}
                            >
                              <td style={styles.dueTd}>
                                <strong>
                                  {new Date(v.visitDate).toLocaleDateString('en-GB', {
                                    day: '2-digit',
                                    month: 'short',
                                    year: 'numeric',
                                  })}
                                </strong>
                              </td>
                              <td style={styles.dueTd}>
                                <div style={{ fontSize: 11, color: '#0F172A', fontWeight: 600 }}>
                                  {v.complaint || 'General Consultation'}
                                </div>
                                {v.prescriptions?.length > 0 && (
                                  <div style={{ fontSize: 10, color: '#64748B' }}>
                                    {v.prescriptions.map((p) => p.medicine).slice(0, 2).join(', ')}
                                    {v.prescriptions.length > 2 ? ` +${v.prescriptions.length - 2} more` : ''}
                                  </div>
                                )}
                              </td>
                              <td style={{ ...styles.dueTd, textAlign: 'right', fontWeight: 600 }}>
                                ₹{v.charge || 0}
                              </td>
                              <td style={{ ...styles.dueTd, textAlign: 'right', color: '#16A34A', fontWeight: 600 }}>
                                ₹{v.received || 0}
                              </td>
                              <td style={{ ...styles.dueTd, textAlign: 'right', color: isDue ? '#DC2626' : '#16A34A', fontWeight: 700 }}>
                                ₹{v.due || 0}
                              </td>
                              <td style={{ ...styles.dueTd, textAlign: 'center' }}>
                                <span
                                  style={{
                                    ...styles.dueStatusBadge,
                                    backgroundColor: isDue ? '#FEF2F2' : '#F0FDF4',
                                    borderColor: isDue ? '#FECACA' : '#BBF7D0',
                                    color: isDue ? '#DC2626' : '#16A34A',
                                  }}
                                >
                                  {isDue ? `Pending: ₹${v.due}` : '✓ Settled'}
                                </span>
                              </td>
                              <td style={{ ...styles.dueTd, textAlign: 'center' }}>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setShowTotalDueModal(false);
                                    handleStartEditVisit(v);
                                  }}
                                  style={styles.dueActionBtn}
                                  title="Open case to update charges or payment"
                                >
                                  <Edit3 size={11} />
                                  <span>Edit Case</span>
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                    </tbody>
                  </table>
                )}
              </div>

              {/* Footer */}
              <div style={styles.dueModalFooter}>
                <div style={{ fontSize: 11, color: '#64748B' }}>
                  * Click <strong>Edit Case</strong> to record payments or adjust charges on any visit.
                </div>
                <button
                  type="button"
                  onClick={() => setShowTotalDueModal(false)}
                  style={styles.modalCancelBtn}
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        )}

        {/* MODAL 7: FAMILY DUE BREAKDOWN MODAL */}
        {showFamilyDueModal && (
          <div style={styles.modalOverlay}>
            <div style={styles.dueModalCard}>
              {/* Header */}
              <div style={styles.dueModalHeader}>
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Users size={16} color="#B3524A" />
                    <h3 style={styles.dueModalTitle}>Family Due Details</h3>
                  </div>
                  <p style={styles.dueModalSubtitle}>
                    Family Head: <strong>{familyData?.family?.headName || currentPatient.family?.headName || currentPatient.name}</strong> &bull; FAM-{currentPatient.familyId} &bull; Area: {familyData?.family?.area || currentPatient.area || 'N/A'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowFamilyDueModal(false)}
                  style={styles.closeModalBtn}
                >
                  <X size={16} />
                </button>
              </div>

              {loadingFamilyDue ? (
                <div style={{ padding: '36px', textAlign: 'center', color: '#64748B', fontSize: 12 }}>
                  Loading family members and dues breakdown...
                </div>
              ) : (
                <>
                  {/* Summary KPI Cards */}
                  <div style={styles.dueModalStatsRow}>
                    <div
                      style={{
                        ...styles.dueKpiCard,
                        borderColor: (currentPatient.family?.familyDue || familyData?.family?.familyDue || 0) > 0 ? '#FECACA' : '#BBF7D0',
                        backgroundColor: (currentPatient.family?.familyDue || familyData?.family?.familyDue || 0) > 0 ? '#FEF2F2' : '#F0FDF4',
                      }}
                    >
                      <span
                        style={{
                          ...styles.dueKpiLabel,
                          color: (currentPatient.family?.familyDue || familyData?.family?.familyDue || 0) > 0 ? '#DC2626' : '#16A34A',
                        }}
                      >
                        TOTAL FAMILY DUE
                      </span>
                      <span
                        style={{
                          ...styles.dueKpiValue,
                          color: (currentPatient.family?.familyDue || familyData?.family?.familyDue || 0) > 0 ? '#DC2626' : '#16A34A',
                        }}
                      >
                        ₹{currentPatient.family?.familyDue || familyData?.family?.familyDue || 0}
                      </span>
                    </div>
                    <div style={styles.dueKpiCard}>
                      <span style={styles.dueKpiLabel}>TOTAL MEMBERS</span>
                      <span style={styles.dueKpiValue}>
                        {familyData?.members?.length || 1} Member(s)
                      </span>
                    </div>
                    <div style={styles.dueKpiCard}>
                      <span style={styles.dueKpiLabel}>MEMBERS WITH DUE</span>
                      <span
                        style={{
                          ...styles.dueKpiValue,
                          color: (familyData?.members?.filter((m) => (m.totalDue || 0) > 0).length || 0) > 0 ? '#DC2626' : '#16A34A',
                        }}
                      >
                        {familyData?.members?.filter((m) => (m.totalDue || 0) > 0).length || 0} Member(s)
                      </span>
                    </div>
                  </div>

                  {/* Tab Navigation */}
                  <div style={styles.dueFilterRow}>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button
                        type="button"
                        onClick={() => setFamilyDueTab('members')}
                        style={{
                          ...styles.dueFilterBtn,
                          backgroundColor: familyDueTab === 'members' ? '#146B5C' : '#F1F5F9',
                          color: familyDueTab === 'members' ? '#FFFFFF' : '#475569',
                        }}
                      >
                        Member Dues ({familyData?.members?.length || 0})
                      </button>
                      <button
                        type="button"
                        onClick={() => setFamilyDueTab('visits')}
                        style={{
                          ...styles.dueFilterBtn,
                          backgroundColor: familyDueTab === 'visits' ? '#DC2626' : '#F1F5F9',
                          color: familyDueTab === 'visits' ? '#FFFFFF' : '#475569',
                        }}
                      >
                        Visits with Pending Due ({familyVisits.filter((v) => (v.due || 0) > 0).length})
                      </button>
                    </div>
                    <span style={{ fontSize: 11, color: '#64748B' }}>
                      {familyDueTab === 'members' ? 'Family member dues' : 'Family visit dues'}
                    </span>
                  </div>

                  {/* Tab Content */}
                  <div style={styles.dueTableWrap}>
                    {familyDueTab === 'members' ? (
                      <table style={styles.dueTable}>
                        <thead>
                          <tr style={styles.dueTableHeadTr}>
                            <th style={styles.dueTh}>MEMBER NAME</th>
                            <th style={styles.dueTh}>PID</th>
                            <th style={styles.dueTh}>RELATION</th>
                            <th style={styles.dueTh}>AGE / BLOOD</th>
                            <th style={{ ...styles.dueTh, textAlign: 'right' }}>OUTSTANDING DUE</th>
                            <th style={{ ...styles.dueTh, textAlign: 'center' }}>ACTION</th>
                          </tr>
                        </thead>
                        <tbody>
                          {(familyData?.members || []).map((m) => {
                            const isCurrent = m.patientId === currentPatient.patientId;
                            const hasDue = (m.totalDue || 0) > 0;
                            return (
                              <tr
                                key={m._id || m.patientId}
                                style={{
                                  ...styles.dueTableTr,
                                  backgroundColor: isCurrent ? '#F0FDF4' : hasDue ? '#FFFBFB' : '#FFFFFF',
                                }}
                              >
                                <td style={styles.dueTd}>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                    <strong style={{ color: '#0F172A', fontSize: 11.5 }}>{m.name}</strong>
                                    {m.isHead && <span style={styles.headTag}>HEAD</span>}
                                    {isCurrent && (
                                      <span style={{ ...styles.vitalsBadgeBP, fontSize: 9, padding: '0 4px' }}>
                                        SELECTED
                                      </span>
                                    )}
                                  </div>
                                  {m.phone && <div style={{ fontSize: 10, color: '#64748B' }}>{m.phone}</div>}
                                </td>
                                <td style={styles.dueTd}>
                                  <span style={styles.dropdownItemBadge}>{m.patientId}</span>
                                </td>
                                <td style={styles.dueTd}>
                                  <span style={styles.subDetailText}>
                                    {m.relation || (m.isHead ? 'Head' : 'Member')}
                                  </span>
                                </td>
                                <td style={styles.dueTd}>
                                  <span style={{ fontSize: 10.5, color: '#475569' }}>
                                    {m.age ? `${m.age} Y` : '-'} &bull; {m.bloodGroup || '--'}
                                  </span>
                                </td>
                                <td style={{ ...styles.dueTd, textAlign: 'right' }}>
                                  <span
                                    style={{
                                      ...styles.dueStatusBadge,
                                      backgroundColor: hasDue ? '#FEF2F2' : '#F0FDF4',
                                      borderColor: hasDue ? '#FECACA' : '#BBF7D0',
                                      color: hasDue ? '#DC2626' : '#16A34A',
                                      fontWeight: 700,
                                    }}
                                  >
                                    {hasDue ? `Due: ₹${m.totalDue}` : '✓ Settled'}
                                  </span>
                                </td>
                                <td style={{ ...styles.dueTd, textAlign: 'center' }}>
                                  {isCurrent ? (
                                    <span style={{ fontSize: 10, color: '#16A34A', fontWeight: 600 }}>Active Patient</span>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        handleSelectPatient(m);
                                        setShowFamilyDueModal(false);
                                      }}
                                      style={styles.dueActionBtn}
                                      title="Switch to this family member"
                                    >
                                      <span>Switch to Member &rarr;</span>
                                    </button>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    ) : (
                      /* Visits with pending due */
                      familyVisits.filter((v) => (v.due || 0) > 0).length === 0 ? (
                        <div style={styles.dueEmptyBox}>
                          <CheckCircle size={24} color="#16A34A" />
                          <p style={{ margin: 0, fontWeight: 600, color: '#166534', fontSize: 12 }}>
                            All family visits are settled! No pending visit dues.
                          </p>
                        </div>
                      ) : (
                        <table style={styles.dueTable}>
                          <thead>
                            <tr style={styles.dueTableHeadTr}>
                              <th style={styles.dueTh}>PATIENT</th>
                              <th style={styles.dueTh}>DATE</th>
                              <th style={styles.dueTh}>COMPLAINT</th>
                              <th style={{ ...styles.dueTh, textAlign: 'right' }}>CHARGE</th>
                              <th style={{ ...styles.dueTh, textAlign: 'right' }}>PAID</th>
                              <th style={{ ...styles.dueTh, textAlign: 'right' }}>DUE</th>
                              <th style={{ ...styles.dueTh, textAlign: 'center' }}>ACTION</th>
                            </tr>
                          </thead>
                          <tbody>
                            {familyVisits
                              .filter((v) => (v.due || 0) > 0)
                              .map((v) => {
                                const member = (familyData?.members || []).find((m) => m.patientId === v.patientId);
                                return (
                                  <tr key={v._id} style={{ ...styles.dueTableTr, backgroundColor: '#FFFBFB' }}>
                                    <td style={styles.dueTd}>
                                      <div style={{ fontWeight: 600, color: '#0F172A', fontSize: 11 }}>
                                        {member?.name || v.patientId}
                                      </div>
                                      <span style={styles.dropdownItemBadge}>{v.patientId}</span>
                                    </td>
                                    <td style={styles.dueTd}>
                                      <strong>
                                        {new Date(v.visitDate).toLocaleDateString('en-GB', {
                                          day: '2-digit',
                                          month: 'short',
                                          year: 'numeric',
                                        })}
                                      </strong>
                                    </td>
                                    <td style={styles.dueTd}>
                                      <div style={{ fontSize: 11, color: '#475569' }}>
                                        {v.complaint || 'Consultation'}
                                      </div>
                                    </td>
                                    <td style={{ ...styles.dueTd, textAlign: 'right', fontWeight: 600 }}>
                                      ₹{v.charge || 0}
                                    </td>
                                    <td style={{ ...styles.dueTd, textAlign: 'right', color: '#16A34A', fontWeight: 600 }}>
                                      ₹{v.received || 0}
                                    </td>
                                    <td style={{ ...styles.dueTd, textAlign: 'right', color: '#DC2626', fontWeight: 700 }}>
                                      ₹{v.due || 0}
                                    </td>
                                    <td style={{ ...styles.dueTd, textAlign: 'center' }}>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          if (member) handleSelectPatient(member);
                                          setShowFamilyDueModal(false);
                                          handleStartEditVisit(v);
                                        }}
                                        style={styles.dueActionBtn}
                                        title="Open this case to update payment"
                                      >
                                        <Edit3 size={11} />
                                        <span>Edit Case</span>
                                      </button>
                                    </td>
                                  </tr>
                                );
                              })}
                          </tbody>
                        </table>
                      )
                    )}
                  </div>

                  {/* Footer */}
                  <div style={styles.dueModalFooter}>
                    <div style={{ fontSize: 11, color: '#64748B' }}>
                      Family ID: <strong>FAM-{currentPatient.familyId}</strong> &bull; Total Pending: <strong style={{ color: '#DC2626' }}>₹{currentPatient.family?.familyDue || familyData?.family?.familyDue || 0}</strong>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowFamilyDueModal(false)}
                      style={styles.modalCancelBtn}
                    >
                      Close
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        )}
      </div>
      );
};

      // --- HIGH DENSITY COMPACT STYLES OBJECT ---
      const styles = {
        editedBadge: {
        display: 'inline-flex',
      alignItems: 'center',
      padding: '1px 5px',
      backgroundColor: '#FEF3C7',
      color: '#92400E',
      border: '1px solid #FDE68A',
      borderRadius: '4px',
      fontSize: '9.5px',
      fontWeight: '800',
      letterSpacing: '0.4px',
      lineHeight: 1.2,
      textTransform: 'uppercase',
  },
      container: {
        display: 'flex',
      flexDirection: 'column',
      width: '100%',
      height: '100%',
      flex: 1,
      minHeight: 0,
      overflow: 'hidden',
      backgroundColor: '#E2E8F0',
      boxSizing: 'border-box',
      gap: 0,
  },

      // Photo Layout Styles (High-contrast, spacious, bold clinical workspace)
      photoLayoutMain: {
        display: 'flex',
      flexDirection: 'row',
      alignItems: 'stretch',
      width: '100%',
      height: '100%',
      flex: 1,
      minHeight: 0,
      gap: '10px',
      padding: '7px 10px',
      boxSizing: 'border-box',
      overflow: 'hidden',
      backgroundColor: '#EBF3F1',
  },
      photoLeftCol: {
        flex: '1 1 50%',
      width: '50%',
      minWidth: 0,
      height: '100%',
      minHeight: 0,
      display: 'flex',
      flexDirection: 'column',
      gap: '8px',
      overflowY: 'auto',
      overflowX: 'hidden',
      paddingRight: '2px',
      boxSizing: 'border-box',
  },
      photoRightCol: {
        flex: '1 1 50%',
      width: '50%',
      minWidth: 0,
      height: '100%',
      minHeight: 0,
      display: 'flex',
      flexDirection: 'column',
      gap: '8px',
      overflowY: 'auto',
      overflowX: 'hidden',
      paddingLeft: '8px',
      borderLeft: '1.5px solid #B8DBD3',
      paddingRight: '2px',
      boxSizing: 'border-box',
  },
      photoCard: {
        backgroundColor: '#FFFFFF',
      border: '1.5px solid #5FA899',
      borderRadius: '8px',
      display: 'flex',
      flexDirection: 'column',
      overflow: 'visible',
      position: 'relative',
      boxShadow: '0 3px 10px rgba(14, 79, 68, 0.10)',
  },
      photoHeaderBlue: {
        background: 'linear-gradient(90deg, #B8DFD7 0%, #CFEBE5 100%)',
      borderBottom: '2px solid #3E9282',
      padding: '5px 10px',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      minHeight: '27px',
      borderTopLeftRadius: '6px',
      borderTopRightRadius: '6px',
  },
      photoHeaderRed: {
        background: 'linear-gradient(90deg, #B8DFD7 0%, #CFEBE5 100%)',
      borderBottom: '2px solid #3E9282',
      padding: '5px 10px',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      minHeight: '27px',
      borderTopLeftRadius: '6px',
      borderTopRightRadius: '6px',
  },
      photoHeaderGreen: {
        background: 'linear-gradient(90deg, #B8DFD7 0%, #CFEBE5 100%)',
      borderBottom: '2px solid #3E9282',
      padding: '5px 10px',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      minHeight: '27px',
      borderTopLeftRadius: '6px',
      borderTopRightRadius: '6px',
  },
      photoHeaderPurple: {
        background: 'linear-gradient(90deg, #B8DFD7 0%, #CFEBE5 100%)',
      borderBottom: '2px solid #3E9282',
      padding: '5px 10px',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      minHeight: '27px',
      borderTopLeftRadius: '6px',
      borderTopRightRadius: '6px',
  },
      photoHeaderAmber: {
        background: 'linear-gradient(90deg, #B8DFD7 0%, #CFEBE5 100%)',
      borderBottom: '2px solid #3E9282',
      padding: '5px 10px',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      minHeight: '27px',
      borderTopLeftRadius: '6px',
      borderTopRightRadius: '6px',
  },
      photoHeaderTitle: {
        fontSize: '12px',
      fontWeight: 700,
      color: '#0A3D34',
      letterSpacing: '0.45px',
      textTransform: 'uppercase',
  },
      photoMiniActionBtn: {
        display: 'inline-flex',
      alignItems: 'center',
      gap: '3px',
      backgroundColor: '#FFFFFF',
      border: '1px solid #93C5FD',
      color: '#1D4ED8',
      fontSize: '10px',
      fontWeight: 600,
      padding: '1px 6px',
      borderRadius: '3px',
      cursor: 'pointer',
  },
      photoCardBody: {
        padding: '6px 8px',
      display: 'flex',
      flexDirection: 'column',
      gap: '4px',
      overflow: 'visible',
  },
      photoRow1Col: {
        display: 'flex',
      flexWrap: 'wrap',
      width: '100%',
      gap: '6px',
  },
      photoRow2Col: {
        display: 'flex',
      flexWrap: 'wrap',
      width: '100%',
      gap: '6px',
  },
      photoRow3Col: {
        display: 'flex',
      flexWrap: 'wrap',
      width: '100%',
      gap: '6px',
  },
      photoFieldGroup: {
        display: 'flex',
      flexDirection: 'column',
      gap: '1px',
      flex: '1 1 110px',
      minWidth: '95px',
      boxSizing: 'border-box',
  },
      photoLabel: {
        fontSize: '11px',
      fontWeight: 700,
      color: '#0F172A',
      whiteSpace: 'nowrap',
      overflow: 'hidden',
      textOverflow: 'ellipsis',
  },
      photoInput: {
        width: '100%',
      height: '30px',
      padding: '2px 7px',
      fontSize: '14px',
      fontWeight: 800,
      border: '1.5px solid #64748B',
      borderRadius: '5px',
      outline: 'none',
      backgroundColor: '#FFFFFF',
      color: '#0F172A',
      boxSizing: 'border-box',
      minWidth: 0,
  },
      photoSelect: {
        width: '100%',
      height: '30px',
      padding: '1px 5px',
      fontSize: '14px',
      fontWeight: 700,
      border: '1.5px solid #64748B',
      borderRadius: '5px',
      outline: 'none',
      backgroundColor: '#FFFFFF',
      color: '#0F172A',
      boxSizing: 'border-box',
      minWidth: 0,
  },
      photoHistoryContainer: {
        backgroundColor: '#FFFFFF',
      border: '1px solid #93C5FD',
      borderRadius: '4px',
      display: 'flex',
      flexDirection: 'column',
      overflow: 'hidden',
      boxShadow: '0 2px 4px rgba(30, 64, 175, 0.08)',
      marginTop: '2px',
      marginBottom: '2px',
  },
      photoHistoryHeader: {
        backgroundColor: '#EFF6FF',
      borderBottom: '1px solid #BFDBFE',
      padding: '4px 8px',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      minHeight: '26px',
  },
      photoHistoryTitle: {
        fontSize: '11px',
      fontWeight: 800,
      color: '#1E40AF',
      letterSpacing: '0.2px',
  },
      photoHistoryCloseBtn: {
        background: 'none',
      border: '1px solid #BFDBFE',
      backgroundColor: '#FFFFFF',
      borderRadius: '3px',
      color: '#1D4ED8',
      fontSize: '10px',
      fontWeight: 700,
      padding: '1px 6px',
      cursor: 'pointer',
  },
      photoHistoryScrollArea: {
        maxHeight: '230px',
      overflowY: 'auto',
      overflowX: 'auto',
      backgroundColor: '#FFFFFF',
  },
      photoHistoryLoading: {
        padding: '12px',
      textAlign: 'center',
      fontSize: '11px',
      color: '#64748B',
      fontStyle: 'italic',
  },
      photoHistoryEmpty: {
        padding: '12px',
      textAlign: 'center',
      fontSize: '11px',
      color: '#94A3B8',
      fontStyle: 'italic',
  },
      photoHistoryTable: {
        width: '100%',
      borderCollapse: 'collapse',
      fontSize: '10.5px',
      minWidth: '780px',
  },
      photoHistoryTh: {
        backgroundColor: '#F8FAFC',
      borderBottom: '1px solid #CBD5E1',
      borderRight: '1px solid #E2E8F0',
      padding: '3px 6px',
      fontSize: '10px',
      fontWeight: 700,
      color: '#334155',
      textAlign: 'left',
      position: 'sticky',
      top: 0,
      zIndex: 2,
  },
      photoHistoryTr: {
        borderBottom: '1px solid #E2E8F0',
      backgroundColor: '#FFFFFF',
  },
      photoHistoryTd: {
        padding: '3px 6px',
      color: '#1E293B',
      verticalAlign: 'top',
      borderRight: '1px solid #F1F5F9',
      fontSize: '10px',
  },
      photoHistoryTdBold: {
        padding: '3px 6px',
      fontWeight: 700,
      color: '#0F172A',
      verticalAlign: 'top',
      borderRight: '1px solid #F1F5F9',
      fontSize: '10px',
  },
      historyAlertBp: {
        fontSize: '9px',
      fontWeight: 700,
      backgroundColor: '#FEE2E2',
      color: '#B91C1C',
      border: '1px solid #FECACA',
      borderRadius: '3px',
      padding: '0 4px',
      whiteSpace: 'nowrap',
  },
      historyAlertSugar: {
        fontSize: '9px',
      fontWeight: 700,
      backgroundColor: '#FFEDD5',
      color: '#C2410C',
      border: '1px solid #FED7AA',
      borderRadius: '3px',
      padding: '0 4px',
      whiteSpace: 'nowrap',
  },
      historyAlertOther: {
        fontSize: '9px',
      fontWeight: 700,
      backgroundColor: '#FEF3C7',
      color: '#B45309',
      border: '1px solid #FDE68A',
      borderRadius: '3px',
      padding: '0 4px',
      whiteSpace: 'nowrap',
  },
      historyAlertLab: {
        fontSize: '9px',
      fontWeight: 700,
      backgroundColor: '#E0F2FE',
      color: '#0369A1',
      border: '1px solid #BAE6FD',
      borderRadius: '3px',
      padding: '0 4px',
      whiteSpace: 'nowrap',
  },
      historyActBtn: {
        width: '20px',
      height: '20px',
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      border: '1px solid #CBD5E1',
      backgroundColor: '#FFFFFF',
      borderRadius: '3px',
      cursor: 'pointer',
      padding: 0,
  },
      photoHistoryLinkBtn: {
        background: 'none',
      border: 'none',
      color: '#2563EB',
      fontSize: '10px',
      fontWeight: 700,
      cursor: 'pointer',
      padding: 0,
      textDecoration: 'underline',
  },
      photoDueLink: {
        background: '#FEE2E2',
      border: '1.5px solid #EF4444',
      borderRadius: '5px',
      color: '#B91C1C',
      fontSize: '12px',
      fontWeight: 900,
      cursor: 'pointer',
      padding: '2px 8px',
      boxShadow: '0 1px 4px rgba(220, 38, 38, 0.2)',
  },
      photoPatientDropdown: {
        position: 'absolute',
      top: '100%',
      left: 0,
      width: 'min(680px, 86vw)',
      backgroundColor: '#FFFFFF',
      border: '1.5px solid #0D5C4E',
      borderRadius: '10px',
      boxShadow: '0 18px 40px -6px rgba(15, 23, 42, 0.25), 0 4px 12px -2px rgba(15, 23, 42, 0.1)',
      maxHeight: '460px',
      overflowY: 'auto',
      zIndex: 1000,
      marginTop: '4px',
  },
      newPatientNoResultsCard: {
        padding: '12px 14px',
      backgroundColor: '#F0FDF4',
      border: '1.5px dashed #16A34A',
      borderRadius: '8px',
      cursor: 'pointer',
      margin: '6px',
      transition: 'all 0.15s ease',
  },
      newPatientPlusCircle: {
        width: '34px',
      height: '34px',
      borderRadius: '50%',
      backgroundColor: '#DCFCE7',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
      border: '1px solid #86EFAC',
  },
      newPatientQuickActionBtn: {
        fontSize: '11px',
      fontWeight: 800,
      color: '#FFFFFF',
      backgroundColor: '#059669',
      padding: '5px 10px',
      borderRadius: '6px',
      boxShadow: '0 1px 3px rgba(5, 150, 105, 0.3)',
      flexShrink: 0,
      whiteSpace: 'nowrap',
  },
      newPatientQuickHeader: {
        display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: '12px',
      padding: '10px 14px',
      backgroundColor: '#F0FDF4',
      borderBottom: '1.5px solid #BBF7D0',
      cursor: 'pointer',
      color: '#065F46',
      fontSize: '12.5px',
      fontWeight: 700,
      transition: 'background-color 0.15s ease',
  },
      newPatientQuickHint: {
        fontSize: '11px',
      color: '#15803D',
      backgroundColor: '#DCFCE7',
      border: '1px solid #86EFAC',
      padding: '4px 10px',
      borderRadius: '5px',
      fontWeight: 700,
      whiteSpace: 'nowrap',
      flexShrink: 0,
  },
      enterKeyBadge: {
        padding: '1px 5px',
      backgroundColor: '#FFFFFF',
      border: '1px solid #86EFAC',
      borderRadius: '3px',
      fontWeight: 700,
      fontSize: '10px',
      color: '#166534',
  },
      photoDropdownItem: {
        padding: '10px 14px',
      borderBottom: '1px solid #E2E8F0',
      cursor: 'pointer',
  },
      dropdownCaseHistoryBox: {
        marginTop: '6px',
      padding: '7px 10px',
      backgroundColor: '#F8FAFC',
      borderRadius: '8px',
      border: '1px solid #E2E8F0',
  },
      photoMiniBadge: {
        fontSize: '10px',
      fontWeight: 700,
      fontFamily: 'monospace',
      backgroundColor: '#EFF6FF',
      color: '#1D4ED8',
      border: '1px solid #BFDBFE',
      padding: '1px 5px',
      borderRadius: '4px',
  },
      photoHeadBadge: {
        fontSize: '9px',
      fontWeight: 800,
      backgroundColor: '#DCFCE7',
      color: '#15803D',
      border: '1px solid #86EFAC',
      padding: '1px 5px',
      borderRadius: '4px',
      letterSpacing: '0.4px',
  },
      photoInputAddRow: {
        display: 'flex',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: '4px',
      rowGap: '4px',
      width: '100%',
      boxSizing: 'border-box',
  },
      photoAddBtnRed: {
        height: '24px',
      padding: '0 8px',
      backgroundColor: '#DC2626',
      color: '#FFFFFF',
      border: 'none',
      borderRadius: '3px',
      fontSize: '11px',
      fontWeight: 700,
      cursor: 'pointer',
      flexShrink: 0,
  },
      photoAddBtnGreen: {
        height: '24px',
      padding: '0 8px',
      backgroundColor: '#059669',
      color: '#FFFFFF',
      border: 'none',
      borderRadius: '3px',
      fontSize: '11px',
      fontWeight: 700,
      cursor: 'pointer',
      flexShrink: 0,
  },
      photoAddBtnPurple: {
        height: '24px',
      padding: '0 8px',
      backgroundColor: '#7C3AED',
      color: '#FFFFFF',
      border: 'none',
      borderRadius: '3px',
      fontSize: '11px',
      fontWeight: 700,
      cursor: 'pointer',
      flexShrink: 0,
  },
      photoAddBtnAmber: {
        height: '24px',
      padding: '0 8px',
      backgroundColor: '#EA580C',
      color: '#FFFFFF',
      border: 'none',
      borderRadius: '3px',
      fontSize: '11px',
      fontWeight: 700,
      cursor: 'pointer',
      flexShrink: 0,
  },
      photoAddBtnBlue: {
        height: '24px',
      padding: '0 10px',
      backgroundColor: '#1E40AF',
      color: '#FFFFFF',
      border: 'none',
      borderRadius: '3px',
      fontSize: '13px',
      fontWeight: 800,
      cursor: 'pointer',
      flexShrink: 0,
  },
      photoApplyBtnGreen: {
        height: '24px',
      padding: '0 10px',
      backgroundColor: '#166534',
      color: '#FFFFFF',
      border: 'none',
      borderRadius: '3px',
      fontSize: '11px',
      fontWeight: 700,
      cursor: 'pointer',
      flexShrink: 0,
  },
      photoLabEntryBtn: {
        height: '24px',
      padding: '0 8px',
      display: 'flex',
      alignItems: 'center',
      gap: '3px',
      backgroundColor: '#CEEBE5',
      color: '#0A3D34',
      border: '1px solid #5FA899',
      borderRadius: '4px',
      fontSize: '11px',
      fontWeight: 800,
      cursor: 'pointer',
      flexShrink: 0,
  },
      photoPillsContainer: {
        display: 'flex',
      flexWrap: 'wrap',
      gap: '4px',
      minHeight: '20px',
      alignItems: 'center',
  },
      photoPillRed: {
        display: 'inline-flex',
      alignItems: 'center',
      gap: '4px',
      backgroundColor: '#DC2626',
      border: '1px solid #991B1B',
      color: '#FFFFFF',
      borderRadius: '4px',
      padding: '2px 7px',
      fontSize: '14px',
      fontWeight: 800,
      letterSpacing: '0.15px',
      boxShadow: '0 1px 3px rgba(220, 38, 38, 0.22)',
  },
      photoPillGreen: {
        display: 'inline-flex',
      alignItems: 'center',
      gap: '6px',
      backgroundColor: '#DCEFEA',
      border: '1px solid #5FA899',
      color: '#0A3D34',
      borderRadius: '4px',
      padding: '4px 10px',
      fontSize: '16px',
      fontWeight: 800,
  },
      photoPillAmber: {
        display: 'inline-flex',
      alignItems: 'center',
      gap: '6px',
      backgroundColor: '#DCEFEA',
      border: '1px solid #5FA899',
      color: '#0A3D34',
      borderRadius: '4px',
      padding: '4px 10px',
      fontSize: '16px',
      fontWeight: 800,
  },
      photoPillCloseBtn: {
        background: 'none',
      border: 'none',
      color: 'inherit',
      padding: 0,
      cursor: 'pointer',
      display: 'flex',
      alignItems: 'center',
      opacity: 0.75,
  },
      photoNoItemsText: {
        fontSize: '10px',
      color: '#94A3B8',
      fontStyle: 'italic',
  },
      photoTableWrap: {
        border: '1px solid #CBD5E1',
      borderRadius: '3px',
      overflow: 'visible',
  },
      photoTableWrapFlex: {
        border: '1px solid #CBD5E1',
      borderRadius: '3px',
      overflow: 'visible',
      flex: 'none',
      height: 'auto',
      minHeight: 'auto',
      display: 'flex',
      flexDirection: 'column',
      backgroundColor: '#FFFFFF',
  },
      photoTableEmptyTdFlex: {
        padding: '14px 8px',
      textAlign: 'center',
      color: '#94A3B8',
      fontSize: '11px',
      fontStyle: 'italic',
      verticalAlign: 'middle',
      backgroundColor: '#FAFBFD',
  },
      photoCardClinicMed: {
        flex: '1 0 auto',
      height: 'auto',
      minHeight: 0,
      display: 'flex',
      flexDirection: 'column',
  },
      photoCardPrescription: {
        flex: '1 0 auto',
      height: 'auto',
      minHeight: 0,
      display: 'flex',
      flexDirection: 'column',
  },
      photoCardIpd: {
        flex: '1 0 auto',
      height: 'auto',
      minHeight: 0,
      display: 'flex',
      flexDirection: 'column',
  },
      photoIpdPillsContainer: {
        display: 'flex',
      flexWrap: 'wrap',
      gap: '4px',
      minHeight: '38px',
      alignItems: 'flex-start',
      flex: 1,
      overflowY: 'auto',
      backgroundColor: '#FAFBFD',
      border: '1px solid #E2E8F0',
      borderRadius: '3px',
      padding: '4px 6px',
  },
      photoTable: {
        width: '100%',
      borderCollapse: 'collapse',
      fontSize: '11px',
  },
      photoTableThTr: {
        backgroundColor: '#F8FAFC',
      borderBottom: '1px solid #CBD5E1',
  },
      photoTh: {
        padding: '3px 5px',
      fontSize: '10px',
      fontWeight: 700,
      color: '#475569',
      textAlign: 'left',
  },
      photoTableTr: {
        borderBottom: '1px solid #F1F5F9',
      backgroundColor: '#FFFFFF',
  },
      photoTd: {
        padding: '2px 5px',
      color: '#334155',
      verticalAlign: 'middle',
  },
      photoTdBold: {
        padding: '2px 5px',
      fontWeight: 700,
      color: '#0F172A',
      verticalAlign: 'middle',
  },
      photoTableEmptyTd: {
        padding: '6px 5px',
      textAlign: 'center',
      color: '#94A3B8',
      fontStyle: 'italic',
      fontSize: '10px',
  },
      photoRowDeleteBtn: {
        background: 'none',
      border: 'none',
      cursor: 'pointer',
      padding: '1px',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
  },
      photoDueDisplay: {
        width: '100%',
      height: '28px',
      display: 'flex',
      alignItems: 'center',
      padding: '0 8px',
      fontSize: '13px',
      fontWeight: 900,
      backgroundColor: '#FEE2E2',
      border: '1.5px solid #EF4444',
      borderRadius: '5px',
      color: '#991B1B',
      boxSizing: 'border-box',
  },
      photoBillingDueBar: {
        display: 'flex',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: '6px',
      padding: '5px 8px',
      backgroundColor: '#FEF2F2',
      border: '1.5px dashed #EF4444',
      borderRadius: '5px',
      marginBottom: '4px',
  },
      photoBillingTagRed: {
        display: 'inline-flex',
      alignItems: 'center',
      gap: '4px',
      backgroundColor: '#DC2626',
      border: '1.5px solid #991B1B',
      color: '#FFFFFF',
      borderRadius: '4px',
      padding: '2px 8px',
      fontSize: '11.5px',
      fontWeight: 900,
      cursor: 'pointer',
  },
      photoBillingTagAmber: {
        display: 'inline-flex',
      alignItems: 'center',
      gap: '4px',
      backgroundColor: '#FDE68A',
      border: '1.5px solid #D97706',
      color: '#78350F',
      borderRadius: '4px',
      padding: '2px 8px',
      fontSize: '11.5px',
      fontWeight: 900,
      cursor: 'pointer',
  },
      photoBillingTagGreen: {
        display: 'inline-flex',
      alignItems: 'center',
      gap: '3px',
      backgroundColor: '#DCFCE7',
      border: '1px solid #86EFAC',
      color: '#15803D',
      borderRadius: '3px',
      padding: '1px 6px',
      fontSize: '10px',
      fontWeight: 700,
  },
      photoEditingBadge: {
        display: 'inline-flex',
      alignItems: 'center',
      gap: '3px',
      backgroundColor: '#FEF3C7',
      border: '1px solid #FCD34D',
      color: '#92400E',
      borderRadius: '3px',
      padding: '1px 6px',
      fontSize: '10px',
      fontWeight: 700,
  },
      photoCancelEditBtn: {
        backgroundColor: '#FFFFFF',
      border: '1px solid #FCD34D',
      borderRadius: '3px',
      color: '#92400E',
      fontSize: '10px',
      fontWeight: 700,
      padding: '1px 6px',
      cursor: 'pointer',
  },
      photoDietaryDropdown: {
        position: 'absolute',
      top: 'calc(100% + 2px)',
      left: 0,
      width: '320px',
      backgroundColor: '#FFFFFF',
      border: '1.5px solid #16A34A',
      borderRadius: '4px',
      boxShadow: '0 8px 20px rgba(0,0,0,0.18)',
      maxHeight: '200px',
      overflowY: 'auto',
      zIndex: 999999,
      padding: '3px 0',
      listStyle: 'none',
      margin: 0,
  },
      photoDietaryDropdownItem: {
        padding: '5px 8px',
      fontSize: '11px',
      cursor: 'pointer',
      borderBottom: '1px solid #F1F5F9',
  },
      photoDietaryChipsRow: {
        display: 'flex',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: '4px',
      padding: '2px 0',
  },
      photoDietaryChipBtn: {
        display: 'inline-flex',
      alignItems: 'center',
      gap: '3px',
      border: '1px solid #86EFAC',
      borderRadius: '3px',
      padding: '1px 5px',
      fontSize: '10px',
      cursor: 'pointer',
      transition: 'all 0.15s ease',
  },
      photoBottomActionsRow: {
        display: 'flex',
      alignItems: 'center',
      gap: '8px',
      marginTop: '2px',
  },
      photoSaveActionBtn: {
        flex: 1,
      height: '32px',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      gap: '6px',
      backgroundColor: '#EEF6F4',
      color: '#0E4F44',
      border: '1.5px solid #146B5C',
      borderRadius: '5px',
      fontSize: '12px',
      fontWeight: 800,
      cursor: 'pointer',
      boxShadow: '0 1px 2px rgba(20, 107, 92, 0.08)',
  },
      photoSavePrintActionBtn: {
        flex: 1.4,
      height: '32px',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      gap: '6px',
      backgroundColor: '#146B5C',
      color: '#FFFFFF',
      border: '1.5px solid #0E4F44',
      borderRadius: '5px',
      fontSize: '12px',
      fontWeight: 800,
      cursor: 'pointer',
      boxShadow: '0 1px 3px rgba(20, 107, 92, 0.18)',
  },

      toast: {
        position: 'fixed',
      top: '14px',
      right: '16px',
      color: '#FFF',
      padding: '8px 14px',
      borderRadius: '6px',
      boxShadow: 'var(--shadow-md)',
      display: 'flex',
      alignItems: 'center',
      gap: '8px',
      zIndex: 9999,
      fontSize: '12px',
      fontWeight: 600,
  },

      // Top Control Row
      topControlRow: {
        display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: '10px',
      width: '100%',
  },
      searchSection: {
        position: 'relative',
      flex: 1,
  },
      searchInputWrapper: {
        position: 'relative',
      display: 'flex',
      alignItems: 'center',
      width: '100%',
  },
      searchIcon: {
        position: 'absolute',
      left: '10px',
      pointerEvents: 'none',
  },
      searchInput: {
        width: '100%',
      height: '30px',
      backgroundColor: '#FFFFFF',
      border: '1px solid var(--border)',
      borderRadius: '6px',
      padding: '0 30px 0 32px',
      fontSize: '12px',
      color: 'var(--text)',
      boxShadow: 'var(--shadow-sm)',
  },
      clearSearchBtn: {
        position: 'absolute',
      right: '8px',
      background: 'none',
      border: 'none',
      cursor: 'pointer',
      padding: '2px',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
  },
      viewModeButtonGroup: {
        display: 'flex',
      gap: '4px',
      alignItems: 'center',
  },
      viewModeBtn: {
        display: 'inline-flex',
      alignItems: 'center',
      gap: '4px',
      height: '30px',
      padding: '0 8px',
      borderRadius: '6px',
      border: '1px solid var(--border)',
      fontSize: '11px',
      fontWeight: 600,
      cursor: 'pointer',
  },

      // Dropdown Menu
      dropdownMenu: {
        position: 'absolute',
      top: '34px',
      left: 0,
      right: 0,
      backgroundColor: '#FFFFFF',
      border: '1px solid var(--border)',
      borderRadius: '6px',
      boxShadow: 'var(--shadow-lg)',
      maxHeight: '260px',
      overflowY: 'auto',
      zIndex: 200,
  },
      dropdownHeader: {
        padding: '5px 10px',
      fontSize: '10px',
      fontWeight: 700,
      textTransform: 'uppercase',
      color: 'var(--text-muted)',
      backgroundColor: 'var(--surface-alt)',
      borderBottom: '1px solid var(--border)',
  },
      dropdownItem: {
        padding: '7px 10px',
      display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'center',
      borderBottom: '1px solid var(--border)',
      cursor: 'pointer',
  },
      dropdownItemLeft: {
        display: 'flex',
      flexDirection: 'column',
      gap: '2px',
  },
      dropdownItemNameRow: {
        display: 'flex',
      alignItems: 'center',
      gap: '6px',
  },
      dropdownItemName: {
        fontSize: '12px',
      fontWeight: 700,
      color: 'var(--text)',
  },
      dropdownItemBadge: {
        fontSize: '10px',
      fontWeight: 600,
      backgroundColor: 'var(--surface-alt)',
      color: 'var(--primary)',
      padding: '1px 5px',
      borderRadius: '3px',
  },
      headTag: {
        fontSize: '9px',
      fontWeight: 800,
      backgroundColor: 'var(--primary-soft)',
      color: 'var(--primary-dark)',
      padding: '1px 4px',
      borderRadius: '2px',
  },
      dropdownItemSub: {
        display: 'flex',
      alignItems: 'center',
      gap: '4px',
      fontSize: '10px',
      color: 'var(--text-muted)',
  },
      dropdownItemRight: {
        display: 'flex',
      alignItems: 'center',
  },
      dueBadgeDropdown: {
        fontSize: '10px',
      fontWeight: 700,
      backgroundColor: 'var(--danger-soft)',
      color: 'var(--danger)',
      padding: '2px 6px',
      borderRadius: '10px',
  },
      clearBadgeDropdown: {
        fontSize: '10px',
      fontWeight: 600,
      backgroundColor: 'var(--primary-soft)',
      color: 'var(--primary)',
      padding: '2px 6px',
      borderRadius: '10px',
  },

      // Ultra-Compact Patient Info Banner
      patientBannerCard: {
        backgroundColor: '#FFFFFF',
      border: '1px solid var(--border)',
      borderLeft: '4px solid var(--primary)',
      borderRadius: '6px',
      padding: '7px 12px',
      boxShadow: 'var(--shadow-sm)',
      display: 'flex',
      flexDirection: 'column',
      gap: '4px',
  },
      bannerTopRow: {
        display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: '8px',
  },
      bannerNameCol: {
        display: 'flex',
      alignItems: 'center',
      gap: '8px',
      flexWrap: 'wrap',
  },
      patientNameHeading: {
        fontSize: '15px',
      fontWeight: 800,
      color: 'var(--text)',
      textTransform: 'uppercase',
      margin: 0,
  },
      patientIdBadgeDisplay: {
        backgroundColor: 'var(--surface-alt)',
      border: '1px solid var(--border)',
      color: 'var(--primary-dark)',
      fontSize: '11px',
      fontWeight: 800,
      letterSpacing: '0.4px',
      padding: '2px 8px',
      borderRadius: '4px',
  },
      totalDuePillBtn: {
        display: 'inline-flex',
      alignItems: 'center',
      gap: '5px',
      color: '#FFFFFF',
      fontSize: '10.5px',
      fontWeight: 700,
      padding: '2px 8px',
      borderRadius: '12px',
      border: 'none',
      cursor: 'pointer',
      boxShadow: '0 1px 3px rgba(0,0,0,0.15)',
      transition: 'all 0.15s ease',
  },
      bannerActionsCol: {
        display: 'flex',
      alignItems: 'center',
      gap: '6px',
  },
      deletePatientBtn: {
        display: 'inline-flex',
      alignItems: 'center',
      gap: '4px',
      backgroundColor: 'var(--danger-soft)',
      border: '1px solid #EBC6C3',
      color: 'var(--danger)',
      fontSize: '11px',
      fontWeight: 600,
      padding: '4px 8px',
      borderRadius: '5px',
      cursor: 'pointer',
  },
      editPatientBtn: {
        display: 'inline-flex',
      alignItems: 'center',
      gap: '4px',
      backgroundColor: 'var(--primary-soft)',
      border: '1px solid #B8DFD5',
      color: 'var(--primary)',
      fontSize: '11px',
      fontWeight: 600,
      padding: '4px 8px',
      borderRadius: '5px',
      cursor: 'pointer',
  },
      bannerBottomRow: {
        display: 'flex',
      alignItems: 'center',
      gap: '6px',
      fontSize: '11px',
      color: 'var(--text-muted)',
      flexWrap: 'wrap',
  },
      bannerFamilyText: {
        color: 'var(--text)',
  },
      famDuePillBtn: {
        display: 'inline-flex',
      alignItems: 'center',
      gap: '4px',
      fontSize: '10px',
      fontWeight: 700,
      padding: '1px 7px',
      borderRadius: '12px',
      border: '1px solid',
      cursor: 'pointer',
      transition: 'all 0.15s ease',
  },
      dotSeparator: {
        color: 'var(--border)',
      fontWeight: 700,
  },
      subDetailText: {
        color: 'var(--text-muted)',
      fontWeight: 500,
  },
      allergiesPill: {
        backgroundColor: '#FFF4E5',
      color: '#B26200',
      fontSize: '10px',
      fontWeight: 600,
      padding: '1px 6px',
      borderRadius: '3px',
  },

      searchAnotherPatientBtn: {
        display: 'inline-flex',
      alignItems: 'center',
      gap: '4px',
      backgroundColor: 'var(--surface-alt)',
      border: '1px solid var(--border)',
      color: 'var(--primary)',
      fontSize: '11px',
      fontWeight: 700,
      padding: '4px 8px',
      borderRadius: '5px',
      cursor: 'pointer',
      transition: 'all 0.15s ease',
  },

      searchLandingHero: {
        backgroundColor: '#FFFFFF',
      border: '1px solid var(--border)',
      borderRadius: '10px',
      padding: '24px 20px',
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'center',
      justifyContent: 'flex-start',
      gap: '10px',
      textAlign: 'center',
      boxShadow: 'var(--shadow-sm)',
      flex: 1,
      overflowY: 'auto',
  },
      searchLandingIconCircle: {
        width: '58px',
      height: '58px',
      borderRadius: '50%',
      backgroundColor: 'var(--primary-soft)',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      marginBottom: '2px',
  },
      searchLandingTitle: {
        fontSize: '17px',
      fontWeight: 800,
      color: 'var(--text)',
      letterSpacing: '-0.02em',
      margin: 0,
  },
      searchLandingSubtitle: {
        fontSize: '12.5px',
      color: 'var(--text-muted)',
      maxWidth: '520px',
      margin: 0,
      lineHeight: 1.4,
  },
      quickSearchHintBox: {
        display: 'flex',
      alignItems: 'center',
      gap: '10px',
      backgroundColor: 'var(--surface-alt)',
      border: '1.5px dashed var(--primary)',
      borderRadius: '8px',
      padding: '9px 16px',
      cursor: 'pointer',
      marginTop: '4px',
      maxWidth: '560px',
      width: '100%',
      transition: 'all 0.15s ease',
  },
      quickSearchHintText: {
        fontSize: '12px',
      color: 'var(--primary-dark)',
      fontWeight: 600,
      flex: 1,
      textAlign: 'left',
  },
      searchKeyPill: {
        fontSize: '10.5px',
      fontWeight: 700,
      backgroundColor: 'var(--primary)',
      color: '#FFFFFF',
      padding: '2px 8px',
      borderRadius: '4px',
      letterSpacing: '0.4px',
  },
      recentPatientsSection: {
        width: '100%',
      maxWidth: '820px',
      marginTop: '12px',
      display: 'flex',
      flexDirection: 'column',
      gap: '8px',
  },
      recentSectionHeader: {
        display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      padding: '0 2px',
      flexWrap: 'wrap',
      gap: '4px',
  },
      recentSectionTitle: {
        fontSize: '11.5px',
      fontWeight: 700,
      textTransform: 'uppercase',
      letterSpacing: '0.5px',
      color: 'var(--text)',
  },
      recentCountBadge: {
        fontSize: '10px',
      fontWeight: 700,
      color: 'var(--primary)',
      backgroundColor: 'var(--primary-soft)',
      padding: '2px 7px',
      borderRadius: '10px',
      border: '1px solid rgba(20, 107, 92, 0.2)',
  },
      searchedPill: {
        fontSize: '9px',
      fontWeight: 700,
      color: '#059669',
      backgroundColor: '#ECFDF5',
      padding: '1px 5px',
      borderRadius: '4px',
      border: '1px solid #A7F3D0',
      flexShrink: 0,
      textTransform: 'uppercase',
      letterSpacing: '0.3px',
  },
      recentSectionSub: {
        fontSize: '11px',
      color: 'var(--text-muted)',
  },
      recentPatientsGrid: {
        display: 'grid',
      gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))',
      gap: '8px',
  },
      recentPatientCard: {
        backgroundColor: '#FFFFFF',
      border: '1px solid var(--border)',
      borderRadius: '7px',
      padding: '9px 12px',
      display: 'flex',
      flexDirection: 'column',
      gap: '5px',
      cursor: 'pointer',
      textAlign: 'left',
      transition: 'all 0.15s ease',
      boxShadow: '0 1px 3px rgba(0,0,0,0.03)',
  },
      recentPatientCardTop: {
        display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
  },
      recentPatientName: {
        fontSize: '12.5px',
      fontWeight: 700,
      color: 'var(--text)',
  },
      recentPatientPid: {
        fontSize: '10px',
      fontWeight: 700,
      backgroundColor: 'var(--surface-alt)',
      padding: '1px 5px',
      borderRadius: '4px',
      color: 'var(--primary)',
  },
      recentPatientCardMeta: {
        fontSize: '11px',
      color: 'var(--text-muted)',
      display: 'flex',
      alignItems: 'center',
      gap: '4px',
  },
      recentPatientStartBtn: {
        display: 'inline-flex',
      alignItems: 'center',
      gap: '4px',
      fontSize: '10.5px',
      fontWeight: 700,
      color: 'var(--primary)',
      marginTop: '2px',
  },
      newPatientRegisterFooter: {
        display: 'flex',
      alignItems: 'center',
      gap: '10px',
      marginTop: '12px',
      flexWrap: 'wrap',
      justifyContent: 'center',
  },
      newPatientPromptText: {
        fontSize: '11.5px',
      color: 'var(--text-muted)',
  },
      registerNewMemberHeroBtn: {
        display: 'inline-flex',
      alignItems: 'center',
      gap: '6px',
      backgroundColor: 'var(--primary)',
      color: '#FFFFFF',
      padding: '5px 12px',
      borderRadius: '6px',
      fontSize: '11.5px',
      fontWeight: 700,
      cursor: 'pointer',
      border: 'none',
      boxShadow: '0 2px 6px rgba(20, 107, 92, 0.25)',
  },
      registerNewMemberBtn: {
        backgroundColor: 'var(--primary)',
      color: '#FFFFFF',
      padding: '5px 12px',
      borderRadius: '6px',
      fontSize: '12px',
      fontWeight: 600,
      border: 'none',
      cursor: 'pointer',
  },

      // Visit Layout Wrapper
      visitLayoutWrapper: {
        display: 'flex',
      width: '100%',
      height: '100%',
      flex: 1,
      minHeight: 0,
      gap: '6px',
      alignItems: 'stretch',
      overflow: 'hidden',
  },
      visitFormPane: {
        display: 'flex',
      flexDirection: 'column',
      minWidth: '360px',
      overflowY: 'auto',
  },

      // Highlighted New Visit Card
      highlightedVisitCard: {
        backgroundColor: '#FDF6EE',
      border: '1px solid #F1DAC2',
      borderRadius: '6px',
      padding: '6px 10px',
      display: 'flex',
      flexDirection: 'column',
      gap: '5px',
      boxShadow: 'var(--shadow-sm)',
  },
      caseEntryHeaderRow: {
        display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'center',
      borderBottom: '1px dashed #EAD2B8',
      paddingBottom: '2px',
      flexWrap: 'wrap',
      gap: '6px',
  },
      caseHeaderLeft: {
        display: 'flex',
      alignItems: 'center',
      gap: '8px',
      flexWrap: 'wrap',
  },
      caseHeaderRight: {
        display: 'flex',
      alignItems: 'center',
      gap: '6px',
  },
      caseEntryHeaderTitle: {
        fontSize: '11px',
      fontWeight: 800,
      letterSpacing: '0.4px',
      color: '#8C6339',
      textTransform: 'uppercase',
  },
      editingTag: {
        fontSize: '9px',
      fontWeight: 800,
      backgroundColor: '#FEE2E2',
      color: '#B91C1C',
      padding: '1px 5px',
      borderRadius: '3px',
  },
      titleDateWrap: {
        display: 'inline-flex',
      alignItems: 'center',
      gap: '4px',
      backgroundColor: '#FFFFFF',
      border: '1px solid #D6C2AC',
      borderRadius: '4px',
      padding: '1px 6px',
  },
      titleDateLabel: {
        fontSize: '9px',
      fontWeight: 800,
      color: '#7D5A38',
      textTransform: 'uppercase',
  },
      titleDateInput: {
        border: 'none',
      outline: 'none',
      fontSize: '11px',
      color: 'var(--text)',
      backgroundColor: 'transparent',
      fontWeight: 600,
  },
      reportAddBtn: {
        display: 'inline-flex',
      alignItems: 'center',
      gap: '4px',
      backgroundColor: '#FFFFFF',
      border: '1px solid #146B5C',
      borderRadius: '4px',
      color: '#146B5C',
      fontSize: '11px',
      fontWeight: 700,
      padding: '3px 8px',
      cursor: 'pointer',
  },
      attachedReportGroup: {
        display: 'inline-flex',
      alignItems: 'center',
      backgroundColor: '#DCFCE7',
      border: '1px solid #86EFAC',
      borderRadius: '4px',
      overflow: 'hidden',
  },
      reportAttachedBtn: {
        display: 'inline-flex',
      alignItems: 'center',
      gap: '4px',
      backgroundColor: 'transparent',
      border: 'none',
      fontSize: '11px',
      fontWeight: 700,
      color: '#15803D',
      padding: '3px 8px',
      cursor: 'pointer',
  },
      detachReportBtn: {
        display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      padding: '3px 6px',
      backgroundColor: 'transparent',
      border: 'none',
      borderLeft: '1px solid #86EFAC',
      cursor: 'pointer',
  },
      viewPastReportBtn: {
        display: 'inline-flex',
      alignItems: 'center',
      gap: '4px',
      padding: '2px 8px',
      backgroundColor: '#EEF6F4',
      border: '1px solid #C4DFD9',
      borderRadius: '12px',
      fontSize: '10.5px',
      fontWeight: 700,
      color: '#146B5C',
      cursor: 'pointer',
      transition: 'all 0.15s ease',
  },
      closeCaseBtn: {
        width: '24px',
      height: '24px',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: 'transparent',
      border: 'none',
      color: '#8C6339',
      cursor: 'pointer',
      borderRadius: '3px',
  },
      openNewCaseBtn: {
        display: 'inline-flex',
      alignItems: 'center',
      gap: '6px',
      backgroundColor: '#146B5C',
      border: 'none',
      borderRadius: '6px',
      color: '#FFFFFF',
      fontSize: '12px',
      fontWeight: 700,
      padding: '6px 14px',
      cursor: 'pointer',
      boxShadow: '0 2px 4px rgba(20, 107, 92, 0.25)',
      transition: 'all 0.15s ease',
  },
      treatmentPrescriptionGrid: {
        display: 'grid',
      gridTemplateColumns: '1fr 1.3fr',
      gap: '8px',
      paddingTop: '2px',
      borderTop: '1px dashed #E5CDAF',
      position: 'relative',
      zIndex: 5,
      overflow: 'visible',
  },
      halfSectionBlock: {
        display: 'flex',
      flexDirection: 'column',
      gap: '3px',
      backgroundColor: 'rgba(255, 255, 255, 0.55)',
      padding: '4px 6px',
      borderRadius: '4px',
      border: '1px solid #F1DAC2',
      minWidth: 0,
      position: 'relative',
      overflow: 'visible',
  },
      shortcutCaseTag: {
        fontSize: '9px',
      fontWeight: 700,
      backgroundColor: '#FFF',
      border: '1px solid #D6C2AC',
      padding: '1px 5px',
      borderRadius: '3px',
      color: '#8C6339',
  },

      vitalsRowGrid: {
        display: 'flex',
      gap: '6px',
      alignItems: 'flex-end',
      flexWrap: 'wrap',
      position: 'relative',
      zIndex: 15,
      overflow: 'visible',
  },
      fieldCol: {
        display: 'flex',
      flexDirection: 'column',
      gap: '1px',
      minWidth: 0,
  },
      miniLabel: {
        fontSize: '8.5px',
      fontWeight: 800,
      letterSpacing: '0.3px',
      color: '#7D5A38',
      textTransform: 'uppercase',
  },
      vitalsInput: {
        width: '100%',
      height: '24px',
      backgroundColor: '#FFFFFF',
      border: '1px solid #D6C2AC',
      borderRadius: '4px',
      padding: '0 5px',
      fontSize: '11px',
      color: 'var(--text)',
  },
      rxIconCol: {
        height: '24px',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      padding: '0 2px',
  },

      subSectionBlock: {
        display: 'flex',
      flexDirection: 'column',
      gap: '3px',
      paddingTop: '2px',
      borderTop: '1px dashed #E5CDAF',
  },
      subSectionHeader: {
        display: 'flex',
      alignItems: 'center',
  },
      subSectionTitle: {
        fontSize: '8.5px',
      fontWeight: 800,
      letterSpacing: '0.4px',
      color: '#8C6339',
      textTransform: 'uppercase',
  },
      treatmentRow: {
        display: 'flex',
      gap: '4px',
      alignItems: 'center',
      flexWrap: 'nowrap',
      minWidth: 0,
      width: '100%',
      position: 'relative',
      overflow: 'visible',
  },
      prescriptionRow: {
        display: 'flex',
      gap: '3px',
      alignItems: 'center',
      flexWrap: 'nowrap',
      minWidth: 0,
      width: '100%',
      position: 'relative',
      overflow: 'visible',
  },
      tableInput: {
        width: '100%',
      height: '24px',
      backgroundColor: '#FFFFFF',
      border: '1px solid #D6C2AC',
      borderRadius: '4px',
      padding: '0 5px',
      fontSize: '11px',
      color: 'var(--text)',
  },
      doseInput: {
        width: '100%',
      height: '24px',
      backgroundColor: '#FFFFFF',
      border: '1px solid #D6C2AC',
      borderRadius: '4px',
      padding: '0 1px',
      fontSize: '11px',
      textAlign: 'center',
      fontWeight: 600,
      color: 'var(--text)',
  },
      timingRadioGroup: {
        display: 'flex',
      alignItems: 'center',
      gap: '3px',
      backgroundColor: '#FFFFFF',
      height: '24px',
      border: '1px solid #D6C2AC',
      borderRadius: '4px',
      padding: '0 4px',
      flexShrink: 0,
  },
      radioLabel: {
        display: 'flex',
      alignItems: 'center',
      gap: '2px',
      fontSize: '9.5px',
      fontWeight: 700,
      color: 'var(--text)',
      cursor: 'pointer',
  },
      actionBtnCol: {
        display: 'flex',
      alignItems: 'center',
      flexShrink: 0,
  },
      addRowBtn: {
        width: '24px',
      height: '24px',
      backgroundColor: '#FFFFFF',
      border: '1px solid #D6C2AC',
      borderRadius: '4px',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      cursor: 'pointer',
  },
      removeRowBtn: {
        width: '24px',
      height: '24px',
      backgroundColor: '#FFFFFF',
      border: '1px solid #EBC6C3',
      borderRadius: '4px',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      cursor: 'pointer',
  },

      billingActionsRow: {
        display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: '8px',
      paddingTop: '4px',
      borderTop: '1px solid #EAD2B8',
      position: 'relative',
      zIndex: 1,
  },
      billingInputsGroup: {
        display: 'flex',
      alignItems: 'center',
      gap: '6px',
      flexWrap: 'nowrap',
  },
      billingField: {
        display: 'flex',
      flexDirection: 'column',
      gap: '1px',
  },
      billingLabel: {
        fontSize: '8.5px',
      fontWeight: 800,
      letterSpacing: '0.4px',
      color: '#8C6339',
      textTransform: 'uppercase',
  },
      billingInput: {
        width: '68px',
      height: '24px',
      backgroundColor: '#FFFFFF',
      border: '1px solid #D6C2AC',
      borderRadius: '4px',
      padding: '0 5px',
      fontSize: '11.5px',
      fontWeight: 700,
      color: 'var(--text)',
  },
      dueDisplayBox: {
        height: '24px',
      display: 'flex',
      alignItems: 'center',
      fontSize: '13px',
      fontWeight: 800,
      padding: '0 4px',
  },
      actionButtonsGroup: {
        display: 'flex',
      alignItems: 'center',
      gap: '5px',
  },
      cancelDraftBtn: {
        height: '26px',
      padding: '0 8px',
      backgroundColor: '#FFFFFF',
      border: '1px solid #D6C2AC',
      borderRadius: '4px',
      fontSize: '11px',
      fontWeight: 600,
      color: 'var(--text)',
      cursor: 'pointer',
  },
      saveOnlyBtn: {
        height: '26px',
      padding: '0 10px',
      backgroundColor: 'var(--surface-alt)',
      border: '1px solid var(--border)',
      borderRadius: '4px',
      fontSize: '11px',
      fontWeight: 700,
      color: 'var(--primary)',
      display: 'flex',
      alignItems: 'center',
      gap: '4px',
      cursor: 'pointer',
  },
      saveAndPrintBtn: {
        height: '26px',
      padding: '0 12px',
      backgroundColor: 'var(--primary)',
      border: 'none',
      borderRadius: '4px',
      fontSize: '11px',
      fontWeight: 700,
      color: '#FFFFFF',
      display: 'flex',
      alignItems: 'center',
      gap: '5px',
      cursor: 'pointer',
  },
      shortcutPill: {
        fontSize: '10px',
      fontWeight: 700,
      backgroundColor: '#EEF2F6',
      color: '#475569',
      padding: '1px 5px',
      borderRadius: '4px',
      marginLeft: '4px',
      border: '1px solid #CBD5E1',
  },
      shortcutPillLight: {
        fontSize: '10px',
      fontWeight: 700,
      backgroundColor: 'rgba(255, 255, 255, 0.22)',
      color: '#FFFFFF',
      padding: '1px 5px',
      borderRadius: '4px',
      marginLeft: '4px',
      border: '1px solid rgba(255, 255, 255, 0.35)',
  },

      // Dragger Bars
      verticalDraggerBar: {
        width: '8px',
      cursor: 'col-resize',
      position: 'relative',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: '4px',
      flexShrink: 0,
      transition: 'background-color 0.15s ease',
      userSelect: 'none',
  },
      draggerGripV: {
        display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      width: '100%',
      pointerEvents: 'none',
  },
      horizontalDraggerBar: {
        height: '14px',
      cursor: 'row-resize',
      position: 'relative',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: '4px',
      margin: '2px 0',
      flexShrink: 0,
      transition: 'background-color 0.15s ease',
      userSelect: 'none',
  },
      draggerGripH: {
        display: 'flex',
      alignItems: 'center',
      gap: '6px',
      pointerEvents: 'none',
  },
      draggerHintText: {
        fontSize: '9px',
      color: 'var(--text-muted)',
      fontWeight: 600,
      letterSpacing: '0.2px',
  },

      // Visit History Pane
      visitHistoryPane: {
        display: 'flex',
      flexDirection: 'column',
      minWidth: '240px',
      flex: 1,
      height: '100%',
      minHeight: 0,
      overflowY: 'auto',
  },
      historyListSection: {
        display: 'flex',
      flexDirection: 'column',
      gap: '6px',
  },
      historySectionHeaderRow: {
        display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'center',
  },
      historySectionSubTitle: {
        fontSize: '12px',
      fontWeight: 700,
      color: 'var(--text)',
      margin: 0,
  },
      emptyState: {
        backgroundColor: '#FFFFFF',
      border: '1px dashed var(--border)',
      borderRadius: '6px',
      padding: '12px',
      textAlign: 'center',
      fontSize: '11px',
      color: 'var(--text-muted)',
  },
      visitsListGrid: {
        display: 'flex',
      flexDirection: 'column',
      gap: '6px',
  },
      visitHistoryCard: {
        backgroundColor: '#FFFFFF',
      border: '1px solid #E2E8F0',
      borderLeft: '3px solid #146B5C',
      borderRadius: '6px',
      padding: '6px 10px',
      display: 'flex',
      flexDirection: 'column',
      gap: '4px',
      boxShadow: '0 1px 2px rgba(15, 23, 42, 0.04)',
      transition: 'all 0.15s ease',
  },
      visitCardHeader: {
        display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: '6px',
      paddingBottom: '3px',
      borderBottom: '1px solid #F1F5F9',
  },
      visitCardDate: {
        display: 'flex',
      alignItems: 'center',
      gap: '6px',
      fontSize: '11px',
      color: '#0F172A',
      flexWrap: 'wrap',
  },
      visitDateText: {
        fontWeight: 700,
      fontSize: '11.5px',
      color: '#0F172A',
  },
      vitalsBadgeBP: {
        backgroundColor: '#EFF6FF',
      border: '1px solid #BFDBFE',
      color: '#1D4ED8',
      fontSize: '9.5px',
      fontWeight: 600,
      padding: '1px 6px',
      borderRadius: '10px',
  },
      vitalsBadgeSugar: {
        backgroundColor: '#FFFBEB',
      border: '1px solid #FDE68A',
      color: '#B45309',
      fontSize: '9.5px',
      fontWeight: 600,
      padding: '1px 6px',
      borderRadius: '10px',
  },
      vitalsBadgeOther: {
        backgroundColor: '#FAF5FF',
      border: '1px solid #E9D5FF',
      color: '#7E22CE',
      fontSize: '9.5px',
      fontWeight: 600,
      padding: '1px 6px',
      borderRadius: '10px',
  },
      visitCardActions: {
        display: 'flex',
      alignItems: 'center',
      gap: '4px',
      flexWrap: 'wrap',
  },
      visitDueBadge: {
        fontSize: '9.5px',
      fontWeight: 700,
      padding: '1px 6px',
      borderRadius: '10px',
      border: '1px solid transparent',
  },
      editVisitBtn: {
        display: 'inline-flex',
      alignItems: 'center',
      gap: '3px',
      backgroundColor: '#F8FAFC',
      border: '1px solid #CBD5E1',
      color: '#334155',
      fontSize: '10px',
      fontWeight: 600,
      padding: '2px 7px',
      borderRadius: '4px',
      cursor: 'pointer',
      transition: 'all 0.15s ease',
  },
      printPastRxBtn: {
        display: 'inline-flex',
      alignItems: 'center',
      gap: '3px',
      backgroundColor: '#EFF6FF',
      border: '1px solid #BFDBFE',
      color: '#1D4ED8',
      fontSize: '10px',
      fontWeight: 600,
      padding: '2px 7px',
      borderRadius: '4px',
      cursor: 'pointer',
      transition: 'all 0.15s ease',
  },
      deleteVisitBtn: {
        display: 'inline-flex',
      alignItems: 'center',
      gap: '3px',
      backgroundColor: '#FEF2F2',
      border: '1px solid #FECACA',
      color: '#DC2626',
      fontSize: '10px',
      fontWeight: 600,
      padding: '2px 7px',
      borderRadius: '4px',
      cursor: 'pointer',
      transition: 'all 0.15s ease',
  },
      complaintBlock: {
        backgroundColor: '#FFF7F7',
      border: '1px solid #FECACA',
      borderRadius: '4px',
      padding: '3px 8px',
      display: 'flex',
      alignItems: 'center',
      gap: '6px',
      flexWrap: 'wrap',
  },
      complaintHeaderRow: {
        display: 'inline-flex',
      alignItems: 'center',
      gap: '3px',
      flexShrink: 0,
  },
      complaintHeaderLabel: {
        fontSize: '10px',
      fontWeight: 800,
      color: '#B91C1C',
      textTransform: 'uppercase',
      letterSpacing: '0.2px',
  },
      investigationBlock: {
        backgroundColor: '#F0F9FF',
      border: '1px solid #BAE6FD',
      borderRadius: '4px',
      padding: '3px 8px',
      display: 'flex',
      alignItems: 'center',
      gap: '6px',
      flexWrap: 'wrap',
  },
      investigationHeaderRow: {
        display: 'inline-flex',
      alignItems: 'center',
      gap: '3px',
      flexShrink: 0,
  },
      investigationHeaderLabel: {
        fontSize: '10px',
      fontWeight: 800,
      color: '#0369A1',
      textTransform: 'uppercase',
      letterSpacing: '0.2px',
  },
      clinicalChipsRow: {
        display: 'inline-flex',
      alignItems: 'center',
      gap: '4px',
      flexWrap: 'wrap',
  },
      complaintChip: {
        backgroundColor: '#FFFFFF',
      border: '1px solid #FECACA',
      color: '#991B1B',
      fontSize: '10px',
      fontWeight: 700,
      padding: '1px 6px',
      borderRadius: '3px',
      boxShadow: '0 1px 1px rgba(0,0,0,0.02)',
  },
      investigationChip: {
        backgroundColor: '#FFFFFF',
      border: '1px solid #BAE6FD',
      color: '#0369A1',
      fontSize: '10px',
      fontWeight: 700,
      padding: '1px 6px',
      borderRadius: '3px',
      boxShadow: '0 1px 1px rgba(0,0,0,0.02)',
  },
      pastTreatmentsBlock: {
        backgroundColor: '#FFFDF9',
      border: '1px solid #FED7AA',
      borderRadius: '4px',
      padding: '3px 8px',
      display: 'flex',
      alignItems: 'center',
      gap: '6px',
      flexWrap: 'wrap',
  },
      treatmentHeaderRow: {
        display: 'inline-flex',
      alignItems: 'center',
      gap: '3px',
      flexShrink: 0,
  },
      treatmentHeaderLabel: {
        fontSize: '10px',
      fontWeight: 800,
      color: '#C2410C',
      textTransform: 'uppercase',
      letterSpacing: '0.2px',
  },
      treatmentChipsRow: {
        display: 'inline-flex',
      alignItems: 'center',
      gap: '4px',
      flexWrap: 'wrap',
  },
      treatmentChip: {
        backgroundColor: '#FFFFFF',
      border: '1px solid #FDBA74',
      color: '#9A3412',
      fontSize: '10px',
      fontWeight: 700,
      padding: '1px 6px',
      borderRadius: '3px',
      boxShadow: '0 1px 1px rgba(0,0,0,0.02)',
  },
      pastPrescriptionBlock: {
        backgroundColor: '#F0FDF4',
      border: '1px solid #BBF7D0',
      borderRadius: '4px',
      padding: '3px 8px',
      display: 'flex',
      alignItems: 'center',
      gap: '6px',
      flexWrap: 'wrap',
  },
      rxHeaderRow: {
        display: 'inline-flex',
      alignItems: 'center',
      gap: '3px',
      flexShrink: 0,
  },
      rxHeaderLabel: {
        fontSize: '10px',
      fontWeight: 800,
      color: '#15803D',
      textTransform: 'uppercase',
      letterSpacing: '0.2px',
  },
      pastRxChips: {
        display: 'inline-flex',
      flexWrap: 'wrap',
      gap: '4px',
  },
      rxCard: {
        display: 'inline-flex',
      alignItems: 'center',
      gap: '4px',
      backgroundColor: '#FFFFFF',
      border: '1px solid #86EFAC',
      borderRadius: '4px',
      padding: '1px 6px',
      fontSize: '10px',
      boxShadow: '0 1px 1px rgba(0,0,0,0.02)',
  },
      rxMedName: {
        fontWeight: 700,
      color: '#0F172A',
  },
      rxQtyBadge: {
        backgroundColor: '#F1F5F9',
      color: '#475569',
      fontSize: '9px',
      fontWeight: 600,
      padding: '0 4px',
      borderRadius: '3px',
  },
      rxDoseBadge: {
        backgroundColor: '#EFF6FF',
      border: '1px solid #BFDBFE',
      color: '#1D4ED8',
      fontSize: '9.5px',
      fontWeight: 700,
      padding: '0 4px',
      borderRadius: '3px',
      letterSpacing: '0.2px',
  },
      rxTimingBadge: {
        backgroundColor: '#FEF3C7',
      border: '1px solid #FDE68A',
      color: '#92400E',
      fontSize: '9px',
      fontWeight: 700,
      padding: '0 4px',
      borderRadius: '3px',
  },
      visitFinancialStrip: {
        display: 'flex',
      alignItems: 'center',
      gap: '6px',
      fontSize: '10px',
      color: '#64748B',
      paddingTop: '2px',
      borderTop: '1px dashed #E2E8F0',
  },
      stripDot: {
        color: '#CBD5E1',
      fontWeight: 700,
  },

      // Modals
      modalOverlay: {
        position: 'fixed',
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      backgroundColor: 'rgba(15, 23, 42, 0.65)',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      zIndex: 1000005,
      padding: '16px',
      boxSizing: 'border-box',
      backdropFilter: 'blur(2px)',
  },
      modalCard: {
        backgroundColor: '#FFFFFF',
      borderRadius: '8px',
      width: '100%',
      maxWidth: '520px',
      boxShadow: 'var(--shadow-lg)',
      overflow: 'hidden',
  },
      modalHeader: {
        display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'center',
      padding: '10px 14px',
      borderBottom: '1px solid var(--border)',
      backgroundColor: 'var(--surface-alt)',
  },
      modalHeaderTitle: {
        display: 'flex',
      alignItems: 'center',
      gap: '6px',
      fontSize: '14px',
      fontWeight: 700,
      color: 'var(--text)',
  },
      closeModalBtn: {
        background: 'none',
      border: 'none',
      cursor: 'pointer',
      color: 'var(--text-muted)',
      padding: '2px',
  },
      modalForm: {
        padding: '14px',
      display: 'flex',
      flexDirection: 'column',
      gap: '10px',
  },
      formGroup: {
        display: 'flex',
      flexDirection: 'column',
      gap: '4px',
  },
      formLabel: {
        fontSize: '11px',
      fontWeight: 700,
      color: 'var(--text)',
  },
      modalInput: {
        width: '100%',
      height: '34px',
      backgroundColor: '#FFFFFF',
      border: '1px solid var(--border)',
      borderRadius: '5px',
      padding: '0 10px',
      fontSize: '14px',
      fontWeight: 700,
      color: 'var(--text)',
  },
      formGrid2: {
        display: 'grid',
      gridTemplateColumns: '1fr 1fr',
      gap: '10px',
  },
      modalFooter: {
        display: 'flex',
      justifyContent: 'flex-end',
      gap: '8px',
      marginTop: '6px',
      paddingTop: '10px',
      borderTop: '1px solid var(--border)',
  },
      modalCancelBtn: {
        height: '30px',
      padding: '0 12px',
      backgroundColor: '#FFFFFF',
      border: '1px solid var(--border)',
      borderRadius: '5px',
      fontSize: '11px',
      fontWeight: 600,
      color: 'var(--text)',
      cursor: 'pointer',
  },
      modalSubmitBtn: {
        height: '30px',
      padding: '0 16px',
      backgroundColor: 'var(--primary)',
      border: 'none',
      borderRadius: '5px',
      fontSize: '11px',
      fontWeight: 700,
      color: '#FFFFFF',
      cursor: 'pointer',
  },
      modalBodyText: {
        padding: '14px',
      fontSize: '13px',
      color: 'var(--text)',
      lineHeight: '1.4',
  },
      dangerConfirmBtn: {
        height: '30px',
      padding: '0 14px',
      backgroundColor: 'var(--danger)',
      border: 'none',
      borderRadius: '5px',
      fontSize: '11px',
      fontWeight: 700,
      color: '#FFFFFF',
      cursor: 'pointer',
  },

      // Print Modal
      printModalCard: {
        backgroundColor: '#FFFFFF',
      borderRadius: '10px',
      width: '100%',
      maxWidth: '860px',
      height: '92vh',
      maxHeight: '92vh',
      display: 'flex',
      flexDirection: 'column',
      boxShadow: '0 25px 60px -12px rgba(0, 0, 0, 0.45)',
      overflow: 'hidden',
      position: 'relative',
      margin: 'auto',
  },
      printModalHeader: {
        display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'center',
      padding: '10px 16px',
      backgroundColor: 'var(--surface-alt)',
      borderBottom: '1px solid var(--border)',
      flexShrink: 0,
  },
      printClinicBadge: {
        display: 'flex',
      alignItems: 'center',
      gap: '6px',
      fontSize: '13px',
      fontWeight: 700,
      color: 'var(--primary)',
  },
      printActionButtons: {
        display: 'flex',
      alignItems: 'center',
      gap: '8px',
  },
      printTriggerBtn: {
        display: 'flex',
      alignItems: 'center',
      gap: '6px',
      backgroundColor: 'var(--primary)',
      color: '#FFFFFF',
      fontSize: '12px',
      fontWeight: 700,
      padding: '6px 14px',
      borderRadius: '5px',
      border: 'none',
      cursor: 'pointer',
      boxShadow: '0 2px 5px rgba(20, 107, 92, 0.25)',
  },
      printModalFooter: {
        display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'center',
      padding: '10px 16px',
      backgroundColor: 'var(--surface-alt)',
      borderTop: '1px solid var(--border)',
      flexShrink: 0,
  },
      printFooterCloseBtn: {
        padding: '6px 14px',
      borderRadius: '5px',
      border: '1px solid var(--border)',
      backgroundColor: '#FFFFFF',
      color: '#475569',
      fontSize: '12px',
      fontWeight: 600,
      cursor: 'pointer',
  },

      // Print Modal Interactive Controls Bar
      printControlPanel: {
        backgroundColor: '#F8FAF9',
      borderBottom: '1px solid var(--border)',
      padding: '8px 16px',
      display: 'flex',
      flexDirection: 'column',
      gap: '8px',
      flexShrink: 0,
  },
      printOptionRow: {
        display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      flexWrap: 'wrap',
      gap: '8px',
  },
      printOptionLabelCol: {
        display: 'flex',
      alignItems: 'center',
      gap: '6px',
  },
      printOptionHeading: {
        fontSize: '11.5px',
      fontWeight: 800,
      color: 'var(--text)',
      letterSpacing: '0.2px',
  },
      langPillsGroup: {
        display: 'flex',
      alignItems: 'center',
      gap: '6px',
  },
      langPillBtn: {
        display: 'inline-flex',
      alignItems: 'center',
      gap: '5px',
      padding: '4px 12px',
      borderRadius: '16px',
      border: '1px solid var(--border)',
      fontSize: '11px',
      cursor: 'pointer',
      transition: 'all 0.15s ease',
  },
      dietaryControlBox: {
        display: 'flex',
      flexDirection: 'column',
      gap: '6px',
      backgroundColor: '#FFFFFF',
      border: '1px solid var(--border)',
      borderRadius: '6px',
      padding: '8px 12px',
  },
      dietaryControlHeader: {
        display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
  },
      clearDietaryBtn: {
        background: 'none',
      border: 'none',
      color: 'var(--danger)',
      fontSize: '10.5px',
      fontWeight: 600,
      cursor: 'pointer',
      padding: '0 4px',
  },
      dietarySearchInput: {
        width: '100%',
      height: '30px',
      fontSize: '13.5px',
      fontWeight: 700,
      backgroundColor: 'var(--surface-alt)',
      border: '1px solid var(--border)',
      borderRadius: '4px',
      padding: '0 8px',
  },
      quickChipsWrapper: {
        display: 'flex',
      flexDirection: 'column',
      gap: '4px',
      marginTop: '2px',
  },
      quickChipsLabel: {
        fontSize: '10px',
      fontWeight: 700,
      color: 'var(--text-muted)',
      textTransform: 'uppercase',
      letterSpacing: '0.3px',
  },
      quickChipsRow: {
        display: 'flex',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: '5px',
  },
      masterDietaryChip: {
        display: 'inline-flex',
      alignItems: 'center',
      padding: '2px 8px',
      borderRadius: '12px',
      border: '1px solid var(--border)',
      fontSize: '10px',
      fontWeight: 600,
      cursor: 'pointer',
      transition: 'all 0.15s ease',
  },
      selectedDietaryPillsRow: {
        display: 'flex',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: '6px',
      marginTop: '2px',
      paddingTop: '4px',
      borderTop: '1px dashed var(--border)',
  },
      activeDietaryTag: {
        display: 'inline-flex',
      alignItems: 'center',
      gap: '4px',
      backgroundColor: '#D1FAE5',
      color: '#065F46',
      border: '1px solid #6EE7B7',
      padding: '1px 7px',
      borderRadius: '10px',
      fontSize: '10px',
      fontWeight: 600,
  },
      removeDietaryTagBtn: {
        background: 'none',
      border: 'none',
      color: '#047857',
      fontSize: '12px',
      fontWeight: 'bold',
      cursor: 'pointer',
      padding: 0,
      lineHeight: 1,
  },
      printHelpNotice: {
        fontSize: '10.5px',
      color: '#0E4F44',
      backgroundColor: '#E6F4EA',
      padding: '4px 8px',
      borderRadius: '4px',
      display: 'flex',
      alignItems: 'center',
      gap: '4px',
  },

      // Doctor's Letterpad Printable Paper Document (#printable-rx)
      cleanRxPaper: {
        padding: '24px 30px',
      overflowY: 'auto',
      backgroundColor: '#FFFFFF',
      color: '#000000',
      minHeight: 0,
      flex: 1,
      display: 'flex',
      flexDirection: 'column',
      gap: '10px',
      fontFamily: "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
      position: 'relative',
  },
      letterpadTopRow: {
        display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'flex-start',
      gap: '12px',
  },
      letterpadDocName: {
        fontSize: '27px',
      fontWeight: '900',
      color: '#0B63AC',
      letterSpacing: '0.4px',
      lineHeight: 1.1,
      fontFamily: "'Segoe UI', -apple-system, BlinkMacSystemFont, Roboto, sans-serif",
      textShadow: '0.5px 0.5px 0px rgba(11,99,172,0.15)',
  },
      letterpadDocSubRow: {
        display: 'flex',
      alignItems: 'baseline',
      gap: '6px',
      marginTop: '2px',
  },
      letterpadDocSpecialty: {
        fontSize: '12.5px',
      fontWeight: '800',
      color: '#0088CC',
      letterSpacing: '0.6px',
      textTransform: 'uppercase',
  },
      letterpadDocDegree: {
        fontSize: '11.5px',
      fontWeight: '700',
      color: '#334155',
  },
      letterpadRightContact: {
        textAlign: 'right',
      display: 'flex',
      flexDirection: 'column',
      gap: '2px',
      flexShrink: 0,
  },
      letterpadContactLine: {
        fontSize: '12px',
      fontWeight: '700',
      color: '#1E293B',
  },
      letterpadAddressBar: {
        backgroundColor: '#D4D8DC',
      border: '1px solid #CBD5E1',
      borderRadius: '3px',
      padding: '3px 8px',
      margin: '4px 0 6px 0',
      textAlign: 'center',
      fontSize: '10.5px',
      fontStyle: 'italic',
      fontWeight: '600',
      color: '#1E293B',
      letterSpacing: '0.2px',
  },
      letterpadForDateRow: {
        display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'baseline',
      padding: '3px 0 5px 0',
      position: 'relative',
      zIndex: 1,
  },
      photoPatientInfoBlock: {
        display: 'flex',
      flexDirection: 'column',
      gap: '4px',
      margin: '4px 0 6px 0',
      padding: '7px 11px',
      border: '1.5px solid #000000',
      borderRadius: '6px',
      position: 'relative',
      zIndex: 1,
  },
      photoPatientInfoRow: {
        display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'baseline',
      fontSize: '13px',
      color: '#000000',
  },
      photoPatientColLeft: {
        width: '58%',
      display: 'flex',
      alignItems: 'baseline',
      gap: '4px',
  },
      photoPatientColRight: {
        width: '42%',
      display: 'flex',
      alignItems: 'baseline',
      gap: '4px',
  },
      photoPatientLabel: {
        fontWeight: 800,
      fontSize: '13px',
      color: '#000000',
  },
      photoPatientValue: {
        fontWeight: 700,
      fontSize: '13px',
      color: '#000000',
  },
      photoPatientValueBold: {
        fontWeight: 900,
      fontSize: '13.5px',
      color: '#000000',
      textTransform: 'uppercase',
  },
      photoBlackDivider: {
        height: '1px',
      backgroundColor: '#000000',
      width: '100%',
      margin: '3px 0 5px 0',
      position: 'relative',
      zIndex: 1,
  },
      photoRxRow: {
        display: 'flex',
      alignItems: 'center',
      margin: '1px 0 3px 0',
      position: 'relative',
      zIndex: 1,
  },
      photoRxSymbol: {
        fontSize: '22px',
      fontWeight: 900,
      fontFamily: 'serif',
      color: '#000000',
      lineHeight: 1,
  },
      photoRxTable: {
        width: '100%',
      borderCollapse: 'collapse',
      tableLayout: 'fixed',
      fontSize: '12.5px',
      color: '#000000',
      position: 'relative',
      zIndex: 1,
  },
      photoRxTh: {
        padding: '5px 4px',
      color: '#000000',
      fontWeight: 800,
      fontSize: '12.5px',
      borderBottom: '1.5px solid #000000',
  },
      photoRxTr: {
        borderBottom: '1px solid #E2E8F0',
  },
      photoRxTdMedName: {
        padding: '7px 4px 7px 6px',
      fontSize: '13px',
      fontWeight: 900,
      color: '#000000',
      textTransform: 'uppercase',
      verticalAlign: 'middle',
  },
      photoRxTdQty: {
        padding: '7px 3px',
      fontSize: '13px',
      fontWeight: 900,
      color: '#000000',
      textAlign: 'center',
      verticalAlign: 'middle',
  },
      photoRxTdDose: {
        padding: '5px 6px',
      textAlign: 'center',
      verticalAlign: 'middle',
  },
      photoDoseMiniTable: {
        borderCollapse: 'collapse',
      tableLayout: 'fixed',
      width: '100%',
      border: '1px solid #000000',
      margin: '0 auto',
      fontSize: '10.5px',
      backgroundColor: '#FFFFFF',
  },
      photoDoseMiniTh: {
        padding: '2px 2px',
      borderRight: '1px solid #000000',
      borderBottom: '1px solid #000000',
      fontWeight: 800,
      fontSize: '10.5px',
      color: '#000000',
      textAlign: 'center',
      whiteSpace: 'nowrap',
  },
      photoDoseMiniTd: {
        padding: '2px 2px',
      borderRight: '1px solid #000000',
      borderBottom: '1px solid #000000',
      textAlign: 'center',
      fontWeight: 900,
      fontSize: '11.5px',
      color: '#000000',
      minWidth: '22px',
      height: '17px',
  },
      photoDashText: {
        fontSize: '14px',
      fontWeight: 800,
      color: '#000000',
  },
      photoRxTdInstruction: {
        padding: '7px 4px 7px 8px',
      fontSize: '12.5px',
      fontWeight: 800,
      color: '#000000',
      verticalAlign: 'middle',
  },
      photoAdviceBox: {
        border: '1px solid #000000',
      borderRadius: '4px',
      padding: '6px 10px',
      marginTop: '10px',
      marginBottom: '8px',
      fontSize: '11px',
      lineHeight: 1.45,
      backgroundColor: '#FFFFFF',
      position: 'relative',
      zIndex: 1,
  },
      photoAdviceTitle: {
        fontWeight: 800,
      textDecoration: 'underline',
      color: '#000000',
  },
      photoAdviceText: {
        fontWeight: 700,
      color: '#000000',
  },
      photoFooterDivider: {
        height: '1px',
      backgroundColor: '#CBD5E1',
      width: '100%',
      margin: '12px 0 6px 0',
      position: 'relative',
      zIndex: 1,
  },
      photoPharmacyBar: {
        display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      gap: '12px',
      padding: '4px 0',
      position: 'relative',
      zIndex: 1,
  },
      photoPharmacyPlus: {
        fontSize: '18px',
      fontWeight: 900,
      color: '#0F172A',
      lineHeight: 1,
  },
      photoPharmacyText: {
        fontSize: '15px',
      fontWeight: 800,
      fontStyle: 'italic',
      color: '#0B63AC',
      letterSpacing: '0.4px',
      fontFamily: "'Segoe UI', -apple-system, sans-serif",
  },
      letterpadPatientRow: {
        display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'flex-end',
      padding: '4px 0 8px 0',
      borderBottom: '1px solid #94A3B8',
      marginBottom: '8px',
      position: 'relative',
      zIndex: 1,
  },
      letterpadForUnderline: {
        fontWeight: '800',
      fontSize: '14px',
      color: '#000000',
      borderBottom: '1px dashed #64748B',
      paddingBottom: '1px',
      flex: 1,
      textTransform: 'uppercase',
  },
      letterpadDateUnderline: {
        fontWeight: '800',
      fontSize: '13px',
      color: '#000000',
      borderBottom: '1px dashed #64748B',
      paddingBottom: '1px',
      minWidth: '95px',
      textAlign: 'center',
  },
      letterpadClinicalBox: {
        display: 'flex',
      flexDirection: 'column',
      gap: '5px',
      padding: '4px 0 6px 0',
      borderBottom: '1px solid #94A3B8',
      marginBottom: '8px',
      position: 'relative',
      zIndex: 1,
  },
      letterpadClinicalRow: {
        display: 'flex',
      alignItems: 'baseline',
      gap: '20px',
      flexWrap: 'wrap',
  },
      letterpadVitalsItem: {
        display: 'flex',
      alignItems: 'baseline',
      gap: '6px',
      minWidth: '100px',
  },
      clinicalHeaderLabel: {
        fontSize: '11px',
      fontWeight: 900,
      color: '#000000',
      letterSpacing: '0.4px',
      textTransform: 'uppercase',
  },
      clinicalValueUnderline: {
        fontSize: '12px',
      fontWeight: 700,
      color: '#0F172A',
      borderBottom: '1px dashed #64748B',
      paddingBottom: '1px',
      minWidth: '40px',
  },
      letterpadTreatmentsComplaintsRow: {
        display: 'flex',
      alignItems: 'center',
      gap: '16px',
      flexWrap: 'wrap',
      marginTop: '2px',
  },
      letterpadTreatmentGroup: {
        display: 'flex',
      alignItems: 'center',
      gap: '6px',
  },
      letterpadTBox: {
        display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      border: '1.5px solid #000000',
      borderRadius: '3px',
      fontWeight: 900,
      fontSize: '11px',
      padding: '0 4px',
      height: '18px',
      backgroundColor: '#F8FAFC',
      color: '#000000',
      lineHeight: 1,
      letterSpacing: '0.5px',
  },
      letterpadTreatmentText: {
        fontSize: '11.5px',
      fontWeight: 700,
      color: '#0F172A',
  },
      letterpadComplaintGroup: {
        display: 'flex',
      alignItems: 'baseline',
      gap: '4px',
  },
      complaintBulletPoint: {
        fontSize: '14px',
      fontWeight: 900,
      color: '#000000',
      lineHeight: 1,
  },
      complaintTitleLabel: {
        fontSize: '11px',
      fontWeight: 900,
      color: '#000000',
      letterSpacing: '0.3px',
      textTransform: 'uppercase',
  },
      complaintTextValue: {
        fontSize: '11.5px',
      fontWeight: 700,
      color: '#0F172A',
  },
      letterpadPharmacyBar: {
        marginTop: '22px',
      padding: '6px 12px',
      borderTop: '1.5px solid #CBD5E1',
      backgroundColor: '#F8FAFC',
      display: 'flex',
      justifyContent: 'center',
      alignItems: 'center',
      gap: '12px',
      position: 'relative',
      zIndex: 1,
  },
      letterpadPharmacyPlus: {
        fontSize: '18px',
      fontWeight: '900',
      color: '#0B63AC',
      lineHeight: 1,
  },
      letterpadPharmacyText: {
        fontSize: '13.5px',
      fontWeight: '800',
      color: '#0B63AC',
      letterSpacing: '0.5px',
      textTransform: 'uppercase',
      fontFamily: "'Segoe UI', -apple-system, Roboto, sans-serif",
  },
      letterpadHeader: {
        textAlign: 'center',
      paddingBottom: '8px',
      marginBottom: '4px',
  },
      letterpadClinicTitle: {
        fontSize: '22px',
      fontWeight: '900',
      color: '#0D483E',
      letterSpacing: '1px',
      textTransform: 'uppercase',
      margin: '0 0 3px 0',
  },
      letterpadClinicSub: {
        fontSize: '11px',
      fontWeight: '500',
      color: '#4B5563',
      margin: '0 0 3px 0',
  },
      letterpadDoctorLine: {
        fontSize: '12px',
      fontWeight: '600',
      color: '#1F2937',
      margin: '0 0 8px 0',
  },
      letterpadDividerLine: {
        height: '2.5px',
      backgroundColor: '#146B5C',
      width: '100%',
      margin: '0 auto',
  },
      letterpadPatientGrid: {
        display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'baseline',
      padding: '6px 0',
      flexWrap: 'wrap',
      gap: '8px',
  },
      letterpadPatientDivider: {
        height: '1px',
      backgroundColor: '#CBD5E1',
      width: '100%',
      marginBottom: '6px',
  },
      cleanPatientBlock: {
        display: 'flex',
      alignItems: 'baseline',
      gap: '8px',
      flexWrap: 'wrap',
  },
      cleanLabel: {
        fontSize: '12px',
      fontWeight: 800,
      color: '#000000',
      letterSpacing: '0.4px',
      textTransform: 'uppercase',
  },
      cleanPatientName: {
        fontSize: '16px',
      fontWeight: 800,
      color: '#000000',
      textTransform: 'uppercase',
      letterSpacing: '0.2px',
  },
      cleanAge: {
        fontSize: '12px',
      fontWeight: 600,
      color: '#333333',
  },
      cleanDateBlock: {
        display: 'flex',
      alignItems: 'baseline',
      gap: '6px',
  },
      cleanDateValue: {
        fontSize: '13.5px',
      fontWeight: 700,
      color: '#000000',
  },
      cleanRxBody: {
        display: 'flex',
      flexDirection: 'column',
      gap: '8px',
      marginTop: '2px',
  },
      cleanRxTitleRow: {
        display: 'flex',
      alignItems: 'center',
      gap: '8px',
      marginBottom: '2px',
  },
      cleanRxSymbol: {
        fontSize: '24px',
      fontWeight: 900,
      color: '#146B5C',
      fontFamily: 'serif',
      lineHeight: 1,
  },
      cleanRxTitle: {
        fontSize: '13px',
      fontWeight: 800,
      color: '#0D483E',
      letterSpacing: '0.4px',
  },
      cleanRxTable: {
        width: '100%',
      borderCollapse: 'collapse',
      fontSize: '11.5px',
      color: '#000000',
      marginTop: '2px',
  },
      cleanTh: {
        padding: '7px 8px',
      backgroundColor: '#F3F4F6',
      border: '1px solid #000000',
      color: '#000000',
      fontWeight: 800,
      fontSize: '11px',
      letterSpacing: '0.3px',
  },
      cleanTd: {
        padding: '7px 8px',
      border: '1px solid #000000',
      color: '#000000',
      verticalAlign: 'middle',
  },
      cleanMedName: {
        fontSize: '12.5px',
      fontWeight: 800,
      color: '#000000',
  },
      dosageCellWrapper: {
        display: 'flex',
      flexDirection: 'column',
      gap: '3px',
  },
      dosageHeaderRow: {
        display: 'flex',
      alignItems: 'center',
      gap: '6px',
      flexWrap: 'wrap',
  },
      dosePillBadge: {
        fontSize: '11px',
      fontWeight: '800',
      color: '#0F172A',
      backgroundColor: '#F1F5F9',
      padding: '1px 6px',
      borderRadius: '4px',
      border: '1px solid #CBD5E1',
      letterSpacing: '0.6px',
  },
      timingPillBadge: {
        fontSize: '10px',
      fontWeight: '700',
      padding: '1px 6px',
      borderRadius: '4px',
      border: '1px solid transparent',
  },
      humanDoseInstruction: {
        fontSize: '11px',
      fontWeight: '700',
      color: '#0D483E',
      marginTop: '1px',
  },
      letterpadFooterRow: {
        marginTop: '20px',
      paddingTop: '14px',
      borderTop: '1px dashed #CBD5E1',
      display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'flex-end',
      flexWrap: 'wrap',
      gap: '14px',
  },
      letterpadFooterAdviceCol: {
        flex: 1,
      minWidth: '200px',
  },
      letterpadFooterAdviceText: {
        margin: 0,
      fontSize: '11px',
      fontWeight: '600',
      color: '#4B5563',
  },
      letterpadFooterTimingsText: {
        margin: '3px 0 0 0',
      fontSize: '10.5px',
      fontWeight: '500',
      color: '#64748B',
  },
      letterpadSignCol: {
        textAlign: 'center',
      minWidth: '170px',
  },
      letterpadCursiveSignature: {
        fontFamily: '"Brush Script MT", cursive, sans-serif',
      fontSize: '22px',
      color: '#0D483E',
      display: 'block',
      lineHeight: 1,
      marginBottom: '2px',
  },
      letterpadSignLine: {
        height: '1px',
      backgroundColor: '#0D483E',
      width: '140px',
      margin: '2px auto 4px auto',
  },
      letterpadSignName: {
        fontSize: '12px',
      fontWeight: '800',
      color: '#111827',
      display: 'block',
  },
      letterpadSignRole: {
        fontSize: '10px',
      fontWeight: '600',
      color: '#4B5563',
      display: 'block',
  },
      cleanTimingBadge: {
        display: 'inline-block',
      padding: '2px 8px',
      borderRadius: '4px',
      fontSize: '11px',
      fontWeight: 700,
      backgroundColor: '#F3F4F6',
      color: '#000000',
      border: '1px solid #000000',
  },
      cleanDietaryBox: {
        marginTop: '14px',
      padding: '9px 12px',
      border: '1.5px solid #0D483E',
      borderRadius: '6px',
      backgroundColor: '#F0FDF4',
  },
      cleanDietaryTitle: {
        fontSize: '11.5px',
      fontWeight: 800,
      color: '#0D483E',
      letterSpacing: '0.3px',
      marginBottom: '5px',
      display: 'block',
  },
      cleanDietaryList: {
        margin: 0,
      paddingLeft: '18px',
      display: 'flex',
      flexDirection: 'column',
      gap: '3px',
  },
      cleanDietaryItem: {
        fontSize: '11.5px',
      fontWeight: 600,
      color: '#166534',
      lineHeight: '1.4',
  },

      // Due Breakdown Modals
      dueModalCard: {
        backgroundColor: '#FFFFFF',
      borderRadius: '8px',
      width: '100%',
      maxWidth: '720px',
      maxHeight: '90vh',
      display: 'flex',
      flexDirection: 'column',
      boxShadow: 'var(--shadow-lg)',
      overflow: 'hidden',
  },
      dueModalHeader: {
        display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'center',
      padding: '12px 16px',
      borderBottom: '1px solid #E2E8F0',
      backgroundColor: '#F8FAFC',
  },
      dueModalTitle: {
        fontSize: '14px',
      fontWeight: 700,
      color: '#0F172A',
      margin: 0,
  },
      dueModalSubtitle: {
        fontSize: '11px',
      color: '#64748B',
      margin: '3px 0 0 0',
  },
      dueModalStatsRow: {
        display: 'grid',
      gridTemplateColumns: 'repeat(3, 1fr)',
      gap: '8px',
      padding: '10px 16px',
      backgroundColor: '#FAFAFA',
      borderBottom: '1px solid #E2E8F0',
  },
      dueKpiCard: {
        display: 'flex',
      flexDirection: 'column',
      gap: '2px',
      padding: '8px 10px',
      backgroundColor: '#FFFFFF',
      border: '1px solid #E2E8F0',
      borderRadius: '6px',
      textAlign: 'center',
  },
      dueKpiLabel: {
        fontSize: '9.5px',
      fontWeight: 800,
      letterSpacing: '0.4px',
      color: '#64748B',
      textTransform: 'uppercase',
  },
      dueKpiValue: {
        fontSize: '16px',
      fontWeight: 800,
      color: '#0F172A',
  },
      dueFilterRow: {
        display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'center',
      padding: '8px 16px',
      borderBottom: '1px solid #F1F5F9',
      backgroundColor: '#FFFFFF',
      flexWrap: 'wrap',
      gap: '8px',
  },
      dueFilterBtn: {
        display: 'inline-flex',
      alignItems: 'center',
      gap: '4px',
      padding: '3px 10px',
      borderRadius: '12px',
      border: 'none',
      fontSize: '11px',
      fontWeight: 600,
      cursor: 'pointer',
      transition: 'all 0.15s ease',
  },
      dueTableWrap: {
        flex: 1,
      overflowY: 'auto',
      padding: '0 16px',
      maxHeight: '340px',
  },
      dueTable: {
        width: '100%',
      borderCollapse: 'collapse',
      fontSize: '11px',
  },
      dueTableHeadTr: {
        backgroundColor: '#F8FAFC',
      borderBottom: '1px solid #E2E8F0',
      position: 'sticky',
      top: 0,
      zIndex: 1,
  },
      dueTh: {
        padding: '8px 6px',
      fontSize: '10px',
      fontWeight: 700,
      color: '#64748B',
      letterSpacing: '0.3px',
      textAlign: 'left',
  },
      dueTableTr: {
        borderBottom: '1px solid #F1F5F9',
      transition: 'background-color 0.1s ease',
  },
      dueTd: {
        padding: '8px 6px',
      verticalAlign: 'middle',
  },
      dueStatusBadge: {
        display: 'inline-flex',
      alignItems: 'center',
      padding: '2px 8px',
      borderRadius: '12px',
      fontSize: '10px',
      fontWeight: 600,
      border: '1px solid',
  },
      dueActionBtn: {
        display: 'inline-flex',
      alignItems: 'center',
      gap: '3px',
      backgroundColor: '#EFF6FF',
      border: '1px solid #BFDBFE',
      color: '#1D4ED8',
      fontSize: '10px',
      fontWeight: 600,
      padding: '3px 8px',
      borderRadius: '4px',
      cursor: 'pointer',
  },
      dueEmptyBox: {
        display: 'flex',
      flexDirection: 'column',
      alignItems: 'center',
      justifyContent: 'center',
      gap: '8px',
      padding: '36px 16px',
      backgroundColor: '#F0FDF4',
      borderRadius: '6px',
      margin: '16px 0',
  },
      dueModalFooter: {
        display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'center',
      padding: '10px 16px',
      borderTop: '1px solid #E2E8F0',
      backgroundColor: '#F8FAFC',
  },
};
