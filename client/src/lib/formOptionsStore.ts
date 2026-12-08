import { useEffect, useState } from 'react';
import { apiCall } from './api';

export type MasterOptionKey =
  | 'academicYears'
  | 'classes'
  | 'boards'
  | 'feeRanges'
  | 'schoolTypes'
  | 'leadSources'
  | 'contactTimes'
  | 'genderPrefs';

export interface LeadFormMasterOptions {
  academicYears: string[];
  classes: string[];
  boards: string[];
  feeRanges: string[];
  schoolTypes: string[];
  leadSources: string[];
  contactTimes: string[];
  genderPrefs: string[];
}

export const DEFAULT_LEAD_FORM_OPTIONS: LeadFormMasterOptions = {
  academicYears: ['2025-26', '2026-27', '2027-28', '2028-29'],
  classes: [
    'Nursery', 'LKG', 'UKG',
    'Class 1', 'Class 2', 'Class 3', 'Class 4', 'Class 5', 'Class 6',
    'Class 7', 'Class 8', 'Class 9', 'Class 10', 'Class 11', 'Class 12',
  ],
  boards: ['CBSE', 'ICSE', 'IB', 'IGCSE', 'State Board'],
  feeRanges: [
    'Under ₹1L',
    '₹1L – ₹2L',
    '₹2L – ₹3L',
    '₹3L – ₹4L',
    '₹4L – ₹5L',
    '₹5L – ₹6L',
    '₹6L – ₹7L',
    '₹7L – ₹8L',
    '₹8L – ₹9L',
    '₹9L – ₹10L',
    '₹10L – ₹11L',
    '₹11L – ₹12L',
    '₹12L – ₹13L',
    '₹13L – ₹14L',
    '₹14L – ₹15L',
    '₹15L – ₹16L',
    '₹16L – ₹17L',
    '₹17L – ₹18L',
    '₹18L – ₹19L',
    '₹19L – ₹20L',
    '₹20L – ₹21L',
    'Above ₹21L',
  ],
  schoolTypes: ['Boarding', 'Day-Boarding', 'Day School'],
  leadSources: ['Call', 'WhatsApp', 'Website', 'Referral', 'Ad', 'Walk-in'],
  contactTimes: ['Morning', 'Afternoon', 'Evening', 'Anytime'],
  genderPrefs: ['Co-Ed (Both Boys & Girls)', 'Boys Only', 'Girls Only'],
};

const STORAGE_KEY = 'crm_lead_form_master_options_v1';
const EVENT_NAME = 'crm-form-options-updated';

function mergeWithDefaults(raw: any): LeadFormMasterOptions {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_LEAD_FORM_OPTIONS };
  const cleanArr = (val: any, fallback: string[]) => {
    if (!Array.isArray(val) || val.length === 0) return [...fallback];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const item of val) {
      const s = String(item || '').trim();
      if (!s) continue;
      const k = s.toLowerCase();
      if (!seen.has(k)) {
        seen.add(k);
        out.push(s);
      }
    }
    return out.length > 0 ? out : [...fallback];
  };
  return {
    academicYears: cleanArr(raw.academicYears, DEFAULT_LEAD_FORM_OPTIONS.academicYears),
    classes: cleanArr(raw.classes, DEFAULT_LEAD_FORM_OPTIONS.classes),
    boards: cleanArr(raw.boards, DEFAULT_LEAD_FORM_OPTIONS.boards),
    feeRanges: cleanArr(raw.feeRanges, DEFAULT_LEAD_FORM_OPTIONS.feeRanges),
    schoolTypes: cleanArr(raw.schoolTypes, DEFAULT_LEAD_FORM_OPTIONS.schoolTypes),
    leadSources: cleanArr(raw.leadSources, DEFAULT_LEAD_FORM_OPTIONS.leadSources),
    contactTimes: cleanArr(raw.contactTimes, DEFAULT_LEAD_FORM_OPTIONS.contactTimes),
    genderPrefs: cleanArr(raw.genderPrefs, DEFAULT_LEAD_FORM_OPTIONS.genderPrefs),
  };
}

export function getCachedFormOptions(): LeadFormMasterOptions {
  if (typeof window === 'undefined') return { ...DEFAULT_LEAD_FORM_OPTIONS };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return mergeWithDefaults(JSON.parse(raw));
  } catch {
    // ignore
  }
  return { ...DEFAULT_LEAD_FORM_OPTIONS };
}

function setCachedFormOptions(opts: LeadFormMasterOptions) {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(opts));
    window.dispatchEvent(new CustomEvent(EVENT_NAME, { detail: opts }));
  } catch {
    // ignore
  }
}

let inflightFetch: Promise<LeadFormMasterOptions> | null = null;

