export const escapeRegex = (str) => String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const isExplicitFamQuery = (raw) => /^fam[-\s]*\d+/i.test(String(raw || '').trim());

export const isExplicitPidQuery = (raw) => {
  const s = String(raw || '').trim();
  return /^(?:pt|p)[-\s]*\d+/i.test(s) || /^p-ind-/i.test(s) || /\d+-\d+/.test(s);
};

/**
 * Generates candidate Family IDs for queries like "FAM-1", "FAM-00001", "1", "00001".
 */
export const buildFamilyIdCandidates = (raw) => {
  const s = String(raw || '').trim();
  const famStripped = s.replace(/^fam[-\s]*/i, '').trim();
  const digitsOnly = s.replace(/\D/g, '');

  const candidates = new Set();
  if (famStripped) {
    candidates.add(famStripped);
    if (/^\d+$/.test(famStripped)) {
      candidates.add(famStripped.padStart(5, '0'));
      candidates.add(String(parseInt(famStripped, 10)));
    }
  }
  if (digitsOnly) {
    candidates.add(digitsOnly);
    candidates.add(digitsOnly.padStart(5, '0'));
    candidates.add(String(parseInt(digitsOnly, 10)));
  }
  return Array.from(candidates).filter(Boolean);
};

/**
 * Generates candidate Patient IDs for queries like "PT-000001", "PT-1", "P-1", "000001", "00001-1".
 */
export const buildPatientIdCandidates = (raw) => {
  const s = String(raw || '').trim();
  const upperRaw = s.toUpperCase();
  const stripped = s.replace(/^(?:pt|p)[-\s]*/i, '').trim();

  const candidates = new Set();
  if (upperRaw) candidates.add(upperRaw);
  if (stripped) {
    const upperStripped = stripped.toUpperCase();
    candidates.add(upperStripped);
    candidates.add(`P-${upperStripped}`);
    candidates.add(`PT-${upperStripped}`);
    if (/^\d+$/.test(stripped)) {
      const n = String(parseInt(stripped, 10));
      candidates.add(`PT-${stripped.padStart(6, '0')}`);
      candidates.add(`PT-${n.padStart(6, '0')}`);
      candidates.add(`PT-${n}`);
      candidates.add(`P-${stripped.padStart(5, '0')}`);
      candidates.add(`P-IND-${n}`);
    }
  }
  return {
    stripped,
    candidates: Array.from(candidates).filter(Boolean),
  };
};

