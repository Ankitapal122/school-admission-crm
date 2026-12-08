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
