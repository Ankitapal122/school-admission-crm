import React, { useEffect, useState } from 'react';
import CrmIcon from '../../components/CrmIcon';
import {
  buildAudioStreamUrl,
  formatRecordingDuration,
  isDirectAudioUrl,
  type CallRecordingItem,
} from '../../components/CallRecordingsDrawer';
import { apiCall } from '../../lib/api';
import { useAuthStore } from '../../stores/authStore';
import { hasRole } from '../../lib/roles';
import EditLeadModal from './EditLeadModal';
import {
  CONCALL_MODE_META,
  CONCALL_OUTCOME_META,
  parseConCallPayload,
  type ConCallMode,
} from '../../lib/conCallUtils';

interface LeadReportModalProps {
  lead: any;
  schools?: any[];
  initialOpenWhatsApp?: boolean;
  initialOpenSchoolPicker?: boolean;
  onClose: () => void;
  onRefresh?: () => void;
  onShowToast: (msg: string, type?: 'success' | 'danger' | 'warning') => void;
}

export default function LeadReportModal({
  lead: initialLead,
  schools = [],
  initialOpenWhatsApp = false,
  initialOpenSchoolPicker = false,
  onClose,
  onRefresh,
  onShowToast,
}: LeadReportModalProps) {
  const { user } = useAuthStore();
  const isManagerOrAdmin = hasRole(user?.role, 'SUPER_ADMIN', 'SENIOR_MANAGER');

  const [lead, setLead] = useState<any>(initialLead);
  const [showFullEditModal, setShowFullEditModal] = useState(false);
  const [editModalFocusBoard, setEditModalFocusBoard] = useState(false);
  const [pendingBoardAddSchool, setPendingBoardAddSchool] = useState<any | null>(null);
  const [reopenWaAfterEdit, setReopenWaAfterEdit] = useState(false);
  const [boardMismatchPrompt, setBoardMismatchPrompt] = useState<{
    schoolName: string;
    schoolBoard: string;
    leadBoards: string;
    fromWaModal: boolean;
    schoolObj: any;
  } | null>(null);
  const [remarks, setRemarks] = useState<any[]>([]);
  const [newRemark, setNewRemark] = useState('');
  const [savingRemark, setSavingRemark] = useState(false);

  const [historyTimeline, setHistoryTimeline] = useState<any[]>([]);
  const [callRecordings, setCallRecordings] = useState<CallRecordingItem[]>([]);
  const [loadingRecordings, setLoadingRecordings] = useState(false);

  useEffect(() => {
    const id = lead?.id || initialLead?.id;
    if (!id) return;
    let active = true;
    setLoadingRecordings(true);
    apiCall(`/calls/recordings/lead/${encodeURIComponent(id)}`)
      .then((res) => {
        if (!active) return;
        const data = res?.data || res || {};
        setCallRecordings(Array.isArray(data.recordings) ? data.recordings : []);
      })
      .catch(() => {
        if (active) setCallRecordings([]);
      })
      .finally(() => {
        if (active) setLoadingRecordings(false);
      });
    return () => {
      active = false;
    };
  }, [lead?.id, initialLead?.id]);
  const [suggestedSchools, setSuggestedSchools] = useState<any[]>([]);
  const [loadingSuggestions, setLoadingSuggestions] = useState(false);

  // Shortlist & Manual School Selection State
  const [shortlistedSchools, setShortlistedSchools] = useState<any[]>([]);
  const [allSchools, setAllSchools] = useState<any[]>(schools || []);
  const [loadingAllSchools, setLoadingAllSchools] = useState(false);
  const [showManualSchoolSelect, setShowManualSchoolSelect] = useState(false);
  const [manualSearchQuery, setManualSearchQuery] = useState('');
  const leadPreferredAreaRaw = String(
    lead?.preferredLocation || lead?.city || lead?.state || lead?.remarksJson?.state || ''
  ).trim();

  const normalizeGeoText = (val: string) =>
    String(val || '')
      .trim()
      .toLowerCase()
      .replace(/\bgujrat\b/g, 'gujarat')
      .replace(/\bmaharastra\b/g, 'maharashtra')
      .replace(/\b(uttrakhand|uttaranchal)\b/g, 'uttarakhand')
      .replace(/\brajastan\b/g, 'rajasthan')
      .replace(/\bkarnatka\b/g, 'karnataka')
      .replace(/\bchattisgarh\b/g, 'chhattisgarh')
      .replace(/\btelengana\b/g, 'telangana')
      .replace(/\b(orissa|orrisa)\b/g, 'odisha')
      .replace(/\bup\b/g, 'uttar pradesh')
      .replace(/\bmp\b/g, 'madhya pradesh')
      .replace(/\bhp\b/g, 'himachal pradesh')
      .replace(/\bwb\b/g, 'west bengal')
      .replace(/\bap\b/g, 'andhra pradesh')
      .replace(/\btn\b/g, 'tamil nadu')
      .replace(/\bjk\b/g, 'jammu and kashmir');

  const matchesLeadPreferredArea = (s: any) => {
    if (!leadPreferredAreaRaw) return true;
    const rawLoc = leadPreferredAreaRaw;
    const parenMatch = rawLoc.match(/\(([^)]+)\)\s*$/);
    const statesFromParen = parenMatch
      ? parenMatch[1].split(/[,&]/).map((st) => normalizeGeoText(st)).filter(Boolean)
      : [];
    const hasExplicitPreferredLoc = Boolean(String(lead?.preferredLocation || '').trim());
    const fallbackState = normalizeGeoText(String(lead?.state || lead?.remarksJson?.state || ''));
    // Only restrict by parent's home lead.state if preferredLocation didn't specify its own city/state
    const states =
      statesFromParen.length > 0
        ? statesFromParen
        : !hasExplicitPreferredLoc && fallbackState
          ? [fallbackState]
          : [];
    const citiesPart = parenMatch ? rawLoc.slice(0, parenMatch.index).trim() : rawLoc;
    const rawTokens = citiesPart
      .split(/[,/|–-]/)
      .map((t) => normalizeGeoText(t))
      .filter((t) => t.length >= 2);
    const cityTokens = rawTokens.filter(
      (tok) =>
        !/^(all(\s+cities|\s+states|\s+areas|\s+india)?|any|anywhere|pan\s*india|india)$/i.test(tok) &&
        !states.some((st) => st === tok)
    );
    const escapeRx = (str: string) => str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const scCity = normalizeGeoText(String(s.city || ''));
    const scState = normalizeGeoText(String(s.state || ''));
    const scArea = normalizeGeoText(String(s.area || s.locality || ''));

    // 1. If state(s) are explicitly specified, school MUST be in one of those states
    if (states.length > 0 && scState && !states.some((st) => scState === st || scState.includes(st) || st.includes(scState))) {
      return false;
    }

    // 2. If specific city/cities are specified (e.g., "Nashik (Maharashtra)" or "Gujarat"), match those cities/areas/states
    if (cityTokens.length > 0) {
      return cityTokens.some((tok) => {
        if (scCity === tok || scState === tok) return true;
        const rx = new RegExp(`\\b${escapeRx(tok)}\\b`, 'i');
        return rx.test(scCity) || rx.test(scArea) || (!parenMatch && rx.test(scState));
      });
    }

    // 3. Otherwise (whole state selected, e.g., "Maharashtra"), match all schools in that state
    if (states.length > 0 && scState) {
      return states.some((st) => scState === st || scState.includes(st) || st.includes(scState));
    }
    return true;
  };

  const [manualStateFilter, setManualStateFilter] = useState(leadPreferredAreaRaw ? 'LEAD_AREA' : 'ALL');
  const [manualPartnerFilter, setManualPartnerFilter] = useState<'ALL' | 'PARTNER' | 'NON_PARTNER'>('ALL');
  const [manualStateDropdownOpen, setManualStateDropdownOpen] = useState(false);
  const manualStateDropdownRef = React.useRef<HTMLDivElement | null>(null);
  const [addingSchoolId, setAddingSchoolId] = useState<string | null>(null);

  useEffect(() => {
    if (!manualStateDropdownOpen) return;
    const onOutside = (ev: MouseEvent) => {
      if (manualStateDropdownRef.current && !manualStateDropdownRef.current.contains(ev.target as Node)) {
        setManualStateDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, [manualStateDropdownOpen]);

  // WhatsApp Preview & Translation Modal State (Image 2)
  const [showWhatsAppModal, setShowWhatsAppModal] = useState(false);
  const [customWaMessage, setCustomWaMessage] = useState('');
  const [translatedWaMessage, setTranslatedWaMessage] = useState('');
  const [selectedLanguage, setSelectedLanguage] = useState<string>('en');
  const [includeTranslateLink, setIncludeTranslateLink] = useState(false);
  const [copiedSuccess, setCopiedSuccess] = useState(false);
  const [lastWaLogUuid, setLastWaLogUuid] = useState<string | null>(null);
  const [isSendingWa, setIsSendingWa] = useState(false);
  const [isEditingTranslated, setIsEditingTranslated] = useState(false);
  const [waSelectedSchools, setWaSelectedSchools] = useState<any[]>([]);
  const [showWaAddSchool, setShowWaAddSchool] = useState(false);
  const [waSchoolSearch, setWaSchoolSearch] = useState('');
  const [waStateFilter, setWaStateFilter] = useState(leadPreferredAreaRaw ? 'LEAD_AREA' : 'ALL');
  const [waStateDropdownOpen, setWaStateDropdownOpen] = useState(false);
  const waStateDropdownRef = React.useRef<HTMLDivElement | null>(null);
  const [waPartnerFilter, setWaPartnerFilter] = useState<'ALL' | 'PARTNER' | 'NON_PARTNER'>('ALL');

  useEffect(() => {
    if (!waStateDropdownOpen) return;
    const onOut = (ev: MouseEvent) => {
      if (waStateDropdownRef.current && !waStateDropdownRef.current.contains(ev.target as Node)) {
        setWaStateDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', onOut);
    return () => document.removeEventListener('mousedown', onOut);
  }, [waStateDropdownOpen]);
  const [locationInvalidReason, setLocationInvalidReason] = useState<string | null>(null);

  // School Call & WhatsApp (Send Parent/Student Details to School) Modal State
  const [showCallSchoolModal, setShowCallSchoolModal] = useState(false);
  const [showSchoolWaModal, setShowSchoolWaModal] = useState(false);
  const [schoolWaList, setSchoolWaList] = useState<any[]>([]);
  const [schoolWaSelectedIds, setSchoolWaSelectedIds] = useState<string[]>([]);
  const [schoolWaPhoneMap, setSchoolWaPhoneMap] = useState<Record<string, string>>({});
  const [schoolWaAddOpen, setSchoolWaAddOpen] = useState(false);
  const [schoolWaSearch, setSchoolWaSearch] = useState('');
  const [schoolWaMessage, setSchoolWaMessage] = useState<string>('');
  const [sendingSchoolWa, setSendingSchoolWa] = useState(false);
  const [schoolWaPendingLinks, setSchoolWaPendingLinks] = useState<Array<{ id: string; name: string; phone: string; url: string; opened: boolean }>>([]);

  const parentWaStorageKey = `crm_parent_wa_schools_${lead.id}`;

  const persistParentWaSchools = (list: any[]) => {
    try {
      const normalized = (list || [])
        .map((item: any) => item?.school || item)
        .filter((sc: any) => sc && sc.name)
        .map((sc: any) => ({
          id: sc.id || sc._id || sc.name,
          schoolCode: sc.schoolCode || '',
          name: sc.name,
          city: sc.city || '',
          state: sc.state || '',
          board: sc.board || '',
          boards: sc.boards || [],
          annualFeeMin: sc.annualFeeMin,
          annualFeeMax: sc.annualFeeMax,
          annualFee: sc.annualFee,
          feeRange: sc.feeRange,
          phone: sc.phone || sc.contactPhone || sc.contact_person || sc.details?.phone || '',
          isPartner: Boolean(sc.isPartner),
        }));
      localStorage.setItem(parentWaStorageKey, JSON.stringify(normalized));
    } catch {
      // Ignore storage quota errors
    }
  };

  const loadPersistedParentWaSchools = (): any[] => {
    try {
      const raw = localStorage.getItem(parentWaStorageKey);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  };

  const formatSchoolFeeShort = (sc: any): string => {
    if (!sc) return '';
    if (sc.feeRange) return String(sc.feeRange);
    const min = Number(sc.annualFeeMin || 0);
    const max = Number(sc.annualFeeMax || 0);
    const fmt = (v: number) =>
      v >= 100000 ? `₹${(v / 100000).toFixed(2).replace(/\.00$/, '')}L` : `₹${v.toLocaleString('en-IN')}`;
    if (min > 0 && max > 0 && max !== min) return `${fmt(min)} – ${fmt(max)}`;
    if (min > 0) return `${fmt(min)} / yr`;
    if (max > 0) return `${fmt(max)} / yr`;
    if (sc.annualFee) return String(sc.annualFee);
    return '';
  };

  const getCandidateSchoolsForAction = () => {
    const active = getActiveSchoolsForWhatsApp();
    const persisted = loadPersistedParentWaSchools();
    const seen = new Set<string>();
    const list: any[] = [];
    const pushUniq = (raw: any) => {
      const sc = raw?.school || raw;
      if (!sc || !sc.name) return;
      const key = String(sc.id || sc._id || sc.name).toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      list.push(sc);
    };
    waSelectedSchools.forEach(pushUniq);
    persisted.forEach(pushUniq);
    active.forEach(pushUniq);
    const pool = (allSchools && allSchools.length > 0) ? allSchools : (schools || []);
    // Prioritize Partner Schools next
    pool.filter((s: any) => Boolean(s.isPartner)).forEach(pushUniq);
    pool.slice(0, 120).forEach(pushUniq);
    return list;
  };

  const buildSchoolLeadReferralMessage = (sc: any, isMulti = false) => {
    const schoolName = sc?.name || 'Admissions Team';
    const studentName = lead.studentName || 'Student';
    const rawGrade = String(lead.admissionClass || lead.applyingForGrade || lead.classGrade || 'TBD').trim();
    const classLabel = rawGrade.toLowerCase().startsWith('class') ? rawGrade : `Class ${rawGrade}`;
    const board = lead.board || lead.preferredBoard || 'CBSE';
    const academicYear = lead.academicYear || lead.remarksJson?.academicYear || '2026-2027';
    const budget =
      lead.annualBudget ||
      (lead.budgetMin || lead.budgetMax
        ? `₹${(Number(lead.budgetMin || 300000) / 100000).toFixed(1)}L – ₹${(Number(lead.budgetMax || 600000) / 100000).toFixed(1)}L`
        : 'Open');
    const schoolCity = String(sc?.city || '').trim();
    const schoolState = String(sc?.state || '').trim();
    const prefArea = schoolCity
      ? schoolState
        ? `${schoolCity}, ${schoolState}`
        : schoolCity
      : leadPreferredAreaRaw || lead.city || 'India';
    const fatherName = lead.fatherName || lead.parentName || 'N/A';
    const motherName = lead.motherName || 'N/A';
    const parentPhone = lead.parentPhone || lead.fatherPhone || lead.mobile || 'N/A';
    const altPhone = lead.alternatePhone || lead.altPhone || lead.motherPhone || '';
    const email = lead.email || lead.parentEmail || '';
    const senderName = user?.fullName || 'BoardingEdu Admission Team';

    const greetingLine = isMulti ? 'Hello Admissions Team,' : `Hello *${schoolName} Admissions Team*,`;

    return (
      `${greetingLine}\n\n` +
      `Greetings from *BoardingEdu*! We are sharing a verified parent admission inquiry for your school:\n\n` +
      `*Student & Admission Details:*\n` +
      `• *Student Name:* ${studentName}\n` +
      `• *Class Applying For:* ${classLabel}\n` +
      `• *Preferred Board:* ${board}\n` +
      `• *Academic Year:* ${academicYear}\n` +
      `• *Annual Fee Budget:* ${budget}\n` +
      `• *Preferred Location:* ${prefArea}\n\n` +
      `*Parent Contact Details:*\n` +
      `• *Father's Name:* ${fatherName}\n` +
      `• *Mother's Name:* ${motherName}\n` +
      `• *Mobile Number:* ${parentPhone}\n` +
      `${altPhone ? `• *Alternate Number:* ${altPhone}\n` : ''}` +
      `${email ? `• *Email:* ${email}\n` : ''}` +
      `\nPlease connect with the parent or share your available slot for an Online / Campus Visit.\n\n` +
      `Warm Regards,\n*${senderName}*\nBoardingEdu Admission Counselling Team`
    );
  };

  const resolveSchoolPhone = (sc: any): string => {
    if (!sc) return '';
    const direct = String(
      sc.phone || sc.contactPhone || sc.contact_person || sc.details?.phone || sc.details?.contact || ''
    ).trim();
    if (direct) return direct;
    const pool = (allSchools && allSchools.length > 0) ? allSchools : (schools || []);
    const matched = pool.find(
      (m: any) =>
        (sc.id && (m.id === sc.id || m._id === sc.id)) ||
        (sc.schoolCode && m.schoolCode === sc.schoolCode) ||
        (sc.name && String(m.name || '').trim().toLowerCase() === String(sc.name).trim().toLowerCase()),
    );
    return String(
      matched?.phone || matched?.contactPhone || matched?.contact_person || matched?.details?.phone || ''
    ).trim();
  };

  const enrichSchoolFromDirectory = (raw: any) => {
    const sc = raw?.school || raw;
    if (!sc) return null;
    const pool = (allSchools && allSchools.length > 0) ? allSchools : (schools || []);
    const matched = pool.find(
      (m: any) =>
        (sc.id && (m.id === sc.id || m._id === sc.id)) ||
        (sc.schoolCode && m.schoolCode === sc.schoolCode) ||
        (sc.name && String(m.name || '').trim().toLowerCase() === String(sc.name).trim().toLowerCase()),
    );
    return matched ? { ...matched, ...sc, phone: resolveSchoolPhone(sc) || resolveSchoolPhone(matched) } : sc;
  };

  const handleOpenSchoolWaModal = (preselectSchool?: any) => {
    const seen = new Set<string>();
    const initialList: any[] = [];
    const pushSchool = (raw: any) => {
      const enriched = enrichSchoolFromDirectory(raw);
      if (!enriched || !enriched.name) return;
      const key = String(enriched.id || enriched._id || enriched.name);
      if (seen.has(key.toLowerCase())) return;
      seen.add(key.toLowerCase());
      initialList.push(enriched);
    };

    if (preselectSchool) {
      pushSchool(preselectSchool);
    } else {
      // Prioritize exact schools selected/sent to parent in WhatsApp Parent modal
      const sourceSchools =
        waSelectedSchools.length > 0
          ? waSelectedSchools
          : (() => {
              const persisted = loadPersistedParentWaSchools();
              return persisted.length > 0 ? persisted : getActiveSchoolsForWhatsApp();
            })();
      sourceSchools.forEach(pushSchool);
      if (initialList.length === 0) {
        getCandidateSchoolsForAction().slice(0, 2).forEach(pushSchool);
      }
    }

    const ids = initialList.map((s) => String(s.id || s._id || s.name));
    const phoneMap: Record<string, string> = {};
    initialList.forEach((s) => {
      const id = String(s.id || s._id || s.name);
      phoneMap[id] = resolveSchoolPhone(s);
    });

    setSchoolWaList(initialList);
    setSchoolWaSelectedIds(preselectSchool ? ids : []);
    setSchoolWaPhoneMap(phoneMap);
    setSchoolWaAddOpen(false);
    setSchoolWaSearch('');
    setSchoolWaPendingLinks([]);
    setSchoolWaMessage(
      buildSchoolLeadReferralMessage(
        preselectSchool ? initialList[0] || null : null,
        !preselectSchool,
      ),
    );
    setShowSchoolWaModal(true);
  };

  const handleToggleSchoolWaSelection = (scId: string) => {
    setSchoolWaSelectedIds((prev) => {
      const next = prev.includes(scId) ? prev.filter((id) => id !== scId) : [...prev, scId];
      const firstSelected = schoolWaList.find((s) => next.includes(String(s.id || s._id || s.name))) || schoolWaList[0] || null;
      setSchoolWaMessage(buildSchoolLeadReferralMessage(firstSelected, next.length > 1));
      return next;
    });
  };

  const handleAddSchoolToSchoolWaList = (rawSc: any) => {
    const sc = enrichSchoolFromDirectory(rawSc);
    if (!sc || !sc.name) return;
    const scId = String(sc.id || sc._id || sc.name);
    const exists = schoolWaList.some((s) => String(s.id || s._id || s.name).toLowerCase() === scId.toLowerCase());
    if (!exists) {
      setSchoolWaList((prev) => [...prev, sc]);
      setSchoolWaPhoneMap((prev) => ({ ...prev, [scId]: resolveSchoolPhone(sc) }));
    }
    setSchoolWaSelectedIds((prev) => {
      const next = prev.includes(scId) ? prev : [...prev, scId];
      setSchoolWaMessage(buildSchoolLeadReferralMessage(sc, next.length > 1));
      return next;
    });
    setSchoolWaAddOpen(false);
    setSchoolWaSearch('');
  };

  const personalizeSchoolMessage = (baseMsg: string, sc: any, isMulti: boolean): string => {
    if (!isMulti || !sc) return baseMsg;
    let msg = baseMsg;
    if (/^Hello Admissions Team,/i.test(msg.trim())) {
      msg = msg.replace(/^Hello Admissions Team,/i, `Hello *${sc.name} Admissions Team*,`);
    }
    const scCity = String(sc.city || '').trim();
    const scState = String(sc.state || '').trim();
    if (scCity) {
      const loc = scState ? `${scCity}, ${scState}` : scCity;
      msg = msg.replace(/• \*Preferred Location:\* [^\n]+/, `• *Preferred Location:* ${loc}`);
    }
    return msg;
  };

  const handleSendLeadToSchool = async () => {
    const selectedSchools = schoolWaList.filter((s) =>
      schoolWaSelectedIds.includes(String(s.id || s._id || s.name))
    );
    if (selectedSchools.length === 0) {
      onShowToast('Please select at least one school.', 'warning');
      return;
    }

    const targets = selectedSchools.map((sc) => {
      const scId = String(sc.id || sc._id || sc.name);
      const rawPhone = schoolWaPhoneMap[scId] || resolveSchoolPhone(sc) || '';
      const cleanNum = rawPhone.replace(/\D/g, '').slice(-10);
      return { sc, scId, cleanNum };
    });

    const missingPhone = targets.filter((t) => t.cleanNum.length < 10);
    if (missingPhone.length > 0) {
      onShowToast(
        `Please enter a valid 10-digit WhatsApp number for: ${missingPhone.map((m) => m.sc.name).join(', ')}`,
        'warning',
      );
      return;
    }

    const isMulti = targets.length > 1;
    setSendingSchoolWa(true);
    try {
      let botSentCount = 0;
      const webLinks: Array<{ id: string; name: string; phone: string; url: string; opened: boolean }> = [];

      for (const t of targets) {
        const msgForSchool = personalizeSchoolMessage(schoolWaMessage, t.sc, isMulti);
        let sentViaBot = false;
        try {
          const res = await apiCall('/whatsapp/bot/send-direct', 'POST', {
            phone: `91${t.cleanNum}`,
            message: msgForSchool,
            leadId: lead.id,
          });
          if (res?.success || res?.sent || res?.data?.sent) sentViaBot = true;
        } catch {
          sentViaBot = false;
        }

        await apiCall(`/leads/${lead.id}/remarks`, 'POST', {
          note: `Sent Parent & Student Details to School (${t.sc.name} • +91${t.cleanNum}) via WhatsApp${sentViaBot ? ' (Direct Bot)' : ' (WhatsApp Web)'}.`,
        }).catch(() => {});

        if (sentViaBot) {
          botSentCount += 1;
        } else {
          webLinks.push({
            id: t.scId,
            name: t.sc.name,
            phone: `+91 ${t.cleanNum}`,
            url: `https://wa.me/91${t.cleanNum}?text=${encodeURIComponent(msgForSchool)}`,
            opened: false,
          });
        }
      }

      if (webLinks.length === 0) {
        onShowToast(
          `Lead details sent directly to ${botSentCount} ${botSentCount === 1 ? 'school' : 'schools'} on WhatsApp!`,
          'success',
        );
        setShowSchoolWaModal(false);
      } else if (webLinks.length === 1) {
        window.open(webLinks[0].url, '_blank', 'noopener,noreferrer');
        onShowToast(`Opening WhatsApp to send lead details to ${webLinks[0].name}!`, 'success');
        setShowSchoolWaModal(false);
      } else {
        // Open the first school immediately; show 1-click Open WhatsApp buttons for the remaining schools so browser popup blocker doesn't drop them
        window.open(webLinks[0].url, '_blank', 'noopener,noreferrer');
        webLinks[0].opened = true;
        setSchoolWaPendingLinks(webLinks);
        onShowToast(
          `Opened WhatsApp for ${webLinks[0].name}. Click the buttons below to open WhatsApp for the remaining ${webLinks.length - 1} schools!`,
          'success',
        );
      }

      await loadLeadDetailsAndHistory();
      if (onRefresh) onRefresh();
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to send lead details to school.', 'danger');
    } finally {
      setSendingSchoolWa(false);
    }
  };

  // School Detailed Dossier & Prospectus Modal State
  const [showDossierModal, setShowDossierModal] = useState(false);
  const [selectedDossierSchool, setSelectedDossierSchool] = useState<any | null>(null);
  const [dossierLang, setDossierLang] = useState<'english' | 'hinglish'>('english');
  const [customDossierText, setCustomDossierText] = useState('');
  const [isEditingDossier, setIsEditingDossier] = useState(false);
  const [dossierCopied, setDossierCopied] = useState(false);
  const [isSendingDossier, setIsSendingDossier] = useState(false);

  // Edit State
  const [isEditing, setIsEditing] = useState(false);
  const [editStudentName, setEditStudentName] = useState('');
  const [editMobile, setEditMobile] = useState('');
  const [editFatherName, setEditFatherName] = useState('');
  const [editMotherName, setEditMotherName] = useState('');
  const [editBudget, setEditBudget] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  // Call Logging Modal state (Feedback opens ONLY after call finishes, NOT immediately on clicking Call)
  const [showCallModal, setShowCallModal] = useState(false);
  const [activeCallStartMs, setActiveCallStartMs] = useState<number | null>(null);
  const [activeCallElapsedSec, setActiveCallElapsedSec] = useState<number>(0);
  const [recordedCallSeconds, setRecordedCallSeconds] = useState<number>(0);
  const [callOutcome, setCallOutcome] = useState('Connected - Interested');
  const [callDuration, setCallDuration] = useState('00:00');
  const [callNotes, setCallNotes] = useState('');
  const [callRecordingLink, setCallRecordingLink] = useState('');
  const [callRecordingFile, setCallRecordingFile] = useState<File | null>(null);
  const [savingCall, setSavingCall] = useState(false);

  useEffect(() => {
    if (!activeCallStartMs) return;
    const timer = setInterval(() => {
      setActiveCallElapsedSec(Math.max(0, Math.floor((Date.now() - activeCallStartMs) / 1000)));
    }, 1000);
    return () => clearInterval(timer);
  }, [activeCallStartMs]);

  const formatCallSeconds = (totalSec: number) => {
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  };

  const handleStartCall = () => {
    const ph = String(lead.fatherPhone || lead.mobile || '').replace(/\D/g, '').slice(-10);
    setActiveCallStartMs(Date.now());
    setActiveCallElapsedSec(0);
    if (ph) {
      window.location.href = `tel:+91${ph}`;
    }
  };

  const handleEndCallAndOpenFeedback = () => {
    const elapsed = activeCallStartMs
      ? Math.max(1, Math.floor((Date.now() - activeCallStartMs) / 1000))
      : activeCallElapsedSec;
    setRecordedCallSeconds(elapsed);
    setCallDuration(formatCallSeconds(elapsed));
    setActiveCallStartMs(null);
    setActiveCallElapsedSec(0);
    setShowCallModal(true);
  };

  // Follow-up modal
  const [showFollowUpEdit, setShowFollowUpEdit] = useState(false);
  const [followUpDate, setFollowUpDate] = useState('');
  const [followUpReason, setFollowUpReason] = useState('');
  const [savingFollowUp, setSavingFollowUp] = useState(false);

  // Google Calendar + Manager Free Slot Visit Scheduler Modal State (Works 100% Manually too!)
  const [showVisitCalendarModal, setShowVisitCalendarModal] = useState(false);
  const [visitMode, setVisitMode] = useState<'ONLINE_ZOOM' | 'OFFLINE_CAMPUS'>('ONLINE_ZOOM');
  const [visitDate, setVisitDate] = useState<string>(() =>
    new Date(Date.now() + 86400000).toISOString().slice(0, 10)
  );
  const [visitManagerId, setVisitManagerId] = useState<string>(lead.assignedManagerId || '');
  const [visitManagers, setVisitManagers] = useState<any[]>([]);
  const [visitSlots, setVisitSlots] = useState<any[]>([]);
  const [loadingVisitSlots, setLoadingVisitSlots] = useState(false);
  const [selectedSlotTime24, setSelectedSlotTime24] = useState<string>('16:00');
  const [visitSchoolId, setVisitSchoolId] = useState<string>('');
  const [visitMeetingLink, setVisitMeetingLink] = useState<string>('https://zoom.us/j/8492041924?pwd=boardingedu');
  const [parentPreferredSlotNote, setParentPreferredSlotNote] = useState<string>('');
  const [savingVisit, setSavingVisit] = useState(false);
  const [visitSavedSuccess, setVisitSavedSuccess] = useState(false);

  const fetchManagerSlots = async (dateVal: string, mgrId: string) => {
    setLoadingVisitSlots(true);
    try {
      const qs = new URLSearchParams({ date: dateVal });
      if (mgrId) qs.set('managerId', mgrId);
      const res = await apiCall(`/admissions/tours/slots?${qs.toString()}`).catch(() => null);
      const data = res?.data || res || {};
      if (Array.isArray(data.managers)) setVisitManagers(data.managers);
      if (Array.isArray(data.slots)) {
        setVisitSlots(data.slots);
        // Auto-pick first available free slot if current selection is booked
        const currentObj = data.slots.find((s: any) => s.time24 === selectedSlotTime24);
        if (!currentObj || !currentObj.available) {
          const firstFree = data.slots.find((s: any) => s.available);
          if (firstFree) setSelectedSlotTime24(firstFree.time24);
        }
      }
    } finally {
      setLoadingVisitSlots(false);
    }
  };

  const getVisitSchoolOptions = () => {
    const shortlistPool = shortlistedSchools.map((s: any) => s.school || s).filter((s: any) => s?.id);
    const allPool = [
      ...suggestedSchools.map((s: any) => s.school || s),
      ...masterSchoolsList,
    ].filter((s: any) => s?.id);

    let areaPool = leadPreferredAreaRaw
      ? allPool.filter((s: any) => matchesLeadPreferredArea(s))
      : allPool;

    // Fallback to same state if specific city has no matching schools in DB
    if (areaPool.length === 0 && leadPreferredAreaRaw) {
      const parenMatch = leadPreferredAreaRaw.match(/\(([^)]+)\)\s*$/);
      const targetState = (
        parenMatch?.[1] ||
        String(lead?.state || lead?.remarksJson?.state || '')
      ).trim().toLowerCase();
      if (targetState) {
        areaPool = allPool.filter((s: any) => {
          const st = String(s.state || '').trim().toLowerCase();
          return st && (st === targetState || st.includes(targetState) || targetState.includes(st));
        });
      }
    }

    const combined = [...shortlistPool, ...areaPool];
    const finalPool = combined.length > 0 ? combined : allPool.slice(0, 50);
    return finalPool.filter(
      (s: any, idx: number, arr: any[]) => s?.id && arr.findIndex((x: any) => x?.id === s.id) === idx
    );
  };

  const openVisitCalendarModal = () => {
    const options = getVisitSchoolOptions();
    const defaultSchool = options[0];
    if (defaultSchool?.id) setVisitSchoolId(defaultSchool.id);
    setVisitSavedSuccess(false);
    setShowVisitCalendarModal(true);
    fetchManagerSlots(visitDate, visitManagerId);
  };

  const getSelectedVisitSchool = () => {
    const pool = [
      ...shortlistedSchools.map((s: any) => s.school || s),
      ...suggestedSchools,
      ...masterSchoolsList,
    ];
    return pool.find((s: any) => (s.id || s._id) === visitSchoolId) || pool[0] || { name: 'Partner Boarding School', city: 'Dehradun' };
  };

  const buildGoogleCalendarUrl = () => {
    const sc = getSelectedVisitSchool();
    const startDate = new Date(`${visitDate}T${selectedSlotTime24}:00+05:30`);
    const endDate = new Date(startDate.getTime() + 45 * 60 * 1000);
    const fmtUtc = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
    const selectedMgr = visitManagers.find((m: any) => m.id === visitManagerId);
    const parentName = lead.fatherName || lead.parentName || 'Parent';
    const parentPhone = lead.parentPhone || lead.fatherPhone || lead.mobile || '';
    const isOnline = visitMode === 'ONLINE_ZOOM';
    const title = `${isOnline ? 'Online School Tour' : 'Campus Visit'}: ${sc.name} (${lead.studentName || 'Student'})`;
    const location = isOnline
      ? visitMeetingLink || 'Zoom / Google Meet'
      : `${sc.name}, ${sc.city || 'Uttarakhand'}`;
    const details =
      `BoardingEdu ${isOnline ? 'Online Virtual School Tour' : 'Offline Physical Campus Visit'}\n` +
      `Student: ${lead.studentName || 'Student'} (${lead.admissionClass || lead.applyingForGrade || 'Admission'})\n` +
      `Parent: ${parentName} (${parentPhone})\n` +
      `School: ${sc.name} (${sc.city || 'India'})\n` +
      `Manager: ${selectedMgr?.fullName || (user as any)?.fullName || 'BoardingEdu Manager'}\n` +
      (isOnline ? `Meeting Link: ${visitMeetingLink}\n` : `Maps: https://maps.google.com/?q=${encodeURIComponent(`${sc.name}, ${sc.city || ''}`)}\n`) +
      (parentPreferredSlotNote ? `Parent Note: ${parentPreferredSlotNote}\n` : '');

    const params = new URLSearchParams({
      action: 'TEMPLATE',
      text: title,
      dates: `${fmtUtc(startDate)}/${fmtUtc(endDate)}`,
      details,
      location,
    });
    const guests = [lead.parentEmail, selectedMgr?.email].filter(Boolean).join(',');
    if (guests) params.set('add', guests);
    return `https://calendar.google.com/calendar/render?${params.toString()}`;
  };

  const handleSaveVisitInCrm = async () => {
    setSavingVisit(true);
    try {
      const sc = getSelectedVisitSchool();
      const isoScheduled = new Date(`${visitDate}T${selectedSlotTime24}:00+05:30`).toISOString();
      await apiCall('/admissions/tours/schedule', 'POST', {
        leadId: lead.id,
        schoolId: sc?.id || null,
        schoolName: sc?.name || 'Partner Boarding School',
        tourType: visitMode,
        scheduledAt: isoScheduled,
        zoomMeetingUrl: visitMode === 'ONLINE_ZOOM' ? visitMeetingLink : null,
      });
      setVisitSavedSuccess(true);
      onShowToast('Visit slot saved in CRM! Now you can add to Google Calendar or send manually on WhatsApp.', 'success');
      fetchManagerSlots(visitDate, visitManagerId);
      await loadLeadDetailsAndHistory();
      if (onRefresh) onRefresh();
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to schedule visit.', 'danger');
    } finally {
      setSavingVisit(false);
    }
  };

  const handleSendVisitManualWhatsApp = () => {
    const cleanPhone = String(lead.parentPhone || lead.fatherPhone || lead.whatsappNumber || lead.mobile || '').replace(/\D/g, '').slice(-10);
    if (cleanPhone.length !== 10) {
      onShowToast('Parent mobile number not found.', 'danger');
      return;
    }
    const sc = getSelectedVisitSchool();
    const slotObj = visitSlots.find((s: any) => s.time24 === selectedSlotTime24);
    const slotLabel = slotObj?.label || selectedSlotTime24;
    const dateLabel = new Date(`${visitDate}T00:00:00+05:30`).toLocaleDateString('en-IN', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
    const selectedMgr = visitManagers.find((m: any) => m.id === visitManagerId);
    const mgrName = selectedMgr?.fullName || (user as any)?.fullName || 'BoardingEdu Manager';
    const gcalUrl = buildGoogleCalendarUrl();
    const isOnline = visitMode === 'ONLINE_ZOOM';

    const msg = isOnline
      ? `Hello ${lead.fatherName || lead.parentName || 'Parent'}!\n\n` +
        `Your *Online Virtual Campus Tour* for *${sc.name}* (${lead.studentName || 'Student'}) is confirmed!\n\n` +
        `• *Date:* ${dateLabel}\n` +
        `• *Time Slot:* ${slotLabel} IST\n` +
        `• *Manager:* ${mgrName} (BoardingEdu)\n` +
        `• *Meeting Link:* ${visitMeetingLink}\n\n` +
        `*Add to Google Calendar:*\n${gcalUrl}\n\n` +
        `We look forward to showing you the classrooms, hostels & admission details live!`
      : `Hello ${lead.fatherName || lead.parentName || 'Parent'}!\n\n` +
        `Your *Offline Physical Campus Visit* for *${sc.name}* (${lead.studentName || 'Student'}) is confirmed!\n\n` +
        `• *Date:* ${dateLabel}\n` +
        `• *Time Slot:* ${slotLabel} IST\n` +
        `• *Manager:* ${mgrName} (BoardingEdu)\n` +
        `• *Campus Location:* https://maps.google.com/?q=${encodeURIComponent(`${sc.name}, ${sc.city || ''}`)}\n\n` +
        `*Add to Google Calendar:*\n${gcalUrl}\n\n` +
        `We look forward to welcoming you at the campus!`;

    window.open(`https://wa.me/91${cleanPhone}?text=${encodeURIComponent(msg)}`, '_blank');
  };

  useEffect(() => {
    if (schools && schools.length > allSchools.length) {
      setAllSchools(schools);
    }
  }, [schools]);

  const loadLeadDetailsAndHistory = async () => {
    setLoadingAllSchools(true);
    try {
      const [leadRes, historyRes, matchRes, shortlistRes, schoolsRes] = await Promise.all([
        apiCall(`/leads/${lead.id}`).catch(() => null),
        apiCall(`/leads/${lead.id}/history`).catch(() => null),
        apiCall('/match/suggest', 'POST', {
          leadId: lead.id,
          annualBudget: lead.annualBudget || lead.budget_range,
          budgetMin: lead.budgetMin,
          budgetMax: lead.budgetMax,
          classGrade: lead.admissionClass || lead.applyingForGrade || '6',
          preferredBoard: lead.board || lead.preferredBoard || 'CBSE',
          preferredLocation: lead.preferredLocation || lead.city_preferred || '',
          state: lead.state || lead.remarksJson?.state || '',
          limit: 50,
        }).catch(() => null),
        apiCall(`/leads/${lead.id}/shortlist`).catch(() => null),
        apiCall('/schools?limit=2000').catch(() => null),
      ]);

      if (leadRes?.lead || leadRes?.data) {
        setLead(leadRes?.lead || leadRes?.data);
      }

      if (shortlistRes) {
        const slList = shortlistRes?.shortlists || shortlistRes?.data || [];
        setShortlistedSchools(Array.isArray(slList) ? slList : []);
      }

      if (schoolsRes) {
        const scList = schoolsRes?.schools || schoolsRes?.data?.schools || schoolsRes?.data || schoolsRes?.items || [];
        if (Array.isArray(scList) && scList.length > 0) {
          setAllSchools(scList);
        }
      } else if (schools && schools.length > 0) {
        setAllSchools(schools);
      }
      setLoadingAllSchools(false);

      // Build unified timeline
      const hist = historyRes?.history || historyRes?.data || {};
      const remList = hist.remarks || [];
      setRemarks(remList);

      const items: any[] = [];

      // 1. Remarks
      remList.forEach((r: any) => {
        items.push({
          type: 'remark',
          date: new Date(r.createdAt || Date.now()),
          title: 'Remark added',
          desc: `"${r.content || r.note}" — ${r.author?.fullName || r.userName || 'Counsellor'}`,
        });
      });

      // 2. Calls
      (hist.calls || []).forEach((c: any) => {
        const mins = Math.floor((c.durationSeconds || 180) / 60);
        const secs = (c.durationSeconds || 180) % 60;
        const durStr = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')} min`;
        items.push({
          type: 'call',
          date: new Date(c.calledAt || c.createdAt || Date.now()),
          title: 'Call logged',
          desc: `Outcome: ${c.outcome || 'Connected'} | ${durStr} — ${c.caller?.fullName || 'Counsellor'}`,
        });
      });

      // 3. WhatsApp
      (hist.whatsapp || []).forEach((w: any) => {
        items.push({
          type: 'whatsapp',
          date: new Date(w.sentAt || w.createdAt || Date.now()),
          title: 'WhatsApp shared',
          desc: `Sent to parent (${w.recipientMobile || lead.mobile}) — ${w.sender?.fullName || 'Counsellor'}`,
        });
      });

      // 4. Lead created entry
      items.push({
        type: 'created',
        date: new Date(lead.createdAt || Date.now()),
        title: 'Lead created',
        desc: `By ${lead.createdBy?.fullName || 'Rahul'} | Source: ${lead.leadSource || lead.source || 'Call'}`,
      });

      // Sort descending
      items.sort((a, b) => b.date.getTime() - a.date.getTime());
      setHistoryTimeline(items);

      // Suggestions: Strictly use location-matched schools from /match/suggest (NEVER fall back to wrong-state schools!)
      const matchPayload = matchRes?.data || matchRes || {};
      const locationValid = matchPayload?.location_valid !== false;
      const invalidMsg = matchPayload?.invalid_reason || null;
      const suggestions =
        matchPayload?.schools ||
        matchPayload?.suggested_schools ||
        matchPayload?.matches ||
        (Array.isArray(matchPayload) ? matchPayload : []);

      if (!locationValid) {
        setLocationInvalidReason(
          invalidMsg ||
            `Lead Not Valid — No schools available in School Management for ${lead.preferredLocation || lead.state || 'the selected location'}.`
        );
        setSuggestedSchools([]);
      } else {
        setLocationInvalidReason(null);
        setSuggestedSchools(Array.isArray(suggestions) ? suggestions : []);
      }
    } catch {
      // Non-fatal background load
    }
  };

  useEffect(() => {
    setEditStudentName(lead.studentName || '');
    setEditMobile(lead.fatherPhone || lead.mobile || '');
    setEditFatherName(lead.fatherName || lead.parentName || '');
    setEditMotherName(lead.motherName || '');
    setEditBudget(lead.annualBudget || lead.budget_range || '₹4L – ₹5L');
    setFollowUpDate(lead.nextFollowUpDate ? String(lead.nextFollowUpDate).slice(0, 10) : '');
    setFollowUpReason(lead.followUpReason || lead.nextFollowUpReason || 'Call after fees discussion');

    loadLeadDetailsAndHistory();
  }, [lead.id]);

  // Handle Save Remark
  const handleSaveRemark = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRemark.trim()) return;
    setSavingRemark(true);
    try {
      await apiCall(`/leads/${lead.id}/remarks`, 'POST', {
        note: newRemark.trim(),
      });
      onShowToast('Remark added permanently to history timeline!', 'success');
      setNewRemark('');
      await loadLeadDetailsAndHistory();
      if (onRefresh) onRefresh();
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to save remark.', 'danger');
    } finally {
      setSavingRemark(false);
    }
  };

  // Handle Save Edit
  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingEdit(true);
    try {
      const res = await apiCall(`/leads/${lead.id}`, 'PUT', {
        version: lead.version ?? 1,
        studentName: editStudentName.trim(),
        parentPhone: editMobile.trim(),
        mobile: editMobile.trim(),
        fatherName: editFatherName.trim(),
        motherName: editMotherName.trim(),
        annualBudget: editBudget,
        budget_range: editBudget,
      });
      const updatedLead = res?.lead || res?.data?.lead || res?.data;
      if (updatedLead?.id) {
        setLead((prev: any) => ({ ...prev, ...updatedLead }));
      }
      onShowToast('Student & Parent lead details updated across all roles!', 'success');
      setIsEditing(false);
      await loadLeadDetailsAndHistory();
      if (onRefresh) onRefresh();
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to update lead.', 'danger');
    } finally {
      setSavingEdit(false);
    }
  };

  // Fee formatter matching Image 2
  const formatSchoolFee = (s: any) => {
    if (!s) return '₹4.5 Lakh';
    if (s.feesDisplay && !s.feesDisplay.includes('undefined')) return s.feesDisplay;
    const min = s.minFeeAnnual || s.min_fee_annual || s.minFee;
    const max = s.maxFeeAnnual || s.max_fee_annual || s.maxFee;
    if (min) {
      const minLakh = (Number(min) / 100000).toFixed(2).replace(/\.00$/, '').replace(/\.([1-9])0$/, '.$1');
      if (max && Number(max) !== Number(min)) {
        const maxLakh = (Number(max) / 100000).toFixed(2).replace(/\.00$/, '').replace(/\.([1-9])0$/, '.$1');
        return `₹${minLakh}L - ₹${maxLakh}L`;
      }
      return `₹${minLakh} Lakh`;
    }
    return '₹4L – ₹5L';
  };

  // Helper to get active list of real schools for WhatsApp:
  // ALWAYS includes 2 auto-suggested area schools + ALL manually shortlisted schools together (deduplicated)!
  const getActiveSchoolsForWhatsApp = () => {
    const combined: any[] = [];
    const seenKeys = new Set<string>();
    const addUnique = (raw: any) => {
      const sc = raw?.school || raw;
      if (!sc || !sc.name) return;
      const key = String(sc.id || sc._id || sc.name).trim().toLowerCase();
      if (seenKeys.has(key)) return;
      seenKeys.add(key);
      combined.push(sc);
    };

    // 1. Collect up to 2 auto-suggested schools matching BOTH the lead's selected board(s) AND selected area
    const autoAreaSchools: any[] = [];
    const addAuto = (raw: any) => {
      if (autoAreaSchools.length >= 2) return;
      const sc = raw?.school || raw;
      if (!sc || !sc.name) return;
      if (!matchesLeadBoard(sc)) return;
      const key = String(sc.id || sc._id || sc.name).trim().toLowerCase();
      if (autoAreaSchools.some((x) => String(x.id || x._id || x.name).trim().toLowerCase() === key)) return;
      autoAreaSchools.push(sc);
    };

    if (suggestedSchools && suggestedSchools.length > 0) {
      suggestedSchools
        .map((item: any) => item.school || item)
        .filter((s: any) => matchesLeadPreferredArea(s))
        .forEach(addAuto);
    }

    const pool = (allSchools && allSchools.length > 0) ? allSchools : (schools || []);
    if (autoAreaSchools.length < 2 && pool.length > 0) {
      const sortPartnerFirst = (arr: any[]) =>
        [...arr].sort((a: any, b: any) => (b?.isPartner ? 1 : 0) - (a?.isPartner ? 1 : 0));
      const areaPool = sortPartnerFirst(
        leadPreferredAreaRaw
          ? pool.filter((s: any) => matchesLeadPreferredArea(s))
          : pool,
      );
      const pBudgetMax = Number(lead.budgetMax || 500000);
      areaPool
        .filter((s: any) => {
          const min = Number(s.minFeeAnnual || s.min_fee_annual || s.minFee || 0);
          return min > 0 && min <= pBudgetMax * 1.35;
        })
        .forEach(addAuto);
      if (autoAreaSchools.length < 2) {
        areaPool.forEach(addAuto);
      }
      // If specific city only has < 2 schools in DB, pick from the SAME state (never from another state!)
      if (autoAreaSchools.length < 2 && leadPreferredAreaRaw) {
        const parenMatch = leadPreferredAreaRaw.match(/\(([^)]+)\)\s*$/);
        const targetState = normalizeGeoText(
          parenMatch?.[1] ||
            String(lead?.state || lead?.remarksJson?.state || autoAreaSchools[0]?.state || leadPreferredAreaRaw || '')
        );
        if (targetState) {
          const sameStatePool = sortPartnerFirst(
            pool.filter((s: any) => {
              const st = normalizeGeoText(String(s.state || ''));
              return st && (st === targetState || st.includes(targetState) || targetState.includes(st));
            }),
          );
          sameStatePool
            .filter((s: any) => {
              const min = Number(s.minFeeAnnual || s.min_fee_annual || s.minFee || 0);
              return min > 0 && min <= pBudgetMax * 1.35;
            })
            .forEach(addAuto);
          if (autoAreaSchools.length < 2) {
            sameStatePool.forEach(addAuto);
          }
        }
      }
      // Only fall back to all-India board/budget schools when NO preferred area/state was set on the lead
      if (autoAreaSchools.length < 2 && !leadPreferredAreaRaw) {
        const leadBoard = String(lead.preferredBoard || lead.board || '').trim().toLowerCase();
        const sortedPool = sortPartnerFirst(pool);
        if (leadBoard) {
          sortedPool
            .filter((s: any) => {
              const sb = String(s.board || '').toLowerCase();
              const min = Number(s.minFeeAnnual || s.min_fee_annual || s.minFee || 0);
              return sb.includes(leadBoard) && (min === 0 || min <= pBudgetMax * 1.5);
            })
            .forEach(addAuto);
        }
        if (autoAreaSchools.length < 2) {
          sortedPool
            .filter((s: any) => {
              const min = Number(s.minFeeAnnual || s.min_fee_annual || s.minFee || 0);
              return min > 0 && min <= pBudgetMax * 1.5;
            })
            .forEach(addAuto);
        }
        if (autoAreaSchools.length < 2) {
          sortedPool.forEach(addAuto);
        }
      }
    }

    // 2. Always start WhatsApp Parent modal with ONLY the top 2 auto-suggested schools (matching lead board & area).
    // Manager can then manually add as many additional schools as needed via "+ Add School"!
    autoAreaSchools.slice(0, 2).forEach(addUnique);

    return combined;
  };

  // Generate English Message (Always uses Real Schools from DB matching budget)
  const generateEnglishMessage = (schoolsToSend?: any[]) => {
    const parentName = lead.fatherName || lead.motherName || lead.parentName || 'Parent';
    const studentName = lead.studentName || 'Student';
    const rawGrade = String(lead.admissionClass || lead.applyingForGrade || lead.classGrade || '6').trim();
    const classNum = rawGrade.replace(/^class\s*/i, '');
    const board = lead.board || lead.preferredBoard || 'CBSE';
    const budgetRange =
      lead.annualBudget ||
      (lead.budgetMin || lead.budgetMax
        ? `₹${(Number(lead.budgetMin || 300000) / 100000).toFixed(0)}L – ₹${(Number(lead.budgetMax || 600000) / 100000).toFixed(0)}L`
        : 'your preferred budget');

    const activeList = (schoolsToSend && schoolsToSend.length > 0) ? schoolsToSend : getActiveSchoolsForWhatsApp();

    const schoolLines = activeList.length > 0
      ? activeList.map((item, idx) => {
          const s = item.school || item;
          return `${idx + 1}. ${s.name} – ${formatSchoolFee(s)}`;
        }).join('\n')
      : '1. Top Verified Boarding Schools matching your criteria';

    return `Hello ${parentName}! Welcome to *BoardingEdu*\n\nThank you for reaching out! We help parents find the best Boarding & Day Schools across India with free admission guidance.\n\nBased on your requirements for *${studentName} (Class ${classNum} – ${board})* within your budget of *${budgetRange}*, here are the recommended schools & fee structure:\n\n*Recommended Schools & Fee Structure*\n${schoolLines}\n\nPlease reply with any school name if you would like its complete details.\n\nThank you!\n*Team BoardingEdu*`;
  };

  // Generate Translated Message (English, Hindi, Gujarati, Marathi, Bengali, Punjabi, Telugu, Tamil, Hinglish)
  const generateTranslatedMessage = (lang: string, schoolsToSend?: any[]) => {
    if (lang === 'en' || lang === 'english') {
      return generateEnglishMessage(schoolsToSend);
    }

    const parentName = lead.fatherName || lead.motherName || lead.parentName || 'अभिभावक';
    const studentName = lead.studentName || 'विद्यार्थी';
    const rawGrade = String(lead.admissionClass || lead.applyingForGrade || lead.classGrade || '6');
    const cleanGradeNum = rawGrade.replace(/^class\s*/i, '');
    const board = lead.board || lead.preferredBoard || 'CBSE';
    const counsellorName = user?.fullName || 'राहुल शर्मा';

    const formatFeeLang = (s: any, l: string) => {
      const fee = formatSchoolFee(s);
      if (l === 'hi' || l === 'mr' || l === 'pa') return fee.replace(/Lakh/gi, 'लाख').replace(/L\b/g, ' लाख');
      if (l === 'gu') return fee.replace(/Lakh/gi, 'લાખ').replace(/L\b/g, ' લાખ');
      if (l === 'bn') return fee.replace(/Lakh/gi, 'লাখ').replace(/L\b/g, ' লাখ');
      if (l === 'te') return fee.replace(/Lakh/gi, 'లక్షలు').replace(/L\b/g, ' లక్షలు');
      if (l === 'ta') return fee.replace(/Lakh/gi, 'லட்சம்').replace(/L\b/g, ' லட்சம்');
      return fee;
    };

    const activeList = (schoolsToSend && schoolsToSend.length > 0) ? schoolsToSend : getActiveSchoolsForWhatsApp();

    const schoolLines = activeList.map((item, idx) => {
      const s = item.school || item;
      return `${idx + 1}. ${s.name} – ${formatFeeLang(s, lang)}`;
    }).join('\n');

    if (lang === 'hi') {
      return `नमस्ते ${parentName} जी,\nBoardingEdu की ओर से शुभकामनाएं!\n\nआपके बच्चे (${studentName}, कक्षा ${cleanGradeNum} – ${board}) के लिए, हमने निम्नलिखित आवासीय विद्यालयों को प्रवेश के लिए चुना है:\n\n*अनुशंसित विद्यालय और शुल्क विवरण*\n\n${schoolLines}\n\nहमारी टीम ने ${studentName} के लिए सर्वोत्तम विद्यालय खोजने हेतु इन विकल्पों को सावधानीपूर्वक चुना है।\n\n*क्या आप इन विद्यालयों, इनकी सुविधाओं, प्रवेश प्रक्रिया और शुल्क विवरण के बारे में और जानकारी चाहेंगे?*\n\nहमें खुशी होगी आपकी सहायता करने में!\n\nसादर,\n*${counsellorName}*\nBoardingEdu – स्कूल प्रवेश परामर्श टीम`;
    }

    if (lang === 'gu') {
      return `નમસ્તે ${parentName} જી,\nBoardingEdu તરફથી શુભેચ્છાઓ!\n\n${studentName} (ધોરણ ${cleanGradeNum} – ${board}) માટે અમારી કાઉન્સેલિંગ ટીમે એડમિશન માટે નીચે મુજબની બોર્ડિંગ સ્કૂલો પસંદ કરી છે:\n\n*ભલામણ કરેલ શાળાઓ અને ફીનું માળખું*\n\n${schoolLines}\n\nશું તમે આ શાળાઓ, તેમની સુવિધાઓ, પ્રવેશ પ્રક્રિયા અને ફી માળખા વિશે વધુ જાણવા માંગો છો?\n\nઅમને તમારી મદદ કરવામાં આનંદ થશે!\n\nસાદર,\n*${counsellorName}*\nBoardingEdu – શાળા પ્રવેશ પરામર્શ ટીમ`;
    }

    if (lang === 'mr') {
      return `नमस्ते ${parentName} जी,\nBoardingEdu कडून मनःपूर्वक शुभेच्छा!\n\n${studentName} (इयत्ता ${cleanGradeNum} – ${board}) च्या प्रवेशासाठी आमच्या समुपदेशन संघाने खालील बोर्डिंग शाळा निवडल्या आहेत:\n\n*शिफारस केलेल्या शाळा आणि फी रचना*\n\n${schoolLines}\n\nतुम्हाला या शाळा, त्यांच्या सुविधा, प्रवेश प्रक्रिया आणि फी रचनेबद्दल अधिक माहिती हवी आहे का?\n\nआम्हाला तुम्हाला मदत करण्यास आनंद होईल!\n\nसादर,\n*${counsellorName}*\nBoardingEdu – शाळा प्रवेश समुपदेशन संघ`;
    }

    if (lang === 'bn') {
      return `নমস্কার ${parentName} বাবু,\nBoardingEdu-এর পক্ষ থেকে শুভেচ্ছা!\n\n${studentName} (শ্রেণী ${cleanGradeNum} – ${board})-এর ভর্তির জন্য আমাদের কাউন্সেলিং টিম নিম্নলিখিত বোর্ডিং স্কুলগুলি শর্টলিস্ট করেছে:\n\n*প্রস্তাবিত স্কুল ও ফি কাঠামো*\n\n${schoolLines}\n\nআপনি কি এই স্কুলগুলি, এদের সুবিধা, ভর্তি প্রক্রিয়া এবং ফি কাঠামো সম্পর্কে আরও জানতে চান?\n\nআমরা আপনাকে সাহায্য করতে পেরে আনন্দিত হব!\n\nবিনীত,\n*${counsellorName}*\nBoardingEdu – স্কুল ভর্তি কাউন্সেলিং দল`;
    }

    if (lang === 'pa') {
      return `ਸਤਿ ਸ਼੍ਰੀ ਅਕਾਲ ${parentName} ਜੀ,\nBoardingEdu ਵੱਲੋਂ ਸ਼ੁਭਕਾਮਨਾਵਾਂ!\n\n${studentName} (ਜਮਾਤ ${cleanGradeNum} – ${board}) ਦੇ ਦਾਖਲੇ ਲਈ ਸਾਡੀ ਕਾਉਂਸਲਿੰਗ ਟੀਮ ਨੇ ਇਹ ਬੋਰਡਿੰਗ ਸਕੂਲ ਚੁਣੇ ਹਨ:\n\n*ਸਿਫ਼ਾਰਸ਼ ਕੀਤੇ ਸਕੂਲ ਅਤੇ ਫੀਸ ਢਾਂਚਾ*\n\n${schoolLines}\n\nਕੀ ਤੁਸੀਂ ਇਹਨਾਂ ਸਕੂਲਾਂ, ਇਹਨਾਂ ਦੀਆਂ ਸਹੂਲਤਾਂ, ਦਾਖਲਾ ਪ੍ਰਕਿਰਿਆ ਅਤੇ ਫੀਸ ਬਾਰੇ ਹੋਰ ਜਾਣਨਾ ਚਾਹੋਗੇ?\n\nਸਾਨੂੰ ਤੁਹਾਡੀ ਮਦਦ ਕਰਨ ਵਿੱਚ ਖੁਸ਼ੀ ਹੋਵੇਗੀ!\n\nਨਿੱਘੀਆਂ ਸ਼ੁਭਕਾਮਨਾਵਾਂ,\n*${counsellorName}*\nBoardingEdu – ਸਕੂਲ ਦਾਖਲਾ ਕਾਉਂਸਲਿੰਗ ਟੀਮ`;
    }

    if (lang === 'te') {
      return `నమస్తే ${parentName} గారు,\nBoardingEdu తరపున శుభాకాంక్షలు!\n\n${studentName} (${cleanGradeNum}వ తరగతి – ${board}) ప్రవేశం కోసం మా కౌన్సెలింగ్ బృందం క్రింది బోర్డింగ్ పాఠశాలలను షార్ట్‌లిస్ట్ చేసింది:\n\n*సిఫార్సు చేయబడిన పాఠశాలలు & ఫీజు వివరాలు*\n\n${schoolLines}\n\nఈ పాఠశాలలు, సౌకర్యాలు, ప్రవేశ ప్రక్రియ మరియు ఫీజు వివరాల గురించి మీరు మరింత తెలుసుకోవాలనుకుంటున్నారా?\n\nమీకు సహాయం చేయడానికి మేము సంతోషిస్తాము!\n\nశుభాకాంక్షలతో,\n*${counsellorName}*\nBoardingEdu – స్కూల్ అడ్మిషన్ కౌన్సెలింగ్ టీమ్`;
    }

    if (lang === 'ta') {
      return `வணக்கம் ${parentName} அவர்களே,\nBoardingEdu சார்பாக வாழ்த்துக்கள்!\n\n${studentName} (வகுப்பு ${cleanGradeNum} – ${board}) சேர்க்கைக்காக எங்கள் ஆலோசனைக் குழு பின்வரும் உறைவிடப் பள்ளிகளைத் தேர்ந்தெடுத்துள்ளது:\n\n*பரிந்துரைக்கப்பட்ட பள்ளிகள் & கட்டண விவரம்*\n\n${schoolLines}\n\nஇந்தப் பள்ளிகள், வசதிகள், சேர்க்கை முறை மற்றும் கட்டண விவரங்கள் பற்றி மேலும் அறிய விரும்புகிறீர்களா?\n\nஉங்களுக்கு உதவ நாங்கள் மகிழ்ச்சியடைகிறோம்!\n\nஅன்புடன்,\n*${counsellorName}*\nBoardingEdu – பள்ளி சேர்க்கை ஆலோசனைக் குழு`;
    }

    // Default clean English
    return generateEnglishMessage(schoolsToSend);
  };

  // Get active text to send (matches the selected language & any edits in the message box)
  const getFinalMessageToSend = () => {
    const schoolsList = waSelectedSchools.length > 0 ? waSelectedSchools : getActiveSchoolsForWhatsApp();
    return translatedWaMessage || generateTranslatedMessage(selectedLanguage, schoolsList);
  };

  // Helper to update WhatsApp school list & immediately regenerate message text
  const syncWaMessagesForSchools = (nextSchools: any[], lang: string = selectedLanguage) => {
    setWaSelectedSchools(nextSchools);
    persistParentWaSchools(nextSchools);
    setCustomWaMessage(generateEnglishMessage(nextSchools));
    setTranslatedWaMessage(generateTranslatedMessage(lang, nextSchools));
  };

  // Add a school directly inside the Send/Resend WhatsApp modal
  const handleAddSchoolInWaModal = async (school: any) => {
    if (!school) return;
    const sc = school.school || school;
    const scId = sc.id || sc._id || sc.name;
    const currentList = waSelectedSchools.length > 0 ? waSelectedSchools : getActiveSchoolsForWhatsApp();
    const alreadyExists = currentList.some((item: any) => {
      const existing = item.school || item;
      return (existing.id || existing._id || existing.name) === scId;
    });
    if (alreadyExists) {
      onShowToast(`${sc.name} is already added in this WhatsApp message.`, 'warning');
      return;
    }
    const nextList = [...currentList, sc];
    syncWaMessagesForSchools(nextList);
    onShowToast(`Added ${sc.name} to WhatsApp message!`, 'success');
    // Also persist to lead shortlist in background if school has an ID
    if (sc.id) {
      apiCall(`/leads/${lead.id}/shortlist`, 'POST', {
        school_id: sc.id,
        priority_rank: nextList.length,
      })
        .then(() => loadLeadDetailsAndHistory())
        .catch(() => {});
    }
  };

  // Remove a school from the Send/Resend WhatsApp modal
  const handleRemoveSchoolInWaModal = (school: any) => {
    const sc = school.school || school;
    const scId = sc.id || sc._id || sc.name;
    const currentList = waSelectedSchools.length > 0 ? waSelectedSchools : getActiveSchoolsForWhatsApp();
    const nextList = currentList.filter((item: any) => {
      const existing = item.school || item;
      return (existing.id || existing._id || existing.name) !== scId;
    });
    syncWaMessagesForSchools(nextList);
  };

  // Open WhatsApp Send / Resend Modal
  const handleOpenWhatsAppModal = (openPicker = false) => {
    const listToUse = getActiveSchoolsForWhatsApp();
    setWaSelectedSchools(listToUse);
    const eng = generateEnglishMessage(listToUse);
    const trans = generateTranslatedMessage(selectedLanguage, listToUse);
    setCustomWaMessage(eng);
    setTranslatedWaMessage(trans);
    setIsEditingTranslated(false);
    setShowWaAddSchool(Boolean(openPicker));
    setWaSchoolSearch('');
    setWaStateFilter(leadPreferredAreaRaw ? 'LEAD_AREA' : 'ALL');
    setWaPartnerFilter('ALL');
    setShowWhatsAppModal(true);
  };

  const didAutoOpenWaRef = React.useRef(false);
  useEffect(() => {
    if (initialOpenWhatsApp && !didAutoOpenWaRef.current) {
      didAutoOpenWaRef.current = true;
      handleOpenWhatsAppModal(initialOpenSchoolPicker);
    }
  }, [initialOpenWhatsApp, initialOpenSchoolPicker]);

  // Handle Language Change & Translate trigger
  const handleLanguageChange = (newLang: string) => {
    setSelectedLanguage(newLang);
    const listToUse = waSelectedSchools.length > 0 ? waSelectedSchools : getActiveSchoolsForWhatsApp();
    const trans = generateTranslatedMessage(newLang, listToUse);
    setTranslatedWaMessage(trans);
    onShowToast(`Translated to ${newLang.toUpperCase()}!`, 'success');
  };

  // Copy text helper
  const handleCopyText = (text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedSuccess(true);
    onShowToast('Text copied to clipboard!', 'success');
    setTimeout(() => setCopiedSuccess(false), 2000);
  };

  // Open Direct WhatsApp (wa.me link with parent phone & encoded message)
  const handleOpenWhatsAppDirect = async () => {
    const cleanPhone = String(lead.parentPhone || lead.whatsappNumber || lead.fatherPhone || lead.mobile || '').replace(/\D/g, '').slice(-10);
    if (cleanPhone.length !== 10) {
      onShowToast('Parent mobile number not found.', 'danger');
      return;
    }
    // Double safety gate: verify EVERY school in "Schools in Message" matches the lead's saved board(s)
    const activeToSend = waSelectedSchools.length > 0 ? waSelectedSchools : getActiveSchoolsForWhatsApp();
    const firstMismatched = activeToSend
      .map((item: any) => item?.school || item)
      .find((sc: any) => sc && !matchesLeadBoard(sc));
    if (firstMismatched) {
      guardBoardBeforeAdd(firstMismatched, true);
      return;
    }
    const activeSchoolIds = activeToSend
      .map((item: any) => (item?.school || item)?.id)
      .filter(Boolean);
    persistParentWaSchools(activeToSend);
    const msgToSend = getFinalMessageToSend();
    // 1. If CRM WhatsApp Bot is connected, send directly in background (ZERO pop-up!)
    try {
      const botRes = await apiCall('/whatsapp/bot/counsellor/send', 'POST', {
        phone: cleanPhone,
        message: msgToSend,
        leadId: lead.id,
        schoolIds: activeSchoolIds,
      });
      const botData = botRes?.data || botRes;
      if (botData?.delivered) {
        onShowToast(`WhatsApp message sent directly to +91 ${cleanPhone}!`, 'success');
        setShowWhatsAppModal(false);
        await loadLeadDetailsAndHistory();
        if (onRefresh) onRefresh();
        return;
      }
    } catch {
      // Bot not connected — fallback to wa.me below
    }

    // 2. Fallback to manual wa.me (mobile-safe, avoids "Pop-up blocked")
    apiCall('/whatsapp/generate-link', 'POST', {
      lead_id: lead.id,
      message: msgToSend,
      schoolIds: activeSchoolIds,
    })
      .then((res) => {
        if (res?.logUuid || res?.log_id) setLastWaLogUuid(res.logUuid || res.log_id);
      })
      .catch(() => {});

    const waUrl = `https://wa.me/91${cleanPhone}?text=${encodeURIComponent(msgToSend)}`;
    const isMobile = /android|iphone|ipad|ipod|mobile/i.test(navigator.userAgent || '');
    if (isMobile) {
      window.location.href = waUrl;
    } else {
      const popup = window.open(waUrl, '_blank', 'noopener,noreferrer');
      if (!popup) window.location.href = waUrl;
    }
    onShowToast('WhatsApp chat opened! Send message and click "Confirm Send" to log.', 'success');
  };

  // Confirm WhatsApp Sent (Logs to timeline & resolves pending queue)
  const handleConfirmWhatsAppSent = async () => {
    const activeToSend = waSelectedSchools.length > 0 ? waSelectedSchools : getActiveSchoolsForWhatsApp();
    const firstMismatched = activeToSend
      .map((item: any) => item?.school || item)
      .find((sc: any) => sc && !matchesLeadBoard(sc));
    if (firstMismatched) {
      guardBoardBeforeAdd(firstMismatched, true);
      return;
    }
    const activeSchoolIds = activeToSend
      .map((item: any) => (item?.school || item)?.id)
      .filter(Boolean);
    persistParentWaSchools(activeToSend);
    const cleanPhone = String(lead.fatherPhone || lead.mobile || lead.parentPhone || '').replace(/\D/g, '').slice(-10);
    const msgToSend = getFinalMessageToSend();
    setIsSendingWa(true);
    try {
      await apiCall('/whatsapp/log', 'POST', {
        lead_id: lead.id,
        log_uuid: lastWaLogUuid,
        recipient_mobile: cleanPhone,
        message: msgToSend,
        schoolIds: activeSchoolIds,
        notes: `Shortlist sent (${selectedLanguage.toUpperCase()}) via WhatsApp Web`,
      }).catch(async (err: any) => {
        if (String(err?.message || '').toLowerCase().includes('board mismatch')) {
          throw err;
        }
        // Fallback: log remark
        await apiCall(`/leads/${lead.id}/remarks`, 'POST', {
          note: `WhatsApp shortlist sent to parent (${cleanPhone}) in ${selectedLanguage.toUpperCase()}`,
        });
      });
      onShowToast('WhatsApp message logged in lead timeline!', 'success');
      setShowWhatsAppModal(false);
      await loadLeadDetailsAndHistory();
      if (onRefresh) onRefresh();
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to confirm WhatsApp.', 'danger');
    } finally {
      setIsSendingWa(false);
    }
  };

  // Generate Comprehensive School Dossier & Prospectus for WhatsApp
  const generateSchoolDossier = (s: any, lang: 'english' | 'hinglish' = 'english') => {
    if (!s) return '';
    const parentName = lead.fatherName || lead.parentName || lead.studentName || 'Parent';
    const studentName = lead.studentName || 'Student';
    const classGrade = lead.admissionClass || '6';
    const board = lead.board || s.board || 'CBSE';
    const counsellorName = ((user as any)?.name || (user as any)?.fullName || (user as any)?.email?.split('@')[0] || 'Rahul Sharma').replace(/[^a-zA-Z\s]/g, '').trim() || 'Rahul Sharma';

    // Extract real data
    const schoolName = s.name || 'Boarding School';
    const city = s.city || 'Dehradun';
    const state = s.state || 'Uttarakhand';
    const location = s.details?.address || `${city}, ${state}`;
    const campusSize = s.details?.campus_size || s.campus_size || (s.name?.toLowerCase().includes('kasiga') ? '35 Acres' : s.name?.toLowerCase().includes('doon') ? '72 Acres' : s.name?.toLowerCase().includes('asian') ? '16 Acres' : '25+ Acres Green Campus');
    
    // Rankings
    const stateRank = s.rank || (s.name?.toLowerCase().includes('kasiga') ? 6 : 8);
    const nationalRank = s.name?.toLowerCase().includes('kasiga') ? 'Top 15 All-India' : `Top ${Math.min(30, (stateRank || 5) * 3)} All-India`;

    // Fee structure
    const feeText = formatSchoolFee(s);

    // Student teacher ratio
    const ratio = s.details?.student_teacher_ratio || '5:1';

    return `Hello ${parentName}! Welcome to *BoardingEdu*\n\nThank you for reaching out! We help parents find the best Boarding & Day Schools across India with free admission guidance.\n\nAs requested, here is the complete official prospectus and detailed fee & campus dossier for *${schoolName}* for *${studentName} (Class ${classGrade.replace(/^class\s*/i, '')} – ${board})*:\n\n*${schoolName.toUpperCase()} – COMPREHENSIVE SCHOOL DOSSIER*\n\n• *Location:* ${location}\n• *Campus Area:* ${campusSize} (Lush Green Pollution-Free Campus)\n• *Rankings & Recognition:*\n   - *State Ranking:* #${stateRank} Top Boarding School in ${state}\n   - *National Ranking:* ${nationalRank} Residential School in India\n• *Affiliation & Boards:* ${s.board || 'CBSE & Cambridge'} | ${s.genderType || s.gender || 'Co-Ed Boarding'} | Classes: ${s.details?.classes || '4 to 12'}\n\n*Annual Fee Structure:*\n   • *Total Annual Fee:* ${feeText}\n   • *Fee Inclusions:* Academic Tuition, AC Boarding Hostel, Wholesome Meals, Laundry, Professional Sports Coaching, 24/7 Medical Care.\n\n*Food & Dining (Pure Veg & Non-Veg):*\n   • Separate hygienic kitchen & dining sections for 100% Pure Vegetarian and Non-Vegetarian food.\n   • 4 balanced, nutritionist-planned meals daily (Breakfast, Lunch, High Tea & Snacks, Dinner).\n   • Jain food and special dietary requirements provided on request.\n\n*World-Class Facilities & Sports Infrastructure:*\n   • *Sports:* International-standard Swimming Pool, Cricket Oval, Football Field, Tennis & Basketball Courts, Indoor Badminton & Table Tennis.\n   • *Boarding Hostels:* Modern Air-Conditioned dorms with 24/7 resident House Parents & security.\n   • *Mentorship:* ${ratio} Student-to-Teacher Ratio for personalized academic attention.\n   • *Healthcare:* 24/7 On-Campus Infirmary with full-time resident Doctor & nursing staff.\n   • *Co-Curricular:* Advanced Robotics Lab, Modern Science Labs, Music, Dance & Fine Arts Studios.\n\n*Admission Process for Class ${classGrade.replace(/^class\s*/i, '')}:*\n   1. Online Registration & Application Form\n   2. Student Interaction & Skill Assessment\n   3. Offer Letter Issuance & Seat Confirmation\n\nWould you like to schedule a campus tour or arrange a direct interaction with the ${schoolName} Admission Committee?\n\nWarm Regards,\n*${counsellorName}*\nBoardingEdu – School Admission Counselling Team\nHelpline / WhatsApp: +91 7249417658`;
  };

  // Open Dossier Modal
  const handleOpenDossierModal = (school: any) => {
    setSelectedDossierSchool(school);
    const text = generateSchoolDossier(school, dossierLang);
    setCustomDossierText(text);
    setIsEditingDossier(false);
    setShowDossierModal(true);
  };

  // Toggle Dossier Language
  const handleToggleDossierLanguage = (newLang: 'english' | 'hinglish') => {
    setDossierLang(newLang);
    if (selectedDossierSchool) {
      const text = generateSchoolDossier(selectedDossierSchool, newLang);
      setCustomDossierText(text);
      setIsEditingDossier(false);
      onShowToast(`Switched dossier to ${newLang === 'hinglish' ? 'Hinglish' : 'English'}!`, 'success');
    }
  };

  // Send School Dossier on WhatsApp
  const handleSendDossierOnWhatsApp = async () => {
    if (!selectedDossierSchool) return;
    const cleanPhone = String(lead.fatherPhone || lead.mobile || lead.parentPhone || '').replace(/\D/g, '').slice(-10);
    if (!cleanPhone) {
      onShowToast('Parent mobile number not found.', 'danger');
      return;
    }
    const textToSend = customDossierText || generateSchoolDossier(selectedDossierSchool, dossierLang);
    setIsSendingDossier(true);
    try {
      await apiCall(`/leads/${lead.id}/remarks`, 'POST', {
        note: `Sent complete School Dossier & Brochure for ${selectedDossierSchool.name} to parent (${cleanPhone}) via WhatsApp.`,
      });
      await loadLeadDetailsAndHistory();
      if (onRefresh) onRefresh();
    } catch {
      // Background logging error non-blocking
    } finally {
      setIsSendingDossier(false);
    }

    window.open(`https://wa.me/91${cleanPhone}?text=${encodeURIComponent(textToSend)}`, '_blank');
    onShowToast(`WhatsApp opened with ${selectedDossierSchool.name} Dossier! Logged in timeline.`, 'success');
  };

  // Copy Dossier Text
  const handleCopyDossierText = () => {
    const textToSend = customDossierText || generateSchoolDossier(selectedDossierSchool, dossierLang);
    navigator.clipboard.writeText(textToSend);
    setDossierCopied(true);
    onShowToast('School Dossier copied to clipboard!', 'success');
    setTimeout(() => setDossierCopied(false), 2000);
  };

  // Add School to Shortlist
  const handleAddSchoolToShortlist = async (s: any) => {
    const schoolId = s.id || s.school_id;
    setAddingSchoolId(schoolId);
    try {
      await apiCall(`/leads/${lead.id}/shortlist`, 'POST', {
        school_id: schoolId,
        priority_rank: (shortlistedSchools.length || 0) + 1,
      });
      onShowToast(`Shortlisted ${s.name} for parent WhatsApp report!`, 'success');
      await loadLeadDetailsAndHistory();
    } catch (err: any) {
      onShowToast(err?.message || `${s.name} is already in shortlist.`, 'warning');
    } finally {
      setAddingSchoolId(null);
    }
  };

  // Remove School from Shortlist
  const handleRemoveSchoolFromShortlist = async (schoolId: string, schoolName: string) => {
    try {
      await apiCall(`/leads/${lead.id}/shortlist/${schoolId}`, 'DELETE');
      onShowToast(`Removed ${schoolName} from shortlist.`, 'success');
      await loadLeadDetailsAndHistory();
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to remove school.', 'danger');
    }
  };

  // Complete master list of schools from Documents / DB (all 1,370+ schools)
  const masterSchoolsList = allSchools.length >= schools.length ? allSchools : schools;

  // Unique states for State Filter dropdown
  const allSchoolStates = Array.from(
    new Set(
      masterSchoolsList
        .map((s: any) => String(s.state || '').trim())
        .filter(Boolean)
    )
  ).sort((a, b) => a.localeCompare(b));

  // Effective Lead Area matcher: prefers exact city/area match; if DB has 0 schools for that exact city,
  // automatically falls back to the lead's state (or the state of its auto-selected schools) so the user never sees "Lead Area (0)"
  const exactLeadAreaHasSchools = leadPreferredAreaRaw
    ? masterSchoolsList.some((s: any) => matchesLeadPreferredArea(s))
    : true;

  const fallbackLeadAreaStates = (() => {
    if (!leadPreferredAreaRaw || exactLeadAreaHasSchools) return [] as string[];
    const parenMatch = leadPreferredAreaRaw.match(/\(([^)]+)\)\s*$/);
    const fromParen = parenMatch
      ? parenMatch[1].split(/[,&]/).map((st) => normalizeGeoText(st)).filter(Boolean)
      : [];
    const fromRaw = normalizeGeoText(leadPreferredAreaRaw);
    const fromLead = normalizeGeoText(String(lead?.state || lead?.remarksJson?.state || ''));
    const candidates = Array.from(new Set([...fromParen, ...(fromLead ? [fromLead] : []), ...(fromRaw ? [fromRaw] : [])]));
    return candidates.filter((st) =>
      masterSchoolsList.some((s: any) => {
        const scState = normalizeGeoText(String(s.state || ''));
        return scState && (scState === st || scState.includes(st) || st.includes(scState));
      })
    );
  })();

  const matchesLeadAreaEffective = (s: any) => {
    if (!leadPreferredAreaRaw) return true;
    if (exactLeadAreaHasSchools) return matchesLeadPreferredArea(s);
    if (fallbackLeadAreaStates.length > 0) {
      const scState = normalizeGeoText(String(s.state || ''));
      return Boolean(
        scState &&
          fallbackLeadAreaStates.some((st) => scState === st || scState.includes(st) || st.includes(scState))
      );
    }
    return false;
  };

  const leadAreaSchoolsCount = leadPreferredAreaRaw
    ? masterSchoolsList.filter((s: any) => matchesLeadAreaEffective(s)).length
    : masterSchoolsList.length;

  const leadAllowedBoards = String(lead.preferredBoard || lead.board || '')
    .split(/[,/&+]/)
    .map((b) => b.trim())
    .filter((b) => b && !['any', 'all', 'open'].includes(b.toLowerCase()));

  const matchesLeadBoard = (s: any): boolean => {
    if (leadAllowedBoards.length === 0) return true;
    const primaryBoardStr = String(s?.board || '').trim();
    const schoolBoardsRaw = (
      primaryBoardStr
        ? primaryBoardStr.split(/[,/&+]/)
        : [
            ...(Array.isArray(s?.boards) ? s.boards : []),
            ...(Array.isArray(s?.details?.boards) ? s.details.boards : []),
          ]
    )
      .map((b: any) => String(b || '').trim().toLowerCase())
      .filter(Boolean);
    if (schoolBoardsRaw.length === 0) return false;
    return leadAllowedBoards.some((lbRaw) => {
      const lb = lbRaw.toLowerCase();
      return schoolBoardsRaw.some((sb) => {
        if (sb === lb) return true;
        if ((lb.includes('igcse') || lb.includes('cambridge')) && (sb.includes('igcse') || sb.includes('cambridge'))) return true;
        if (lb === 'icse' && (sb === 'icse' || sb === 'isc')) return true;
        if (lb.includes('state') && sb.includes('state')) return true;
        if (lb === 'ib' && (sb === 'ib' || sb === 'ibdp')) return true;
        return false;
      });
    });
  };

  const guardBoardBeforeAdd = (sc: any, closeWaFirst = false): boolean => {
    if (matchesLeadBoard(sc)) return true;
    const schoolBoard = String(sc?.board || 'Other').trim();
    setBoardMismatchPrompt({
      schoolName: String(sc?.name || 'This school'),
      schoolBoard,
      leadBoards: leadAllowedBoards.join(', '),
      fromWaModal: closeWaFirst,
      schoolObj: sc,
    });
    return false;
  };

  // Filtered manual schools for search, state & partner/tie-up filter (Matching board first, then Partner schools)
  const filteredManualSchools = masterSchoolsList
    .filter((s: any) => {
      const isPartner = Boolean(s.isPartner);
      if (manualPartnerFilter === 'PARTNER' && !isPartner) return false;
      if (manualPartnerFilter === 'NON_PARTNER' && isPartner) return false;
      if (manualStateFilter === 'LEAD_AREA') {
        if (!matchesLeadAreaEffective(s)) return false;
      } else if (manualStateFilter !== 'ALL' && String(s.state || '').trim().toLowerCase() !== manualStateFilter.toLowerCase()) {
        return false;
      }
      if (!manualSearchQuery.trim()) return true;
      const tokens = manualSearchQuery.toLowerCase().trim().split(/\s+/);
      const searchableText = `${s.name || ''} ${s.city || ''} ${s.state || ''} ${s.board || ''} ${s.gender || s.genderType || s.type || ''} ${s.schoolCode || ''} ${s.area || s.locality || ''} ${s.classes || ''} ${s.boardingType || ''}`.toLowerCase();
      return tokens.every((token) => searchableText.includes(token));
    })
    .sort((a: any, b: any) => {
      const bmDiff = (matchesLeadBoard(b) ? 1 : 0) - (matchesLeadBoard(a) ? 1 : 0);
      if (bmDiff !== 0) return bmDiff;
      return (b.isPartner ? 1 : 0) - (a.isPartner ? 1 : 0);
    });

  // Handle Direct Call & Log
  const handleLogCallAction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (recordedCallSeconds < 30) {
      onShowToast(
        `Call was only ${recordedCallSeconds}s. Minimum 30 seconds talk time is required to submit Call Outcome — lead stays in Fresher Lead.`,
        'warning',
      );
      return;
    }
    setSavingCall(true);
    try {
      const totalSecs = recordedCallSeconds;
      const isMoveToFollowUp =
        callOutcome.toLowerCase().includes('not free today') ||
        callOutcome.toLowerCase().includes('callback') ||
        callOutcome.toLowerCase().includes('busy');
      const trimmedRecLink = callRecordingLink.trim();
      await apiCall('/calls/log', 'POST', {
        lead_id: lead.id,
        outcome: callOutcome,
        durationSeconds: totalSecs,
        duration_seconds: totalSecs,
        notes: callNotes.trim() || `Call outcome: ${callOutcome}`,
        ...(trimmedRecLink ? { recordingLink: trimmedRecLink, recording_link: trimmedRecLink } : {}),
        ...(isMoveToFollowUp ? { nextFollowUpAt: new Date().toISOString() } : {}),
      });
      if (callRecordingFile) {
        const fd = new FormData();
        fd.append('file', callRecordingFile);
        fd.append('leadId', lead.id);
        fd.append('durationSeconds', String(totalSecs));
        await apiCall('/calls/upload-crm', 'POST', fd).catch(() => null);
      }
      onShowToast(
        isMoveToFollowUp
          ? `Lead moved to Today's Follow-up!`
          : 'Call logged to lead history successfully!',
        'success',
      );
      setShowCallModal(false);
      setCallNotes('');
      setCallRecordingLink('');
      setCallRecordingFile(null);
      apiCall(`/calls/recordings/lead/${encodeURIComponent(lead.id)}`, 'GET', null, { skipCache: true })
        .then((res) => {
          const data = res?.data || res || {};
          setCallRecordings(Array.isArray(data.recordings) ? data.recordings : []);
        })
        .catch(() => {});
      await loadLeadDetailsAndHistory();
      if (onRefresh) onRefresh();
    } catch (err: any) {
      onShowToast(err?.message || 'Call log failed.', 'danger');
    } finally {
      setSavingCall(false);
    }
  };

  // Handle Update Follow-up
  const handleSaveFollowUp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!followUpReason.trim()) {
      onShowToast('Follow-up reason is required.', 'warning');
      return;
    }
    setSavingFollowUp(true);
    try {
      await apiCall(`/leads/${lead.id}/follow-up`, 'PUT', {
        nextFollowUpDate: followUpDate,
        reason: followUpReason.trim(),
      });
      onShowToast('Follow-up schedule updated cleanly!', 'success');
      setShowFollowUpEdit(false);
      await loadLeadDetailsAndHistory();
      if (onRefresh) onRefresh();
    } catch (err: any) {
      onShowToast(err?.message || 'Follow-up update failed.', 'danger');
    } finally {
      setSavingFollowUp(false);
    }
  };

  // Score breakdown (Uses real DB scoreBreakdown if present; 0 if location has no schools in School Management)
  const sb = (typeof lead.scoreBreakdown === 'object' && lead.scoreBreakdown) ? lead.scoreBreakdown : {};
  const invalidReason = sb.invalid_reason || locationInvalidReason || null;
  const rawScoreVal = Number(lead.score ?? lead.leadScore ?? 85);
  const scoreVal = invalidReason ? 0 : rawScoreVal;
  const budgetPoints = invalidReason ? 0 : (sb.budget_match ?? sb.feeBudget ?? Math.min(25, Math.round(scoreVal * 0.25)));
  const engagementPoints = invalidReason ? 0 : (sb.engagement ?? Math.min(25, Math.round(scoreVal * 0.28)));
  const sourceQualityPoints = invalidReason ? 0 : (sb.source_quality ?? Math.min(20, Math.round(scoreVal * 0.15)));
  const timelinePoints = invalidReason ? 0 : (sb.timeline_urgency ?? sb.timeline ?? 15);
  const classDemandPoints = invalidReason ? 0 : (sb.class_demand ?? sb.academicReadiness ?? 15);

  return (
    <div
      className="modal-overlay"
      style={{
        zIndex: 2100,
        backgroundColor: 'rgba(15, 23, 42, 0.65)',
        backdropFilter: 'blur(3px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '16px',
      }}
      onClick={onClose}
    >
      <div
        className="modal-content"
        style={{
          maxWidth: '1080px',
          width: '100%',
          maxHeight: '94vh',
          display: 'flex',
          flexDirection: 'column',
          backgroundColor: '#F8FAFC',
          borderRadius: '16px',
          overflow: 'hidden',
          boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)',
          border: '1px solid #E2E8F0',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Header Row (Matches Reference Mobile & Desktop Header) */}
        <div
          className="lead-modal-header"
          style={{
            backgroundColor: '#FFFFFF',
            borderBottom: '1px solid #E2E8F0',
            padding: '13px 18px',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '10px',
          }}
        >
          <button
            type="button"
            onClick={onClose}
            style={{
              background: 'none',
              border: 'none',
              color: '#0F172A',
              fontSize: '15px',
              fontWeight: 700,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '8px',
              padding: '2px 4px',
            }}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#0F172A" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M19 12H5" />
              <path d="m12 19-7-7 7-7" />
            </svg>
            <span>Leads</span>
          </button>

          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <span style={{ fontSize: '13px', color: '#475569', fontWeight: 600 }}>
              {lead.leadNumber || lead.id?.slice(0, 8) || 'LD000123'}
            </span>
            <span
              style={{
                backgroundColor: '#2563EB',
                color: '#FFFFFF',
                fontSize: '12px',
                fontWeight: 700,
                padding: '4px 12px',
                borderRadius: '999px',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                lineHeight: 1.2,
              }}
            >
              <span
                style={{
                  width: '14px',
                  height: '14px',
                  borderRadius: '999px',
                  background: '#FFFFFF',
                  color: '#2563EB',
                  fontSize: '10px',
                  fontWeight: 900,
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                ✓
              </span>
              <span>
                {String(lead.status || 'New')
                  .replace(/_/g, ' ')
                  .replace(/\b\w/g, (c) => c.toUpperCase())}
              </span>
            </span>
          </div>
        </div>

        {/* Modal Scrollable Body */}
        <div className="lead-modal-body" style={{ padding: '16px 20px', overflowY: 'auto', flex: 1 }}>
          <div
            className="lead-report-grid"
            style={{
              display: 'grid',
              gridTemplateColumns: 'minmax(0, 1.8fr) minmax(280px, 1fr)',
              gap: '16px',
            }}
          >
            {/* LEFT COLUMN: Student Card, Budget Match Schools, Add Remark, History Timeline */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', minWidth: 0 }}>
              {/* 1. Student Card (Desktop 2-col layout + Mobile 3-card layout matching Reference Image 3) */}
              {(() => {
                const rawPref = String(lead.preferredLocation || '').trim();
                const pMatch = rawPref.match(/\(([^)]+)\)\s*$/);
                const statesArr = pMatch
                  ? pMatch[1].split(/[,&]/).map((s: string) => s.trim()).filter(Boolean)
                  : String(lead.state || lead.remarksJson?.state || '')
                      .split(/[,&]/)
                      .map((s: string) => s.trim())
                      .filter(Boolean);
                const citiesStr = pMatch ? rawPref.slice(0, pMatch.index).trim() : rawPref;
                const citiesArr = citiesStr
                  ? citiesStr.split(',').map((c: string) => c.trim()).filter(Boolean)
                  : [];
                const compactCityText =
                  citiesArr.length > 3
                    ? `${citiesArr.slice(0, 3).join(', ')} (+${citiesArr.length - 3} more)`
                    : citiesArr.join(', ') || lead.city || 'N/A';
                const boardingMap: Record<string, string> = {
                  boarding: 'Boarding School',
                  day_boarding: 'Day Boarding',
                  day_school: 'Day School',
                };
                const categoryText =
                  boardingMap[String(lead.boardingPreference || '').toLowerCase()] || 'Boarding School';
                const gradeText =
                  (lead.applyingForGrade && String(lead.applyingForGrade).toUpperCase() !== 'TBD'
                    ? lead.applyingForGrade
                    : null) ||
                  lead.admissionClass ||
                  (lead.classGrade ? `Class ${lead.classGrade}` : 'N/A');
                const regDateText = lead.createdAt
                  ? new Date(lead.createdAt).toLocaleString('en-IN', {
                      day: 'numeric',
                      month: 'short',
                      year: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                    })
                  : 'N/A';
                const mobileText = lead.parentPhone || lead.fatherPhone || lead.mobile || 'N/A';
                const emailText = lead.parentEmail || lead.email || lead.remarksJson?.parentEmail || 'N/A';
                const boardText = lead.preferredBoard || lead.board || 'CBSE';
                const budgetText = lead.annualBudget || lead.budget_range || 'N/A';
                const initials = String(lead.studentName || 'ST')
                  .trim()
                  .split(/\s+/)
                  .slice(0, 2)
                  .map((p: string) => p.charAt(0).toUpperCase())
                  .join('') || 'ST';
                const activeWaSchoolsCount = getActiveSchoolsForWhatsApp().length;

                return (
                  <>
                    {/* MOBILE VIEW (<= 768px): Exact 3-Card Layout + 2-Column Action Buttons */}
                    {!isEditing && (
                      <div className="lead-report-mobile-view">
                        {/* Mobile Card 1: Avatar + Name + Subtitle + Budget & Matched Pills + Registered */}
                        <div className="lead-report-mobile-card">
                          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                            <div
                              style={{
                                width: '48px',
                                height: '48px',
                                borderRadius: '999px',
                                background: '#1E40AF',
                                color: '#FFFFFF',
                                fontSize: '17px',
                                fontWeight: 800,
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                flexShrink: 0,
                                letterSpacing: '0.02em',
                              }}
                            >
                              {initials}
                            </div>
                            <div style={{ minWidth: 0, flex: 1 }}>
                              <div style={{ fontSize: '16.5px', fontWeight: 800, color: '#0F172A', lineHeight: 1.25 }}>
                                {lead.studentName || 'Student Name'}
                              </div>
                              <div style={{ fontSize: '12px', color: '#64748B', fontWeight: 500, marginTop: '2px' }}>
                                {gradeText} • {boardText} • {categoryText}
                              </div>
                            </div>
                          </div>

                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginTop: '12px' }}>
                            <span
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '5px',
                                padding: '4px 10px',
                                borderRadius: '7px',
                                background: '#EFF6FF',
                                border: '1px solid #BFDBFE',
                                color: '#1E3A8A',
                                fontSize: '11.5px',
                                fontWeight: 700,
                              }}
                            >
                              <CrmIcon name="rupee" size={12} color="#1D4ED8" />
                              Budget: {budgetText}
                            </span>
                            <span
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '5px',
                                padding: '4px 10px',
                                borderRadius: '7px',
                                background: '#ECFDF5',
                                border: '1px solid #BBF7D0',
                                color: '#15803D',
                                fontSize: '11.5px',
                                fontWeight: 700,
                              }}
                            >
                              <CrmIcon name="school" size={12} color="#15803D" />
                              {leadAreaSchoolsCount} Schools Matched
                            </span>
                          </div>

                          <div style={{ textAlign: 'right', fontSize: '11px', color: '#64748B', marginTop: '10px' }}>
                            Registered: {regDateText}
                          </div>
                        </div>

                        {/* Mobile Card 2: STUDENT & PARENT DETAILS */}
                        <div className="lead-report-mobile-card">
                          <div
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              gap: '6px',
                              fontSize: '11.5px',
                              fontWeight: 800,
                              color: '#0F172A',
                              letterSpacing: '0.03em',
                              marginBottom: '12px',
                            }}
                          >
                            <CrmIcon name="users" size={14} color="#334155" />
                            <span>STUDENT &amp; PARENT DETAILS</span>
                          </div>
                          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px 10px' }}>
                            <div>
                              <div style={{ fontSize: '11px', color: '#64748B', display: 'flex', alignItems: 'center', gap: '4px' }}>
                                <CrmIcon name="user" size={11} color="#64748B" /> Student Name
                              </div>
                              <div style={{ fontSize: '13px', fontWeight: 700, color: '#0F172A', marginTop: '2px', wordBreak: 'break-word' }}>
                                {lead.studentName || 'N/A'}
                              </div>
                            </div>
                            <div>
                              <div style={{ fontSize: '11px', color: '#64748B', display: 'flex', alignItems: 'center', gap: '4px' }}>
                                <CrmIcon name="users" size={11} color="#64748B" /> Father&apos;s Name
                              </div>
                              <div style={{ fontSize: '13px', fontWeight: 700, color: '#0F172A', marginTop: '2px', wordBreak: 'break-word' }}>
                                {lead.fatherName || lead.parentName || 'N/A'}
                              </div>
                            </div>
                            <div>
                              <div style={{ fontSize: '11px', color: '#64748B', display: 'flex', alignItems: 'center', gap: '4px' }}>
                                <CrmIcon name="phone" size={11} color="#64748B" /> Mobile
                              </div>
                              <div style={{ fontSize: '12.5px', fontWeight: 700, color: '#0F172A', marginTop: '2px', wordBreak: 'break-word' }}>
                                {mobileText}
                              </div>
                            </div>
                            <div>
                              <div style={{ fontSize: '11px', color: '#64748B', display: 'flex', alignItems: 'center', gap: '4px' }}>
                                <CrmIcon name="mail" size={11} color="#64748B" /> Email
                              </div>
                              <div style={{ fontSize: '12.5px', fontWeight: 600, color: '#0F172A', marginTop: '2px', wordBreak: 'break-all' }}>
                                {emailText}
                              </div>
                            </div>
                          </div>
                        </div>

                        {/* Mobile Card 3: ACADEMIC & LOCATION DETAILS */}
                        <div className="lead-report-mobile-card">
                          <div
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              gap: '6px',
                              fontSize: '11.5px',
                              fontWeight: 800,
                              color: '#0F172A',
                              letterSpacing: '0.03em',
                              marginBottom: '12px',
                            }}
                          >
                            <CrmIcon name="award" size={14} color="#334155" />
                            <span>ACADEMIC &amp; LOCATION DETAILS</span>
                          </div>
                          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px 10px' }}>
                            <div>
                              <div style={{ fontSize: '11px', color: '#64748B', display: 'flex', alignItems: 'center', gap: '4px' }}>
                                <CrmIcon name="book-open" size={11} color="#64748B" /> Class &amp; Board
                              </div>
                              <div style={{ fontSize: '13px', fontWeight: 700, color: '#0F172A', marginTop: '2px' }}>
                                {gradeText} • {boardText}
                              </div>
                            </div>
                            <div>
                              <div style={{ fontSize: '11px', color: '#64748B', display: 'flex', alignItems: 'center', gap: '4px' }}>
                                <CrmIcon name="school" size={11} color="#64748B" /> Category
                              </div>
                              <div style={{ fontSize: '13px', fontWeight: 700, color: '#0F172A', marginTop: '2px' }}>
                                {categoryText}
                              </div>
                            </div>
                            <div>
                              <div style={{ fontSize: '11px', color: '#64748B', display: 'flex', alignItems: 'center', gap: '4px' }}>
                                <CrmIcon name="map-pin" size={11} color="#64748B" /> State
                              </div>
                              <div style={{ fontSize: '13px', fontWeight: 700, color: '#0F172A', marginTop: '2px', wordBreak: 'break-word' }}>
                                {statesArr.join(', ') || 'N/A'}
                              </div>
                            </div>
                            <div>
                              <div style={{ fontSize: '11px', color: '#64748B', display: 'flex', alignItems: 'center', gap: '4px' }}>
                                <CrmIcon name="building" size={11} color="#64748B" /> Cities
                              </div>
                              <div style={{ fontSize: '12.5px', fontWeight: 600, color: '#0F172A', marginTop: '2px', wordBreak: 'break-word' }}>
                                {compactCityText}
                              </div>
                            </div>
                          </div>
                        </div>

                        {/* Mobile CALL ACTIONS (2 side-by-side buttons) */}
                        <div>
                          <div style={{ fontSize: '11px', fontWeight: 800, color: '#334155', letterSpacing: '0.04em', marginBottom: '7px' }}>
                            CALL ACTIONS
                          </div>
                          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                            <button
                              type="button"
                              onClick={handleStartCall}
                              style={{
                                backgroundColor: activeCallStartMs ? '#15803D' : '#1D4ED8',
                                color: '#FFFFFF',
                                border: 'none',
                                borderRadius: '10px',
                                padding: '10px 10px',
                                cursor: 'pointer',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: '8px',
                                textAlign: 'left',
                              }}
                            >
                              <CrmIcon name="phone" size={16} color="#FFFFFF" />
                              <span style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.2, minWidth: 0 }}>
                                <span style={{ fontSize: '12.5px', fontWeight: 700 }}>
                                  {activeCallStartMs ? `On Call (${formatCallSeconds(activeCallElapsedSec)})` : 'Call Parent'}
                                </span>
                                <span style={{ fontSize: '10px', fontWeight: 500, opacity: 0.9, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                  {mobileText}
                                </span>
                              </span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setShowCallSchoolModal(true)}
                              style={{
                                backgroundColor: '#2563EB',
                                color: '#FFFFFF',
                                border: 'none',
                                borderRadius: '10px',
                                padding: '10px 10px',
                                cursor: 'pointer',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: '8px',
                                textAlign: 'left',
                              }}
                            >
                              <CrmIcon name="phone" size={16} color="#FFFFFF" />
                              <span style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.2 }}>
                                <span style={{ fontSize: '12.5px', fontWeight: 700 }}>Call School</span>
                                <span style={{ fontSize: '10px', fontWeight: 500, opacity: 0.9 }}>Partner Schools</span>
                              </span>
                            </button>
                          </div>
                        </div>

                        {/* Mobile WHATSAPP ACTIONS (2 side-by-side buttons: Solid Green + Outlined Green) */}
                        <div>
                          <div style={{ fontSize: '11px', fontWeight: 800, color: '#334155', letterSpacing: '0.04em', marginBottom: '7px' }}>
                            WHATSAPP ACTIONS
                          </div>
                          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                            <button
                              type="button"
                              onClick={() => handleOpenWhatsAppModal(false)}
                              style={{
                                backgroundColor: '#16A34A',
                                color: '#FFFFFF',
                                border: 'none',
                                borderRadius: '10px',
                                padding: '10px 10px',
                                cursor: 'pointer',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: '8px',
                                textAlign: 'left',
                              }}
                            >
                              <CrmIcon name="whatsapp" size={17} color="#FFFFFF" />
                              <span style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.2 }}>
                                <span style={{ fontSize: '12.5px', fontWeight: 700 }}>WhatsApp Parent</span>
                                <span style={{ fontSize: '10px', fontWeight: 500, opacity: 0.92 }}>
                                  Share {activeWaSchoolsCount} Schools
                                </span>
                              </span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleOpenSchoolWaModal()}
                              style={{
                                backgroundColor: '#FFFFFF',
                                color: '#0F172A',
                                border: '1.5px solid #22C55E',
                                borderRadius: '10px',
                                padding: '10px 10px',
                                cursor: 'pointer',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: '8px',
                                textAlign: 'left',
                              }}
                            >
                              <CrmIcon name="whatsapp" size={17} color="#16A34A" />
                              <span style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.2 }}>
                                <span style={{ fontSize: '12.5px', fontWeight: 700, color: '#0F172A' }}>WhatsApp School</span>
                                <span style={{ fontSize: '10px', fontWeight: 500, color: '#475569' }}>Send Lead Details</span>
                              </span>
                            </button>
                          </div>
                        </div>

                        {/* Mobile OTHER ACTIONS (2 side-by-side buttons) */}
                        <div>
                          <div style={{ fontSize: '11px', fontWeight: 800, color: '#334155', letterSpacing: '0.04em', marginBottom: '7px' }}>
                            OTHER ACTIONS
                          </div>
                          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                            <button
                              type="button"
                              onClick={() => openVisitCalendarModal()}
                              style={{
                                backgroundColor: '#4F46E5',
                                color: '#FFFFFF',
                                border: 'none',
                                borderRadius: '10px',
                                padding: '10px 10px',
                                fontSize: '12.5px',
                                fontWeight: 700,
                                cursor: 'pointer',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: '6px',
                              }}
                            >
                              <CrmIcon name="calendar" size={14} color="#FFFFFF" />
                              <span>Visit / Calendar</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setShowFullEditModal(true)}
                              style={{
                                backgroundColor: '#FFFFFF',
                                color: '#334155',
                                border: '1.5px solid #CBD5E1',
                                borderRadius: '10px',
                                padding: '10px 10px',
                                fontSize: '12.5px',
                                fontWeight: 700,
                                cursor: 'pointer',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: '6px',
                              }}
                            >
                              <CrmIcon name="edit" size={14} color="#334155" />
                              <span>Edit Lead</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* DESKTOP VIEW (> 768px): Original 2-Column Student Card + 3-Column Action Grid */}
                    <div
                      className="lead-report-desktop-card"
                      style={{
                        backgroundColor: '#FFFFFF',
                        borderRadius: '12px',
                        border: '1px solid #E2E8F0',
                        padding: '16px',
                        boxShadow: '0 1px 3px rgba(0,0,0,0.05)',
                      }}
                    >
                      <div
                        style={{
                          fontSize: '14.5px',
                          fontWeight: 800,
                          color: '#0F172A',
                          marginBottom: '12px',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '6px',
                        }}
                      >
                        <CrmIcon name="user" size={16} color="#2563EB" />
                        <span>
                          {lead.studentName || 'Student Name'} | Class {String(lead.admissionClass || lead.applyingForGrade || '6').replace(/^class\s*/i, '')} | {boardText}
                        </span>
                      </div>

                      {!isEditing ? (
                        <div
                          style={{
                            display: 'grid',
                            gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))',
                            gap: '8px 28px',
                            fontSize: '12.5px',
                            color: '#475569',
                            paddingTop: '4px',
                          }}
                        >
                          {/* Column 1 */}
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '7px' }}>
                            <div style={{ display: 'grid', gridTemplateColumns: '110px 12px 1fr' }}>
                              <span style={{ color: '#64748B' }}>Student Name</span>
                              <span>:</span>
                              <span style={{ color: '#0F172A', fontWeight: 700 }}>{lead.studentName || 'N/A'}</span>
                            </div>
                            <div style={{ display: 'grid', gridTemplateColumns: '110px 12px 1fr' }}>
                              <span style={{ color: '#64748B' }}>Father Name</span>
                              <span>:</span>
                              <span style={{ color: '#334155', fontWeight: 500 }}>{lead.fatherName || lead.parentName || 'N/A'}</span>
                            </div>
                            <div style={{ display: 'grid', gridTemplateColumns: '110px 12px 1fr' }}>
                              <span style={{ color: '#64748B' }}>Email</span>
                              <span>:</span>
                              <span style={{ color: '#334155', wordBreak: 'break-word' }}>{emailText}</span>
                            </div>
                            <div style={{ display: 'grid', gridTemplateColumns: '110px 12px 1fr' }}>
                              <span style={{ color: '#64748B' }}>Annual Budget</span>
                              <span>:</span>
                              <span style={{ color: '#0F2D59', fontWeight: 700 }}>{budgetText}</span>
                            </div>
                            <div style={{ display: 'grid', gridTemplateColumns: '110px 12px 1fr' }}>
                              <span style={{ color: '#64748B' }}>City Name</span>
                              <span>:</span>
                              <span style={{ color: '#334155' }}>{compactCityText}</span>
                            </div>
                            <div style={{ display: 'grid', gridTemplateColumns: '110px 12px 1fr' }}>
                              <span style={{ color: '#64748B' }}>Registered On</span>
                              <span>:</span>
                              <span style={{ color: '#334155' }}>{regDateText}</span>
                            </div>
                          </div>

                          {/* Column 2 */}
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '7px' }}>
                            <div style={{ display: 'grid', gridTemplateColumns: '110px 12px 1fr' }}>
                              <span style={{ color: '#64748B' }}>Category</span>
                              <span>:</span>
                              <span style={{ color: '#334155', fontWeight: 500 }}>{categoryText}</span>
                            </div>
                            <div style={{ display: 'grid', gridTemplateColumns: '110px 12px 1fr' }}>
                              <span style={{ color: '#64748B' }}>Mobile</span>
                              <span>:</span>
                              <span style={{ color: '#334155', fontWeight: 500 }}>{mobileText}</span>
                            </div>
                            <div style={{ display: 'grid', gridTemplateColumns: '110px 12px 1fr' }}>
                              <span style={{ color: '#64748B' }}>State Name</span>
                              <span>:</span>
                              <span style={{ color: '#334155' }}>{statesArr.join(', ') || 'N/A'}</span>
                            </div>
                            <div style={{ display: 'grid', gridTemplateColumns: '110px 12px 1fr' }}>
                              <span style={{ color: '#64748B' }}>Class / Board</span>
                              <span>:</span>
                              <span style={{ color: '#334155' }}>
                                {gradeText} • {boardText}
                              </span>
                            </div>
                            <div style={{ display: 'grid', gridTemplateColumns: '110px 12px 1fr' }}>
                              <span style={{ color: '#64748B' }}>Schools Matched</span>
                              <span>:</span>
                              <span style={{ color: '#15803D', fontWeight: 700 }}>{leadAreaSchoolsCount} Schools</span>
                            </div>
                          </div>
                        </div>
                      ) : (
                  <form className="lead-form-grid-2" onSubmit={handleSaveEdit} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                    <div>
                      <label style={{ fontSize: '11px', fontWeight: 700 }}>Student Name</label>
                      <input
                        className="form-control"
                        style={{ fontSize: '12px', padding: '4px 8px' }}
                        value={editStudentName}
                        onChange={(e) => setEditStudentName(e.target.value)}
                        required
                      />
                    </div>
                    <div>
                      <label style={{ fontSize: '11px', fontWeight: 700 }}>Mobile (+91)</label>
                      <input
                        className="form-control"
                        style={{ fontSize: '12px', padding: '4px 8px' }}
                        value={editMobile}
                        onChange={(e) => setEditMobile(e.target.value)}
                        required
                      />
                    </div>
                    <div>
                      <label style={{ fontSize: '11px', fontWeight: 700 }}>Father Name</label>
                      <input
                        className="form-control"
                        style={{ fontSize: '12px', padding: '4px 8px' }}
                        value={editFatherName}
                        onChange={(e) => setEditFatherName(e.target.value)}
                      />
                    </div>
                    <div>
                      <label style={{ fontSize: '11px', fontWeight: 700 }}>Mother Name</label>
                      <input
                        className="form-control"
                        style={{ fontSize: '12px', padding: '4px 8px' }}
                        value={editMotherName}
                        onChange={(e) => setEditMotherName(e.target.value)}
                      />
                    </div>
                    <div style={{ gridColumn: '1 / -1', display: 'flex', gap: '8px', justifyContent: 'flex-end', marginTop: '6px', flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className="btn btn-sm btn-outline"
                        onClick={() => setIsEditing(false)}
                      >
                        Cancel
                      </button>
                      <button type="submit" className="btn btn-sm btn-primary" disabled={savingEdit}>
                        {savingEdit ? 'Saving...' : 'Save Changes'}
                      </button>
                    </div>
                  </form>
                )}

                {/* 3-Column Action Grid (CALL ACTIONS | WHATSAPP ACTIONS | OTHER ACTIONS — Exact Image 2 Layout) */}
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))',
                    gap: '10px',
                    marginTop: '14px',
                  }}
                >
                  {/* Column 1: CALL ACTIONS */}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '7px' }}>
                    <div style={{ fontSize: '10px', fontWeight: 800, color: '#64748B', letterSpacing: '0.04em' }}>
                      CALL ACTIONS
                    </div>
                    <button
                      type="button"
                      onClick={handleStartCall}
                      style={{
                        backgroundColor: activeCallStartMs ? '#15803D' : '#1D4ED8',
                        color: '#FFFFFF',
                        border: 'none',
                        borderRadius: '9px',
                        padding: '8px 12px',
                        fontSize: '12px',
                        fontWeight: 700,
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '6px',
                        minHeight: '38px',
                      }}
                    >
                      <CrmIcon name="phone" size={14} color="#FFFFFF" />
                      <span>{activeCallStartMs ? `On Call (${formatCallSeconds(activeCallElapsedSec)})` : 'Call Parent'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowCallSchoolModal(true)}
                      style={{
                        backgroundColor: '#1E40AF',
                        color: '#FFFFFF',
                        border: 'none',
                        borderRadius: '9px',
                        padding: '8px 12px',
                        fontSize: '12px',
                        fontWeight: 700,
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '6px',
                        minHeight: '38px',
                      }}
                    >
                      <CrmIcon name="phone" size={14} color="#FFFFFF" />
                      <span>Call School</span>
                    </button>
                  </div>

                  {/* Column 2: WHATSAPP ACTIONS */}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '7px' }}>
                    <div style={{ fontSize: '10px', fontWeight: 800, color: '#64748B', letterSpacing: '0.04em' }}>
                      WHATSAPP ACTIONS
                    </div>
                    <button
                      type="button"
                      onClick={() => handleOpenWhatsAppModal(false)}
                      style={{
                        backgroundColor: '#16A34A',
                        color: '#FFFFFF',
                        border: 'none',
                        borderRadius: '9px',
                        padding: '6px 12px',
                        fontSize: '12px',
                        fontWeight: 700,
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '7px',
                        minHeight: '38px',
                        textAlign: 'left',
                      }}
                    >
                      <CrmIcon name="whatsapp" size={15} color="#FFFFFF" />
                      <span style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.15 }}>
                        <span>WhatsApp Parent</span>
                        <span style={{ fontSize: '9.5px', fontWeight: 500, opacity: 0.9 }}>
                          Share {getActiveSchoolsForWhatsApp().length} Recommended Schools
                        </span>
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleOpenSchoolWaModal()}
                      style={{
                        backgroundColor: '#15803D',
                        color: '#FFFFFF',
                        border: 'none',
                        borderRadius: '9px',
                        padding: '6px 12px',
                        fontSize: '12px',
                        fontWeight: 700,
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '7px',
                        minHeight: '38px',
                        textAlign: 'left',
                      }}
                    >
                      <CrmIcon name="whatsapp" size={15} color="#FFFFFF" />
                      <span style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.15 }}>
                        <span>WhatsApp School</span>
                        <span style={{ fontSize: '9.5px', fontWeight: 500, opacity: 0.9 }}>
                          Send Lead Details
                        </span>
                      </span>
                    </button>
                  </div>

                  {/* Column 3: OTHER ACTIONS */}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '7px' }}>
                    <div style={{ fontSize: '10px', fontWeight: 800, color: '#64748B', letterSpacing: '0.04em' }}>
                      OTHER ACTIONS
                    </div>
                    <button
                      type="button"
                      onClick={() => openVisitCalendarModal()}
                      style={{
                        backgroundColor: '#4F46E5',
                        color: '#FFFFFF',
                        border: 'none',
                        borderRadius: '9px',
                        padding: '8px 12px',
                        fontSize: '12px',
                        fontWeight: 700,
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '6px',
                        minHeight: '38px',
                      }}
                    >
                      <CrmIcon name="calendar" size={14} color="#FFFFFF" />
                      <span>Visit / Calendar</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowFullEditModal(true)}
                      style={{
                        backgroundColor: '#FFFFFF',
                        color: '#334155',
                        border: '1.5px solid #CBD5E1',
                        borderRadius: '9px',
                        padding: '8px 12px',
                        fontSize: '12px',
                        fontWeight: 700,
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '6px',
                        minHeight: '38px',
                      }}
                    >
                      <CrmIcon name="edit" size={14} color="#334155" />
                      <span>Edit Lead</span>
                    </button>
                  </div>
                </div>
                    </div>

                {/* Live Active Call Bar — Feedback opens ONLY after Manager ends the call */}
                {activeCallStartMs && (
                  <div
                    style={{
                      marginTop: '12px',
                      padding: '10px 14px',
                      borderRadius: '10px',
                      backgroundColor: '#F0FDF4',
                      border: '1.5px solid #22C55E',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '10px',
                      flexWrap: 'wrap',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12.5px', fontWeight: 700, color: '#166534' }}>
                      <CrmIcon name="phone" size={15} color="#16A34A" />
                      <span>
                        Call in progress with {lead.fatherName || lead.motherName || 'Parent'} ({lead.fatherPhone || lead.mobile || 'Phone'}) •{' '}
                        <span style={{ fontFamily: 'monospace', fontSize: '13px' }}>{formatCallSeconds(activeCallElapsedSec)}</span>
                      </span>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <button
                        type="button"
                        onClick={handleEndCallAndOpenFeedback}
                        style={{
                          backgroundColor: '#DC2626',
                          color: '#FFFFFF',
                          border: 'none',
                          borderRadius: '8px',
                          padding: '6px 14px',
                          fontSize: '12px',
                          fontWeight: 700,
                          cursor: 'pointer',
                        }}
                      >
                        End Call &amp; Fill Feedback
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveCallStartMs(null);
                          setActiveCallElapsedSec(0);
                        }}
                        style={{
                          backgroundColor: '#FFFFFF',
                          color: '#64748B',
                          border: '1px solid #CBD5E1',
                          borderRadius: '8px',
                          padding: '5px 10px',
                          fontSize: '11.5px',
                          fontWeight: 600,
                          cursor: 'pointer',
                        }}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
                  </>
                );
              })()}

              {/* 2. Recommended & Shortlisted Schools Matching Parent Budget Card */}
              <div
                style={{
                  backgroundColor: '#FFFFFF',
                  borderRadius: '12px',
                  border: '1px solid #E2E8F0',
                  padding: '14px 16px',
                  boxShadow: '0 1px 3px rgba(0,0,0,0.05)',
                }}
              >
                <div
                  style={{
                    fontSize: '13px',
                    fontWeight: 800,
                    color: '#1E3A8A',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    marginBottom: '10px',
                    flexWrap: 'wrap',
                    gap: '8px',
                  }}
                >
                  <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <CrmIcon name="school" size={14} /> Recommended Schools Matching Parent Budget ({lead.annualBudget || lead.budget_range || '₹4L – ₹5L'}):
                  </span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      onClick={() => {
                        const boardMatchedRecs = suggestedSchools.filter((s: any) => matchesLeadBoard(s.school || s));
                        const recSchools = boardMatchedRecs.length > 0 ? boardMatchedRecs.slice(0, 2) : getActiveSchoolsForWhatsApp();
                        setWaSelectedSchools(recSchools);
                        const eng = generateEnglishMessage(recSchools);
                        const trans = generateTranslatedMessage(selectedLanguage, recSchools);
                        setCustomWaMessage(eng);
                        setTranslatedWaMessage(trans);
                        setIsEditingTranslated(false);
                        setShowWaAddSchool(false);
                        setWaSchoolSearch('');
                        setShowWhatsAppModal(true);
                      }}
                      style={{
                        backgroundColor: '#16A34A',
                        color: '#FFFFFF',
                        border: 'none',
                        borderRadius: '6px',
                        padding: '4px 10px',
                        fontSize: '11px',
                        fontWeight: 700,
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '5px',
                        boxShadow: '0 1px 2px rgba(22, 163, 74, 0.2)',
                      }}
                    >
                      <CrmIcon name="whatsapp" size={13} /> Send All on WhatsApp
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowManualSchoolSelect(!showManualSchoolSelect)}
                      style={{
                        backgroundColor: showManualSchoolSelect ? '#1E3A8A' : '#EFF6FF',
                        color: showManualSchoolSelect ? '#FFFFFF' : '#1D4ED8',
                        border: '1px solid #BFDBFE',
                        borderRadius: '6px',
                        padding: '4px 10px',
                        fontSize: '11px',
                        fontWeight: 700,
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '4px',
                      }}
                    >
                      {showManualSchoolSelect ? (
                        <>
                          <CrmIcon name="x" size={12} /> Close Manual
                        </>
                      ) : (
                        <>
                          <CrmIcon name="plus" size={12} /> Manual School Selection
                        </>
                      )}
                    </button>
                    <span style={{ fontSize: '11px', color: '#10B981', fontWeight: 700 }}>
                      Auto-Scored (Board: {lead.board || 'CBSE'}, Class: {lead.admissionClass || '6'})
                    </span>
                  </div>
                </div>

                {/* Invalid Location / Zero Schools Notice */}
                {invalidReason && suggestedSchools.length === 0 && (
                  <div
                    style={{
                      backgroundColor: '#FEF2F2',
                      border: '1.5px solid #FCA5A5',
                      borderRadius: '10px',
                      padding: '14px 16px',
                      marginBottom: '12px',
                      color: '#991B1B',
                    }}
                  >
                    <div style={{ fontSize: '13px', fontWeight: 800, display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <CrmIcon name="alert" size={16} color="#DC2626" />
                      Lead Not Valid (Score: 0) — No Schools Available in Selected Location
                    </div>
                    <div style={{ fontSize: '12px', marginTop: '4px', lineHeight: 1.5 }}>
                      {invalidReason}
                    </div>
                    <div style={{ fontSize: '11.5px', color: '#7F1D1D', marginTop: '4px' }}>
                      Other states' schools are not shown because they do not match the parent's requested location.
                    </div>
                  </div>
                )}

                {/* Currently Shortlisted Schools for WhatsApp Box */}
                {shortlistedSchools.length > 0 && (
                  <div
                    style={{
                      backgroundColor: '#F0FDF4',
                      border: '1px solid #BBF7D0',
                      borderRadius: '8px',
                      padding: '10px 12px',
                      marginBottom: '12px',
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        marginBottom: '8px',
                      }}
                    >
                      <div style={{ fontSize: '12px', fontWeight: 800, color: '#166534', display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <CrmIcon name="clipboard" size={14} color="#166534" />
                        <span>Shortlisted for Parent WhatsApp ({shortlistedSchools.length}):</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleOpenWhatsAppModal(false)}
                        style={{
                          backgroundColor: '#16A34A',
                          color: '#FFFFFF',
                          border: 'none',
                          borderRadius: '6px',
                          padding: '4px 12px',
                          fontSize: '11px',
                          fontWeight: 700,
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '5px',
                          boxShadow: '0 1px 2px rgba(22, 163, 74, 0.2)',
                        }}
                      >
                        <CrmIcon name="whatsapp" size={13} /> Send via WhatsApp
                      </button>
                    </div>

                    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                      {shortlistedSchools.map((item: any, idx: number) => {
                        const s = item.school || item;
                        return (
                          <div
                            key={item.id || s.id || idx}
                            style={{
                              display: 'flex',
                              justifyContent: 'space-between',
                              alignItems: 'center',
                              padding: '8px 10px',
                              backgroundColor: '#FFFFFF',
                              borderRadius: '6px',
                              border: '1px solid #DCFCE7',
                              fontSize: '11.5px',
                              flexWrap: 'wrap',
                              gap: '6px',
                            }}
                          >
                            <div>
                              <strong style={{ color: '#0F172A' }}>{idx + 1}. {s.name}</strong>{' '}
                              <span style={{ color: '#64748B', fontSize: '11px' }}>
                                ({s.city || 'Uttarakhand'} • {s.board || 'CBSE'})
                              </span>
                              <span style={{ color: '#059669', fontWeight: 700, marginLeft: '8px' }}>
                                {formatSchoolFee(s)}
                              </span>
                            </div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                              <button
                                type="button"
                                onClick={() => handleOpenDossierModal(s)}
                                style={{
                                  backgroundColor: '#EFF6FF',
                                  color: '#1D4ED8',
                                  border: '1px solid #BFDBFE',
                                  borderRadius: '4px',
                                  padding: '2px 8px',
                                  fontSize: '10.5px',
                                  fontWeight: 700,
                                  cursor: 'pointer',
                                  display: 'flex',
                                  alignItems: 'center',
                                  gap: '4px',
                                }}
                                title="Send complete school prospectus & dossier on WhatsApp"
                              >
                                <CrmIcon name="book-open" size={12} /> School Dossier
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRemoveSchoolFromShortlist(s.id || item.schoolId, s.name)}
                                style={{
                                  backgroundColor: '#FEE2E2',
                                  color: '#DC2626',
                                  border: 'none',
                                  borderRadius: '4px',
                                  padding: '2px 8px',
                                  fontSize: '10.5px',
                                  fontWeight: 700,
                                  cursor: 'pointer',
                                  display: 'flex',
                                  alignItems: 'center',
                                  gap: '3px',
                                }}
                              >
                                <CrmIcon name="x" size={11} /> Remove
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Manual School Search & Add Panel */}
                {showManualSchoolSelect && (
                  <div
                    style={{
                      backgroundColor: '#F8FAFC',
                      border: '1px solid #CBD5E1',
                      borderRadius: '8px',
                      padding: '12px',
                      marginBottom: '12px',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px', flexWrap: 'wrap', gap: '6px' }}>
                      <div style={{ fontSize: '12px', fontWeight: 800, color: '#0F172A', display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                        <CrmIcon name="search" size={14} color="#2563EB" /> Search &amp; Add School Manually:
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                        {leadAllowedBoards.length > 0 && (
                          <span style={{ fontSize: '11px', color: '#1E40AF', fontWeight: 700, backgroundColor: '#DBEAFE', padding: '2px 8px', borderRadius: '4px' }}>
                            Board: {leadAllowedBoards.join(', ')}
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => setShowFullEditModal(true)}
                          style={{
                            fontSize: '11px',
                            fontWeight: 700,
                            color: '#1D4ED8',
                            backgroundColor: '#FFFFFF',
                            border: '1px solid #93C5FD',
                            borderRadius: '5px',
                            padding: '2px 8px',
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                          }}
                          title="Edit Lead Form to add another board (e.g. State Board, ICSE, IB)"
                        >
                          <CrmIcon name="edit" size={11} color="#1D4ED8" /> Edit Lead Board
                        </button>
                        <span style={{ fontSize: '11px', color: '#059669', fontWeight: 700, backgroundColor: '#DCFCE7', padding: '2px 8px', borderRadius: '4px' }}>
                          Showing {filteredManualSchools.length} Schools
                        </span>
                      </div>
                    </div>

                    <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '10px' }}>
                      <div style={{ position: 'relative', flex: '1 1 220px' }}>
                        <input
                          type="text"
                          className="form-control"
                          style={{ fontSize: '12px', padding: '7px 12px', paddingRight: '28px' }}
                          placeholder="Search school name, city, state, board, gender..."
                          value={manualSearchQuery}
                          onChange={(e) => setManualSearchQuery(e.target.value)}
                        />
                        {manualSearchQuery && (
                          <button
                            type="button"
                            onClick={() => setManualSearchQuery('')}
                            style={{
                              position: 'absolute',
                              right: '8px',
                              top: '50%',
                              transform: 'translateY(-50%)',
                              background: 'none',
                              border: 'none',
                              color: '#64748B',
                              cursor: 'pointer',
                              fontSize: '13px',
                              fontWeight: 700,
                              padding: '2px 4px',
                              display: 'inline-flex',
                              alignItems: 'center',
                            }}
                            title="Clear search"
                          >
                            <CrmIcon name="x" size={13} />
                          </button>
                        )}
                      </div>
                      {/* Contained Custom State Dropdown (Never Overflows Outside Card) */}
                      <div ref={manualStateDropdownRef} style={{ position: 'relative', flex: '0 1 215px', minWidth: '175px' }}>
                        <button
                          type="button"
                          className="form-control"
                          onClick={() => setManualStateDropdownOpen((o) => !o)}
                          style={{
                            width: '100%',
                            fontSize: '12px',
                            padding: '7px 10px',
                            fontWeight: 600,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: '6px',
                            background: '#FFFFFF',
                            cursor: 'pointer',
                            textAlign: 'left',
                          }}
                        >
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {manualStateFilter === 'LEAD_AREA' && leadPreferredAreaRaw
                              ? `Lead Area: ${leadPreferredAreaRaw} (${leadAreaSchoolsCount})`
                              : manualStateFilter === 'ALL'
                                ? `All States (${masterSchoolsList.length})`
                                : `${manualStateFilter} (${masterSchoolsList.filter((s: any) => String(s.state || '').trim() === manualStateFilter).length})`}
                          </span>
                          <span style={{ fontSize: '10px', color: '#64748B', flexShrink: 0 }}>▼</span>
                        </button>
                        {manualStateDropdownOpen && (
                          <div
                            style={{
                              position: 'absolute',
                              top: 'calc(100% + 4px)',
                              right: 0,
                              width: '100%',
                              minWidth: '215px',
                              maxWidth: '270px',
                              maxHeight: '220px',
                              overflowY: 'auto',
                              background: '#FFFFFF',
                              border: '1px solid #CBD5E1',
                              borderRadius: '10px',
                              boxShadow: '0 10px 25px rgba(15, 23, 42, 0.16)',
                              zIndex: 80,
                            }}
                          >
                            {leadPreferredAreaRaw && (
                              <div
                                onMouseDown={(ev) => {
                                  ev.preventDefault();
                                  setManualStateFilter('LEAD_AREA');
                                  setManualStateDropdownOpen(false);
                                }}
                                style={{
                                  padding: '8px 11px',
                                  fontSize: '12px',
                                  cursor: 'pointer',
                                  background: manualStateFilter === 'LEAD_AREA' ? '#EFF6FF' : '#FFFFFF',
                                  color: manualStateFilter === 'LEAD_AREA' ? '#1D4ED8' : '#1E293B',
                                  fontWeight: manualStateFilter === 'LEAD_AREA' ? 700 : 600,
                                  borderBottom: '1px solid #F1F5F9',
                                }}
                              >
                                Lead Area: {leadPreferredAreaRaw} ({leadAreaSchoolsCount})
                              </div>
                            )}
                            <div
                              onMouseDown={(ev) => {
                                ev.preventDefault();
                                setManualStateFilter('ALL');
                                setManualStateDropdownOpen(false);
                              }}
                              style={{
                                padding: '8px 11px',
                                fontSize: '12px',
                                cursor: 'pointer',
                                background: manualStateFilter === 'ALL' ? '#EFF6FF' : '#FFFFFF',
                                color: manualStateFilter === 'ALL' ? '#1D4ED8' : '#1E293B',
                                fontWeight: manualStateFilter === 'ALL' ? 700 : 500,
                                borderBottom: '1px solid #F1F5F9',
                              }}
                            >
                              All States ({masterSchoolsList.length})
                            </div>
                            {allSchoolStates.map((st) => {
                              const cnt = masterSchoolsList.filter((s: any) => String(s.state || '').trim() === st).length;
                              const active = manualStateFilter === st;
                              return (
                                <div
                                  key={st}
                                  onMouseDown={(ev) => {
                                    ev.preventDefault();
                                    setManualStateFilter(st);
                                    setManualStateDropdownOpen(false);
                                  }}
                                  style={{
                                    padding: '7px 11px',
                                    fontSize: '12px',
                                    cursor: 'pointer',
                                    background: active ? '#EFF6FF' : '#FFFFFF',
                                    color: active ? '#1D4ED8' : '#1E293B',
                                    fontWeight: active ? 700 : 500,
                                    borderBottom: '1px solid #F1F5F9',
                                  }}
                                >
                                  {st} ({cnt})
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Tie-up / Non-Tie-up Filter Pills */}
                    <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: '8px' }}>
                      {(
                        [
                          { key: 'ALL', label: 'All Schools' },
                          { key: 'PARTNER', label: 'Partner / Tie-up Only' },
                          { key: 'NON_PARTNER', label: 'Non-Tie-up Only' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.key}
                          type="button"
                          onClick={() => setManualPartnerFilter(opt.key)}
                          style={{
                            padding: '4px 10px',
                            borderRadius: '999px',
                            fontSize: '11px',
                            fontWeight: 700,
                            cursor: 'pointer',
                            border: manualPartnerFilter === opt.key ? '1.5px solid #2563EB' : '1px solid #CBD5E1',
                            background: manualPartnerFilter === opt.key ? '#2563EB' : '#FFFFFF',
                            color: manualPartnerFilter === opt.key ? '#FFFFFF' : '#334155',
                          }}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>

                    <div style={{ maxHeight: '380px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '6px', paddingRight: '4px' }}>
                      {loadingAllSchools && masterSchoolsList.length === 0 ? (
                        <div style={{ padding: '16px', textAlign: 'center', color: '#475569', fontSize: '12px', backgroundColor: '#FFFFFF', borderRadius: '6px' }}>
                          Loading all schools from database...
                        </div>
                      ) : filteredManualSchools.length === 0 ? (
                        <div style={{ padding: '16px', textAlign: 'center', color: '#64748B', fontSize: '12px', backgroundColor: '#FFFFFF', borderRadius: '6px' }}>
                          No schools found matching "{manualSearchQuery}". Please try another keyword or change state filter.
                        </div>
                      ) : (
                        filteredManualSchools.map((s: any) => {
                          const isShortlisted = shortlistedSchools.some(
                            (sl: any) => (sl.school?.id || sl.schoolId || sl.id) === s.id
                          );
                          const feeText = formatSchoolFee(s);
                          return (
                            <div
                              key={s.id}
                              className="school-suggestion-card"
                              style={{
                                display: 'flex',
                                justifyContent: 'space-between',
                                alignItems: 'center',
                                padding: '10px 12px',
                                backgroundColor: '#FFFFFF',
                                borderRadius: '8px',
                                border: '1px solid #E2E8F0',
                                fontSize: '12px',
                                transition: 'all 0.15s ease',
                                flexWrap: 'wrap',
                                gap: '8px',
                              }}
                            >
                              <div style={{ flex: '1 1 200px', minWidth: 0 }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                                  <strong style={{ color: '#0F172A', fontSize: '12.5px' }}>{s.name}</strong>
                                  {s.schoolCode && (
                                    <span style={{ fontSize: '10px', color: '#64748B', fontWeight: 700, backgroundColor: '#F1F5F9', padding: '1px 5px', borderRadius: '4px' }}>
                                      {s.schoolCode}
                                    </span>
                                  )}
                                  <span
                                    style={{
                                      fontSize: '10px',
                                      fontWeight: 800,
                                      padding: '2px 7px',
                                      borderRadius: '999px',
                                      backgroundColor: s.isPartner ? '#DCFCE7' : '#F1F5F9',
                                      color: s.isPartner ? '#15803D' : '#64748B',
                                      border: s.isPartner ? '1px solid #86EFAC' : '1px solid #CBD5E1',
                                    }}
                                  >
                                    {s.isPartner ? 'Partner / Tie-up' : 'Non-Tie-up'}
                                  </span>
                                </div>
                                <span style={{ color: '#64748B', fontSize: '11px', display: 'block', marginTop: '2px' }}>
                                  {s.city || 'India'}{s.state ? `, ${s.state}` : ''} • {s.board || 'CBSE'}
                                  {s.gender || s.genderType ? ` • ${s.gender || s.genderType}` : ''}
                                  {s.classes ? ` • Classes: ${s.classes}` : ''}
                                  {s.boardingType ? ` • ${s.boardingType}` : ''}
                                </span>
                                <div style={{ color: '#059669', fontWeight: 700, fontSize: '12px', marginTop: '2px' }}>
                                  Annual Fee: {feeText}
                                </div>
                              </div>
                              <div className="school-card-actions" style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                                <button
                                  type="button"
                                  onClick={() => handleOpenDossierModal(s)}
                                  style={{
                                    backgroundColor: '#EFF6FF',
                                    color: '#1D4ED8',
                                    border: '1px solid #BFDBFE',
                                    borderRadius: '6px',
                                    padding: '5px 10px',
                                    fontSize: '11px',
                                    fontWeight: 700,
                                    cursor: 'pointer',
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '4px',
                                    whiteSpace: 'nowrap',
                                  }}
                                  title="View & send school dossier on WhatsApp"
                                >
                                  <CrmIcon name="book" size={12} /> Dossier
                                </button>
                                {(() => {
                                  const boardOk = matchesLeadBoard(s);
                                  return (
                                    <button
                                      type="button"
                                      disabled={isShortlisted || addingSchoolId === s.id}
                                      onClick={() => {
                                        if (!guardBoardBeforeAdd(s, false)) return;
                                        handleAddSchoolToShortlist(s);
                                      }}
                                      style={{
                                        backgroundColor: isShortlisted ? '#DCFCE7' : boardOk ? '#1D4ED8' : '#FEF3C7',
                                        color: isShortlisted ? '#15803D' : boardOk ? '#FFFFFF' : '#92400E',
                                        border: isShortlisted ? '1px solid #86EFAC' : boardOk ? 'none' : '1px solid #FCD34D',
                                        borderRadius: '6px',
                                        padding: '5px 12px',
                                        fontSize: '11px',
                                        fontWeight: 700,
                                        cursor: isShortlisted ? 'default' : 'pointer',
                                        whiteSpace: 'nowrap',
                                      }}
                                    >
                                      {isShortlisted
                                        ? 'Shortlisted'
                                        : addingSchoolId === s.id
                                          ? 'Adding...'
                                          : boardOk
                                            ? '+ Add to Shortlist'
                                            : 'Edit Board to Add'}
                                    </button>
                                  );
                                })()}
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                )}

                {/* Auto-Scored Recommended Schools List */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {suggestedSchools.slice(0, 4).map((s: any) => {
                    const schoolId = s.id || s.school_id;
                    const isAlreadyShortlisted = shortlistedSchools.some(
                      (sl: any) => (sl.school?.id || sl.schoolId || sl.id) === schoolId
                    );
                    const matchedMaster = masterSchoolsList.find(
                      (m: any) =>
                        (schoolId && (m.id === schoolId || m._id === schoolId)) ||
                        (s.name && String(m.name || '').trim().toLowerCase() === String(s.name).trim().toLowerCase())
                    );
                    const isTieUp =
                      typeof s.isPartner === 'boolean' ? s.isPartner : Boolean(matchedMaster?.isPartner);
                    return (
                      <div
                        key={schoolId}
                        className="school-suggestion-card"
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          padding: '10px 12px',
                          backgroundColor: '#F8FAFC',
                          borderRadius: '8px',
                          border: isTieUp ? '1px solid #A7F3D0' : '1px solid #E2E8F0',
                          fontSize: '12px',
                          flexWrap: 'wrap',
                          gap: '8px',
                        }}
                      >
                        <div style={{ flex: '1 1 180px', minWidth: 0 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                            <strong style={{ color: '#0F172A', fontSize: '12.5px' }}>{s.name}</strong>
                            <span
                              style={{
                                fontSize: '10px',
                                fontWeight: 800,
                                padding: '2px 7px',
                                borderRadius: '999px',
                                backgroundColor: isTieUp ? '#DCFCE7' : '#F1F5F9',
                                color: isTieUp ? '#15803D' : '#64748B',
                                border: isTieUp ? '1px solid #86EFAC' : '1px solid #CBD5E1',
                              }}
                            >
                              {isTieUp ? 'Partner / Tie-up' : 'Non-Tie-up'}
                            </span>
                          </div>
                          <span style={{ color: '#64748B', fontSize: '11px', display: 'block', marginTop: '2px' }}>
                            ({s.city || 'Dehradun'} • {s.board || 'CBSE'} • Rank #{s.rank || 1})
                          </span>
                          <div style={{ color: '#059669', fontWeight: 600, fontSize: '11.5px', marginTop: '2px' }}>
                            Annual Fee: {s.feesDisplay || formatSchoolFee(s)} &bull; Budget Match: {s.matchScore || s.match_score || 90}%
                          </div>
                        </div>
                        <div className="school-card-actions" style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                          <button
                            type="button"
                            onClick={() => handleOpenDossierModal(s)}
                            style={{
                              backgroundColor: '#EFF6FF',
                              color: '#1D4ED8',
                              border: '1px solid #BFDBFE',
                              borderRadius: '6px',
                              padding: '5px 10px',
                              fontSize: '11px',
                              fontWeight: 700,
                              cursor: 'pointer',
                              display: 'flex',
                              alignItems: 'center',
                              gap: '4px',
                              whiteSpace: 'nowrap',
                            }}
                            title="View & send school dossier on WhatsApp"
                          >
                            <CrmIcon name="book" size={12} /> Dossier
                          </button>
                          <button
                            type="button"
                            disabled={isAlreadyShortlisted || addingSchoolId === schoolId}
                            onClick={() => handleAddSchoolToShortlist(s)}
                            style={{
                              backgroundColor: isAlreadyShortlisted ? '#DCFCE7' : '#1D4ED8',
                              color: isAlreadyShortlisted ? '#15803D' : '#FFFFFF',
                              border: isAlreadyShortlisted ? '1px solid #86EFAC' : 'none',
                              borderRadius: '6px',
                              padding: '5px 12px',
                              fontSize: '11px',
                              fontWeight: 700,
                              cursor: isAlreadyShortlisted ? 'default' : 'pointer',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {isAlreadyShortlisted ? 'Shortlisted' : addingSchoolId === schoolId ? 'Adding...' : '+ Add to Shortlist'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* 2B. Con Calls & School Discussions (Parent + School Feedback & Schools Count) */}
              {(() => {
                const leadToursList = Array.isArray(lead.tours) ? lead.tours : [];
                const leadConCalls = leadToursList.filter((t: any) => t.tourType === 'CONFERENCE_CALL');
                const uniqueConCallSchools = new Set(
                  leadConCalls
                    .map((t: any) => t.schoolId || t.school?.id || t.schoolName || t.school?.name)
                    .filter(Boolean)
                ).size;
                return (
                  <div
                    style={{
                      backgroundColor: '#FFFFFF',
                      borderRadius: '12px',
                      border: '1px solid #99F6E4',
                      padding: '14px 16px',
                      boxShadow: '0 1px 3px rgba(0,0,0,0.05)',
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        flexWrap: 'wrap',
                        gap: '8px',
                        marginBottom: leadConCalls.length > 0 ? '10px' : '4px',
                      }}
                    >
                      <div
                        style={{
                          fontSize: '13px',
                          fontWeight: 800,
                          color: '#0F766E',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '6px',
                        }}
                      >
                        <CrmIcon name="phone" size={14} color="#0F766E" />
                        Con Calls &amp; School Discussions ({leadConCalls.length})
                      </div>
                      <span
                        style={{
                          fontSize: '11px',
                          fontWeight: 800,
                          color: '#0F766E',
                          background: '#CCFBF1',
                          padding: '3px 9px',
                          borderRadius: '999px',
                        }}
                      >
                        {uniqueConCallSchools} {uniqueConCallSchools === 1 ? 'School' : 'Schools'} Spoken via Con Call
                      </span>
                    </div>

                    {leadConCalls.length === 0 ? (
                      <div style={{ fontSize: '12px', color: '#64748B' }}>
                        No Conference Calls (Con Calls) scheduled with any school yet. Schedule a Con Call from <strong>School Visits &amp; Meetings</strong>.
                      </div>
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                        {leadConCalls.map((cc: any) => {
                          const parsed = parseConCallPayload(cc.postTourFeedback);
                          const modeKey = (parsed.conCallMode as ConCallMode) || 'NORMAL_CALL';
                          const modeMeta = CONCALL_MODE_META[modeKey] || CONCALL_MODE_META.NORMAL_CALL;
                          const outMeta = parsed.outcome ? CONCALL_OUTCOME_META[parsed.outcome] : null;
                          const isDone = String(cc.status || '').toUpperCase() === 'COMPLETED';
                          return (
                            <div
                              key={cc.id}
                              style={{
                                border: '1px solid #E2E8F0',
                                borderRadius: '10px',
                                padding: '10px 12px',
                                background: '#F8FAFC',
                                display: 'flex',
                                flexDirection: 'column',
                                gap: '6px',
                              }}
                            >
                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '6px' }}>
                                <div>
                                  <div style={{ fontSize: '12.5px', fontWeight: 800, color: '#0F172A' }}>
                                    {cc.schoolName || cc.school?.name || 'School'}
                                  </div>
                                  <div style={{ fontSize: '11px', color: '#64748B' }}>
                                    {cc.school?.city ? `${cc.school.city}${cc.school.state ? `, ${cc.school.state}` : ''} • ` : ''}
                                    {cc.scheduledAt ? new Date(cc.scheduledAt).toLocaleString('en-IN') : ''}
                                  </div>
                                </div>
                                <div style={{ display: 'flex', gap: '5px', flexWrap: 'wrap' }}>
                                  <span style={{ fontSize: '10.5px', fontWeight: 700, padding: '2px 7px', borderRadius: '999px', background: modeMeta.bg, color: modeMeta.color }}>
                                    {modeMeta.shortLabel}
                                  </span>
                                  <span style={{ fontSize: '10.5px', fontWeight: 700, padding: '2px 7px', borderRadius: '999px', background: isDone ? '#DCFCE7' : '#FEF3C7', color: isDone ? '#166534' : '#B45309' }}>
                                    {cc.status}
                                  </span>
                                </div>
                              </div>

                              {outMeta && (
                                <div style={{ fontSize: '11px', fontWeight: 700, color: outMeta.color }}>
                                  Outcome: {outMeta.label}
                                </div>
                              )}

                              {parsed.parentFeedback && (
                                <div style={{ background: '#EFF6FF', border: '1px solid #BFDBFE', borderRadius: '7px', padding: '6px 9px', fontSize: '11.5px', color: '#1E3A8A' }}>
                                  <strong>Parent Feedback:</strong> {parsed.parentFeedback}
                                </div>
                              )}
                              {parsed.schoolFeedback && (
                                <div style={{ background: '#F0FDF4', border: '1px solid #BBF7D0', borderRadius: '7px', padding: '6px 9px', fontSize: '11.5px', color: '#166534' }}>
                                  <strong>School Feedback:</strong> {parsed.schoolFeedback}
                                </div>
                              )}
                              {!parsed.parentFeedback && !parsed.schoolFeedback && (
                                <div style={{ fontSize: '11px', color: '#94A3B8', fontStyle: 'italic' }}>
                                  Scheduled — feedback will appear here once recorded after the Con Call.
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* 3. Add Remark Card Matching Image 2 */}
              <div
                style={{
                  backgroundColor: '#FFFFFF',
                  borderRadius: '12px',
                  border: '1px solid #E2E8F0',
                  padding: '14px 16px',
                  boxShadow: '0 1px 3px rgba(0,0,0,0.05)',
                }}
              >
                <div
                  style={{
                    fontSize: '13px',
                    fontWeight: 800,
                    color: '#0F172A',
                    marginBottom: '8px',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                  }}
                >
                  <CrmIcon name="plus-circle" size={14} color="#2563EB" /> Add Remark
                </div>
                <form onSubmit={handleSaveRemark}>
                  <textarea
                    rows={2}
                    value={newRemark}
                    onChange={(e) => setNewRemark(e.target.value)}
                    placeholder="Type your remark here..."
                    style={{
                      width: '100%',
                      borderRadius: '8px',
                      border: '1px solid #CBD5E1',
                      padding: '8px 10px',
                      fontSize: '12px',
                      outline: 'none',
                      resize: 'none',
                      fontFamily: 'inherit',
                      boxSizing: 'border-box',
                    }}
                  />
                  <button
                    type="submit"
                    disabled={savingRemark || !newRemark.trim()}
                    style={{
                      backgroundColor: '#2563EB',
                      color: '#FFFFFF',
                      border: 'none',
                      borderRadius: '8px',
                      padding: '6px 14px',
                      fontSize: '12px',
                      fontWeight: 700,
                      cursor: 'pointer',
                      marginTop: '8px',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '5px',
                    }}
                  >
                    <CrmIcon name="save" size={13} /> {savingRemark ? 'Saving...' : 'Save Remark'}
                  </button>
                </form>
              </div>

              {/* 3B. Call Recordings Section */}
              <div
                style={{
                  backgroundColor: '#FFFFFF',
                  borderRadius: '12px',
                  border: '1px solid #E2E8F0',
                  padding: '14px 16px',
                  boxShadow: '0 1px 3px rgba(0,0,0,0.05)',
                  marginBottom: '12px',
                }}
              >
                <div
                  style={{
                    fontSize: '13px',
                    fontWeight: 800,
                    color: '#0F172A',
                    marginBottom: '10px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '8px',
                    flexWrap: 'wrap',
                  }}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                    <CrmIcon name="phone" size={14} color="#2563EB" /> Call Recordings
                  </span>
                  <span
                    style={{
                      fontSize: '11px',
                      fontWeight: 700,
                      padding: '2px 9px',
                      borderRadius: '999px',
                      background: callRecordings.length > 0 ? '#DBEAFE' : '#F1F5F9',
                      color: callRecordings.length > 0 ? '#1D4ED8' : '#64748B',
                    }}
                  >
                    {callRecordings.length} {callRecordings.length === 1 ? 'Call' : 'Calls'}
                  </span>
                </div>

                {loadingRecordings ? (
                  <div style={{ fontSize: '12px', color: '#64748B', padding: '10px 0' }}>
                    Loading call recordings...
                  </div>
                ) : callRecordings.length === 0 ? (
                  <div
                    style={{
                      fontSize: '12px',
                      color: '#64748B',
                      padding: '10px 12px',
                      borderRadius: '8px',
                      background: '#F8FAFC',
                      border: '1px dashed #CBD5E1',
                    }}
                  >
                    Not Recorded — No synced call recordings available for this parent yet.
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                    {callRecordings.map((rec) => (
                      <div
                        key={rec.id}
                        style={{
                          padding: '10px 12px',
                          borderRadius: '10px',
                          border: '1px solid #E2E8F0',
                          background: '#F8FAFC',
                        }}
                      >
                        <div
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            gap: '8px',
                            marginBottom: '6px',
                            flexWrap: 'wrap',
                            fontSize: '11.5px',
                          }}
                        >
                          <strong style={{ color: '#0F172A' }}>{rec.managerName}</strong>
                          <span style={{ color: '#64748B', fontWeight: 600 }}>
                            {rec.recordedAt
                              ? new Date(rec.recordedAt).toLocaleString('en-IN', {
                                  day: '2-digit',
                                  month: 'short',
                                  year: 'numeric',
                                  hour: '2-digit',
                                  minute: '2-digit',
                                  hour12: true,
                                })
                              : '—'}{' '}
                            • {formatRecordingDuration(rec.durationSeconds)} • {rec.fileSizeKb} KB
                          </span>
                        </div>
                        {isDirectAudioUrl(rec.audioUrl) ? (
                          <audio
                            controls
                            preload="none"
                            src={buildAudioStreamUrl(rec.audioUrl)}
                            style={{ width: '100%', height: '34px' }}
                          />
                        ) : (
                          <a
                            href={rec.audioUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="btn btn-sm btn-primary"
                            style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', fontSize: '11.5px', textDecoration: 'none' }}
                          >
                            ▶ Open Recording Link
                          </a>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* 4. History Timeline Matching Image 2 */}
              <div
                style={{
                  backgroundColor: '#FFFFFF',
                  borderRadius: '12px',
                  border: '1px solid #E2E8F0',
                  padding: '14px 16px',
                  boxShadow: '0 1px 3px rgba(0,0,0,0.05)',
                }}
              >
                <div
                  style={{
                    fontSize: '13px',
                    fontWeight: 800,
                    color: '#0F172A',
                    marginBottom: '10px',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                  }}
                >
                  <CrmIcon name="clock" size={14} color="#64748B" /> History Timeline
                </div>

                <div
                  style={{
                    borderLeft: '2px solid #E2E8F0',
                    marginLeft: '8px',
                    paddingLeft: '14px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '12px',
                  }}
                >
                  {historyTimeline.map((item, idx) => (
                    <div key={idx} style={{ position: 'relative' }}>
                      <div
                        style={{
                          position: 'absolute',
                          left: '-19px',
                          top: '3px',
                          width: '8px',
                          height: '8px',
                          borderRadius: '50%',
                          backgroundColor:
                            item.type === 'call'
                              ? '#0284C7'
                              : item.type === 'whatsapp'
                              ? '#16A34A'
                              : item.type === 'remark'
                              ? '#F59E0B'
                              : '#2563EB',
                        }}
                      />
                      <div style={{ fontSize: '11.5px', fontWeight: 700, color: '#0F172A' }}>
                        {item.date.toLocaleDateString('en-GB', {
                          day: 'numeric',
                          month: 'short',
                          year: 'numeric',
                        })}{' '}
                        – {item.title}
                      </div>
                      <div style={{ fontSize: '11px', color: '#64748B', marginTop: '2px' }}>
                        {item.desc}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* RIGHT COLUMN: Lead Score Card & Follow-Up Card Matching Image 2 */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              {/* 1. Lead Score Card Matching Image 2 */}
              <div
                style={{
                  backgroundColor: '#FFFFFF',
                  borderRadius: '12px',
                  border: '1px solid #E2E8F0',
                  padding: '16px',
                  boxShadow: '0 1px 3px rgba(0,0,0,0.05)',
                }}
              >
                <div
                  style={{
                    fontSize: '13px',
                    fontWeight: 800,
                    color: '#0F172A',
                    marginBottom: '6px',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                  }}
                >
                  <CrmIcon name="target" size={14} color="#D97706" /> Lead Score
                </div>

                <div style={{ textAlign: 'center', padding: '12px 0 16px' }}>
                  <div
                    style={{
                      fontSize: '44px',
                      fontWeight: 900,
                      color: scoreVal >= 75 ? '#16A34A' : scoreVal >= 50 ? '#D97706' : '#DC2626',
                      lineHeight: 1,
                    }}
                  >
                    {scoreVal}
                  </div>
                  <div
                    style={{
                      fontSize: '11px',
                      fontWeight: 800,
                      color: invalidReason || scoreVal === 0 ? '#DC2626' : scoreVal >= 75 ? '#16A34A' : '#D97706',
                      marginTop: '6px',
                      letterSpacing: '0.4px',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px',
                    }}
                  >
                    <span
                      style={{
                        display: 'inline-block',
                        width: 7,
                        height: 7,
                        borderRadius: '50%',
                        background: invalidReason || scoreVal === 0 ? '#DC2626' : scoreVal >= 75 ? '#16A34A' : '#D97706',
                      }}
                    />{' '}
                    {invalidReason || scoreVal === 0
                      ? 'INVALID LEAD (NO SCHOOLS)'
                      : scoreVal >= 75
                        ? 'HIGH PRIORITY'
                        : scoreVal >= 50
                          ? 'MEDIUM PRIORITY'
                          : 'LOW PRIORITY'}
                  </div>
                  {invalidReason && (
                    <div
                      style={{
                        marginTop: '10px',
                        padding: '8px 10px',
                        borderRadius: '8px',
                        background: '#FEF2F2',
                        border: '1px solid #FECACA',
                        color: '#991B1B',
                        fontSize: '11.5px',
                        fontWeight: 600,
                        textAlign: 'left',
                        lineHeight: 1.45,
                      }}
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                        <CrmIcon name="alert" size={13} color="#DC2626" /> {invalidReason}
                      </span>
                    </div>
                  )}
                </div>

                <div
                  style={{
                    borderTop: '1px solid #F1F5F9',
                    paddingTop: '10px',
                    fontSize: '11px',
                    color: '#334155',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '6px',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>Budget Match:</span>
                    <strong>{budgetPoints}/25</strong>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>Engagement:</span>
                    <strong>{engagementPoints}/25</strong>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>Source Quality:</span>
                    <strong>{sourceQualityPoints}/20</strong>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>Timeline:</span>
                    <strong>{timelinePoints}/15</strong>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>Class Demand:</span>
                    <strong>{classDemandPoints}/15</strong>
                  </div>
                </div>
              </div>

              {/* 2. Follow-up Card Matching Image 2 */}
              <div
                style={{
                  backgroundColor: '#FFFFFF',
                  borderRadius: '12px',
                  border: '1px solid #E2E8F0',
                  padding: '16px',
                  boxShadow: '0 1px 3px rgba(0,0,0,0.05)',
                }}
              >
                <div
                  style={{
                    fontSize: '13px',
                    fontWeight: 800,
                    color: '#0F172A',
                    marginBottom: '10px',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                  }}
                >
                  <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <CrmIcon name="calendar-clock" size={14} color="#2563EB" /> Follow-up
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowFollowUpEdit(!showFollowUpEdit)}
                    style={{
                      background: 'none',
                      border: 'none',
                      color: '#2563EB',
                      fontSize: '11px',
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
                  >
                    {showFollowUpEdit ? 'Close' : 'Reschedule'}
                  </button>
                </div>

                {!showFollowUpEdit ? (
                  <div style={{ fontSize: '11.5px', color: '#334155', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                    <div>
                      <strong>Next:</strong>{' '}
                      {followUpDate
                        ? new Date(followUpDate).toLocaleDateString('en-GB', {
                            day: 'numeric',
                            month: 'short',
                            year: 'numeric',
                          })
                        : '18 Oct 2026'}
                    </div>
                    <div>
                      <strong>Reason:</strong> {followUpReason}
                    </div>
                  </div>
                ) : (
                  <form onSubmit={handleSaveFollowUp} style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    <div>
                      <label style={{ fontSize: '10.5px', fontWeight: 700 }}>Next Date</label>
                      <input
                        type="date"
                        className="form-control"
                        style={{ fontSize: '11.5px', padding: '4px 6px' }}
                        value={followUpDate}
                        onChange={(e) => setFollowUpDate(e.target.value)}
                        required
                      />
                    </div>
                    <div>
                      <label style={{ fontSize: '10.5px', fontWeight: 700 }}>Reschedule Reason</label>
                      <input
                        type="text"
                        className="form-control"
                        style={{ fontSize: '11.5px', padding: '4px 6px' }}
                        value={followUpReason}
                        onChange={(e) => setFollowUpReason(e.target.value)}
                        required
                        placeholder="e.g. Call after fee installment discussion"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={savingFollowUp}
                      className="btn btn-sm btn-primary"
                      style={{ fontSize: '11px' }}
                    >
                      {savingFollowUp ? 'Saving...' : 'Update Schedule'}
                    </button>
                  </form>
                )}
              </div>

              {/* Manager Verification Notice */}
              <div
                style={{
                  backgroundColor: '#EFF6FF',
                  borderRadius: '12px',
                  border: '1px solid #BFDBFE',
                  padding: '12px',
                  fontSize: '11px',
                  color: '#1E3A8A',
                }}
              >
                <div style={{ fontWeight: 800, marginBottom: '4px' }}>
                  <CrmIcon name="shield-check" size={14} color="#2563EB" /> Verification Status: {lead.verificationStatus || 'PENDING'}
                </div>
                <div>
                  {lead.verificationStatus === 'APPROVED'
                    ? 'Lead approved by Senior Manager as genuine. Proceed with admission formalities.'
                    : lead.verificationStatus === 'RETURNED'
                    ? `Returned by Manager: "${lead.returnRemarks || 'Please verify mobile number'}". Update and re-submit.`
                    : 'Submitted to Senior Manager for duplicate & genuine inspection.'}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Call School Modal (1-Click Dial to Shortlisted / Partner Schools) */}
        {showCallSchoolModal && (() => {
          const candidates = getCandidateSchoolsForAction();
          return (
            <div
              className="modal-overlay"
              style={{ zIndex: 2350, backgroundColor: 'rgba(15, 23, 42, 0.65)' }}
              onClick={() => setShowCallSchoolModal(false)}
            >
              <div
                className="modal-content"
                onClick={(e) => e.stopPropagation()}
                style={{ maxWidth: '520px', width: '94vw', maxHeight: '80vh', display: 'flex', flexDirection: 'column', overflow: 'hidden', borderRadius: '14px' }}
              >
                <div className="modal-header" style={{ flexShrink: 0 }}>
                  <div>
                    <h3 style={{ margin: 0, fontSize: '15.5px', fontWeight: 800, color: '#0F172A' }}>
                      <CrmIcon name="phone" size={16} color="#1D4ED8" /> Call School Admissions Office
                    </h3>
                    <span style={{ fontSize: '12px', color: '#64748B' }}>
                      Call any shortlisted or partner school directly regarding {lead.studentName}
                    </span>
                  </div>
                  <button type="button" className="btn btn-sm btn-outline" onClick={() => setShowCallSchoolModal(false)}>
                    <CrmIcon name="x" size={16} />
                  </button>
                </div>
                <div style={{ overflowY: 'auto', flex: 1, padding: '12px 16px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {candidates.slice(0, 30).map((sc) => {
                    const ph = String(sc.phone || '').replace(/\D/g, '').slice(-10);
                    return (
                      <div
                        key={sc.id || sc.name}
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: '10px',
                          padding: '10px 12px',
                          borderRadius: '10px',
                          border: '1px solid #E2E8F0',
                          background: '#FFFFFF',
                        }}
                      >
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontWeight: 700, fontSize: '13px', color: '#0F172A', display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                            <span>{sc.name}</span>
                            {sc.isPartner && (
                              <span style={{ fontSize: '10px', fontWeight: 700, padding: '1px 6px', borderRadius: '999px', background: '#DCFCE7', color: '#15803D' }}>
                                ✓ Partner
                              </span>
                            )}
                          </div>
                          <div style={{ fontSize: '11.5px', color: '#64748B', marginTop: '2px' }}>
                            {sc.city}, {sc.state} &bull; {sc.phone || 'Phone not listed'}
                          </div>
                        </div>
                        <div style={{ display: 'flex', gap: '6px', flexShrink: 0 }}>
                          {ph.length >= 10 ? (
                            <a
                              href={`tel:+91${ph}`}
                              className="btn btn-sm btn-primary"
                              style={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: '5px' }}
                            >
                              <CrmIcon name="phone" size={13} color="#FFFFFF" /> Call
                            </a>
                          ) : (
                            <span style={{ fontSize: '11px', color: '#94A3B8' }}>No Phone</span>
                          )}
                          <button
                            type="button"
                            className="btn btn-sm btn-success"
                            onClick={() => {
                              setShowCallSchoolModal(false);
                              handleOpenSchoolWaModal(sc);
                            }}
                          >
                            WhatsApp
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          );
        })()}

        {/* WhatsApp School Modal — Send Parent & Student Details to Multiple Schools */}
        {showSchoolWaModal && (() => {
          const fullSchoolPool = (allSchools && allSchools.length > 0) ? allSchools : (schools || []);
          const allCandidates = getCandidateSchoolsForAction();
          const waSchoolSearchQ = schoolWaSearch.trim().toLowerCase();
          const filteredAddCandidates = waSchoolSearchQ
            ? fullSchoolPool
                .filter((sc: any) =>
                  `${sc.name || ''} ${sc.city || ''} ${sc.state || ''} ${sc.board || ''}`.toLowerCase().includes(waSchoolSearchQ)
                )
                .slice(0, 50)
            : allCandidates.slice(0, 30);
          const selectedCount = schoolWaSelectedIds.length;
          const allChecked = schoolWaList.length > 0 && selectedCount === schoolWaList.length;
          const sendBtnLabel = sendingSchoolWa
            ? 'Sending...'
            : selectedCount === 0
              ? 'Select Schools to Send'
              : selectedCount === 1
                ? 'Send Lead Details to 1 School'
                : `Send Lead Details to ${selectedCount} Schools`;

          return (
            <div
              className="modal-overlay"
              style={{ zIndex: 2350, backgroundColor: 'rgba(15, 23, 42, 0.7)' }}
              onClick={() => {
                setSchoolWaAddOpen(false);
                setShowSchoolWaModal(false);
              }}
            >
              <div
                className="modal-content"
                onClick={(e) => e.stopPropagation()}
                style={{ maxWidth: '600px', width: '95vw', maxHeight: '90vh', display: 'flex', flexDirection: 'column', overflow: 'hidden', borderRadius: '14px' }}
              >
                <div className="modal-header" style={{ flexShrink: 0 }}>
                  <div>
                    <h3 style={{ margin: 0, fontSize: '15.5px', fontWeight: 800, color: '#0F172A', display: 'flex', alignItems: 'center', gap: '7px' }}>
                      <CrmIcon name="whatsapp" size={17} color="#16A34A" />
                      WhatsApp {selectedCount > 1 ? 'Schools' : 'School'} — Send Parent &amp; Student Details
                    </h3>
                    <span style={{ fontSize: '12px', color: '#64748B' }}>
                      Share {lead.studentName}&apos;s full admission inquiry directly with the selected {selectedCount > 1 ? 'schools' : 'school'}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm btn-outline"
                    onClick={() => {
                      setSchoolWaAddOpen(false);
                      setShowSchoolWaModal(false);
                    }}
                  >
                    <CrmIcon name="x" size={16} />
                  </button>
                </div>

                <div className="modal-body" style={{ overflowY: 'auto', flex: 1, display: 'flex', flexDirection: 'column', gap: '12px' }}>
                  {/* SELECT SCHOOLS (N SELECTED) * */}
                  <div className="form-group" style={{ margin: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', marginBottom: '6px', flexWrap: 'wrap' }}>
                      <label className="form-label" style={{ fontSize: '12px', fontWeight: 800, margin: 0, letterSpacing: '0.02em', color: '#0F172A' }}>
                        SELECT SCHOOLS ({selectedCount} SELECTED) *
                      </label>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        {schoolWaList.length > 1 && (
                          <button
                            type="button"
                            className="btn btn-sm btn-outline"
                            style={{ fontSize: '11px', padding: '2px 8px', height: '24px' }}
                            onClick={() => {
                              if (allChecked) {
                                setSchoolWaSelectedIds([]);
                              } else {
                                const allIds = schoolWaList.map((s) => String(s.id || s._id || s.name));
                                setSchoolWaSelectedIds(allIds);
                                setSchoolWaMessage(buildSchoolLeadReferralMessage(schoolWaList[0] || null, allIds.length > 1));
                              }
                            }}
                          >
                            {allChecked ? 'Unselect All' : 'Select All'}
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn btn-sm btn-outline"
                          style={{ fontSize: '11px', padding: '2px 8px', height: '24px', color: '#1D4ED8', borderColor: '#BFDBFE' }}
                          onClick={() => setSchoolWaAddOpen((prev) => !prev)}
                        >
                          + Add School
                        </button>
                      </div>
                    </div>

                    {/* Optional inline school search to add extra schools */}
                    {schoolWaAddOpen && (
                      <div
                        style={{
                          marginBottom: '8px',
                          background: '#FFFFFF',
                          border: '1px solid #CBD5E1',
                          borderRadius: '10px',
                          overflow: 'hidden',
                        }}
                      >
                        <div style={{ padding: '7px 8px', borderBottom: '1px solid #E2E8F0', background: '#F8FAFC' }}>
                          <input
                            type="text"
                            className="form-control form-control-sm"
                            placeholder="Search school name, city, state to add..."
                            value={schoolWaSearch}
                            onChange={(e) => setSchoolWaSearch(e.target.value)}
                            autoFocus
                            style={{ width: '100%', boxSizing: 'border-box', fontSize: '12px' }}
                          />
                        </div>
                        <div style={{ maxHeight: '160px', overflowY: 'auto' }}>
                          {filteredAddCandidates.length === 0 ? (
                            <div style={{ padding: '10px', textAlign: 'center', fontSize: '12px', color: '#64748B' }}>
                              No matching schools found.
                            </div>
                          ) : (
                            filteredAddCandidates.map((sc) => {
                              const scId = String(sc.id || sc._id || sc.name);
                              const alreadyIn = schoolWaList.some((s) => String(s.id || s._id || s.name).toLowerCase() === scId.toLowerCase());
                              return (
                                <button
                                  key={scId}
                                  type="button"
                                  onClick={() => handleAddSchoolToSchoolWaList(sc)}
                                  style={{
                                    width: '100%',
                                    textAlign: 'left',
                                    padding: '7px 10px',
                                    border: 'none',
                                    borderBottom: '1px solid #F1F5F9',
                                    background: alreadyIn ? '#F0FDF4' : '#FFFFFF',
                                    cursor: 'pointer',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'space-between',
                                    gap: '8px',
                                  }}
                                >
                                  <span style={{ minWidth: 0, flex: 1 }}>
                                    <span style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#0F172A' }}>{sc.name}</span>
                                    <span style={{ display: 'block', fontSize: '11px', color: '#64748B' }}>
                                      {sc.city || 'India'}{sc.state ? `, ${sc.state}` : ''}
                                      {sc.board ? ` • ${sc.board}` : ''}
                                    </span>
                                  </span>
                                  <span style={{ fontSize: '11px', fontWeight: 700, color: alreadyIn ? '#15803D' : '#1D4ED8', flexShrink: 0 }}>
                                    {alreadyIn ? 'Added' : '+ Add'}
                                  </span>
                                </button>
                              );
                            })
                          )}
                        </div>
                      </div>
                    )}

                    {/* Multi-School Checkbox List Card */}
                    <div
                      style={{
                        background: '#F8FAFC',
                        border: '1px solid #E2E8F0',
                        borderRadius: '12px',
                        maxHeight: '220px',
                        overflowY: 'auto',
                        WebkitOverflowScrolling: 'touch',
                      }}
                    >
                      {schoolWaList.length === 0 ? (
                        <div style={{ padding: '16px', textAlign: 'center', fontSize: '12.5px', color: '#64748B' }}>
                          No schools selected yet. Click &quot;+ Add School&quot; above.
                        </div>
                      ) : (
                        schoolWaList.map((sc, idx) => {
                          const scId = String(sc.id || sc._id || sc.name);
                          const checked = schoolWaSelectedIds.includes(scId);
                          const phoneVal = schoolWaPhoneMap[scId] ?? resolveSchoolPhone(sc) ?? '';
                          const cleanDigits = phoneVal.replace(/\D/g, '').slice(-10);
                          const boardText = Array.isArray(sc.boards) && sc.boards.length > 0 ? sc.boards[0] : (sc.board || '');
                          const feeText = formatSchoolFeeShort(sc);
                          const locText = [sc.city, sc.state].filter(Boolean).join(', ');
                          const metaParts = [locText, boardText, feeText].filter(Boolean);

                          return (
                            <div
                              key={scId}
                              style={{
                                padding: '10px 12px',
                                borderBottom: idx < schoolWaList.length - 1 ? '1px solid #E2E8F0' : 'none',
                                background: checked ? '#FFFFFF' : '#F8FAFC',
                                display: 'flex',
                                flexDirection: 'column',
                                gap: '6px',
                              }}
                            >
                              <div
                                onClick={() => handleToggleSchoolWaSelection(scId)}
                                style={{
                                  display: 'flex',
                                  alignItems: 'flex-start',
                                  gap: '10px',
                                  cursor: 'pointer',
                                }}
                              >
                                <span
                                  style={{
                                    width: '18px',
                                    height: '18px',
                                    minWidth: '18px',
                                    borderRadius: '5px',
                                    marginTop: '1px',
                                    background: checked ? '#16A34A' : '#FFFFFF',
                                    border: checked ? '1.5px solid #16A34A' : '1.5px solid #CBD5E1',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                  }}
                                >
                                  {checked && <CrmIcon name="check" size={12} color="#FFFFFF" />}
                                </span>
                                <div style={{ minWidth: 0, flex: 1 }}>
                                  <div style={{ fontSize: '13px', fontWeight: 700, color: '#0F172A', lineHeight: 1.3 }}>
                                    {sc.name}
                                  </div>
                                  <div style={{ fontSize: '11.5px', color: '#64748B', marginTop: '2px', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '4px' }}>
                                    <span>{metaParts.join(' • ')}</span>
                                    {cleanDigits.length === 10 && (
                                      <span style={{ color: '#15803D', fontWeight: 600 }}>
                                        • {cleanDigits}
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </div>

                              {/* Inline phone input ONLY if this checked school does not have a valid 10-digit number saved in All Schools */}
                              {checked && cleanDigits.length < 10 && (
                                <div style={{ paddingLeft: '28px' }}>
                                  <input
                                    type="text"
                                    className="form-control form-control-sm"
                                    placeholder={`Enter ${sc.name} WhatsApp number (e.g. +91 9876543210)`}
                                    value={phoneVal}
                                    onChange={(e) =>
                                      setSchoolWaPhoneMap((prev) => ({ ...prev, [scId]: e.target.value }))
                                    }
                                    style={{ fontSize: '11.5px', borderColor: '#F59E0B', background: '#FFFBEB' }}
                                  />
                                </div>
                              )}
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>

                  {/* Multi-school WhatsApp Web quick-open links (shown only if Bot is disconnected & >1 schools sent) */}
                  {schoolWaPendingLinks.length > 0 && (
                    <div
                      style={{
                        background: '#ECFDF5',
                        border: '1px solid #86EFAC',
                        borderRadius: '10px',
                        padding: '10px 12px',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '6px',
                      }}
                    >
                      <div style={{ fontSize: '12px', fontWeight: 800, color: '#166534' }}>
                        Click each school below to send on WhatsApp Web:
                      </div>
                      {schoolWaPendingLinks.map((lnk) => (
                        <div
                          key={lnk.id}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: '8px',
                            background: '#FFFFFF',
                            padding: '6px 9px',
                            borderRadius: '8px',
                            border: '1px solid #BBF7D0',
                          }}
                        >
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div style={{ fontSize: '12px', fontWeight: 700, color: '#0F172A', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {lnk.name}
                            </div>
                            <div style={{ fontSize: '11px', color: '#64748B' }}>{lnk.phone}</div>
                          </div>
                          <button
                            type="button"
                            className={`btn btn-sm ${lnk.opened ? 'btn-outline' : 'btn-success'}`}
                            style={{ fontSize: '11px', fontWeight: 700, flexShrink: 0 }}
                            onClick={() => {
                              window.open(lnk.url, '_blank', 'noopener,noreferrer');
                              setSchoolWaPendingLinks((prev) =>
                                prev.map((p) => (p.id === lnk.id ? { ...p, opened: true } : p))
                              );
                            }}
                          >
                            {lnk.opened ? 'Opened ✓' : 'Open WhatsApp'}
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Editable Referral Message Box */}
                  <div className="form-group" style={{ margin: 0 }}>
                    <textarea
                      rows={10}
                      className="form-control"
                      style={{ fontSize: '12.5px', lineHeight: 1.5, background: '#F0FDF4', borderColor: '#BBF7D0', borderRadius: '10px' }}
                      value={schoolWaMessage}
                      onChange={(e) => setSchoolWaMessage(e.target.value)}
                    />
                  </div>
                </div>

                <div className="modal-footer" style={{ flexShrink: 0, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn btn-sm btn-outline"
                    onClick={() => {
                      navigator.clipboard.writeText(schoolWaMessage);
                      onShowToast('School referral message copied!', 'success');
                    }}
                  >
                    Copy Message
                  </button>
                  <div style={{ display: 'flex', gap: '8px' }}>
                    <button type="button" className="btn btn-sm btn-outline" onClick={() => setShowSchoolWaModal(false)}>
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={sendingSchoolWa || selectedCount === 0}
                      onClick={handleSendLeadToSchool}
                      className="btn btn-sm btn-success"
                      style={{ fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: '6px' }}
                    >
                      <CrmIcon name="whatsapp" size={14} color="#FFFFFF" />
                      {sendBtnLabel}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          );
        })()}

        {/* Call Logging Modal Dialog */}
        {showCallModal && (
          <div
            className="modal-overlay"
            style={{ zIndex: 2200, backgroundColor: 'rgba(0,0,0,0.5)' }}
            onClick={() => setShowCallModal(false)}
          >
            <div
              className="modal-content"
              style={{ maxWidth: '440px', backgroundColor: '#FFFFFF', borderRadius: '12px', padding: '18px' }}
              onClick={(e) => e.stopPropagation()}
            >
              <div style={{ fontSize: '15px', fontWeight: 800, color: '#0F172A', marginBottom: '12px' }}>
                <CrmIcon name="phone-call" size={16} color="#DC2626" /> Log Parent Call ({lead.studentName})
              </div>
              <form onSubmit={handleLogCallAction} style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <div
                  style={{
                    padding: '8px 10px',
                    borderRadius: '8px',
                    fontSize: '11.5px',
                    fontWeight: 700,
                    background: recordedCallSeconds >= 30 ? '#F0FDF4' : '#FEF2F2',
                    border: `1.5px solid ${recordedCallSeconds >= 30 ? '#86EFAC' : '#FCA5A5'}`,
                    color: recordedCallSeconds >= 30 ? '#166534' : '#991B1B',
                  }}
                >
                  {recordedCallSeconds >= 30 ? (
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                      <CrmIcon name="check-circle" size={14} color="#16A34A" />
                      Valid Call Duration: {callDuration} (30s+ — Call Outcome unlocked)
                    </span>
                  ) : (
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                      <CrmIcon name="alert" size={14} color="#DC2626" />
                      Call duration was only {callDuration}. Minimum 30 seconds talk time is required to select Call Outcome. Lead stays in Fresher Lead!
                    </span>
                  )}
                </div>
                <div>
                  <label style={{ fontSize: '11px', fontWeight: 700 }}>Call Outcome *</label>
                  <select
                    className="form-control"
                    value={callOutcome}
                    onChange={(e) => setCallOutcome(e.target.value)}
                    disabled={recordedCallSeconds < 30}
                    style={recordedCallSeconds < 30 ? { backgroundColor: '#F1F5F9', cursor: 'not-allowed', opacity: 0.7 } : undefined}
                  >
                    <option value="Connected - Interested">Connected - Interested</option>
                    <option value="Connected - Parent Busy / Not Free Today (Move to Today's Follow-up)">
                      Connected - Parent Busy / Not Free Today (Move to Today&apos;s Follow-up)
                    </option>
                    <option value="Connected - Needs Callback (Move to Today's Follow-up)">
                      Connected - Needs Callback (Move to Today&apos;s Follow-up)
                    </option>
                    <option value="Not Interested">Not Interested</option>
                    <option value="Wrong Number">Wrong Number</option>
                  </select>
                </div>
                <div>
                  <label style={{ fontSize: '11px', fontWeight: 700 }}>Recorded Call Duration (auto-tracked)</label>
                  <input
                    className="form-control"
                    value={callDuration}
                    readOnly
                    style={{ backgroundColor: '#F8FAFC', fontFamily: 'monospace', fontWeight: 700 }}
                  />
                </div>
                <div>
                  <label style={{ fontSize: '11px', fontWeight: 700 }}>Discussion Notes</label>
                  <textarea
                    rows={2}
                    className="form-control"
                    value={callNotes}
                    onChange={(e) => setCallNotes(e.target.value)}
                    placeholder="Parent requested boarding school options under ₹5L..."
                  />
                </div>
                <div>
                  <label style={{ fontSize: '11px', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                    <CrmIcon name="globe" size={12} /> Paste Call Recording Link (3rd-Party App / Drive Link — Optional)
                  </label>
                  <input
                    type="url"
                    className="form-control"
                    value={callRecordingLink}
                    onChange={(e) => setCallRecordingLink(e.target.value)}
                    placeholder="https://drive.google.com/... or recording URL"
                  />
                </div>
                <div>
                  <label style={{ fontSize: '11px', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                    <CrmIcon name="upload" size={12} /> Or Upload Call Recording File (Optional)
                  </label>
                  <input
                    type="file"
                    accept="audio/*,.mp3,.m4a,.wav,.aac,.ogg,.amr"
                    className="form-control"
                    style={{ fontSize: '11.5px', padding: '5px' }}
                    onChange={(e) => setCallRecordingFile(e.target.files?.[0] || null)}
                  />
                </div>
                <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end', marginTop: '6px' }}>
                  <button
                    type="button"
                    className="btn btn-sm btn-outline"
                    onClick={() => setShowCallModal(false)}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingCall || recordedCallSeconds < 30}
                    className="btn btn-sm btn-primary"
                    style={recordedCallSeconds < 30 ? { opacity: 0.55, cursor: 'not-allowed' } : undefined}
                  >
                    {savingCall ? 'Saving...' : recordedCallSeconds < 30 ? 'Talk ≥ 30s to Save' : 'Save Call to History'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* Responsive Send / Resend WhatsApp Message Modal */}
        {showWhatsAppModal && (() => {
          const activeModalSchools = waSelectedSchools.length > 0 ? waSelectedSchools : getActiveSchoolsForWhatsApp();
          const hasSentWhatsAppBefore =
            historyTimeline.some((t: any) => t.type === 'whatsapp') || Number(lead.whatsappSentCount || 0) > 0;
          const waSearchTokens = waSchoolSearch.trim().toLowerCase().split(/\s+/).filter(Boolean);
          const isSchoolTieUp = (sc: any) => {
            if (typeof sc?.isPartner === 'boolean') return sc.isPartner;
            const found = masterSchoolsList.find(
              (m: any) =>
                (sc?.id && (m.id === sc.id || m._id === sc.id)) ||
                (sc?.name && String(m.name || '').trim().toLowerCase() === String(sc.name).trim().toLowerCase()),
            );
            return Boolean(found?.isPartner);
          };

          const availableSchoolsToAdd = (masterSchoolsList.length > 0 ? masterSchoolsList : suggestedSchools)
            .filter((s: any) => {
              const sc = s.school || s;
              const scId = sc.id || sc._id || sc.name;
              const alreadyAdded = activeModalSchools.some((item: any) => {
                const ex = item.school || item;
                return (ex.id || ex._id || ex.name) === scId;
              });
              if (alreadyAdded) return false;
              const tieUp = isSchoolTieUp(sc);
              if (waPartnerFilter === 'PARTNER' && !tieUp) return false;
              if (waPartnerFilter === 'NON_PARTNER' && tieUp) return false;
              if (waStateFilter === 'LEAD_AREA') {
                if (!matchesLeadAreaEffective(sc)) return false;
              } else if (waStateFilter !== 'ALL' && String(sc.state || '').trim().toLowerCase() !== waStateFilter.toLowerCase()) {
                return false;
              }
              if (waSearchTokens.length === 0) return true;
              const hay = `${sc.name || ''} ${sc.city || ''} ${sc.state || ''} ${sc.board || ''} ${sc.gender || sc.genderType || ''} ${sc.schoolCode || ''} ${sc.classes || ''}`.toLowerCase();
              return waSearchTokens.every((t) => hay.includes(t));
            })
            .sort((a: any, b: any) => {
              const bmDiff = (matchesLeadBoard(b.school || b) ? 1 : 0) - (matchesLeadBoard(a.school || a) ? 1 : 0);
              if (bmDiff !== 0) return bmDiff;
              const ap = isSchoolTieUp(a.school || a) ? 1 : 0;
              const bp = isSchoolTieUp(b.school || b) ? 1 : 0;
              return bp - ap;
            });

          const parentDisplayPhone =
            lead.parentPhone || lead.fatherPhone || lead.whatsappNumber || lead.mobile || 'No Phone';

          return (
          <div
            className="modal-overlay wa-modal-overlay"
            style={{
              zIndex: 2300,
              backgroundColor: 'rgba(15, 23, 42, 0.7)',
              backdropFilter: 'blur(4px)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '16px',
            }}
            onClick={() => setShowWhatsAppModal(false)}
          >
            <div
              className="modal-content wa-modal-content"
              style={{
                maxWidth: '720px',
                width: '95vw',
                maxHeight: '94vh',
                display: 'flex',
                flexDirection: 'column',
                overflow: 'hidden',
                backgroundColor: '#FFFFFF',
                borderRadius: '18px',
                padding: '0',
                border: '1px solid #E2E8F0',
                boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.3)',
              }}
              onClick={(e) => e.stopPropagation()}
            >
              {/* Clean Header Matching Image 2 */}
              <div className="wa-modal-header">
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px', minWidth: 0 }}>
                  <div
                    style={{
                      width: '42px',
                      height: '42px',
                      borderRadius: '50%',
                      backgroundColor: '#25D366',
                      color: '#FFFFFF',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0,
                      boxShadow: '0 3px 8px rgba(37, 211, 102, 0.3)',
                    }}
                  >
                    <CrmIcon name="whatsapp" size={22} color="#FFFFFF" />
                  </div>
                  <div style={{ minWidth: 0 }}>
                    <h3 style={{ margin: 0, fontSize: '19px', fontWeight: 800, color: '#0F172A', lineHeight: 1.2 }}>
                      {hasSentWhatsAppBefore ? 'Resend WhatsApp Message' : 'Send WhatsApp Message'}
                    </h3>
                    <div style={{ fontSize: '12.5px', color: '#475569', fontWeight: 500, marginTop: '2px' }}>
                      {hasSentWhatsAppBefore
                        ? 'Add schools and resend in your preferred language'
                        : 'Add schools and send in your preferred language'}
                    </div>
                  </div>
                </div>

                {/* Clean Close Button */}
                <button
                  type="button"
                  onClick={() => setShowWhatsAppModal(false)}
                  aria-label="Close WhatsApp modal"
                  style={{
                    width: '34px',
                    height: '34px',
                    borderRadius: '8px',
                    border: 'none',
                    backgroundColor: 'transparent',
                    fontSize: '20px',
                    color: '#334155',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0,
                    transition: 'background-color 0.15s ease',
                  }}
                  onMouseOver={(e) => (e.currentTarget.style.backgroundColor = '#F1F5F9')}
                  onMouseOut={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
                >
                  <CrmIcon name="x" size={16} />
                </button>
              </div>

              {/* Scrollable Clean Body */}
              <div className="wa-modal-body">
                <div className="wa-modal-card">
                  {/* 1. Schools in Message Box (Soft Blue-Tinted Card Matching Image 2) */}
                  <div
                    style={{
                      backgroundColor: '#F4F8FF',
                      border: '1px solid #D6E4FF',
                      borderRadius: '14px',
                      padding: '12px 14px',
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        flexWrap: 'wrap',
                        gap: '8px',
                        marginBottom: '10px',
                      }}
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '7px', flexWrap: 'wrap', fontSize: '14px', fontWeight: 800, color: '#0F172A' }}>
                        <CrmIcon name="school" size={17} color="#1D4ED8" /> Schools in Message ({activeModalSchools.length})
                        <span
                          style={{
                            fontSize: '10.5px',
                            fontWeight: 700,
                            padding: '2px 8px',
                            borderRadius: '999px',
                            background: activeModalSchools.length >= 3 ? '#DCFCE7' : '#DBEAFE',
                            color: activeModalSchools.length >= 3 ? '#15803D' : '#1D4ED8',
                          }}
                        >
                          {activeModalSchools.length >= 3
                            ? `${activeModalSchools.length} Schools Ready (2 Auto + Manual)`
                            : '2 Auto Selected — Add 1 Manual for Total 3'}
                        </span>
                      </span>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                        <span style={{ fontSize: '12px', color: '#1E3A8A', fontWeight: 700, background: '#E0E7FF', padding: '2px 8px', borderRadius: '6px' }}>
                          Board: {leadAllowedBoards.length > 0 ? leadAllowedBoards.join(', ') : 'Any'}
                        </span>
                        <span style={{ fontSize: '12.5px', color: '#1D4ED8', fontWeight: 700 }}>
                          Budget: {lead.annualBudget || lead.budget_range || '₹4L – ₹5L'}
                        </span>
                        <button
                          type="button"
                          onClick={() => setShowWaAddSchool(!showWaAddSchool)}
                          style={{
                            backgroundColor: showWaAddSchool ? '#1D4ED8' : '#FFFFFF',
                            color: showWaAddSchool ? '#FFFFFF' : '#1D4ED8',
                            border: '1.5px solid #2563EB',
                            borderRadius: '20px',
                            padding: '4px 14px',
                            fontSize: '12px',
                            fontWeight: 700,
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '5px',
                          }}
                        >
                          {showWaAddSchool ? <><CrmIcon name="x" size={12} /> Close Picker</> : <><CrmIcon name="plus" size={12} /> Add School</>}
                        </button>
                      </div>
                    </div>

                    {/* Expandable School Picker inside WhatsApp Modal (ALL Document Schools) */}
                    {showWaAddSchool && (
                      <div
                        style={{
                          backgroundColor: '#FFFFFF',
                          border: '1px solid #BFDBFE',
                          borderRadius: '10px',
                          padding: '10px',
                          marginBottom: '10px',
                        }}
                      >
                        {/* Board Lock Banner + Quick Edit Lead Board Button */}
                        {leadAllowedBoards.length > 0 && (
                          <div
                            style={{
                              display: 'flex',
                              justifyContent: 'space-between',
                              alignItems: 'center',
                              flexWrap: 'wrap',
                              gap: '6px',
                              marginBottom: '8px',
                              padding: '6px 10px',
                              borderRadius: '7px',
                              backgroundColor: '#EFF6FF',
                              border: '1px solid #BFDBFE',
                              fontSize: '11.5px',
                              color: '#1E3A8A',
                            }}
                          >
                            <span>
                              Lead Board: <strong>{leadAllowedBoards.join(', ')}</strong> — To add another board&apos;s school, update Lead Form first.
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                setShowWhatsAppModal(false);
                                setShowFullEditModal(true);
                              }}
                              style={{
                                fontSize: '11px',
                                fontWeight: 700,
                                color: '#FFFFFF',
                                backgroundColor: '#2563EB',
                                border: 'none',
                                borderRadius: '5px',
                                padding: '3px 9px',
                                cursor: 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px',
                              }}
                            >
                              <CrmIcon name="edit" size={11} color="#FFFFFF" /> Edit Lead Board
                            </button>
                          </div>
                        )}
                        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: '6px' }}>
                          <input
                            type="text"
                            className="form-control form-control-sm"
                            placeholder={`Search all ${masterSchoolsList.length} schools (name, city, state, board)...`}
                            value={waSchoolSearch}
                            onChange={(e) => setWaSchoolSearch(e.target.value)}
                            style={{
                              flex: '1 1 180px',
                              fontSize: '12px',
                              borderRadius: '8px',
                              borderColor: '#93C5FD',
                            }}
                          />
                          {/* Contained Custom State Dropdown inside WhatsApp Modal (Never Overflows) */}
                          <div ref={waStateDropdownRef} style={{ position: 'relative', flex: '0 1 175px', minWidth: '150px' }}>
                            <button
                              type="button"
                              className="form-control form-control-sm"
                              onClick={() => setWaStateDropdownOpen((o) => !o)}
                              style={{
                                width: '100%',
                                fontSize: '11.5px',
                                borderRadius: '8px',
                                borderColor: '#93C5FD',
                                fontWeight: 600,
                                background: '#FFFFFF',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                gap: '5px',
                                cursor: 'pointer',
                                textAlign: 'left',
                              }}
                            >
                              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {waStateFilter === 'LEAD_AREA' && leadPreferredAreaRaw
                                  ? `Lead Area (${leadAreaSchoolsCount})`
                                  : waStateFilter === 'ALL'
                                    ? `All States (${masterSchoolsList.length})`
                                    : waStateFilter}
                              </span>
                              <span style={{ fontSize: '9px', color: '#64748B', flexShrink: 0 }}>▼</span>
                            </button>
                            {waStateDropdownOpen && (
                              <div
                                style={{
                                  position: 'absolute',
                                  top: 'calc(100% + 4px)',
                                  left: 0,
                                  width: '100%',
                                  minWidth: '190px',
                                  maxWidth: '240px',
                                  maxHeight: '210px',
                                  overflowY: 'auto',
                                  background: '#FFFFFF',
                                  border: '1px solid #CBD5E1',
                                  borderRadius: '10px',
                                  boxShadow: '0 10px 25px rgba(15, 23, 42, 0.16)',
                                  zIndex: 90,
                                }}
                              >
                                {leadPreferredAreaRaw && (
                                  <div
                                    onMouseDown={(ev) => {
                                      ev.preventDefault();
                                      setWaStateFilter('LEAD_AREA');
                                      setWaStateDropdownOpen(false);
                                    }}
                                    style={{
                                      padding: '7px 10px',
                                      fontSize: '11.5px',
                                      cursor: 'pointer',
                                      background: waStateFilter === 'LEAD_AREA' ? '#EFF6FF' : '#FFFFFF',
                                      color: waStateFilter === 'LEAD_AREA' ? '#1D4ED8' : '#1E293B',
                                      fontWeight: waStateFilter === 'LEAD_AREA' ? 700 : 600,
                                      borderBottom: '1px solid #F1F5F9',
                                      wordBreak: 'break-word',
                                    }}
                                  >
                                    Lead Area: {leadPreferredAreaRaw.length > 30 ? `${leadPreferredAreaRaw.slice(0, 30)}...` : leadPreferredAreaRaw} ({leadAreaSchoolsCount})
                                  </div>
                                )}
                                <div
                                  onMouseDown={(ev) => {
                                    ev.preventDefault();
                                    setWaStateFilter('ALL');
                                    setWaStateDropdownOpen(false);
                                  }}
                                  style={{
                                    padding: '7px 10px',
                                    fontSize: '11.5px',
                                    cursor: 'pointer',
                                    background: waStateFilter === 'ALL' ? '#EFF6FF' : '#FFFFFF',
                                    color: waStateFilter === 'ALL' ? '#1D4ED8' : '#1E293B',
                                    fontWeight: waStateFilter === 'ALL' ? 700 : 500,
                                    borderBottom: '1px solid #F1F5F9',
                                  }}
                                >
                                  All States ({masterSchoolsList.length})
                                </div>
                                {allSchoolStates.map((st) => {
                                  const active = waStateFilter === st;
                                  return (
                                    <div
                                      key={st}
                                      onMouseDown={(ev) => {
                                        ev.preventDefault();
                                        setWaStateFilter(st);
                                        setWaStateDropdownOpen(false);
                                      }}
                                      style={{
                                        padding: '7px 10px',
                                        fontSize: '11.5px',
                                        cursor: 'pointer',
                                        background: active ? '#EFF6FF' : '#FFFFFF',
                                        color: active ? '#1D4ED8' : '#1E293B',
                                        fontWeight: active ? 700 : 500,
                                        borderBottom: '1px solid #F1F5F9',
                                      }}
                                    >
                                      {st}
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                          <select
                            className="form-control form-control-sm"
                            value={waPartnerFilter}
                            onChange={(e) => setWaPartnerFilter(e.target.value as 'ALL' | 'PARTNER' | 'NON_PARTNER')}
                            style={{
                              flex: '0 1 165px',
                              fontSize: '11.5px',
                              borderRadius: '8px',
                              borderColor: '#93C5FD',
                              fontWeight: 700,
                            }}
                          >
                            <option value="ALL">All (Tie-up &amp; Non-Tie-up)</option>
                            <option value="PARTNER">Partner / Tie-up Only</option>
                            <option value="NON_PARTNER">Non-Tie-up Only</option>
                          </select>
                        </div>
                        <div style={{ fontSize: '11px', color: '#1D4ED8', fontWeight: 700, marginBottom: '6px' }}>
                          Showing all {availableSchoolsToAdd.length} matching schools (from {masterSchoolsList.length} total)
                        </div>
                        <div
                          style={{
                            maxHeight: '200px',
                            overflowY: 'auto',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: '5px',
                          }}
                        >
                          {availableSchoolsToAdd.length === 0 ? (
                            <div style={{ fontSize: '11.5px', color: '#64748B', padding: '6px', textAlign: 'center' }}>
                              No matching schools found to add.
                            </div>
                          ) : (
                            availableSchoolsToAdd.map((s: any, i: number) => {
                              const sc = s.school || s;
                              const isTieUp = isSchoolTieUp(sc);
                              const boardOk = matchesLeadBoard(sc);
                              return (
                                <button
                                  key={sc.id || i}
                                  type="button"
                                  onClick={() => {
                                    if (!guardBoardBeforeAdd(sc, true)) return;
                                    handleAddSchoolInWaModal(sc);
                                  }}
                                  style={{
                                    display: 'flex',
                                    justifyContent: 'space-between',
                                    alignItems: 'center',
                                    flexWrap: 'wrap',
                                    gap: '8px',
                                    width: '100%',
                                    textAlign: 'left',
                                    padding: '6px 10px',
                                    borderRadius: '8px',
                                    border: !boardOk ? '1px solid #FDE68A' : isTieUp ? '1px solid #A7F3D0' : '1px solid #E2E8F0',
                                    backgroundColor: !boardOk ? '#FFFBEB' : isTieUp ? '#F0FDF4' : '#F8FAFC',
                                    cursor: 'pointer',
                                    fontSize: '12px',
                                  }}
                                >
                                  <span style={{ color: '#0F172A', fontWeight: 700, minWidth: 0, flex: 1, wordBreak: 'break-word' }}>
                                    {sc.name}{' '}
                                    <span style={{ fontWeight: 500, color: '#64748B', fontSize: '11px', display: 'block' }}>
                                      {sc.city || 'India'}{sc.state ? `, ${sc.state}` : ''} • {sc.board || 'CBSE'} • {formatSchoolFee(sc)}
                                    </span>
                                  </span>
                                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
                                    <span
                                      style={{
                                        fontSize: '10.5px',
                                        fontWeight: 800,
                                        padding: '3px 8px',
                                        borderRadius: '999px',
                                        backgroundColor: isTieUp ? '#DCFCE7' : '#F1F5F9',
                                        color: isTieUp ? '#15803D' : '#64748B',
                                        border: isTieUp ? '1px solid #86EFAC' : '1px solid #CBD5E1',
                                        whiteSpace: 'nowrap',
                                      }}
                                    >
                                      {isTieUp ? 'Partner / Tie-up' : 'Non-Tie-up'}
                                    </span>
                                    <span
                                      style={{
                                        color: boardOk ? '#1D4ED8' : '#92400E',
                                        fontWeight: 800,
                                        fontSize: '11px',
                                        flexShrink: 0,
                                        backgroundColor: boardOk ? '#DBEAFE' : '#FEF3C7',
                                        border: boardOk ? 'none' : '1px solid #FCD34D',
                                        padding: '3px 9px',
                                        borderRadius: '6px',
                                      }}
                                    >
                                      {boardOk ? '+ Add' : `Different Board: ${sc.board || 'Other'}`}
                                    </span>
                                  </span>
                                </button>
                              );
                            })
                          )}
                        </div>
                      </div>
                    )}

                    {/* Selected School Chips with Solid Blue Number Badges */}
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                      {activeModalSchools.length === 0 ? (
                        <span style={{ fontSize: '12px', color: '#64748B' }}>
                          No schools selected yet — click <strong>+ Add School</strong> above to include schools.
                        </span>
                      ) : (
                        activeModalSchools.map((s: any, idx: number) => {
                          const sc = s.school || s;
                          const isTieUp = isSchoolTieUp(sc);
                          return (
                            <span
                              key={sc.id || idx}
                              style={{
                                backgroundColor: '#FFFFFF',
                                border: isTieUp ? '1px solid #86EFAC' : '1px solid #CBD5E1',
                                borderRadius: '10px',
                                padding: '5px 10px',
                                fontSize: '12px',
                                fontWeight: 700,
                                color: '#0F172A',
                                display: 'inline-flex',
                                alignItems: 'center',
                                flexWrap: 'wrap',
                                gap: '6px',
                                boxShadow: '0 1px 2px rgba(15, 23, 42, 0.04)',
                                maxWidth: '100%',
                              }}
                            >
                              <span
                                style={{
                                  width: '20px',
                                  height: '20px',
                                  borderRadius: '50%',
                                  backgroundColor: '#1D4ED8',
                                  color: '#FFFFFF',
                                  fontSize: '11px',
                                  fontWeight: 800,
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  flexShrink: 0,
                                }}
                              >
                                {idx + 1}
                              </span>
                              <span style={{ wordBreak: 'break-word' }}>{sc.name}</span>
                              <span
                                style={{
                                  fontSize: '10px',
                                  fontWeight: 800,
                                  padding: '2px 7px',
                                  borderRadius: '999px',
                                  backgroundColor: matchesLeadBoard(sc) ? '#EFF6FF' : '#FEF3C7',
                                  color: matchesLeadBoard(sc) ? '#1D4ED8' : '#92400E',
                                  border: matchesLeadBoard(sc) ? '1px solid #BFDBFE' : '1px solid #FCD34D',
                                  flexShrink: 0,
                                }}
                              >
                                {sc.board || 'CBSE'}
                              </span>
                              <span style={{ color: '#2563EB', fontSize: '11.5px', fontWeight: 600, flexShrink: 0 }}>
                                ({formatSchoolFee(sc)})
                              </span>
                              <span
                                style={{
                                  fontSize: '10px',
                                  fontWeight: 800,
                                  padding: '2px 7px',
                                  borderRadius: '999px',
                                  backgroundColor: isTieUp ? '#DCFCE7' : '#F1F5F9',
                                  color: isTieUp ? '#15803D' : '#64748B',
                                  border: isTieUp ? '1px solid #86EFAC' : '1px solid #CBD5E1',
                                  flexShrink: 0,
                                }}
                              >
                                {isTieUp ? 'Tie-up' : 'Non-Tie-up'}
                              </span>
                              {activeModalSchools.length > 1 && (
                                <button
                                  type="button"
                                  onClick={() => handleRemoveSchoolInWaModal(sc)}
                                  title="Remove from message"
                                  style={{
                                    background: '#FEE2E2',
                                    color: '#DC2626',
                                    border: 'none',
                                    borderRadius: '6px',
                                    width: '20px',
                                    height: '20px',
                                    fontSize: '12px',
                                    fontWeight: 800,
                                    cursor: 'pointer',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    marginLeft: '2px',
                                    flexShrink: 0,
                                  }}
                                >
                                  ×
                                </button>
                              )}
                            </span>
                          );
                        })
                      )}
                    </div>
                  </div>

                  {/* 2. Select Language Box (Clean Card Matching Image 2) */}
                  <div
                    style={{
                      backgroundColor: '#F8FAFC',
                      border: '1px solid #E2E8F0',
                      borderRadius: '14px',
                      padding: '12px 14px',
                    }}
                  >
                    <label style={{ fontSize: '12.5px', fontWeight: 700, color: '#0F172A', display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '8px' }}>
                      <CrmIcon name="globe" size={15} color="#1E3A8A" /> Select Language:
                    </label>
                    <div className="wa-modal-lang-row">
                      <select
                        className="form-control form-control-sm"
                        style={{
                          flex: 1,
                          minWidth: '180px',
                          borderRadius: '10px',
                          fontWeight: 600,
                          fontSize: '13.5px',
                          padding: '8px 12px',
                          borderColor: '#CBD5E1',
                          backgroundColor: '#FFFFFF',
                        }}
                        value={selectedLanguage}
                        onChange={(e) => handleLanguageChange(e.target.value)}
                      >
                        <option value="en">English (English)</option>
                        <option value="hi">Hindi (हिंदी)</option>
                        <option value="gu">Gujarati (ગુજરાતી)</option>
                        <option value="mr">Marathi (मराठी)</option>
                        <option value="bn">Bengali (বাংলা)</option>
                        <option value="pa">Punjabi (ਪੰਜਾਬੀ)</option>
                        <option value="te">Telugu (తెలుగు)</option>
                        <option value="ta">Tamil (தமிழ்)</option>
                      </select>

                      <button
                        type="button"
                        onClick={() => handleLanguageChange(selectedLanguage)}
                        style={{
                          backgroundColor: '#1D4ED8',
                          color: '#FFFFFF',
                          border: 'none',
                          borderRadius: '10px',
                          padding: '9px 18px',
                          fontSize: '13px',
                          fontWeight: 700,
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '6px',
                          boxShadow: '0 2px 6px rgba(29, 78, 216, 0.25)',
                          flexShrink: 0,
                        }}
                      >
                        文A Translate
                      </button>
                    </div>
                  </div>

                  {/* 3. Message Ready Status & Edit/Copy Row */}
                  <div>
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        flexWrap: 'wrap',
                        gap: '8px',
                        marginBottom: '8px',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <span
                          style={{
                            backgroundColor: '#DCFCE7',
                            color: '#15803D',
                            fontSize: '12px',
                            fontWeight: 700,
                            padding: '4px 12px',
                            borderRadius: '20px',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '5px',
                          }}
                        >
                          <CrmIcon name="check-circle" size={14} color="#16A34A" /> Message Ready
                        </span>
                        <span style={{ fontSize: '12.5px', color: '#475569', fontWeight: 600 }}>
                          ({selectedLanguage.toUpperCase()})
                        </span>
                      </div>

                      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          onClick={() => setIsEditingTranslated(!isEditingTranslated)}
                          style={{
                            background: '#FFFFFF',
                            border: '1px solid #93C5FD',
                            borderRadius: '10px',
                            padding: '5px 12px',
                            color: '#1D4ED8',
                            fontSize: '12px',
                            fontWeight: 700,
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '5px',
                          }}
                        >
                          <CrmIcon name={isEditingTranslated ? 'eye' : 'edit'} size={13} color="#1D4ED8" />{' '}
                          {isEditingTranslated ? 'Preview' : 'Edit Message'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleCopyText(getFinalMessageToSend())}
                          style={{
                            backgroundColor: '#FFFFFF',
                            border: '1px solid #CBD5E1',
                            borderRadius: '10px',
                            padding: '5px 12px',
                            fontSize: '12px',
                            fontWeight: 600,
                            color: '#334155',
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '5px',
                          }}
                        >
                          <CrmIcon name="copy" size={13} /> Copy
                        </button>
                      </div>
                    </div>

                    {/* Message Preview / Editor Card */}
                    <div
                      style={{
                        backgroundColor: '#F0FDF4',
                        border: '1px solid #BBF7D0',
                        borderLeft: '4px solid #16A34A',
                        borderRadius: '12px',
                        padding: '12px 14px',
                      }}
                    >
                      {isEditingTranslated ? (
                        <textarea
                          rows={6}
                          className="form-control"
                          style={{
                            backgroundColor: '#FFFFFF',
                            borderColor: '#86EFAC',
                            color: '#0F172A',
                            fontSize: '12.5px',
                            lineHeight: '1.55',
                            borderRadius: '8px',
                            padding: '10px',
                          }}
                          value={translatedWaMessage}
                          onChange={(e) => setTranslatedWaMessage(e.target.value)}
                        />
                      ) : (
                        <div
                          style={{
                            maxHeight: '155px',
                            overflowY: 'auto',
                            fontSize: '12.5px',
                            lineHeight: '1.6',
                            color: '#0F172A',
                            whiteSpace: 'pre-line',
                            wordBreak: 'break-word',
                            fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
                          }}
                        >
                          {translatedWaMessage || generateTranslatedMessage(selectedLanguage, activeModalSchools)}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {/* Sticky Bottom Action Buttons Row (Matching Image 2) */}
              <div className="wa-modal-footer">
                <div
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    fontSize: '12.5px',
                    color: '#334155',
                    backgroundColor: '#F8FAFC',
                    border: '1px solid #E2E8F0',
                    borderRadius: '10px',
                    padding: '7px 12px',
                  }}
                >
                  <CrmIcon name="phone" size={14} color="#475569" />
                  <span>Parent Phone:</span>
                  <strong style={{ color: '#0F172A' }}>{parentDisplayPhone}</strong>
                </div>

                <div className="wa-modal-actions">
                  <button
                    type="button"
                    onClick={() => handleCopyText(getFinalMessageToSend())}
                    style={{
                      backgroundColor: '#FFFFFF',
                      border: '1px solid #CBD5E1',
                      color: '#334155',
                      borderRadius: '10px',
                      padding: '8px 14px',
                      fontSize: '12.5px',
                      fontWeight: 700,
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px',
                    }}
                  >
                    {copiedSuccess ? <><CrmIcon name="check-circle" size={14} color="#16A34A" /> Copied!</> : <><CrmIcon name="copy" size={14} /> Copy</>}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      const cleanPhone = String(parentDisplayPhone).replace(/\D/g, '').slice(-10);
                      if (cleanPhone.length !== 10) {
                        onShowToast('Parent mobile number not found.', 'danger');
                        return;
                      }
                      window.open(`sms:+91${cleanPhone}?body=${encodeURIComponent(getFinalMessageToSend())}`, '_self');
                    }}
                    title="If parent is not on WhatsApp, send via SMS"
                    style={{
                      backgroundColor: '#FFFFFF',
                      border: '1px solid #93C5FD',
                      color: '#1D4ED8',
                      borderRadius: '10px',
                      padding: '8px 14px',
                      fontSize: '12.5px',
                      fontWeight: 700,
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px',
                    }}
                  >
                    <CrmIcon name="message" size={14} color="#1D4ED8" /> SMS
                  </button>

                  <button
                    type="button"
                    className="wa-btn-primary"
                    onClick={handleOpenWhatsAppDirect}
                    style={{
                      backgroundColor: '#16A34A',
                      color: '#FFFFFF',
                      border: 'none',
                      borderRadius: '10px',
                      padding: '9px 18px',
                      fontSize: '13px',
                      fontWeight: 800,
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                      boxShadow: '0 3px 8px rgba(22, 163, 74, 0.28)',
                      transition: 'all 0.15s ease',
                    }}
                    onMouseOver={(e) => (e.currentTarget.style.backgroundColor = '#15803D')}
                    onMouseOut={(e) => (e.currentTarget.style.backgroundColor = '#16A34A')}
                  >
                    <CrmIcon name="whatsapp" size={16} color="#FFFFFF" />{' '}
                    {hasSentWhatsAppBefore ? 'Resend on WhatsApp' : 'Send on WhatsApp'}
                  </button>

                  <button
                    type="button"
                    disabled={isSendingWa}
                    onClick={handleConfirmWhatsAppSent}
                    style={{
                      backgroundColor: '#166534',
                      color: '#FFFFFF',
                      border: 'none',
                      borderRadius: '10px',
                      padding: '9px 16px',
                      fontSize: '12.5px',
                      fontWeight: 700,
                      cursor: isSendingWa ? 'not-allowed' : 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                      boxShadow: '0 2px 6px rgba(22, 101, 52, 0.25)',
                    }}
                  >
                    <CrmIcon name="check-circle" size={14} color="#FFFFFF" /> {isSendingWa ? 'Saving...' : 'Confirm Send'}
                  </button>
                </div>
              </div>
            </div>
          </div>
          );
        })()}

        {/* 4. Complete School Dossier & WhatsApp Prospectus Modal */}
        {showDossierModal && selectedDossierSchool && (
          <div
            style={{
              position: 'fixed',
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              backgroundColor: 'rgba(15, 23, 42, 0.75)',
              backdropFilter: 'blur(5px)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              zIndex: 1200,
              padding: '16px',
            }}
            onClick={() => setShowDossierModal(false)}
          >
            <div
              style={{
                backgroundColor: '#F8FAFC',
                borderRadius: '20px',
                width: '100%',
                maxWidth: '1060px',
                maxHeight: '92vh',
                overflowY: 'auto',
                boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.35)',
                border: '1px solid #CBD5E1',
                display: 'flex',
                flexDirection: 'column',
              }}
              onClick={(e) => e.stopPropagation()}
            >
              {/* Modal Header */}
              <div
                style={{
                  padding: '18px 24px',
                  backgroundColor: '#FFFFFF',
                  borderBottom: '1px solid #E2E8F0',
                  borderTopLeftRadius: '20px',
                  borderTopRightRadius: '20px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                  <div
                    style={{
                      width: '44px',
                      height: '44px',
                      borderRadius: '12px',
                      backgroundColor: '#EFF6FF',
                      border: '1.5px solid #BFDBFE',
                      color: '#1D4ED8',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: '22px',
                    }}
                  >
                    <CrmIcon name="book-open" size={20} color="#1D4ED8" />
                  </div>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      <h3 style={{ margin: 0, fontSize: '18px', fontWeight: 800, color: '#0F172A' }}>
                        {selectedDossierSchool.name} – Full School Dossier &amp; Prospectus
                      </h3>
                      <span
                        style={{
                          backgroundColor: '#DCFCE7',
                          color: '#15803D',
                          fontSize: '11px',
                          fontWeight: 700,
                          padding: '3px 8px',
                          borderRadius: '12px',
                          border: '1px solid #86EFAC',
                        }}
                      >
                        <CrmIcon name="check-circle" size={13} color="#16A34A" /> Ready for WhatsApp
                      </span>
                    </div>
                    <div style={{ fontSize: '12px', color: '#64748B', marginTop: '2px' }}>
                      Student: <strong style={{ color: '#0F172A' }}>{lead.studentName || 'Student'}</strong> (Class {lead.admissionClass || '6'} – {lead.board || 'CBSE'}) &bull; Parent: <strong style={{ color: '#0F172A' }}>{lead.fatherName || lead.parentName || 'Parent'}</strong> &bull; Mobile: <strong style={{ color: '#059669' }}>{lead.fatherPhone || lead.mobile || 'N/A'}</strong>
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setShowDossierModal(false)}
                  style={{
                    width: '32px',
                    height: '32px',
                    borderRadius: '8px',
                    border: '1px solid #E2E8F0',
                    backgroundColor: '#F1F5F9',
                    fontSize: '16px',
                    color: '#64748B',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <CrmIcon name="x" size={16} />
                </button>
              </div>

              {/* Quick Highlights Strip */}
              <div
                style={{
                  backgroundColor: '#FFFFFF',
                  borderBottom: '1px solid #E2E8F0',
                  padding: '10px 24px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '12px',
                  flexWrap: 'wrap',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', backgroundColor: '#F0FDF4', padding: '4px 10px', borderRadius: '6px', border: '1px solid #BBF7D0', fontSize: '11.5px', color: '#166534', fontWeight: 700 }}>
                  <CrmIcon name="map-pin" size={13} />
                  <span>Campus:</span>
                  <span>{selectedDossierSchool.details?.campus_size || selectedDossierSchool.campus_size || (selectedDossierSchool.name?.toLowerCase().includes('kasiga') ? '35 Acres' : '25+ Acres Green Campus')}</span>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', backgroundColor: '#FEF3C7', padding: '4px 10px', borderRadius: '6px', border: '1px solid #FDE68A', fontSize: '11.5px', color: '#92400E', fontWeight: 700 }}>
                  <CrmIcon name="award" size={13} />
                  <span>Ranking:</span>
                  <span>State #{selectedDossierSchool.rank || (selectedDossierSchool.name?.toLowerCase().includes('kasiga') ? 6 : 8)} &bull; {selectedDossierSchool.name?.toLowerCase().includes('kasiga') ? 'Top 15 All-India' : 'Top 25 National'}</span>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', backgroundColor: '#EFF6FF', padding: '4px 10px', borderRadius: '6px', border: '1px solid #BFDBFE', fontSize: '11.5px', color: '#1D4ED8', fontWeight: 700 }}>
                  <CrmIcon name="rupee" size={13} />
                  <span>Annual Fee:</span>
                  <span>{formatSchoolFee(selectedDossierSchool)}</span>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', backgroundColor: '#FDF4FF', padding: '4px 10px', borderRadius: '6px', border: '1px solid #F5D0FE', fontSize: '11.5px', color: '#86198F', fontWeight: 700 }}>
                  <CrmIcon name="building" size={13} />
                  <span>Food &amp; Mess:</span>
                  <span>Pure Veg &amp; Non-Veg (Separate Mess)</span>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', backgroundColor: '#F1F5F9', padding: '4px 10px', borderRadius: '6px', border: '1px solid #CBD5E1', fontSize: '11.5px', color: '#334155', fontWeight: 700 }}>
                  <CrmIcon name="activity" size={13} />
                  <span>Sports &amp; Hostels:</span>
                  <span>Olympic Pool, AC Hostels, 5:1 Ratio, 24/7 Doctor</span>
                </div>
              </div>

              {/* Modal Body: Two Columns */}
              <div
                className="lead-submodal-split"
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'minmax(330px, 420px) 1fr',
                  gap: '20px',
                  padding: '20px 24px',
                }}
              >
                {/* LEFT COLUMN: WhatsApp Phone Mockup */}
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                  <div
                    style={{
                      fontSize: '11px',
                      fontWeight: 700,
                      color: '#475569',
                      marginBottom: '8px',
                      textTransform: 'uppercase',
                      letterSpacing: '0.05em',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '6px',
                    }}
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                      <CrmIcon name="smartphone" size={13} color="#16A34A" /> Live WhatsApp Preview
                    </span>
                    <span style={{ fontSize: '10px', color: '#16A34A' }}>● Exact Parent View</span>
                  </div>

                  {/* Phone Casing */}
                  <div
                    style={{
                      width: '100%',
                      maxWidth: '410px',
                      backgroundColor: '#1E293B',
                      borderRadius: '34px',
                      padding: '10px',
                      boxShadow: '0 20px 40px -10px rgba(0,0,0,0.35), inset 0 0 0 2px #334155',
                    }}
                  >
                    <div
                      style={{
                        backgroundColor: '#EFEAE2',
                        borderRadius: '26px',
                        overflow: 'hidden',
                        display: 'flex',
                        flexDirection: 'column',
                        minHeight: '520px',
                        maxHeight: '600px',
                        border: '1px solid #0F172A',
                      }}
                    >
                      {/* WhatsApp Header */}
                      <div
                        style={{
                          backgroundColor: '#008069',
                          color: '#FFFFFF',
                          padding: '8px 14px',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '10px',
                        }}
                      >
                        <div
                          style={{
                            width: '32px',
                            height: '32px',
                            borderRadius: '50%',
                            backgroundColor: '#FFFFFF',
                            color: '#008069',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            fontWeight: 800,
                            fontSize: '14px',
                          }}
                        >
                          <CrmIcon name="user" size={15} color="#008069" />
                        </div>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontSize: '13px', fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                            {lead.fatherName || lead.parentName || 'Parent'}
                          </div>
                          <div style={{ fontSize: '10.5px', color: '#A7F3D0' }}>
                            online &bull; {lead.fatherPhone || lead.mobile || '+91 7249417658'}
                          </div>
                        </div>
                      </div>

                      {/* WhatsApp Chat Area */}
                      <div
                        style={{
                          flex: 1,
                          padding: '14px 10px',
                          overflowY: 'auto',
                          backgroundImage: 'radial-gradient(#CBD5E1 0.75px, transparent 0.75px)',
                          backgroundSize: '12px 12px',
                        }}
                      >
                        <div
                          style={{
                            backgroundColor: '#D9FDD3',
                            borderRadius: '10px',
                            borderTopLeftRadius: '2px',
                            padding: '10px 12px',
                            fontSize: '11px',
                            lineHeight: 1.5,
                            color: '#111827',
                            boxShadow: '0 1px 2px rgba(0,0,0,0.12)',
                            whiteSpace: 'pre-wrap',
                            wordBreak: 'break-word',
                          }}
                        >
                          {customDossierText || generateSchoolDossier(selectedDossierSchool, dossierLang)}
                          <div
                            style={{
                              textAlign: 'right',
                              fontSize: '9.5px',
                              color: '#65676B',
                              marginTop: '6px',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'flex-end',
                              gap: '3px',
                            }}
                          >
                            <span>Just now</span>
                            <CrmIcon name="check" size={12} color="#53BDEB" />
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                {/* RIGHT COLUMN: Controls, Customization & Free Automation Instructions */}
                <div
                  style={{
                    backgroundColor: '#FFFFFF',
                    borderRadius: '16px',
                    padding: '20px',
                    border: '1px solid #E2E8F0',
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'space-between',
                  }}
                >
                  <div>
                    {/* Language Switcher Tabs */}
                    <div style={{ marginBottom: '14px' }}>
                      <label style={{ fontSize: '11.5px', fontWeight: 700, color: '#334155', display: 'block', marginBottom: '6px' }}>
                        <CrmIcon name="globe" size={13} color="#2563EB" /> Message Language / Format:
                      </label>
                      <div style={{ display: 'flex', gap: '8px' }}>
                        <div
                          style={{
                            padding: '8px 12px',
                            borderRadius: '8px',
                            fontSize: '12px',
                            fontWeight: 700,
                            textAlign: 'center',
                            border: '1.5px solid #2563EB',
                            backgroundColor: '#EFF6FF',
                            color: '#1D4ED8',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '6px',
                          }}
                        >
                          Official English Dossier
                        </div>
                      </div>
                    </div>

                    {/* Edit or Preview Switcher */}
                    <div style={{ marginBottom: '14px' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                        <span style={{ fontSize: '11.5px', fontWeight: 700, color: '#334155' }}>
                          <CrmIcon name="file-text" size={13} color="#2563EB" /> Message Content:
                        </span>
                        <button
                          type="button"
                          onClick={() => setIsEditingDossier(!isEditingDossier)}
                          style={{
                            background: 'none',
                            border: 'none',
                            color: '#2563EB',
                            fontSize: '11px',
                            fontWeight: 700,
                            cursor: 'pointer',
                          }}
                        >
                          <CrmIcon name={isEditingDossier ? 'eye' : 'edit'} size={13} /> {isEditingDossier ? 'View Formatted Preview' : 'Customise / Edit Text'}
                        </button>
                      </div>

                      {isEditingDossier ? (
                        <textarea
                          rows={11}
                          className="form-control"
                          value={customDossierText}
                          onChange={(e) => setCustomDossierText(e.target.value)}
                          style={{ fontSize: '11.5px', lineHeight: 1.4, fontFamily: 'monospace' }}
                        />
                      ) : (
                        <div
                          style={{
                            maxHeight: '180px',
                            overflowY: 'auto',
                            padding: '10px 12px',
                            backgroundColor: '#F8FAFC',
                            borderRadius: '8px',
                            border: '1px solid #E2E8F0',
                            fontSize: '11px',
                            lineHeight: 1.45,
                            color: '#334155',
                            whiteSpace: 'pre-wrap',
                          }}
                        >
                          {customDossierText || generateSchoolDossier(selectedDossierSchool, dossierLang)}
                        </div>
                      )}
                    </div>

                    {/* 100% Free Automation Explanation Card */}
                    <div
                      style={{
                        backgroundColor: '#F0FDF4',
                        border: '1.5px solid #86EFAC',
                        borderRadius: '10px',
                        padding: '12px',
                        marginBottom: '16px',
                      }}
                    >
                      <div style={{ fontSize: '12px', fontWeight: 800, color: '#166534', marginBottom: '6px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <CrmIcon name="zap" size={13} color="#16A34A" />
                        <span>Free WhatsApp Dispatch Methods:</span>
                      </div>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '11px', color: '#14532D' }}>
                        <div>
                          <strong>1. CRM 1-Click Send:</strong> Click 'Send Dossier on WhatsApp' below to dispatch the complete school dossier directly via WhatsApp Web / App at zero cost.
                        </div>
                        <div>
                          <strong>2. WhatsApp Business Quick Reply:</strong> Set up quick reply shortcuts (e.g. <code>/kasiga</code>) on your WhatsApp Business app to reply instantly when parents inquire.
                        </div>
                        <div>
                          <strong>3. Mobile Auto-Responder:</strong> Use an automated WhatsApp responder to deliver pre-configured school details even when offline.
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Bottom Action Buttons */}
                  <div
                    style={{
                      borderTop: '1px solid #E2E8F0',
                      paddingTop: '14px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '8px',
                    }}
                  >
                    <div style={{ fontSize: '11px', color: '#64748B' }}>
                      Sending to:{' '}
                      <strong style={{ color: '#0F172A' }}>
                        {lead.fatherPhone || lead.mobile || 'No Phone'}
                      </strong>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        onClick={handleCopyDossierText}
                        style={{
                          backgroundColor: '#F1F5F9',
                          border: '1px solid #CBD5E1',
                          color: '#334155',
                          borderRadius: '8px',
                          padding: '8px 14px',
                          fontSize: '12px',
                          fontWeight: 700,
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '5px',
                        }}
                      >
                        {dossierCopied ? <><CrmIcon name="check-circle" size={13} /> Copied!</> : <><CrmIcon name="copy" size={13} /> Copy Text</>}
                      </button>

                      <button
                        type="button"
                        disabled={isSendingDossier}
                        onClick={handleSendDossierOnWhatsApp}
                        style={{
                          backgroundColor: '#25D366',
                          color: '#FFFFFF',
                          border: 'none',
                          borderRadius: '8px',
                          padding: '9px 18px',
                          fontSize: '12.5px',
                          fontWeight: 800,
                          cursor: isSendingDossier ? 'not-allowed' : 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '6px',
                          boxShadow: '0 3px 6px rgba(37, 211, 102, 0.3)',
                          transition: 'all 0.15s ease',
                        }}
                        onMouseOver={(e) => (e.currentTarget.style.backgroundColor = '#1EBE5D')}
                        onMouseOut={(e) => (e.currentTarget.style.backgroundColor = '#25D366')}
                      >
                        <CrmIcon name="whatsapp" size={14} /> {isSendingDossier ? 'Opening...' : 'Send Dossier on WhatsApp'}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* 5. Google Calendar + Manager Free Slot Visit Scheduler Modal (100% Manual & Responsive) */}
        {showVisitCalendarModal && (
          <div
            className="modal-overlay wa-modal-overlay"
            style={{
              zIndex: 2350,
              backgroundColor: 'rgba(15, 23, 42, 0.72)',
              backdropFilter: 'blur(4px)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '14px',
            }}
            onClick={() => setShowVisitCalendarModal(false)}
          >
            <div
              className="modal-content wa-modal-content"
              style={{
                maxWidth: '660px',
                width: '96vw',
                maxHeight: '92vh',
                display: 'flex',
                flexDirection: 'column',
                overflow: 'hidden',
                backgroundColor: '#FFFFFF',
                borderRadius: '18px',
                padding: 0,
                border: '1px solid #E2E8F0',
                boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.35)',
              }}
              onClick={(e) => e.stopPropagation()}
            >
              {/* Header */}
              <div className="wa-modal-header" style={{ borderBottom: '2px solid #4F46E5' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px', minWidth: 0 }}>
                  <div
                    style={{
                      width: '40px',
                      height: '40px',
                      borderRadius: '12px',
                      backgroundColor: '#EEF2FF',
                      border: '1px solid #C7D2FE',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0,
                    }}
                  >
                    <CrmIcon name="calendar" size={20} color="#4F46E5" />
                  </div>
                  <div style={{ minWidth: 0 }}>
                    <h3 style={{ margin: 0, fontSize: '17px', fontWeight: 800, color: '#0F172A' }}>
                      Schedule School Visit &amp; Google Calendar
                    </h3>
                    <div style={{ fontSize: '12px', color: '#475569', marginTop: '2px' }}>
                      Check Manager free slots &bull; Book fast &bull; Send manually on WhatsApp / Google Calendar
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowVisitCalendarModal(false)}
                  style={{
                    width: '32px',
                    height: '32px',
                    borderRadius: '8px',
                    border: 'none',
                    backgroundColor: '#F1F5F9',
                    color: '#334155',
                    fontSize: '18px',
                    cursor: 'pointer',
                    flexShrink: 0,
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <CrmIcon name="x" size={16} />
                </button>
              </div>

              {/* Scrollable Body */}
              <div className="wa-modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                {/* Visit Mode Toggle */}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '8px' }}>
                  <button
                    type="button"
                    onClick={() => setVisitMode('ONLINE_ZOOM')}
                    style={{
                      padding: '10px 12px',
                      borderRadius: '10px',
                      fontSize: '12.5px',
                      fontWeight: 700,
                      cursor: 'pointer',
                      border: visitMode === 'ONLINE_ZOOM' ? '2px solid #4F46E5' : '1px solid #CBD5E1',
                      backgroundColor: visitMode === 'ONLINE_ZOOM' ? '#EEF2FF' : '#FFFFFF',
                      color: visitMode === 'ONLINE_ZOOM' ? '#3730A3' : '#475569',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '6px',
                    }}
                  >
                    <CrmIcon name="video" size={15} /> Online Visit (Zoom / Meet)
                  </button>
                  <button
                    type="button"
                    onClick={() => setVisitMode('OFFLINE_CAMPUS')}
                    style={{
                      padding: '10px 12px',
                      borderRadius: '10px',
                      fontSize: '12.5px',
                      fontWeight: 700,
                      cursor: 'pointer',
                      border: visitMode === 'OFFLINE_CAMPUS' ? '2px solid #16A34A' : '1px solid #CBD5E1',
                      backgroundColor: visitMode === 'OFFLINE_CAMPUS' ? '#F0FDF4' : '#FFFFFF',
                      color: visitMode === 'OFFLINE_CAMPUS' ? '#166534' : '#475569',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '6px',
                    }}
                  >
                    <CrmIcon name="school" size={15} /> Offline Campus Visit
                  </button>
                </div>

                {/* School + Manager + Date Row */}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: '10px' }}>
                  <div>
                    <label style={{ fontSize: '11.5px', fontWeight: 700, color: '#334155', display: 'block', marginBottom: '4px' }}>
                      Select School{leadPreferredAreaRaw ? ` (${leadPreferredAreaRaw})` : ''}
                    </label>
                    <select
                      className="form-control form-control-sm"
                      value={visitSchoolId}
                      onChange={(e) => setVisitSchoolId(e.target.value)}
                      style={{ borderRadius: '8px', fontSize: '12.5px', fontWeight: 600 }}
                    >
                      {getVisitSchoolOptions().map((s: any) => (
                        <option key={s.id} value={s.id}>
                          {s.name} ({s.city || s.state || 'India'})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label style={{ fontSize: '11.5px', fontWeight: 700, color: '#334155', display: 'block', marginBottom: '4px' }}>
                      Manager (Check Free Slots)
                    </label>
                    <select
                      className="form-control form-control-sm"
                      value={visitManagerId}
                      onChange={(e) => {
                        setVisitManagerId(e.target.value);
                        fetchManagerSlots(visitDate, e.target.value);
                      }}
                      style={{ borderRadius: '8px', fontSize: '12.5px', fontWeight: 600 }}
                    >
                      <option value="">All Managers</option>
                      {visitManagers.map((m: any) => (
                        <option key={m.id} value={m.id}>
                          {m.fullName}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label style={{ fontSize: '11.5px', fontWeight: 700, color: '#334155', display: 'block', marginBottom: '4px' }}>
                      Visit Date
                    </label>
                    <input
                      type="date"
                      className="form-control form-control-sm"
                      value={visitDate}
                      onChange={(e) => {
                        setVisitDate(e.target.value);
                        fetchManagerSlots(e.target.value, visitManagerId);
                      }}
                      style={{ borderRadius: '8px', fontSize: '12.5px', fontWeight: 600 }}
                    />
                  </div>
                </div>

                {/* Live Manager Free vs Booked Slots Grid */}
                <div
                  style={{
                    backgroundColor: '#F8FAFC',
                    border: '1px solid #E2E8F0',
                    borderRadius: '12px',
                    padding: '12px',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '6px', marginBottom: '8px' }}>
                    <span style={{ fontSize: '12px', fontWeight: 800, color: '#0F172A', display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                      <CrmIcon name="clock" size={13} color="#2563EB" /> Manager &amp; Parent Available Time Slots ({visitDate})
                    </span>
                    <span style={{ fontSize: '11px', fontWeight: 700, color: '#15803D', display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                        <span style={{ width: 7, height: 7, borderRadius: '50%', background: '#16A34A', display: 'inline-block' }} /> Free ({visitSlots.filter((s: any) => s.available).length})
                      </span>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', color: '#DC2626' }}>
                        <span style={{ width: 7, height: 7, borderRadius: '50%', background: '#DC2626', display: 'inline-block' }} /> Booked ({visitSlots.filter((s: any) => !s.available).length})
                      </span>
                    </span>
                  </div>

                  {loadingVisitSlots ? (
                    <div style={{ fontSize: '12px', color: '#64748B', padding: '10px', textAlign: 'center' }}>
                      Loading manager free slots...
                    </div>
                  ) : (
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(105px, 1fr))', gap: '7px' }}>
                      {visitSlots.map((slot: any) => {
                        const isSelected = selectedSlotTime24 === slot.time24;
                        return (
                          <button
                            key={slot.time24}
                            type="button"
                            disabled={!slot.available}
                            onClick={() => setSelectedSlotTime24(slot.time24)}
                            title={
                              slot.available
                                ? `Free slot at ${slot.label}`
                                : `Booked: ${slot.bookedBy?.studentName} (${slot.bookedBy?.schoolName})`
                            }
                            style={{
                              padding: '8px 6px',
                              borderRadius: '8px',
                              fontSize: '11.5px',
                              fontWeight: 700,
                              cursor: slot.available ? 'pointer' : 'not-allowed',
                              border: !slot.available
                                ? '1px solid #FCA5A5'
                                : isSelected
                                ? '2px solid #4F46E5'
                                : '1px solid #86EFAC',
                              backgroundColor: !slot.available
                                ? '#FEF2F2'
                                : isSelected
                                ? '#4F46E5'
                                : '#F0FDF4',
                              color: !slot.available
                                ? '#B91C1C'
                                : isSelected
                                ? '#FFFFFF'
                                : '#166534',
                              textAlign: 'center',
                            }}
                          >
                            <div>{slot.label}</div>
                            <div style={{ fontSize: '9.5px', fontWeight: 600, marginTop: '2px', opacity: 0.9 }}>
                              {slot.available ? (isSelected ? 'Selected' : 'Free') : `Booked`}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Zoom/Meet Link (if Online) + Parent Slot Note */}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '10px' }}>
                  {visitMode === 'ONLINE_ZOOM' && (
                    <div>
                      <label style={{ fontSize: '11.5px', fontWeight: 700, color: '#334155', display: 'block', marginBottom: '4px' }}>
                        Zoom / Google Meet Link
                      </label>
                      <input
                        type="url"
                        className="form-control form-control-sm"
                        value={visitMeetingLink}
                        onChange={(e) => setVisitMeetingLink(e.target.value)}
                        placeholder="https://zoom.us/j/... or https://meet.google.com/..."
                        style={{ borderRadius: '8px', fontSize: '12px' }}
                      />
                    </div>
                  )}
                  <div>
                    <label style={{ fontSize: '11.5px', fontWeight: 700, color: '#334155', display: 'block', marginBottom: '4px' }}>
                      Parent Preferred Slot / Note (Optional)
                    </label>
                    <input
                      type="text"
                      className="form-control form-control-sm"
                      value={parentPreferredSlotNote}
                      onChange={(e) => setParentPreferredSlotNote(e.target.value)}
                      placeholder="e.g. Parent free after 4 PM, wants hostel tour"
                      style={{ borderRadius: '8px', fontSize: '12px' }}
                    />
                  </div>
                </div>

                {visitSavedSuccess && (
                  <div
                    style={{
                      backgroundColor: '#DCFCE7',
                      border: '1px solid #86EFAC',
                      color: '#166534',
                      borderRadius: '10px',
                      padding: '8px 12px',
                      fontSize: '12px',
                      fontWeight: 700,
                      display: 'flex',
                      alignItems: 'center',
                      gap: '6px',
                    }}
                  >
                    <CrmIcon name="check-circle" size={15} color="#166534" /> Visit slot saved in CRM! Click &ldquo;Google Calendar&rdquo; to block calendar &amp; &ldquo;WhatsApp (Manual)&rdquo; to share with parent.
                  </div>
                )}
              </div>

              {/* Sticky Bottom Footer (100% Manual — No WhatsApp Bot Connection Required!) */}
              <div className="wa-modal-footer">
                <button
                  type="button"
                  onClick={() => window.open(buildGoogleCalendarUrl(), '_blank', 'noopener,noreferrer')}
                  style={{
                    backgroundColor: '#FFFFFF',
                    border: '1.5px solid #2563EB',
                    color: '#1D4ED8',
                    borderRadius: '10px',
                    padding: '9px 14px',
                    fontSize: '12.5px',
                    fontWeight: 700,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                  }}
                >
                  <CrmIcon name="calendar" size={14} color="#1D4ED8" /> Add to Google Calendar
                </button>

                <div className="wa-modal-actions">
                  <button
                    type="button"
                    onClick={handleSendVisitManualWhatsApp}
                    style={{
                      backgroundColor: '#16A34A',
                      color: '#FFFFFF',
                      border: 'none',
                      borderRadius: '10px',
                      padding: '9px 14px',
                      fontSize: '12.5px',
                      fontWeight: 700,
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                    }}
                  >
                    <CrmIcon name="whatsapp" size={15} color="#FFFFFF" /> Send on WhatsApp
                  </button>

                  <button
                    type="button"
                    className="wa-btn-primary"
                    disabled={savingVisit}
                    onClick={handleSaveVisitInCrm}
                    style={{
                      backgroundColor: '#4F46E5',
                      color: '#FFFFFF',
                      border: 'none',
                      borderRadius: '10px',
                      padding: '10px 18px',
                      fontSize: '13px',
                      fontWeight: 800,
                      cursor: savingVisit ? 'not-allowed' : 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                      boxShadow: '0 3px 8px rgba(79, 70, 229, 0.28)',
                    }}
                  >
                    <CrmIcon name="check-circle" size={15} color="#FFFFFF" />{' '}
                    {savingVisit ? 'Saving...' : 'Confirm & Save Slot'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {boardMismatchPrompt && (
          <div
            className="modal-overlay"
            style={{
              zIndex: 2500,
              backgroundColor: 'rgba(15, 23, 42, 0.65)',
              backdropFilter: 'blur(3px)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '16px',
            }}
            onClick={() => setBoardMismatchPrompt(null)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              style={{
                backgroundColor: '#FFFFFF',
                borderRadius: '14px',
                border: '1.5px solid #FCD34D',
                maxWidth: '440px',
                width: '100%',
                boxShadow: '0 20px 45px rgba(15, 23, 42, 0.28)',
                overflow: 'hidden',
              }}
            >
              <div
                style={{
                  backgroundColor: '#FFFBEB',
                  borderBottom: '1px solid #FDE68A',
                  padding: '14px 18px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '10px',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#92400E', fontWeight: 800, fontSize: '14.5px' }}>
                  <CrmIcon name="alert" size={18} color="#D97706" />
                  <span>Board Mismatch Detected</span>
                </div>
                <button
                  type="button"
                  onClick={() => setBoardMismatchPrompt(null)}
                  style={{ border: 'none', background: 'none', color: '#64748B', cursor: 'pointer', display: 'inline-flex' }}
                >
                  <CrmIcon name="x" size={16} />
                </button>
              </div>

              <div style={{ padding: '16px 18px', fontSize: '13px', color: '#334155', lineHeight: 1.55 }}>
                <p style={{ margin: '0 0 10px 0' }}>
                  This lead is currently registered for{' '}
                  <strong style={{ color: '#1D4ED8' }}>{boardMismatchPrompt.leadBoards}</strong>. You cannot send{' '}
                  <strong>{boardMismatchPrompt.schoolName}</strong> (
                  <strong style={{ color: '#B45309' }}>{boardMismatchPrompt.schoolBoard}</strong>) without updating the lead form first.
                </p>
                <p style={{ margin: 0, fontSize: '12.5px', color: '#475569' }}>
                  Please edit the lead and add{' '}
                  <strong>{boardMismatchPrompt.schoolBoard}</strong> to send this school.
                </p>
              </div>

              <div
                style={{
                  padding: '12px 18px',
                  borderTop: '1px solid #F1F5F9',
                  backgroundColor: '#F8FAFC',
                  display: 'flex',
                  justifyContent: 'flex-end',
                  gap: '10px',
                }}
              >
                <button
                  type="button"
                  className="btn btn-sm btn-outline"
                  onClick={() => setBoardMismatchPrompt(null)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const shouldCloseWa = boardMismatchPrompt.fromWaModal;
                    const targetSchool = boardMismatchPrompt.schoolObj;
                    setBoardMismatchPrompt(null);
                    setPendingBoardAddSchool(targetSchool || null);
                    setReopenWaAfterEdit(shouldCloseWa);
                    if (shouldCloseWa) setShowWhatsAppModal(false);
                    setEditModalFocusBoard(true);
                    setShowFullEditModal(true);
                  }}
                  style={{
                    backgroundColor: '#2563EB',
                    color: '#FFFFFF',
                    border: 'none',
                    borderRadius: '7px',
                    padding: '7px 15px',
                    fontSize: '12.5px',
                    fontWeight: 700,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                  }}
                >
                  <CrmIcon name="edit" size={13} color="#FFFFFF" />
                  <span>Edit Lead Form &amp; Add Board</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {showFullEditModal && (
          <EditLeadModal
            lead={lead}
            zIndex={2450}
            focusBoard={editModalFocusBoard}
            onClose={() => {
              setShowFullEditModal(false);
              setEditModalFocusBoard(false);
              if (reopenWaAfterEdit) {
                setShowWhatsAppModal(true);
                setReopenWaAfterEdit(false);
              }
              setPendingBoardAddSchool(null);
            }}
            onRefresh={() => {
              const queuedSchool = pendingBoardAddSchool;
              const shouldReopenWa = reopenWaAfterEdit;
              setPendingBoardAddSchool(null);
              setReopenWaAfterEdit(false);
              setEditModalFocusBoard(false);
              apiCall(`/leads/${lead.id}`)
                .then((res) => {
                  const updated = res?.lead || res?.data?.lead || res?.data || res;
                  if (updated && updated.id) {
                    setLead(updated);
                    if (queuedSchool) {
                      const updatedBoardTokens = String(updated.preferredBoard || updated.board || '')
                        .split(/[,/&+]/)
                        .map((b: string) => b.trim().toLowerCase())
                        .filter((b: string) => b && !['any', 'all', 'open'].includes(b));
                      const primaryBoardStr = String(queuedSchool?.board || '').trim();
                      const sBoards = (primaryBoardStr ? primaryBoardStr.split(/[,/&+]/) : [])
                        .map((b: string) => b.trim().toLowerCase())
                        .filter(Boolean);
                      const nowMatches =
                        updatedBoardTokens.length === 0 ||
                        updatedBoardTokens.some((lb: string) =>
                          sBoards.some((sb: string) => {
                            if (sb === lb) return true;
                            if ((lb.includes('igcse') || lb.includes('cambridge')) && (sb.includes('igcse') || sb.includes('cambridge'))) return true;
                            if (lb === 'icse' && (sb === 'icse' || sb === 'isc')) return true;
                            if (lb.includes('state') && sb.includes('state')) return true;
                            if (lb === 'ib' && (sb === 'ib' || sb === 'ibdp')) return true;
                            return false;
                          }),
                        );
                      if (nowMatches) {
                        if (shouldReopenWa) {
                          handleAddSchoolInWaModal(queuedSchool);
                        } else {
                          handleAddSchoolToShortlist(queuedSchool);
                        }
                      }
                    }
                  }
                  if (shouldReopenWa) {
                    setShowWhatsAppModal(true);
                  }
                })
                .catch(() => {
                  if (shouldReopenWa) setShowWhatsAppModal(true);
                })
                .finally(() => {
                  loadLeadDetailsAndHistory();
                });
              if (onRefresh) onRefresh();
            }}
            onShowToast={onShowToast}
          />
        )}
      </div>
    </div>
  );
}