export async function fetchLeadFormOptionsFromServer(force = false): Promise<LeadFormMasterOptions> {
  if (!force && inflightFetch) return inflightFetch;
  inflightFetch = (async () => {
    try {
      const res = await apiCall('/crm/form-options', 'GET');
      const serverVal = res?.options || res?.data?.options || res?.data || null;
      if (serverVal && typeof serverVal === 'object') {
        const merged = mergeWithDefaults(serverVal);
        setCachedFormOptions(merged);
        return merged;
      }
    } catch {
      // fallback to cached/defaults
    } finally {
      inflightFetch = null;
    }
    return getCachedFormOptions();
  })();
  return inflightFetch;
}

export async function saveLeadFormOptionsToServer(
  nextOptions: LeadFormMasterOptions,
): Promise<LeadFormMasterOptions> {
  const clean = mergeWithDefaults(nextOptions);
  setCachedFormOptions(clean);
  await apiCall('/crm/form-options', 'PUT', { options: clean });
  return clean;
}

export function formatFeeWithRupee(rawInput: string): string {
  const s = String(rawInput || '').trim();
  if (!s) return '';

  // Range with Lakhs (e.g. "4L to 5 L", "5 l to 6 L", "4.5 - 6 lakh", "4 to 5L")
  const lakhRange = s.match(
    /^₹?\s*(\d+(?:\.\d+)?)\s*(?:l|lac|lakh|lakhs)?\s*(?:to|-|–|—)\s*₹?\s*(\d+(?:\.\d+)?)\s*(l|lac|lakh|lakhs)\b/i
  );
  if (lakhRange) {
    return `₹${lakhRange[1]}L – ₹${lakhRange[2]}L`;
  }

  // Range with plain numbers (e.g. "450000 to 600000" or "4 to 5")
  const numRange = s.match(
    /^₹?\s*([\d,]+(?:\.\d+)?)\s*(?:to|-|–|—)\s*₹?\s*([\d,]+(?:\.\d+)?)$/i
  );
  if (numRange) {
    const n1 = parseFloat(numRange[1].replace(/,/g, ''));
    const n2 = parseFloat(numRange[2].replace(/,/g, ''));
    if (!Number.isNaN(n1) && !Number.isNaN(n2)) {
      if (n1 < 100 && n2 < 100) {
        return `₹${n1}L – ₹${n2}L`;
      }
      return `₹${Math.round(n1).toLocaleString('en-IN')} – ₹${Math.round(n2).toLocaleString('en-IN')}`;
    }
  }

  // Under / Above prefix (e.g. "Under 2L", "Above 21 lakh")
  const prefixLakh = s.match(/^(under|below|above|upto|up to)\s+₹?\s*(\d+(?:\.\d+)?)\s*(l|lac|lakh|lakhs)?$/i);
  if (prefixLakh) {
    const word = prefixLakh[1].charAt(0).toUpperCase() + prefixLakh[1].slice(1).toLowerCase();
    const num = parseFloat(prefixLakh[2]);
    return prefixLakh[3] || num < 100
      ? `${word} ₹${prefixLakh[2]}L`
      : `${word} ₹${Math.round(num).toLocaleString('en-IN')}`;
  }

  // Single Lakh value (e.g. "5L", "5 l", "4.5 lakh")
  const singleLakh = s.match(/^₹?\s*(\d+(?:\.\d+)?)\s*(l|lac|lakh|lakhs)\b(.*)$/i);
  if (singleLakh) {
    const suffix = (singleLakh[3] || '').trim();
    return suffix ? `₹${singleLakh[1]}L ${suffix}` : `₹${singleLakh[1]}L`;
  }

  // Single plain number (e.g. "450000" or "4,50,000")
  const singleNum = s.match(/^₹?\s*([\d,]+)$/);
  if (singleNum) {
    const val = parseInt(singleNum[1].replace(/,/g, ''), 10);
    if (!Number.isNaN(val)) {
      return val < 100 ? `₹${val}L` : `₹${val.toLocaleString('en-IN')}`;
    }
  }

  // Fallback: ensure ₹ prefix if user didn't type it
  return s.includes('₹') ? s : `₹${s}`;
}

export function useLeadFormOptions(): LeadFormMasterOptions {
  const [options, setOptions] = useState<LeadFormMasterOptions>(() => getCachedFormOptions());

  useEffect(() => {
    let mounted = true;
    fetchLeadFormOptionsFromServer().then((fresh) => {
      if (mounted) setOptions(fresh);
    });
    const sync = () => setOptions(getCachedFormOptions());
    window.addEventListener(EVENT_NAME, sync);
    window.addEventListener('storage', sync);
    return () => {
      mounted = false;
      window.removeEventListener(EVENT_NAME, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  return options;
}
