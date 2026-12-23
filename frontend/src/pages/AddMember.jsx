import React, { useState, useEffect } from 'react';
import { familyAPI, patientAPI } from '../services/api';
import { MasterDataInput } from '../components/common/MasterDataInput';
import { useDebounce } from '../hooks/useDebounce';
import { useRealtimeRefresh } from '../hooks/useRealtimeRefresh';
import { calculateContinuousAge } from '../utils/ageUtils';
import {
  UserPlus,
  Users,
  Search,
  CheckCircle,
  AlertCircle,
  Phone,
  MapPin,
  ArrowRight,
  X,
  RotateCcw,
} from 'lucide-react';

const BLOOD_GROUPS = [
  '-- Select --',
  'A+',
  'A-',
  'B+',
  'B-',
  'O+',
  'O-',
  'AB+',
  'AB-',
];

const GENDER_OPTIONS = ['Male', 'Female', 'Other'];

const COMMON_RELATIONS = [
  'Spouse',
  'Wife',
  'Husband',
  'Son',
  'Daughter',
  'Father',
  'Mother',
  'Brother',
  'Sister',
  'Other',
];

export const AddMember = ({ initialFamilyId, onProceedToCaseEntry, onNavigateToFamilyHead }) => {
  const [families, setFamilies] = useState([]);
  const [selectedFamily, setSelectedFamily] = useState(null);
  const [familyMembers, setFamilyMembers] = useState([]);
  const [loadingMembers, setLoadingMembers] = useState(false);
  const [familySearch, setFamilySearch] = useState('');
  const debouncedFamilySearch = useDebounce(familySearch, 80);
  const [loadingFamilies, setLoadingFamilies] = useState(false);
  const [familyHighlightIndex, setFamilyHighlightIndex] = useState(0);

  // Member Form State
  const [formData, setFormData] = useState({
    name: '',
    age: '',
    dob: '',
    gender: '',
    bloodGroup: '',
    allergy: '',
    houseNo: '',
    area: '',
    phone: '',
  });

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [successMessage, setSuccessMessage] = useState('');

  // Fetch all families or search matches
  const loadFamilies = async (search = '') => {
    try {
      setLoadingFamilies(true);
      const res = await familyAPI.getAll(search);
      if (res.success) {
        const list = res.data || [];
        setFamilies(list);
        setFamilyHighlightIndex(0); // Automatically select first match

        // Pre-select only if explicitly passed via initialFamilyId
        if (initialFamilyId && !selectedFamily) {
          const match = list.find((f) => f.familyId === initialFamilyId);
          if (match) selectFamily(match);
        }
      }
    } catch (err) {
      console.error('Error loading families:', err);
    } finally {
      setLoadingFamilies(false);
    }
  };

  useEffect(() => {
    loadFamilies(debouncedFamilySearch);
  }, [debouncedFamilySearch]);

  useRealtimeRefresh(['family', 'patient'], () => {
    loadFamilies(debouncedFamilySearch);
    if (selectedFamily?.familyId) {
      familyAPI
        .getById(selectedFamily.familyId)
        .then((res) => {
          if (res?.success && Array.isArray(res.members)) {
            setFamilyMembers(res.members);
          }
        })
        .catch(() => {});
    }
  });

  // Pre-select family head whenever initialFamilyId is passed from navigation
  useEffect(() => {
    if (initialFamilyId) {
      familyAPI
        .getById(initialFamilyId)
        .then((res) => {
          if (res.success && res.family) {
            selectFamily({ ...res.family, members: res.members || res.family.members || [] });
          }
        })
        .catch((err) => {
          console.warn('Could not load family by initialFamilyId:', err);
        });
    }
  }, [initialFamilyId]);

  // When a family head is selected, pre-fill common reusable fields (House No, Society, Area, Phone)
  const selectFamily = (fam) => {
    setSelectedFamily(fam);
    setFamilySearch('');
    setErrorMessage('');
    setSuccessMessage('');

    const initialMembers = Array.isArray(fam.members) ? fam.members : [];
    setFamilyMembers(initialMembers);
    if (fam?.familyId) {
      setLoadingMembers(true);
      familyAPI
        .getById(fam.familyId)
        .then((res) => {
          if (res?.success && Array.isArray(res.members)) {
            setFamilyMembers(res.members);
          }
        })
        .catch(() => {})
        .finally(() => setLoadingMembers(false));
    }

    setFormData((prev) => ({
      ...prev,
      houseNo: fam.houseNo || fam.headPatientId?.houseNo || '',
      area: fam.area || '',
      phone: fam.phone || '',
    }));
  };

  const handleInputChange = (field, value) => {
    setFormData((prev) => ({
      ...prev,
      [field]: value,
    }));
  };

  const handleResetForm = () => {
    setFormData({
      name: '',
      age: '',
      dob: '',
      gender: '',
      bloodGroup: '',
      allergy: '',
      houseNo: selectedFamily?.houseNo || selectedFamily?.headPatientId?.houseNo || '',
      area: selectedFamily?.area || '',
      phone: selectedFamily?.phone || '',
    });
    setErrorMessage('');
  };

  // Submit and redirect to patient record for case entry
  const handleSubmit = async (e) => {
    if (e) e.preventDefault();
    setErrorMessage('');
    setSuccessMessage('');

    if (!selectedFamily) {
      setErrorMessage('Please search and select a Family Head first.');
      return;
    }

    if (!formData.name.trim()) {
      setErrorMessage('Please enter Member Full Name.');
      return;
    }

    if (!String(formData.age || '').trim()) {
      setErrorMessage('Please enter Age.');
      return;
    }

    if (!String(formData.area || '').trim()) {
      setErrorMessage('Please enter Area / Location.');
      return;
    }

    try {
      setIsSubmitting(true);
      const allergiesList = formData.allergy
        .split(',')
        .map((a) => a.trim())
        .filter(Boolean);

      const payload = {
        familyId: selectedFamily.familyId,
        name: formData.name.trim(),
        relation: 'Member',
        age: formData.age.trim(),
        dob: formData.dob || '',
        ageRecordedAt: formData.age ? new Date().toISOString() : undefined,
        gender: formData.gender || '',
        bloodGroup: formData.bloodGroup === '-- Select --' ? '' : formData.bloodGroup,
        allergies: allergiesList,
        houseNo: formData.houseNo.trim(),
        area: formData.area.trim(),
        phone: formData.phone.trim(),
      };

      const res = await patientAPI.addMember(payload);

      if (res.success && res.patient) {
        setSuccessMessage(
          `Member "${res.patient.name}" (${res.patient.patientId}) registered successfully! Redirecting to Case Entry...`
        );

        // Immediate redirect to Patient Record (F3) with this newly registered member
        setTimeout(() => {
          if (onProceedToCaseEntry) {
            onProceedToCaseEntry(res.patient, res.family);
          }
        }, 500);
      }
    } catch (err) {
      const msg =
        err.response?.data?.message || err.message || 'Failed to add family member';
      setErrorMessage(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && e.ctrlKey) {
      handleSubmit(e);
    }
  };

  return (
    <div style={styles.container} onKeyDown={handleKeyDown}>
      {/* Top Header Row Matching Uploaded Image */}
      <div style={styles.pageHeaderRow}>
        <h2 style={styles.pageTitle}>Add Family Member</h2>
        <div style={styles.registrationBadgePill}>
          <UserPlus size={14} color="var(--primary)" />
          <span>Member Registration</span>
        </div>
      </div>

      {/* Top Search Card: SEARCH FAMILY HEAD * */}
      <div style={styles.searchCard}>
        <div style={styles.searchLabelWrap}>
          <Search size={14} color="var(--text)" />
          <span style={styles.searchLabel}>SEARCH FAMILY HEAD *</span>
        </div>

        <div style={styles.searchInputWrapper}>
          <Search size={15} color="var(--text-muted)" style={styles.searchIcon} />
          <input
            type="text"
            placeholder="Type family head name, FAM ID, society, or area..."
            value={familySearch}
            onChange={(e) => setFamilySearch(e.target.value)}
            onKeyDown={(e) => {
              const list = families.slice(0, 4);
              if (e.key === 'ArrowDown') {
                if (list.length > 0) {
                  e.preventDefault();
                  setFamilyHighlightIndex((prev) => (prev < list.length - 1 ? prev + 1 : 0));
                }
              } else if (e.key === 'ArrowUp') {
                if (list.length > 0) {
                  e.preventDefault();
                  setFamilyHighlightIndex((prev) => (prev > 0 ? prev - 1 : list.length - 1));
                }
              } else if (e.key === 'Enter') {
                if (list.length > 0) {
                  e.preventDefault();
                  const chosen = list[familyHighlightIndex] || list[0];
                  if (chosen) selectFamily(chosen);
                }
              }
            }}
            style={styles.searchInput}
          />
          {familySearch && (
            <button
              type="button"
              onClick={() => setFamilySearch('')}
              style={styles.clearBtn}
            >
              <X size={14} color="var(--text-muted)" />
            </button>
          )}
        </div>

        {/* RECENT / MATCHING FAMILIES (CLICK TO SELECT) - Hidden when family is selected, visible when searching */}
        {(!selectedFamily || familySearch.trim() !== '') && (
          <div style={styles.recentSection}>
            <span style={styles.recentLabel}>
              {familySearch.trim()
                ? ''
                : 'RECENT FAMILIES:'}
            </span>

            {loadingFamilies ? (
              <div style={styles.loadingText}>Searching families...</div>
            ) : families.length === 0 ? (
              <div style={styles.noFamiliesFound}>
                <span>No matching family heads found.</span>
                {onNavigateToFamilyHead && (
                  <button
                    type="button"
                    onClick={onNavigateToFamilyHead}
                    style={styles.registerNewHeadBtn}
                  >
                    + Register Family Head (F1)
                  </button>
                )}
              </div>
            ) : (
              <div style={styles.familyCardsList}>
                {families.slice(0, 4).map((fam, idx) => {
                  const isSelected = selectedFamily?.familyId === fam.familyId;
                  const isHighlighted = idx === familyHighlightIndex;
                  return (
                    <div
                      key={fam._id || fam.familyId}
                      onClick={() => selectFamily(fam)}
                      onMouseEnter={() => setFamilyHighlightIndex(idx)}
                      style={{
                        ...styles.familyCardItem,
                        borderColor: isHighlighted
                          ? 'var(--primary)'
                          : isSelected
                            ? 'var(--primary)'
                            : 'var(--border)',
                        backgroundColor: isHighlighted
                          ? 'var(--primary-soft)'
                          : isSelected
                            ? 'var(--primary-soft)'
                            : '#FFFFFF',
                        borderLeft: isHighlighted
                          ? '4px solid var(--primary)'
                          : '1px solid var(--border)',
                        cursor: 'pointer',
                      }}
                    >
                      <div style={styles.familyCardLeft}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <h4 style={styles.familyCardHeadName}>{fam.headName}</h4>
                          {isHighlighted
                            // && (
                            // <span style={{
                            //   fontSize: '0.68rem',
                            //   backgroundColor: 'var(--primary)',
                            //   color: '#FFFFFF',
                            //   padding: '1px 6px',
                            //   borderRadius: '4px',
                            //   fontWeight: 700,
                            // }}>
                            //   ↵ Enter
                            // </span>
                            // )
                          }
                        </div>
                        <div style={styles.familyCardMetaRow}>
                          <span>&bull; {fam.membersCount || 1} Member(s)</span>
                          {fam.phone && (
                            <>
                              <span>&bull;</span>
                              <span style={styles.phoneMeta}>📞 {fam.phone}</span>
                            </>
                          )}
                          {fam.area && (
                            <>
                              <span>&bull;</span>
                              <span>{fam.area}</span>
                            </>
                          )}
                        </div>
                      </div>

                      <div style={styles.familyCardRight}>
                        <div style={styles.famIdPillBtn}>
                          <span>FAM {fam.familyId} &rarr;</span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* CONDITIONAL BOTTOM VIEW:
          1. If NO Family Head selected -> Show Mint/Teal Empty Prompt Card matching uploaded image
          2. If Family Head IS selected -> Show Member Registration Form matching reference image
      */}
      {!selectedFamily ? (
        <div style={styles.emptyPromptCard}>
          <div style={styles.emptySearchCircle}>
            <Search size={26} color="var(--primary)" />
          </div>
          <h3 style={styles.emptyPromptTitle}>
            Search and select a Family Head above
          </h3>
          <p style={styles.emptyPromptSub}>
            Once a family head is selected, the member details form will appear.
          </p>
        </div>
      ) : (
        <div style={styles.formCard}>
          {/* Active Family Head Banner */}
          <div style={styles.activeHeadBanner}>
            <div style={styles.activeHeadLeft}>
              <span style={styles.selectedFamBadge}>FAM-{selectedFamily.familyId}</span>
              <div>
                <span style={styles.selectedHeadLabel}>Selected Family Head:</span>
                <strong style={styles.selectedHeadName}>{selectedFamily.headName}</strong>
                <span style={styles.selectedHeadLocation}>
                  {selectedFamily.area || ''}
                  {selectedFamily.phone ? ` • 📞 ${selectedFamily.phone}` : ''}
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                setSelectedFamily(null);
                setFamilyMembers([]);
              }}
              style={styles.changeHeadBtn}
              title="Select a different family head"
            >
              <RotateCcw size={13} />
              <span>Change Head</span>
            </button>
          </div>

          {/* Linked Family Members List */}
          <div
            style={{
              padding: '10px 14px',
              backgroundColor: '#F8FAFC',
              border: '1px solid #E2E8F0',
              borderRadius: '8px',
              marginBottom: '12px',
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                marginBottom: '8px',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <Users size={14} color="var(--primary)" />
                <span style={{ fontSize: '11.5px', fontWeight: 800, color: '#0F172A', letterSpacing: '0.3px' }}>
                  LINKED FAMILY MEMBERS ({familyMembers.length})
                </span>
              </div>
              {loadingMembers && (
                <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>Refreshing...</span>
              )}
            </div>

            {familyMembers.length === 0 ? (
              <div style={{ fontSize: '12px', color: 'var(--text-muted)', fontStyle: 'italic' }}>
                {loadingMembers ? 'Loading family members...' : 'No patient records linked yet to this family head.'}
              </div>
            ) : (
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  gap: '8px',
                }}
              >
                {familyMembers.map((m) => (
                  <button
                    key={m.patientId || m._id}
                    type="button"
                    onClick={() => onProceedToCaseEntry && onProceedToCaseEntry(m, selectedFamily)}
                    title="Click to open this member in Patient Record"
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '8px',
                      padding: '6px 10px',
                      borderRadius: '6px',
                      border: '1px solid #CBD5E1',
                      backgroundColor: '#FFFFFF',
                      cursor: onProceedToCaseEntry ? 'pointer' : 'default',
                      textAlign: 'left',
                      fontSize: '12px',
                      color: '#0F172A',
                    }}
                  >
                    <span style={{ fontWeight: 700 }}>{m.name}</span>
                    {m.isHead && (
                      <span
                        style={{
                          fontSize: '10px',
                          fontWeight: 700,
                          padding: '1px 5px',
                          borderRadius: '4px',
                          backgroundColor: 'var(--primary-soft)',
                          color: 'var(--primary)',
                        }}
                      >
                        HEAD
                      </span>
                    )}
                    <span style={{ fontSize: '11px', color: '#0D5C4E', fontWeight: 600 }}>
                      {m.patientId}
                    </span>
                    {(m.age || m.gender) && (
                      <span style={{ fontSize: '11px', color: '#64748B' }}>
                        {[m.age, m.gender].filter(Boolean).join(' • ')}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Success / Error Messages */}
          {successMessage && (
            <div style={styles.successBox}>
              <CheckCircle size={16} color="var(--primary)" />
              <span style={styles.successText}>{successMessage}</span>
            </div>
          )}

          {errorMessage && (
            <div style={styles.errorBox}>
              <AlertCircle size={16} color="var(--danger)" />
              <span style={styles.errorText}>{errorMessage}</span>
            </div>
          )}

          {/* Registration Form */}
          <form onSubmit={handleSubmit} style={styles.form}>
            {/* ROW 1: MEMBER FULL NAME * */}
            <div style={styles.inputGroup}>
              <label style={styles.label}>
                MEMBER FULL NAME <span style={styles.requiredMark}>*</span>
              </label>
              <input
                type="text"
                required
                value={formData.name}
                onChange={(e) => handleInputChange('name', e.target.value)}
                style={styles.inputHighlight}
                autoFocus
              />
            </div>

            {/* ROW 2: AGE, DOB, GENDER, BLOOD GROUP */}
            <div
              className="cms-grid-responsive"
              style={{ ...styles.grid3, gridTemplateColumns: '0.75fr 1.1fr 1fr 1fr' }}
            >
              <div style={styles.inputGroup}>
                <label style={styles.label}>
                  AGE <span style={styles.requiredMark}>*</span>
                </label>
                <input
                  type="text"
                  required
                  value={formData.age}
                  onChange={(e) => handleInputChange('age', e.target.value)}
                  style={styles.input}
                />
              </div>

              <div style={styles.inputGroup}>
                <label style={styles.label}>DOB</label>
                <input
                  type="date"
                  value={formData.dob}
                  onChange={(e) => {
                    const dobVal = e.target.value;
                    let nextAge = formData.age;
                    if (dobVal) {
                      const calc = calculateContinuousAge('', null, dobVal);
                      const yMatch = calc.match(/^(\d+)Y/i);
                      if (yMatch && Number(yMatch[1]) > 0) {
                        nextAge = yMatch[1];
                      } else if (calc) {
                        nextAge = calc.split(' ')[0];
                      }
                    }
                    setFormData((prev) => ({ ...prev, dob: dobVal, age: nextAge }));
                  }}
                  style={styles.input}
                />
              </div>

              <div style={styles.inputGroup}>
                <label style={styles.label}>GENDER</label>
                <select
                  value={formData.gender}
                  onChange={(e) => handleInputChange('gender', e.target.value)}
                  style={styles.select}
                >
                  <option value="">-- Select --</option>
                  {GENDER_OPTIONS.map((g) => (
                    <option key={g} value={g}>
                      {g}
                    </option>
                  ))}
                </select>
              </div>

              <div style={styles.inputGroup}>
                <label style={styles.label}>BLOOD GROUP</label>
                <select
                  value={formData.bloodGroup}
                  onChange={(e) => handleInputChange('bloodGroup', e.target.value)}
                  style={styles.select}
                >
                  {BLOOD_GROUPS.map((bg) => (
                    <option key={bg} value={bg === '-- Select --' ? '' : bg}>
                      {bg}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* KNOWN ALLERGIES */}
            <div style={styles.inputGroup}>
              <label style={styles.label}>
                KNOWN ALLERGIES <span style={styles.hintSub}>(SHORTCUT + ENTER)</span>
              </label>
              <MasterDataInput
                type="allergy"
                allowMultiple={true}
                value={formData.allergy}
                onChange={(val) => handleInputChange('allergy', val)}
                inputStyle={styles.input}
              />
            </div>

            {/* ROW 3: HOUSE NO., AREA / LOCATION, MOBILE NUMBER */}
            <div
              className="cms-grid-responsive"
              style={{ ...styles.grid3, gridTemplateColumns: '0.75fr 1.25fr 1fr' }}
            >
              <div style={styles.inputGroup}>
                <label style={styles.label}>HOUSE NO.</label>
                <input
                  type="text"
                  value={formData.houseNo}
                  onChange={(e) => handleInputChange('houseNo', e.target.value)}
                  style={styles.input}
                />
              </div>

              <div style={styles.inputGroup}>
                <label style={styles.label}>
                  AREA / LOCATION <span style={styles.requiredMark}>*</span>
                </label>
                <MasterDataInput
                  type="area"
                  value={formData.area}
                  onChange={(val) => handleInputChange('area', val)}
                  inputStyle={styles.input}
                />
              </div>

              <div style={styles.inputGroup}>
                <label style={styles.label}>MOBILE NUMBER</label>
                <input
                  type="tel"
                  value={formData.phone}
                  onChange={(e) => handleInputChange('phone', e.target.value)}
                  style={styles.input}
                />
              </div>
            </div>

            {/* ROW 5: ACTION BUTTONS (MATCHING IMAGE) */}
            <div style={styles.buttonRow}>
              <button
                type="button"
                onClick={handleResetForm}
                style={styles.cancelBtn}
              >
                Cancel
              </button>

              <button
                type="submit"
                disabled={isSubmitting}
                style={{
                  ...styles.submitBtn,
                  opacity: isSubmitting ? 0.75 : 1,
                  cursor: isSubmitting ? 'not-allowed' : 'pointer',
                }}
              >
                <UserPlus size={16} strokeWidth={2.4} />
                <span style={styles.submitBtnText}>
                  {isSubmitting
                    ? 'Registering & Redirecting...'
                    : 'Update Patient & Return to Case Entry'}
                </span>
                <span style={styles.enterBadge}>Enter</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

// --- HIGH DENSITY STYLES (MATCHING UPLOADED IMAGE) ---
const styles = {
  container: {
    display: 'flex',
    flexDirection: 'column',
    gap: '10px',
    width: '100%',
    height: '100%',
    flex: 1,
    minHeight: 0,
    overflow: 'hidden',
  },

  pageHeaderRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '2px 0',
  },
  pageTitle: {
    fontSize: '1.15rem',
    fontWeight: 800,
    color: 'var(--text)',
    letterSpacing: '-0.01em',
    margin: 0,
  },
  registrationBadgePill: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    backgroundColor: '#DCEFEA',
    color: '#0E4F44',
    padding: '4px 10px',
    borderRadius: '16px',
    fontSize: '0.76rem',
    fontWeight: 700,
  },

  // Search Family Head Card
  searchCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: '10px',
    padding: '14px 18px',
    border: '1px solid var(--border)',
    boxShadow: 'var(--shadow-sm)',
    display: 'flex',
    flexDirection: 'column',
    gap: '10px',
  },
  searchLabelWrap: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
  },
  searchLabel: {
    fontSize: '0.74rem',
    fontWeight: 800,
    letterSpacing: '0.5px',
    color: 'var(--text)',
    textTransform: 'uppercase',
  },
  searchInputWrapper: {
    position: 'relative',
    display: 'flex',
    alignItems: 'center',
    width: '100%',
  },
  searchIcon: {
    position: 'absolute',
    left: '12px',
    pointerEvents: 'none',
  },
  searchInput: {
    width: '100%',
    height: '38px',
    backgroundColor: '#FFFFFF',
    border: '1.5px solid var(--primary)',
    borderRadius: '8px',
    padding: '0 32px 0 36px',
    fontSize: '13px',
    color: 'var(--text)',
    boxShadow: '0 0 0 2px var(--primary-soft)',
  },
  clearBtn: {
    position: 'absolute',
    right: '10px',
    background: 'none',
    border: 'none',
    cursor: 'pointer',
    padding: '2px',
  },

  // Recent Families Section
  recentSection: {
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
  },
  recentLabel: {
    fontSize: '0.72rem',
    fontWeight: 800,
    letterSpacing: '0.5px',
    color: 'var(--text-muted)',
    textTransform: 'uppercase',
  },
  loadingText: {
    fontSize: '12px',
    color: 'var(--text-muted)',
    padding: '8px',
  },
  noFamiliesFound: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '10px 14px',
    backgroundColor: 'var(--surface-alt)',
    borderRadius: '6px',
    fontSize: '12px',
    color: 'var(--text-muted)',
  },
  registerNewHeadBtn: {
    backgroundColor: 'var(--primary)',
    color: '#FFFFFF',
    padding: '4px 10px',
    borderRadius: '5px',
    fontSize: '11px',
    fontWeight: 600,
    border: 'none',
    cursor: 'pointer',
  },
  familyCardsList: {
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
  },
  familyCardItem: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '8px 14px',
    borderRadius: '8px',
    border: '1px solid var(--border)',
    cursor: 'pointer',
    transition: 'all 0.15s ease',
  },
  familyCardLeft: {
    display: 'flex',
    flexDirection: 'column',
    gap: '2px',
  },
  familyCardHeadName: {
    fontSize: '13px',
    fontWeight: 800,
    color: 'var(--text)',
    margin: 0,
  },
  familyCardMetaRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    fontSize: '11px',
    color: 'var(--text-muted)',
  },
  phoneMeta: {
    color: '#D98E3F',
    fontWeight: 600,
  },
  familyCardRight: {
    display: 'flex',
    alignItems: 'center',
  },
  famIdPillBtn: {
    backgroundColor: '#EEF6F4',
    border: '1px solid #C4E8DF',
    color: '#0E4F44',
    padding: '3px 10px',
    borderRadius: '14px',
    fontSize: '11px',
    fontWeight: 700,
  },

  // Mint / Teal Empty Prompt Card (Matching Uploaded Image)
  emptyPromptCard: {
    backgroundColor: '#EEF8F5',
    border: '1px solid #D2EBE4',
    borderRadius: '10px',
    padding: '24px 20px',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    textAlign: 'center',
    gap: '8px',
    flex: 1,
    minHeight: 0,
  },
  emptySearchCircle: {
    width: '44px',
    height: '44px',
    borderRadius: '50%',
    backgroundColor: '#FFFFFF',
    border: '1px solid #D2EBE4',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    boxShadow: '0 2px 6px rgba(20, 107, 92, 0.08)',
    marginBottom: '2px',
  },
  emptyPromptTitle: {
    fontSize: '14px',
    fontWeight: 800,
    color: 'var(--text)',
    margin: 0,
  },
  emptyPromptSub: {
    fontSize: '12px',
    color: 'var(--text-muted)',
    margin: 0,
  },

  // Form Card
  formCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: '10px',
    padding: '14px 18px',
    border: '1px solid var(--border)',
    boxShadow: 'var(--shadow-sm)',
    display: 'flex',
    flexDirection: 'column',
    gap: '12px',
    flex: 1,
    minHeight: 0,
    overflowY: 'auto',
  },
  activeHeadBanner: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: 'var(--surface-alt)',
    border: '1px solid var(--border)',
    borderRadius: '8px',
    padding: '8px 12px',
    flexWrap: 'wrap',
    gap: '8px',
  },
  activeHeadLeft: {
    display: 'flex',
    alignItems: 'center',
    gap: '10px',
  },
  selectedFamBadge: {
    fontSize: '11px',
    fontWeight: 800,
    backgroundColor: 'var(--primary)',
    color: '#FFFFFF',
    padding: '3px 8px',
    borderRadius: '4px',
  },
  selectedHeadLabel: {
    fontSize: '11px',
    color: 'var(--text-muted)',
    marginRight: '6px',
  },
  selectedHeadName: {
    fontSize: '13px',
    color: 'var(--text)',
    marginRight: '8px',
  },
  selectedHeadLocation: {
    fontSize: '11px',
    color: 'var(--text-muted)',
  },
  changeHeadBtn: {
    display: 'flex',
    alignItems: 'center',
    gap: '4px',
    backgroundColor: '#FFFFFF',
    border: '1px solid var(--border)',
    borderRadius: '6px',
    padding: '4px 8px',
    fontSize: '11px',
    fontWeight: 600,
    color: 'var(--text-muted)',
    cursor: 'pointer',
  },

  successBox: {
    backgroundColor: 'var(--primary-soft)',
    border: '1px solid var(--primary)',
    borderRadius: '6px',
    padding: '8px 12px',
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    fontSize: '12px',
    fontWeight: 600,
    color: 'var(--primary-dark)',
  },
  errorBox: {
    backgroundColor: 'var(--danger-soft)',
    border: '1px solid var(--danger)',
    borderRadius: '6px',
    padding: '8px 12px',
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    fontSize: '12px',
    fontWeight: 600,
    color: 'var(--danger)',
  },

  form: {
    display: 'flex',
    flexDirection: 'column',
    gap: '10px',
    flex: 1,
    minHeight: 0,
  },
  grid2: {
    display: 'grid',
    gridTemplateColumns: '1fr 1fr',
    gap: '10px',
  },
  grid3: {
    display: 'grid',
    gridTemplateColumns: 'repeat(3, 1fr)',
    gap: '10px',
  },
  grid1: {
    display: 'grid',
    gridTemplateColumns: '1fr',
    gap: '10px',
  },
  inputGroup: {
    display: 'flex',
    flexDirection: 'column',
    gap: '3px',
  },
  label: {
    fontSize: '0.70rem',
    fontWeight: 700,
    color: 'var(--text)',
    letterSpacing: '0.04em',
    textTransform: 'uppercase',
  },
  requiredMark: {
    color: 'var(--danger)',
  },
  hintSub: {
    fontSize: '0.66rem',
    color: 'var(--text-muted)',
    textTransform: 'none',
    fontWeight: 500,
  },
  autoFilledTag: {
    fontSize: '0.66rem',
    color: 'var(--primary)',
    textTransform: 'uppercase',
    fontWeight: 600,
    letterSpacing: '0.02em',
  },
  optionalTag: {
    fontSize: '0.66rem',
    color: 'var(--text-muted)',
    textTransform: 'none',
    fontWeight: 400,
  },
  input: {
    width: '100%',
    boxSizing: 'border-box',
    height: '36px',
    padding: '0 10px',
    fontSize: '14.5px',
    fontWeight: 700,
    backgroundColor: 'var(--surface-alt)',
    border: '1px solid var(--border)',
    borderRadius: '6px',
    color: 'var(--text)',
    outline: 'none',
  },
  inputHighlight: {
    width: '100%',
    boxSizing: 'border-box',
    height: '36px',
    padding: '0 10px',
    fontSize: '14.5px',
    fontWeight: 700,
    backgroundColor: '#FFFFFF',
    border: '1.5px solid var(--primary)',
    borderRadius: '6px',
    color: 'var(--text)',
    boxShadow: '0 0 0 2px var(--primary-soft)',
    outline: 'none',
  },
  select: {
    width: '100%',
    boxSizing: 'border-box',
    height: '36px',
    padding: '0 10px',
    fontSize: '14.5px',
    fontWeight: 700,
    backgroundColor: 'var(--surface-alt)',
    border: '1px solid var(--border)',
    borderRadius: '6px',
    color: 'var(--text)',
    cursor: 'pointer',
    outline: 'none',
  },

  relationDropdown: {
    position: 'absolute',
    top: 'calc(100% + 4px)',
    left: 0,
    right: 0,
    backgroundColor: '#FFFFFF',
    border: '1px solid var(--border)',
    borderRadius: '6px',
    boxShadow: 'var(--shadow-md)',
    zIndex: 100,
    padding: '6px',
  },
  relationDropdownHeader: {
    fontSize: '10px',
    fontWeight: 700,
    color: 'var(--text-muted)',
    marginBottom: '4px',
    textTransform: 'uppercase',
  },
  relationChips: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: '4px',
  },
  relationChip: {
    padding: '3px 8px',
    borderRadius: '4px',
    fontSize: '11px',
    fontWeight: 600,
    border: 'none',
    cursor: 'pointer',
  },

  buttonRow: {
    display: 'flex',
    gap: '10px',
    marginTop: 'auto',
    paddingTop: '8px',
  },
  cancelBtn: {
    padding: '0 16px',
    height: '36px',
    backgroundColor: '#FFFFFF',
    color: 'var(--text)',
    borderRadius: '6px',
    border: '1px solid var(--border)',
    fontSize: '12px',
    fontWeight: 600,
    cursor: 'pointer',
  },
  submitBtn: {
    flex: 1,
    height: '36px',
    padding: '0 16px',
    backgroundColor: 'var(--primary)',
    color: '#FFFFFF',
    borderRadius: '6px',
    border: 'none',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '8px',
    boxShadow: 'var(--shadow-sm)',
    cursor: 'pointer',
  },
  submitBtnText: {
    fontSize: '13px',
    fontWeight: 700,
  },
  enterBadge: {
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
    padding: '2px 6px',
    borderRadius: '3px',
    fontSize: '10px',
    fontWeight: 600,
  },
};
