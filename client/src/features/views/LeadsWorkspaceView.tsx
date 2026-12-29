import React, { useEffect, useMemo, useRef, useState } from 'react';
import CrmIcon from '../../components/CrmIcon';
import BudgetDropdown from '../../components/BudgetDropdown';
import CallRecordingsDrawer from '../../components/CallRecordingsDrawer';
import { apiCall, downloadApiFile } from '../../lib/api';
import { useAuthStore } from '../../stores/authStore';
import { BLUEPRINT_KANBAN_STAGES, hasRole } from '../../lib/roles';
import KanbanBoard from '../kanban/KanbanBoard';
import LeadReportModal from '../leads/LeadReportModal';
import EditLeadModal from '../leads/EditLeadModal';
import { ALL_INDIA_STATES, CITY_TO_STATE_MAP } from '../../lib/indiaLocations';
import { formatFeeWithRupee, parseCustomBudgetInput, useLeadFormOptions } from '../../lib/formOptionsStore';
import {
  CONCALL_MODE_META,
  CONCALL_OUTCOME_META,
  parseConCallPayload,
  type ConCallMode,
} from '../../lib/conCallUtils';

export function LeadsView({
  leads = [],
  schools = [],
  users = [],
  onOpenNewLead,
  onRefresh,
  onShowToast,
}: {
  leads: any[];
  schools?: any[];
  users?: any[];
  onOpenNewLead: () => void;
  onRefresh: () => void;
  onShowToast: (m: string, t?: 'success' | 'danger' | 'warning') => void;
}) {
  const { user, previewRole, previewUser } = useAuthStore();
  const effectiveRole = previewRole || user?.role;
  const effectiveUserId = previewUser?.id || user?.id;
  const [viewMode, setViewMode] = useState<'table' | 'kanban'>('table');
  const [recordingCounts, setRecordingCounts] = useState<Record<string, number>>({});
  const [recordingDrawerLead, setRecordingDrawerLead] = useState<any | null>(null);

  useEffect(() => {
    let active = true;
    apiCall('/calls/recordings/counts')
      .then((res) => {
        if (!active) return;
        const data = res?.data || res || {};
        if (data?.counts && typeof data.counts === 'object') {
          setRecordingCounts(data.counts);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [leads.length]);
  const [statusFilter, setStatusFilter] = useState<
    'all' | 'fresher' | 'today' | 'new' | 'old' | 'followups' | 'active' | 'expired' | 'suspended' | 'reopened' | 'merged'
  >(() => {
    try {
      const pending = sessionStorage.getItem('crm_leads_filter');
      if (pending && ['fresher', 'today', 'new', 'old', 'followups', 'all', 'active'].includes(pending)) {
        sessionStorage.removeItem('crm_leads_filter');
        return pending as any;
      }
    } catch {}
    return 'all';
  });
  const [searchTerm, setSearchTerm] = useState('');
  const [freshSubFilter, setFreshSubFilter] = useState<'all' | 'new' | 'yesterday' | 'old'>('all');
  const [freshHoverOpen, setFreshHoverOpen] = useState(false);
  const [followUpSubFilter, setFollowUpSubFilter] = useState<'all' | 'lead' | 'visit' | 'fees' | 'feedback'>('all');
  const [followUpHoverOpen, setFollowUpHoverOpen] = useState(false);
  const [feedbackCallLogs, setFeedbackCallLogs] = useState<any[]>([]);
  const [workTours, setWorkTours] = useState<any[]>([]);
  const [workAdmissions, setWorkAdmissions] = useState<any[]>([]);
  const [visitSubFilter, setVisitSubFilter] = useState<'all' | 'missed' | 'upcoming'>('all');
  const [feeSubFilter, setFeeSubFilter] = useState<'all' | 'full' | 'installment' | 'pending'>('all');
  const [reportManagers, setReportManagers] = useState<any[]>([]);
  const [selectedManagerFilter, setSelectedManagerFilter] = useState<string>('ALL');
  const [adminWorkTab, setAdminWorkTab] = useState<'all' | 'fresher' | 'followups' | 'counsellor_submissions' | 'manager_submissions'>('all');
  const [managerSubTab, setManagerSubTab] = useState<'default' | 'counsellor_submissions'>('default');
  const [loadingFeedbackLogs, setLoadingFeedbackLogs] = useState(false);
  const tabsRowRef = useRef<HTMLDivElement | null>(null);
  const isFineHoverDevice = () =>
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(hover: hover) and (pointer: fine)').matches;

  useEffect(() => {
    if (!freshHoverOpen && !followUpHoverOpen) return;
    const handleOutsideClick = (ev: MouseEvent | TouchEvent) => {
      if (tabsRowRef.current && !tabsRowRef.current.contains(ev.target as Node)) {
        setFreshHoverOpen(false);
        setFollowUpHoverOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('touchstart', handleOutsideClick);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('touchstart', handleOutsideClick);
    };
  }, [freshHoverOpen, followUpHoverOpen]);
  const isAdminUser = hasRole(effectiveRole, 'SUPER_ADMIN');
  const isManagerUser = hasRole(effectiveRole, 'SENIOR_MANAGER', 'MANAGER') && !isAdminUser;
  const [filteredBucketLeads, setFilteredBucketLeads] = useState<any[] | null>(null);
  const [selectedLead, setSelectedLead] = useState<any | null>(null);
  const [editingLead, setEditingLead] = useState<any | null>(null);
  const [selectedReportLead, setSelectedReportLead] = useState<any | null>(null);
  const [reportOpenWhatsApp, setReportOpenWhatsApp] = useState(false);
  const [selectedScoreLead, setSelectedScoreLead] = useState<any | null>(null);
  const [scoreBreakdown, setScoreBreakdown] = useState<Record<string, number> | null>(null);
  const [scoreLoading, setScoreLoading] = useState(false);
  const [showMergeModal, setShowMergeModal] = useState(false);
  const [mergePrimaryId, setMergePrimaryId] = useState('');
  const [mergeSecondaryId, setMergeSecondaryId] = useState('');
  const [mergeReason, setMergeReason] = useState('');

  const [reasonModal, setReasonModal] = useState<{
    lead: any;
    action: 'delete' | 'restore' | 'reopen' | 'suspend' | 'expire' | 'force-expire' | 'disqualify';
    title: string;
    placeholder: string;
  } | null>(null);
  const [actionReason, setActionReason] = useState('');
  const [suspendPeriod, setSuspendPeriod] = useState<'30' | '90' | '180' | 'custom'>('90');
  const [customSuspendDays, setCustomSuspendDays] = useState('45');
  const [reopenAssignTo, setReopenAssignTo] = useState('');
  const [expireDecision, setExpireDecision] = useState<'EXPIRE' | 'EXTEND'>('EXPIRE');
  const [busyAction, setBusyAction] = useState(false);

  // Post-Call Feedback Modal (opens ONLY AFTER Manager ends the call, NOT immediately on clicking Call)
  const [activeCallLead, setActiveCallLead] = useState<{ lead: any; startedAt: number } | null>(null);
  const [activeCallSec, setActiveCallSec] = useState(0);
  const [callFeedbackLead, setCallFeedbackLead] = useState<any | null>(null);
  const [callFbDurationSec, setCallFbDurationSec] = useState<number>(0);
  const [callFbOutcome, setCallFbOutcome] = useState('Connected - Interested');
  const [callFbNotes, setCallFbNotes] = useState('');
  const [callFbGenuine, setCallFbGenuine] = useState(true);
  const leadFormOpts = useLeadFormOptions();
  const [callFbBudget, setCallFbBudget] = useState('');
  const [callFbBudgetLabel, setCallFbBudgetLabel] = useState('');
  const [callFbBudgetMinLakhs, setCallFbBudgetMinLakhs] = useState('');
  const [callFbBudgetMaxLakhs, setCallFbBudgetMaxLakhs] = useState('');
  const [callFbBudgetSelect, setCallFbBudgetSelect] = useState('');
  const [callFbBoard, setCallFbBoard] = useState('');
  const [callFbStates, setCallFbStates] = useState<string[]>([]);
  const [callFbCities, setCallFbCities] = useState<string[]>([]);
  const [callFbStateSearch, setCallFbStateSearch] = useState('');
  const [callFbCitySearch, setCallFbCitySearch] = useState('');
  const [callFbStateOpen, setCallFbStateOpen] = useState(false);
  const [callFbCityOpen, setCallFbCityOpen] = useState(false);
  const callFbStateRef = React.useRef<HTMLDivElement | null>(null);
  const callFbCityRef = React.useRef<HTMLDivElement | null>(null);
  const [callFbRecordingLink, setCallFbRecordingLink] = useState('');

  useEffect(() => {
    if (!callFbStateOpen && !callFbCityOpen) return;
    const onDocDown = (ev: MouseEvent) => {
      if (callFbStateRef.current && !callFbStateRef.current.contains(ev.target as Node)) {
        setCallFbStateOpen(false);
      }
      if (callFbCityRef.current && !callFbCityRef.current.contains(ev.target as Node)) {
        setCallFbCityOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocDown);
    return () => document.removeEventListener('mousedown', onDocDown);
  }, [callFbStateOpen, callFbCityOpen]);

  const toggleCallFbState = (st: string) => {
    const clean = st.trim();
    if (!clean) return;
    const stateCities = callFbLocationOptions.stateToCities[clean] || [];
    const alreadySelected = callFbStates.includes(clean);
    if (alreadySelected) {
      setCallFbStates((prev) => prev.filter((x) => x !== clean));
      if (stateCities.length > 0) {
        const lowerSet = new Set(stateCities.map((c) => c.toLowerCase()));
        setCallFbCities((prev) => prev.filter((c) => !lowerSet.has(c.toLowerCase())));
      }
    } else {
      setCallFbStates((prev) => [...prev, clean]);
      if (stateCities.length > 0) {
        setCallFbCities((prev) => {
          const next = [...prev];
          for (const ct of stateCities) {
            if (!next.some((existing) => existing.toLowerCase() === ct.toLowerCase())) {
              next.push(ct);
            }
          }
          return next;
        });
      }
    }
    setCallFbStateSearch('');
  };

  const toggleCallFbCity = (ct: string) => {
    const clean = ct.trim();
    if (!clean) return;
    setCallFbCities((prev) => {
      const exists = prev.includes(clean);
      if (!exists) {
        const matchedSt = callFbLocationOptions.cityToState[clean.toLowerCase()];
        if (matchedSt) {
          setCallFbStates((sp) => (sp.includes(matchedSt) ? sp : [...sp, matchedSt]));
        }
        return [...prev, clean];
      }
      return prev.filter((x) => x !== clean);
    });
    setCallFbCitySearch('');
  };

  const callFbLocationOptions = useMemo(() => {
    const stateToCities: Record<string, string[]> = {};
    const cityToState: Record<string, string> = {};
    for (const sc of schools || []) {
      const st = String(sc?.state || '').trim();
      const ct = String(sc?.city || '').trim();
      if (st) {
        if (!stateToCities[st]) stateToCities[st] = [];
        if (ct && !stateToCities[st].some((x) => x.toLowerCase() === ct.toLowerCase())) {
          stateToCities[st].push(ct);
        }
      }
      if (ct && st && !cityToState[ct.toLowerCase()]) {
        cityToState[ct.toLowerCase()] = st;
      }
    }
    const states = Object.keys(stateToCities).sort((a, b) => a.localeCompare(b));
    states.forEach((st) => stateToCities[st].sort((a, b) => a.localeCompare(b)));
    const allCities = Array.from(
      new Set(
        (schools || [])
          .map((sc: any) => String(sc?.city || '').trim())
          .filter(Boolean),
      ),
    ).sort((a, b) => a.localeCompare(b));
    return { states, stateToCities, cityToState, allCities };
  }, [schools]);
  const [callFbRecordingFile, setCallFbRecordingFile] = useState<File | null>(null);
  const [callFbNextFollowUp, setCallFbNextFollowUp] = useState('');
  const [callFbFollowUpDate, setCallFbFollowUpDate] = useState('');
  const [callFbFollowUpTime, setCallFbFollowUpTime] = useState('11:00');
  const [callFbFollowUpMinuteRaw, setCallFbFollowUpMinuteRaw] = useState('00');
  const [callFbFollowUpSaved, setCallFbFollowUpSaved] = useState(false);
  const [callFbFollowUpEditing, setCallFbFollowUpEditing] = useState(false);
  const [leadFollowUpDateFilter, setLeadFollowUpDateFilter] = useState<'all' | 'today' | 'upcoming' | 'overdue'>('all');
  const [reminderNowMs, setReminderNowMs] = useState<number>(() => Date.now());
  const [dismissedReminderIds, setDismissedReminderIds] = useState<Record<string, boolean>>({});

  useEffect(() => {
    const t = setInterval(() => setReminderNowMs(Date.now()), 30000);
    return () => clearInterval(t);
  }, []);

  const dueReminderLeads = useMemo(() => {
    // Only show live Parent Call Reminder popup to the particular Manager who set/owns the follow-up
    // (Never to Admin, never to Counsellors, and never to other Managers)
    const isManagerOnly = hasRole(user?.role, 'SENIOR_MANAGER');
    if (!isManagerOnly || !user?.id) return [];
    const currentUserId = String(user.id);
    return leads
      .filter((l: any) => {
        if (!l || dismissedReminderIds[l.id]) return false;
        const raw = l.nextFollowUpDate || l.nextFollowUpAt;
        if (!raw) return false;
        const latestFollowUpSetterId = Array.isArray(l.followUpHistory) && l.followUpHistory[0]?.changedBy
          ? String(l.followUpHistory[0].changedBy)
          : null;
        const ownerMgrId = latestFollowUpSetterId || String(l.assignedManagerId || l.assignedManager?.id || '');
        if (!ownerMgrId || ownerMgrId !== currentUserId) return false;
        const ms = new Date(raw).getTime();
        if (Number.isNaN(ms)) return false;
        // Show popup from 15 minutes before scheduled time up to 60 minutes after
        return ms <= reminderNowMs + 15 * 60 * 1000 && ms >= reminderNowMs - 60 * 60 * 1000;
      })
      .sort((a: any, b: any) => {
        const ma = new Date(a.nextFollowUpDate || a.nextFollowUpAt).getTime();
        const mb = new Date(b.nextFollowUpDate || b.nextFollowUpAt).getTime();
        return ma - mb;
      });
  }, [leads, reminderNowMs, dismissedReminderIds, user?.role, user?.id]);

  const missedFollowUpsByManager = useMemo(() => {
    const map: Record<string, { name: string; count: number; leads: any[] }> = {};
    let total = 0;
    for (const l of leads) {
      const raw = l.nextFollowUpDate || l.nextFollowUpAt;
      if (!raw) continue;
      const ms = new Date(raw).getTime();
      if (Number.isNaN(ms) || ms >= reminderNowMs) continue;
      // Only count leads that actually had a follow-up set after being called/worked
      const attempts = Number(l.callAttempts ?? l.call_attempts ?? l._count?.callLogs ?? 0);
      const outcome = String(l.lastCallOutcome || '').toLowerCase();
      if (attempts === 0 && !outcome) continue;
      total += 1;
      const mgrName =
        l.assignedManager?.fullName ||
        l.managerName ||
        l.assignedCounsellor?.fullName ||
        'Unassigned Manager';
      if (!map[mgrName]) map[mgrName] = { name: mgrName, count: 0, leads: [] };
      map[mgrName].count += 1;
      map[mgrName].leads.push(l);
    }
    return {
      total,
      managers: Object.values(map).sort((a, b) => b.count - a.count),
    };
  }, [leads, reminderNowMs]);

  const parseFeeRangeToBudgetMax = (label: string): number | undefined => {
    const str = String(label || '').trim();
    if (!str) return undefined;
    const clean = str.replace(/,/g, '');
    const tokens = Array.from(clean.matchAll(/(\d+(?:\.\d+)?)\s*(l|lac|lakh|lakhs)?/gi));
    if (tokens.length === 0) return undefined;
    const values = tokens
      .map((m) => {
        const num = parseFloat(m[1]);
        if (Number.isNaN(num)) return 0;
        const hasLakhUnit = Boolean(m[2]);
        return hasLakhUnit || num < 1000 ? Math.round(num * 100000) : Math.round(num);
      })
      .filter((v) => v > 0);
    if (values.length === 0) return undefined;
    const maxVal = Math.max(...values);
    if (/above/i.test(str)) return maxVal + 400000;
    return maxVal;
  };

  const mapBudgetNumToFormState = (numVal: any) => {
    const n = Number(numVal || 0);
    if (!n || Number.isNaN(n)) return { select: '', manual: '' };
    const matched = leadFormOpts.feeRanges.find((r) => parseFeeRangeToBudgetMax(r) === n);
    if (matched) return { select: matched, manual: '' };
    return { select: '__MANUAL__', manual: String(n) };
  };

  const toLocalDatePart = (d: Date) => {
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  };

  const toLocalTimePart = (d: Date) => {
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  };

  const getFollowUpDateMeta = (dtVal: any) => {
    if (!dtVal) return null;
    const d = new Date(dtVal);
    if (Number.isNaN(d.getTime())) return null;
    const startToday = new Date();
    startToday.setHours(0, 0, 0, 0);
    const endToday = new Date(startToday.getTime() + 24 * 60 * 60 * 1000);
    const ms = d.getTime();
    const isToday = ms >= startToday.getTime() && ms < endToday.getTime();
    const isOverdue = ms < startToday.getTime();
    const datePart = d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
    const timePart = d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true });
    const label = `${datePart} • ${timePart}`;
    return {
      isToday,
      isOverdue,
      isUpcoming: ms >= endToday.getTime(),
      label,
      bg: isOverdue ? '#FEF2F2' : isToday ? '#EFF6FF' : '#F1F5F9',
      color: isOverdue ? '#B91C1C' : isToday ? '#1D4ED8' : '#334155',
      border: isOverdue ? '#FECACA' : isToday ? '#BFDBFE' : '#CBD5E1',
      tag: isOverdue ? 'Overdue' : isToday ? 'Today' : 'Scheduled',
    };
  };

  useEffect(() => {
    if (!activeCallLead) return;
    const t = setInterval(() => {
      setActiveCallSec(Math.max(0, Math.floor((Date.now() - activeCallLead.startedAt) / 1000)));
    }, 1000);
    return () => clearInterval(t);
  }, [activeCallLead]);
  const [savingCallFb, setSavingCallFb] = useState(false);

  const effectiveCallFbFollowUp =
    callFbNextFollowUp ||
    (callFbFollowUpDate ? `${callFbFollowUpDate}T${callFbFollowUpTime || '11:00'}` : '');

  const isFollowUpOutcomeSelected =
    callFbOutcome.toLowerCase().includes('call later') ||
    callFbOutcome.toLowerCase().includes('not spoken') ||
    callFbOutcome.toLowerCase().includes('not free today') ||
    callFbOutcome.toLowerCase().includes('callback') ||
    callFbOutcome.toLowerCase().includes('busy') ||
    Boolean(effectiveCallFbFollowUp);

  const isCallLaterOutcomeSelected =
    callFbOutcome.toLowerCase().includes('call later') ||
    callFbOutcome.toLowerCase().includes('not spoken') ||
    Boolean(effectiveCallFbFollowUp);

  const isWrongNumberOutcomeSelected = callFbOutcome.toLowerCase().includes('wrong number');
  const isInterestedOutcomeSelected = callFbOutcome.toLowerCase().includes('interested') && !callFbOutcome.toLowerCase().includes('not interested');

  const handleSubmitCallFeedback = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!callFeedbackLead) return;
    if (callFbDurationSec < 30 && !isFollowUpOutcomeSelected && !isWrongNumberOutcomeSelected) {
      onShowToast(
        `Call duration was only ${callFbDurationSec}s. Minimum 30 seconds talk time is required for Connected outcomes (or select "Not Spoken / Call Later" or "Wrong Number").`,
        'warning',
      );
      return;
    }
    const statesJoinedCheck = callFbStates.join(', ');
    const citiesJoinedCheck = callFbCities.join(', ');
    const hasBudgetInput = Boolean(
      (callFbBudgetSelect === '__MANUAL__' && (callFbBudgetMaxLakhs || callFbBudgetMinLakhs || callFbBudget)) ||
      (callFbBudgetSelect && callFbBudgetSelect !== '__MANUAL__') ||
      callFeedbackLead.budgetMax ||
      callFeedbackLead.annualBudget,
    );
    const hasBoardInput = Boolean(String(callFbBoard || callFeedbackLead.preferredBoard || '').trim());
    const hasLocationInput = Boolean(
      String(citiesJoinedCheck || statesJoinedCheck || callFeedbackLead.preferredLocation || callFeedbackLead.city || '').trim(),
    );
    if (isInterestedOutcomeSelected) {
      const missing: string[] = [];
      if (!hasBudgetInput) missing.push('Budget');
      if (!hasBoardInput) missing.push('Board');
      if (!hasLocationInput) missing.push('Location');
      if (missing.length > 0) {
        onShowToast(
          `For Interested leads, please confirm mandatory fields before saving: ${missing.join(', ')}.`,
          'warning',
        );
        return;
      }
    }
    setSavingCallFb(true);
    try {
      const isMoveToFollowUp = isFollowUpOutcomeSelected;
      const trimmedRecLink = callFbRecordingLink.trim();
      const followUpIso = effectiveCallFbFollowUp
        ? new Date(effectiveCallFbFollowUp).toISOString()
        : isMoveToFollowUp
          ? new Date().toISOString()
          : undefined;
      let resolvedBudgetMin: number | undefined = undefined;
      let resolvedBudgetMax: number | undefined = undefined;
      let resolvedAnnualBudget: string | undefined = undefined;
      if (callFbBudgetSelect === '__MANUAL__') {
        const parsed = parseCustomBudgetInput(callFbBudgetMinLakhs, callFbBudgetMaxLakhs);
        if (parsed.valid) {
          resolvedBudgetMin = parsed.budgetMin;
          resolvedBudgetMax = parsed.budgetMax;
          resolvedAnnualBudget = parsed.label;
        } else if (callFbBudget) {
          resolvedBudgetMax = Number(callFbBudget);
        }
      } else if (callFbBudgetSelect) {
        resolvedBudgetMax = parseFeeRangeToBudgetMax(callFbBudgetSelect);
        resolvedAnnualBudget = formatFeeWithRupee(callFbBudgetSelect);
        const mRange = callFbBudgetSelect.match(/(\d+(?:\.\d+)?)\s*(?:l|lac|lakh|lakhs)?\s*[–-]\s*₹?\s*(\d+(?:\.\d+)?)/i);
        if (mRange) resolvedBudgetMin = Math.round(parseFloat(mRange[1]) * 100000);
      }
      const statesJoined = callFbStates.join(', ');
      const citiesJoined = callFbCities.join(', ');
      const resolvedPreferredLocation =
        citiesJoined && statesJoined
          ? `${citiesJoined} (${statesJoined})`
          : citiesJoined || statesJoined || undefined;
      await apiCall('/calls/log', 'POST', {
        lead_id: callFeedbackLead.id,
        outcome: callFbOutcome,
        duration_seconds: callFbDurationSec,
        isGenuine: isCallLaterOutcomeSelected ? false : callFbGenuine,
        budgetMin: resolvedBudgetMin,
        budgetMax: resolvedBudgetMax,
        annualBudget: resolvedAnnualBudget,
        preferredBoard: callFbBoard || undefined,
        preferredLocation: resolvedPreferredLocation,
        city: citiesJoined || undefined,
        state: statesJoined || undefined,
        notes:
          callFbNotes.trim() ||
          (effectiveCallFbFollowUp
            ? `Next follow-up scheduled for ${new Date(effectiveCallFbFollowUp).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: true })}.`
            : `Call logged: ${callFbOutcome}`),
        enforceMinDuration: false,
        enforce_min_duration: false,
        ...(trimmedRecLink ? { recordingLink: trimmedRecLink, recording_link: trimmedRecLink } : {}),
        ...(followUpIso ? { nextFollowUpAt: followUpIso } : { clearFollowUp: true }),
      });
      if (callFbRecordingFile) {
        const fd = new FormData();
        fd.append('file', callFbRecordingFile);
        fd.append('leadId', callFeedbackLead.id);
        fd.append('durationSeconds', String(callFbDurationSec));
        await apiCall('/calls/upload-crm', 'POST', fd).catch(() => null);
      }
      onShowToast(
        isMoveToFollowUp
          ? `Lead moved to Today's Work → Today's Follow-up → Lead Follow-up (${callFeedbackLead.studentName}${effectiveCallFbFollowUp ? ` • ${new Date(effectiveCallFbFollowUp).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })}` : ''})!`
          : callFbGenuine
            ? `Call feedback saved & forwarded to Manager for Genuine review (${callFeedbackLead.studentName})!`
            : `Call feedback logged for ${callFeedbackLead.studentName}.`,
        'success'
      );
      setCallFeedbackLead(null);
      setCallFbDurationSec(0);
      setCallFbNotes('');
      setCallFbBudget('');
      setCallFbBudgetLabel('');
      setCallFbBudgetMinLakhs('');
      setCallFbBudgetMaxLakhs('');
      setCallFbBudgetSelect('');
      setCallFbBoard('');
      setCallFbStates([]);
      setCallFbCities([]);
      setCallFbStateSearch('');
      setCallFbCitySearch('');
      setCallFbStateOpen(false);
      setCallFbCityOpen(false);
      setCallFbRecordingLink('');
      setCallFbRecordingFile(null);
      setCallFbNextFollowUp('');
      setCallFbFollowUpDate('');
      setCallFbFollowUpTime('11:00');
      setCallFbFollowUpSaved(false);
      setCallFbFollowUpEditing(false);
      apiCall('/calls/recordings/counts', 'GET', null, { skipCache: true })
        .then((res) => {
          const d = res?.data || res || {};
          if (d?.counts && typeof d.counts === 'object') setRecordingCounts(d.counts);
        })
        .catch(() => {});
      onRefresh();
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to save call feedback.', 'danger');
    } finally {
      setSavingCallFb(false);
    }
  };

  // Open a specific lead directly when clicked from Live Notifications
  useEffect(() => {
    const openLeadByRef = async (ref: { id?: string | null; leadNumber?: string | null; studentName?: string | null }) => {
      if (!ref || (!ref.id && !ref.leadNumber && !ref.studentName)) return;
      try {
        sessionStorage.removeItem('crm_open_lead_ref');
      } catch {}

      let found = leads.find(
        (l: any) =>
          (ref.id && l.id === ref.id) ||
          (ref.leadNumber && String(l.leadNumber || '').toUpperCase() === ref.leadNumber.toUpperCase()) ||
          (ref.studentName && String(l.studentName || '').trim().toLowerCase() === ref.studentName.trim().toLowerCase())
      );

      if (!found && (ref.id || ref.leadNumber)) {
        try {
          const res = await apiCall(`/leads/${ref.id || ref.leadNumber}`);
          const detail = res?.lead || res?.data?.lead || res?.data || res;
          if (detail && detail.id) found = detail;
        } catch {}
      }

      if (found) {
        setSelectedReportLead(found);
      } else if (ref.leadNumber || ref.studentName) {
        setSearchTerm(ref.leadNumber || ref.studentName || '');
      }
    };

    const onOpenLeadEvent = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      if (detail) openLeadByRef(detail);
    };

    window.addEventListener('crm-open-lead', onOpenLeadEvent);

    // Check if we just navigated here from a notification click
    try {
      const pendingRaw = sessionStorage.getItem('crm_open_lead_ref');
      if (pendingRaw) {
        const parsed = JSON.parse(pendingRaw);
        openLeadByRef(parsed);
      }
    } catch {}

    return () => {
      window.removeEventListener('crm-open-lead', onOpenLeadEvent);
    };
  }, [leads]);

  const openScoreModal = async (lead: any) => {
    setSelectedScoreLead(lead);
    setScoreBreakdown(lead?.scoreBreakdown || null);
    setScoreLoading(true);
    try {
      const res = await apiCall(`/leads/${lead.id}`);
      const detail = res?.lead || res?.data?.lead || res?.data || res;
      if (detail && detail.id) {
        setSelectedScoreLead(detail);
        setScoreBreakdown(detail.scoreBreakdown || null);
      }
    } catch {
      // Fallback to existing lead fields if detail fetch fails
    } finally {
      setScoreLoading(false);
    }
  };

  // Listen for filter selection from Manager Dashboard "Today's Work" dropdown
  useEffect(() => {
    const onLeadsFilter = (e: Event) => {
      const f = (e as CustomEvent)?.detail;
      if (f && ['fresher', 'today', 'new', 'old', 'followups', 'all', 'active'].includes(f)) {
        setStatusFilter(f);
        try {
          sessionStorage.removeItem('crm_leads_filter');
        } catch {}
      }
    };
    window.addEventListener('crm-leads-filter', onLeadsFilter);
    return () => window.removeEventListener('crm-leads-filter', onLeadsFilter);
  }, []);

  // Fetch server-scoped bucket for expired/suspended/reopened tabs
  useEffect(() => {
    if (statusFilter === 'expired' || statusFilter === 'suspended' || statusFilter === 'reopened') {
      apiCall(`/leads/${statusFilter}`)
        .then((res) => {
          const list = res?.leads || res?.items || res?.data?.leads || res?.data || [];
          setFilteredBucketLeads(Array.isArray(list) ? list : []);
        })
        .catch(() => setFilteredBucketLeads(null));
    } else {
      setFilteredBucketLeads(null);
    }
  }, [statusFilter, leads]);

  const baseList = filteredBucketLeads ?? leads;
  const startOfTodayMs = useMemo(() => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  }, []);
  const startOfYesterdayMs = startOfTodayMs - 24 * 60 * 60 * 1000;

  const getFresherAgeInfo = (l: any) => {
    const createdMs = l.createdAt ? new Date(l.createdAt).getTime() : 0;
    if (createdMs >= startOfTodayMs) {
      return { label: 'New Lead', bg: '#DBEAFE', color: '#1D4ED8', border: '#BFDBFE', bucket: 'new' as const };
    }
    if (createdMs >= startOfYesterdayMs) {
      return { label: 'Yesterday Lead', bg: '#FEF3C7', color: '#B45309', border: '#FDE68A', bucket: 'yesterday' as const };
    }
    return { label: 'Old Lead', bg: '#FEE2E2', color: '#B91C1C', border: '#FECACA', bucket: 'old' as const };
  };

  const isTodaysWorkView = statusFilter === 'fresher' || statusFilter === 'followups';

  useEffect(() => {
    if (!isTodaysWorkView) return;
    setLoadingFeedbackLogs(true);
    Promise.all([
      apiCall('/calls/todays-call-report').catch(() => null),
      apiCall('/admissions/tours/upcoming').catch(() => null),
      apiCall('/admissions').catch(() => null),
    ])
      .then(([callRes, tourRes, admRes]) => {
        const data = callRes?.data || callRes || {};
        setFeedbackCallLogs(Array.isArray(data.calls) ? data.calls : []);
        if (Array.isArray(data.managers)) setReportManagers(data.managers);

        const rawTours = Array.isArray(tourRes)
          ? tourRes
          : Array.isArray(tourRes?.data)
            ? tourRes.data
            : Array.isArray(tourRes?.tours)
              ? tourRes.tours
              : [];
        setWorkTours(rawTours);

        const rawAdms = Array.isArray(admRes?.admissions)
          ? admRes.admissions
          : Array.isArray(admRes?.data)
            ? admRes.data
            : Array.isArray(admRes)
              ? admRes
              : [];
        setWorkAdmissions(rawAdms);
      })
      .finally(() => setLoadingFeedbackLogs(false));
  }, [isTodaysWorkView, leads, effectiveRole, effectiveUserId]);

  const allManagersList = useMemo(() => {
    const map = new Map<string, { id: string; fullName: string; role?: string }>();
    reportManagers.forEach((m: any) => {
      if (m?.id && !String(m.role || '').toUpperCase().includes('ADMIN')) {
        map.set(m.id, { id: m.id, fullName: m.fullName || 'Manager', role: m.role });
      }
    });
    users.forEach((u: any) => {
      const r = String(u?.role || '').toUpperCase();
      if (u?.id && (r.includes('MANAGER') || r === 'SR_COUNSELLOR') && !r.includes('ADMIN')) {
        if (!map.has(u.id)) map.set(u.id, { id: u.id, fullName: u.fullName || u.name || 'Manager', role: u.role });
      }
    });
    leads.forEach((l: any) => {
      const mid = l.assignedManagerId || l.assignedManager?.id;
      const mname = l.assignedManager?.fullName || l.assignedManagerName;
      if (mid && mname && !map.has(mid)) {
        map.set(mid, { id: mid, fullName: mname });
      }
    });
    return Array.from(map.values()).sort((a, b) => a.fullName.localeCompare(b.fullName));
  }, [reportManagers, users, leads]);

  const leadMatchesManager = (l: any, mgrId: string) => {
    if (!mgrId || mgrId === 'ALL') return true;
    if (l.assignedManagerId === mgrId || l.assignedManager?.id === mgrId) return true;
    // Also match if this manager called this lead
    return feedbackCallLogs.some((c: any) => c.leadId === l.id && c.callerId === mgrId);
  };

  const scopedLeadsForCounts = useMemo(() => {
    if (!isAdminUser || selectedManagerFilter === 'ALL') return leads;
    return leads.filter((l: any) => leadMatchesManager(l, selectedManagerFilter));
  }, [leads, isAdminUser, selectedManagerFilter, feedbackCallLogs]);

  const isLeadUnansweredFresh = (l: any) => {
    const st = String(l.status || '').toLowerCase();
    const isFresh = st === 'new' || st === 'new_lead';
    const lastOut = String(l.lastCallOutcome || '').toLowerCase();
    const leadCalls = feedbackCallLogs.filter((c: any) => c.leadId === l.id);
    const hasShortOrMissedCall =
      lastOut === 'not_picked' ||
      lastOut === 'switched_off' ||
      lastOut === 'busy' ||
      leadCalls.some((c: any) => Number(c.durationSeconds || 0) < 30 || ['not_picked', 'switched_off', 'busy'].includes(String(c.outcome || '').toLowerCase()));
    return isFresh && hasShortOrMissedCall;
  };

  const managerWorkSummary = useMemo(() => {
    if (!isAdminUser) return [];
    return allManagersList.map((m) => {
      const mLeads = leads.filter((l: any) => leadMatchesManager(l, m.id));
      const freshCount = mLeads.filter((l: any) => {
        const st = String(l.status || '').toLowerCase();
        return st === 'new' || st === 'new_lead';
      }).length;
      const workedCount = mLeads.filter((l: any) => {
        const st = String(l.status || '').toLowerCase();
        return st !== 'new' && st !== 'new_lead' && st !== 'merged' && st !== 'expired' && st !== 'suspended';
      }).length;
      const unansweredCount = mLeads.filter((l: any) => isLeadUnansweredFresh(l)).length;
      const callsToday = feedbackCallLogs.filter((c: any) => c.callerId === m.id && c.bucket === 'today').length;
      return { ...m, totalLeads: mLeads.length, freshCount, workedCount, unansweredCount, callsToday };
    });
  }, [isAdminUser, allManagersList, leads, feedbackCallLogs]);

  const adminLiveActivityItems = useMemo(() => {
    if (!isAdminUser) return [];
    const items: Array<{ ts: number; timeStr: string; text: string }> = [];
    feedbackCallLogs.slice(0, 15).forEach((c: any) => {
      const ts = c.calledAt ? new Date(c.calledAt).getTime() : 0;
      const timeStr = ts
        ? new Date(ts).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true })
        : '';
      const isShort = Number(c.durationSeconds || 0) < 30 || ['not_picked', 'switched_off'].includes(String(c.outcome || '').toLowerCase());
      items.push({
        ts,
        timeStr,
        text: `${c.callerName} called ${c.studentName || c.leadNumber} → ${isShort ? 'Unanswered (Kept as Fresh Lead)' : 'Spoken (Moved to Worked)'}`,
      });
    });
    leads.slice(0, 10).forEach((l: any) => {
      const ts = l.createdAt ? new Date(l.createdAt).getTime() : 0;
      const timeStr = ts
        ? new Date(ts).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true })
        : '';
      const byName = l.assignedCounsellor?.fullName || l.createdByName || 'Counsellor';
      const mgrName = l.assignedManager?.fullName || allManagersList.find((m) => m.id === l.assignedManagerId)?.fullName || 'Manager';
      items.push({
        ts,
        timeStr,
        text: `${byName} submitted ${l.studentName} → Assigned to ${mgrName} (Notification Sent)`,
      });
    });
    return items.sort((a, b) => b.ts - a.ts).slice(0, 15);
  }, [isAdminUser, feedbackCallLogs, leads, allManagersList]);

  const fresherCounts = useMemo(() => {
    let todayCount = 0;
    let yesterdayCount = 0;
    let oldCount = 0;
    scopedLeadsForCounts.forEach((l: any) => {
      const st = String(l.status || '').toLowerCase();
      if (st === 'new' || st === 'new_lead') {
        const info = getFresherAgeInfo(l);
        if (info.bucket === 'new') todayCount++;
        else if (info.bucket === 'yesterday') yesterdayCount++;
        else oldCount++;
      }
    });
    return { total: todayCount + yesterdayCount + oldCount, todayCount, yesterdayCount, oldCount };
  }, [scopedLeadsForCounts, startOfTodayMs]);

  const isLeadManagerSubmitted = (l: any) => {
    if (String(l.source || '').toLowerCase() === 'whatsapp_unknown') return false;
    const cRole = String(l.createdBy?.role || l.createdByRole || '').toUpperCase();
    if (cRole.includes('MANAGER') && !cRole.includes('ADMIN')) return true;
    const creatorId = l.createdById || l.createdBy?.id;
    if (
      creatorId &&
      allManagersList.some(
        (m) => m.id === creatorId && !String(m.role || '').toUpperCase().includes('COUNSELLOR'),
      )
    ) {
      return true;
    }
    if (
      !cRole &&
      !l.assignedCounsellorId &&
      !l.assignedCounsellor?.id &&
      Boolean(l.assignedManagerId || l.assignedManager?.id)
    ) {
      return true;
    }
    return false;
  };

  const isLeadCounsellorSubmitted = (l: any) => {
    if (String(l.source || '').toLowerCase() === 'whatsapp_unknown') return false;
    return !isLeadManagerSubmitted(l);
  };

  const isLeadCallFollowUp = (l: any) => {
    const st = String(l.status || l.stage || '').toLowerCase();
    if (st === 'merged' || st === 'expired' || st === 'suspended') return false;
    const lastOut = String(l.lastCallOutcome || '').toLowerCase();
    const hasLoggedCall =
      Number(l.callAttempts || 0) > 0 ||
      Boolean(lastOut) ||
      feedbackCallLogs.some((c: any) => c.leadId === l.id);

    // Never pull brand-new uncalled leads (which have auto +3 day default follow-up) into Lead Follow-up!
    if ((st === 'new' || st === 'new_lead') && !hasLoggedCall) return false;

    // 1. If Manager explicitly logged callback_later / busy, show in Lead Follow-up
    if (lastOut === 'callback_later' || lastOut === 'busy') return true;
    // 2. If Manager has called/worked the lead AND set a Next Follow-up Date & Time in feedback, show in Lead Follow-up
    if (hasLoggedCall && Boolean(l.nextFollowUpAt || l.nextFollowUpDate)) return true;
    // 3. If Manager finished talking (interested / not_interested / wrong_number) with NO nextFollowUpAt, hide from Lead Follow-up
    if (lastOut === 'interested' || lastOut === 'not_interested' || lastOut === 'wrong_number') {
      return false;
    }
    if (st === 'follow_up' || st.includes('follow') || st.includes('callback')) {
      return true;
    }
    return false;
  };

  const scopedToursList = useMemo(() => {
    const activeMgrId = isAdminUser
      ? selectedManagerFilter !== 'ALL'
        ? selectedManagerFilter
        : null
      : isManagerUser
        ? effectiveUserId
        : null;
    const leadIdSet = new Set(scopedLeadsForCounts.map((l: any) => l.id));
    return workTours.filter((t: any) => {
      const tSt = String(t.status || '').toUpperCase();
      if (tSt === 'CANCELLED') return false;
      if (activeMgrId) {
        const mgrMatch = t.managerId === activeMgrId || t.lead?.assignedManagerId === activeMgrId;
        if (!mgrMatch && !leadIdSet.has(t.leadId)) return false;
      } else if (!isAdminUser && leadIdSet.size > 0 && !leadIdSet.has(t.leadId)) {
        return false;
      }
      return true;
    });
  }, [workTours, scopedLeadsForCounts, isAdminUser, isManagerUser, selectedManagerFilter, effectiveUserId]);

  const isTourMissedNoShow = (t: any) => {
    const st = String(t.status || '').toUpperCase();
    if (st === 'NO_SHOW' || st === 'MISSED' || st === 'NOT_VISITED') return true;
    if (st === 'COMPLETED' || st === 'CANCELLED') return false;
    const schedMs = t.scheduledAt ? new Date(t.scheduledAt).getTime() : 0;
    return schedMs > 0 && schedMs < Date.now();
  };

  const scopedAdmissionsList = useMemo(() => {
    const activeMgrId = isAdminUser
      ? selectedManagerFilter !== 'ALL'
        ? selectedManagerFilter
        : null
      : isManagerUser
        ? effectiveUserId
        : null;
    const leadIdSet = new Set(scopedLeadsForCounts.map((l: any) => l.id));
    return workAdmissions.filter((adm: any) => {
      if (String(adm.status || '').toLowerCase() === 'cancelled') return false;
      const admLeadId = adm.leadId?.id || adm.leadId?._id || (typeof adm.leadId === 'string' ? adm.leadId : '');
      const admMgrId = adm.managerId || adm.assignedManager?.id || adm.assignedManager?._id;
      if (activeMgrId) {
        if (admMgrId !== activeMgrId && !leadIdSet.has(admLeadId)) return false;
      } else if (!isAdminUser && leadIdSet.size > 0 && !leadIdSet.has(admLeadId)) {
        return false;
      }
      return true;
    });
  }, [workAdmissions, scopedLeadsForCounts, isAdminUser, isManagerUser, selectedManagerFilter, effectiveUserId]);

  const isLeadSchoolVisit = (l: any) => {
    const st = String(l.status || l.stage || '').toLowerCase();
    if (st === 'merged' || st === 'expired' || st === 'suspended') return false;
    return (
      st.includes('visit') ||
      st.includes('tour') ||
      scopedToursList.some((t: any) => t.leadId === l.id) ||
      (Array.isArray(l.tours) && l.tours.length > 0) ||
      (Array.isArray(l.schoolTours) && l.schoolTours.length > 0) ||
      Number(l._count?.tours || l._count?.schoolTours || 0) > 0
    );
  };

  const isLeadFeesRecord = (l: any) => {
    const st = String(l.status || l.stage || '').toLowerCase();
    if (st === 'merged' || st === 'expired' || st === 'suspended') return false;
    return (
      st.includes('fee') ||
      st.includes('admit') ||
      st.includes('enroll') ||
      st.includes('payment') ||
      st.includes('installment') ||
      scopedAdmissionsList.some((a: any) => (a.leadId?.id || a.leadId?._id || a.leadId) === l.id) ||
      (Array.isArray(l.admissions) && l.admissions.length > 0) ||
      Number(l._count?.admissions || 0) > 0
    );
  };

  const followUpCounts = useMemo(() => {
    let leadCount = 0;
    let total = 0;
    scopedLeadsForCounts.forEach((l: any) => {
      const isCall = isLeadCallFollowUp(l);
      const isVisit = isLeadSchoolVisit(l);
      const isFees = isLeadFeesRecord(l);
      if (isCall) leadCount++;
      if (isCall || isVisit || isFees) total++;
    });
    const missedVisits = scopedToursList.filter((t: any) => isTourMissedNoShow(t)).length;
    const visitCount = Math.max(scopedToursList.length, scopedLeadsForCounts.filter((l: any) => isLeadSchoolVisit(l)).length);
    const feesCount = Math.max(scopedAdmissionsList.length, scopedLeadsForCounts.filter((l: any) => isLeadFeesRecord(l)).length);
    const scopedFeedback =
      isAdminUser && selectedManagerFilter !== 'ALL'
        ? feedbackCallLogs.filter((c: any) => c.callerId === selectedManagerFilter)
        : feedbackCallLogs;
    const feedbackCount = scopedFeedback.length;
    return { total: total + feedbackCount, leadCount, visitCount, missedVisits, feesCount, feedbackCount };
  }, [scopedLeadsForCounts, scopedToursList, scopedAdmissionsList, feedbackCallLogs, isAdminUser, selectedManagerFilter]);

  const displayLeads = useMemo(() => {
    return baseList.filter((l: any) => {
      if (isTodaysWorkView && isAdminUser && selectedManagerFilter !== 'ALL') {
        if (!leadMatchesManager(l, selectedManagerFilter)) return false;
      }
      const st = String(l.status || '').toLowerCase();
      const createdMs = l.createdAt ? new Date(l.createdAt).getTime() : 0;

      if (isTodaysWorkView && isAdminUser) {
        if (adminWorkTab === 'all') {
          if (st === 'merged' || st === 'expired' || st === 'suspended') return false;
        } else if (adminWorkTab === 'fresher') {
          if (!(st === 'new' || st === 'new_lead')) return false;
          if (freshSubFilter !== 'all') {
            const age = getFresherAgeInfo(l);
            if (age.bucket !== freshSubFilter) return false;
          }
        } else if (adminWorkTab === 'followups') {
          if (st === 'merged' || st === 'expired' || st === 'suspended') return false;
          if (followUpSubFilter === 'lead') {
            if (!isLeadCallFollowUp(l)) return false;
            if (leadFollowUpDateFilter !== 'all') {
              const meta = getFollowUpDateMeta(l.nextFollowUpAt || l.nextFollowUpDate);
              if (leadFollowUpDateFilter === 'today' && !meta?.isToday) return false;
              if (leadFollowUpDateFilter === 'upcoming' && !meta?.isUpcoming) return false;
              if (leadFollowUpDateFilter === 'overdue' && !meta?.isOverdue) return false;
            }
          }
          if (followUpSubFilter === 'visit' && !isLeadSchoolVisit(l)) return false;
          if (followUpSubFilter === 'fees' && !isLeadFeesRecord(l)) return false;
          if (followUpSubFilter === 'all' && !(isLeadCallFollowUp(l) || isLeadSchoolVisit(l) || isLeadFeesRecord(l))) return false;
        } else if (adminWorkTab === 'counsellor_submissions') {
          if (st === 'merged' || st === 'expired' || st === 'suspended') return false;
          if (!isLeadCounsellorSubmitted(l)) return false;
        } else if (adminWorkTab === 'manager_submissions') {
          if (st === 'merged' || st === 'expired' || st === 'suspended') return false;
          if (!isLeadManagerSubmitted(l)) return false;
        }
      } else {
        if (isTodaysWorkView && managerSubTab === 'counsellor_submissions') {
          if (st === 'merged' || st === 'expired' || st === 'suspended') return false;
          if (!isLeadCounsellorSubmitted(l)) return false;
        } else {
          if (statusFilter === 'fresher') {
            if (!(st === 'new' || st === 'new_lead')) return false;
            if (freshSubFilter !== 'all') {
              const age = getFresherAgeInfo(l);
              if (age.bucket !== freshSubFilter) return false;
            }
          }
          if (statusFilter === 'today' && !(createdMs >= startOfTodayMs)) return false;
          if (statusFilter === 'new' && !(st === 'new' || st === 'new_lead')) return false;
          if (statusFilter === 'old' && !(createdMs > 0 && createdMs < startOfTodayMs)) return false;
          if (statusFilter === 'followups') {
            if (st === 'merged' || st === 'expired' || st === 'suspended') return false;
            if (followUpSubFilter === 'lead') {
              if (!isLeadCallFollowUp(l)) return false;
              if (leadFollowUpDateFilter !== 'all') {
                const meta = getFollowUpDateMeta(l.nextFollowUpAt || l.nextFollowUpDate);
                if (leadFollowUpDateFilter === 'today' && !meta?.isToday) return false;
                if (leadFollowUpDateFilter === 'upcoming' && !meta?.isUpcoming) return false;
                if (leadFollowUpDateFilter === 'overdue' && !meta?.isOverdue) return false;
              }
            }
            if (followUpSubFilter === 'visit' && !isLeadSchoolVisit(l)) return false;
            if (followUpSubFilter === 'fees' && !isLeadFeesRecord(l)) return false;
            if (
              followUpSubFilter === 'all' &&
              !(isLeadCallFollowUp(l) || isLeadSchoolVisit(l) || isLeadFeesRecord(l))
            ) {
              return false;
            }
          }
          if (statusFilter === 'active' && (st === 'merged' || st === 'expired' || st === 'suspended')) {
            return false;
          }
          if (statusFilter === 'merged' && st !== 'merged') return false;
        }
      }
      if (!searchTerm.trim()) return true;
      const q = searchTerm.toLowerCase();
      return (
        String(l.studentName || '').toLowerCase().includes(q) ||
        String(l.leadNumber || '').toLowerCase().includes(q) ||
        String(l.fatherPhone || l.mobile || '').toLowerCase().includes(q) ||
        String(l.fatherName || l.parentName || '').toLowerCase().includes(q) ||
        String(l.assignedCounsellor?.fullName || '').toLowerCase().includes(q) ||
        String(l.city || '').toLowerCase().includes(q)
      );
    });
  }, [baseList, statusFilter, freshSubFilter, followUpSubFilter, leadFollowUpDateFilter, searchTerm, isTodaysWorkView, isAdminUser, selectedManagerFilter, adminWorkTab, managerSubTab, feedbackCallLogs, scopedToursList, scopedAdmissionsList]);

  const primaryLeadObj = leads.find((l) => l.id === mergePrimaryId);
  const secondaryLeadObj = leads.find((l) => l.id === mergeSecondaryId);

  const handleConfirmReasonAction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reasonModal) return;
    const reason = actionReason.trim();
    if (!reason) {
      onShowToast('Please provide a reason for the audit log.', 'warning');
      return;
    }
    setBusyAction(true);
    try {
      const id = reasonModal.lead.id;
      if (reasonModal.action === 'delete') {
        await apiCall(`/leads/${id}?permanent=true`, 'DELETE', { reason });
        onShowToast(`Lead permanently deleted from database.`, 'success');
      } else if (reasonModal.action === 'restore') {
        await apiCall(`/leads/${id}/restore`, 'POST', { reason });
        onShowToast(`Lead restored cleanly.`, 'success');
      } else if (reasonModal.action === 'reopen') {
        await apiCall(`/leads/${id}/reopen`, 'POST', {
          reason,
          assign_to: reopenAssignTo || undefined,
          assignTo: reopenAssignTo || undefined,
        });
        onShowToast(`Lead reopened into active workflow (+3 day follow-up set, score recalculated).`, 'success');
      } else if (reasonModal.action === 'suspend') {
        const days = suspendPeriod === 'custom' ? Math.max(1, Number(customSuspendDays) || 30) : Number(suspendPeriod);
        await apiCall(`/leads/${id}/suspend`, 'POST', { reason, suspend_days: days, suspendDays: days });
        onShowToast(`Lead suspended for ${days} days (Manager approved; early exit allowed).`, 'warning');
      } else if (reasonModal.action === 'expire') {
        if (expireDecision === 'EXTEND') {
          await apiCall(`/leads/${id}/expire`, 'POST', { action: 'EXTEND', reason, force: false });
          onShowToast(`Lead extended by +90 days (new 90-day cycle started).`, 'success');
        } else {
          await apiCall(`/leads/${id}/expire`, 'POST', { action: 'EXPIRE', reason, force: false });
          onShowToast(`Lead marked expired (soft — can still reopen).`, 'warning');
        }
      } else if (reasonModal.action === 'force-expire') {
        await apiCall(`/leads/${id}/expire`, 'POST', { action: 'EXPIRE', reason, force: true });
        onShowToast(`Lead force-expired permanently (cannot reopen).`, 'danger');
      } else if (reasonModal.action === 'disqualify') {
        await apiCall(`/leads/${id}/disqualify`, 'POST', { reason });
        onShowToast(`Lead disqualified cleanly.`, 'warning');
      }
      setReasonModal(null);
      setActionReason('');
      onRefresh();
    } catch (err: any) {
      onShowToast(err?.message || 'Operation rejected.', 'danger');
    } finally {
      setBusyAction(false);
    }
  };

  const handleConfirmMerge = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mergePrimaryId || !mergeSecondaryId || mergePrimaryId === mergeSecondaryId) {
      onShowToast('Select two distinct leads to merge.', 'warning');
      return;
    }
    setBusyAction(true);
    try {
      await apiCall('/leads/merge', 'POST', {
        target_lead_id: mergePrimaryId,
        source_lead_id: mergeSecondaryId,
        reason: mergeReason.trim() || 'Confirmed duplicate student record merge',
      });
      onShowToast('Leads merged in a single ACID transaction (remarks, apps & commissions preserved).', 'success');
      setShowMergeModal(false);
      setMergePrimaryId('');
      setMergeSecondaryId('');
      setMergeReason('');
      onRefresh();
    } catch (err: any) {
      onShowToast(err?.message || 'Merge transaction failed.', 'danger');
    } finally {
      setBusyAction(false);
    }
  };

  return (
    <div className={`todays-work-page-wrap ${isTodaysWorkView ? 'todays-work-square-ui' : ''}`}>
      <div className="card">
        {isTodaysWorkView && isAdminUser ? (
          <div className="todays-work-admin-header" style={{ padding: '16px 20px 14px', borderBottom: '1px solid #F1F5F9' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
              <h3 className="card-title todays-work-heading" style={{ display: 'flex', alignItems: 'center', gap: '8px', margin: 0, fontSize: '16.5px', fontWeight: 800, color: '#0F172A' }}>
                <CrmIcon name="calendar" size={18} color="#334155" />
                <span>Today&apos;s Work - Manager Lead &amp; Call Tracking (Admin View)</span>
              </h3>
              <input
                type="text"
                className="form-control"
                style={{ fontSize: '12px', padding: '7px 11px', borderRadius: '8px', borderColor: '#CBD5E1', width: '100%', maxWidth: '300px' }}
                placeholder="Search student, LD ID, phone, counsellor..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
              />
            </div>

            {/* 6 Admin Filter Tabs Row (Exact Image Order) */}
            <div ref={tabsRowRef} className="todays-work-tabs-row" style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center', marginTop: '12px' }}>
              <button
                type="button"
                onClick={() => {
                  setAdminWorkTab('all');
                  setStatusFilter('fresher');
                  setFreshHoverOpen(false);
                  setFollowUpHoverOpen(false);
                }}
                style={{
                  padding: '6px 14px',
                  borderRadius: '9px',
                  fontSize: '12.5px',
                  fontWeight: 700,
                  cursor: 'pointer',
                  border: adminWorkTab === 'all' ? '1.5px solid #2563EB' : '1px solid #E2E8F0',
                  background: adminWorkTab === 'all' ? '#2563EB' : '#FFFFFF',
                  color: adminWorkTab === 'all' ? '#FFFFFF' : '#1E293B',
                }}
              >
                All Leads ({scopedLeadsForCounts.length})
              </button>

              {/* Fresh Lead Hover & Tap Dropdown */}
              <div
                className="todays-work-dropdown-wrap"
                style={{ position: 'relative', display: 'inline-block' }}
                onMouseEnter={() => {
                  if (!isFineHoverDevice()) return;
                  setFreshHoverOpen(true);
                  setFollowUpHoverOpen(false);
                }}
                onMouseLeave={() => {
                  if (!isFineHoverDevice()) return;
                  setFreshHoverOpen(false);
                }}
              >
                <button
                  type="button"
                  onClick={() => {
                    const wasFresherTab = adminWorkTab === 'fresher';
                    setAdminWorkTab('fresher');
                    setStatusFilter('fresher');
                    setFollowUpHoverOpen(false);
                    if (isFineHoverDevice()) {
                      setFreshSubFilter('all');
                      setFreshHoverOpen(true);
                    } else {
                      if (!wasFresherTab) setFreshSubFilter('all');
                      setFreshHoverOpen((prev) => (wasFresherTab ? !prev : true));
                    }
                  }}
                  style={{
                    padding: '6px 14px',
                    borderRadius: '9px',
                    fontSize: '12.5px',
                    fontWeight: 700,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '5px',
                    border: adminWorkTab === 'fresher' ? (freshSubFilter !== 'all' ? '1.5px solid #BFDBFE' : '1.5px solid #2563EB') : '1px solid #E2E8F0',
                    background: adminWorkTab === 'fresher' ? (freshSubFilter !== 'all' ? '#EFF6FF' : '#2563EB') : '#FFFFFF',
                    color: adminWorkTab === 'fresher' ? (freshSubFilter !== 'all' ? '#1D4ED8' : '#FFFFFF') : '#1E293B',
                  }}
                >
                  <span>Fresh Lead</span>
                  <span style={{ fontSize: '11px', opacity: 0.85 }}>▾</span>
                </button>
                {freshHoverOpen && (
                  <div className="todays-work-popover" style={{ position: 'absolute', top: '100%', left: 0, paddingTop: '8px', zIndex: 250, minWidth: '270px' }}>
                    <div style={{ background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '14px', boxShadow: '0 14px 36px rgba(15,23,42,0.16)', padding: '8px', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                      {(
                        [
                          { key: 'new', label: 'New Lead (Today)', sub: 'Leads received today', count: fresherCounts.todayCount, icon: 'calendar', iconColor: '#2563EB', badgeBg: '#DBEAFE', badgeText: '#1D4ED8', activeBg: '#EFF6FF' },
                          { key: 'yesterday', label: 'Yesterday Lead', sub: 'Pending for 1 day', count: fresherCounts.yesterdayCount, icon: 'clock', iconColor: '#D97706', badgeBg: '#FEF3C7', badgeText: '#B45309', activeBg: '#FFFBEB' },
                          { key: 'old', label: 'Old Lead (2+ Days)', sub: 'Untouched 2+ days', count: fresherCounts.oldCount, icon: 'alert', iconColor: '#DC2626', badgeBg: '#FEE2E2', badgeText: '#B91C1C', activeBg: '#FEF2F2' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.key}
                          type="button"
                          onClick={() => {
                            setAdminWorkTab('fresher');
                            setStatusFilter('fresher');
                            setFreshSubFilter(opt.key);
                            setFreshHoverOpen(false);
                          }}
                          style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', width: '100%', padding: '8px 10px', borderRadius: '9px', border: 'none', background: adminWorkTab === 'fresher' && freshSubFilter === opt.key ? opt.activeBg : 'transparent', cursor: 'pointer', textAlign: 'left' }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: '9px' }}>
                            <CrmIcon name={opt.icon} size={16} color={opt.iconColor} />
                            <div>
                              <div style={{ fontSize: '12.5px', fontWeight: 700, color: '#0F172A' }}>{opt.label}</div>
                              <div style={{ fontSize: '11px', color: '#64748B' }}>{opt.sub}</div>
                            </div>
                          </div>
                          <span style={{ minWidth: '22px', height: '22px', padding: '0 6px', borderRadius: '999px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: '11px', fontWeight: 700, background: opt.badgeBg, color: opt.badgeText }}>
                            {opt.count}
                          </span>
                        </button>
                      ))}
                      <div style={{ borderTop: '1px solid #F1F5F9', marginTop: '4px', paddingTop: '6px' }}>
                        <button
                          type="button"
                          onClick={() => {
                            setAdminWorkTab('fresher');
                            setStatusFilter('fresher');
                            setFreshSubFilter('all');
                            setFreshHoverOpen(false);
                          }}
                          style={{ width: '100%', background: 'transparent', border: 'none', padding: '6px 8px', fontSize: '12.5px', fontWeight: 700, color: '#2563EB', cursor: 'pointer', textAlign: 'center', borderRadius: '8px' }}
                        >
                          View All {fresherCounts.total} Fresh Leads →
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Removable Active Chip for Admin Fresh Lead Sub-filter */}
              {adminWorkTab === 'fresher' && freshSubFilter !== 'all' && (
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                  <span style={{ color: '#94A3B8', fontSize: '13px', fontWeight: 700 }}>→</span>
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                      padding: '6px 11px',
                      borderRadius: '9px',
                      fontSize: '12px',
                      fontWeight: 700,
                      background: '#EFF6FF',
                      color: '#1D4ED8',
                      border: '1.5px solid #BFDBFE',
                    }}
                  >
                    <span>
                      {freshSubFilter === 'new'
                        ? 'New Lead'
                        : freshSubFilter === 'yesterday'
                          ? 'Yesterday Lead'
                          : 'Old Lead'}
                    </span>
                    <button
                      type="button"
                      title="Remove filter"
                      onClick={() => setFreshSubFilter('all')}
                      style={{ background: 'transparent', border: 'none', color: '#1D4ED8', fontWeight: 800, fontSize: '13px', cursor: 'pointer', padding: '0 2px', lineHeight: 1 }}
                    >
                      ×
                    </button>
                  </span>
                </div>
              )}

              {/* Today's Follow-up Hover & Tap Dropdown */}
              <div
                className="todays-work-dropdown-wrap"
                style={{ position: 'relative', display: 'inline-block' }}
                onMouseEnter={() => {
                  if (!isFineHoverDevice()) return;
                  setFollowUpHoverOpen(true);
                  setFreshHoverOpen(false);
                }}
                onMouseLeave={() => {
                  if (!isFineHoverDevice()) return;
                  setFollowUpHoverOpen(false);
                }}
              >
                <button
                  type="button"
                  onClick={() => {
                    const wasFollowUpTab = adminWorkTab === 'followups';
                    setAdminWorkTab('followups');
                    setStatusFilter('followups');
                    setFreshHoverOpen(false);
                    if (isFineHoverDevice()) {
                      setFollowUpSubFilter('all');
                      setFollowUpHoverOpen(true);
                    } else {
                      if (!wasFollowUpTab) setFollowUpSubFilter('all');
                      setFollowUpHoverOpen((prev) => (wasFollowUpTab ? !prev : true));
                    }
                  }}
                  style={{
                    padding: '6px 14px',
                    borderRadius: '9px',
                    fontSize: '12.5px',
                    fontWeight: 700,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '5px',
                    border: adminWorkTab === 'followups' ? (followUpSubFilter !== 'all' ? '1.5px solid #BFDBFE' : '1.5px solid #2563EB') : '1px solid #E2E8F0',
                    background: adminWorkTab === 'followups' ? (followUpSubFilter !== 'all' ? '#EFF6FF' : '#2563EB') : '#FFFFFF',
                    color: adminWorkTab === 'followups' ? (followUpSubFilter !== 'all' ? '#1D4ED8' : '#FFFFFF') : '#1E293B',
                  }}
                >
                  <span>Today&apos;s Follow-up</span>
                  <span style={{ fontSize: '11px', opacity: 0.85 }}>▾</span>
                </button>
                {followUpHoverOpen && (
                  <div className="todays-work-popover todays-work-popover-followup" style={{ position: 'absolute', top: '100%', left: 0, paddingTop: '8px', zIndex: 250, minWidth: '280px' }}>
                    <div style={{ background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '14px', boxShadow: '0 14px 36px rgba(15,23,42,0.16)', padding: '8px', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                      {(
                        [
                          { key: 'lead', label: 'Lead Follow-up', sub: 'Connected calls & parent follow-ups', count: followUpCounts.leadCount, icon: 'phone', iconColor: '#2563EB', badgeBg: '#DBEAFE', badgeText: '#1D4ED8', activeBg: '#EFF6FF' },
                          { key: 'visit', label: 'School Visiting', sub: 'Missed (no-show) & scheduled visits', count: followUpCounts.visitCount, icon: 'school', iconColor: '#D97706', badgeBg: '#FEF3C7', badgeText: '#B45309', activeBg: '#FFFBEB' },
                          { key: 'fees', label: 'Fees Record', sub: 'Full fees, installments & date/time', count: followUpCounts.feesCount, icon: 'rupee', iconColor: '#16A34A', badgeBg: '#DCFCE7', badgeText: '#15803D', activeBg: '#F0FDF4' },
                          { key: 'feedback', label: 'Feedback and Comment', sub: 'Parent feedback & remarks', count: followUpCounts.feedbackCount, icon: 'message-square', iconColor: '#7C3AED', badgeBg: '#F3E8FF', badgeText: '#7C3AED', activeBg: '#FAF5FF' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.key}
                          type="button"
                          onClick={() => {
                            setAdminWorkTab('followups');
                            setStatusFilter('followups');
                            setFollowUpSubFilter(opt.key);
                            setFollowUpHoverOpen(false);
                          }}
                          style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', width: '100%', padding: '8px 10px', borderRadius: '9px', border: 'none', background: adminWorkTab === 'followups' && followUpSubFilter === opt.key ? opt.activeBg : 'transparent', cursor: 'pointer', textAlign: 'left' }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: '9px' }}>
                            <CrmIcon name={opt.icon} size={16} color={opt.iconColor} />
                            <div>
                              <div style={{ fontSize: '12.5px', fontWeight: 700, color: '#0F172A' }}>{opt.label}</div>
                              <div style={{ fontSize: '11px', color: '#64748B' }}>{opt.sub}</div>
                            </div>
                          </div>
                          <span style={{ minWidth: '22px', height: '22px', padding: '0 6px', borderRadius: '999px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: '11px', fontWeight: 700, background: opt.badgeBg, color: opt.badgeText }}>
                            {opt.count}
                          </span>
                        </button>
                      ))}
                      <div style={{ borderTop: '1px solid #F1F5F9', marginTop: '4px', paddingTop: '6px' }}>
                        <button
                          type="button"
                          onClick={() => {
                            setAdminWorkTab('followups');
                            setStatusFilter('followups');
                            setFollowUpSubFilter('all');
                            setFollowUpHoverOpen(false);
                          }}
                          style={{ width: '100%', background: 'transparent', border: 'none', padding: '6px 8px', fontSize: '12.5px', fontWeight: 700, color: '#2563EB', cursor: 'pointer', textAlign: 'center', borderRadius: '8px' }}
                        >
                          View All {followUpCounts.total} Follow-ups →
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Removable Active Chip for Admin Follow-up Sub-filter */}
              {adminWorkTab === 'followups' && followUpSubFilter !== 'all' && (
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                  <span style={{ color: '#94A3B8', fontSize: '13px', fontWeight: 700 }}>→</span>
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                      padding: '6px 11px',
                      borderRadius: '9px',
                      fontSize: '12px',
                      fontWeight: 700,
                      background: '#EFF6FF',
                      color: '#1D4ED8',
                      border: '1.5px solid #BFDBFE',
                    }}
                  >
                    <span>
                      {followUpSubFilter === 'lead'
                        ? 'Lead Follow-up'
                        : followUpSubFilter === 'visit'
                          ? 'School Visiting'
                          : followUpSubFilter === 'fees'
                            ? 'Fees Record'
                            : 'Feedback and Comment'}
                    </span>
                    <button
                      type="button"
                      title="Remove filter"
                      onClick={() => setFollowUpSubFilter('all')}
                      style={{ background: 'transparent', border: 'none', color: '#1D4ED8', fontWeight: 800, fontSize: '13px', cursor: 'pointer', padding: '0 2px', lineHeight: 1 }}
                    >
                      ×
                    </button>
                  </span>
                </div>
              )}

              <button
                type="button"
                onClick={() => {
                  setAdminWorkTab('counsellor_submissions');
                  setStatusFilter('fresher');
                  setFreshHoverOpen(false);
                  setFollowUpHoverOpen(false);
                }}
                style={{
                  padding: '6px 14px',
                  borderRadius: '9px',
                  fontSize: '12.5px',
                  fontWeight: 700,
                  cursor: 'pointer',
                  border: adminWorkTab === 'counsellor_submissions' ? '1.5px solid #2563EB' : '1px solid #E2E8F0',
                  background: adminWorkTab === 'counsellor_submissions' ? '#2563EB' : '#FFFFFF',
                  color: adminWorkTab === 'counsellor_submissions' ? '#FFFFFF' : '#1E293B',
                }}
              >
                Counsellor Submissions ({scopedLeadsForCounts.filter((l: any) => isLeadCounsellorSubmitted(l)).length})
              </button>

              <button
                type="button"
                onClick={() => {
                  setAdminWorkTab('manager_submissions');
                  setStatusFilter('fresher');
                  setFreshHoverOpen(false);
                  setFollowUpHoverOpen(false);
                }}
                style={{
                  padding: '6px 14px',
                  borderRadius: '9px',
                  fontSize: '12.5px',
                  fontWeight: 700,
                  cursor: 'pointer',
                  border: adminWorkTab === 'manager_submissions' ? '1.5px solid #2563EB' : '1px solid #E2E8F0',
                  background: adminWorkTab === 'manager_submissions' ? '#2563EB' : '#FFFFFF',
                  color: adminWorkTab === 'manager_submissions' ? '#FFFFFF' : '#1E293B',
                }}
              >
                Manager Submissions ({scopedLeadsForCounts.filter((l: any) => isLeadManagerSubmitted(l)).length})
              </button>
            </div>
          </div>
        ) : isTodaysWorkView ? (
          <div className="todays-work-admin-header" style={{ padding: '16px 20px 14px', borderBottom: '1px solid #F1F5F9' }}>
            <div className="todays-work-mgr-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', flexWrap: 'wrap', marginBottom: '10px' }}>
              <h3 className="card-title todays-work-heading" style={{ display: 'flex', alignItems: 'center', gap: '8px', margin: 0, fontSize: '16px', fontWeight: 700, color: '#0F172A' }}>
                <CrmIcon name="calendar" size={17} color="#334155" />
                <span>Today&apos;s Work</span>
              </h3>
              <div className="todays-work-mgr-controls" style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                {isAdminUser && (
                  <select
                    className="form-control"
                    style={{ width: 'auto', minWidth: '185px', fontSize: '12.5px', padding: '6px 10px', borderRadius: '9px', borderColor: '#CBD5E1', fontWeight: 600 }}
                    value={selectedManagerFilter}
                    onChange={(e) => setSelectedManagerFilter(e.target.value)}
                  >
                    <option value="ALL">Manager: All Managers ({allManagersList.length})</option>
                    {allManagersList.map((m) => (
                      <option key={m.id} value={m.id}>
                        Manager: {m.fullName}
                      </option>
                    ))}
                  </select>
                )}
                <input
                  type="text"
                  className="form-control"
                  style={{ maxWidth: '250px', fontSize: '12.5px', padding: '6px 12px', borderRadius: '9px', borderColor: '#E2E8F0' }}
                  placeholder="Search student, LD ID, phone..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                />
              </div>
            </div>
            <div ref={tabsRowRef} className="todays-work-tabs-row" style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
              {/* Fresh Lead Button + Rich Hover & Tap Popover */}
              <div
                className="todays-work-dropdown-wrap"
                style={{ position: 'relative', display: 'inline-block' }}
                onMouseEnter={() => {
                  if (!isFineHoverDevice()) return;
                  setFreshHoverOpen(true);
                  setFollowUpHoverOpen(false);
                }}
                onMouseLeave={() => {
                  if (!isFineHoverDevice()) return;
                  setFreshHoverOpen(false);
                }}
              >
                <button
                  type="button"
                  onClick={() => {
                    const wasFresherTab = managerSubTab === 'default' && statusFilter === 'fresher';
                    setManagerSubTab('default');
                    setStatusFilter('fresher');
                    setFollowUpHoverOpen(false);
                    if (isFineHoverDevice()) {
                      setFreshSubFilter('all');
                      setFreshHoverOpen(true);
                    } else {
                      if (!wasFresherTab) setFreshSubFilter('all');
                      setFreshHoverOpen((prev) => (wasFresherTab ? !prev : true));
                    }
                  }}
                  style={{
                    padding: '6px 15px',
                    borderRadius: '10px',
                    fontSize: '12.5px',
                    fontWeight: 700,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    border: managerSubTab === 'default' && statusFilter === 'fresher' ? (freshSubFilter !== 'all' ? '1.5px solid #BFDBFE' : '1.5px solid #2563EB') : '1.5px solid #E2E8F0',
                    background: managerSubTab === 'default' && statusFilter === 'fresher' ? (freshSubFilter !== 'all' ? '#EFF6FF' : '#2563EB') : '#FFFFFF',
                    color: managerSubTab === 'default' && statusFilter === 'fresher' ? (freshSubFilter !== 'all' ? '#1D4ED8' : '#FFFFFF') : '#1E293B',
                    boxShadow: managerSubTab === 'default' && statusFilter === 'fresher' && freshSubFilter === 'all' ? '0 2px 6px rgba(37, 99, 235, 0.22)' : 'none',
                    transition: 'all 0.15s ease',
                  }}
                >
                  <span>Fresh Lead</span>
                  <span style={{ fontSize: '11px', opacity: 0.85 }}>▾</span>
                </button>

                {freshHoverOpen && (
                  <div
                    className="todays-work-popover"
                    style={{
                      position: 'absolute',
                      top: '100%',
                      left: 0,
                      paddingTop: '8px',
                      zIndex: 60,
                      minWidth: '275px',
                    }}
                  >
                    <div
                      style={{
                        background: '#FFFFFF',
                        border: '1px solid #E2E8F0',
                        borderRadius: '14px',
                        boxShadow: '0 14px 36px rgba(15, 23, 42, 0.14)',
                        padding: '8px',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '4px',
                      }}
                    >
                      {(
                        [
                          { key: 'new', label: 'New Lead (Today)', sub: 'Leads received today', count: fresherCounts.todayCount, icon: 'calendar', iconColor: '#2563EB', badgeBg: '#DBEAFE', badgeText: '#1D4ED8', activeBg: '#EFF6FF' },
                          { key: 'yesterday', label: 'Yesterday Lead', sub: 'Pending for 1 day', count: fresherCounts.yesterdayCount, icon: 'clock', iconColor: '#D97706', badgeBg: '#FEF3C7', badgeText: '#B45309', activeBg: '#FFFBEB' },
                          { key: 'old', label: 'Old Lead (2+ Days)', sub: 'Untouched 2+ days', count: fresherCounts.oldCount, icon: 'alert', iconColor: '#DC2626', badgeBg: '#FEE2E2', badgeText: '#B91C1C', activeBg: '#FEF2F2' },
                        ] as const
                      ).map((opt) => {
                        const isSelected = statusFilter === 'fresher' && freshSubFilter === opt.key;
                        return (
                          <button
                            key={opt.key}
                            type="button"
                            onClick={() => {
                              setManagerSubTab('default');
                              setStatusFilter('fresher');
                              setFreshSubFilter(opt.key);
                              setFreshHoverOpen(false);
                            }}
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: '10px',
                              width: '100%',
                              padding: '9px 12px',
                              borderRadius: '10px',
                              border: 'none',
                              background: isSelected ? opt.activeBg : 'transparent',
                              cursor: 'pointer',
                              textAlign: 'left',
                              transition: 'background 0.12s ease',
                            }}
                          >
                            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                              <CrmIcon name={opt.icon} size={17} color={opt.iconColor} />
                              <div>
                                <div style={{ fontSize: '13px', fontWeight: 700, color: '#0F172A', lineHeight: 1.2 }}>
                                  {opt.label}
                                </div>
                                <div style={{ fontSize: '11.5px', color: '#64748B', marginTop: '2px' }}>
                                  {opt.sub}
                                </div>
                              </div>
                            </div>
                            <span
                              style={{
                                minWidth: '24px',
                                height: '24px',
                                padding: '0 7px',
                                borderRadius: '999px',
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                fontSize: '11.5px',
                                fontWeight: 700,
                                background: opt.badgeBg,
                                color: opt.badgeText,
                              }}
                            >
                              {opt.count}
                            </span>
                          </button>
                        );
                      })}
                      <div style={{ borderTop: '1px solid #F1F5F9', marginTop: '4px', paddingTop: '6px' }}>
                        <button
                          type="button"
                          onClick={() => {
                            setManagerSubTab('default');
                            setStatusFilter('fresher');
                            setFreshSubFilter('all');
                            setFreshHoverOpen(false);
                          }}
                          style={{
                            width: '100%',
                            background: 'transparent',
                            border: 'none',
                            padding: '6px 8px',
                            fontSize: '12.5px',
                            fontWeight: 700,
                            color: '#2563EB',
                            cursor: 'pointer',
                            textAlign: 'center',
                            borderRadius: '8px',
                          }}
                        >
                          View All {fresherCounts.total} Fresh Leads →
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Removable Active Chip for Fresh Lead Sub-filter (Image 1 style) */}
              {statusFilter === 'fresher' && freshSubFilter !== 'all' && (
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                  <span style={{ color: '#94A3B8', fontSize: '13px', fontWeight: 700 }}>→</span>
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                      padding: '6px 12px',
                      borderRadius: '10px',
                      fontSize: '12.5px',
                      fontWeight: 700,
                      background: '#EFF6FF',
                      color: '#1D4ED8',
                      border: '1.5px solid #BFDBFE',
                    }}
                  >
                    <span>
                      {freshSubFilter === 'new'
                        ? 'New Lead'
                        : freshSubFilter === 'yesterday'
                          ? 'Yesterday Lead'
                          : 'Old Lead'}
                    </span>
                    <button
                      type="button"
                      title="Remove filter"
                      onClick={() => setFreshSubFilter('all')}
                      style={{
                        background: 'transparent',
                        border: 'none',
                        color: '#1D4ED8',
                        fontWeight: 800,
                        fontSize: '13px',
                        cursor: 'pointer',
                        padding: '0 2px',
                        lineHeight: 1,
                      }}
                    >
                      ×
                    </button>
                  </span>
                </div>
              )}

              {/* Today's Follow-up Button + Rich Hover & Tap Popover */}
              <div
                className="todays-work-dropdown-wrap"
                style={{ position: 'relative', display: 'inline-block' }}
                onMouseEnter={() => {
                  if (!isFineHoverDevice()) return;
                  setFollowUpHoverOpen(true);
                  setFreshHoverOpen(false);
                }}
                onMouseLeave={() => {
                  if (!isFineHoverDevice()) return;
                  setFollowUpHoverOpen(false);
                }}
              >
                <button
                  type="button"
                  onClick={() => {
                    const wasFollowUpTab = managerSubTab === 'default' && statusFilter === 'followups';
                    setManagerSubTab('default');
                    setStatusFilter('followups');
                    setFreshHoverOpen(false);
                    if (isFineHoverDevice()) {
                      setFollowUpSubFilter('all');
                      setFollowUpHoverOpen(true);
                    } else {
                      if (!wasFollowUpTab) setFollowUpSubFilter('all');
                      setFollowUpHoverOpen((prev) => (wasFollowUpTab ? !prev : true));
                    }
                  }}
                  style={{
                    padding: '6px 15px',
                    borderRadius: '10px',
                    fontSize: '12.5px',
                    fontWeight: 700,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    border: managerSubTab === 'default' && statusFilter === 'followups' ? (followUpSubFilter !== 'all' ? '1.5px solid #BFDBFE' : '1.5px solid #2563EB') : '1.5px solid #E2E8F0',
                    background: managerSubTab === 'default' && statusFilter === 'followups' ? (followUpSubFilter !== 'all' ? '#EFF6FF' : '#2563EB') : '#FFFFFF',
                    color: managerSubTab === 'default' && statusFilter === 'followups' ? (followUpSubFilter !== 'all' ? '#1D4ED8' : '#FFFFFF') : '#1E293B',
                    boxShadow: managerSubTab === 'default' && statusFilter === 'followups' && followUpSubFilter === 'all' ? '0 2px 6px rgba(37, 99, 235, 0.22)' : 'none',
                    transition: 'all 0.15s ease',
                  }}
                >
                  <span>Today&apos;s Follow-up</span>
                  <span style={{ fontSize: '11px', opacity: 0.85 }}>▾</span>
                </button>

                {followUpHoverOpen && (
                  <div
                    className="todays-work-popover todays-work-popover-followup"
                    style={{
                      position: 'absolute',
                      top: '100%',
                      left: 0,
                      paddingTop: '8px',
                      zIndex: 60,
                      minWidth: '285px',
                    }}
                  >
                    <div
                      style={{
                        background: '#FFFFFF',
                        border: '1px solid #E2E8F0',
                        borderRadius: '14px',
                        boxShadow: '0 14px 36px rgba(15, 23, 42, 0.14)',
                        padding: '8px',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '4px',
                      }}
                    >
                      {(
                        [
                          { key: 'lead', label: 'Lead Follow-up', sub: 'Connected calls & parent follow-ups', count: followUpCounts.leadCount, icon: 'phone', iconColor: '#2563EB', badgeBg: '#DBEAFE', badgeText: '#1D4ED8', activeBg: '#EFF6FF' },
                          { key: 'visit', label: 'School Visiting', sub: 'Missed (no-show) & scheduled visits', count: followUpCounts.visitCount, icon: 'school', iconColor: '#D97706', badgeBg: '#FEF3C7', badgeText: '#B45309', activeBg: '#FFFBEB' },
                          { key: 'fees', label: 'Fees Record', sub: 'Full fees, installments & date/time', count: followUpCounts.feesCount, icon: 'rupee', iconColor: '#16A34A', badgeBg: '#DCFCE7', badgeText: '#15803D', activeBg: '#F0FDF4' },
                          { key: 'feedback', label: 'Feedback and Comment', sub: 'Parent feedback & remarks', count: followUpCounts.feedbackCount, icon: 'message-square', iconColor: '#7C3AED', badgeBg: '#F3E8FF', badgeText: '#7C3AED', activeBg: '#FAF5FF' },
                        ] as const
                      ).map((opt) => {
                        const isSelected = managerSubTab === 'default' && statusFilter === 'followups' && followUpSubFilter === opt.key;
                        return (
                          <button
                            key={opt.key}
                            type="button"
                            onClick={() => {
                              setManagerSubTab('default');
                              setStatusFilter('followups');
                              setFollowUpSubFilter(opt.key);
                              setFollowUpHoverOpen(false);
                            }}
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: '10px',
                              width: '100%',
                              padding: '9px 12px',
                              borderRadius: '10px',
                              border: 'none',
                              background: isSelected ? opt.activeBg : 'transparent',
                              cursor: 'pointer',
                              textAlign: 'left',
                              transition: 'background 0.12s ease',
                            }}
                          >
                            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                              <CrmIcon name={opt.icon} size={17} color={opt.iconColor} />
                              <div>
                                <div style={{ fontSize: '13px', fontWeight: 700, color: '#0F172A', lineHeight: 1.2 }}>
                                  {opt.label}
                                </div>
                                <div style={{ fontSize: '11.5px', color: '#64748B', marginTop: '2px' }}>
                                  {opt.sub}
                                </div>
                              </div>
                            </div>
                            <span
                              style={{
                                minWidth: '24px',
                                height: '24px',
                                padding: '0 7px',
                                borderRadius: '999px',
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                fontSize: '11.5px',
                                fontWeight: 700,
                                background: opt.badgeBg,
                                color: opt.badgeText,
                              }}
                            >
                              {opt.count}
                            </span>
                          </button>
                        );
                      })}
                      <div style={{ borderTop: '1px solid #F1F5F9', marginTop: '4px', paddingTop: '6px' }}>
                        <button
                          type="button"
                          onClick={() => {
                            setStatusFilter('followups');
                            setFollowUpSubFilter('all');
                            setFollowUpHoverOpen(false);
                          }}
                          style={{
                            width: '100%',
                            background: 'transparent',
                            border: 'none',
                            padding: '6px 8px',
                            fontSize: '12.5px',
                            fontWeight: 700,
                            color: '#2563EB',
                            cursor: 'pointer',
                            textAlign: 'center',
                            borderRadius: '8px',
                          }}
                        >
                          View All {followUpCounts.total} Follow-ups →
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Removable Active Chip for Today's Follow-up Sub-filter (Image 1 style) */}
              {statusFilter === 'followups' && followUpSubFilter !== 'all' && (
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                  <span style={{ color: '#94A3B8', fontSize: '13px', fontWeight: 700 }}>→</span>
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                      padding: '6px 12px',
                      borderRadius: '10px',
                      fontSize: '12.5px',
                      fontWeight: 700,
                      background: '#EFF6FF',
                      color: '#1D4ED8',
                      border: '1.5px solid #BFDBFE',
                    }}
                  >
                    <span>
                      {followUpSubFilter === 'lead'
                        ? 'Lead Follow-up'
                        : followUpSubFilter === 'visit'
                          ? 'School Visiting'
                          : followUpSubFilter === 'fees'
                            ? 'Fees Record'
                            : 'Feedback and Comment'}
                    </span>
                    <button
                      type="button"
                      title="Remove filter"
                      onClick={() => setFollowUpSubFilter('all')}
                      style={{
                        background: 'transparent',
                        border: 'none',
                        color: '#1D4ED8',
                        fontWeight: 800,
                        fontSize: '13px',
                        cursor: 'pointer',
                        padding: '0 2px',
                        lineHeight: 1,
                      }}
                    >
                      ×
                    </button>
                  </span>
                </div>
              )}

              {/* Manager-only Counsellor Submissions Tab (Manager NEVER sees Manager Submissions) */}
              {isManagerUser && (
                <button
                  type="button"
                  onClick={() => {
                    setManagerSubTab('counsellor_submissions');
                    setStatusFilter('fresher');
                    setFreshHoverOpen(false);
                    setFollowUpHoverOpen(false);
                  }}
                  style={{
                    padding: '6px 15px',
                    borderRadius: '10px',
                    fontSize: '12.5px',
                    fontWeight: 700,
                    cursor: 'pointer',
                    border: managerSubTab === 'counsellor_submissions' ? '1.5px solid #2563EB' : '1.5px solid #E2E8F0',
                    background: managerSubTab === 'counsellor_submissions' ? '#2563EB' : '#FFFFFF',
                    color: managerSubTab === 'counsellor_submissions' ? '#FFFFFF' : '#1E293B',
                  }}
                >
                  Counsellor Submissions ({scopedLeadsForCounts.filter((l: any) => isLeadCounsellorSubmitted(l)).length})
                </button>
              )}

              {/* Clear filters link when any sub-filter or search is active */}
              {((statusFilter === 'fresher' && freshSubFilter !== 'all') ||
                (statusFilter === 'followups' && followUpSubFilter !== 'all') ||
                searchTerm.trim().length > 0) && (
                <button
                  type="button"
                  onClick={() => {
                    setFreshSubFilter('all');
                    setFollowUpSubFilter('all');
                    setSearchTerm('');
                  }}
                  style={{
                    background: 'transparent',
                    border: 'none',
                    color: '#64748B',
                    fontSize: '12.5px',
                    fontWeight: 600,
                    cursor: 'pointer',
                    padding: '4px 8px',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px',
                  }}
                >
                  × Clear filters
                </button>
              )}
            </div>
          </div>
        ) : (
        <>
        <div className="card-header" style={{ flexWrap: 'wrap', gap: '10px' }}>
          <div>
            <h3 className="card-title"><CrmIcon name="clipboard" size={16} /> Student &amp; Parent Lead Management</h3>
            <span className="card-subtitle">
              Full lead dossier, 8-criteria school matching, 12-stage Kanban pipeline, ACID merge &amp; 90-90-90-360 lifecycle
            </span>
          </div>
          <div className="leads-header-actions">
            <button
              className={`btn btn-sm ${viewMode === 'table' ? 'btn-navy' : 'btn-outline'}`}
              onClick={() => setViewMode('table')}
            >
              <CrmIcon name="file-text" size={15} /> <span>Table View</span>
            </button>
            <button
              className={`btn btn-sm ${viewMode === 'kanban' ? 'btn-navy' : 'btn-outline'}`}
              onClick={() => setViewMode('kanban')}
            >
              <CrmIcon name="folder-open" size={15} /> <span>12-Stage Kanban</span>
            </button>
            {hasRole(user?.role, 'SUPER_ADMIN', 'SENIOR_MANAGER') && (
              <button
                className="btn btn-sm btn-warning"
                onClick={() => setShowMergeModal(true)}
              >
                <CrmIcon name="git-merge" size={15} /> <span>ACID Merge Duplicates</span>
              </button>
            )}
            <button
              className="btn btn-sm btn-success"
              style={{ display: 'flex', alignItems: 'center', gap: '6px' }}
              title="Download Leads Excel (Image 2 format with 0 duplicates)"
              onClick={async () => {
                try {
                  await downloadApiFile(
                    '/reports/leads?format=excel',
                    'Student_Leads_Master.xlsx'
                  );
                  onShowToast('Student Leads Excel report downloaded successfully!', 'success');
                } catch (err: any) {
                  onShowToast(err?.message || 'Failed to download Leads Excel.', 'danger');
                }
              }}
            >
              <CrmIcon name="download" size={15} /> <span>Export Leads (.xlsx)</span>
            </button>
            <button
              className="btn btn-sm btn-primary"
              style={{ background: '#0D9488', borderColor: '#0D9488', display: 'flex', alignItems: 'center', gap: '6px' }}
              title="Download All-Time Permanent Database of Leads"
              onClick={async () => {
                try {
                  await downloadApiFile(
                    '/reports/leads?format=excel&all_time=true',
                    'Student_Leads_AllTime_Permanent.xlsx'
                  );
                  onShowToast('All-Time Permanent Leads Excel downloaded successfully!', 'success');
                } catch (err: any) {
                  onShowToast(err?.message || 'Failed to download All-Time Leads.', 'danger');
                }
              }}
            >
              <CrmIcon name="database" size={15} /> <span>All-Time Leads (.xlsx)</span>
            </button>
            <button className="btn btn-sm btn-primary" onClick={onOpenNewLead}>
              <CrmIcon name="plus" size={15} /> <span>Add Student Lead</span>
            </button>
          </div>
        </div>

        {/* Filter bar */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '10px',
            marginBottom: '14px',
          }}
        >
          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
            {(['all', 'active', 'expired', 'suspended', 'reopened', 'merged'] as const).map((tab) => (
              <button
                key={tab}
                className={`btn btn-sm ${statusFilter === tab ? 'btn-primary' : 'btn-outline'}`}
                onClick={() => setStatusFilter(tab)}
                style={{ textTransform: 'capitalize' }}
              >
                {tab}
              </button>
            ))}
          </div>
          <input
            type="text"
            className="form-control"
            style={{ maxWidth: '280px' }}
            placeholder="Search student, LD ID, phone, city..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
          />
        </div>
        </>
        )}

        {isTodaysWorkView &&
          (isAdminUser ? adminWorkTab === 'followups' : managerSubTab === 'default' && statusFilter === 'followups') &&
          followUpSubFilter === 'lead' && (
            <div
              style={{
                padding: '10px 18px',
                background: '#F8FAFC',
                borderBottom: '1px solid #E2E8F0',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: '10px',
                flexWrap: 'wrap',
              }}
            >
              <div style={{ fontSize: '12px', fontWeight: 700, color: '#334155' }}>
                Lead Follow-up Schedule — Showing leads with scheduled callback dates (completed calls auto-removed)
              </div>
              <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                {(
                  [
                    { key: 'all', label: 'All Scheduled' },
                    { key: 'today', label: "Today's Date" },
                    { key: 'upcoming', label: 'Upcoming Dates' },
                    { key: 'overdue', label: 'Overdue' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => setLeadFollowUpDateFilter(opt.key)}
                    style={{
                      padding: '4px 10px',
                      borderRadius: '8px',
                      fontSize: '11.5px',
                      fontWeight: 700,
                      cursor: 'pointer',
                      border: leadFollowUpDateFilter === opt.key ? '1.5px solid #2563EB' : '1px solid #CBD5E1',
                      background: leadFollowUpDateFilter === opt.key ? '#2563EB' : '#FFFFFF',
                      color: leadFollowUpDateFilter === opt.key ? '#FFFFFF' : '#334155',
                    }}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          )}

        {/* Admin Missed / Ignored Follow-up Calls Tracker */}
        {isTodaysWorkView &&
          isAdminUser &&
          adminWorkTab === 'followups' &&
          followUpSubFilter === 'lead' &&
          missedFollowUpsByManager.total > 0 && (
            <div
              style={{
                padding: '10px 18px',
                background: '#FEF2F2',
                borderBottom: '1px solid #FECACA',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: '10px',
                flexWrap: 'wrap',
              }}
            >
              <div style={{ fontSize: '12px', fontWeight: 800, color: '#991B1B' }}>
                Missed / Ignored Parent Follow-up Calls ({missedFollowUpsByManager.total} Overdue):
              </div>
              <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
                {missedFollowUpsByManager.managers.map((m) => (
                  <button
                    key={m.name}
                    type="button"
                    onClick={() => setLeadFollowUpDateFilter('overdue')}
                    style={{
                      padding: '3px 9px',
                      borderRadius: '999px',
                      border: '1px solid #FCA5A5',
                      background: '#FFFFFF',
                      color: '#B91C1C',
                      fontSize: '11.5px',
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
                  >
                    {m.name}: {m.count} Missed
                  </button>
                ))}
              </div>
            </div>
          )}

        {isTodaysWorkView && (isAdminUser ? adminWorkTab === 'followups' : (managerSubTab === 'default' && statusFilter === 'followups')) && followUpSubFilter === 'visit' ? (
          <div style={{ padding: '14px 18px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap', marginBottom: '12px' }}>
              <div>
                <h4 style={{ margin: 0, fontSize: '14.5px', fontWeight: 800, color: '#0F172A' }}>
                  School Visiting — Missed (Did Not Attend) &amp; Scheduled Visits
                </h4>
                <div style={{ fontSize: '12px', color: '#64748B', marginTop: '2px' }}>
                  Parents who booked a school visit but did not attend appear highlighted so you can immediately follow up &amp; reschedule.
                </div>
              </div>
              <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                {([
                  { key: 'all', icon: null, label: `All Visits (${scopedToursList.length})` },
                  { key: 'missed', icon: 'alert' as const, label: `Did Not Visit / Missed (${scopedToursList.filter((t: any) => isTourMissedNoShow(t)).length})` },
                  { key: 'upcoming', icon: 'calendar' as const, label: `Scheduled / Completed (${scopedToursList.filter((t: any) => !isTourMissedNoShow(t)).length})` },
                ] as const).map((pill) => (
                  <button
                    key={pill.key}
                    type="button"
                    onClick={() => setVisitSubFilter(pill.key)}
                    style={{
                      padding: '5px 11px',
                      borderRadius: '8px',
                      fontSize: '12px',
                      fontWeight: 700,
                      cursor: 'pointer',
                      border: visitSubFilter === pill.key ? '1.5px solid #D97706' : '1px solid #E2E8F0',
                      background: visitSubFilter === pill.key ? '#FEF3C7' : '#FFFFFF',
                      color: visitSubFilter === pill.key ? '#92400E' : '#334155',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px',
                    }}
                  >
                    {pill.icon && <CrmIcon name={pill.icon} size={13} />}
                    <span>{pill.label}</span>
                  </button>
                ))}
              </div>
            </div>
            <div className="table-container">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Lead ID</th>
                    <th>Student &amp; Parent</th>
                    <th>School &amp; Visit Mode</th>
                    <th>Scheduled Date &amp; Time</th>
                    <th>Attendance / Status</th>
                    <th>Remarks &amp; Reason</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {(() => {
                    const q = searchTerm.trim().toLowerCase();
                    const visitRows = scopedToursList
                      .filter((t: any) => {
                        const missed = isTourMissedNoShow(t);
                        if (visitSubFilter === 'missed' && !missed) return false;
                        if (visitSubFilter === 'upcoming' && missed) return false;
                        if (!q) return true;
                        return `${t.lead?.leadNumber || ''} ${t.lead?.studentName || ''} ${t.lead?.parentName || ''} ${t.lead?.parentPhone || ''} ${t.school?.name || t.schoolName || ''}`
                          .toLowerCase()
                          .includes(q);
                      })
                      .sort((a: any, b: any) => Number(isTourMissedNoShow(b)) - Number(isTourMissedNoShow(a)));

                    if (visitRows.length === 0) {
                      return (
                        <tr>
                          <td colSpan={7} style={{ textAlign: 'center', padding: '32px', color: '#64748B' }}>
                            No school visit or missed-visit records found in this view.
                          </td>
                        </tr>
                      );
                    }

                    return visitRows.map((t: any) => {
                      const missed = isTourMissedNoShow(t);
                      const isCompleted = String(t.status || '').toUpperCase() === 'COMPLETED';
                      const matchedLead = leads.find((l: any) => l.id === t.leadId);
                      const phone = t.lead?.parentPhone || matchedLead?.parentPhone || matchedLead?.mobile || '';
                      return (
                        <tr key={t.id} style={missed ? { background: '#FFFDF7' } : undefined}>
                          <td style={{ fontWeight: 700, color: '#0F172A', whiteSpace: 'nowrap' }}>
                            {t.lead?.leadNumber || matchedLead?.leadNumber || '—'}
                          </td>
                          <td>
                            <div style={{ fontWeight: 700, color: '#0F172A', fontSize: '13px' }}>
                              {t.lead?.studentName || matchedLead?.studentName || 'Student'}
                            </div>
                            <div style={{ fontSize: '11.5px', color: '#64748B' }}>
                              {t.lead?.parentName || matchedLead?.parentName || 'Parent'} &bull; {phone || 'N/A'}
                            </div>
                          </td>
                          <td>
                            <div style={{ fontWeight: 700, color: '#1E293B', fontSize: '12.5px' }}>
                              {t.school?.name || t.schoolName || 'School'}
                            </div>
                            <span style={{ fontSize: '11px', fontWeight: 600, color: '#475569', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                              <CrmIcon name={t.tourType === 'VISIT_PHYSICAL' ? 'school' : 'laptop'} size={12} />
                              {t.tourType === 'VISIT_PHYSICAL' ? 'Physical Campus Visit' : 'Online Zoom Tour'}
                            </span>
                          </td>
                          <td style={{ whiteSpace: 'nowrap', fontSize: '12px', color: '#334155', fontWeight: 600 }}>
                            {t.scheduledAt
                              ? new Date(t.scheduledAt).toLocaleString('en-IN', {
                                  day: '2-digit',
                                  month: 'short',
                                  year: 'numeric',
                                  hour: '2-digit',
                                  minute: '2-digit',
                                  hour12: true,
                                })
                              : '—'}
                          </td>
                          <td style={{ whiteSpace: 'nowrap' }}>
                            {missed ? (
                              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '3px 9px', borderRadius: '999px', fontSize: '11px', fontWeight: 800, background: '#FEE2E2', color: '#B91C1C', border: '1px solid #FECACA' }}>
                                <CrmIcon name="alert" size={11} color="#B91C1C" /> Did Not Attend (Missed Visit)
                              </span>
                            ) : isCompleted ? (
                              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '3px 9px', borderRadius: '999px', fontSize: '11px', fontWeight: 800, background: '#DCFCE7', color: '#15803D', border: '1px solid #BBF7D0' }}>
                                <CrmIcon name="check-circle" size={11} color="#15803D" /> Visit Completed
                              </span>
                            ) : (
                              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '3px 9px', borderRadius: '999px', fontSize: '11px', fontWeight: 800, background: '#EFF6FF', color: '#1D4ED8', border: '1px solid #BFDBFE' }}>
                                <CrmIcon name="calendar" size={11} color="#1D4ED8" /> {t.status || 'SCHEDULED'}
                              </span>
                            )}
                          </td>
                          <td
                            style={{
                              minWidth: '190px',
                              maxWidth: '240px',
                              fontSize: '12px',
                              color: '#475569',
                              whiteSpace: 'normal',
                              wordBreak: 'break-word',
                              lineHeight: 1.4,
                            }}
                          >
                            {t.postTourFeedback || (missed ? 'Scheduled date passed — call parent to reschedule.' : 'Scheduled visit pending')}
                          </td>
                          <td style={{ whiteSpace: 'nowrap', minWidth: '175px', verticalAlign: 'middle' }}>
                            <div style={{ display: 'flex', gap: '8px', flexWrap: 'nowrap', alignItems: 'center' }}>
                              {phone && (
                                <a
                                  href={`tel:${phone.replace(/\s+/g, '')}`}
                                  onClick={() => {
                                    if (matchedLead) {
                                      setActiveCallLead({ lead: matchedLead, startedAt: Date.now() });
                                      setActiveCallSec(0);
                                    }
                                  }}
                                  className="btn btn-sm btn-outline"
                                  style={{
                                    textDecoration: 'none',
                                    fontSize: '11.5px',
                                    flexShrink: 0,
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '4px',
                                    padding: '5px 10px',
                                  }}
                                >
                                  <CrmIcon name="phone" size={13} /> Call
                                </a>
                              )}
                              {matchedLead && (
                                <button
                                  type="button"
                                  className="btn btn-sm btn-primary"
                                  style={{
                                    fontSize: '11.5px',
                                    flexShrink: 0,
                                    whiteSpace: 'nowrap',
                                    padding: '5px 11px',
                                  }}
                                  onClick={() => setSelectedLead(matchedLead)}
                                >
                                  Open Dossier
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    });
                  })()}
                </tbody>
              </table>
            </div>
          </div>
        ) : isTodaysWorkView && (isAdminUser ? adminWorkTab === 'followups' : (managerSubTab === 'default' && statusFilter === 'followups')) && followUpSubFilter === 'fees' ? (
          <div style={{ padding: '14px 18px' }}>
            {(() => {
              const q = searchTerm.trim().toLowerCase();
              const enrichedFees = scopedAdmissionsList.map((adm: any) => {
                const insts = Array.isArray(adm.installments) ? adm.installments : [];
                const agreed = Number(adm.feeAgreed || adm.confirmedRevenue || 0);
                const paidInsts = insts.filter((i: any) => String(i.status || '').toUpperCase() === 'PAID');
                const paidSumFromInst = paidInsts.reduce((s: number, i: any) => s + Number(i.amount || 0), 0);
                const isSingleFullStatus = ['admitted', 'enrolled', 'fee_paid', 'confirmed'].includes(
                  String(adm.stage || adm.status || '').toLowerCase(),
                );
                const totalPaid = insts.length > 0 ? paidSumFromInst : isSingleFullStatus ? agreed : 0;
                const totalFee = Math.max(agreed, insts.reduce((s: number, i: any) => s + Number(i.amount || 0), 0));
                const balance = Math.max(0, totalFee - totalPaid);
                const isInstallmentPlan = insts.length > 1;
                const isFullPaid = totalFee > 0 && balance === 0 && (insts.length <= 1 || paidInsts.length === insts.length);
                const latestPaidObj = [...paidInsts].sort(
                  (a: any, b: any) => new Date(b.paidAt || b.updatedAt || 0).getTime() - new Date(a.paidAt || a.updatedAt || 0).getTime(),
                )[0];
                const lastDate = latestPaidObj?.paidAt || adm.confirmedAt || adm.admissionDate || adm.updatedAt || adm.createdAt;
                return { adm, insts, paidInsts, totalFee, totalPaid, balance, isInstallmentPlan, isFullPaid, lastDate };
              });

              const totalCollectedAll = enrichedFees.reduce((s, r) => s + r.totalPaid, 0);
              const totalPendingAll = enrichedFees.reduce((s, r) => s + r.balance, 0);
              const fullPaidCount = enrichedFees.filter((r) => r.isFullPaid).length;
              const installmentCount = enrichedFees.filter((r) => r.isInstallmentPlan).length;

              const feeRows = enrichedFees.filter((r) => {
                if (feeSubFilter === 'full' && !r.isFullPaid) return false;
                if (feeSubFilter === 'installment' && !r.isInstallmentPlan) return false;
                if (feeSubFilter === 'pending' && r.balance <= 0) return false;
                if (!q) return true;
                const hay = `${r.adm.admissionNumber || ''} ${r.adm.leadId?.leadId || ''} ${r.adm.studentName || ''} ${r.adm.parentName || ''} ${r.adm.schoolId?.name || ''} ${r.adm.leadId?.parentId?.mobile || ''}`.toLowerCase();
                return hay.includes(q);
              });

              return (
                <>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap', marginBottom: '12px' }}>
                    <div>
                      <h4 style={{ margin: 0, fontSize: '14.5px', fontWeight: 800, color: '#0F172A' }}>
                        Fees Record — Complete Fee Structure, Installments &amp; Payment Date/Time
                      </h4>
                      <div style={{ fontSize: '12px', color: '#64748B', marginTop: '2px' }}>
                        Full payment vs Installment breakdown with exact payment date, time, UTR &amp; pending balance.
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
                      <span style={{ fontSize: '12px', fontWeight: 700, padding: '4px 10px', borderRadius: '8px', background: '#DCFCE7', color: '#15803D' }}>
                        Paid: ₹{totalCollectedAll.toLocaleString('en-IN')}
                      </span>
                      <span style={{ fontSize: '12px', fontWeight: 700, padding: '4px 10px', borderRadius: '8px', background: '#FEF3C7', color: '#B45309' }}>
                        Pending: ₹{totalPendingAll.toLocaleString('en-IN')}
                      </span>
                    </div>
                  </div>

                  <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: '12px' }}>
                    {([
                      { key: 'all', icon: null, label: `All Fee Records (${enrichedFees.length})` },
                      { key: 'full', icon: 'check-circle' as const, label: `Full Fees Paid (${fullPaidCount})` },
                      { key: 'installment', icon: 'bar-chart' as const, label: `Installment Plan (${installmentCount})` },
                      { key: 'pending', icon: 'clock' as const, label: `Balance Pending (${enrichedFees.filter((r) => r.balance > 0).length})` },
                    ] as const).map((pill) => (
                      <button
                        key={pill.key}
                        type="button"
                        onClick={() => setFeeSubFilter(pill.key)}
                        style={{
                          padding: '5px 11px',
                          borderRadius: '8px',
                          fontSize: '12px',
                          fontWeight: 700,
                          cursor: 'pointer',
                          border: feeSubFilter === pill.key ? '1.5px solid #16A34A' : '1px solid #E2E8F0',
                          background: feeSubFilter === pill.key ? '#DCFCE7' : '#FFFFFF',
                          color: feeSubFilter === pill.key ? '#15803D' : '#334155',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '5px',
                        }}
                      >
                        {pill.icon && <CrmIcon name={pill.icon} size={13} />}
                        <span>{pill.label}</span>
                      </button>
                    ))}
                  </div>

                  <div className="table-container">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Lead ID &amp; App</th>
                          <th>Student &amp; Parent</th>
                          <th>School &amp; Fee Plan</th>
                          <th>Complete Fee Structure &amp; Installment Breakdown</th>
                          <th>Payment Date &amp; Time</th>
                          <th>Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {feeRows.length === 0 ? (
                          <tr>
                            <td colSpan={6} style={{ textAlign: 'center', padding: '32px', color: '#64748B' }}>
                              No fee or installment records match your filter.
                            </td>
                          </tr>
                        ) : (
                          feeRows.map(({ adm, insts, paidInsts, totalFee, totalPaid, balance, isInstallmentPlan, isFullPaid, lastDate }) => {
                            const leadRefId = adm.leadId?.id || adm.leadId?._id || (typeof adm.leadId === 'string' ? adm.leadId : '');
                            const matchedLead = leads.find((l: any) => l.id === leadRefId);
                            const phone = adm.leadId?.parentId?.mobile || matchedLead?.parentPhone || matchedLead?.mobile || '';
                            return (
                              <tr key={adm.id}>
                                <td style={{ whiteSpace: 'nowrap', verticalAlign: 'top' }}>
                                  <div style={{ fontWeight: 700, color: '#0F172A' }}>{adm.leadId?.leadId || matchedLead?.leadNumber || '—'}</div>
                                  <div style={{ fontSize: '11px', color: '#2563EB', fontWeight: 700 }}>{adm.admissionNumber || adm.appId || '—'}</div>
                                </td>
                                <td style={{ verticalAlign: 'top' }}>
                                  <div style={{ fontWeight: 700, color: '#0F172A', fontSize: '13px' }}>{adm.studentName || adm.leadId?.studentName}</div>
                                  <div style={{ fontSize: '11.5px', color: '#64748B' }}>
                                    {adm.parentName || adm.leadId?.parentId?.name || 'Parent'} {phone ? `• ${phone}` : ''}
                                  </div>
                                  <div style={{ fontSize: '11px', color: '#475569' }}>{adm.admissionClass || 'Class'}</div>
                                </td>
                                <td style={{ verticalAlign: 'top' }}>
                                  <div style={{ fontWeight: 700, color: '#1E293B', fontSize: '12.5px' }}>{adm.schoolId?.name || 'School'}</div>
                                  <span
                                    style={{
                                      display: 'inline-block',
                                      marginTop: '4px',
                                      padding: '2px 8px',
                                      borderRadius: '999px',
                                      fontSize: '11px',
                                      fontWeight: 800,
                                      background: isFullPaid ? '#DCFCE7' : isInstallmentPlan ? '#EFF6FF' : '#FEF3C7',
                                      color: isFullPaid ? '#15803D' : isInstallmentPlan ? '#1D4ED8' : '#B45309',
                                    }}
                                  >
                                    {isFullPaid
                                      ? '✓ Full Payment Completed'
                                      : isInstallmentPlan
                                        ? `Installment Plan (${paidInsts.length}/${insts.length} Paid)`
                                        : 'Payment Pending / Partial'}
                                  </span>
                                </td>
                                <td style={{ minWidth: '300px', verticalAlign: 'top' }}>
                                  <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', fontSize: '11.5px', fontWeight: 700, marginBottom: '6px' }}>
                                    <span style={{ color: '#0F172A' }}>Total: ₹{totalFee.toLocaleString('en-IN')}</span>
                                    <span style={{ color: '#15803D' }}>Paid: ₹{totalPaid.toLocaleString('en-IN')}</span>
                                    <span style={{ color: balance > 0 ? '#DC2626' : '#15803D' }}>
                                      Due: ₹{balance.toLocaleString('en-IN')}
                                    </span>
                                  </div>
                                  {insts.length > 0 ? (
                                    <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                                      {insts.map((inst: any, i: number) => {
                                        const isP = String(inst.status || '').toUpperCase() === 'PAID';
                                        const dt = inst.paidAt || inst.dueDate;
                                        return (
                                          <div
                                            key={inst.id || i}
                                            style={{
                                              display: 'flex',
                                              justifyContent: 'space-between',
                                              alignItems: 'center',
                                              gap: '8px',
                                              padding: '4px 8px',
                                              borderRadius: '7px',
                                              background: isP ? '#F0FDF4' : '#F8FAFC',
                                              border: isP ? '1px solid #BBF7D0' : '1px solid #E2E8F0',
                                              fontSize: '11px',
                                            }}
                                          >
                                            <div>
                                              <strong style={{ color: '#0F172A' }}>{inst.title || `Installment #${inst.installmentNumber}`}</strong>
                                              <span style={{ color: '#64748B', marginLeft: '6px' }}>
                                                {dt ? new Date(dt).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true }) : ''}
                                              </span>
                                              {inst.utrNumber && <span style={{ color: '#475569', marginLeft: '5px' }}>({inst.paymentMode || 'UTR'}: {inst.utrNumber})</span>}
                                            </div>
                                            <div style={{ whiteSpace: 'nowrap', fontWeight: 800, color: isP ? '#15803D' : '#B45309' }}>
                                              ₹{Number(inst.amount || 0).toLocaleString('en-IN')} ({isP ? 'PAID' : inst.status || 'PENDING'})
                                            </div>
                                          </div>
                                        );
                                      })}
                                    </div>
                                  ) : (
                                    <div style={{ fontSize: '11.5px', color: '#475569', padding: '5px 8px', borderRadius: '7px', background: '#F8FAFC', border: '1px solid #E2E8F0' }}>
                                      {isFullPaid ? 'Single Lump-Sum Full Payment Completed' : 'Full Fee Structure Agreed'} — ₹{totalFee.toLocaleString('en-IN')}
                                      {adm.receiptNumber ? ` • Receipt: ${adm.receiptNumber}` : ''}
                                    </div>
                                  )}
                                </td>
                                <td style={{ whiteSpace: 'nowrap', fontSize: '11.5px', color: '#334155', verticalAlign: 'top', fontWeight: 600 }}>
                                  {lastDate
                                    ? new Date(lastDate).toLocaleString('en-IN', {
                                        day: '2-digit',
                                        month: 'short',
                                        year: 'numeric',
                                        hour: '2-digit',
                                        minute: '2-digit',
                                        hour12: true,
                                      })
                                    : '—'}
                                </td>
                                <td style={{ whiteSpace: 'nowrap', verticalAlign: 'top' }}>
                                  {matchedLead && (
                                    <button
                                      type="button"
                                      className="btn btn-sm btn-primary"
                                      onClick={() => setSelectedLead(matchedLead)}
                                    >
                                      Open Dossier
                                    </button>
                                  )}
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </>
              );
            })()}
          </div>
        ) : isTodaysWorkView && (isAdminUser ? adminWorkTab === 'followups' : (managerSubTab === 'default' && statusFilter === 'followups')) && followUpSubFilter === 'feedback' ? (
          <div className="table-container">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Lead ID</th>
                  <th>Student &amp; Parent</th>
                  <th>Call Outcome &amp; Duration</th>
                  <th>Feedback &amp; Comment</th>
                  <th>Logged By &amp; Time</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {loadingFeedbackLogs ? (
                  <tr>
                    <td colSpan={6} style={{ textAlign: 'center', padding: '32px', color: '#64748B' }}>
                      Loading feedback &amp; comments...
                    </td>
                  </tr>
                ) : (
                  (() => {
                    const q = searchTerm.trim().toLowerCase();
                    const rows = feedbackCallLogs.filter((c: any) => {
                      if (isAdminUser && selectedManagerFilter !== 'ALL' && c.callerId !== selectedManagerFilter) {
                        return false;
                      }
                      return !q
                        ? true
                        : `${c.leadNumber} ${c.studentName} ${c.parentName} ${c.mobile} ${c.notes} ${c.outcome} ${c.callerName}`
                            .toLowerCase()
                            .includes(q);
                    });
                    if (rows.length === 0) {
                      return (
                        <tr>
                          <td colSpan={6} style={{ textAlign: 'center', padding: '36px', color: '#64748B' }}>
                            No parent feedback &amp; comments recorded yet. Once a manager saves call feedback, it will appear here immediately.
                          </td>
                        </tr>
                      );
                    }
                    return rows.map((c: any) => {
                      const matchedLead = leads.find((l: any) => l.id === c.leadId);
                      const mins = Math.floor((c.durationSeconds || 0) / 60);
                      const secs = (c.durationSeconds || 0) % 60;
                      const durStr = mins > 0 ? `${mins}m ${String(secs).padStart(2, '0')}s` : `${secs}s`;
                      return (
                        <tr key={c.id}>
                          <td style={{ fontWeight: 700, color: '#0F172A', whiteSpace: 'nowrap' }}>{c.leadNumber}</td>
                          <td>
                            <div style={{ fontWeight: 700, color: '#0F172A', fontSize: '13px' }}>{c.studentName}</div>
                            <div style={{ fontSize: '11.5px', color: '#64748B' }}>
                              {c.parentName} &bull; {c.mobile}
                            </div>
                          </td>
                          <td>
                            <span
                              style={{
                                display: 'inline-block',
                                padding: '3px 9px',
                                borderRadius: '999px',
                                fontSize: '11.5px',
                                fontWeight: 700,
                                background: '#F3E8FF',
                                color: '#7C3AED',
                                border: '1px solid #E9D5FF',
                                textTransform: 'capitalize',
                              }}
                            >
                              {String(c.outcome || 'connected').replace(/_/g, ' ')}
                            </span>
                            <div style={{ fontSize: '11px', color: '#64748B', marginTop: '3px' }}>
                              Talk Time: <strong>{durStr}</strong>
                            </div>
                          </td>
                          <td style={{ maxWidth: '320px', fontSize: '12.5px', color: '#1E293B', lineHeight: 1.45 }}>
                            {c.notes || <span style={{ color: '#94A3B8' }}>No notes written</span>}
                          </td>
                          <td style={{ whiteSpace: 'nowrap' }}>
                            <div style={{ fontWeight: 700, fontSize: '12.5px', color: '#0F172A' }}>{c.callerName}</div>
                            <div style={{ fontSize: '11px', color: '#64748B' }}>
                              {c.calledAt
                                ? new Date(c.calledAt).toLocaleString('en-IN', {
                                    day: '2-digit',
                                    month: 'short',
                                    hour: '2-digit',
                                    minute: '2-digit',
                                    hour12: true,
                                  })
                                : '—'}
                            </div>
                          </td>
                          <td style={{ whiteSpace: 'nowrap' }}>
                            {matchedLead && (
                              <button
                                type="button"
                                className="btn btn-sm btn-primary"
                                onClick={() => setSelectedLead(matchedLead)}
                                style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}
                              >
                                <CrmIcon name="folder-open" size={14} /> Open Dossier
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    });
                  })()
                )}
              </tbody>
            </table>
          </div>
        ) : isTodaysWorkView && isAdminUser ? (
          /* Admin Today's Work Dedicated 6/7-Column Tracking Table (Dedicated NEXT FOLLOW-UP col in Lead Follow-up — Image 3) */
          (() => {
            const showNextFollowUpCol = adminWorkTab === 'followups' && followUpSubFilter === 'lead';
            return (
          <div className="table-container">
            <table className="data-table">
              <thead>
                <tr>
                  <th>LEAD ID</th>
                  <th>STUDENT &amp; SOURCE</th>
                  {showNextFollowUpCol && <th>NEXT FOLLOW-UP</th>}
                  <th>ASSIGNED MANAGER &amp; NOTIFICATION</th>
                  <th>CALL STATUS &amp; TALK CHECK</th>
                  <th>STAGE &amp; SCORE</th>
                  <th>ACTIONS</th>
                </tr>
              </thead>
              <tbody>
                {displayLeads.length === 0 ? (
                  <tr>
                    <td colSpan={showNextFollowUpCol ? 7 : 6} style={{ textAlign: 'center', color: '#64748B', padding: '28px' }}>
                      No leads found in this view.
                    </td>
                  </tr>
                ) : (
                  displayLeads.map((l: any) => {
                    const scoreVal = Number(l.leadScore ?? l.score ?? 0);
                    const leadCalls = feedbackCallLogs.filter((c: any) => c.leadId === l.id);
                    const lastCall = leadCalls[0];
                    const mgrName =
                      lastCall?.callerName ||
                      l.assignedManager?.fullName ||
                      l.assignedManagerName ||
                      allManagersList.find((m) => m.id === l.assignedManagerId)?.fullName ||
                      'Unassigned';
                    const counsellorName = l.assignedCounsellor?.fullName || l.createdByName || 'Counsellor';
                    const isTodayCreated = l.createdAt && new Date(l.createdAt).getTime() >= startOfTodayMs;
                    const notifTime = l.createdAt
                      ? new Date(l.createdAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true })
                      : '—';
                    const stLower = String(l.status || '').toLowerCase();
                    const isWorked =
                      (stLower !== 'new' && stLower !== 'new_lead') ||
                      leadCalls.some((c: any) => Number(c.durationSeconds || 0) >= 30);
                    const isUnanswered = isLeadUnansweredFresh(l);
                    const age = getFresherAgeInfo(l);

                    return (
                      <tr key={l.id}>
                        <td style={{ verticalAlign: 'middle', whiteSpace: 'nowrap' }}>
                          <div style={{ fontWeight: 700, fontSize: '12.5px', color: '#0F172A' }}>
                            {l.leadNumber || l.id.slice(0, 8)}
                          </div>
                          <div style={{ display: 'flex', gap: '4px', marginTop: '3px', alignItems: 'center' }}>
                            <span style={{ fontSize: '10px', padding: '1px 6px', borderRadius: '999px', background: '#F1F5F9', color: '#64748B', fontWeight: 600 }}>
                              v{l.version || 1}
                            </span>
                            {isTodayCreated && (
                              <span style={{ fontSize: '10px', padding: '1px 6px', borderRadius: '999px', background: '#DBEAFE', color: '#1D4ED8', fontWeight: 700 }}>
                                New
                              </span>
                            )}
                          </div>
                        </td>
                        <td style={{ verticalAlign: 'middle' }}>
                          <div style={{ fontWeight: 700, fontSize: '13px', color: '#0F172A' }}>{l.studentName}</div>
                          <div style={{ fontSize: '11.5px', color: '#64748B', marginTop: '2px' }}>
                            {l.admissionClass || 'Class 6'} &bull; {l.preferredBoard || 'CBSE'}
                          </div>
                          <div style={{ fontSize: '11px', color: '#475569', marginTop: '1px' }}>
                            Submitted by {counsellorName}
                          </div>
                          {isTodayCreated && (
                            <div style={{ fontSize: '10.5px', color: '#DC2626', fontWeight: 700, marginTop: '1px' }}>
                              New Submission
                            </div>
                          )}
                        </td>
                        {showNextFollowUpCol && (
                          <td style={{ verticalAlign: 'middle' }}>
                            {(() => {
                              const fMeta = getFollowUpDateMeta(l.nextFollowUpAt || l.nextFollowUpDate);
                              if (!fMeta) return <span style={{ fontSize: '11.5px', color: '#94A3B8' }}>Not set</span>;
                              return (
                                <span
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '6px',
                                    padding: '6px 10px',
                                    borderRadius: '10px',
                                    fontSize: '11.5px',
                                    fontWeight: 700,
                                    lineHeight: 1.35,
                                    background: fMeta.bg,
                                    color: fMeta.color,
                                    border: `1px solid ${fMeta.border}`,
                                    maxWidth: '185px',
                                    whiteSpace: 'normal',
                                    wordBreak: 'break-word',
                                    boxSizing: 'border-box',
                                  }}
                                >
                                  <span style={{ flexShrink: 0, display: 'inline-flex' }}>
                                    <CrmIcon name="calendar" size={13} color={fMeta.color} />
                                  </span>
                                  <span style={{ minWidth: 0 }}>{fMeta.isOverdue ? `Overdue: ${fMeta.label}` : fMeta.label}</span>
                                </span>
                              );
                            })()}
                          </td>
                        )}
                        <td style={{ verticalAlign: 'middle' }}>
                          <div style={{ fontWeight: 700, fontSize: '12.5px', color: '#0F172A' }}>{mgrName}</div>
                          <div style={{ fontSize: '11px', color: '#64748B', marginTop: '2px', lineHeight: 1.35 }}>
                            {isTodayCreated ? (
                              <>Form Submitted → Notification Sent ({notifTime})</>
                            ) : (
                              <>Notification Sent: {notifTime} (Read ✓)</>
                            )}
                          </div>
                        </td>
                        <td style={{ verticalAlign: 'middle' }}>
                          {isWorked ? (
                            <>
                              <div style={{ fontWeight: 600, fontSize: '12px', color: '#0F172A' }}>Connected &amp; Spoken</div>
                              <span style={{ display: 'inline-block', marginTop: '4px', fontSize: '10.5px', fontWeight: 700, padding: '2px 8px', borderRadius: '999px', background: '#DCFCE7', color: '#15803D', border: '1px solid #BBF7D0' }}>
                                ✓ Worked (Follow-up set)
                              </span>
                            </>
                          ) : isUnanswered ? (
                            <>
                              <div style={{ fontWeight: 600, fontSize: '12px', color: '#0F172A' }}>No Response / Call Unanswered</div>
                              <span style={{ display: 'inline-block', marginTop: '4px', fontSize: '10.5px', fontWeight: 700, padding: '2px 8px', borderRadius: '999px', background: '#FEF3C7', color: '#B45309', border: '1px solid #FDE68A' }}>
                                ▲ Retained as Fresh Lead (Retry)
                              </span>
                            </>
                          ) : (
                            <>
                              <div style={{ fontWeight: 600, fontSize: '12px', color: '#0F172A' }}>Not Called Yet</div>
                              <span style={{ display: 'inline-block', marginTop: '4px', fontSize: '10.5px', fontWeight: 700, padding: '2px 8px', borderRadius: '999px', background: '#EFF6FF', color: '#1D4ED8', border: '1px solid #BFDBFE' }}>
                                ✓ New Fresh Lead
                              </span>
                            </>
                          )}
                        </td>
                        <td style={{ verticalAlign: 'middle' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '5px', flexWrap: 'wrap' }}>
                            <span style={{ fontSize: '11px', fontWeight: 700, padding: '2px 8px', borderRadius: '999px', background: age.bg, color: age.color, border: `1px solid ${age.border}` }}>
                              {age.label}
                            </span>
                            <button
                              type="button"
                              onClick={() => openScoreModal(l)}
                              style={{ fontSize: '11px', fontWeight: 700, padding: '2px 8px', borderRadius: '999px', background: scoreVal === 0 ? '#FEF3C7' : '#EFF6FF', color: scoreVal === 0 ? '#B45309' : '#1D4ED8', border: '1px solid #DBEAFE', cursor: 'pointer' }}
                            >
                              {scoreVal} pts
                            </button>
                          </div>
                          {scoreVal === 0 && (
                            <div style={{ marginTop: '4px', fontSize: '10px', fontWeight: 700, color: '#B91C1C', background: '#FEF2F2', border: '1px solid #FECACA', borderRadius: '6px', padding: '1px 6px', display: 'inline-block' }}>
                              ▲ Invalid Lead
                            </div>
                          )}
                        </td>
                        <td style={{ verticalAlign: 'middle' }}>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
                            <div style={{ display: 'flex', gap: '5px', flexWrap: 'nowrap' }}>
                              <a
                                href={`tel:${(l.fatherPhone || l.parentPhone || l.mobile || '').replace(/\s+/g, '')}`}
                                onClick={() => {
                                  setActiveCallLead({ lead: l, startedAt: Date.now() });
                                  setActiveCallSec(0);
                                }}
                                style={{ padding: '4px 9px', borderRadius: '7px', border: '1px solid #CBD5E1', background: '#FFFFFF', color: '#1E293B', fontSize: '11px', fontWeight: 700, textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: '4px', whiteSpace: 'nowrap' }}
                              >
                                <CrmIcon name="phone" size={12} /> Call
                              </a>
                              <button
                                type="button"
                                onClick={() => {
                                  setReportOpenWhatsApp(false);
                                  setSelectedReportLead(l);
                                }}
                                style={{ padding: '4px 9px', borderRadius: '7px', border: 'none', background: '#16A34A', color: '#FFFFFF', fontSize: '11px', fontWeight: 700, cursor: 'pointer', whiteSpace: 'nowrap' }}
                              >
                                WhatsApp
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setReportOpenWhatsApp(false);
                                  setSelectedReportLead(l);
                                }}
                                style={{ padding: '4px 9px', borderRadius: '7px', border: 'none', background: '#2563EB', color: '#FFFFFF', fontSize: '11px', fontWeight: 700, cursor: 'pointer', whiteSpace: 'nowrap' }}
                              >
                                View History
                              </button>
                            </div>
                            <div style={{ display: 'flex', gap: '5px', flexWrap: 'nowrap' }}>
                              <button
                                type="button"
                                onClick={() => setSelectedLead(l)}
                                style={{ padding: '4px 9px', borderRadius: '7px', border: '1px solid #CBD5E1', background: '#FFFFFF', color: '#1E293B', fontSize: '11px', fontWeight: 700, cursor: 'pointer', whiteSpace: 'nowrap' }}
                              >
                                Open Dossier
                              </button>
                            </div>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
            );
          })()
        ) : viewMode === 'kanban' ? (
          <KanbanBoard
            leads={displayLeads}
            onRefresh={onRefresh}
            onShowToast={onShowToast}
            onSelectLead={(lead) => setSelectedLead(lead)}
          />
        ) : (
          (() => {
            const showMgrNextFollowUpCol =
              isTodaysWorkView &&
              managerSubTab === 'default' &&
              statusFilter === 'followups' &&
              followUpSubFilter === 'lead';
            return (
          <div className="table-container">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Lead ID</th>
                  <th>Student &amp; Class</th>
                  {showMgrNextFollowUpCol && <th>Next Follow-up</th>}
                  <th>Parent Contact</th>
                  <th>Stage &amp; Score</th>
                  <th>Status / Cycle</th>
                  {isTodaysWorkView && isAdminUser && <th>Worked By</th>}
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {displayLeads.length === 0 ? (
                  <tr>
                    <td colSpan={(isTodaysWorkView && isAdminUser ? 7 : 6) + (showMgrNextFollowUpCol ? 1 : 0)} style={{ textAlign: 'center', color: '#64748B', padding: '24px' }}>
                      No leads found in "{statusFilter}" view.
                    </td>
                  </tr>
                ) : (
                  displayLeads.map((l: any) => {
                    const scoreVal = Number(l.leadScore ?? l.score ?? 0);
                    const scoreBadgeBg =
                      scoreVal >= 80 ? '#ECFDF5' : scoreVal >= 55 ? '#EFF6FF' : '#FFFBEB';
                    const scoreBadgeBorder =
                      scoreVal >= 80 ? '#A7F3D0' : scoreVal >= 55 ? '#BFDBFE' : '#FDE68A';
                    const scoreBadgeText =
                      scoreVal >= 80 ? '#047857' : scoreVal >= 55 ? '#1D4ED8' : '#B45309';

                    return (
                    <tr key={l.id} style={{ borderBottom: '1px solid #F1F5F9', transition: 'background 0.15s ease' }}>
                      <td style={{ verticalAlign: 'middle' }}>
                        <div style={{ fontWeight: 700, color: '#0F172A', fontSize: '13px', letterSpacing: '0.01em' }}>
                          {l.leadNumber || l.id?.slice(0, 8)}
                        </div>
                        <span
                          style={{
                            display: 'inline-block',
                            marginTop: '2px',
                            padding: '1px 6px',
                            borderRadius: '999px',
                            fontSize: '10px',
                            fontWeight: 600,
                            background: '#F1F5F9',
                            color: '#64748B',
                          }}
                        >
                          v{l.version || 1}
                        </span>
                      </td>
                      <td style={{ verticalAlign: 'middle' }}>
                        <div style={{ fontWeight: 700, color: '#0F172A', fontSize: '13.5px' }}>{l.studentName}</div>
                        <div style={{ fontSize: '11.5px', color: '#64748B', marginTop: '2px' }}>
                          {l.admissionClass || 'Class 6'} &bull; {l.preferredBoard || 'CBSE'} &bull;{' '}
                          {l.city || 'Uttarakhand'}
                        </div>
                      </td>
                      {showMgrNextFollowUpCol && (
                        <td style={{ verticalAlign: 'middle' }}>
                          {(() => {
                            const fMeta = getFollowUpDateMeta(l.nextFollowUpAt || l.nextFollowUpDate);
                            if (!fMeta) return <span style={{ fontSize: '11.5px', color: '#94A3B8' }}>Not set</span>;
                            return (
                              <span
                                style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '6px',
                                  padding: '6px 10px',
                                  borderRadius: '10px',
                                  fontSize: '11.5px',
                                  fontWeight: 700,
                                  lineHeight: 1.35,
                                  background: fMeta.bg,
                                  color: fMeta.color,
                                  border: `1px solid ${fMeta.border}`,
                                  maxWidth: '185px',
                                  whiteSpace: 'normal',
                                  wordBreak: 'break-word',
                                  boxSizing: 'border-box',
                                }}
                              >
                                <span style={{ flexShrink: 0, display: 'inline-flex' }}>
                                  <CrmIcon name="calendar" size={13} color={fMeta.color} />
                                </span>
                                <span style={{ minWidth: 0 }}>{fMeta.isOverdue ? `Overdue: ${fMeta.label}` : fMeta.label}</span>
                              </span>
                            );
                          })()}
                        </td>
                      )}
                      <td style={{ verticalAlign: 'middle' }}>
                        <div style={{ fontWeight: 600, color: '#1E293B', fontSize: '13px' }}>
                          {l.fatherName || l.parentName || 'Parent'}
                        </div>
                        <div style={{ fontSize: '11.5px', color: '#64748B', fontFamily: 'monospace', marginTop: '2px' }}>
                          {l.parentPhone || l.fatherPhone || l.mobile || 'N/A'}
                        </div>
                      </td>
                      <td style={{ verticalAlign: 'middle' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                          {(() => {
                            const stLower = String(l.status || l.stage || l.current_stage || 'new').toLowerCase();
                            if (stLower === 'new' || stLower === 'new_lead') {
                              const age = getFresherAgeInfo(l);
                              return (
                                <span
                                  style={{
                                    display: 'inline-block',
                                    padding: '3px 9px',
                                    borderRadius: '999px',
                                    fontSize: '11.5px',
                                    fontWeight: 700,
                                    background: age.bg,
                                    color: age.color,
                                    border: `1px solid ${age.border}`,
                                  }}
                                >
                                  {age.label}
                                </span>
                              );
                            }
                            if (stLower === 'follow_up' || stLower.includes('follow')) {
                              return (
                                <span
                                  style={{
                                    display: 'inline-block',
                                    padding: '3px 9px',
                                    borderRadius: '999px',
                                    fontSize: '11.5px',
                                    fontWeight: 700,
                                    background: '#EDE9FE',
                                    color: '#6D28D9',
                                    border: '1px solid #DDD6FE',
                                  }}
                                >
                                  Today&apos;s Follow-up
                                </span>
                              );
                            }
                            return (
                              <span className="badge badge-info" style={{ textTransform: 'capitalize' }}>
                                {l.stage || l.current_stage || l.status || 'new'}
                              </span>
                            );
                          })()}
                          <button
                            type="button"
                            onClick={() => openScoreModal(l)}
                            title="Click to view Lead Score breakdown"
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                              padding: '3px 9px',
                              borderRadius: '999px',
                              fontSize: '11.5px',
                              fontWeight: 700,
                              cursor: 'pointer',
                              background: scoreBadgeBg,
                              border: `1px solid ${scoreBadgeBorder}`,
                              color: scoreBadgeText,
                              transition: 'transform 0.12s ease, box-shadow 0.12s ease',
                            }}
                          >
                            <CrmIcon name="bar-chart" size={12} />
                            {scoreVal} pts
                          </button>
                        </div>
                        {(scoreVal === 0 || l.scoreBreakdown?.invalid_reason) && (
                          <div
                            style={{
                              marginTop: '4px',
                              fontSize: '10.5px',
                              fontWeight: 700,
                              color: '#B91C1C',
                              background: '#FEF2F2',
                              border: '1px solid #FECACA',
                              borderRadius: '6px',
                              padding: '2px 7px',
                              display: 'inline-block',
                            }}
                            title={l.scoreBreakdown?.invalid_reason || 'No schools available in requested location'}
                          >
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                              <CrmIcon name="alert" size={11} color="#DC2626" /> Invalid Lead (No Schools in Location)
                            </span>
                          </div>
                        )}
                        {l.verificationStatus === 'RETURNED' && (
                          <div style={{ marginTop: '4px' }}>
                            <span className="badge badge-danger" title={l.returnRemarks || ''}>
                              <CrmIcon name="alert" size={14} /> Correction Required: {l.returnRemarks || 'Fix Info'}
                            </span>
                          </div>
                        )}
                        {l.verificationStatus === 'APPROVED' && (
                          <div style={{ marginTop: '4px' }}>
                            <span className="badge badge-success">
                              <CrmIcon name="check-circle" size={14} /> Verified Genuine
                            </span>
                          </div>
                        )}
                      </td>
                      <td style={{ verticalAlign: 'middle' }}>
                        <span
                          className={`badge ${
                            l.forceExpired
                              ? 'badge-danger'
                              : l.status === 'expired' || l.status === 'suspended'
                              ? 'badge-warning'
                              : 'badge-navy'
                          }`}
                          style={{
                            textTransform: 'capitalize',
                            ...(l.forceExpired ? { fontWeight: 800, letterSpacing: '0.3px' } : {}),
                          }}
                        >
                          {l.forceExpired ? 'Force-Expired (360d)' : String(l.status || 'new').replace(/_/g, ' ')}
                        </span>
                      </td>
                      {isTodaysWorkView && isAdminUser && (
                        <td style={{ verticalAlign: 'middle' }}>
                          {(() => {
                            const leadCalls = feedbackCallLogs.filter((c: any) => c.leadId === l.id);
                            const lastCall = leadCalls[0];
                            const mgrName =
                              lastCall?.callerName ||
                              l.assignedManager?.fullName ||
                              l.assignedManagerName ||
                              allManagersList.find((m) => m.id === l.assignedManagerId)?.fullName ||
                              '';
                            const counsellorName = l.assignedCounsellor?.fullName || l.createdByName || '';
                            if (lastCall) {
                              return (
                                <div>
                                  <div style={{ fontWeight: 700, fontSize: '12.5px', color: '#0F172A' }}>
                                    {lastCall.callerName}
                                  </div>
                                  <div style={{ fontSize: '11px', color: '#16A34A', fontWeight: 600, marginTop: '2px' }}>
                                    ✓ {leadCalls.length} Call{leadCalls.length > 1 ? 's' : ''} Worked
                                  </div>
                                </div>
                              );
                            }
                            if (mgrName) {
                              return (
                                <div>
                                  <div style={{ fontWeight: 700, fontSize: '12.5px', color: '#1E293B' }}>
                                    {mgrName}
                                  </div>
                                  <div style={{ fontSize: '11px', color: '#D97706', fontWeight: 600, marginTop: '2px' }}>
                                    Assigned • Not Called Yet
                                  </div>
                                </div>
                              );
                            }
                            return (
                              <div>
                                <div style={{ fontWeight: 600, fontSize: '12px', color: '#64748B' }}>
                                  {counsellorName ? `By: ${counsellorName}` : 'Unassigned'}
                                </div>
                                <div style={{ fontSize: '11px', color: '#94A3B8', marginTop: '2px' }}>
                                  Not worked yet
                                </div>
                              </div>
                            );
                          })()}
                        </td>
                      )}
                      <td style={{ verticalAlign: 'middle' }}>
                        <div style={{ display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'nowrap' }}>
                          <a
                            href={`tel:${(l.fatherPhone || l.parentPhone || l.mobile || '').replace(/\s+/g, '')}`}
                            className="btn btn-sm btn-outline"
                            style={{
                              textDecoration: 'none',
                              width: '32px',
                              height: '32px',
                              padding: 0,
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              borderRadius: '8px',
                            }}
                            title="Call Parent (Feedback opens after call ends)"
                            aria-label="Call Parent"
                            onClick={() => {
                              setActiveCallLead({ lead: l, startedAt: Date.now() });
                              setActiveCallSec(0);
                            }}
                          >
                            <CrmIcon name="phone" size={15} />
                          </a>
                          <button
                            type="button"
                            className="btn btn-sm btn-success"
                            style={{
                              width: '32px',
                              height: '32px',
                              padding: 0,
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              borderRadius: '8px',
                            }}
                            title="Send Schools on WhatsApp (View Tie-up / Non-Tie-up Schools)"
                            aria-label="Send WhatsApp Message"
                            onClick={() => {
                              const ph = String(l.parentPhone || l.whatsappNumber || l.fatherPhone || l.mobile || '').replace(/\D/g, '').slice(-10);
                              if (ph.length !== 10) {
                                onShowToast('Parent mobile number not found.', 'danger');
                                return;
                              }
                              setReportOpenWhatsApp(true);
                              setSelectedReportLead(l);
                            }}
                          >
                            <CrmIcon name="whatsapp" size={16} />
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm btn-navy"
                            style={{
                              width: '32px',
                              height: '32px',
                              padding: 0,
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              borderRadius: '8px',
                            }}
                            onClick={() => {
                              setReportOpenWhatsApp(false);
                              setSelectedReportLead(l);
                            }}
                            title="Student Admission Report"
                            aria-label="Student Admission Report"
                          >
                            <CrmIcon name="file-text" size={15} />
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm btn-warning"
                            style={{
                              background: '#F59E0B',
                              borderColor: '#D97706',
                              color: '#fff',
                              width: '32px',
                              height: '32px',
                              padding: 0,
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              borderRadius: '8px',
                            }}
                            onClick={() => setEditingLead(l)}
                            title="Edit Student & Parent Details"
                            aria-label="Edit Student & Parent Details"
                          >
                            <CrmIcon name="edit" size={15} />
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm btn-primary"
                            style={{ height: '32px', borderRadius: '8px', whiteSpace: 'nowrap', display: 'inline-flex', alignItems: 'center', gap: '5px' }}
                            onClick={() => setSelectedLead(l)}
                          >
                            <CrmIcon name="folder-open" size={15} /> Open Dossier
                          </button>
                          {(l.status === 'expired' || l.forceExpired) && (
                            <button
                              type="button"
                              className="btn btn-sm btn-warning"
                              style={{ height: '32px', borderRadius: '8px' }}
                              onClick={() =>
                                setReasonModal({
                                  lead: l,
                                  action: 'reopen',
                                  title: l.forceExpired
                                    ? 'Reopen Force-Expired Lead (Restricted)'
                                    : 'Reopen Expired Lead',
                                  placeholder: 'Parent called back requesting admission reopen...',
                                })
                              }
                            >
                              <CrmIcon name="unlock" size={15} /> Reopen
                            </button>
                          )}
                          {hasRole(user?.role, 'SUPER_ADMIN', 'SENIOR_MANAGER') && (
                            <button
                              type="button"
                              className="btn btn-sm btn-outline"
                              style={{
                                width: '32px',
                                height: '32px',
                                padding: 0,
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                borderRadius: '8px',
                              }}
                              title={l.deletedAt ? 'Restore Lead' : 'Permanent Delete Lead'}
                              aria-label={l.deletedAt ? 'Restore Lead' : 'Permanent Delete Lead'}
                              onClick={() =>
                                setReasonModal({
                                  lead: l,
                                  action: l.deletedAt ? 'restore' : 'delete',
                                  title: l.deletedAt ? 'Restore Lead' : 'Permanent Delete Lead',
                                  placeholder: 'Reason for permanently deleting this lead from the database...',
                                })
                              }
                            >
                              {l.deletedAt ? <CrmIcon name="refresh" size={15} /> : <CrmIcon name="trash" size={15} />}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
            );
          })()
        )}
      </div>

      {/* Lead Full Enterprise Dossier Modal */}
      {selectedLead && (
        <LeadDetailModal
          lead={selectedLead}
          schools={schools}
          users={users}
          onClose={() => setSelectedLead(null)}
          onOpenWhatsAppSchools={(targetLead) => {
            setSelectedLead(null);
            setReportOpenWhatsApp(true);
            setSelectedReportLead(targetLead);
          }}
          onOpenReasonModal={(action, title, placeholder) =>
            setReasonModal({ lead: selectedLead, action, title, placeholder })
          }
          onRefresh={() => {
            onRefresh();
            apiCall(`/leads/${selectedLead.id}`)
              .then((res) => setSelectedLead(res?.lead || res?.data || res))
              .catch(() => {});
          }}
          onShowToast={onShowToast}
        />
      )}

      {/* Student Lead Report Modal (Matches Image 2) */}
      {selectedReportLead && (
        <LeadReportModal
          lead={selectedReportLead}
          schools={schools}
          initialOpenWhatsApp={reportOpenWhatsApp}
          initialOpenSchoolPicker={reportOpenWhatsApp}
          onClose={() => {
            setSelectedReportLead(null);
            setReportOpenWhatsApp(false);
          }}
          onRefresh={onRefresh}
          onShowToast={onShowToast}
        />
      )}

      {/* Lead Edit Modal */}
      {editingLead && (
        <EditLeadModal
          lead={editingLead}
          onClose={() => setEditingLead(null)}
          onRefresh={onRefresh}
          onShowToast={onShowToast}
        />
      )}

      {/* Clickable Lead Score Breakdown Modal */}
      {selectedScoreLead && (
        <div className="modal-overlay" style={{ zIndex: 2150 }} onClick={() => setSelectedScoreLead(null)}>
          <div className="modal-content" style={{ maxWidth: '480px' }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div>
                <h3 style={{ fontSize: '15px', fontWeight: 800, color: 'var(--primary-navy)' }}>
                  <CrmIcon name="bar-chart" size={16} /> Lead Score Breakdown
                </h3>
                <span style={{ fontSize: '12px', color: '#64748B' }}>
                  {selectedScoreLead.studentName} ({selectedScoreLead.leadNumber || selectedScoreLead.id?.slice(0, 8)})
                </span>
              </div>
              <button type="button" className="btn btn-sm btn-outline" onClick={() => setSelectedScoreLead(null)}>
                <CrmIcon name="x" size={16} />
              </button>
            </div>
            <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              {(() => {
                const total = Number(selectedScoreLead.leadScore ?? selectedScoreLead.score ?? 0);
                const tier =
                  total >= 80
                    ? { label: 'Hot / High Intent', color: '#047857', bg: '#ECFDF5', border: '#A7F3D0' }
                    : total >= 55
                    ? { label: 'Warm / Active', color: '#1D4ED8', bg: '#EFF6FF', border: '#BFDBFE' }
                    : { label: 'Nurture / Early Stage', color: '#B45309', bg: '#FFFBEB', border: '#FDE68A' };
                const bd = scoreBreakdown || {};
                const rows = [
                  { key: 'budget_match', label: 'Budget Match', max: 30 },
                  { key: 'engagement', label: 'Parent Engagement (Calls & WA)', max: 25 },
                  { key: 'source_quality', label: 'Lead Source Quality', max: 20 },
                  { key: 'timeline_urgency', label: 'Session & Timeline Urgency', max: 15 },
                  { key: 'class_demand', label: 'Class / Grade Demand', max: 10 },
                ];
                return (
                  <>
                    <div
                      style={{
                        padding: '12px 14px',
                        borderRadius: '10px',
                        background: tier.bg,
                        border: `1px solid ${tier.border}`,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                      }}
                    >
                      <div>
                        <div style={{ fontSize: '11.5px', color: '#64748B', fontWeight: 600 }}>TOTAL LEAD SCORE</div>
                        <div style={{ fontSize: '24px', fontWeight: 800, color: tier.color }}>{total} / 100 pts</div>
                      </div>
                      <span
                        style={{
                          padding: '4px 10px',
                          borderRadius: '999px',
                          fontSize: '12px',
                          fontWeight: 700,
                          background: '#fff',
                          color: tier.color,
                          border: `1px solid ${tier.border}`,
                        }}
                      >
                        {tier.label}
                      </span>
                    </div>

                    {scoreLoading && !scoreBreakdown ? (
                      <div style={{ fontSize: '12.5px', color: '#64748B', textAlign: 'center', padding: '10px' }}>
                        Loading score breakdown...
                      </div>
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                        {rows.map((r) => {
                          const val = Number((bd as any)[r.key] ?? 0);
                          const pct = Math.min(100, Math.round((val / r.max) * 100));
                          return (
                            <div key={r.key} style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', fontWeight: 600, color: '#334155' }}>
                                <span>{r.label}</span>
                                <span>{val} pts</span>
                              </div>
                              <div style={{ height: '7px', borderRadius: '999px', background: '#E2E8F0', overflow: 'hidden' }}>
                                <div style={{ width: `${pct}%`, height: '100%', background: '#2563EB', borderRadius: '999px' }} />
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </>
                );
              })()}
            </div>
            <div className="modal-footer" style={{ display: 'flex', justifyContent: 'space-between', gap: '8px' }}>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => {
                  const target = selectedScoreLead;
                  setSelectedScoreLead(null);
                  setSelectedLead(target);
                }}
              >
                <CrmIcon name="folder-open" size={14} /> Open Full Dossier
              </button>
              <button type="button" className="btn btn-sm btn-outline" onClick={() => setSelectedScoreLead(null)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Styled Reason Modal (Zero window.prompt) */}
      {reasonModal && (
        <div className="modal-overlay" style={{ zIndex: 2200 }} onClick={() => setReasonModal(null)}>
          <div className="modal-content" style={{ maxWidth: '460px' }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3 style={{ fontSize: '15px', fontWeight: 800, color: 'var(--primary-navy)' }}>
                {reasonModal.title}
              </h3>
              <button className="btn btn-sm btn-outline" onClick={() => setReasonModal(null)}>
                <CrmIcon name="x" size={16} />
              </button>
            </div>
            <form onSubmit={handleConfirmReasonAction}>
              <div className="modal-body">
                <p style={{ fontSize: '12.5px', color: '#475569' }}>
                  Lead: <strong>{reasonModal.lead.studentName}</strong> (
                  {reasonModal.lead.leadNumber || reasonModal.lead.id})
                </p>
                {reasonModal.action === 'delete' && (
                  <div
                    style={{
                      background: '#FEF2F2',
                      border: '1px solid #FECACA',
                      color: '#991B1B',
                      padding: '10px',
                      borderRadius: '8px',
                      fontSize: '12px',
                      marginBottom: '10px',
                    }}
                  >
                    <CrmIcon name="alert" size={16} /> <strong>Permanent Deletion:</strong> This lead and all its remarks, activities, and associated records will be permanently removed from the database.
                  </div>
                )}
                {reasonModal.action === 'reopen' && reasonModal.lead.forceExpired && (
                  <div
                    style={{
                      background: '#FEF2F2',
                      border: '1px solid #FECACA',
                      color: '#991B1B',
                      padding: '10px',
                      borderRadius: '8px',
                      fontSize: '12px',
                      marginBottom: '10px',
                    }}
                  >
                    <CrmIcon name="alert" size={16} /> This lead was <strong>Force-Expired at Day 360</strong>. Server business rule #4 rejects reopening and returns: &quot;Please create a new lead.&quot;
                  </div>
                )}
                {reasonModal.action === 'reopen' && !reasonModal.lead.forceExpired && (
                  <div className="form-group">
                    <label className="form-label">Assign Reopened Lead to Counsellor (Commission Beneficiary)</label>
                    <select
                      className="form-control"
                      value={reopenAssignTo}
                      onChange={(e) => setReopenAssignTo(e.target.value)}
                    >
                      <option value="">Keep Current / Default Counsellor</option>
                      {users
                        .filter((u: any) =>
                          String(u.role || u.canonicalRole || '').toLowerCase().includes('counsellor') ||
                          String(u.role || u.canonicalRole || '').toLowerCase().includes('manager')
                        )
                        .map((u: any) => (
                          <option key={u.id} value={u.id}>
                            {u.fullName} ({u.role})
                          </option>
                        ))}
                    </select>
                    <div style={{ fontSize: '11px', color: '#64748B', marginTop: '4px' }}>
                      Same Lead ID preserved &bull; Old remarks preserved &bull; Score auto-recalculated &bull; Follow-up auto-set (+3 days)
                    </div>
                  </div>
                )}
                {reasonModal.action === 'suspend' && (
                  <div className="form-group">
                    <label className="form-label">Suspend Period (Manager Approval)</label>
                    <div className="crm-grid-4" style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: '6px', marginBottom: '8px' }}>
                      {[
                        { val: '30', label: '1 Month' },
                        { val: '90', label: '3 Months' },
                        { val: '180', label: '6 Months' },
                        { val: 'custom', label: 'Custom' },
                      ].map((opt) => (
                        <button
                          key={opt.val}
                          type="button"
                          className={`btn btn-sm ${suspendPeriod === opt.val ? 'btn-primary' : 'btn-outline'}`}
                          onClick={() => setSuspendPeriod(opt.val as any)}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                    {suspendPeriod === 'custom' && (
                      <input
                        type="number"
                        min={1}
                        max={365}
                        className="form-control"
                        placeholder="Enter custom days (e.g. 45)"
                        value={customSuspendDays}
                        onChange={(e) => setCustomSuspendDays(e.target.value)}
                      />
                    )}
                    <div style={{ fontSize: '11px', color: '#64748B', marginTop: '4px' }}>
                      Early exit allowed anytime if parent calls back. After suspend ends with no response, a new 90-day cycle begins.
                    </div>
                  </div>
                )}
                {reasonModal.action === 'expire' && (
                  <div className="form-group">
                    <label className="form-label">90-Day Cycle Decision (No Auto-Expire)</label>
                    <div className="crm-grid-2" style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '8px' }}>
                      <button
                        type="button"
                        className={`btn btn-sm ${expireDecision === 'EXTEND' ? 'btn-success' : 'btn-outline'}`}
                        onClick={() => setExpireDecision('EXTEND')}
                      >
                        +90 More Days (Extend)
                      </button>
                      <button
                        type="button"
                        className={`btn btn-sm ${expireDecision === 'EXPIRE' ? 'btn-warning' : 'btn-outline'}`}
                        onClick={() => setExpireDecision('EXPIRE')}
                      >
                        Mark Expired (Reopenable)
                      </button>
                    </div>
                  </div>
                )}
                <div className="form-group">
                  <label className="form-label">Audit Reason *</label>
                  <textarea
                    className="form-control"
                    rows={3}
                    required
                    placeholder={reasonModal.placeholder}
                    value={actionReason}
                    onChange={(e) => setActionReason(e.target.value)}
                  />
                </div>
              </div>
              <div className="modal-footer">
                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={() => setReasonModal(null)}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className={`btn ${reasonModal.action === 'delete' ? 'btn-danger' : 'btn-primary'}`}
                  style={reasonModal.action === 'delete' ? { backgroundColor: '#DC2626', borderColor: '#DC2626', color: '#fff' } : undefined}
                  disabled={busyAction}
                >
                  {busyAction ? 'Processing...' : reasonModal.action === 'delete' ? 'Permanently Delete' : 'Confirm'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Floating Live Call Banner — Feedback opens ONLY after Manager clicks End Call */}
      {activeCallLead && (
        <div
          style={{
            position: 'fixed',
            bottom: '20px',
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 2600,
            background: '#0F172A',
            color: '#FFFFFF',
            padding: '12px 18px',
            borderRadius: '14px',
            boxShadow: '0 16px 40px rgba(15, 23, 42, 0.38)',
            border: '1.5px solid #22C55E',
            display: 'flex',
            alignItems: 'center',
            gap: '14px',
            flexWrap: 'wrap',
            maxWidth: '94vw',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px', fontWeight: 700, flexWrap: 'wrap' }}>
            <CrmIcon name="phone" size={16} color={activeCallSec >= 30 ? '#4ADE80' : '#FBBF24'} />
            <span>
              Call in progress: {activeCallLead.lead.studentName} ({activeCallLead.lead.fatherPhone || activeCallLead.lead.parentPhone || activeCallLead.lead.mobile || 'Parent'}) •{' '}
              <span style={{ fontFamily: 'monospace', color: activeCallSec >= 30 ? '#4ADE80' : '#FBBF24' }}>
                {String(Math.floor(activeCallSec / 60)).padStart(2, '0')}:{String(activeCallSec % 60).padStart(2, '0')}
              </span>
            </span>
            <span
              style={{
                fontSize: '11px',
                padding: '2px 8px',
                borderRadius: '999px',
                background: activeCallSec >= 30 ? 'rgba(34,197,94,0.2)' : 'rgba(245,158,11,0.2)',
                color: activeCallSec >= 30 ? '#86EFAC' : '#FDE68A',
                fontWeight: 700,
              }}
            >
              {activeCallSec >= 30 ? '✓ Outcome Unlocked (30s+)' : `Min 30s needed (${30 - activeCallSec}s left)`}
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <button
              type="button"
              onClick={() => {
                const l = activeCallLead.lead;
                const finalSec = Math.max(activeCallSec, Math.floor((Date.now() - activeCallLead.startedAt) / 1000));
                setActiveCallLead(null);
                setActiveCallSec(0);
                setCallFbDurationSec(finalSec);
                setCallFeedbackLead(l);
                setCallFbOutcome(
                  finalSec >= 30
                    ? 'Connected - Interested'
                    : 'Not Spoken - Call Later (Move to Lead Follow-up)',
                );
                setCallFbNotes('');
                setCallFbGenuine(finalSec >= 30);
                const mappedBudget = mapBudgetNumToFormState(l.budgetMax);
                setCallFbBudgetSelect(mappedBudget.select);
                setCallFbBudget(mappedBudget.manual);
                setCallFbBoard(l.preferredBoard || l.board || '');
                setCallFbStates([]);
                setCallFbCities([]);
                setCallFbStateSearch('');
                setCallFbCitySearch('');
                setCallFbStateOpen(false);
                setCallFbCityOpen(false);
                setCallFbRecordingLink('');
                setCallFbRecordingFile(null);
                setCallFbNextFollowUp('');
                setCallFbFollowUpDate('');
                setCallFbFollowUpTime('11:00');
                setCallFbFollowUpMinuteRaw('00');
                setCallFbFollowUpSaved(false);
                setCallFbFollowUpEditing(false);
              }}
              style={{
                background: '#DC2626',
                color: '#FFFFFF',
                border: 'none',
                borderRadius: '8px',
                padding: '7px 14px',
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
                setActiveCallLead(null);
                setActiveCallSec(0);
              }}
              style={{
                background: 'rgba(255,255,255,0.12)',
                color: '#E2E8F0',
                border: 'none',
                borderRadius: '8px',
                padding: '7px 10px',
                fontSize: '12px',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Live Scheduled Follow-up Reminder Popup (Manager Only — Hidden for Admin) */}
      {hasRole(user?.role, 'SENIOR_MANAGER') && dueReminderLeads.length > 0 && (
        <div
          style={{
            position: 'fixed',
            top: '72px',
            right: '16px',
            zIndex: 2350,
            maxWidth: '370px',
            width: 'calc(100vw - 32px)',
            background: '#FFFFFF',
            border: '2px solid #2563EB',
            borderRadius: '14px',
            boxShadow: '0 20px 40px rgba(15, 23, 42, 0.25)',
            overflow: 'hidden',
          }}
        >
          <div
            style={{
              background: '#1E3A8A',
              color: '#FFFFFF',
              padding: '9px 14px',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: '8px',
            }}
          >
            <div style={{ fontSize: '12.5px', fontWeight: 800, display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
              <CrmIcon name="bell" size={14} color="#FDE68A" />
              <span>Parent Call Reminder ({dueReminderLeads.length} Due)</span>
            </div>
            <button
              type="button"
              onClick={() => {
                const next: Record<string, boolean> = { ...dismissedReminderIds };
                dueReminderLeads.forEach((dl: any) => {
                  next[dl.id] = true;
                });
                setDismissedReminderIds(next);
              }}
              style={{
                border: 'none',
                background: 'rgba(255,255,255,0.16)',
                color: '#FFFFFF',
                borderRadius: '6px',
                padding: '2px 8px',
                fontSize: '11px',
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              Dismiss
            </button>
          </div>
          <div style={{ padding: '10px 14px', display: 'flex', flexDirection: 'column', gap: '8px', maxHeight: '260px', overflowY: 'auto' }}>
            {dueReminderLeads.slice(0, 3).map((rl: any) => {
              const dt = new Date(rl.nextFollowUpDate || rl.nextFollowUpAt);
              const isLate = dt.getTime() < reminderNowMs;
              const phone = rl.parentPhone || rl.fatherPhone || rl.mobile || '';
              return (
                <div
                  key={rl.id}
                  style={{
                    padding: '8px 10px',
                    borderRadius: '10px',
                    background: isLate ? '#FEF2F2' : '#EFF6FF',
                    border: `1px solid ${isLate ? '#FECACA' : '#BFDBFE'}`,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '6px' }}>
                    <strong style={{ fontSize: '12.5px', color: '#0F172A' }}>{rl.studentName}</strong>
                    <span
                      style={{
                        fontSize: '10.5px',
                        fontWeight: 800,
                        padding: '2px 7px',
                        borderRadius: '999px',
                        background: isLate ? '#DC2626' : '#2563EB',
                        color: '#FFFFFF',
                      }}
                    >
                      {isLate ? 'Overdue' : 'Due Now'}
                    </span>
                  </div>
                  <div style={{ fontSize: '11.5px', color: '#475569', marginTop: '2px' }}>
                    Parent: {rl.parentName || rl.fatherName || 'Parent'} • {phone || 'N/A'}
                  </div>
                  <div style={{ fontSize: '11.5px', fontWeight: 700, color: isLate ? '#B91C1C' : '#1D4ED8', marginTop: '3px' }}>
                    Scheduled: {dt.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })},{' '}
                    {dt.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true })}
                  </div>
                  <div style={{ display: 'flex', gap: '6px', marginTop: '7px', flexWrap: 'wrap' }}>
                    {phone && (
                      <a
                        href={`tel:${String(phone).replace(/\s+/g, '')}`}
                        onClick={() => {
                          setActiveCallLead({ lead: rl, startedAt: Date.now() });
                          setActiveCallSec(0);
                          setDismissedReminderIds((p) => ({ ...p, [rl.id]: true }));
                        }}
                        className="btn btn-sm btn-success"
                        style={{ padding: '4px 10px', fontSize: '11px', textDecoration: 'none' }}
                      >
                        Call Now
                      </a>
                    )}
                    <button
                      type="button"
                      className="btn btn-sm btn-outline"
                      style={{ padding: '4px 10px', fontSize: '11px' }}
                      onClick={() => {
                        setSelectedLead(rl);
                        setDismissedReminderIds((p) => ({ ...p, [rl.id]: true }));
                      }}
                    >
                      Open Dossier
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Post-Call Feedback Modal (Opens after Manager finishes call) */}
      {callFeedbackLead && (
        <div className="modal-overlay" onClick={() => setCallFeedbackLead(null)}>
          <div
            className="modal-content"
            style={{
              maxWidth: '500px',
              maxHeight: '90vh',
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header" style={{ flexShrink: 0 }}>
              <div>
                <h3 style={{ fontSize: '15.5px', fontWeight: 800, color: '#0F172A', margin: 0 }}>
                  <CrmIcon name="phone" size={16} /> Post-Call Feedback &amp; Manager Review
                </h3>
                <span style={{ fontSize: '12px', color: '#64748B' }}>
                  {callFeedbackLead.studentName} — Parent: {callFeedbackLead.parentName || callFeedbackLead.fatherName || 'Parent'} ({callFeedbackLead.parentPhone || callFeedbackLead.fatherPhone || callFeedbackLead.mobile || 'N/A'})
                </span>
              </div>
              <button className="btn btn-sm btn-outline" onClick={() => setCallFeedbackLead(null)}>
                <CrmIcon name="x" size={16} />
              </button>
            </div>
            <form
              onSubmit={handleSubmitCallFeedback}
              noValidate
              style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, overflow: 'hidden' }}
            >
              <div
                className="modal-body"
                style={{ display: 'flex', flexDirection: 'column', gap: '12px', overflowY: 'auto', flex: 1, minHeight: 0 }}
              >
                <div
                  style={{
                    padding: '9px 12px',
                    borderRadius: '10px',
                    background: callFbDurationSec >= 30 ? '#F0FDF4' : '#FEF2F2',
                    border: `1.5px solid ${callFbDurationSec >= 30 ? '#86EFAC' : '#FCA5A5'}`,
                    color: callFbDurationSec >= 30 ? '#166534' : '#991B1B',
                    fontSize: '12px',
                    fontWeight: 700,
                  }}
                >
                  {callFbDurationSec >= 30 ? (
                    <>
                      Call Duration Recorded:{' '}
                      <span style={{ fontFamily: 'monospace' }}>
                        {String(Math.floor(callFbDurationSec / 60)).padStart(2, '0')}:{String(callFbDurationSec % 60).padStart(2, '0')}
                      </span>{' '}
                      — Full Feedback Unlocked (30s+ talk time)
                    </>
                  ) : (
                    <>
                      Call duration was only{' '}
                      <span style={{ fontFamily: 'monospace' }}>
                        {String(Math.floor(callFbDurationSec / 60)).padStart(2, '0')}:{String(callFbDurationSec % 60).padStart(2, '0')}
                      </span>
                      . Minimum <strong>30 seconds</strong> talk time is required to fill full feedback — or select <strong>Not Spoken / Call Later</strong> to schedule a follow-up reminder.
                    </>
                  )}
                </div>

                <div className="form-group" style={{ margin: 0 }}>
                  <label className="form-label">Call Outcome *</label>
                  <select
                    className="form-control"
                    value={callFbOutcome}
                    onChange={(e) => setCallFbOutcome(e.target.value)}
                  >
                    <option value="Connected - Interested" disabled={callFbDurationSec < 30}>
                      Connected - Interested {callFbDurationSec < 30 ? '(Requires 30s+ talk)' : ''}
                    </option>
                    <option value="Not Spoken - Call Later (Move to Lead Follow-up)">
                      Not Spoken / Call Later — Move to Today&apos;s Follow-up (Lead Follow-up)
                    </option>
                    <option value="Connected - Parent Busy / Not Free Today (Move to Today's Follow-up)">
                      Connected - Parent Busy / Not Free Today (Move to Today&apos;s Follow-up)
                    </option>
                    <option value="Connected - Needs Callback (Move to Today's Follow-up)">
                      Connected - Needs Callback (Move to Today&apos;s Follow-up)
                    </option>
                    <option value="Not Interested" disabled={callFbDurationSec < 30}>
                      Not Interested {callFbDurationSec < 30 ? '(Requires 30s+ talk)' : ''}
                    </option>
                    <option value="Wrong Number">
                      Wrong Number
                    </option>
                  </select>
                  <button
                    type="button"
                    onClick={() => {
                      setCallFbOutcome('Not Spoken - Call Later (Move to Lead Follow-up)');
                      setCallFbGenuine(false);
                    }}
                    style={{
                      marginTop: '7px',
                      width: '100%',
                      padding: '8px 10px',
                      borderRadius: '9px',
                      border: isCallLaterOutcomeSelected ? '1.5px solid #D97706' : '1px solid #FDE68A',
                      background: isCallLaterOutcomeSelected ? '#FEF3C7' : '#FFFBEB',
                      color: '#92400E',
                      fontSize: '12px',
                      fontWeight: 700,
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '6px',
                    }}
                  >
                    <CrmIcon name="clock" size={14} color="#D97706" />
                    <span>
                      {isCallLaterOutcomeSelected
                        ? '✓ Selected: Call Later → Will Move to Lead Follow-up'
                        : 'Not Spoken? Mark "Call Later" (Move to Lead Follow-up)'}
                    </span>
                  </button>
                </div>

                {/* Next Follow-up Date & Time Picker with explicit Save & Back buttons */}
                <div
                  className="form-group"
                  style={{
                    margin: 0,
                    padding: '10px 12px',
                    borderRadius: '10px',
                    border: callFbFollowUpSaved && !callFbFollowUpEditing ? '1px solid #86EFAC' : '1px solid #BFDBFE',
                    background: callFbFollowUpSaved && !callFbFollowUpEditing ? '#F0FDF4' : '#F0F7FF',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', marginBottom: '6px', flexWrap: 'wrap' }}>
                    <label className="form-label" style={{ fontSize: '12px', fontWeight: 800, color: callFbFollowUpSaved && !callFbFollowUpEditing ? '#166534' : '#1E3A8A', margin: 0 }}>
                      Next Follow-up Date &amp; Time (When to call parent next)
                    </label>
                    {callFbFollowUpSaved && !callFbFollowUpEditing && (
                      <span style={{ fontSize: '10.5px', fontWeight: 800, color: '#15803D', background: '#DCFCE7', border: '1px solid #86EFAC', borderRadius: '999px', padding: '2px 8px' }}>
                        ✓ Saved
                      </span>
                    )}
                  </div>

                  {callFbFollowUpSaved && callFbNextFollowUp && !callFbFollowUpEditing ? (
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: '8px',
                        flexWrap: 'wrap',
                        padding: '8px 10px',
                        borderRadius: '8px',
                        background: '#FFFFFF',
                        border: '1px solid #BBF7D0',
                      }}
                    >
                      <div style={{ fontSize: '12.5px', fontWeight: 800, color: '#166534' }}>
                        {new Date(callFbNextFollowUp).toLocaleDateString('en-GB', {
                          day: '2-digit',
                          month: 'short',
                          year: 'numeric',
                        })}{' '}
                        •{' '}
                        {new Date(callFbNextFollowUp).toLocaleTimeString('en-US', {
                          hour: '2-digit',
                          minute: '2-digit',
                          hour12: true,
                        })}
                      </div>
                      <div style={{ display: 'flex', gap: '6px' }}>
                        <button
                          type="button"
                          onClick={() => {
                            const d = new Date(callFbNextFollowUp);
                            if (!Number.isNaN(d.getTime())) {
                              setCallFbFollowUpDate(toLocalDatePart(d));
                              const tp = toLocalTimePart(d);
                              setCallFbFollowUpTime(tp);
                              setCallFbFollowUpMinuteRaw(tp.split(':')[1] || '00');
                            }
                            setCallFbFollowUpEditing(true);
                          }}
                          style={{
                            padding: '4px 10px',
                            borderRadius: '7px',
                            border: '1px solid #93C5FD',
                            background: '#EFF6FF',
                            color: '#1D4ED8',
                            fontSize: '11.5px',
                            fontWeight: 700,
                            cursor: 'pointer',
                          }}
                        >
                          Edit Date
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setCallFbNextFollowUp('');
                            setCallFbFollowUpDate('');
                            setCallFbFollowUpTime('11:00');
                            setCallFbFollowUpSaved(false);
                            setCallFbFollowUpEditing(false);
                          }}
                          style={{
                            padding: '4px 10px',
                            borderRadius: '7px',
                            border: '1px solid #FECACA',
                            background: '#FEF2F2',
                            color: '#DC2626',
                            fontSize: '11.5px',
                            fontWeight: 700,
                            cursor: 'pointer',
                          }}
                        >
                          Clear
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="crm-grid-2" style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '8px' }}>
                        <div>
                          <div style={{ fontSize: '10.5px', fontWeight: 700, color: '#475569', marginBottom: '3px' }}>SELECT DATE</div>
                          <input
                            type="date"
                            className="form-control"
                            value={callFbFollowUpDate}
                            onChange={(e) => {
                              setCallFbFollowUpDate(e.target.value);
                              if (e.target.value && callFbDurationSec < 30) {
                                setCallFbOutcome('Not Spoken - Call Later (Move to Lead Follow-up)');
                              }
                            }}
                            style={{ background: '#FFFFFF', fontSize: '12.5px', fontWeight: 600 }}
                          />
                        </div>
                        <div>
                          <div style={{ fontSize: '10.5px', fontWeight: 700, color: '#475569', marginBottom: '3px' }}>SELECT TIME (HR : MIN MANUAL : AM/PM)</div>
                          {(() => {
                            const [hRaw = '11', mRaw = '00'] = String(callFbFollowUpTime || '11:00').split(':');
                            const h24 = Math.min(23, Math.max(0, Number(hRaw) || 0));
                            const curPeriod: 'AM' | 'PM' = h24 >= 12 ? 'PM' : 'AM';
                            const curHour12 = String(h24 % 12 === 0 ? 12 : h24 % 12).padStart(2, '0');
                            const curMin = String(Math.min(59, Math.max(0, Number(mRaw) || 0))).padStart(2, '0');
                            const updateTimeParts = (newH12: string, newMin: string, newPeriod: 'AM' | 'PM') => {
                              let hh = Number(newH12) % 12;
                              if (newPeriod === 'PM') hh += 12;
                              const clampedMin = String(Math.min(59, Math.max(0, Number(newMin) || 0))).padStart(2, '0');
                              setCallFbFollowUpTime(`${String(hh).padStart(2, '0')}:${clampedMin}`);
                            };
                            return (
                              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '5px' }}>
                                <select
                                  aria-label="Select Hour"
                                  className="form-control"
                                  value={curHour12}
                                  onChange={(e) => updateTimeParts(e.target.value, curMin, curPeriod)}
                                  style={{ background: '#FFFFFF', fontSize: '12.5px', fontWeight: 700, padding: '7px 6px' }}
                                >
                                  {['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12'].map((hr) => (
                                    <option key={hr} value={hr}>{hr}</option>
                                  ))}
                                </select>
                                <input
                                  type="text"
                                  inputMode="numeric"
                                  maxLength={2}
                                  aria-label="Enter Minute (00-59)"
                                  className="form-control"
                                  placeholder="MM"
                                  value={callFbFollowUpMinuteRaw}
                                  onChange={(e) => {
                                    const digits = e.target.value.replace(/\D/g, '').slice(0, 2);
                                    setCallFbFollowUpMinuteRaw(digits);
                                    if (digits !== '') {
                                      const clamped = Math.min(59, Number(digits));
                                      updateTimeParts(curHour12, String(clamped).padStart(2, '0'), curPeriod);
                                    }
                                  }}
                                  onBlur={() => {
                                    const clamped = String(Math.min(59, Math.max(0, Number(callFbFollowUpMinuteRaw) || 0))).padStart(2, '0');
                                    setCallFbFollowUpMinuteRaw(clamped);
                                    updateTimeParts(curHour12, clamped, curPeriod);
                                  }}
                                  style={{ background: '#FFFFFF', fontSize: '12.5px', fontWeight: 700, padding: '7px 8px', textAlign: 'center' }}
                                />
                                <select
                                  aria-label="Select AM or PM"
                                  className="form-control"
                                  value={curPeriod}
                                  onChange={(e) => updateTimeParts(curHour12, curMin, e.target.value as 'AM' | 'PM')}
                                  style={{ background: '#FFFFFF', fontSize: '12.5px', fontWeight: 700, padding: '7px 6px' }}
                                >
                                  <option value="AM">AM</option>
                                  <option value="PM">PM</option>
                                </select>
                              </div>
                            );
                          })()}
                        </div>
                      </div>

                      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginTop: '8px' }}>
                        <button
                          type="button"
                          onClick={() => {
                            const d = new Date(Date.now() + 2 * 60 * 60 * 1000);
                            setCallFbFollowUpDate(toLocalDatePart(d));
                            const tp = toLocalTimePart(d);
                            setCallFbFollowUpTime(tp);
                            setCallFbFollowUpMinuteRaw(tp.split(':')[1] || '00');
                            if (callFbDurationSec < 30) setCallFbOutcome('Not Spoken - Call Later (Move to Lead Follow-up)');
                          }}
                          style={{ padding: '4px 8px', borderRadius: '6px', border: '1px solid #93C5FD', background: '#FFFFFF', color: '#1D4ED8', fontSize: '11px', fontWeight: 700, cursor: 'pointer' }}
                        >
                          Today (+2 hrs)
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const d = new Date();
                            d.setDate(d.getDate() + 1);
                            d.setHours(11, 0, 0, 0);
                            setCallFbFollowUpDate(toLocalDatePart(d));
                            setCallFbFollowUpTime('11:00');
                            setCallFbFollowUpMinuteRaw('00');
                            if (callFbDurationSec < 30) setCallFbOutcome('Not Spoken - Call Later (Move to Lead Follow-up)');
                          }}
                          style={{ padding: '4px 8px', borderRadius: '6px', border: '1px solid #93C5FD', background: '#FFFFFF', color: '#1D4ED8', fontSize: '11px', fontWeight: 700, cursor: 'pointer' }}
                        >
                          Tomorrow 11 AM
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const d = new Date();
                            d.setDate(d.getDate() + 2);
                            d.setHours(11, 0, 0, 0);
                            setCallFbFollowUpDate(toLocalDatePart(d));
                            setCallFbFollowUpTime('11:00');
                            setCallFbFollowUpMinuteRaw('00');
                            if (callFbDurationSec < 30) setCallFbOutcome('Not Spoken - Call Later (Move to Lead Follow-up)');
                          }}
                          style={{ padding: '4px 8px', borderRadius: '6px', border: '1px solid #93C5FD', background: '#FFFFFF', color: '#1D4ED8', fontSize: '11px', fontWeight: 700, cursor: 'pointer' }}
                        >
                          In 2 Days 11 AM
                        </button>
                      </div>

                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', marginTop: '9px', flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          onClick={() => {
                            if (callFbFollowUpSaved && callFbNextFollowUp) {
                              const d = new Date(callFbNextFollowUp);
                              if (!Number.isNaN(d.getTime())) {
                                setCallFbFollowUpDate(toLocalDatePart(d));
                                setCallFbFollowUpTime(toLocalTimePart(d));
                              }
                              setCallFbFollowUpEditing(false);
                            } else {
                              setCallFbFollowUpDate('');
                              setCallFbFollowUpTime('11:00');
                              setCallFbNextFollowUp('');
                              setCallFbFollowUpSaved(false);
                              setCallFbFollowUpEditing(false);
                            }
                          }}
                          style={{
                            padding: '6px 12px',
                            borderRadius: '8px',
                            border: '1px solid #CBD5E1',
                            background: '#FFFFFF',
                            color: '#334155',
                            fontSize: '12px',
                            fontWeight: 700,
                            cursor: 'pointer',
                          }}
                        >
                          ← Back
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (!callFbFollowUpDate) {
                              onShowToast('Please select a follow-up date first.', 'warning');
                              return;
                            }
                            const combined = `${callFbFollowUpDate}T${callFbFollowUpTime || '11:00'}`;
                            setCallFbNextFollowUp(combined);
                            setCallFbFollowUpSaved(true);
                            setCallFbFollowUpEditing(false);
                            if (callFbDurationSec < 30) {
                              setCallFbOutcome('Not Spoken - Call Later (Move to Lead Follow-up)');
                            }
                          }}
                          style={{
                            padding: '6px 14px',
                            borderRadius: '8px',
                            border: 'none',
                            background: '#2563EB',
                            color: '#FFFFFF',
                            fontSize: '12px',
                            fontWeight: 700,
                            cursor: 'pointer',
                          }}
                        >
                          ✓ Save Date &amp; Time
                        </button>
                      </div>
                    </>
                  )}

                  {/* Time Slot Conflict Warning if another lead is already scheduled at the same date & time */}
                  {(() => {
                    const activeSlotStr =
                      callFbNextFollowUp ||
                      (callFbFollowUpDate ? `${callFbFollowUpDate}T${callFbFollowUpTime || '11:00'}` : '');
                    if (!activeSlotStr) return null;
                    const chosenMs = new Date(activeSlotStr).getTime();
                    if (Number.isNaN(chosenMs)) return null;
                    const conflicts = leads.filter((other: any) => {
                      if (!other || other.id === callFeedbackLead?.id) return false;
                      const dt = other.nextFollowUpDate || other.nextFollowUpAt;
                      if (!dt) return false;
                      const otherMs = new Date(dt).getTime();
                      if (Number.isNaN(otherMs)) return false;
                      return Math.abs(otherMs - chosenMs) <= 10 * 60 * 1000;
                    });
                    if (conflicts.length === 0) return null;
                    const chosenDateObj = new Date(chosenMs);
                    const slotFmt = `${chosenDateObj.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })}, ${chosenDateObj.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true })}`;
                    return (
                      <div
                        style={{
                          marginTop: '8px',
                          padding: '8px 10px',
                          borderRadius: '8px',
                          background: '#FEF2F2',
                          border: '1.5px solid #FCA5A5',
                          color: '#991B1B',
                          fontSize: '11.5px',
                          fontWeight: 700,
                          lineHeight: 1.45,
                        }}
                      >
                        Time Slot Conflict ({slotFmt}): Another parent call is already scheduled at this time —{' '}
                        {conflicts
                          .slice(0, 3)
                          .map((c: any) => `${c.studentName} (Parent: ${c.parentName || c.fatherName || 'Parent'}, ${c.leadNumber || ''})`)
                          .join(', ')}
                        . Please choose a different time if you want to avoid overlap.
                      </div>
                    );
                  })()}

                  <div style={{ fontSize: '11px', color: '#475569', marginTop: '6px' }}>
                    Setting a date &amp; time moves this lead to <strong>Today&apos;s Work → Today&apos;s Follow-up → Lead Follow-up</strong> with the scheduled date badge.
                  </div>
                </div>

                <div className="form-group" style={{ margin: 0 }}>
                  <label className="form-label">Lead Assessment (For Manager Review) *</label>
                  <div className="crm-grid-2" style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '8px' }}>
                    <button
                      type="button"
                      className={`btn btn-sm ${callFbGenuine ? 'btn-success' : 'btn-outline'}`}
                      onClick={() => setCallFbGenuine(true)}
                      style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '5px' }}
                    >
                      <CrmIcon name="check-circle" size={14} /> Genuine
                    </button>
                    <button
                      type="button"
                      className={`btn btn-sm ${!callFbGenuine ? 'btn-danger' : 'btn-outline'}`}
                      onClick={() => setCallFbGenuine(false)}
                      style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '5px' }}
                    >
                      <CrmIcon name="x-circle" size={14} /> Not Genuine / Follow-up
                    </button>
                  </div>
                </div>

                <div className="form-group" style={{ margin: 0 }}>
                  <label className="form-label">Updated Budget (₹ Annual — Optional)</label>
                  <BudgetDropdown
                    options={leadFormOpts.feeRanges}
                    value={callFbBudgetSelect}
                    customValue="__MANUAL__"
                    customLabel={callFbBudgetLabel}
                    customMin={callFbBudgetMinLakhs}
                    customMax={callFbBudgetMaxLakhs}
                    allowEmpty
                    formatOptions
                    onChange={(val) => {
                      setCallFbBudgetSelect(val);
                      if (val !== '__MANUAL__') {
                        setCallFbBudget('');
                        setCallFbBudgetLabel('');
                        setCallFbBudgetMinLakhs('');
                        setCallFbBudgetMaxLakhs('');
                      }
                    }}
                    onApplyCustom={({ label, budgetMin: lo, budgetMax: hi }) => {
                      setCallFbBudgetSelect('__MANUAL__');
                      setCallFbBudgetLabel(label);
                      setCallFbBudgetMinLakhs(String(lo));
                      setCallFbBudgetMaxLakhs(String(hi));
                    }}
                  />
                </div>

                <div className="form-group" style={{ margin: 0 }}>
                  <label className="form-label">Updated Board (Synced with Admin Master Boards — Optional)</label>
                  <select
                    className="form-control"
                    value={callFbBoard}
                    onChange={(e) => setCallFbBoard(e.target.value)}
                  >
                    <option value="">-- Keep Current Board ({callFeedbackLead?.preferredBoard || callFeedbackLead?.board || 'Not Set'}) --</option>
                    {leadFormOpts.boards.map((boardOpt) => (
                      <option key={boardOpt} value={boardOpt}>
                        {boardOpt}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="crm-grid-2" style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '10px' }}>
                  {/* Preferred Admission State(s) — Exact Lead Form Style */}
                  <div className="form-group" ref={callFbStateRef} style={{ position: 'relative', margin: 0 }}>
                    <label className="form-label" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' }}>
                      <span>Preferred Admission State(s)</span>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                        <span style={{ fontSize: '10.5px', fontWeight: 700, color: '#2563EB', background: '#EFF6FF', padding: '2px 7px', borderRadius: '999px' }}>
                          {callFbStates.length} {callFbStates.length === 1 ? 'state' : 'states'}
                        </span>
                        {callFbStates.length > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              setCallFbStates([]);
                              setCallFbCities([]);
                            }}
                            style={{ border: 'none', background: 'transparent', color: '#DC2626', fontSize: '10.5px', fontWeight: 700, cursor: 'pointer', padding: 0 }}
                          >
                            Clear
                          </button>
                        )}
                      </span>
                    </label>
                    <div
                      onClick={() => setCallFbStateOpen(true)}
                      style={{
                        minHeight: '40px',
                        maxHeight: '110px',
                        overflowY: 'auto',
                        padding: '5px 9px',
                        border: callFbStateOpen ? '1.5px solid #2563EB' : '1px solid #CBD5E1',
                        borderRadius: '8px',
                        background: '#FFFFFF',
                        display: 'flex',
                        flexWrap: 'wrap',
                        alignItems: 'center',
                        gap: '5px',
                        cursor: 'text',
                        boxShadow: callFbStateOpen ? '0 0 0 3px rgba(37, 99, 235, 0.12)' : 'none',
                      }}
                    >
                      {callFbStates.map((st) => (
                        <span
                          key={st}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '5px',
                            padding: '3px 8px',
                            borderRadius: '6px',
                            background: '#F1F5F9',
                            border: '1px solid #CBD5E1',
                            color: '#1E293B',
                            fontSize: '12px',
                            fontWeight: 600,
                          }}
                        >
                          <button
                            type="button"
                            onClick={(ev) => {
                              ev.stopPropagation();
                              toggleCallFbState(st);
                            }}
                            style={{ border: 'none', background: 'transparent', color: '#64748B', cursor: 'pointer', padding: 0, lineHeight: 1, fontSize: '13px', fontWeight: 700 }}
                          >
                            ×
                          </button>
                          <span>{st}</span>
                        </span>
                      ))}
                      <input
                        type="text"
                        value={callFbStateSearch}
                        onFocus={() => setCallFbStateOpen(true)}
                        onChange={(e) => {
                          setCallFbStateSearch(e.target.value);
                          setCallFbStateOpen(true);
                        }}
                        placeholder={callFbStates.length === 0 ? 'Search & select states...' : 'Add more states...'}
                        style={{ flex: 1, minWidth: '100px', border: 'none', outline: 'none', fontSize: '12.5px', padding: '3px 2px', background: 'transparent' }}
                      />
                    </div>
                    {callFbStateOpen && (() => {
                      const q = callFbStateSearch.trim().toLowerCase();
                      const list = callFbLocationOptions.states.filter((st) => !q || st.toLowerCase().includes(q));
                      return (
                        <div
                          style={{
                            position: 'absolute',
                            top: '100%',
                            left: 0,
                            right: 0,
                            marginTop: '4px',
                            background: '#FFFFFF',
                            border: '1px solid #CBD5E1',
                            borderRadius: '10px',
                            boxShadow: '0 10px 25px rgba(15, 23, 42, 0.14)',
                            maxHeight: '190px',
                            overflowY: 'auto',
                            zIndex: 70,
                          }}
                        >
                          {list.length === 0 ? (
                            <div style={{ padding: '9px 11px', fontSize: '12px', color: '#64748B', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                              <span>No state found</span>
                              {callFbStateSearch.trim() && (
                                <button type="button" className="btn btn-sm btn-primary" onClick={() => toggleCallFbState(callFbStateSearch.trim())}>
                                  + Add &quot;{callFbStateSearch.trim()}&quot;
                                </button>
                              )}
                            </div>
                          ) : (
                            list.map((st) => {
                              const picked = callFbStates.includes(st);
                              return (
                                <div
                                  key={st}
                                  onMouseDown={(ev) => {
                                    ev.preventDefault();
                                    toggleCallFbState(st);
                                  }}
                                  style={{
                                    padding: '7px 11px',
                                    fontSize: '12.5px',
                                    cursor: 'pointer',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'space-between',
                                    background: picked ? '#EFF6FF' : '#FFFFFF',
                                    color: picked ? '#1D4ED8' : '#1E293B',
                                    fontWeight: picked ? 700 : 500,
                                    borderBottom: '1px solid #F1F5F9',
                                  }}
                                >
                                  <span>{st}</span>
                                  {picked && <span style={{ fontSize: '11.5px', fontWeight: 700 }}>✓ Selected</span>}
                                </div>
                              );
                            })
                          )}
                        </div>
                      );
                    })()}
                  </div>

                  {/* Preferred Admission City(s) — Exact Lead Form Style */}
                  <div className="form-group" ref={callFbCityRef} style={{ position: 'relative', margin: 0 }}>
                    <label className="form-label" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' }}>
                      <span>Preferred Admission City(s)</span>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                        <span style={{ fontSize: '10.5px', fontWeight: 700, color: '#059669', background: '#ECFDF5', padding: '2px 7px', borderRadius: '999px' }}>
                          {callFbCities.length} {callFbCities.length === 1 ? 'city' : 'cities'}
                        </span>
                        {callFbCities.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setCallFbCities([])}
                            style={{ border: 'none', background: 'transparent', color: '#DC2626', fontSize: '10.5px', fontWeight: 700, cursor: 'pointer', padding: 0 }}
                          >
                            Clear
                          </button>
                        )}
                      </span>
                    </label>
                    <div
                      onClick={() => setCallFbCityOpen(true)}
                      style={{
                        minHeight: '40px',
                        maxHeight: '110px',
                        overflowY: 'auto',
                        padding: '5px 9px',
                        border: callFbCityOpen ? '1.5px solid #2563EB' : '1px solid #CBD5E1',
                        borderRadius: '8px',
                        background: '#FFFFFF',
                        display: 'flex',
                        flexWrap: 'wrap',
                        alignItems: 'center',
                        gap: '5px',
                        cursor: 'text',
                        boxShadow: callFbCityOpen ? '0 0 0 3px rgba(37, 99, 235, 0.12)' : 'none',
                      }}
                    >
                      {callFbCities.map((ct) => (
                        <span
                          key={ct}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '5px',
                            padding: '3px 8px',
                            borderRadius: '6px',
                            background: '#ECFDF5',
                            border: '1px solid #A7F3D0',
                            color: '#065F46',
                            fontSize: '12px',
                            fontWeight: 600,
                          }}
                        >
                          <button
                            type="button"
                            onClick={(ev) => {
                              ev.stopPropagation();
                              toggleCallFbCity(ct);
                            }}
                            style={{ border: 'none', background: 'transparent', color: '#047857', cursor: 'pointer', padding: 0, lineHeight: 1, fontSize: '13px', fontWeight: 700 }}
                          >
                            ×
                          </button>
                          <span>{ct}</span>
                        </span>
                      ))}
                      <input
                        type="text"
                        value={callFbCitySearch}
                        onFocus={() => setCallFbCityOpen(true)}
                        onChange={(e) => {
                          setCallFbCitySearch(e.target.value);
                          setCallFbCityOpen(true);
                        }}
                        placeholder={callFbCities.length === 0 ? 'Search & select cities...' : 'Add more cities...'}
                        style={{ flex: 1, minWidth: '100px', border: 'none', outline: 'none', fontSize: '12.5px', padding: '3px 2px', background: 'transparent' }}
                      />
                    </div>
                    {callFbCityOpen && (() => {
                      const q = callFbCitySearch.trim().toLowerCase();
                      const pool =
                        callFbStates.length > 0
                          ? Array.from(
                              new Set(
                                callFbStates.flatMap((st) => callFbLocationOptions.stateToCities[st] || []),
                              ),
                            ).sort((a, b) => a.localeCompare(b))
                          : callFbLocationOptions.allCities;
                      const list = pool.filter((ct) => !q || ct.toLowerCase().includes(q));
                      return (
                        <div
                          style={{
                            position: 'absolute',
                            top: '100%',
                            left: 0,
                            right: 0,
                            marginTop: '4px',
                            background: '#FFFFFF',
                            border: '1px solid #CBD5E1',
                            borderRadius: '10px',
                            boxShadow: '0 10px 25px rgba(15, 23, 42, 0.14)',
                            maxHeight: '190px',
                            overflowY: 'auto',
                            zIndex: 70,
                          }}
                        >
                          {list.length === 0 ? (
                            <div style={{ padding: '9px 11px', fontSize: '12px', color: '#64748B', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                              <span>No city found</span>
                              {callFbCitySearch.trim() && (
                                <button type="button" className="btn btn-sm btn-primary" onClick={() => toggleCallFbCity(callFbCitySearch.trim())}>
                                  + Add &quot;{callFbCitySearch.trim()}&quot;
                                </button>
                              )}
                            </div>
                          ) : (
                            list.map((ct) => {
                              const picked = callFbCities.includes(ct);
                              const stLbl = callFbLocationOptions.cityToState[ct.toLowerCase()];
                              return (
                                <div
                                  key={ct}
                                  onMouseDown={(ev) => {
                                    ev.preventDefault();
                                    toggleCallFbCity(ct);
                                  }}
                                  style={{
                                    padding: '7px 11px',
                                    fontSize: '12.5px',
                                    cursor: 'pointer',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'space-between',
                                    background: picked ? '#ECFDF5' : '#FFFFFF',
                                    color: picked ? '#047857' : '#1E293B',
                                    fontWeight: picked ? 700 : 500,
                                    borderBottom: '1px solid #F1F5F9',
                                  }}
                                >
                                  <span>
                                    {ct} {stLbl ? <span style={{ fontSize: '11px', color: '#64748B' }}>({stLbl})</span> : null}
                                  </span>
                                  {picked && <span style={{ fontSize: '11.5px', fontWeight: 700 }}>✓ Selected</span>}
                                </div>
                              );
                            })
                          )}
                        </div>
                      );
                    })()}
                  </div>
                </div>

                <div className="form-group" style={{ margin: 0 }}>
                  <label className="form-label">
                    Parent Call Feedback &amp; Notes {isCallLaterOutcomeSelected ? '(Optional)' : '*'}
                  </label>
                  <textarea
                    rows={3}
                    className="form-control"
                    placeholder="Write what the parent discussed (preferred board, city, budget, visit interest)..."
                    value={callFbNotes}
                    onChange={(e) => setCallFbNotes(e.target.value)}
                  />
                  <small style={{ color: '#64748B', fontSize: '11px' }}>
                    Saving this sends an instant notification to the Manager so they can verify Genuine status &amp; proceed with Admission!
                  </small>
                </div>

                <div
                  style={{
                    padding: '10px 12px',
                    borderRadius: '10px',
                    border: '1px solid #BFDBFE',
                    background: '#F8FAFC',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '8px',
                  }}
                >
                  <div className="form-group" style={{ margin: 0 }}>
                    <label className="form-label" style={{ fontSize: '12px', color: '#0F172A' }}>
                      Paste Call Recording Link (Optional — Can Submit Without Link)
                    </label>
                    <input
                      type="text"
                      className="form-control"
                      placeholder="Optional: https://drive.google.com/... or leave blank"
                      value={callFbRecordingLink}
                      onChange={(e) => setCallFbRecordingLink(e.target.value)}
                    />
                  </div>
                  <div className="form-group" style={{ margin: 0 }}>
                    <label className="form-label" style={{ fontSize: '12px', color: '#0F172A' }}>
                      Or Upload Recording Audio File from Phone (Optional)
                    </label>
                    <input
                      type="file"
                      accept="audio/*,.mp3,.m4a,.wav,.aac,.ogg,.amr"
                      className="form-control"
                      style={{ fontSize: '12px', padding: '5px' }}
                      onChange={(e) => setCallFbRecordingFile(e.target.files?.[0] || null)}
                    />
                  </div>
                </div>
              </div>
              <div
                className="modal-footer"
                style={{ flexShrink: 0, borderTop: '1px solid #E2E8F0', background: '#FFFFFF', padding: '12px 18px' }}
              >
                <button type="button" className="btn btn-outline" onClick={() => setCallFeedbackLead(null)}>
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingCallFb}
                  className="btn btn-primary"
                >
                  {savingCallFb
                    ? 'Saving...'
                    : isCallLaterOutcomeSelected
                      ? 'Save & Move to Lead Follow-up'
                      : 'Save Feedback & Notify Manager'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ACID Side-by-Side Lead Merge Modal */}
      {showMergeModal && (
        <div className="modal-overlay" onClick={() => setShowMergeModal(false)}>
          <div
            className="modal-content"
            style={{ maxWidth: '720px' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <h3 style={{ fontSize: '16px', fontWeight: 800, color: 'var(--primary-navy)' }}>
                <CrmIcon name="git-merge" size={16} /> ACID Duplicate Lead Merge ($transaction)
              </h3>
              <button className="btn btn-sm btn-outline" onClick={() => setShowMergeModal(false)}>
                <CrmIcon name="x" size={16} />
              </button>
            </div>
            <form onSubmit={handleConfirmMerge}>
              <div className="modal-body">
                <p style={{ fontSize: '12.5px', color: '#475569' }}>
                  All remarks, shortlists, school applications, and commission records from the Secondary lead will be atomically transferred to the Primary lead, and the Secondary lead will be marked <code>merged</code>.
                </p>
                <div className="crm-grid-2" style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '12px' }}>
                  <div className="form-group">
                    <label className="form-label">Primary Lead (Keep Active) *</label>
                    <select
                      className="form-control"
                      required
                      value={mergePrimaryId}
                      onChange={(e) => setMergePrimaryId(e.target.value)}
                    >
                      <option value="">-- Select Primary Lead --</option>
                      {leads
                        .filter((l) => l.status !== 'merged')
                        .map((l) => (
                          <option key={l.id} value={l.id}>{l.leadNumber || l.id.slice(0, 8)} - {l.studentName} ({l.fatherPhone || l.mobile})</option>
                        ))}
                    </select>
                  </div>
                  <div className="form-group">
                    <label className="form-label">Secondary Duplicate Lead (Mark Merged) *</label>
                    <select
                      className="form-control"
                      required
                      value={mergeSecondaryId}
                      onChange={(e) => setMergeSecondaryId(e.target.value)}
                    >
                      <option value="">-- Select Duplicate Lead --</option>
                      {leads
                        .filter((l) => l.status !== 'merged' && l.id !== mergePrimaryId)
                        .map((l) => (
                          <option key={l.id} value={l.id}>{l.leadNumber || l.id.slice(0, 8)} - {l.studentName} ({l.fatherPhone || l.mobile})</option>
                        ))}
                    </select>
                  </div>
                </div>

                {primaryLeadObj && secondaryLeadObj && (
                  <div
                    className="crm-grid-2"
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                      gap: '12px',
                      background: '#F8FAFC',
                      border: '1px solid #CBD5E1',
                      borderRadius: '8px',
                      padding: '12px',
                      fontSize: '12px',
                      marginBottom: '12px',
                    }}
                  >
                    <div>
                      <strong style={{ color: '#166534' }}>KEEP: {primaryLeadObj.studentName}</strong>
                      <div>Class: {primaryLeadObj.admissionClass}</div>
                      <div>Phone: {primaryLeadObj.fatherPhone || primaryLeadObj.mobile}</div>
                      <div>Stage: {primaryLeadObj.stage || primaryLeadObj.status}</div>
                    </div>
                    <div>
                      <strong style={{ color: '#B45309' }}>MERGE INTO PRIMARY: {secondaryLeadObj.studentName}</strong>
                      <div>Class: {secondaryLeadObj.admissionClass}</div>
                      <div>Phone: {secondaryLeadObj.fatherPhone || secondaryLeadObj.mobile}</div>
                      <div>Stage: {secondaryLeadObj.stage || secondaryLeadObj.status}</div>
                    </div>
                  </div>
                )}

                <div className="form-group">
                  <label className="form-label">Merge Justification *</label>
                  <input
                    type="text"
                    className="form-control"
                    required
                    placeholder="Confirmed duplicate student inquiry from parent callback"
                    value={mergeReason}
                    onChange={(e) => setMergeReason(e.target.value)}
                  />
                </div>
              </div>
              <div className="modal-footer">
                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={() => setShowMergeModal(false)}
                >
                  Cancel
                </button>
                <button type="submit" className="btn btn-warning" disabled={busyAction}>
                  {busyAction ? 'Executing Transaction...' : 'Execute ACID Merge'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Call Recordings Drawer (Lead Management & Today's Work) */}
      <CallRecordingsDrawer
        leadId={recordingDrawerLead?.leadId || null}
        leadNumber={recordingDrawerLead?.leadNumber}
        studentName={recordingDrawerLead?.studentName}
        parentName={recordingDrawerLead?.parentName}
        phoneNumber={recordingDrawerLead?.phoneNumber}
        onClose={() => setRecordingDrawerLead(null)}
        onSaved={() => {
          apiCall('/calls/recordings/counts', 'GET', null, { skipCache: true })
            .then((res) => {
              const d = res?.data || res || {};
              if (d?.counts && typeof d.counts === 'object') setRecordingCounts(d.counts);
            })
            .catch(() => {});
        }}
      />
    </div>
  );
}

function LeadDetailModal({
  lead,
  schools,
  users,
  onClose,
  onOpenWhatsAppSchools,
  onOpenReasonModal,
  onRefresh,
  onShowToast,
}: {
  lead: any;
  schools: any[];
  users: any[];
  onClose: () => void;
  onOpenWhatsAppSchools?: (targetLead: any) => void;
  onOpenReasonModal: (
    action: 'delete' | 'restore' | 'reopen' | 'suspend' | 'expire' | 'force-expire' | 'disqualify',
    title: string,
    placeholder: string
  ) => void;
  onRefresh: () => void;
  onShowToast: (m: string, t?: 'success' | 'danger' | 'warning') => void;
}) {
  const { user } = useAuthStore();
  const [activeTab, setActiveTab] = useState<
    'overview' | 'call_reminders' | 'wa_chat' | 'profile' | 'remarks' | 'student_detail' | 'shortlist' | 'applications' | 'lifecycle' | 'comms'
  >('overview');
  const [showDossierFullProfile, setShowDossierFullProfile] = useState(false);
  const [showDossierEditModal, setShowDossierEditModal] = useState(false);
  const [fullLeadDetail, setFullLeadDetail] = useState<any>(null);
  const [loadingFullDetail, setLoadingFullDetail] = useState(true);
  const [showDossierCallForm, setShowDossierCallForm] = useState(false);
  const [dossierCallStartedAt, setDossierCallStartedAt] = useState<number | null>(null);
  const [dossierCallElapsedSec, setDossierCallElapsedSec] = useState(0);
  const [dossierCallOutcome, setDossierCallOutcome] = useState('Not Picked / Missed Call');

  useEffect(() => {
    if (!dossierCallStartedAt) return;
    const t = setInterval(() => {
      setDossierCallElapsedSec(Math.max(0, Math.floor((Date.now() - dossierCallStartedAt) / 1000)));
    }, 1000);
    return () => clearInterval(t);
  }, [dossierCallStartedAt]);
  const [dossierCallNotes, setDossierCallNotes] = useState('');
  const [savingDossierCall, setSavingDossierCall] = useState(false);

  const handleSaveDossierCallFeedback = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingDossierCall(true);
    try {
      await apiCall('/calls/log', 'POST', {
        lead_id: lead.id,
        leadId: lead.id,
        outcome: dossierCallOutcome,
        notes: dossierCallNotes.trim() || dossierCallOutcome,
        durationSeconds: dossierCallOutcome.toLowerCase().includes('connected') ? 180 : 0,
      });
      await apiCall(`/leads/${lead.id}/remarks`, 'POST', {
        content: `Call Logged (${dossierCallOutcome}): ${dossierCallNotes.trim() || 'No additional notes'}`,
      }).catch(() => {});
      onShowToast('Call feedback saved to Dossier!', 'success');
      setDossierCallNotes('');
      setShowDossierCallForm(false);
      loadDossierData();
      onRefresh();
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to log call feedback.', 'danger');
    } finally {
      setSavingDossierCall(false);
    }
  };

  // Edit Profile with Optimistic Lock
  const [editStudentName, setEditStudentName] = useState(lead.studentName || '');
  const [editCity, setEditCity] = useState(lead.city || '');
  const [editBudgetMax, setEditBudgetMax] = useState(String(lead.budgetMax || 800000));
  const [editStage, setEditStage] = useState(lead.stage || 'new');
  const [conflictAlert, setConflictAlert] = useState(false);

  // Remarks
  const [remarks, setRemarks] = useState<any[]>([]);
  const [newRemark, setNewRemark] = useState('');

  // Shortlist + Suggest
  const [shortlists, setShortlists] = useState<any[]>([]);
  const [suggestions, setSuggestions] = useState<any[]>([]);
  const [addSchoolId, setAddSchoolId] = useState(schools[0]?.id || '');
  const [shortlistPartnerFilter, setShortlistPartnerFilter] = useState<'ALL' | 'PARTNER' | 'NON_PARTNER'>('ALL');

  const isSchoolTieUp = (sc: any): boolean => {
    if (!sc) return false;
    if (typeof sc.isPartner === 'boolean') return sc.isPartner;
    const scId = sc.id || sc._id || sc.schoolId;
    const scName = String(sc.name || sc.schoolName || '').trim().toLowerCase();
    const found = schools.find(
      (m: any) =>
        (scId && (m.id === scId || m._id === scId)) ||
        (scName && String(m.name || '').trim().toLowerCase() === scName)
    );
    return Boolean(found?.isPartner);
  };

  // Applications
  const [applications, setApplications] = useState<any[]>([]);
  const [newAppSchoolId, setNewAppSchoolId] = useState(schools[0]?.id || '');
  const [newAppFee, setNewAppFee] = useState('500000');

  // Lifecycle & Follow-up
  const [lifecycle, setLifecycle] = useState<any>(null);
  const [nextFollowUpDate, setNextFollowUpDate] = useState(
    lead.nextFollowUpDate ? String(lead.nextFollowUpDate).slice(0, 10) : ''
  );
  const [followUpReason, setFollowUpReason] = useState('');

  // Communications & Verification
  const [waMessage, setWaMessage] = useState(
    `Thank you for connecting with *BoardingEdu*! 🙏🎓\n\nDear *${lead.fatherName || lead.parentName || 'Parent'}*,\nThank you for submitting your admission inquiry for *${lead.studentName}* (${lead.admissionClass || lead.applyingForGrade || 'Class 6'}).\n\nOur counselling team will personally connect with you shortly to assist you further.\n\nWarm Regards,\nBoardingEdu – School Admission Counselling Team`
  );
  const [callOutcome, setCallOutcome] = useState('Connected - Interested');
  const [callNotes, setCallNotes] = useState('');
  const [pendingBlockMsg, setPendingBlockMsg] = useState<string | null>(null);
  const [returnReasonText, setReturnReasonText] = useState(lead.returnRemarks || '');
  const [manualSchoolName, setManualSchoolName] = useState('');
  const [manualSchoolCity, setManualSchoolCity] = useState(lead.city || '');
  const [manualSchoolBoard, setManualSchoolBoard] = useState('CBSE');
  const [manualSchoolFee, setManualSchoolFee] = useState('450000');

  // Strictly filter schools by the lead's selected preferred area/city/state
  const leadPreferredAreaLabel = useMemo(() => {
    return String(
      lead.preferredLocation ||
        lead.city ||
        lead.state ||
        lead.remarksJson?.state ||
        ''
    ).trim();
  }, [lead]);

  const areaMatchedSchools = useMemo(() => {
    if (!leadPreferredAreaLabel) return schools;
    const rawLoc = leadPreferredAreaLabel;
    const parenMatch = rawLoc.match(/\(([^)]+)\)\s*$/);
    const statesFromParen = parenMatch
      ? parenMatch[1].split(/[,&]/).map((s) => s.trim().toLowerCase()).filter(Boolean)
      : [];
    const hasExplicitPreferredLoc = Boolean(String(lead.preferredLocation || '').trim());
    const fallbackState = String(lead.state || lead.remarksJson?.state || '').trim().toLowerCase();
    const states =
      statesFromParen.length > 0
        ? statesFromParen
        : !hasExplicitPreferredLoc && fallbackState
          ? [fallbackState]
          : [];
    const citiesPart = parenMatch ? rawLoc.slice(0, parenMatch.index).trim() : rawLoc;
    const tokens = citiesPart
      .split(/[,/|–-]/)
      .map((t) => t.trim().toLowerCase())
      .filter((t) => t.length >= 2 && !/^(all(\s+cities|\s+states|\s+areas|\s+india)?|any|anywhere|pan\s*india|india)$/i.test(t));
    const escapeRx = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

    const exactMatches = schools.filter((sc: any) => {
      const scCity = String(sc.city || '').trim().toLowerCase();
      const scState = String(sc.state || '').trim().toLowerCase();
      if (states.length > 0 && scState && !states.some((st) => scState === st || scState.includes(st) || st.includes(scState))) {
        return false;
      }
      if (tokens.length > 0) {
        const cityHit = tokens.some((tok) => {
          if (scCity === tok || scState === tok) return true;
          const rx = new RegExp(`\\b${escapeRx(tok)}\\b`, 'i');
          return rx.test(scCity) || (!parenMatch && rx.test(scState));
        });
        if (cityHit) return true;
      }
      if (states.length > 0 && scState) {
        return states.some((st) => scState === st || scState.includes(st) || st.includes(scState));
      }
      return tokens.length === 0;
    });

    if (exactMatches.length > 0) return exactMatches;

    // Fallback to state schools if exact city has 0 schools in DB
    const fallbackStates = Array.from(
      new Set([
        ...statesFromParen,
        ...(fallbackState ? [fallbackState] : []),
        ...shortlists.map((sl: any) => String(sl.school?.state || '').trim().toLowerCase()).filter(Boolean),
      ])
    );
    if (fallbackStates.length > 0) {
      const stateMatches = schools.filter((sc: any) => {
        const scState = String(sc.state || '').trim().toLowerCase();
        return Boolean(scState && fallbackStates.some((st) => scState === st || scState.includes(st) || st.includes(scState)));
      });
      if (stateMatches.length > 0) return stateMatches;
    }

    return schools;
  }, [schools, lead, leadPreferredAreaLabel, shortlists]);

  const filteredAreaSchools = useMemo(() => {
    return areaMatchedSchools
      .filter((sc: any) => {
        const tieUp = isSchoolTieUp(sc);
        if (shortlistPartnerFilter === 'PARTNER' && !tieUp) return false;
        if (shortlistPartnerFilter === 'NON_PARTNER' && tieUp) return false;
        return true;
      })
      .sort((a: any, b: any) => (isSchoolTieUp(b) ? 1 : 0) - (isSchoolTieUp(a) ? 1 : 0));
  }, [areaMatchedSchools, shortlistPartnerFilter, schools]);

  useEffect(() => {
    setAddSchoolId(filteredAreaSchools[0]?.id || '');
  }, [lead.id, filteredAreaSchools]);

  useEffect(() => {
    setEditStudentName(lead.studentName || '');
    setEditCity(lead.city || '');
    setEditBudgetMax(String(lead.budgetMax || 800000));
    setEditStage(lead.stage || 'new');
    setConflictAlert(false);
  }, [lead]);

  const loadDossierData = async () => {
    setLoadingFullDetail(true);
    try {
      const [detailRes, remRes, slRes, appRes, lifeRes] = await Promise.all([
        apiCall(`/leads/${lead.id}`).catch(() => null),
        apiCall(`/leads/${lead.id}/remarks`).catch(() => ({ remarks: [] })),
        apiCall(`/leads/${lead.id}/shortlists`).catch(() => ({ shortlists: [] })),
        apiCall(`/applications?leadId=${lead.id}`).catch(() => ({ applications: [] })),
        apiCall(`/leads/${lead.id}/expiry-lifecycle`).catch(() => null),
      ]);
      const fullObj = detailRes?.lead || detailRes?.data?.lead || detailRes?.data || detailRes || null;
      if (fullObj) setFullLeadDetail(fullObj);
      setRemarks(remRes?.remarks || remRes?.data?.remarks || remRes?.data || fullObj?.remarks || []);
      setShortlists(slRes?.shortlists || slRes?.data?.shortlists || slRes?.data || fullObj?.shortlists || []);
      const allApps = appRes?.applications || appRes?.items || appRes?.data?.applications || fullObj?.applications || [];
      setApplications(
        Array.isArray(allApps) ? allApps.filter((a: any) => a.leadId === lead.id) : []
      );
      setLifecycle(lifeRes?.data || lifeRes);
    } catch {
      // ignore non-fatal sub-loads
    } finally {
      setLoadingFullDetail(false);
    }
  };

  useEffect(() => {
    loadDossierData();
  }, [lead.id]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiCall(`/leads/${lead.id}`, 'PUT', {
        studentName: editStudentName.trim(),
        city: editCity.trim(),
        budgetMax: Number(editBudgetMax || 0),
        stage: editStage,
        version: Number(lead.version || 1),
      });
      onShowToast('Lead updated & version incremented.', 'success');
      setConflictAlert(false);
      onRefresh();
    } catch (err: any) {
      if (err?.status === 409) {
        setConflictAlert(true);
        onShowToast('409 Conflict: Record modified by another user. Please refresh.', 'warning');
      } else {
        onShowToast(err?.message || 'Failed to update lead.', 'danger');
      }
    }
  };

  const handleAddRemark = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRemark.trim()) return;
    try {
      await apiCall(`/leads/${lead.id}/remarks`, 'POST', { note: newRemark.trim() });
      setNewRemark('');
      onShowToast('Remark appended permanently.', 'success');
      loadDossierData();
    } catch (err: any) {
      onShowToast(err?.message || 'Could not append remark.', 'danger');
    }
  };

  const handleRunSuggestions = async () => {
    try {
      const res = await apiCall('/match/suggest', 'POST', { leadId: lead.id, topN: 10 });
      const list = res?.matches || res?.schools || res?.data?.matches || res?.data || [];
      setSuggestions(Array.isArray(list) ? list : []);
      onShowToast(`Scored ${Array.isArray(list) ? list.length : 0} matching schools using 8 criteria weights!`, 'success');
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to run 8-criteria match engine.', 'danger');
    }
  };

  const handleAddShortlist = async (schoolIdToAdd: string) => {
    if (!schoolIdToAdd) return;
    try {
      await apiCall(`/leads/${lead.id}/shortlist`, 'POST', {
        school_id: schoolIdToAdd,
        priority_rank: shortlists.length + 1,
      });
      onShowToast('School added to shortlist.', 'success');
      loadDossierData();
    } catch (err: any) {
      onShowToast(err?.message || 'Shortlist failed (check unique constraint).', 'warning');
    }
  };

  const handleRemoveShortlist = async (schoolId: string) => {
    try {
      await apiCall(`/leads/${lead.id}/shortlist/${schoolId}`, 'DELETE');
      onShowToast('Removed from shortlist.', 'success');
      loadDossierData();
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to remove shortlist.', 'danger');
    }
  };

  const handleCreateApplication = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAppSchoolId) return;
    try {
      await apiCall('/applications', 'POST', {
        leadId: lead.id,
        schoolId: newAppSchoolId,
        appliedClass: lead.admissionClass || 'Class 6',
        academicYear: '2026-27',
        annualFee: Number(newAppFee || 500000),
      });
      onShowToast('School application created at Sub-Stage A (Waiting).', 'success');
      loadDossierData();
      onRefresh();
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to create application.', 'danger');
    }
  };

  const handleUpdateSubStage = async (app: any, subStage: string) => {
    try {
      const res = await apiCall(`/applications/${app.id}/sub-stage`, 'PUT', {
        sub_stage: subStage,
        annualFee: Number(app.confirmedRevenue || newAppFee || 500000),
      });
      const comm = res?.commission || res?.data?.commission;
      if (subStage === 'C_formalities_done' && comm?.id) {
        onShowToast('Sub-Stage C completed! Commission entry automatically generated.', 'success');
      } else {
        onShowToast(`Updated sub-stage to ${subStage} (No commission before C).`, 'success');
      }
      loadDossierData();
      onRefresh();
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to update sub-stage.', 'danger');
    }
  };

  const handleUpdateFollowUp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (followUpReason.trim().length < 5) {
      onShowToast('Follow-up change reason must be at least 5 characters.', 'warning');
      return;
    }
    try {
      await apiCall(`/leads/${lead.id}/follow-up`, 'PUT', {
        nextFollowUpDate,
        reason: followUpReason.trim(),
      });
      setFollowUpReason('');
      onShowToast('Follow-up date updated & audited.', 'success');
      loadDossierData();
      onRefresh();
    } catch (err: any) {
      onShowToast(err?.message || 'Follow-up update failed.', 'danger');
    }
  };

  const handleExtendCycle = async () => {
    try {
      await apiCall(`/leads/${lead.id}/extend-cycle`, 'POST', { reason: 'Parent actively engaged' });
      onShowToast('90-day cycle extended!', 'success');
      loadDossierData();
    } catch (err: any) {
      onShowToast(err?.message || 'Cycle extend failed.', 'danger');
    }
  };

  const handleGenerateWaLink = async () => {
    setPendingBlockMsg(null);
    if (waMessage.length > 2000) {
      onShowToast('WhatsApp message cannot exceed 2000 characters.', 'danger');
      return;
    }
    try {
      const res = await apiCall('/whatsapp/generate-link', 'POST', {
        lead_id: lead.id,
        message: waMessage.trim(),
      });
      const url = res?.whatsappUrl || res?.whatsapp_url || res?.waUrl || res?.url || res?.data?.whatsappUrl || res?.data?.whatsapp_url || res?.data?.waUrl || res?.data?.url;
      if (url) window.open(url, '_blank', 'noopener,noreferrer');
      window.dispatchEvent(new CustomEvent('crm-logging-queue-updated'));
      onShowToast('WhatsApp link opened & added to Pending Logging Queue.', 'success');
    } catch (err: any) {
      if (err?.status === 409) {
        setPendingBlockMsg(err.message);
        onShowToast('409 Layer-3 Block: Resolve pending outcome on prior lead first.', 'warning');
      } else {
        onShowToast(err?.message || 'WhatsApp error.', 'danger');
      }
    }
  };

  const handleLogCall = async (e: React.FormEvent) => {
    e.preventDefault();
    setPendingBlockMsg(null);
    try {
      await apiCall('/calls/log', 'POST', {
        lead_id: lead.id,
        outcome: callOutcome,
        notes: callNotes.trim() || callOutcome,
      });
      setCallNotes('');
      window.dispatchEvent(new CustomEvent('crm-logging-queue-updated'));
      onShowToast('Call logged & audited!', 'success');
      loadDossierData();
    } catch (err: any) {
      if (err?.status === 409) {
        setPendingBlockMsg(err.message);
      } else {
        onShowToast(err?.message || 'Call log failed.', 'danger');
      }
    }
  };

  const dossierObj = fullLeadDetail || lead;
  const topCallLogs: any[] = Array.isArray(dossierObj?.callLogs) ? dossierObj.callLogs : [];
  const topWaLogs: any[] = Array.isArray(dossierObj?.whatsappLogs) ? dossierObj.whatsappLogs : [];
  const topOutboundWa = topWaLogs.filter((w: any) => String(w?.direction || 'outbound').toLowerCase() !== 'inbound');
  const topIsUnanswered = (cl: any) => {
    const oc = String(cl?.outcome || '').toLowerCase();
    const dur = Number(cl?.durationSeconds || 0);
    if (
      oc.includes('no_answer') ||
      oc.includes('not_picked') ||
      oc.includes('not picked') ||
      oc.includes('missed') ||
      oc.includes('busy') ||
      oc.includes('switched_off') ||
      oc.includes('switched off') ||
      oc.includes('callback_later') ||
      oc.includes('call later') ||
      oc.includes('not spoken')
    ) {
      return true;
    }
    return (
      dur < 30 &&
      oc !== 'interested' &&
      !oc.includes('connected - interested') &&
      oc !== 'not_interested' &&
      oc !== 'wrong_number'
    );
  };
  const topUnansweredCalls = topCallLogs.filter(topIsUnanswered);
  const topScore = Number(dossierObj?.leadScore ?? dossierObj?.score ?? 0);
  const topClassLabel = String(
    dossierObj?.applyingForGrade || dossierObj?.admissionClass || dossierObj?.classGrade || 'N/A',
  );
  const topFollowUpHistory: any[] = Array.isArray(dossierObj?.followUpHistory) ? dossierObj.followUpHistory : [];
  const wasSlotMissed = (slotRaw: any, createdRaw?: any) => {
    if (!slotRaw) return false;
    const slotMs = new Date(slotRaw).getTime();
    if (Number.isNaN(slotMs) || slotMs >= Date.now()) return false;
    const createdMs = createdRaw ? new Date(createdRaw).getTime() : 0;
    const calledNearSlot = topCallLogs.some((cl: any) => {
      const cMs = new Date(cl?.calledAt || cl?.createdAt || 0).getTime();
      if (Number.isNaN(cMs)) return false;
      if (createdMs && cMs < createdMs) return false;
      return cMs >= slotMs - 10 * 60 * 1000 && cMs <= slotMs + 25 * 60 * 1000;
    });
    return !calledNearSlot;
  };
  const topMissedHistorySlots = topFollowUpHistory.filter((fh: any) => wasSlotMissed(fh.newDate, fh.createdAt));
  const topNextFollowRaw = dossierObj?.nextFollowUpDate || dossierObj?.nextFollowUpAt || lead?.nextFollowUpDate;
  const topNextFollowMs = topNextFollowRaw ? new Date(topNextFollowRaw).getTime() : NaN;
  const topLatestCallMs = topCallLogs[0]?.calledAt ? new Date(topCallLogs[0].calledAt).getTime() : 0;
  const topMissedScheduledCall =
    !Number.isNaN(topNextFollowMs) &&
    topNextFollowMs < Date.now() &&
    topLatestCallMs < topNextFollowMs;
  const topAssignedMgrName =
    dossierObj?.assignedManager?.fullName ||
    dossierObj?.verifiedBy?.fullName ||
    'Assigned Manager';
  const topLastActivityRaw =
    topCallLogs[0]?.calledAt ||
    topWaLogs[0]?.sentAt ||
    remarks[0]?.createdAt ||
    dossierObj?.updatedAt ||
    dossierObj?.createdAt;
  const fmtTopDT = (dt: any) => {
    if (!dt) return '—';
    const x = new Date(dt);
    if (Number.isNaN(x.getTime())) return '—';
    return x.toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });
  };
  const studentInitials = String(lead.studentName || 'ST')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0] || '')
    .join('')
    .toUpperCase();

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div
        className="modal-content lead-dossier-modal"
        style={{ maxWidth: '1160px', width: '96vw', maxHeight: '93vh', overflowY: 'auto', borderRadius: '14px' }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Enterprise Header (Matching Reference Image) */}
        <div
          className="modal-header lead-modal-header lead-dossier-header"
          style={{
            padding: '14px 20px',
            borderBottom: '1px solid #E2E8F0',
            background: '#FFFFFF',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '12px',
            flexWrap: 'wrap',
          }}
        >
          <div style={{ minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <CrmIcon name="folder-open" size={18} color="#1E293B" />
              <h3 style={{ fontSize: '18px', fontWeight: 800, color: '#0F172A', margin: 0 }}>
                {lead.studentName} ({lead.leadNumber || lead.id?.slice(0, 8)}) &bull; v{lead.version || 1}
              </h3>
              <span
                style={{
                  fontSize: '11.5px',
                  fontWeight: 700,
                  padding: '2px 9px',
                  borderRadius: '999px',
                  background: '#EFF6FF',
                  color: '#1D4ED8',
                  border: '1px solid #BFDBFE',
                }}
              >
                {topClassLabel}
              </span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', marginTop: '5px', fontSize: '12px', color: '#475569' }}>
              <span>
                Score: <strong>{topScore}</strong>{topScore >= 70 ? ' (High Priority)' : ''}
              </span>
              <span>
                Mobile: <strong>{lead.parentPhone || lead.fatherPhone || lead.mobile || 'N/A'}</strong>
              </span>
              {topUnansweredCalls.length > 0 && (
                <button
                  type="button"
                  onClick={() => setActiveTab('call_reminders')}
                  style={{
                    fontSize: '11.5px',
                    fontWeight: 700,
                    padding: '2px 10px',
                    borderRadius: '999px',
                    background: '#FEF3C7',
                    color: '#92400E',
                    border: '1px solid #FDE68A',
                    cursor: 'pointer',
                  }}
                >
                  Unanswered Calls Tracker: {topUnansweredCalls.length} Failed {topUnansweredCalls.length === 1 ? 'Attempt' : 'Attempts'}
                </button>
              )}
            </div>
          </div>
          <div className="lead-dossier-actions" style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
            {onOpenWhatsAppSchools && (
              <button
                type="button"
                className="btn btn-sm btn-success"
                style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}
                onClick={() => onOpenWhatsAppSchools(fullLeadDetail || lead)}
              >
                <CrmIcon name="whatsapp" size={14} /> Send Schools on WhatsApp
              </button>
            )}
            <button
              type="button"
              className="btn btn-sm btn-outline"
              style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', background: '#FFFFFF' }}
              onClick={() => setActiveTab('wa_chat')}
            >
              <CrmIcon name="message-square" size={14} /> WhatsApp Chat History
            </button>
            <a
              href={`tel:${String(lead.parentPhone || lead.fatherPhone || lead.mobile || '').replace(/\s+/g, '')}`}
              className="btn btn-sm btn-primary"
              style={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: '5px' }}
              onClick={() => {
                setDossierCallStartedAt(Date.now());
                setDossierCallElapsedSec(0);
                setActiveTab('overview');
              }}
            >
              <CrmIcon name="phone" size={14} /> {dossierCallStartedAt ? `On Call (${String(Math.floor(dossierCallElapsedSec / 60)).padStart(2, '0')}:${String(dossierCallElapsedSec % 60).padStart(2, '0')})` : 'Call Parent'}
            </a>
            <button
              type="button"
              className="btn btn-sm btn-outline"
              style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', background: '#FFFFFF' }}
              onClick={() => setActiveTab('remarks')}
            >
              + Add Note
            </button>
            <button className="btn btn-sm btn-outline" onClick={onClose}>
              <CrmIcon name="x" size={16} />
            </button>
          </div>
        </div>

        {/* Hero Profile + 5-Metric Summary Bar (Matching Reference Image) */}
        <div
          className="lead-dossier-hero"
          style={{
            padding: '12px 20px',
            background: '#F8FAFC',
            borderBottom: '1px solid #E2E8F0',
            display: 'flex',
            gap: '12px',
            flexWrap: 'wrap',
            alignItems: 'stretch',
          }}
        >
          {/* Left Student Profile Mini-Card */}
          <div
            style={{
              background: '#FFFFFF',
              border: '1px solid #E2E8F0',
              borderRadius: '12px',
              padding: '10px 14px',
              display: 'flex',
              alignItems: 'center',
              gap: '11px',
              flex: '1 1 250px',
              minWidth: '230px',
            }}
          >
            <div
              style={{
                width: '44px',
                height: '44px',
                borderRadius: '12px',
                background: '#EFF6FF',
                border: '1px solid #BFDBFE',
                color: '#1D4ED8',
                fontSize: '15px',
                fontWeight: 800,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              {studentInitials}
            </div>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: '13.5px', fontWeight: 800, color: '#0F172A' }}>
                {lead.studentName} | {topClassLabel} | Score: {topScore}
              </div>
              <div style={{ fontSize: '11.5px', color: '#475569', marginTop: '2px' }}>
                Status: <strong>{String(dossierObj?.status || 'Active Lead').replace(/_/g, ' ')}</strong>
              </div>
              <div style={{ fontSize: '11px', color: '#64748B', marginTop: '1px' }}>
                Last Activity: {fmtTopDT(topLastActivityRaw)}
              </div>
            </div>
          </div>

          {/* Right 5-KPI Strip */}
          <div
            className="lead-dossier-kpi-strip"
            style={{
              background: '#FFFFFF',
              border: '1px solid #E2E8F0',
              borderRadius: '12px',
              padding: '10px 14px',
              flex: '3 1 540px',
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(115px, 1fr))',
              gap: '10px',
              alignItems: 'center',
            }}
          >
            <div>
              <div style={{ fontSize: '11px', fontWeight: 600, color: '#64748B' }}>Lead Score</div>
              <div style={{ fontSize: '18px', fontWeight: 800, color: '#0F172A', marginTop: '2px' }}>{topScore}/100</div>
            </div>
            <div style={{ borderLeft: '1px solid #F1F5F9', paddingLeft: '10px' }}>
              <div style={{ fontSize: '11px', fontWeight: 600, color: '#64748B' }}>Schools Sent</div>
              <div style={{ fontSize: '18px', fontWeight: 800, color: '#0F172A', marginTop: '2px' }}>{shortlists.length}</div>
            </div>
            <div style={{ borderLeft: '1px solid #F1F5F9', paddingLeft: '10px' }}>
              <div style={{ fontSize: '11px', fontWeight: 600, color: '#64748B' }}>Unanswered Calls</div>
              <div style={{ fontSize: '18px', fontWeight: 800, color: topUnansweredCalls.length > 0 ? '#DC2626' : '#0F172A', marginTop: '2px' }}>
                {topUnansweredCalls.length}
              </div>
              <div style={{ fontSize: '10px', color: '#64748B' }}>No Pick-up / Not Picked Up</div>
            </div>
            <div style={{ borderLeft: '1px solid #F1F5F9', paddingLeft: '10px' }}>
              <div style={{ fontSize: '11px', fontWeight: 600, color: '#64748B' }}>WA Messages</div>
              <div style={{ fontSize: '18px', fontWeight: 800, color: '#0F172A', marginTop: '2px' }}>{topOutboundWa.length}</div>
              <div style={{ fontSize: '10px', color: '#64748B' }}>Total sent to parent</div>
            </div>
            <div style={{ borderLeft: '1px solid #F1F5F9', paddingLeft: '10px' }}>
              <div style={{ fontSize: '11px', fontWeight: 600, color: topMissedScheduledCall ? '#B91C1C' : '#64748B' }}>
                {topMissedScheduledCall ? 'Missed Scheduled Call' : 'Next Follow-up'}
              </div>
              <div style={{ fontSize: '12.5px', fontWeight: 800, color: topMissedScheduledCall ? '#DC2626' : '#0F172A', marginTop: '3px', lineHeight: 1.25 }}>
                {topNextFollowRaw ? fmtTopDT(topNextFollowRaw) : 'Not Scheduled'}
              </div>
              <div style={{ fontSize: '10px', fontWeight: topMissedScheduledCall ? 700 : 500, color: topMissedScheduledCall ? '#B91C1C' : '#64748B', marginTop: '1px' }}>
                {topMissedScheduledCall
                  ? 'Not Called by Manager'
                  : topNextFollowRaw
                    ? '(Callback Later)'
                    : 'No pending reminder'}
              </div>
            </div>
          </div>
        </div>

        {/* Sub-Tabs */}
        <div className="lead-dossier-tabs" style={{ display: 'flex', gap: '6px', padding: '10px 20px', borderBottom: '1px solid #E2E8F0', flexWrap: 'wrap', background: '#FFFFFF' }}>
          {(
            [
              ['overview', 'Full Dossier (Complete Record)'],
              ['call_reminders', `Call & Reminders (${topCallLogs.length})`],
              ['wa_chat', `WhatsApp Chat History (${topWaLogs.length})`],
              ['profile', 'Profile (v' + (lead.version || 1) + ')'],
              ['remarks', `Remarks (${remarks.length})`],
              ['student_detail', 'Student Detail'],
            ] as const
          ).map(([k, lbl]) => (
            <button
              key={k}
              type="button"
              onClick={() => setActiveTab(k)}
              style={{
                padding: '6px 12px',
                borderRadius: '8px',
                fontSize: '12px',
                fontWeight: 700,
                cursor: 'pointer',
                border: activeTab === k ? '1px solid #2563EB' : '1px solid transparent',
                background: activeTab === k ? '#2563EB' : 'transparent',
                color: activeTab === k ? '#FFFFFF' : '#334155',
              }}
            >
              {lbl}
            </button>
          ))}
        </div>

        <div className="modal-body">
          {activeTab === 'student_detail' && (() => {
            const d = fullLeadDetail || lead;
            const rawPref = String(d.preferredLocation || '').trim();
            const parenMatch = rawPref.match(/\(([^)]+)\)\s*$/);
            const statesList = parenMatch
              ? parenMatch[1].split(/[,&]/).map((s: string) => s.trim()).filter(Boolean)
              : String(d.state || d.remarksJson?.state || '')
                  .split(/[,&]/)
                  .map((s: string) => s.trim())
                  .filter(Boolean);
            const citiesStr = parenMatch ? rawPref.slice(0, parenMatch.index).trim() : rawPref;
            const citiesList = citiesStr
              ? citiesStr.split(',').map((c: string) => c.trim()).filter(Boolean)
              : [];
            const compactCityDisplay =
              citiesList.length > 3
                ? `${citiesList.slice(0, 3).join(', ')} (+${citiesList.length - 3} more)`
                : citiesList.join(', ') || d.city || 'N/A';
            const boardingLabelMap: Record<string, string> = {
              boarding: 'Boarding School',
              day_boarding: 'Day Boarding',
              day_school: 'Day School',
            };
            const genderMap: Record<string, string> = {
              male: 'Male (Boy)',
              female: 'Female (Girl)',
              other: 'Other',
            };
            const schoolGenderMap: Record<string, string> = {
              co_ed: 'Co-ed',
              boys: 'Boys Only',
              girls: 'Girls Only',
            };
            const categoryLabel =
              boardingLabelMap[String(d.boardingPreference || '').toLowerCase()] || 'Boarding School';
            const regDate = d.createdAt
              ? new Date(d.createdAt).toLocaleString('en-IN', {
                  day: 'numeric',
                  month: 'short',
                  year: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
                })
              : 'N/A';
            const regDtLong = d.createdAt
              ? new Date(d.createdAt).toLocaleString('en-IN', {
                  day: '2-digit',
                  month: 'long',
                  year: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
                  hour12: true,
                })
              : 'N/A';
            const gradeDisplay =
              (d.applyingForGrade && String(d.applyingForGrade).toUpperCase() !== 'TBD'
                ? d.applyingForGrade
                : null) ||
              d.admissionClass ||
              (d.classGrade ? `Class ${d.classGrade}` : 'N/A');
            const renderKv = (label: string, val: React.ReactNode) => (
              <div className="crm-profile-kv-item" key={label}>
                <span className="crm-profile-kv-label">{label}</span>
                <span className="crm-profile-kv-colon">:</span>
                <span className="crm-profile-kv-value">{val || 'N/A'}</span>
              </div>
            );

            return (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                {/* Exact Admission Seeker Card (Matching Reference Image 2) */}
                <div
                  style={{
                    background: '#F7F8FA',
                    borderRadius: '6px',
                    border: '1px solid #E2E8F0',
                    overflow: 'hidden',
                    boxShadow: '0 1px 4px rgba(15, 23, 42, 0.04)',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '12px',
                      padding: '12px 18px',
                      flexWrap: 'wrap',
                      borderBottom: '1px solid #E2E8F0',
                      background: '#F7F8FA',
                    }}
                  >
                    <input
                      type="checkbox"
                      aria-label={`Select ${d.studentName || 'student'}`}
                      style={{ width: '16px', height: '16px', accentColor: '#0284C7', cursor: 'pointer', flexShrink: 0 }}
                    />
                    <h3 style={{ margin: 0, fontSize: '18px', fontWeight: 600, color: '#475569' }}>
                      {d.studentName || 'Unnamed Student'}
                    </h3>
                    <span style={{ fontSize: '11.5px', fontWeight: 700, color: '#0369A1', background: '#E0F2FE', padding: '2px 8px', borderRadius: '4px' }}>
                      {d.leadNumber || 'LEAD'}
                    </span>
                  </div>

                  <div
                    style={{
                      display: 'flex',
                      gap: '20px',
                      padding: '16px 18px',
                      alignItems: 'flex-start',
                      flexWrap: 'wrap',
                    }}
                  >
                    {/* Left Square Profile Avatar Box */}
                    <div
                      style={{
                        width: '122px',
                        height: '122px',
                        background: '#FFFFFF',
                        border: '1px solid #E2E8F0',
                        padding: '6px',
                        flexShrink: 0,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        boxSizing: 'border-box',
                      }}
                    >
                      <div
                        style={{
                          width: '100%',
                          height: '100%',
                          background: '#CBD5E1',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          overflow: 'hidden',
                        }}
                      >
                        <svg viewBox="0 0 100 100" width="94" height="94" aria-hidden="true">
                          <circle cx="50" cy="36" r="19" fill="#FFFFFF" />
                          <path d="M16 96 C16 68, 84 68, 84 96 Z" fill="#FFFFFF" />
                        </svg>
                      </div>
                    </div>

                    {/* Right 2-Column Aligned Key-Value Grid */}
                    <div style={{ flex: '1 1 420px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: '12px' }}>
                      <div
                        style={{
                          display: 'grid',
                          gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
                          gap: '8px 28px',
                          fontSize: '13px',
                          color: '#475569',
                        }}
                      >
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '7px' }}>
                          <div style={{ display: 'grid', gridTemplateColumns: '115px 12px 1fr' }}>
                            <span style={{ color: '#64748B' }}>Student Name</span>
                            <span>:</span>
                            <span style={{ color: '#0F172A', fontWeight: 600 }}>{d.studentName || 'N/A'}</span>
                          </div>
                          <div style={{ display: 'grid', gridTemplateColumns: '115px 12px 1fr' }}>
                            <span style={{ color: '#64748B' }}>Father Name</span>
                            <span>:</span>
                            <span style={{ color: '#334155', fontWeight: 500 }}>{d.fatherName || d.parentName || 'N/A'}</span>
                          </div>
                          <div style={{ display: 'grid', gridTemplateColumns: '115px 12px 1fr' }}>
                            <span style={{ color: '#64748B' }}>Email</span>
                            <span>:</span>
                            <span style={{ color: '#334155', wordBreak: 'break-word' }}>{d.parentEmail || d.email || d.remarksJson?.parentEmail || 'N/A'}</span>
                          </div>
                          <div style={{ display: 'grid', gridTemplateColumns: '115px 12px 1fr' }}>
                            <span style={{ color: '#64748B' }}>Annual Budget</span>
                            <span>:</span>
                            <span style={{ color: '#0F2D59', fontWeight: 700 }}>{d.annualBudget || 'N/A'}</span>
                          </div>
                          <div style={{ display: 'grid', gridTemplateColumns: '115px 12px 1fr' }}>
                            <span style={{ color: '#64748B' }}>City Name</span>
                            <span>:</span>
                            <span style={{ color: '#334155' }}>{compactCityDisplay}</span>
                          </div>
                          <div style={{ display: 'grid', gridTemplateColumns: '115px 12px 1fr' }}>
                            <span style={{ color: '#64748B' }}>Registered On</span>
                            <span>:</span>
                            <span style={{ color: '#334155' }}>{regDate}</span>
                          </div>
                        </div>

                        <div style={{ display: 'flex', flexDirection: 'column', gap: '7px' }}>
                          <div style={{ display: 'grid', gridTemplateColumns: '115px 12px 1fr' }}>
                            <span style={{ color: '#64748B' }}>Category</span>
                            <span>:</span>
                            <span style={{ color: '#334155', fontWeight: 500 }}>{categoryLabel}</span>
                          </div>
                          <div style={{ display: 'grid', gridTemplateColumns: '115px 12px 1fr' }}>
                            <span style={{ color: '#64748B' }}>Mobile</span>
                            <span>:</span>
                            <span style={{ color: '#334155', fontWeight: 500 }}>{d.parentPhone || d.fatherPhone || d.mobile || 'N/A'}</span>
                          </div>
                          <div style={{ display: 'grid', gridTemplateColumns: '115px 12px 1fr' }}>
                            <span style={{ color: '#64748B' }}>State Name</span>
                            <span>:</span>
                            <span style={{ color: '#334155' }}>{statesList.join(', ') || 'N/A'}</span>
                          </div>
                          <div style={{ display: 'grid', gridTemplateColumns: '115px 12px 1fr' }}>
                            <span style={{ color: '#64748B' }}>Class / Board</span>
                            <span>:</span>
                            <span style={{ color: '#334155' }}>
                              {gradeDisplay} • {d.preferredBoard || d.board || 'CBSE'}
                            </span>
                          </div>
                          <div style={{ display: 'grid', gridTemplateColumns: '115px 12px 1fr' }}>
                            <span style={{ color: '#64748B' }}>Schools Matched</span>
                            <span>:</span>
                            <span style={{ color: '#15803D', fontWeight: 700 }}>
                              {areaMatchedSchools.length} Schools
                            </span>
                          </div>
                        </div>
                      </div>

                      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', flexWrap: 'wrap', marginTop: '4px' }}>
                        <button
                          type="button"
                          onClick={() => setShowDossierFullProfile((prev) => !prev)}
                          style={{
                            background: '#0097C7',
                            color: '#FFFFFF',
                            border: 'none',
                            borderRadius: '4px',
                            padding: '8px 20px',
                            fontSize: '13px',
                            fontWeight: 600,
                            cursor: 'pointer',
                          }}
                        >
                          {showDossierFullProfile ? 'Hide Profile' : 'View Profile'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowDossierEditModal(true)}
                          style={{
                            background: '#46B8DA',
                            color: '#FFFFFF',
                            border: 'none',
                            borderRadius: '4px',
                            padding: '8px 20px',
                            fontSize: '13px',
                            fontWeight: 600,
                            cursor: 'pointer',
                          }}
                        >
                          Edit Admission Seeker
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Expandable Full Profile (Exact Lead Form Fields Only) */}
                {showDossierFullProfile && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                    <div className="crm-profile-section">
                      <div className="crm-profile-section-header">
                        <span>{d.studentName || 'Student Profile'} — Basic &amp; Academic Information</span>
                        <span style={{ fontSize: '12px', opacity: 0.9 }}>{d.leadNumber || 'LEAD'}</span>
                      </div>
                      <div className="crm-profile-kv-grid">
                        {renderKv('Student Name', d.studentName || 'N/A')}
                        {renderKv('Academic Year', d.academicYear || d.admissionSession || '2026-27')}
                        {renderKv('Class / Grade', gradeDisplay)}
                        {renderKv('Board', d.preferredBoard || d.board || 'CBSE')}
                        {renderKv('School Type', categoryLabel)}
                        {renderKv('Annual Fees / Budget', <strong style={{ color: '#0F2D59' }}>{d.annualBudget || 'N/A'}</strong>)}
                        {renderKv('Student Gender', genderMap[String(d.studentGender || '').toLowerCase()] || d.studentGender || 'N/A')}
                        {renderKv('School Gender Pref', schoolGenderMap[String(d.remarksJson?.schoolGenderPref || '').toLowerCase()] || d.remarksJson?.schoolGenderPref || 'Co-ed')}
                        {renderKv('Previous Class %', d.previousClassPercentage ? `${d.previousClassPercentage}%` : 'N/A')}
                        {renderKv('Registered On', regDtLong)}
                      </div>
                    </div>

                    <div className="crm-profile-section">
                      <div className="crm-profile-section-header">
                        <span>Parent &amp; Contact Information</span>
                      </div>
                      <div className="crm-profile-kv-grid">
                        {renderKv("Father's Name", d.fatherName || d.parentName || 'N/A')}
                        {renderKv("Father's Occupation", d.fatherOccupation || 'N/A')}
                        {renderKv("Mother's Name", d.motherName || d.remarksJson?.motherName || 'N/A')}
                        {renderKv("Mother's Occupation", d.motherOccupation || 'N/A')}
                        {renderKv('Mobile', d.parentPhone || d.fatherPhone || d.mobile || 'N/A')}
                        {renderKv('Mobile Alt', d.alternateMobile || 'N/A')}
                        {renderKv('WhatsApp Number', d.whatsappNumber || d.parentPhone || d.mobile || 'N/A')}
                        {renderKv('Guardian Mobile', d.guardianMobile || 'N/A')}
                        {renderKv('Email', d.parentEmail || d.email || d.remarksJson?.parentEmail || 'N/A')}
                        {renderKv('Preferred Contact Time', d.preferredContactTime || 'Anytime')}
                      </div>
                    </div>

                    <div className="crm-profile-section">
                      <div className="crm-profile-section-header">
                        <span>Location, Source &amp; Remark</span>
                      </div>
                      <div className="crm-profile-kv-grid">
                        {renderKv('Preferred State(s)', statesList.join(', ') || 'N/A')}
                        {renderKv('City Resident', d.city || 'N/A')}
                        {renderKv('Preferred Cities', citiesList.join(', ') || d.preferredLocation || 'N/A')}
                        {renderKv('Source', d.leadSource || d.source || 'Call')}
                        {renderKv('Source Detail', d.sourceDetail || 'N/A')}
                        {renderKv('Initial Remark / Note', d.notes || d.parentRequirements || 'N/A')}
                      </div>
                    </div>
                  </div>
                )}

                {showDossierEditModal && (
                  <EditLeadModal
                    lead={d}
                    zIndex={2450}
                    onClose={() => setShowDossierEditModal(false)}
                    onRefresh={() => {
                      loadDossierData();
                      onRefresh();
                    }}
                    onShowToast={onShowToast}
                  />
                )}
              </div>
            );
          })()}

          {activeTab === 'call_reminders' && (() => {
            const d = fullLeadDetail || lead;
            const callLogsList: any[] = Array.isArray(d?.callLogs) ? d.callLogs : [];
            const followUpChanges: any[] = Array.isArray(d?.followUpHistory) ? d.followUpHistory : [];
            const nextFollowRaw = d?.nextFollowUpDate || d?.nextFollowUpAt || lead?.nextFollowUpDate;
            const nextFollowObj = nextFollowRaw ? new Date(nextFollowRaw) : null;
            const isValidNext = nextFollowObj && !Number.isNaN(nextFollowObj.getTime());
            const latestCallMs = callLogsList[0]?.calledAt ? new Date(callLogsList[0].calledAt).getTime() : 0;
            const isMissedByManager =
              Boolean(isValidNext) &&
              nextFollowObj!.getTime() < Date.now() &&
              latestCallMs < nextFollowObj!.getTime();
            const fmtDT = (dt: any) => {
              if (!dt) return '—';
              const x = new Date(dt);
              if (Number.isNaN(x.getTime())) return '—';
              return x.toLocaleString('en-IN', {
                day: '2-digit',
                month: 'short',
                year: 'numeric',
                hour: '2-digit',
                minute: '2-digit',
                hour12: true,
              });
            };

            const isUnansweredCallLog = (cl: any) => {
              const oc = String(cl?.outcome || '').toLowerCase();
              const dur = Number(cl?.durationSeconds || 0);
              if (
                oc.includes('no_answer') ||
                oc.includes('not_picked') ||
                oc.includes('not picked') ||
                oc.includes('missed') ||
                oc.includes('busy') ||
                oc.includes('switched_off') ||
                oc.includes('switched off') ||
                oc.includes('callback_later') ||
                oc.includes('call later') ||
                oc.includes('not spoken')
              ) {
                return true;
              }
              return (
                dur < 30 &&
                oc !== 'interested' &&
                !oc.includes('connected - interested') &&
                oc !== 'not_interested' &&
                oc !== 'wrong_number'
              );
            };
            const unansweredCalls = callLogsList.filter(isUnansweredCallLog);

            return (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                {/* Summary KPI Strip */}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '10px' }}>
                  <div style={{ padding: '12px 14px', borderRadius: '10px', background: '#EFF6FF', border: '1px solid #BFDBFE' }}>
                    <div style={{ fontSize: '10.5px', fontWeight: 800, color: '#1D4ED8', textTransform: 'uppercase' }}>Total Calls Made</div>
                    <div style={{ fontSize: '20px', fontWeight: 800, color: '#0F172A', marginTop: '4px' }}>
                      {callLogsList.length} {callLogsList.length === 1 ? 'Call' : 'Calls'}
                    </div>
                  </div>
                  <div style={{ padding: '12px 14px', borderRadius: '10px', background: '#FEF2F2', border: '1px solid #FECACA' }}>
                    <div style={{ fontSize: '10.5px', fontWeight: 800, color: '#B91C1C', textTransform: 'uppercase' }}>Parent Did Not Pick Up</div>
                    <div style={{ fontSize: '20px', fontWeight: 800, color: '#991B1B', marginTop: '4px' }}>
                      {unansweredCalls.length} {unansweredCalls.length === 1 ? 'Time' : 'Times'}
                    </div>
                  </div>
                  <div style={{ padding: '12px 14px', borderRadius: '10px', background: '#FFFBEB', border: '1px solid #FDE68A' }}>
                    <div style={{ fontSize: '10.5px', fontWeight: 800, color: '#B45309', textTransform: 'uppercase' }}>Call Time Changed / Rescheduled</div>
                    <div style={{ fontSize: '20px', fontWeight: 800, color: '#0F172A', marginTop: '4px' }}>
                      {followUpChanges.length} {followUpChanges.length === 1 ? 'Time' : 'Times'}
                    </div>
                  </div>
                  <div
                    style={{
                      padding: '12px 14px',
                      borderRadius: '10px',
                      background: isMissedByManager ? '#FEF2F2' : isValidNext ? '#F0FDF4' : '#F8FAFC',
                      border: `1px solid ${isMissedByManager ? '#FCA5A5' : isValidNext ? '#86EFAC' : '#E2E8F0'}`,
                    }}
                  >
                    <div
                      style={{
                        fontSize: '10.5px',
                        fontWeight: 800,
                        color: isMissedByManager ? '#B91C1C' : isValidNext ? '#15803D' : '#475569',
                        textTransform: 'uppercase',
                      }}
                    >
                      {isMissedByManager ? 'Missed / Ignored Reminder' : 'Active Call Reminder'}
                    </div>
                    <div style={{ fontSize: '13px', fontWeight: 800, color: '#0F172A', marginTop: '5px' }}>
                      {isValidNext ? fmtDT(nextFollowObj) : 'No Pending Reminder'}
                    </div>
                    {isMissedByManager && (
                      <div style={{ fontSize: '11px', fontWeight: 700, color: '#DC2626', marginTop: '3px' }}>
                        Manager has not called after scheduled time
                      </div>
                    )}
                  </div>
                </div>

                {/* Missed / Forgotten Scheduled Calls Alert Box inside Call & Reminders */}
                {(isMissedByManager || topMissedHistorySlots.length > 0) && (
                  <div
                    style={{
                      background: '#FEF2F2',
                      border: '1.5px solid #FCA5A5',
                      borderRadius: '12px',
                      padding: '12px 14px',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '6px',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      <strong style={{ fontSize: '12.5px', color: '#991B1B', textTransform: 'uppercase' }}>
                        Missed / Forgotten Parent Calls ({Math.max(topMissedHistorySlots.length, isMissedByManager ? 1 : 0)})
                      </strong>
                      <span style={{ fontSize: '11px', fontWeight: 800, padding: '2px 9px', borderRadius: '999px', background: '#DC2626', color: '#FFFFFF' }}>
                        Not Called on Time
                      </span>
                    </div>
                    {isMissedByManager && isValidNext && (
                      <div style={{ fontSize: '12px', color: '#7F1D1D' }}>
                        &bull; You were supposed to call the parent on <strong>{fmtDT(nextFollowObj)}</strong>, but did <strong>not call</strong> after the scheduled time.
                      </div>
                    )}
                    {topMissedHistorySlots.slice(0, 5).map((ms: any, i: number) => (
                      <div key={ms.id || i} style={{ fontSize: '12px', color: '#7F1D1D' }}>
                        &bull; Scheduled callback on <strong>{fmtDT(ms.newDate)}</strong> (by {ms.user?.fullName || 'Manager'}) was <strong>missed / forgotten</strong> — no call was made at the scheduled time.
                      </div>
                    ))}
                  </div>
                )}

                {/* Unanswered / Parent Not Picked Call Attempts Section */}
                <div style={{ border: '1px solid #FECACA', borderRadius: '12px', overflow: 'hidden', background: '#FFFFFF' }}>
                  <div
                    style={{
                      padding: '10px 14px',
                      background: '#FEF2F2',
                      borderBottom: '1px solid #FECACA',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: '8px',
                      flexWrap: 'wrap',
                    }}
                  >
                    <span style={{ fontSize: '12.5px', fontWeight: 800, color: '#991B1B' }}>
                      Unanswered / Not Picked Call Record ({unansweredCalls.length} {unansweredCalls.length === 1 ? 'Time' : 'Times'})
                    </span>
                    <span style={{ fontSize: '11px', fontWeight: 700, color: '#B91C1C' }}>
                      Calls attempted where parent did not pick up / asked to call later
                    </span>
                  </div>
                  {unansweredCalls.length === 0 ? (
                    <div style={{ padding: '14px', fontSize: '12.5px', color: '#64748B', textAlign: 'center' }}>
                      No unanswered / not-picked call attempts recorded for this parent.
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column' }}>
                      {unansweredCalls.map((cl: any, idx: number) => {
                        const dur = Number(cl.durationSeconds || 0);
                        const durStr = `${String(Math.floor(dur / 60)).padStart(2, '0')}:${String(dur % 60).padStart(2, '0')}`;
                        return (
                          <div
                            key={cl.id || idx}
                            style={{
                              padding: '10px 14px',
                              borderBottom: idx === unansweredCalls.length - 1 ? 'none' : '1px solid #FEE2E2',
                              display: 'flex',
                              justifyContent: 'space-between',
                              alignItems: 'flex-start',
                              gap: '10px',
                              flexWrap: 'wrap',
                            }}
                          >
                            <div style={{ flex: 1, minWidth: '200px' }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '7px', flexWrap: 'wrap' }}>
                                <span style={{ fontSize: '11px', fontWeight: 800, padding: '2px 8px', borderRadius: '6px', background: '#FEE2E2', color: '#B91C1C' }}>
                                  Not Picked #{unansweredCalls.length - idx}
                                </span>
                                <strong style={{ fontSize: '12.5px', color: '#0F172A' }}>
                                  {cl.caller?.fullName || 'Manager'}
                                </strong>
                                <span style={{ fontSize: '11px', fontWeight: 700, padding: '2px 8px', borderRadius: '999px', background: '#FFFBEB', color: '#B45309', border: '1px solid #FDE68A' }}>
                                  {String(cl.outcome || 'Not Picked').replace(/_/g, ' ')}
                                </span>
                                <span style={{ fontSize: '11px', fontFamily: 'monospace', color: '#64748B', fontWeight: 700 }}>
                                  ({durStr})
                                </span>
                              </div>
                              <div style={{ fontSize: '12px', color: '#475569', marginTop: '4px' }}>
                                {cl.notes || 'Parent did not pick up — follow-up rescheduled.'}
                              </div>
                            </div>
                            <div style={{ fontSize: '11px', color: '#64748B', whiteSpace: 'nowrap', fontWeight: 600 }}>
                              {fmtDT(cl.calledAt || cl.createdAt)}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Follow-up Reminder Schedule & Reschedule History */}
                <div style={{ border: '1px solid #E2E8F0', borderRadius: '12px', overflow: 'hidden', background: '#FFFFFF' }}>
                  <div style={{ padding: '10px 14px', background: '#F8FAFC', borderBottom: '1px solid #E2E8F0', fontSize: '12.5px', fontWeight: 800, color: '#0F172A' }}>
                    Reminder &amp; Follow-up Schedule Changes ({followUpChanges.length})
                  </div>
                  {followUpChanges.length === 0 ? (
                    <div style={{ padding: '16px', fontSize: '12.5px', color: '#64748B', textAlign: 'center' }}>
                      No follow-up reminder changes logged yet.
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column' }}>
                      {followUpChanges.map((fh: any, idx: number) => {
                        const slotMissed = wasSlotMissed(fh.newDate, fh.createdAt);
                        return (
                          <div
                            key={fh.id || idx}
                            style={{
                              padding: '10px 14px',
                              borderBottom: idx === followUpChanges.length - 1 ? 'none' : '1px solid #F1F5F9',
                              background: slotMissed ? '#FFF5F5' : '#FFFFFF',
                              display: 'flex',
                              justifyContent: 'space-between',
                              alignItems: 'flex-start',
                              gap: '10px',
                              flexWrap: 'wrap',
                            }}
                          >
                            <div>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', fontSize: '12.5px', fontWeight: 700, color: '#0F172A' }}>
                                <span>
                                  {fh.oldDate ? `${fmtDT(fh.oldDate)} → ` : 'Scheduled: '}
                                  <span style={{ color: slotMissed ? '#DC2626' : '#1D4ED8' }}>{fmtDT(fh.newDate)}</span>
                                </span>
                                {slotMissed && (
                                  <span
                                    style={{
                                      fontSize: '10.5px',
                                      fontWeight: 800,
                                      padding: '2px 8px',
                                      borderRadius: '999px',
                                      background: '#FEE2E2',
                                      color: '#B91C1C',
                                      border: '1px solid #FCA5A5',
                                    }}
                                  >
                                    Missed — Not Called on Time
                                  </span>
                                )}
                              </div>
                              <div style={{ fontSize: '12px', color: '#475569', marginTop: '2px' }}>
                                Feedback / Reason: {fh.reason || '—'}
                              </div>
                              {slotMissed && (
                                <div style={{ fontSize: '11.5px', fontWeight: 700, color: '#B91C1C', marginTop: '3px' }}>
                                  You had to call the parent at {fmtDT(fh.newDate)}, but you did not call at the scheduled time.
                                </div>
                              )}
                            </div>
                            <div style={{ fontSize: '11px', color: '#64748B', textAlign: 'right' }}>
                              <div>By: <strong>{fh.user?.fullName || 'Manager'}</strong></div>
                              <div>{fmtDT(fh.createdAt)}</div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Complete Call & Feedback History */}
                <div style={{ border: '1px solid #E2E8F0', borderRadius: '12px', overflow: 'hidden', background: '#FFFFFF' }}>
                  <div style={{ padding: '10px 14px', background: '#F8FAFC', borderBottom: '1px solid #E2E8F0', fontSize: '12.5px', fontWeight: 800, color: '#0F172A' }}>
                    Parent Call History &amp; Written Feedback ({callLogsList.length})
                  </div>
                  {callLogsList.length === 0 ? (
                    <div style={{ padding: '18px', fontSize: '12.5px', color: '#64748B', textAlign: 'center' }}>
                      No calls logged with this parent yet.
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column' }}>
                      {callLogsList.map((cl: any, idx: number) => {
                        const dur = Number(cl.durationSeconds || 0);
                        const durStr = `${String(Math.floor(dur / 60)).padStart(2, '0')}:${String(dur % 60).padStart(2, '0')}`;
                        return (
                          <div
                            key={cl.id || idx}
                            style={{
                              padding: '12px 14px',
                              borderBottom: idx === callLogsList.length - 1 ? 'none' : '1px solid #F1F5F9',
                              display: 'flex',
                              flexDirection: 'column',
                              gap: '6px',
                            }}
                          >
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                <span style={{ fontSize: '11px', fontWeight: 800, padding: '2px 8px', borderRadius: '6px', background: '#DBEAFE', color: '#1D4ED8' }}>
                                  Call #{callLogsList.length - idx}
                                </span>
                                <strong style={{ fontSize: '12.5px', color: '#0F172A' }}>
                                  {cl.caller?.fullName || 'Manager'}
                                </strong>
                                <span style={{ fontSize: '11px', fontWeight: 700, padding: '2px 8px', borderRadius: '999px', background: '#F1F5F9', color: '#334155', border: '1px solid #CBD5E1' }}>
                                  {String(cl.outcome || 'Logged').replace(/_/g, ' ')}
                                </span>
                                <span style={{ fontSize: '11.5px', fontFamily: 'monospace', fontWeight: 700, color: '#047857' }}>
                                  Duration: {durStr}
                                </span>
                              </div>
                              <span style={{ fontSize: '11px', color: '#64748B' }}>{fmtDT(cl.calledAt || cl.createdAt)}</span>
                            </div>
                            <div
                              style={{
                                fontSize: '12.5px',
                                color: '#1E293B',
                                background: '#F8FAFC',
                                border: '1px solid #E2E8F0',
                                borderRadius: '8px',
                                padding: '8px 10px',
                              }}
                            >
                              <strong>Feedback:</strong> {cl.notes || 'No written notes.'}
                            </div>
                            {cl.recordingLink && (
                              <div>
                                <a
                                  href={cl.recordingLink}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  style={{ fontSize: '11.5px', fontWeight: 700, color: '#2563EB' }}
                                >
                                  Open Call Recording Link
                                </a>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            );
          })()}

          {activeTab === 'overview' && (() => {
            const d = fullLeadDetail || lead;
            const fmtDateTime = (dt: any) => {
              if (!dt) return '—';
              try {
                return new Date(dt).toLocaleString('en-IN', {
                  day: '2-digit',
                  month: 'short',
                  year: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
                  hour12: true,
                });
              } catch {
                return '—';
              }
            };
            const fmtRole = (r?: string) => {
              const up = String(r || '').toUpperCase();
              if (up === 'SUPER_ADMIN' || up === 'ADMIN') return 'Admin';
              if (up === 'SENIOR_MANAGER' || up === 'MANAGER' || up === 'SR_COUNSELLOR') return 'Manager';
              if (up === 'COUNSELLOR' || up === 'JR_COUNSELLOR') return 'Counsellor';
              return r || 'Staff';
            };
            const detailTours: any[] = Array.isArray(d.tours) ? d.tours : [];
            const detailApps: any[] = Array.isArray(d.applications) && d.applications.length > 0 ? d.applications : applications;
            const detailWaLogs: any[] = Array.isArray(d.whatsappLogs) ? d.whatsappLogs : [];
            const detailCallLogs: any[] = Array.isArray(d.callLogs) ? d.callLogs : [];
            const isDossierAdmin = ['SUPER_ADMIN', 'ADMIN'].includes(String(user?.role || '').toUpperCase());
            const isDossierManager = ['SENIOR_MANAGER', 'MANAGER', 'SR_COUNSELLOR'].includes(String(user?.role || '').toUpperCase());

            // Extract unique schools sent to parent on WhatsApp (from outbound WA logs + shortlists)
            const outboundWaLogs = detailWaLogs.filter((w: any) => String(w.direction || 'outbound').toLowerCase() !== 'inbound');
            const waSharedSchoolsSet = new Set<string>();
            for (const w of outboundWaLogs) {
              const body = String(w.messageBody || w.message || '');
              const numberedMatches = body.match(/^\s*(?:\*)?\d+\.\s*\*?([^*\n–—(-]+)/gm) || [];
              for (const line of numberedMatches) {
                const cleaned = line.replace(/^\s*(?:\*)?\d+\.\s*\*?/, '').replace(/\*\s*$/, '').trim();
                if (
                  cleaned.length >= 4 &&
                  cleaned.length <= 80 &&
                  !/^(get school|book a free|schedule an|online|offline|registration|student interaction|document verification|offer letter|baseline assessment|admission process)/i.test(cleaned)
                ) {
                  waSharedSchoolsSet.add(cleaned);
                }
              }
            }
            for (const sl of shortlists) {
              if (sl.school?.name) waSharedSchoolsSet.add(sl.school.name);
            }
            const waSharedSchoolsList = Array.from(waSharedSchoolsSet);

            // Chronological School Visits (Visit #1 -> Visit #2 -> Visit #3...)
            const chronologicalTours = [...detailTours].sort(
              (a: any, b: any) => new Date(a.scheduledAt || a.createdAt || 0).getTime() - new Date(b.scheduledAt || b.createdAt || 0).getTime()
            );

            const hasAdmissionConfirmed = detailApps.some((a: any) => a.subStage === 'C_formalities_done' || a.stage === 'admitted') || String(d.status || '').toLowerCase() === 'admitted';

            // Compute Counsellor vs Manager Work Summary on this Lead
            const counsellorId = d.assignedCounsellor?.id;
            const managerId = d.assignedManager?.id;
            const counsellorWaCount = detailWaLogs.filter((w: any) => w.direction !== 'inbound' && (w.sentBy === counsellorId || fmtRole(w.sender?.role) === 'Counsellor')).length;
            const managerWaCount = detailWaLogs.filter((w: any) => w.direction !== 'inbound' && (w.sentBy === managerId || fmtRole(w.sender?.role) === 'Manager')).length;
            const counsellorCallCount = detailCallLogs.filter((c: any) => c.calledBy === counsellorId || fmtRole(c.caller?.role) === 'Counsellor').length;
            const managerCallCount = detailCallLogs.filter((c: any) => c.calledBy === managerId || fmtRole(c.caller?.role) === 'Manager').length;
            const counsellorRemarks = remarks.filter((r: any) => fmtRole(r.userRole) === 'Counsellor' || (d.assignedCounsellor?.fullName && r.userName === d.assignedCounsellor.fullName));
            const managerRemarks = remarks.filter((r: any) => fmtRole(r.userRole) === 'Manager' || (d.assignedManager?.fullName && r.userName === d.assignedManager.fullName));

            // Collect complete timestamped Manager Work Activity on this Lead (kab-kab kaam kiya)
            const managerActivities: Array<{ at: string; label: string }> = [];
            for (const c of detailCallLogs) {
              if (c.calledBy === managerId || fmtRole(c.caller?.role) === 'Manager') {
                const ts = c.calledAt || c.createdAt;
                if (ts) {
                  managerActivities.push({
                    at: ts,
                    label: `Call Logged (${String(c.outcome || 'Connected').replace(/_/g, ' ')})`,
                  });
                }
              }
            }
            for (const w of detailWaLogs) {
              if (w.direction !== 'inbound' && (w.sentBy === managerId || fmtRole(w.sender?.role) === 'Manager')) {
                const ts = w.sentAt || w.createdAt;
                if (ts) {
                  managerActivities.push({ at: ts, label: 'WhatsApp Sent' });
                }
              }
            }
            for (const r of managerRemarks) {
              if (r.createdAt) {
                const snippet = String(r.content || r.remark || '').replace(/\s+/g, ' ').trim().slice(0, 42);
                managerActivities.push({
                  at: r.createdAt,
                  label: snippet ? `Remark: "${snippet}${String(r.content || '').length > 42 ? '…' : ''}"` : 'Remark Added',
                });
              }
            }
            if (d.verifiedAt) {
              managerActivities.push({
                at: d.verifiedAt,
                label: `Lead Verification (${d.verificationStatus || 'VERIFIED'})`,
              });
            }
            for (const sl of shortlists) {
              if (sl.createdAt) {
                managerActivities.push({
                  at: sl.createdAt,
                  label: `Shortlisted: ${sl.school?.name || sl.schoolName || 'School'}`,
                });
              }
            }
            for (const t of detailTours) {
              const ts = t.createdAt || t.scheduledAt;
              if (ts) {
                managerActivities.push({
                  at: ts,
                  label: `School Visit (${t.schoolName || t.school?.name || 'Campus'})`,
                });
              }
            }
            for (const app of detailApps) {
              const ts = app.updatedAt || app.createdAt;
              if (ts) {
                managerActivities.push({
                  at: ts,
                  label: `Application (${app.school?.name || app.schoolName || 'School'})`,
                });
              }
            }
            managerActivities.sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());
            const managerLastWorkedAt = managerActivities[0]?.at || null;
            const managerFirstWorkedAt = managerActivities.length > 0 ? managerActivities[managerActivities.length - 1].at : null;

            // Collect actual commissions (deduplicated) + projected future commission for Admin
            const commMap = new Map<string, any>();
            for (const c of Array.isArray(d.commissions) ? d.commissions : []) {
              if (c?.id) commMap.set(c.id, c);
            }
            for (const app of detailApps) {
              for (const c of Array.isArray(app.commissions) ? app.commissions : []) {
                if (c?.id) commMap.set(c.id, c);
              }
            }
            const actualCommissions = Array.from(commMap.values());
            const refSchool =
              detailApps[0]?.school ||
              shortlists[0]?.school ||
              detailTours[0]?.school ||
              null;
            const refAnnualFee =
              Number(detailApps[0]?.confirmedRevenue || 0) ||
              Number(refSchool?.minFeeAnnual || refSchool?.annualFeeMin || 0) ||
              Number(d.budgetMax || d.budgetMin || 500000);
            const refCommPct = Number(refSchool?.commissionPct || refSchool?.commissionPercentage || 10);
            const projectedCompanyComm = Math.round((refAnnualFee * refCommPct) / 100);
            const projectedCounsellorShare = Math.round(projectedCompanyComm * 0.2);
            const projectedManagerShare = Math.round(projectedCompanyComm * 0.15);
            const projectedNetProfit = Math.max(0, projectedCompanyComm - projectedCounsellorShare - projectedManagerShare);

            // Flatten all fee installments across all applications for this lead
            const allInstallments: any[] = [];
            for (const app of detailApps) {
              const sName = app.school?.name || app.schoolName || 'School';
              const insts = Array.isArray(app.installments) ? app.installments : [];
              for (const inst of insts) {
                allInstallments.push({ ...inst, _schoolName: sName });
              }
            }
            const totalFeeAmt = allInstallments.reduce((acc, i) => acc + Number(i.amount || i.dueAmount || 0), 0);
            const totalPaidAmt = allInstallments
              .filter((i) => ['PAID', 'VERIFIED', 'paid', 'verified'].includes(String(i.status || '')))
              .reduce((acc, i) => acc + Number(i.paidAmount || i.amount || 0), 0);
            const totalPendingAmt = Math.max(0, totalFeeAmt - totalPaidAmt);

            // Build complete chronological journey timeline
            const timelineEvents: Array<{ at: string; badge: string; color: string; title: string; detail: string; actor: string }> = [];
            if (d.createdAt) {
              timelineEvents.push({
                at: d.createdAt,
                badge: 'LEAD SUBMITTED',
                color: '#2563EB',
                title: `Lead Created (${d.leadNumber || ''})`,
                detail: `Student: ${d.studentName} • Preferred Area: ${d.preferredLocation || d.city || 'N/A'} • Budget: ${d.annualBudget || 'N/A'}`,
                actor: d.createdBy?.fullName ? `${d.createdBy.fullName} (${fmtRole(d.createdBy.role)})` : 'System / WhatsApp',
              });
            }
            if (d.verifiedAt || d.verifiedBy?.fullName) {
              timelineEvents.push({
                at: d.verifiedAt || d.updatedAt || d.createdAt,
                badge: 'VERIFICATION',
                color: '#15803D',
                title: `Verification Status: ${d.verificationStatus || 'VERIFIED'}`,
                detail: d.returnRemarks || 'Lead verified as genuine and approved for counselling.',
                actor: d.verifiedBy?.fullName ? `${d.verifiedBy.fullName} (${fmtRole(d.verifiedBy.role)})` : 'Manager / Admin',
              });
            }
            for (const sl of shortlists) {
              timelineEvents.push({
                at: sl.createdAt || d.updatedAt,
                badge: 'SHORTLISTED',
                color: '#7C3AED',
                title: `School Shortlisted: ${sl.school?.name || sl.schoolName || 'School'}`,
                detail: `${sl.school?.city || ''}${sl.school?.board ? ` • ${sl.school.board}` : ''}`,
                actor: d.assignedManager?.fullName || d.assignedCounsellor?.fullName || 'CRM Staff',
              });
            }
            for (const t of detailTours) {
              const modeLbl =
                t.tourType === 'RESCHEDULED'
                  ? 'Revisit / Reschedule'
                  : t.tourType === 'ONLINE_ZOOM'
                  ? 'Online Live Zoom Tour'
                  : 'Physical Campus Visit';
              timelineEvents.push({
                at: t.scheduledAt || t.createdAt,
                badge: t.status === 'COMPLETED' ? 'VISIT COMPLETED' : 'SCHOOL VISIT',
                color: t.status === 'COMPLETED' ? '#0F766E' : '#D97706',
                title: `${modeLbl} — ${t.schoolName || t.school?.name || 'School'} (${t.status})`,
                detail: [
                  t.proceedAdmission === true ? 'Decision: PROCEED TO ADMISSION' : t.proceedAdmission === false ? 'Decision: NOT PROCEEDING' : '',
                  t.postTourFeedback || '',
                ].filter(Boolean).join(' • ') || 'Scheduled school visit / meeting',
                actor: d.assignedManager?.fullName ? `${d.assignedManager.fullName} (Manager)` : 'Manager / Bot',
              });
            }
            for (const app of detailApps) {
              timelineEvents.push({
                at: app.admissionDate || app.updatedAt || app.createdAt,
                badge: app.subStage === 'C_formalities_done' || app.stage === 'admitted' ? 'ADMISSION CONFIRMED' : 'APPLICATION',
                color: app.subStage === 'C_formalities_done' || app.stage === 'admitted' ? '#166534' : '#1D4ED8',
                title: `${app.school?.name || app.schoolName || 'School'} — Stage: ${app.stage || 'applied'} ${app.subStage ? `(${app.subStage})` : ''}`,
                detail: app.confirmedRevenue ? `Confirmed Annual Fee: ₹${Number(app.confirmedRevenue).toLocaleString('en-IN')}` : 'Admission application tracked in CRM',
                actor: d.assignedManager?.fullName ? `${d.assignedManager.fullName} (Manager)` : 'Manager / Admin',
              });
            }
            for (const inst of allInstallments) {
              const isPaid = ['PAID', 'VERIFIED', 'paid', 'verified'].includes(String(inst.status || ''));
              timelineEvents.push({
                at: inst.paidAt || inst.dueDate || inst.createdAt,
                badge: isPaid ? 'FEE PAID' : 'FEE PENDING',
                color: isPaid ? '#15803D' : '#DC2626',
                title: `${inst._schoolName} — Installment #${inst.installmentNumber || inst.installmentNo || 1}: ₹${Number(inst.amount || inst.paidAmount || 0).toLocaleString('en-IN')}`,
                detail: `Status: ${inst.status || 'PENDING'}${inst.paymentMode ? ` • Mode: ${inst.paymentMode}` : ''}${inst.transactionRef ? ` • Ref: ${inst.transactionRef}` : ''}`,
                actor: d.assignedManager?.fullName || 'Accounts / Manager',
              });
            }
            for (const r of remarks.slice(0, 15)) {
              timelineEvents.push({
                at: r.createdAt,
                badge: 'REMARK / NOTE',
                color: '#475569',
                title: r.content || r.remark || '',
                detail: '',
                actor: r.userName ? `${r.userName}${r.userRole ? ` (${fmtRole(r.userRole)})` : ''}` : 'Staff',
              });
            }
            timelineEvents.sort((a, b) => new Date(b.at || 0).getTime() - new Date(a.at || 0).getTime());

            return (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                {loadingFullDetail && (
                  <div style={{ fontSize: '12px', color: '#2563EB', fontWeight: 600 }}>
                    Loading complete end-to-end dossier record...
                  </div>
                )}

                {/* Active Call Bar in Dossier — Feedback opens ONLY when Manager finishes call */}
                {dossierCallStartedAt && (
                  <div
                    style={{
                      background: '#F0FDF4',
                      border: '1.5px solid #22C55E',
                      borderRadius: '10px',
                      padding: '10px 14px',
                      marginBottom: '12px',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: '10px',
                      flexWrap: 'wrap',
                    }}
                  >
                    <strong style={{ fontSize: '12.5px', color: '#166534', display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <CrmIcon name="phone" size={15} color="#16A34A" />
                      Call in progress • {String(Math.floor(dossierCallElapsedSec / 60)).padStart(2, '0')}:{String(dossierCallElapsedSec % 60).padStart(2, '0')}
                    </strong>
                    <div style={{ display: 'flex', gap: '8px' }}>
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        style={{ background: '#DC2626', color: '#FFFFFF', border: 'none' }}
                        onClick={() => {
                          setDossierCallStartedAt(null);
                          setDossierCallElapsedSec(0);
                          setShowDossierCallForm(true);
                        }}
                      >
                        End Call &amp; Fill Feedback
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-outline"
                        onClick={() => {
                          setDossierCallStartedAt(null);
                          setDossierCallElapsedSec(0);
                        }}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}

                {/* Quick Post-Call Feedback Panel (opens AFTER Manager finishes call) */}
                {showDossierCallForm && (
                  <form
                    onSubmit={handleSaveDossierCallFeedback}
                    style={{
                      background: '#F0FDF4',
                      border: '1.5px solid #86EFAC',
                      borderRadius: '10px',
                      padding: '12px 14px',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '10px',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <strong style={{ fontSize: '13px', color: '#166534' }}>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                        <CrmIcon name="phone" size={14} /> Post-Call Feedback (Phone / Desktop Call)
                      </span>
                      </strong>
                      <button type="button" className="btn btn-sm btn-outline" onClick={() => setShowDossierCallForm(false)}>
                        Close
                      </button>
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '8px' }}>
                      <div>
                        <label className="form-label" style={{ fontSize: '11.5px' }}>Call Outcome / Status *</label>
                        <select
                          className="form-control"
                          value={dossierCallOutcome}
                          onChange={(e) => setDossierCallOutcome(e.target.value)}
                        >
                          <option value="Connected - Interested">Connected - Interested</option>
                          <option value="Not Picked / Missed Call">Not Picked / Missed Call</option>
                          <option value="Busy">Busy / Line Engaged</option>
                          <option value="Switched Off / Not Reachable">Switched Off / Not Reachable</option>
                          <option value="Callback Later">Callback Requested Later</option>
                          <option value="Not Interested">Not Interested</option>
                          <option value="Wrong Number">Wrong Number</option>
                        </select>
                      </div>
                      <div>
                        <label className="form-label" style={{ fontSize: '11.5px' }}>Call Reason / Parent Feedback *</label>
                        <input
                          type="text"
                          className="form-control"
                          placeholder="e.g. Phone nahi uthaya / Parent wants CBSE school / Call back at 5 PM..."
                          value={dossierCallNotes}
                          onChange={(e) => setDossierCallNotes(e.target.value)}
                        />
                      </div>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                      <button type="submit" className="btn btn-sm btn-success" disabled={savingDossierCall}>
                        {savingDossierCall ? 'Saving...' : 'Save Call Feedback to Dossier'}
                      </button>
                    </div>
                  </form>
                )}

                {/* 0. END-TO-END 6-STEP JOURNEY PROGRESS STRIP */}
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(115px, 1fr))',
                    gap: '6px',
                    background: '#F8FAFC',
                    border: '1px solid #E2E8F0',
                    borderRadius: '10px',
                    padding: '10px',
                  }}
                >
                  {[
                    { label: '1. Lead Submitted', done: true },
                    { label: '2. Call & Feedback', done: detailCallLogs.length > 0 || remarks.length > 0 },
                    { label: '3. Schools Sent (WA)', done: outboundWaLogs.length > 0 || shortlists.length > 0 },
                    { label: '4. School Visit', done: chronologicalTours.length > 0 },
                    { label: '5. Admission Done', done: hasAdmissionConfirmed },
                    { label: '6. Fees Paid', done: totalPaidAmt > 0 },
                  ].map((st, idx) => (
                    <div
                      key={idx}
                      style={{
                        textAlign: 'center',
                        padding: '6px 8px',
                        borderRadius: '8px',
                        fontSize: '11px',
                        fontWeight: 700,
                        background: st.done ? '#DCFCE7' : '#FFFFFF',
                        color: st.done ? '#166534' : '#64748B',
                        border: st.done ? '1px solid #86EFAC' : '1px solid #E2E8F0',
                      }}
                    >
                      {st.done ? '✓ ' : ''}{st.label}
                    </div>
                  ))}
                </div>

                {/* Scheduled Parent Call Audit Status (Visible in Student Dossier so Admin sees when Manager set a call time AND whether they talked or missed it) */}
                {(() => {
                  const latestHistorySlot = topFollowUpHistory[0] || null;
                  const scheduledTimeRaw = topNextFollowRaw || latestHistorySlot?.newDate || null;
                  if (!scheduledTimeRaw) return null;
                  const schedMs = new Date(scheduledTimeRaw).getTime();
                  if (Number.isNaN(schedMs)) return null;
                  const setterName = latestHistorySlot?.user?.fullName || topAssignedMgrName || 'Manager';
                  const matchingCall = detailCallLogs.find((cl: any) => {
                    const cms = cl?.calledAt ? new Date(cl.calledAt).getTime() : 0;
                    return cms >= schedMs - 15 * 60 * 1000;
                  });
                  const isMissed = topMissedScheduledCall || (!matchingCall && schedMs < Date.now());
                  const isUpcoming = !matchingCall && schedMs >= Date.now();
                  return (
                    <div
                      style={{
                        background: isMissed ? '#FEF2F2' : matchingCall ? '#F0FDF4' : '#EFF6FF',
                        border: `1.5px solid ${isMissed ? '#FCA5A5' : matchingCall ? '#86EFAC' : '#93C5FD'}`,
                        borderRadius: '10px',
                        padding: '10px 14px',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: '10px',
                        flexWrap: 'wrap',
                      }}
                    >
                      <div>
                        <div
                          style={{
                            fontSize: '12px',
                            fontWeight: 800,
                            color: isMissed ? '#991B1B' : matchingCall ? '#166534' : '#1E40AF',
                            textTransform: 'uppercase',
                          }}
                        >
                          {isMissed
                            ? `Missed / Forgotten Scheduled Call by Manager (${setterName})`
                            : matchingCall
                              ? `Scheduled Call Completed by Manager (${setterName})`
                              : `Scheduled Parent Call Set by Manager (${setterName})`}
                        </div>
                        <div
                          style={{
                            fontSize: '12px',
                            color: isMissed ? '#7F1D1D' : matchingCall ? '#14532D' : '#1E3A8A',
                            marginTop: '2px',
                          }}
                        >
                          {isMissed ? (
                            <>
                              A parent call was scheduled for <strong>{fmtTopDT(scheduledTimeRaw)}</strong>, but no call was made after the scheduled time.
                            </>
                          ) : matchingCall ? (
                            <>
                              A parent call was scheduled for <strong>{fmtTopDT(scheduledTimeRaw)}</strong>, and the Manager spoke with the parent on <strong>{fmtTopDT(matchingCall.calledAt)}</strong> ({String(matchingCall.outcome || 'Connected').replace(/_/g, ' ')}).
                            </>
                          ) : (
                            <>
                              Next parent call is scheduled for <strong>{fmtTopDT(scheduledTimeRaw)}</strong> (reminder will be sent only to <strong>{setterName}</strong>).
                            </>
                          )}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setActiveTab('call_reminders')}
                        style={{
                          fontSize: '11px',
                          fontWeight: 800,
                          padding: '4px 10px',
                          borderRadius: '999px',
                          background: isMissed ? '#DC2626' : matchingCall ? '#16A34A' : '#2563EB',
                          color: '#FFFFFF',
                          border: 'none',
                          cursor: 'pointer',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {isMissed ? 'Not Called / View Details' : isUpcoming ? 'View Reminder' : 'Called / View Details'}
                      </button>
                    </div>
                  );
                })()}

                {/* 0.5 TWO-COLUMN STARTING OVERVIEW GRID (Matching Reference Image) */}
                <div className="crm-grid-2" style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '14px', alignItems: 'start' }}>
                  {/* Left Column: Call Attempts & No-Answer Tracker + Call & Feedback Log */}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', minWidth: 0 }}>
                    <div style={{ background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '12px', padding: '14px' }}>
                      <div style={{ fontSize: '12px', fontWeight: 800, color: '#0F172A', textTransform: 'uppercase', letterSpacing: '0.3px' }}>
                        CALL ATTEMPTS &amp; NO-ANSWER TRACKER (PARENT NOT PICKING UP)
                      </div>
                      <div style={{ fontSize: '11.5px', color: '#64748B', marginTop: '2px', marginBottom: '10px' }}>
                        Parent Unanswered Calls History
                      </div>

                      <div
                        style={{
                          background: '#FFFBEB',
                          border: '1px solid #FDE68A',
                          borderRadius: '10px',
                          padding: '12px',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', fontWeight: 800, color: '#991B1B' }}>
                          <span style={{ width: '8px', height: '8px', borderRadius: '999px', background: '#DC2626', display: 'inline-block' }} />
                          <span>
                            PARENT UNANSWERED CALLS TRACKER ({topUnansweredCalls.length} Failed {topUnansweredCalls.length === 1 ? 'Attempt' : 'Attempts'})
                          </span>
                        </div>
                        <div style={{ fontSize: '11px', color: '#78350F', marginTop: '2px', marginBottom: '10px' }}>
                          Logs when parent call was not picked up / unanswered
                        </div>

                        {topUnansweredCalls.length === 0 ? (
                          <div style={{ background: '#FFFFFF', border: '1px solid #FDE68A', borderRadius: '8px', padding: '10px', fontSize: '12px', color: '#64748B', textAlign: 'center' }}>
                            No unanswered / not-picked call attempts yet.
                          </div>
                        ) : (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', maxHeight: '240px', overflowY: 'auto' }}>
                            {topUnansweredCalls.slice(0, 8).map((cl: any, idx: number) => (
                              <div
                                key={cl.id || idx}
                                style={{
                                  background: '#FFFFFF',
                                  border: '1px solid #FDE68A',
                                  borderRadius: '8px',
                                  padding: '9px 11px',
                                }}
                              >
                                <div style={{ fontSize: '11.5px', fontWeight: 700, color: '#0F172A', lineHeight: 1.4 }}>
                                  Attempt {topUnansweredCalls.length - idx}: {fmtDateTime(cl.calledAt || cl.createdAt)} | Called by{' '}
                                  {cl.caller?.fullName || 'Manager'} | Status:{' '}
                                  <span style={{ color: '#DC2626', textTransform: 'uppercase' }}>
                                    {String(cl.outcome || 'NO ANSWER / NOT PICKED UP').replace(/_/g, ' ')}
                                  </span>
                                </div>
                                <div style={{ fontSize: '11.5px', color: '#475569', marginTop: '3px' }}>
                                  Note: &quot;{cl.notes || 'Parent did not pick up — follow-up rescheduled.'}&quot;
                                </div>
                              </div>
                            ))}
                          </div>
                        )}

                        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '10px' }}>
                          <span style={{ fontSize: '11px', fontWeight: 700, padding: '3px 9px', borderRadius: '6px', background: '#FEF3C7', color: '#92400E', border: '1px solid #FCD34D' }}>
                            Total Unanswered Attempts: {topUnansweredCalls.length}
                          </span>
                          {topUnansweredCalls[0] && (
                            <span style={{ fontSize: '11px', fontWeight: 700, padding: '3px 9px', borderRadius: '6px', background: '#FEF3C7', color: '#92400E', border: '1px solid #FCD34D' }}>
                              Last Attempt: {fmtDateTime(topUnansweredCalls[0].calledAt || topUnansweredCalls[0].createdAt)}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Call & Feedback Log Preview Card */}
                    <div style={{ background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '12px', padding: '14px' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', marginBottom: '10px', flexWrap: 'wrap' }}>
                        <span style={{ fontSize: '12px', fontWeight: 800, color: '#0F172A', textTransform: 'uppercase' }}>
                          CALL &amp; FEEDBACK LOG ({detailCallLogs.length})
                        </span>
                        <button
                          type="button"
                          className="btn btn-sm btn-outline"
                          style={{ padding: '3px 10px', fontSize: '11.5px' }}
                          onClick={() => setShowDossierCallForm(true)}
                        >
                          + Log Call
                        </button>
                      </div>
                      {detailCallLogs.length === 0 ? (
                        <div style={{ fontSize: '12px', color: '#64748B' }}>No call feedback logged yet.</div>
                      ) : (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', maxHeight: '210px', overflowY: 'auto' }}>
                          {detailCallLogs.slice(0, 6).map((cl: any, idx: number) => {
                            const isNoAns = topIsUnanswered(cl);
                            return (
                              <div key={cl.id || idx} style={{ paddingBottom: '8px', borderBottom: idx === Math.min(detailCallLogs.length, 6) - 1 ? 'none' : '1px solid #F1F5F9' }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', fontSize: '11.5px' }}>
                                  <span
                                    style={{
                                      fontSize: '10.5px',
                                      fontWeight: 800,
                                      padding: '2px 7px',
                                      borderRadius: '5px',
                                      background: isNoAns ? '#FEE2E2' : '#DCFCE7',
                                      color: isNoAns ? '#B91C1C' : '#15803D',
                                      textTransform: 'uppercase',
                                    }}
                                  >
                                    [{String(cl.outcome || 'LOGGED').replace(/_/g, ' ')}]
                                  </span>
                                  <strong style={{ color: '#0F172A' }}>{fmtDateTime(cl.calledAt || cl.createdAt)}</strong>
                                </div>
                                <div style={{ fontSize: '11.5px', color: '#475569', marginTop: '3px' }}>
                                  {cl.notes || 'No remarks.'} &bull; By: <strong>{cl.caller?.fullName || 'Manager'}</strong>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Right Column: Schools Sent on WhatsApp + School Visit + Admission & Fees */}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', minWidth: 0 }}>
                    <div style={{ background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '12px', padding: '14px' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', marginBottom: '8px', flexWrap: 'wrap' }}>
                        <span style={{ fontSize: '12px', fontWeight: 800, color: '#0F172A', textTransform: 'uppercase' }}>
                          SCHOOLS SENT ON WHATSAPP ({shortlists.length})
                        </span>
                        <span style={{ fontSize: '11px', fontWeight: 700, padding: '2px 8px', borderRadius: '999px', background: '#DCFCE7', color: '#15803D' }}>
                          {outboundWaLogs.length} WA Sent
                        </span>
                      </div>
                      <div style={{ fontSize: '11.5px', fontWeight: 700, color: '#475569', marginBottom: '6px' }}>Shortlisted Schools:</div>
                      {shortlists.length === 0 ? (
                        <div style={{ fontSize: '12px', color: '#64748B' }}>No schools shortlisted or sent yet.</div>
                      ) : (
                        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: '10px' }}>
                          {shortlists.map((sl: any, idx: number) => {
                            const isTieUp = isSchoolTieUp(sl.school || { id: sl.schoolId, name: sl.schoolName });
                            return (
                              <span
                                key={sl.id || idx}
                                style={{
                                  fontSize: '11.5px',
                                  fontWeight: 700,
                                  padding: '5px 9px',
                                  borderRadius: '8px',
                                  background: isTieUp ? '#F0FDF4' : '#F8FAFC',
                                  border: isTieUp ? '1px solid #86EFAC' : '1px solid #E2E8F0',
                                  color: '#0F172A',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '6px',
                                }}
                              >
                                <span>{idx + 1}. {sl.school?.name || sl.schoolName || 'School'}</span>
                                <span
                                  style={{
                                    fontSize: '9.5px',
                                    fontWeight: 800,
                                    padding: '1px 6px',
                                    borderRadius: '999px',
                                    backgroundColor: isTieUp ? '#DCFCE7' : '#F1F5F9',
                                    color: isTieUp ? '#15803D' : '#64748B',
                                    border: isTieUp ? '1px solid #86EFAC' : '1px solid #CBD5E1',
                                  }}
                                >
                                  {isTieUp ? 'Partner / Tie-up' : 'Non-Tie-up'}
                                </span>
                              </span>
                            );
                          })}
                        </div>
                      )}
                      {outboundWaLogs[0] && (
                        <div style={{ background: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: '8px', padding: '8px 10px', fontSize: '11.5px', color: '#334155' }}>
                          <div style={{ fontSize: '10.5px', color: '#64748B', marginBottom: '2px' }}>
                            Last WA ({fmtDateTime(outboundWaLogs[0].sentAt || outboundWaLogs[0].createdAt)}):
                          </div>
                          <div>{String(outboundWaLogs[0].messageText || outboundWaLogs[0].content || 'School list shared on WhatsApp.').slice(0, 140)}</div>
                        </div>
                      )}
                    </div>

                    <div style={{ background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '12px', padding: '14px' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', marginBottom: '8px', flexWrap: 'wrap' }}>
                        <span style={{ fontSize: '12px', fontWeight: 800, color: '#0F172A', textTransform: 'uppercase' }}>
                          SCHOOL VISIT &amp; SELECTION JOURNEY ({chronologicalTours.length} Visits)
                        </span>
                        <span style={{ fontSize: '10.5px', fontWeight: 600, padding: '2px 8px', borderRadius: '6px', background: '#F1F5F9', color: '#475569' }}>
                          Online Zoom &bull; Offline Campus
                        </span>
                      </div>
                      {chronologicalTours.length === 0 ? (
                        <div style={{ fontSize: '12px', color: '#64748B' }}>No school visits or online tours scheduled yet.</div>
                      ) : (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                          {chronologicalTours.slice(0, 4).map((tr: any, idx: number) => (
                            <div key={tr.id || idx} style={{ fontSize: '12px', color: '#1E293B', background: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: '8px', padding: '7px 10px' }}>
                              <strong>{tr.school?.name || tr.schoolName || 'School'}</strong> ({tr.tourType || 'Visit'}) &bull; {fmtDateTime(tr.scheduledAt)} &bull;{' '}
                              <span style={{ color: '#1D4ED8', fontWeight: 700 }}>{tr.status || 'Scheduled'}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div style={{ background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '12px', padding: '14px' }}>
                      <div style={{ fontSize: '12px', fontWeight: 800, color: '#0F172A', textTransform: 'uppercase', marginBottom: '6px' }}>
                        ADMISSION CONFIRMATION &amp; FEES
                      </div>
                      <div style={{ fontSize: '12px', color: '#334155', lineHeight: 1.55 }}>
                        <div>
                          Status:{' '}
                          <strong style={{ color: hasAdmissionConfirmed ? '#15803D' : '#64748B' }}>
                            {hasAdmissionConfirmed ? 'Admission Confirmed' : 'No active admission yet.'}
                          </strong>
                        </div>
                        <div>
                          Total Fees Paid: <strong>₹{Number(totalPaidAmt || 0).toLocaleString('en-IN')}</strong>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                {/* 1. STAFF OWNERSHIP & SUBMISSION RECORD */}
                <div>
                  <div style={{ fontSize: '12.5px', fontWeight: 800, color: '#0F172A', marginBottom: '8px', textTransform: 'uppercase', letterSpacing: '0.4px' }}>
                    1. Staff Ownership &amp; Lead Handling Record
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '10px' }}>
                    <div style={{ background: '#EFF6FF', border: '1px solid #BFDBFE', borderRadius: '10px', padding: '11px 12px' }}>
                      <div style={{ fontSize: '10.5px', fontWeight: 800, color: '#1D4ED8', textTransform: 'uppercase' }}>Lead Form Submitted By</div>
                      <div style={{ fontSize: '13.5px', fontWeight: 800, color: '#0F172A', marginTop: '3px' }}>
                        {d.createdBy?.fullName || (d.leadSource === 'whatsapp_unknown' ? 'WhatsApp Auto-Capture' : 'Admin / System')}
                      </div>
                      <div style={{ fontSize: '11px', color: '#475569', marginTop: '2px' }}>
                        {d.createdBy?.role ? `${fmtRole(d.createdBy.role)}` : ''}{d.createdBy?.email ? ` • ${d.createdBy.email}` : ''}
                      </div>
                      <div style={{ fontSize: '10.5px', color: '#64748B', marginTop: '4px' }}>
                        On: {fmtDateTime(d.createdAt)}
                      </div>
                    </div>

                    <div style={{ background: '#F0FDF4', border: '1px solid #BBF7D0', borderRadius: '10px', padding: '11px 12px' }}>
                      <div style={{ fontSize: '10.5px', fontWeight: 800, color: '#15803D', textTransform: 'uppercase' }}>Assigned Counsellor</div>
                      <div style={{ fontSize: '13.5px', fontWeight: 800, color: '#0F172A', marginTop: '3px' }}>
                        {d.assignedCounsellor?.fullName || 'Unassigned'}
                      </div>
                      <div style={{ fontSize: '11px', color: '#475569', marginTop: '2px' }}>
                        {d.assignedCounsellor?.email || 'No counsellor assigned yet'}
                      </div>
                      {d.assignedCounsellor?.phone && (
                        <div style={{ fontSize: '10.5px', color: '#64748B', marginTop: '3px' }}>{d.assignedCounsellor.phone}</div>
                      )}
                    </div>

                    <div style={{ background: '#FAF5FF', border: '1px solid #E9D5FF', borderRadius: '10px', padding: '11px 12px' }}>
                      <div style={{ fontSize: '10.5px', fontWeight: 800, color: '#6B21A8', textTransform: 'uppercase' }}>Working Manager</div>
                      <div style={{ fontSize: '13.5px', fontWeight: 800, color: '#0F172A', marginTop: '3px' }}>
                        {d.assignedManager?.fullName || 'Not Assigned'}
                      </div>
                      <div style={{ fontSize: '11px', color: '#475569', marginTop: '2px' }}>
                        {d.assignedManager?.email || (d.team?.name ? `Team: ${d.team.name}` : 'Handled by Admin / Team')}
                      </div>
                      {d.team?.name && (
                        <div style={{ fontSize: '10.5px', color: '#6B21A8', fontWeight: 700, marginTop: '3px' }}>Team: {d.team.name}</div>
                      )}
                      <div style={{ fontSize: '10.5px', color: '#64748B', marginTop: '4px' }}>
                        {managerLastWorkedAt ? `Last Worked: ${fmtDateTime(managerLastWorkedAt)}` : 'No activity recorded yet'}
                      </div>
                    </div>

                    <div style={{ background: '#FFFBEB', border: '1px solid #FDE68A', borderRadius: '10px', padding: '11px 12px' }}>
                      <div style={{ fontSize: '10.5px', fontWeight: 800, color: '#B45309', textTransform: 'uppercase' }}>Lead Verification</div>
                      <div style={{ fontSize: '13.5px', fontWeight: 800, color: '#0F172A', marginTop: '3px' }}>
                        {d.verificationStatus || 'DRAFT'}
                      </div>
                      <div style={{ fontSize: '11px', color: '#475569', marginTop: '2px' }}>
                        By: {d.verifiedBy?.fullName || 'Pending Verification'}
                      </div>
                      {d.verifiedAt && (
                        <div style={{ fontSize: '10.5px', color: '#64748B', marginTop: '3px' }}>{fmtDateTime(d.verifiedAt)}</div>
                      )}
                    </div>
                  </div>
                </div>

                {/* 1B. COUNSELLOR & MANAGER WORK BREAKDOWN */}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '10px' }}>
                  <div style={{ border: '1px solid #BBF7D0', background: '#FFFFFF', borderRadius: '10px', padding: '12px 14px' }}>
                    <div style={{ fontSize: '12px', fontWeight: 800, color: '#15803D', marginBottom: '6px' }}>
                      Counsellor Work on This Lead ({d.assignedCounsellor?.fullName || d.createdBy?.fullName || 'Unassigned'})
                    </div>
                    <ul style={{ margin: 0, paddingLeft: '16px', fontSize: '12px', color: '#334155', lineHeight: 1.6 }}>
                      <li>Lead Form Submitted: <strong>{d.createdBy?.fullName ? `${d.createdBy.fullName} (${fmtDateTime(d.createdAt)})` : fmtDateTime(d.createdAt)}</strong></li>
                      <li>Calls Logged: <strong>{counsellorCallCount}</strong> &bull; WhatsApp Sent: <strong>{counsellorWaCount}</strong></li>
                      <li>Remarks / Follow-up Notes Added: <strong>{counsellorRemarks.length}</strong></li>
                      {counsellorRemarks[0]?.content && (
                        <li style={{ color: '#475569', fontStyle: 'italic' }}>Latest Note: &quot;{String(counsellorRemarks[0].content).slice(0, 90)}&quot;</li>
                      )}
                    </ul>
                  </div>

                  <div style={{ border: '1px solid #E9D5FF', background: '#FFFFFF', borderRadius: '10px', padding: '12px 14px' }}>
                    <div style={{ fontSize: '12px', fontWeight: 800, color: '#6B21A8', marginBottom: '6px' }}>
                      Manager Work on This Lead ({d.assignedManager?.fullName || d.verifiedBy?.fullName || 'Admin / Team'})
                    </div>
                    <ul style={{ margin: 0, paddingLeft: '16px', fontSize: '12px', color: '#334155', lineHeight: 1.6 }}>
                      <li>
                        Last Worked:{' '}
                        <strong>{managerLastWorkedAt ? fmtDateTime(managerLastWorkedAt) : 'Not started yet'}</strong>
                        {managerFirstWorkedAt && managerFirstWorkedAt !== managerLastWorkedAt ? (
                          <span style={{ color: '#64748B' }}> (First: {fmtDateTime(managerFirstWorkedAt)})</span>
                        ) : null}
                      </li>
                      <li>Lead Verification: <strong>{d.verificationStatus || 'DRAFT'}</strong>{d.verifiedBy?.fullName ? ` (by ${d.verifiedBy.fullName})` : ''}</li>
                      <li>Schools Shortlisted: <strong>{shortlists.length}</strong> &bull; School Visits Handled: <strong>{detailTours.length}</strong></li>
                      {(() => {
                        const mgrCalls = detailCallLogs.filter(
                          (c: any) =>
                            !c.calledBy ||
                            c.calledBy !== d.assignedCounsellorId ||
                            c.caller?.role !== 'COUNSELLOR',
                        );
                        const spokenCount = mgrCalls.filter((c: any) => {
                          const oc = String(c.outcome || '').toLowerCase();
                          const dur = Number(c.durationSeconds || 0);
                          return dur >= 30 || oc === 'interested' || oc.includes('connected - interested') || oc === 'not_interested';
                        }).length;
                        const retryCount = Math.max(0, mgrCalls.length - spokenCount);
                        return (
                          <>
                            <li>
                              Parent Calls by Manager:{' '}
                              <strong style={{ color: '#6B21A8' }}>
                                {mgrCalls.length} {mgrCalls.length === 1 ? 'Time' : 'Times'}
                              </strong>{' '}
                              <span style={{ color: '#475569', fontSize: '11.5px' }}>
                                ({spokenCount} Spoken &bull; {retryCount} Follow-up / Unanswered)
                              </span>{' '}
                              {detailCallLogs.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() => setActiveTab('call_reminders')}
                                  style={{
                                    border: 'none',
                                    background: 'transparent',
                                    color: '#2563EB',
                                    fontSize: '11px',
                                    fontWeight: 700,
                                    cursor: 'pointer',
                                    padding: 0,
                                    textDecoration: 'underline',
                                  }}
                                >
                                  View Call Log
                                </button>
                              )}
                            </li>
                            <li>
                              Applications Managed: <strong>{detailApps.length}</strong> &bull; WhatsApp Sent:{' '}
                              <strong>{managerWaCount}</strong>
                            </li>
                          </>
                        );
                      })()}
                      {managerRemarks[0]?.content && (
                        <li style={{ color: '#475569', fontStyle: 'italic' }}>Latest Note: &quot;{String(managerRemarks[0].content).slice(0, 90)}&quot;</li>
                      )}
                    </ul>
                    {managerActivities.length > 0 && (
                      <div
                        style={{
                          marginTop: '8px',
                          paddingTop: '8px',
                          borderTop: '1px dashed #E9D5FF',
                          maxHeight: '110px',
                          overflowY: 'auto',
                        }}
                      >
                        <div style={{ fontSize: '10.5px', fontWeight: 800, color: '#6B21A8', marginBottom: '4px', textTransform: 'uppercase' }}>
                          Manager Activity Timestamps ({managerActivities.length})
                        </div>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '3px', fontSize: '11px', color: '#334155' }}>
                          {managerActivities.slice(0, 12).map((act, idx) => (
                            <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
                              <span style={{ fontWeight: 600, color: '#4C1D95' }}>{act.label}</span>
                              <span style={{ color: '#64748B', whiteSpace: 'nowrap' }}>{fmtDateTime(act.at)}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {/* 2. CALL FEEDBACK & SCHOOLS SENT ON WHATSAPP */}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '10px' }}>
                  <div style={{ border: '1px solid #E2E8F0', borderRadius: '10px', overflow: 'hidden', background: '#FFFFFF' }}>
                    <div style={{ background: '#F8FAFC', padding: '9px 12px', borderBottom: '1px solid #E2E8F0', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <strong style={{ fontSize: '12px', color: '#0F172A', display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                        <CrmIcon name="phone" size={13} color="#2563EB" /> Call &amp; Feedback Log ({detailCallLogs.length})
                      </strong>
                      <button type="button" className="btn btn-sm btn-outline" style={{ fontSize: '10.5px', padding: '2px 7px' }} onClick={() => setShowDossierCallForm(true)}>
                        + Log Call
                      </button>
                    </div>
                    <div style={{ padding: '10px 12px', maxHeight: '190px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '7px' }}>
                      {detailCallLogs.length === 0 ? (
                        <div style={{ fontSize: '11.5px', color: '#64748B' }}>No phone calls logged yet. Click &quot;Call &amp; Log Feedback&quot; above after calling.</div>
                      ) : (
                        detailCallLogs.map((cl: any, idx: number) => (
                          <div key={cl.id || idx} style={{ borderBottom: '1px solid #F1F5F9', paddingBottom: '6px', fontSize: '11.5px' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', gap: '6px', flexWrap: 'wrap' }}>
                              <span className={`badge ${String(cl.outcome).includes('interest') && !String(cl.outcome).includes('not_') ? 'badge-success' : 'badge-warning'}`} style={{ fontSize: '10px' }}>
                                {String(cl.outcome || 'logged').replace(/_/g, ' ').toUpperCase()}
                              </span>
                              <span style={{ fontSize: '10.5px', color: '#64748B' }}>{fmtDateTime(cl.calledAt || cl.createdAt)}</span>
                            </div>
                            {cl.notes && <div style={{ color: '#334155', marginTop: '3px' }}>{cl.notes}</div>}
                            <div style={{ fontSize: '10.5px', color: '#64748B', marginTop: '2px' }}>
                              By: <strong>{cl.caller?.fullName || 'Staff'}</strong> ({fmtRole(cl.caller?.role)})
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>

                  <div style={{ border: '1px solid #E2E8F0', borderRadius: '10px', overflow: 'hidden', background: '#FFFFFF' }}>
                    <div style={{ background: '#F8FAFC', padding: '9px 12px', borderBottom: '1px solid #E2E8F0', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <strong style={{ fontSize: '12px', color: '#0F172A', display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                        <CrmIcon name="message-circle" size={13} color="#16A34A" /> Schools Sent on WhatsApp ({waSharedSchoolsList.length})
                      </strong>
                      <span style={{ fontSize: '10.5px', color: '#15803D', fontWeight: 700 }}>{outboundWaLogs.length} WA Sent</span>
                    </div>
                    <div style={{ padding: '10px 12px', maxHeight: '190px', overflowY: 'auto' }}>
                      {waSharedSchoolsList.length === 0 ? (
                        <div style={{ fontSize: '11.5px', color: '#64748B' }}>No schools shared on WhatsApp yet.</div>
                      ) : (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginBottom: '8px' }}>
                          {waSharedSchoolsList.map((scName, idx) => (
                            <span
                              key={idx}
                              style={{
                                fontSize: '11px',
                                fontWeight: 700,
                                background: '#EFF6FF',
                                color: '#1D4ED8',
                                border: '1px solid #BFDBFE',
                                padding: '3px 8px',
                                borderRadius: '999px',
                              }}
                            >
                              {idx + 1}. {scName}
                            </span>
                          ))}
                        </div>
                      )}
                      {outboundWaLogs[0] && (
                        <div style={{ fontSize: '11px', color: '#475569', background: '#F8FAFC', padding: '6px 8px', borderRadius: '6px', border: '1px solid #E2E8F0' }}>
                          <strong>Last WA ({fmtDateTime(outboundWaLogs[0].sentAt)}):</strong>{' '}
                          {String(outboundWaLogs[0].messageBody || '').slice(0, 110)}...
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* 2A. CON CALLS — PARENT & SCHOOL DISCUSSIONS (WITH COUNT & DUAL FEEDBACK) */}
                {(() => {
                  const conCallTours = chronologicalTours.filter((t: any) => t.tourType === 'CONFERENCE_CALL');
                  const visitOnlyTours = chronologicalTours.filter((t: any) => t.tourType !== 'CONFERENCE_CALL');
                  const uniqueConCallSchoolsCount = new Set(
                    conCallTours
                      .map((t: any) => t.schoolId || t.school?.id || t.schoolName || t.school?.name)
                      .filter(Boolean)
                  ).size;

                  return (
                    <>
                      <div style={{ border: '1px solid #99F6E4', borderRadius: '10px', overflow: 'hidden', background: '#FFFFFF' }}>
                        <div style={{ background: '#F0FDFA', padding: '10px 14px', borderBottom: '1px solid #99F6E4', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                          <strong style={{ fontSize: '12.5px', color: '#0F766E', display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                            <CrmIcon name="phone" size={14} color="#0F766E" />
                            Con Calls — Parent &amp; School Discussions ({conCallTours.length})
                          </strong>
                          <span style={{ fontSize: '11px', fontWeight: 800, color: '#0F766E', background: '#CCFBF1', padding: '3px 9px', borderRadius: '999px' }}>
                            {uniqueConCallSchoolsCount} {uniqueConCallSchoolsCount === 1 ? 'School' : 'Schools'} Spoken via Con Call
                          </span>
                        </div>
                        {conCallTours.length === 0 ? (
                          <div style={{ padding: '14px', fontSize: '12px', color: '#64748B' }}>
                            No Conference Calls (Con Calls) scheduled with any school yet.
                          </div>
                        ) : (
                          <div style={{ padding: '10px 14px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                            {conCallTours.map((t: any, cIdx: number) => {
                              const parsed = parseConCallPayload(t.postTourFeedback);
                              const modeKey = (parsed.conCallMode as ConCallMode) || 'NORMAL_CALL';
                              const modeMeta = CONCALL_MODE_META[modeKey] || CONCALL_MODE_META.NORMAL_CALL;
                              const outMeta = parsed.outcome ? CONCALL_OUTCOME_META[parsed.outcome] : null;
                              const durSec = Number(parsed.callDurationSec || 0);
                              return (
                                <div
                                  key={t.id}
                                  style={{
                                    border: '1px solid #CBD5E1',
                                    borderRadius: '8px',
                                    padding: '10px 12px',
                                    background: '#F8FAFC',
                                    display: 'flex',
                                    flexDirection: 'column',
                                    gap: '6px',
                                  }}
                                >
                                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '8px' }}>
                                    <div>
                                      <div style={{ fontWeight: 700, fontSize: '13px', color: '#0F172A' }}>
                                        <span style={{ color: '#0F766E', marginRight: '6px' }}>Con Call #{cIdx + 1}:</span>
                                        {t.schoolName || t.school?.name || 'Partner School'}
                                        <span
                                          style={{
                                            marginLeft: '8px',
                                            fontSize: '10.5px',
                                            padding: '2px 7px',
                                            borderRadius: '6px',
                                            background: modeMeta.bg,
                                            color: modeMeta.color,
                                            fontWeight: 700,
                                          }}
                                        >
                                          {modeMeta.shortLabel}
                                        </span>
                                      </div>
                                      <div style={{ fontSize: '11.5px', color: '#475569', marginTop: '2px' }}>
                                        Scheduled: <strong>{fmtDateTime(t.scheduledAt)}</strong>
                                        {durSec > 0 && (
                                          <span style={{ marginLeft: '8px', color: '#0F766E', fontWeight: 700 }}>
                                            • Duration: {String(Math.floor(durSec / 60)).padStart(2, '0')}:{String(durSec % 60).padStart(2, '0')}
                                          </span>
                                        )}
                                      </div>
                                    </div>
                                    <span className={`badge ${t.status === 'COMPLETED' ? 'badge-success' : 'badge-warning'}`}>
                                      {t.status}
                                    </span>
                                  </div>

                                  {outMeta && (
                                    <div style={{ fontSize: '11.5px', fontWeight: 700, color: outMeta.color }}>
                                      Outcome: {outMeta.label}
                                      {parsed.alternativeSchoolName ? ` • Alternative Suggested: ${parsed.alternativeSchoolName}` : ''}
                                    </div>
                                  )}

                                  {parsed.parentFeedback && (
                                    <div style={{ background: '#EFF6FF', border: '1px solid #BFDBFE', borderRadius: '7px', padding: '7px 10px', fontSize: '11.5px', color: '#1E3A8A' }}>
                                      <strong>Parent Feedback:</strong> {parsed.parentFeedback}
                                      {Array.isArray(parsed.parentConcerns) && parsed.parentConcerns.length > 0 && (
                                        <div style={{ marginTop: '4px', display: 'flex', flexWrap: 'wrap', gap: '4px' }}>
                                          {parsed.parentConcerns.map((tag: string) => (
                                            <span key={tag} style={{ fontSize: '10px', fontWeight: 700, padding: '1px 6px', borderRadius: '999px', background: '#DBEAFE', color: '#1D4ED8' }}>
                                              {tag}
                                            </span>
                                          ))}
                                        </div>
                                      )}
                                    </div>
                                  )}

                                  {parsed.schoolFeedback && (
                                    <div style={{ background: '#F0FDF4', border: '1px solid #BBF7D0', borderRadius: '7px', padding: '7px 10px', fontSize: '11.5px', color: '#166534' }}>
                                      <strong>School Feedback:</strong> {parsed.schoolFeedback}
                                      {Array.isArray(parsed.schoolRemarks) && parsed.schoolRemarks.length > 0 && (
                                        <div style={{ marginTop: '4px', display: 'flex', flexWrap: 'wrap', gap: '4px' }}>
                                          {parsed.schoolRemarks.map((tag: string) => (
                                            <span key={tag} style={{ fontSize: '10px', fontWeight: 700, padding: '1px 6px', borderRadius: '999px', background: '#DCFCE7', color: '#15803D' }}>
                                              {tag}
                                            </span>
                                          ))}
                                        </div>
                                      )}
                                    </div>
                                  )}

                                  {!parsed.parentFeedback && !parsed.schoolFeedback && (
                                    <div style={{ fontSize: '11.5px', color: '#64748B', fontStyle: 'italic' }}>
                                      Con Call scheduled — Parent &amp; School feedback will appear here once submitted.
                                    </div>
                                  )}

                                  {parsed.visit && (parsed.visit.scheduledAt || parsed.visit.parentRating || parsed.visit.schoolResponse) && (
                                    <div style={{ background: '#FFFFFF', border: '1px solid #CBD5E1', borderRadius: '7px', padding: '7px 10px', fontSize: '11.5px', display: 'flex', flexDirection: 'column', gap: '3px' }}>
                                      <div style={{ fontWeight: 800, color: '#0F766E' }}>
                                        Next Visit: {parsed.visit.mode === 'OFFLINE_CAMPUS' ? 'Offline Campus Visit' : 'Online Visit (Zoom)'} • Status: {parsed.visit.status || 'SCHEDULED'}
                                        {parsed.visit.scheduledAt ? ` • ${fmtDateTime(parsed.visit.scheduledAt)}` : ''}
                                      </div>
                                      {parsed.visit.parentRating && (
                                        <div style={{ color: '#1E3A8A' }}>
                                          <strong>Visit Parent Response:</strong> {String(parsed.visit.parentRating).replace(/_/g, ' ')}
                                          {parsed.visit.parentNote ? ` — ${parsed.visit.parentNote}` : ''}
                                        </div>
                                      )}
                                      {parsed.visit.schoolResponse && (
                                        <div style={{ color: '#166534' }}>
                                          <strong>Visit School Response:</strong> {String(parsed.visit.schoolResponse).replace(/_/g, ' ')}
                                          {parsed.visit.schoolNote ? ` — ${parsed.visit.schoolNote}` : ''}
                                        </div>
                                      )}
                                      {parsed.visit.finalDecision && (
                                        <div style={{ fontWeight: 700, color: '#1D4ED8' }}>
                                          Final Decision: {String(parsed.visit.finalDecision).replace(/_/g, ' ')}
                                          {parsed.visit.alternativeSchoolName ? ` (${parsed.visit.alternativeSchoolName})` : ''}
                                        </div>
                                      )}
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>

                      {/* 3. SCHOOL VISITS & SELECTION JOURNEY (VISIT #1 -> #2 -> #3...) */}
                      <div style={{ border: '1px solid #E2E8F0', borderRadius: '10px', overflow: 'hidden' }}>
                        <div style={{ background: '#F8FAFC', padding: '10px 14px', borderBottom: '1px solid #E2E8F0', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          <strong style={{ fontSize: '12.5px', color: '#0F172A' }}>
                            2. School Visit &amp; Selection Journey ({visitOnlyTours.length} Visit{visitOnlyTours.length === 1 ? '' : 's'})
                          </strong>
                          <span style={{ fontSize: '11px', color: '#64748B' }}>Online Zoom • Offline Campus • Liked / Not Liked History</span>
                        </div>
                        {visitOnlyTours.length === 0 ? (
                          <div style={{ padding: '14px', fontSize: '12px', color: '#64748B' }}>No school visits or online zoom tours scheduled yet.</div>
                        ) : (
                          <div style={{ padding: '10px 14px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                            {visitOnlyTours.map((t: any, vIdx: number) => (
                              <div
                                key={t.id}
                                style={{
                                  border: t.proceedAdmission === true ? '1.5px solid #86EFAC' : t.proceedAdmission === false ? '1px solid #FECACA' : '1px solid #E2E8F0',
                                  borderRadius: '8px',
                                  padding: '10px 12px',
                                  background: t.proceedAdmission === true ? '#F0FDF4' : t.proceedAdmission === false ? '#FEF2F2' : '#FFFFFF',
                                  display: 'flex',
                                  justifyContent: 'space-between',
                                  alignItems: 'flex-start',
                                  gap: '10px',
                                  flexWrap: 'wrap',
                                }}
                              >
                                <div>
                                  <div style={{ fontWeight: 700, fontSize: '13px', color: '#0F172A' }}>
                                    <span style={{ color: '#2563EB', marginRight: '6px' }}>Visit #{vIdx + 1}:</span>
                                    {t.schoolName || t.school?.name || 'Partner School'}
                                    <span
                                      style={{
                                        marginLeft: '8px',
                                        fontSize: '10.5px',
                                        padding: '2px 7px',
                                        borderRadius: '6px',
                                        background: t.tourType === 'RESCHEDULED' ? '#F3E8FF' : t.tourType === 'ONLINE_ZOOM' ? '#EFF6FF' : '#FEF3C7',
                                        color: t.tourType === 'RESCHEDULED' ? '#6B21A8' : t.tourType === 'ONLINE_ZOOM' ? '#1D4ED8' : '#B45309',
                                      }}
                                    >
                                      {t.tourType === 'RESCHEDULED' ? 'Revisit / Reschedule' : t.tourType === 'ONLINE_ZOOM' ? 'Online Zoom' : 'Offline Campus Visit'}
                                    </span>
                                  </div>
                                  <div style={{ fontSize: '11.5px', color: '#475569', marginTop: '3px' }}>
                                    Scheduled: <strong>{fmtDateTime(t.scheduledAt)}</strong>
                                    {t.proceedAdmission === true && (
                                      <span style={{ marginLeft: '8px', color: '#15803D', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                        • <CrmIcon name="check-circle" size={12} color="#15803D" /> Liked School &amp; Proceeded to Admission
                                      </span>
                                    )}
                                    {t.proceedAdmission === false && (
                                      <span style={{ marginLeft: '8px', color: '#DC2626', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                        • <CrmIcon name="x-circle" size={12} color="#DC2626" /> Did Not Like School (Moved to Next School)
                                      </span>
                                    )}
                                  </div>
                                  {t.postTourFeedback && (
                                    <div style={{ fontSize: '11.5px', color: '#475569', fontStyle: 'italic', marginTop: '3px' }}>
                                      Feedback: &quot;{t.postTourFeedback}&quot;
                                    </div>
                                  )}
                                </div>
                                <span className={`badge ${t.status === 'COMPLETED' ? 'badge-success' : 'badge-warning'}`}>
                                  {t.status}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </>
                  );
                })()}

                {/* 3. ADMISSION CONFIRMATION & APPLICATIONS */}
                <div style={{ border: '1px solid #E2E8F0', borderRadius: '10px', overflow: 'hidden' }}>
                  <div style={{ background: '#F8FAFC', padding: '10px 14px', borderBottom: '1px solid #E2E8F0' }}>
                    <strong style={{ fontSize: '12.5px', color: '#0F172A' }}>
                      3. Admission Confirmation &amp; Applications ({detailApps.length})
                    </strong>
                  </div>
                  {detailApps.length === 0 ? (
                    <div style={{ padding: '14px', fontSize: '12px', color: '#64748B' }}>No school admission applications created yet.</div>
                  ) : (
                    <div style={{ padding: '10px 14px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                      {detailApps.map((app: any) => {
                        const isConfirmed = app.subStage === 'C_formalities_done' || app.stage === 'admitted';
                        return (
                          <div
                            key={app.id}
                            style={{
                              border: isConfirmed ? '1.5px solid #86EFAC' : '1px solid #E2E8F0',
                              background: isConfirmed ? '#F0FDF4' : '#FFFFFF',
                              borderRadius: '8px',
                              padding: '10px 12px',
                              display: 'flex',
                              justifyContent: 'space-between',
                              alignItems: 'center',
                              flexWrap: 'wrap',
                              gap: '8px',
                            }}
                          >
                            <div>
                              <div style={{ fontWeight: 800, fontSize: '13px', color: '#0F172A' }}>
                                {app.school?.name || app.schoolName || 'School'}
                              </div>
                              <div style={{ fontSize: '11.5px', color: '#475569', marginTop: '2px' }}>
                                Stage: <strong>{app.stage || 'applied'}</strong>
                                {app.subStage ? ` • Sub-Stage: ${app.subStage}` : ''}
                                {app.confirmedRevenue ? ` • Annual Fee: ₹${Number(app.confirmedRevenue).toLocaleString('en-IN')}` : ''}
                              </div>
                            </div>
                            <span className={`badge ${isConfirmed ? 'badge-success' : 'badge-info'}`}>
                              {isConfirmed ? 'ADMISSION CONFIRMED' : String(app.stage || 'IN PROGRESS').toUpperCase()}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* 4. FEES & INSTALLMENTS PAYMENT RECORD */}
                <div style={{ border: '1px solid #E2E8F0', borderRadius: '10px', overflow: 'hidden' }}>
                  <div style={{ background: '#F8FAFC', padding: '10px 14px', borderBottom: '1px solid #E2E8F0', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                    <strong style={{ fontSize: '12.5px', color: '#0F172A' }}>
                      4. Fees &amp; Installment Payment Record ({allInstallments.length})
                    </strong>
                    {allInstallments.length > 0 && (
                      <div style={{ display: 'flex', gap: '8px', fontSize: '11.5px', fontWeight: 700, flexWrap: 'wrap' }}>
                        <span style={{ color: '#0F172A' }}>Total: ₹{totalFeeAmt.toLocaleString('en-IN')}</span>
                        <span style={{ color: '#15803D' }}>Paid: ₹{totalPaidAmt.toLocaleString('en-IN')}</span>
                        <span style={{ color: totalPendingAmt > 0 ? '#DC2626' : '#15803D' }}>Pending: ₹{totalPendingAmt.toLocaleString('en-IN')}</span>
                      </div>
                    )}
                  </div>
                  {allInstallments.length === 0 ? (
                    <div style={{ padding: '14px', fontSize: '12px', color: '#64748B' }}>No fee installments recorded yet.</div>
                  ) : (
                    <div className="table-container" style={{ margin: 0 }}>
                      <table className="data-table" style={{ fontSize: '12px' }}>
                        <thead>
                          <tr>
                            <th>School</th>
                            <th>Installment</th>
                            <th>Amount</th>
                            <th>Status</th>
                            <th>Payment Mode / Date</th>
                          </tr>
                        </thead>
                        <tbody>
                          {allInstallments.map((inst: any, idx: number) => {
                            const isPaid = ['PAID', 'VERIFIED', 'paid', 'verified'].includes(String(inst.status || ''));
                            return (
                              <tr key={inst.id || idx}>
                                <td><strong>{inst._schoolName}</strong></td>
                                <td>#{inst.installmentNumber || inst.installmentNo || idx + 1} {inst.label ? `(${inst.label})` : ''}</td>
                                <td><strong>₹{Number(inst.paidAmount || inst.amount || 0).toLocaleString('en-IN')}</strong></td>
                                <td>
                                  <span className={`badge ${isPaid ? 'badge-success' : 'badge-warning'}`}>
                                    {inst.status || 'PENDING'}
                                  </span>
                                </td>
                                <td>
                                  {inst.paymentMode || '—'} {inst.paidAt ? `• ${fmtDateTime(inst.paidAt)}` : inst.dueDate ? `• Due: ${fmtDateTime(inst.dueDate)}` : ''}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                {/* 4B. ROLE-AWARE COMMISSION BREAKDOWN (Admin sees Full, Manager sees Mgr+Counsellor, Counsellor sees Own) */}
                {(isDossierAdmin || isDossierManager || true) && (
                  <div style={{ border: '1.5px solid #FDE68A', borderRadius: '10px', overflow: 'hidden', background: '#FFFDF7' }}>
                    <div style={{ background: '#FEF3C7', padding: '10px 14px', borderBottom: '1px solid #FDE68A', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                      <strong style={{ fontSize: '12.5px', color: '#92400E' }}>
                        {isDossierAdmin
                          ? 'Commission Breakdown — Counsellor, Manager & Company'
                          : isDossierManager
                          ? 'Manager & Counsellor Commission on This Lead'
                          : 'My Counsellor Commission on This Lead'}
                      </strong>
                      <span style={{ fontSize: '10px', fontWeight: 800, background: '#92400E', color: '#FFFFFF', padding: '2px 8px', borderRadius: '999px' }}>
                        {isDossierAdmin ? 'ADMIN FULL VIEW' : isDossierManager ? 'MANAGER VIEW' : 'COUNSELLOR VIEW'}
                      </span>
                    </div>

                    {actualCommissions.length > 0 ? (
                      <div className="table-container" style={{ margin: 0 }}>
                        <table className="data-table" style={{ fontSize: '12px' }}>
                          <thead>
                            <tr>
                              <th>School</th>
                              {isDossierAdmin && <th>Company Comm.</th>}
                              <th>Counsellor Share</th>
                              {(isDossierAdmin || isDossierManager) && <th>Manager Share</th>}
                              {isDossierAdmin && <th>Net Profit</th>}
                              <th>Status</th>
                            </tr>
                          </thead>
                          <tbody>
                            {actualCommissions.map((c: any) => (
                              <tr key={c.id}>
                                <td><strong>{c.schoolName || 'School'}</strong></td>
                                {isDossierAdmin && <td><strong>₹{Number(c.amount || c.originalAmount || 0).toLocaleString('en-IN')}</strong></td>}
                                <td>
                                  <strong style={{ color: '#15803D' }}>₹{Number(c.jrAmount || 0).toLocaleString('en-IN')}</strong>
                                  <div style={{ fontSize: '10.5px', color: '#64748B' }}>{c.jrName || d.assignedCounsellor?.fullName || 'Counsellor'}</div>
                                </td>
                                {(isDossierAdmin || isDossierManager) && (
                                  <td>
                                    <strong style={{ color: '#6B21A8' }}>₹{Number(c.srAmount || 0).toLocaleString('en-IN')}</strong>
                                    <div style={{ fontSize: '10.5px', color: '#64748B' }}>{c.srName || d.assignedManager?.fullName || 'Manager'}</div>
                                  </td>
                                )}
                                {isDossierAdmin && <td><strong style={{ color: '#0F172A' }}>₹{Number(c.netProfit || 0).toLocaleString('en-IN')}</strong></td>}
                                <td>
                                  <span className={`badge ${String(c.status).toLowerCase() === 'paid' ? 'badge-success' : 'badge-warning'}`}>
                                    {String(c.status || 'PENDING').toUpperCase()}
                                  </span>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <div style={{ padding: '12px 14px' }}>
                        <div style={{ fontSize: '11.5px', color: '#92400E', fontWeight: 700, marginBottom: '8px' }}>
                          Estimated / Projected Future Commission (Based on {refSchool?.name || 'Lead Budget'} • Annual Fee ₹{refAnnualFee.toLocaleString('en-IN')}):
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '8px' }}>
                          {isDossierAdmin && (
                            <div style={{ background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '8px', padding: '9px 11px' }}>
                              <div style={{ fontSize: '10.5px', color: '#64748B', fontWeight: 700 }}>Total Company Comm.</div>
                              <div style={{ fontSize: '15px', fontWeight: 800, color: '#0F172A' }}>₹{projectedCompanyComm.toLocaleString('en-IN')}</div>
                            </div>
                          )}
                          <div style={{ background: '#F0FDF4', border: '1px solid #BBF7D0', borderRadius: '8px', padding: '9px 11px' }}>
                            <div style={{ fontSize: '10.5px', color: '#15803D', fontWeight: 700 }}>Counsellor ({d.assignedCounsellor?.fullName || d.createdBy?.fullName || 'Jr'})</div>
                            <div style={{ fontSize: '15px', fontWeight: 800, color: '#15803D' }}>₹{projectedCounsellorShare.toLocaleString('en-IN')}</div>
                          </div>
                          {(isDossierAdmin || isDossierManager) && (
                            <div style={{ background: '#FAF5FF', border: '1px solid #E9D5FF', borderRadius: '8px', padding: '9px 11px' }}>
                              <div style={{ fontSize: '10.5px', color: '#6B21A8', fontWeight: 700 }}>Manager ({d.assignedManager?.fullName || 'Sr'})</div>
                              <div style={{ fontSize: '15px', fontWeight: 800, color: '#6B21A8' }}>₹{projectedManagerShare.toLocaleString('en-IN')}</div>
                            </div>
                          )}
                          {isDossierAdmin && (
                            <div style={{ background: '#EFF6FF', border: '1px solid #BFDBFE', borderRadius: '8px', padding: '9px 11px' }}>
                              <div style={{ fontSize: '10.5px', color: '#1D4ED8', fontWeight: 700 }}>Net Company Profit</div>
                              <div style={{ fontSize: '15px', fontWeight: 800, color: '#1D4ED8' }}>₹{projectedNetProfit.toLocaleString('en-IN')}</div>
                            </div>
                          )}
                        </div>
                        <div style={{ fontSize: '10.5px', color: '#64748B', marginTop: '6px' }}>
                          * Actual commission ledger entry is generated automatically when Admission Sub-Stage C (Formalities Done) is completed.
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* 5. COMMUNICATION & COMPLETE CHRONOLOGICAL TIMELINE */}
                <div style={{ border: '1px solid #E2E8F0', borderRadius: '10px', overflow: 'hidden' }}>
                  <div style={{ background: '#F8FAFC', padding: '10px 14px', borderBottom: '1px solid #E2E8F0', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                    <strong style={{ fontSize: '12.5px', color: '#0F172A' }}>
                      5. Complete End-to-End Activity Timeline ({timelineEvents.length} events)
                    </strong>
                    <span style={{ fontSize: '11px', color: '#64748B' }}>
                      WhatsApp Msgs: {detailWaLogs.length} &bull; Calls: {detailCallLogs.length} &bull; Remarks: {remarks.length}
                    </span>
                  </div>
                  <div style={{ padding: '12px 14px', maxHeight: '280px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    {timelineEvents.length === 0 ? (
                      <div style={{ fontSize: '12px', color: '#64748B' }}>No timeline activity recorded yet.</div>
                    ) : (
                      timelineEvents.map((ev, idx) => (
                        <div
                          key={idx}
                          style={{
                            borderLeft: `3px solid ${ev.color}`,
                            paddingLeft: '10px',
                            paddingBottom: '6px',
                            borderBottom: '1px solid #F1F5F9',
                          }}
                        >
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                              <span style={{ fontSize: '9.5px', fontWeight: 800, background: ev.color, color: '#FFFFFF', padding: '1px 6px', borderRadius: '4px' }}>
                                {ev.badge}
                              </span>
                              <strong style={{ fontSize: '12.5px', color: '#0F172A' }}>{ev.title}</strong>
                            </div>
                            <span style={{ fontSize: '11px', color: '#64748B' }}>{fmtDateTime(ev.at)}</span>
                          </div>
                          {ev.detail && <div style={{ fontSize: '11.5px', color: '#475569', marginTop: '2px' }}>{ev.detail}</div>}
                          <div style={{ fontSize: '10.5px', color: '#64748B', marginTop: '2px' }}>By: <strong>{ev.actor}</strong></div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            );
          })()}

          {activeTab === 'wa_chat' && (() => {
            const d = fullLeadDetail || lead;
            const chatLogs: any[] = [...(Array.isArray(d.whatsappLogs) ? d.whatsappLogs : [])].sort(
              (a, b) => new Date(a.sentAt || a.createdAt || 0).getTime() - new Date(b.sentAt || b.createdAt || 0).getTime()
            );
            const parentPhoneClean = String(d.parentPhone || d.fatherPhone || d.mobile || '').replace(/\D/g, '').slice(-10);
            const isAdminOrMgr = ['SUPER_ADMIN', 'ADMIN', 'SENIOR_MANAGER', 'MANAGER', 'SR_COUNSELLOR'].includes(
              String(user?.role || '').toUpperCase()
            );
            return (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: '10px',
                    background: '#0F172A',
                    color: '#FFFFFF',
                    padding: '12px 16px',
                    borderRadius: '10px',
                  }}
                >
                  <div>
                    <div style={{ fontSize: '14px', fontWeight: 800 }}>
                      WhatsApp Chat History — {d.parentName || d.fatherName || 'Parent'} ({d.studentName})
                    </div>
                    <div style={{ fontSize: '11.5px', color: '#CBD5E1', marginTop: '2px' }}>
                      {d.leadNumber || ''} &bull; {d.parentPhone || d.mobile || 'Phone N/A'} &bull; {chatLogs.length} message(s) recorded
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                    {isAdminOrMgr && (
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        onClick={() => {
                          onClose();
                          window.dispatchEvent(new CustomEvent('crm-navigate-tab', { detail: { tab: 'parent-communication' } }));
                        }}
                      >
                        Open Parent Communication →
                      </button>
                    )}
                    {onOpenWhatsAppSchools && (
                      <button
                        type="button"
                        className="btn btn-sm btn-success"
                        style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}
                        onClick={() => onOpenWhatsAppSchools(fullLeadDetail || lead)}
                      >
                        <CrmIcon name="whatsapp" size={14} /> Send Schools on WhatsApp
                      </button>
                    )}
                    {parentPhoneClean.length === 10 && (
                      <a
                        href={`https://wa.me/91${parentPhoneClean}`}
                        target="_blank"
                        rel="noreferrer"
                        className="btn btn-sm btn-outline"
                        style={{ textDecoration: 'none', background: '#FFFFFF', color: '#0F172A' }}
                      >
                        Open WhatsApp
                      </a>
                    )}
                  </div>
                </div>

                {chatLogs.length === 0 ? (
                  <div style={{ textAlign: 'center', padding: '28px', background: '#F8FAFC', borderRadius: '10px', border: '1px dashed #CBD5E1', color: '#64748B', fontSize: '13px' }}>
                    No WhatsApp chat messages recorded yet for this parent.
                  </div>
                ) : (
                  <div
                    style={{
                      background: '#F0F2F5',
                      border: '1px solid #E2E8F0',
                      borderRadius: '10px',
                      padding: '14px',
                      maxHeight: '420px',
                      overflowY: 'auto',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '10px',
                    }}
                  >
                    {chatLogs.map((msg: any, idx: number) => {
                      const isInbound = String(msg.direction || 'outbound').toLowerCase() === 'inbound';
                      const ts = msg.sentAt || msg.createdAt
                        ? new Date(msg.sentAt || msg.createdAt).toLocaleString('en-IN', {
                            day: '2-digit',
                            month: 'short',
                            year: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                            hour12: true,
                          })
                        : '';
                      return (
                        <div key={msg.id || idx} style={{ display: 'flex', justifyContent: isInbound ? 'flex-start' : 'flex-end' }}>
                          <div
                            style={{
                              maxWidth: '85%',
                              background: isInbound ? '#FFFFFF' : '#DCFCE7',
                              border: isInbound ? '1px solid #CBD5E1' : '1px solid #86EFAC',
                              borderRadius: isInbound ? '12px 12px 12px 3px' : '12px 12px 3px 12px',
                              padding: '9px 12px',
                            }}
                          >
                            <div style={{ display: 'flex', justifyContent: 'space-between', gap: '10px', fontSize: '10.5px', fontWeight: 700, color: isInbound ? '#1D4ED8' : '#15803D', marginBottom: '4px' }}>
                              <span>{isInbound ? `${d.parentName || 'Parent'} (Parent)` : (msg.sender?.fullName || 'CRM / Bot')}</span>
                              <span style={{ textTransform: 'uppercase' }}>{isInbound ? 'PARENT' : (msg.status || 'SENT')}</span>
                            </div>
                            <div style={{ fontSize: '12.5px', color: '#0F172A', lineHeight: 1.5, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
                              {msg.messageBody || msg.message || '(No text)'}
                            </div>
                            <div style={{ fontSize: '10px', color: '#64748B', marginTop: '4px', textAlign: 'right' }}>{ts}</div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })()}

          {activeTab === 'profile' && (
            <div>
              <EditLeadModal
                key={`${(fullLeadDetail || lead).id}-v${(fullLeadDetail || lead).version || 1}`}
                lead={fullLeadDetail || lead}
                inline={true}
                onClose={() => {}}
                onRefresh={() => {
                  loadDossierData();
                  onRefresh();
                }}
                onShowToast={onShowToast}
              />

            {/* Manager Lead Verification Panel (Genuine / Return with Reason / Pending Follow-up) */}
            {hasRole(user?.role, 'SUPER_ADMIN', 'SENIOR_MANAGER') && (
              <div
                style={{
                  marginTop: '16px',
                  background: '#F8FAFC',
                  border: '1px solid #CBD5E1',
                  borderRadius: '10px',
                  padding: '14px',
                }}
              >
                <div style={{ fontSize: '13px', fontWeight: 800, color: '#0F172A', marginBottom: '8px' }}>
                  <CrmIcon name="shield" size={16} /> Manager Lead Verification (Genuine vs Fake / Correction Required)
                </div>
                <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', marginBottom: '10px' }}>
                  <input
                    type="text"
                    className="form-control"
                    style={{ flex: 1, minWidth: '220px' }}
                    placeholder="Reason if returning to Counsellor (e.g. Wrong mobile / Fake info / Incomplete budget)..."
                    value={returnReasonText}
                    onChange={(e) => setReturnReasonText(e.target.value)}
                  />
                </div>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn btn-sm btn-success"
                    onClick={async () => {
                      try {
                        await apiCall(`/leads/${lead.id}/verify`, 'POST', { decision: 'APPROVE' });
                        onShowToast('Lead marked GENUINE! Ready for School Shortlist & Visit.', 'success');
                        onRefresh();
                      } catch (err: any) {
                        onShowToast(err?.message || 'Verification failed.', 'danger');
                      }
                    }}
                  >
                    <CrmIcon name="check-circle" size={16} /> Mark Genuine (Approve Lead)
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-danger"
                    onClick={async () => {
                      if (!returnReasonText.trim()) {
                        onShowToast('Please enter a reason before returning lead to Counsellor.', 'warning');
                        return;
                      }
                      try {
                        await apiCall(`/leads/${lead.id}/verify`, 'POST', {
                          decision: 'RETURN',
                          returnRemarks: returnReasonText.trim(),
                        });
                        onShowToast('Lead returned to Counsellor with correction reason!', 'warning');
                        onRefresh();
                      } catch (err: any) {
                        onShowToast(err?.message || 'Return failed.', 'danger');
                      }
                    }}
                  >
                    <CrmIcon name="rotate-ccw" size={16} /> Return to Counsellor (With Reason)
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-warning"
                    onClick={async () => {
                      try {
                        await apiCall(`/leads/${lead.id}/verify`, 'POST', {
                          decision: 'PENDING_FOLLOWUP',
                          returnRemarks: 'Parent did not pick call — kept in Pending Follow-up (Not Fake)',
                        });
                        onShowToast('Parent did not pick call → Kept in Pending Follow-up (Not marked fake)!', 'success');
                        onRefresh();
                      } catch (err: any) {
                        onShowToast(err?.message || 'Could not set pending follow-up.', 'danger');
                      }
                    }}
                  >
                    <CrmIcon name="phone-off" size={16} /> Call Not Picked → Keep in Pending Follow-up
                  </button>
                </div>
              </div>
            )}
            </div>
          )}

          {activeTab === 'remarks' && (
            <div>
              <form onSubmit={handleAddRemark} style={{ display: 'flex', gap: '8px', marginBottom: '14px' }}>
                <input
                  type="text"
                  className="form-control"
                  placeholder="Append permanent remark (never overwrites old notes)..."
                  value={newRemark}
                  onChange={(e) => setNewRemark(e.target.value)}
                />
                <button type="submit" className="btn btn-primary">
                  Append Remark
                </button>
              </form>
              {remarks.length === 0 ? (
                <div style={{ fontSize: '12.5px', color: '#64748B' }}>No remarks logged yet.</div>
              ) : (
                remarks.map((r: any) => (
                  <div
                    key={r.id}
                    style={{
                      background: '#F8FAFC',
                      border: '1px solid #E2E8F0',
                      borderRadius: '8px',
                      padding: '10px 12px',
                      marginBottom: '8px',
                    }}
                  >
                    <div style={{ fontSize: '13px', color: '#0F172A' }}>{r.content || r.note}</div>
                    <div style={{ fontSize: '11px', color: '#64748B', marginTop: '4px' }}>
                      {r.author?.fullName || 'CRM Staff'} &bull;{' '}
                      {r.createdAt ? new Date(r.createdAt).toLocaleString() : ''}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {activeTab === 'shortlist' && (
            <div>
              {/* Tie-up / Non-Tie-up Filter Pills (Same as Today's Follow-up) */}
              <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: '10px' }}>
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
                    onClick={() => setShortlistPartnerFilter(opt.key)}
                    style={{
                      padding: '4px 10px',
                      borderRadius: '999px',
                      fontSize: '11px',
                      fontWeight: 700,
                      cursor: 'pointer',
                      border: shortlistPartnerFilter === opt.key ? '1.5px solid #2563EB' : '1px solid #CBD5E1',
                      background: shortlistPartnerFilter === opt.key ? '#2563EB' : '#FFFFFF',
                      color: shortlistPartnerFilter === opt.key ? '#FFFFFF' : '#334155',
                    }}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '12px' }}>
                <button className="btn btn-primary btn-sm" onClick={handleRunSuggestions}>
                  <CrmIcon name="sparkles" size={16} /> Run 8-Criteria AI School Match
                </button>
                <select
                  className="form-control"
                  style={{ maxWidth: '320px' }}
                  value={addSchoolId}
                  onChange={(e) => setAddSchoolId(e.target.value)}
                >
                  {filteredAreaSchools.length === 0 ? (
                    <option value="">No matching schools in {leadPreferredAreaLabel || 'selected area'}</option>
                  ) : (
                    filteredAreaSchools.map((s) => (
                      <option key={s.id} value={s.id}>
                        {isSchoolTieUp(s) ? '[Partner / Tie-up] ' : '[Non-Tie-up] '}
                        {s.name} ({s.city}{s.state ? `, ${s.state}` : ''})
                      </option>
                    ))
                  )}
                </select>
                <button
                  className="btn btn-success btn-sm"
                  disabled={!addSchoolId}
                  onClick={() => handleAddShortlist(addSchoolId)}
                >
                  <CrmIcon name="plus" size={16} /> Shortlist School
                </button>
                {onOpenWhatsAppSchools && (
                  <button
                    type="button"
                    className="btn btn-sm btn-success"
                    style={{ background: '#16A34A', borderColor: '#15803D', display: 'inline-flex', alignItems: 'center', gap: '5px' }}
                    onClick={() => onOpenWhatsAppSchools(fullLeadDetail || lead)}
                  >
                    <CrmIcon name="whatsapp" size={15} /> Send Schools on WhatsApp
                  </button>
                )}
              </div>

              {suggestions.length > 0 && (
                <div style={{ marginBottom: '14px', background: '#EFF6FF', padding: '10px', borderRadius: '8px' }}>
                  <div style={{ fontSize: '12px', fontWeight: 700, color: '#1E3A8A', marginBottom: '6px' }}>
                    Top Weighted Matches (Alternative School Suggestions):
                  </div>
                  {suggestions
                    .filter((m: any) => {
                      const tieUp = isSchoolTieUp(m.school || m);
                      if (shortlistPartnerFilter === 'PARTNER' && !tieUp) return false;
                      if (shortlistPartnerFilter === 'NON_PARTNER' && tieUp) return false;
                      return true;
                    })
                    .slice(0, 5)
                    .map((m: any) => {
                      const isTieUp = isSchoolTieUp(m.school || m);
                      return (
                        <div
                          key={m.school?.id || m.id}
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            padding: '5px 0',
                            borderBottom: '1px solid #DBEAFE',
                            fontSize: '12px',
                            gap: '8px',
                            flexWrap: 'wrap',
                          }}
                        >
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                            <strong>{m.school?.name || m.name}</strong> ({m.school?.city || m.city})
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
                            &mdash; Score:{' '}
                            <strong>{Math.round(Number(m.matchScore ?? m.match_score ?? m.score ?? 85))}%</strong>
                          </span>
                          <button
                            className="btn btn-sm btn-outline"
                            onClick={() => handleAddShortlist(m.school?.id || m.id)}
                          >
                            Shortlist
                          </button>
                        </div>
                      );
                    })}
                </div>
              )}

              {/* Quick Add Manual School if Parent wants a different school not yet in shortlist */}
              <div
                style={{
                  background: '#F8FAFC',
                  border: '1px dashed #CBD5E1',
                  borderRadius: '8px',
                  padding: '10px 12px',
                  marginBottom: '12px',
                }}
              >
                <div style={{ fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '6px' }}>
                  <CrmIcon name="school" size={16} /> Parent wants another school? Add Manual School &amp; Shortlist Immediately:
                </div>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  <input
                    type="text"
                    className="form-control"
                    style={{ flex: 2, minWidth: '160px' }}
                    placeholder="Manual School Name..."
                    value={manualSchoolName}
                    onChange={(e) => setManualSchoolName(e.target.value)}
                  />
                  <input
                    type="text"
                    className="form-control"
                    style={{ flex: 1, minWidth: '110px' }}
                    placeholder="City"
                    value={manualSchoolCity}
                    onChange={(e) => setManualSchoolCity(e.target.value)}
                  />
                  <select
                    className="form-control"
                    style={{ width: '95px' }}
                    value={manualSchoolBoard}
                    onChange={(e) => setManualSchoolBoard(e.target.value)}
                  >
                    <option value="CBSE">CBSE</option>
                    <option value="ICSE">ICSE</option>
                    <option value="IB">IB</option>
                  </select>
                  <input
                    type="number"
                    className="form-control"
                    style={{ width: '115px' }}
                    placeholder="Annual Fee ₹"
                    value={manualSchoolFee}
                    onChange={(e) => setManualSchoolFee(e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn btn-sm btn-navy"
                    onClick={async () => {
                      if (!manualSchoolName.trim()) {
                        onShowToast('Enter manual school name first.', 'warning');
                        return;
                      }
                      try {
                        const created = await apiCall('/schools', 'POST', {
                          name: manualSchoolName.trim(),
                          city: manualSchoolCity.trim() || 'Dehradun',
                          state: 'Uttarakhand',
                          board: manualSchoolBoard,
                          minFeeAnnual: Number(manualSchoolFee || 350000),
                          maxFeeAnnual: Number(manualSchoolFee || 350000),
                        });
                        const newId = created?.school?.id || created?.data?.id || created?.id;
                        if (newId) {
                          await handleAddShortlist(newId);
                        }
                        setManualSchoolName('');
                        onShowToast('Manual school added & shortlisted for parent!', 'success');
                        onRefresh();
                      } catch (err: any) {
                        onShowToast(err?.message || 'Could not add manual school.', 'danger');
                      }
                    }}
                  >
                    <CrmIcon name="plus" size={16} /> Add Manual School
                  </button>
                </div>
              </div>

              <div className="table-container">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Priority</th>
                      <th>School</th>
                      <th>Status</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shortlists.map((sl: any, i: number) => {
                      const isTieUp = isSchoolTieUp(sl.school || { id: sl.schoolId, name: sl.schoolName });
                      return (
                        <tr key={sl.id || i}>
                          <td>#{sl.priorityRank ?? i + 1}</td>
                          <td>
                            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                              <strong>{sl.school?.name || sl.schoolName || sl.schoolId}</strong>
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
                          </td>
                          <td>
                            <span className="badge badge-info">{sl.status || 'shortlisted'}</span>
                          </td>
                          <td>
                            <button
                              className="btn btn-sm btn-danger"
                              onClick={() => handleRemoveShortlist(sl.schoolId)}
                            >
                              Remove
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeTab === 'applications' && (
            <div>
              <form
                onSubmit={handleCreateApplication}
                style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '14px' }}
              >
                <select
                  className="form-control"
                  style={{ flex: 2 }}
                  value={newAppSchoolId}
                  onChange={(e) => setNewAppSchoolId(e.target.value)}
                >
                  {schools.map((s) => (
                    <option key={s.id} value={s.id}>{s.name} ({s.city})</option>
                  ))}
                </select>
                <input
                  type="number"
                  className="form-control"
                  style={{ flex: 1 }}
                  placeholder="Annual Fee ₹"
                  value={newAppFee}
                  onChange={(e) => setNewAppFee(e.target.value)}
                />
                <button type="submit" className="btn btn-primary">
                  <CrmIcon name="graduation-cap" size={16} /> Apply to School
                </button>
              </form>

              {applications.length === 0 ? (
                <div style={{ fontSize: '12.5px', color: '#64748B' }}>
                  No school applications submitted yet. Commission triggers strictly at Sub-Stage C.
                </div>
              ) : (
                applications.map((app: any) => (
                  <div
                    key={app.id}
                    style={{
                      border: '1px solid #CBD5E1',
                      borderRadius: '10px',
                      padding: '12px',
                      marginBottom: '10px',
                      background: '#FFFFFF',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
                      <div>
                        <strong>{app.school?.name || 'School Application'}</strong> &bull; Stage:{' '}
                        <span className="badge badge-info">{app.stage || 'applied'}</span>
                      </div>
                      <div>
                        Sub-Stage:{' '}
                        <span
                          className={`badge ${
                            app.subStage === 'C_formalities_done' ? 'badge-success' : 'badge-warning'
                          }`}
                        >
                          {app.subStage || 'A_waiting'}
                        </span>
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: '8px', marginTop: '10px', flexWrap: 'wrap' }}>
                      {hasRole(user?.role, 'SUPER_ADMIN', 'SENIOR_MANAGER') ? (
                        <>
                          <button
                            className="btn btn-sm btn-outline"
                            onClick={() => handleUpdateSubStage(app, 'A_waiting')}
                          >
                            Set A (Waiting)
                          </button>
                          <button
                            className="btn btn-sm btn-outline"
                            onClick={() => handleUpdateSubStage(app, 'B_only_registration')}
                          >
                            Set B (Registration Only)
                          </button>
                          <button
                            className="btn btn-sm btn-success"
                            onClick={() => handleUpdateSubStage(app, 'C_formalities_done')}
                          >
                            <CrmIcon name="check" size={16} /> Confirm Final Admission (Sub-Stage C → Auto Commission)
                          </button>
                        </>
                      ) : (
                        <span style={{ fontSize: '11.5px', color: '#64748B', fontWeight: 600 }}>
                          <CrmIcon name="lock" size={16} /> Only Manager / Admin can confirm final admission (Sub-Stage C).
                        </span>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {activeTab === 'lifecycle' && (
            <div>
              <div style={{ background: '#F8FAFC', padding: '12px', borderRadius: '8px', marginBottom: '12px', fontSize: '12.5px' }}>
                <div>
                  Cycle Status: <strong>{lifecycle?.cycle || 'Day 0-90 Active Cycle'}</strong> &bull;
                  Force-Expired: <strong>{lead.forceExpired ? 'YES (Locked Forever)' : 'No'}</strong>
                </div>
              </div>

              <form onSubmit={handleUpdateFollowUp} style={{ marginBottom: '16px' }}>
                <div style={{ fontSize: '12px', fontWeight: 700, color: '#1E3A8A', marginBottom: '6px' }}>
                  <CrmIcon name="zap" size={16} /> Parent Reply Quick Follow-up Reminder (1-Click):
                </div>
                <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: '10px' }}>
                  {[
                    { label: 'In 2 Days (+2 Days)', days: 2, reason: 'Parent replied: Call back after 2 days' },
                    { label: 'In 3 Days (+3 Days)', days: 3, reason: 'Parent replied: Call back after 3 days' },
                    { label: 'Next Week (+7 Days)', days: 7, reason: 'Parent replied: Discuss next week with family' },
                    { label: 'In 15 Days (+15 Days)', days: 15, reason: 'Parent replied: Follow up after 15 days' },
                  ].map((preset) => (
                    <button
                      key={preset.days}
                      type="button"
                      className="btn btn-sm btn-outline"
                      onClick={async () => {
                        const targetDate = new Date(Date.now() + preset.days * 86_400_000)
                          .toISOString()
                          .slice(0, 10);
                        setNextFollowUpDate(targetDate);
                        setFollowUpReason(preset.reason);
                        try {
                          await apiCall(`/leads/${lead.id}/follow-up`, 'PUT', {
                            nextFollowUpDate: targetDate,
                            reason: preset.reason,
                          });
                          onShowToast(`Follow-up reminder set for ${targetDate} (${preset.label})!`, 'success');
                          loadDossierData();
                          onRefresh();
                        } catch (err: any) {
                          onShowToast(err?.message || 'Failed to set quick reminder.', 'danger');
                        }
                      }}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
                <div className="crm-grid-3" style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 2fr) auto', gap: '8px', alignItems: 'end' }}>
                  <div>
                    <label className="form-label">Follow-up Date</label>
                    <input
                      type="date"
                      className="form-control"
                      required
                      value={nextFollowUpDate}
                      onChange={(e) => setNextFollowUpDate(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="form-label">Mandatory Reason (min 5 chars)</label>
                    <input
                      type="text"
                      className="form-control"
                      required
                      placeholder="Parent requested call next week..."
                      value={followUpReason}
                      onChange={(e) => setFollowUpReason(e.target.value)}
                    />
                  </div>
                  <button type="submit" className="btn btn-primary">
                    Save Date
                  </button>
                </div>
              </form>

              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                <button className="btn btn-sm btn-success" onClick={handleExtendCycle}>
                  <CrmIcon name="zap" size={16} /> Extend 90-Day Cycle
                </button>
                <button
                  className="btn btn-sm btn-warning"
                  onClick={() =>
                    onOpenReasonModal('suspend', 'Suspend Lead', 'Parent travelling abroad for 3 months...')
                  }
                >
                  <CrmIcon name="pause" size={16} /> Suspend
                </button>
                <button
                  className="btn btn-sm btn-outline"
                  onClick={() =>
                    onOpenReasonModal('expire', 'Soft Expire (Reopenable)', 'Day 90 inactivity review')
                  }
                >
                  Expire (Soft)
                </button>
                {hasRole(user?.role, 'SUPER_ADMIN', 'SENIOR_MANAGER') && (
                  <button
                    className="btn btn-sm btn-danger"
                    onClick={() =>
                      onOpenReasonModal(
                        'force-expire',
                        'Force Expire (Day 360 Permanent)',
                        'Day 360 hard expiry — blocks reopen permanently'
                      )
                    }
                  >
                    <CrmIcon name="lock" size={16} /> Force-Expire (360d)
                  </button>
                )}
              </div>
            </div>
          )}

          {activeTab === 'comms' && (
            <div>
              {pendingBlockMsg && (
                <div
                  style={{
                    background: '#FEF2F2',
                    border: '1px solid #FECACA',
                    color: '#991B1B',
                    padding: '10px',
                    borderRadius: '8px',
                    marginBottom: '12px',
                    fontSize: '12px',
                  }}
                >
                  <CrmIcon name="lock" size={16} /> <strong>409 Layer-3 Lock Active:</strong> {pendingBlockMsg}
                </div>
              )}
              <div style={{ marginBottom: '16px' }}>
                <label className="form-label">
                  WhatsApp Message ({waMessage.length}/2000 chars)
                </label>
                <textarea
                  className="form-control"
                  rows={3}
                  value={waMessage}
                  onChange={(e) => setWaMessage(e.target.value)}
                />
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '8px' }}>
                  {onOpenWhatsAppSchools && (
                    <button
                      type="button"
                      className="btn btn-success btn-sm"
                      style={{ background: '#16A34A', borderColor: '#15803D', display: 'inline-flex', alignItems: 'center', gap: '5px' }}
                      onClick={() => onOpenWhatsAppSchools(fullLeadDetail || lead)}
                    >
                      <CrmIcon name="whatsapp" size={15} /> Send Schools on WhatsApp (Tie-up / Manual Picker)
                    </button>
                  )}
                  <button
                    className="btn btn-outline btn-sm"
                    onClick={handleGenerateWaLink}
                  >
                    <CrmIcon name="message-square" size={16} /> Open wa.me &amp; Queue Confirmation
                  </button>
                </div>
              </div>
              <form onSubmit={handleLogCall} style={{ borderTop: '1px solid #E2E8F0', paddingTop: '12px' }}>
                <div className="form-group">
                  <label className="form-label">Log Call Outcome</label>
                  <select
                    className="form-control"
                    value={callOutcome}
                    onChange={(e) => setCallOutcome(e.target.value)}
                  >
                    <option value="Connected - Interested">Connected - Interested</option>
                    <option value="Connected - Needs Callback">Connected - Needs Callback</option>
                    <option value="Ringing / No Answer">Ringing / No Answer</option>
                    <option value="Switched Off / Not Reachable">Switched Off / Not Reachable</option>
                    <option value="Call Busy">Call Busy</option>
                    <option value="Not Interested">Not Interested</option>
                    <option value="Wrong Number">Wrong Number</option>
                  </select>
                </div>
                <div className="form-group">
                  <label className="form-label">Call Summary</label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="Notes from call..."
                    value={callNotes}
                    onChange={(e) => setCallNotes(e.target.value)}
                  />
                </div>
                <button type="submit" className="btn btn-primary btn-sm">
                  <CrmIcon name="phone" size={16} /> Log Call Outcome
                </button>
              </form>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

const LEAD_CLASSES = [
  'Nursery', 'LKG', 'UKG',
  'Class 1', 'Class 2', 'Class 3', 'Class 4', 'Class 5', 'Class 6',
  'Class 7', 'Class 8', 'Class 9', 'Class 10', 'Class 11', 'Class 12',
];
const LEAD_STATES = [
  'Andhra Pradesh',
  'Arunachal Pradesh',
  'Assam',
  'Bihar',
  'Chhattisgarh',
  'Goa',
  'Gujarat',
  'Haryana',
  'Himachal Pradesh',
  'Jammu & Kashmir',
  'Jharkhand',
  'Karnataka',
  'Kerala',
  'Madhya Pradesh',
  'Maharashtra',
  'Manipur',
  'Meghalaya',
  'Mizoram',
  'Nagaland',
  'Odisha',
  'Punjab',
  'Rajasthan',
  'Sikkim',
  'Tamil Nadu',
  'Telangana',
  'Tripura',
  'Uttar Pradesh',
  'Uttarakhand',
  'West Bengal',
  'Delhi NCR',
  'Chandigarh',
  'Puducherry',
  'Ladakh',
  'Andaman & Nicobar Islands',
  'Dadra & Nagar Haveli and Daman & Diu',
  'Lakshadweep',
  'Other / NRI',
];
const LEAD_BUDGETS = [
  { value: '₹50,000 – ₹1L', label: '₹50,000 – ₹1L', min: 50000, max: 100000 },
  ...Array.from({ length: 40 }, (_, i) => {
    const start = 1 + i * 0.5;
    const end = start + 0.5;
    const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
    const lbl = `₹${fmt(start)}L – ₹${fmt(end)}L`;
    return { value: lbl, label: lbl, min: Math.round(start * 100000), max: Math.round(end * 100000) };
  }),
  { value: 'Above ₹21L', label: 'Above ₹21L', min: 2100000, max: 3000000 },
];
const LEAD_SOURCES = [
  'Call', 'WhatsApp', 'Website', 'Referral', 'Ad', 'Walk-in',
];

export function CreateLeadModal({
  isOpen,
  onClose,
  schools = [],
  onSuccess,
  onShowToast,
}: {
  isOpen: boolean;
  onClose: () => void;
  schools?: any[];
  onSuccess: (lead?: any) => void;
  onShowToast: (m: string, t?: 'success' | 'danger' | 'warning') => void;
}) {
  const [f, setF] = useState<Record<string, string>>({
    studentName: '',
    academicYear: '2026-27',
    customAcademicYear: '',
    admissionClass: '',
    fatherName: '',
    fatherOccupation: '',
    motherName: '',
    motherOccupation: '',
    guardianName: '',
    guardianMobile: '',
    mobile: '',
    altMobile: '',
    whatsapp: '',
    email: '',
    contactTime: 'morning',
    customContactDateTime: '',
    board: 'CBSE',
    schoolType: 'boarding',
    cityResident: '',
    cityPreferred: '',
    state: 'Uttarakhand',
    budget: '₹3L – ₹4L',
    customBudget: '',
    customBudgetMin: '',
    customBudgetMax: '',
    studentGender: 'male',
    schoolGenderPref: 'co_ed',
    prevClassPct: '',
    source: 'Call',
    sourceDetail: '',
    remark: '',
  });
  const [dpdpConsent, setDpdpConsent] = useState(false);
  const [dupWarning, setDupWarning] = useState<any>(null);
  const [expiredMatch, setExpiredMatch] = useState<any>(null);
  const [allowCreateNewAfterExpiry, setAllowCreateNewAfterExpiry] = useState(false);
  const [phoneAlreadyRegistered, setPhoneAlreadyRegistered] = useState<{
    id?: string;
    leadNumber?: string;
    studentName?: string;
    parentPhone?: string;
    counsellor?: string;
  } | null>(null);
  const [emailAlreadyRegistered, setEmailAlreadyRegistered] = useState<{
    id?: string;
    leadNumber?: string;
    studentName?: string;
    parentEmail?: string;
    counsellor?: string;
  } | null>(null);
  const [phoneFormatError, setPhoneFormatError] = useState<string | null>(null);
  const [emailFormatError, setEmailFormatError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [activeSection, setActiveSection] = useState('sec-student');
  const masterOpts = useLeadFormOptions();

  const [selectedStates, setSelectedStates] = useState<string[]>([]);
  const [stateSearch, setStateSearch] = useState('');
  const [stateDropdownOpen, setStateDropdownOpen] = useState(false);
  const statePickerRef = React.useRef<HTMLDivElement | null>(null);

  const [selectedCities, setSelectedCities] = useState<string[]>([]);
  const [citySearch, setCitySearch] = useState('');
  const [cityDropdownOpen, setCityDropdownOpen] = useState(false);
  const cityPickerRef = React.useRef<HTMLDivElement | null>(null);

  // Build State -> Cities map EXCLUSIVELY from real CRM schools (only cities that actually have schools in School Management!)
  const { mergedStateCities, mergedCityToState, allStateOptions, allCityOptions } = useMemo(() => {
    const sMap: Record<string, string[]> = {};
    const c2s: Record<string, string> = {};
    const canonicalStateByLower = new Map<string, string>();
    for (const st of ALL_INDIA_STATES) {
      canonicalStateByLower.set(st.toLowerCase(), st);
    }
    canonicalStateByLower.set('new delhi', 'Delhi');
    canonicalStateByLower.set('delhi ncr', 'Delhi');
    canonicalStateByLower.set('ncr', 'Delhi');
    canonicalStateByLower.set('orissa', 'Odisha');
    canonicalStateByLower.set('uttaranchal', 'Uttarakhand');
    canonicalStateByLower.set('pondicherry', 'Puducherry');
    canonicalStateByLower.set('jammu & kashmir', 'Jammu and Kashmir');

    for (const sc of schools || []) {
      const rawState = String(sc?.state || '').trim();
      const rawCity = String(sc?.city || '').trim();
      // Resolve canonical Indian state using CITY_TO_STATE_MAP first, else match 36 official states
      const canonicalState =
        (rawCity ? CITY_TO_STATE_MAP[rawCity.toLowerCase()] : '') ||
        canonicalStateByLower.get(rawState.toLowerCase()) ||
        '';
      if (!canonicalState) continue;
      if (!sMap[canonicalState]) sMap[canonicalState] = [];
      if (rawCity) {
        if (!sMap[canonicalState].some((c) => c.toLowerCase() === rawCity.toLowerCase())) {
          sMap[canonicalState].push(rawCity);
        }
        if (!c2s[rawCity.toLowerCase()]) {
          c2s[rawCity.toLowerCase()] = canonicalState;
        }
      }
    }

    // Sort cities alphabetically inside each state
    for (const st of Object.keys(sMap)) {
      sMap[st].sort((a, b) => a.localeCompare(b));
    }

    // ONLY show states that actually have at least 1 school in CRM (hide states with 0 schools like Andaman & Nicobar)
    const statesList = Object.keys(sMap).sort((a, b) => a.localeCompare(b));
    const cityOpts: Array<{ city: string; state: string }> = [];
    const seenCities = new Set<string>();
    for (const st of statesList) {
      for (const ct of sMap[st] || []) {
        const key = ct.toLowerCase();
        if (!seenCities.has(key)) {
          seenCities.add(key);
          cityOpts.push({ city: ct, state: c2s[key] || st });
        }
      }
    }
    cityOpts.sort((a, b) => a.city.localeCompare(b.city));
    return {
      mergedStateCities: sMap,
      mergedCityToState: c2s,
      allStateOptions: statesList,
      allCityOptions: cityOpts,
    };
  }, [schools]);

  React.useEffect(() => {
    if (!stateDropdownOpen && !cityDropdownOpen) return;
    const handleOutsideClick = (ev: MouseEvent) => {
      if (statePickerRef.current && !statePickerRef.current.contains(ev.target as Node)) {
        setStateDropdownOpen(false);
      }
      if (cityPickerRef.current && !cityPickerRef.current.contains(ev.target as Node)) {
        setCityDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [stateDropdownOpen, cityDropdownOpen]);

  // Rule B: Selecting a State auto-selects ALL cities of that state; removing a State removes its cities
  const togglePreferredState = (st: string) => {
    const clean = st.trim();
    if (!clean) return;
    const stateCities = mergedStateCities[clean] || [];
    const alreadySelected = selectedStates.includes(clean);
    if (alreadySelected) {
      setSelectedStates((prev) => prev.filter((item) => item !== clean));
      if (stateCities.length > 0) {
        const lowerSet = new Set(stateCities.map((c) => c.toLowerCase()));
        setSelectedCities((prev) => prev.filter((c) => !lowerSet.has(c.toLowerCase())));
      }
    } else {
      setSelectedStates((prev) => [...prev, clean]);
      if (stateCities.length > 0) {
        setSelectedCities((prev) => {
          const next = [...prev];
          for (const ct of stateCities) {
            if (!next.some((existing) => existing.toLowerCase() === ct.toLowerCase())) {
              next.push(ct);
            }
          }
          return next;
        });
      }
    }
    setStateSearch('');
  };

  // Rule A: Directly selecting any City auto-adds its corresponding State!
  const togglePreferredCity = (cityName: string, explicitState?: string) => {
    const cleanCity = cityName.trim();
    if (!cleanCity) return;
    const alreadySelected = selectedCities.some((c) => c.toLowerCase() === cleanCity.toLowerCase());
    if (alreadySelected) {
      setSelectedCities((prev) => prev.filter((c) => c.toLowerCase() !== cleanCity.toLowerCase()));
    } else {
      setSelectedCities((prev) => [...prev, cleanCity]);
      const matchedState = explicitState || mergedCityToState[cleanCity.toLowerCase()];
      if (matchedState) {
        setSelectedStates((prev) => (prev.includes(matchedState) ? prev : [...prev, matchedState]));
      }
    }
    setCitySearch('');
  };

  const filteredStates = allStateOptions.filter((st) =>
    st.toLowerCase().includes(stateSearch.trim().toLowerCase())
  );

  const filteredCities = allCityOptions
    .filter((item) => {
      const q = citySearch.trim().toLowerCase();
      if (!q) {
        // When search is empty, show cities of selected states first if any, else all India cities
        return selectedStates.length > 0 ? selectedStates.includes(item.state) : true;
      }
      return item.city.toLowerCase().includes(q) || item.state.toLowerCase().includes(q);
    })
    .slice(0, 80);

  if (!isOpen) return null;

  const isFakeIndianMobile = (digits10: string) => {
    if (!/^[6-9]\d{9}$/.test(digits10)) return true;
    if (/^(\d)\1{9}$/.test(digits10)) return true;
    if (/^(\d)\1{6,}/.test(digits10) || /(\d)\1{6,}$/.test(digits10)) return true;
    return [
      '9876543210',
      '9123456789',
      '8765432109',
      '7654321098',
      '6543210987',
      '9012345678',
      '9000000000',
      '8000000000',
      '7000000000',
      '6000000000',
    ].includes(digits10);
  };

  const isFakeEmail = (rawEmail: string) => {
    const clean = rawEmail.trim().toLowerCase();
    if (!clean) return false;
    if (!/^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(clean)) return true;
    const [localPart, domain] = clean.split('@');
    const blockedDomains = [
      'test.com',
      'example.com',
      'fake.com',
      'dummy.com',
      'abc.com',
      'xyz.com',
      'mailinator.com',
      'tempmail.com',
      '10minutemail.com',
      'yopmail.com',
    ];
    const blockedLocals = ['test', 'dummy', 'fake', 'asdf', 'qwerty', '12345', '123456', 'abc', 'xyz'];
    return (
      blockedDomains.includes(domain) ||
      blockedLocals.includes(localPart) ||
      /^([a-z0-9])\1{4,}$/.test(localPart)
    );
  };

  const set = (k: string) => (e: React.ChangeEvent<any>) =>
    setF((p) => ({ ...p, [k]: e.target.value }));

  const goSection = (id: string) => {
    setActiveSection(id);
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const runDuplicateAndExpiredChecks = async () => {
    const rawMobile = f.mobile.replace(/\D/g, '');
    const rawEmail = f.email.trim().toLowerCase();
    if (rawMobile.length < 10 && !rawEmail) {
      setPhoneAlreadyRegistered(null);
      setEmailAlreadyRegistered(null);
      setDupWarning(null);
      return;
    }
    try {
      const [dRes, eRes] = await Promise.all([
        apiCall('/leads/check-duplicate', 'POST', {
          mobile: f.mobile.trim(),
          email: rawEmail || undefined,
          studentName: f.studentName.trim(),
          classGrade: f.admissionClass,
        }).catch(() => null),
        rawMobile.length >= 10
          ? apiCall('/leads/check-expired-match', 'POST', {
              mobile: f.mobile.trim(),
              studentName: f.studentName.trim(),
              classGrade: f.admissionClass,
              admissionClass: f.admissionClass,
            }).catch(() => null)
          : Promise.resolve(null),
      ]);
      const exp =
        eRes?.expiredLead ||
        eRes?.expired_lead ||
        eRes?.match ||
        eRes?.data?.expiredLead ||
        eRes?.data?.expired_lead ||
        null;
      setExpiredMatch(exp);
      const dups = dRes?.duplicates || dRes?.matches || dRes?.data?.duplicates || dRes?.data?.matches || [];
      const matched = dRes?.phoneMatchedLead || (Array.isArray(dups) && rawMobile.length >= 10
        ? dups.find((m: any) => (m.parentPhone || '').replace(/\D/g, '').slice(-10) === rawMobile.slice(-10))
        : null);
      if ((dRes?.phoneAlreadyExists || matched) && !exp) {
        setPhoneAlreadyRegistered(matched || { leadNumber: 'LD-EXISTING', studentName: 'Registered Student' });
      } else {
        setPhoneAlreadyRegistered(null);
      }
      if (dRes?.emailAlreadyExists && dRes?.emailMatchedLead) {
        setEmailAlreadyRegistered(dRes.emailMatchedLead);
      } else if (!rawEmail) {
        setEmailAlreadyRegistered(null);
      }
      setDupWarning(Array.isArray(dups) && dups.length > 0 ? dups[0] : null);
    } catch {
      // ignore pre-check errors
    }
  };

  const resetForm = () => {
    setF((p) => ({
      ...p,
      studentName: '', admissionClass: '', fatherName: '', fatherOccupation: '',
      motherName: '', motherOccupation: '', guardianName: '', guardianMobile: '',
      mobile: '', altMobile: '', whatsapp: '', email: '', cityResident: '',
      cityPreferred: '', prevClassPct: '', sourceDetail: '', remark: '',
      contactTime: 'morning', customContactDateTime: '',
      academicYear: masterOpts.academicYears[1] || masterOpts.academicYears[0] || '2026-27',
      customAcademicYear: '',
      budget: masterOpts.feeRanges[3] || masterOpts.feeRanges[0] || '₹3L – ₹4L',
      customBudget: '',
      customBudgetMin: '',
      customBudgetMax: '',
    }));
    setSelectedStates([]);
    setStateSearch('');
    setStateDropdownOpen(false);
    setSelectedCities([]);
    setCitySearch('');
    setCityDropdownOpen(false);
    setDpdpConsent(false);
    setDupWarning(null);
    setExpiredMatch(null);
    setPhoneAlreadyRegistered(null);
    setEmailAlreadyRegistered(null);
    setPhoneFormatError(null);
    setEmailFormatError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const tenDigits = f.mobile.replace(/\D/g, '').slice(-10);
    if (tenDigits.length !== 10 || isFakeIndianMobile(tenDigits)) {
      const errMsg = 'Please enter a valid 10-digit Indian mobile number (starting with 6, 7, 8, or 9; dummy numbers are not allowed).';
      setPhoneFormatError(errMsg);
      onShowToast(errMsg, 'danger');
      return;
    }
    if (f.email.trim() && isFakeEmail(f.email.trim())) {
      const errMsg = 'Please enter a valid email address (test or placeholder emails are not allowed).';
      setEmailFormatError(errMsg);
      onShowToast(errMsg, 'danger');
      return;
    }
    if (phoneAlreadyRegistered) {
      onShowToast(
        `This mobile number is already registered! (Lead ID: ${
          phoneAlreadyRegistered.leadNumber || 'Existing'
        }${phoneAlreadyRegistered.studentName ? `, Student: "${phoneAlreadyRegistered.studentName}"` : ''}). Duplicate mobile numbers cannot be submitted.`,
        'danger'
      );
      return;
    }
    if (emailAlreadyRegistered) {
      onShowToast(
        `This email address is already registered! (Lead ID: ${
          emailAlreadyRegistered.leadNumber || 'Existing'
        }${emailAlreadyRegistered.studentName ? `, Student: "${emailAlreadyRegistered.studentName}"` : ''}). Please enter a unique email address.`,
        'danger'
      );
      return;
    }
    if (!dpdpConsent) {
      onShowToast('DPDP parent data consent checkbox is required.', 'warning');
      return;
    }

    let rawBudgetString = (f.budget === 'custom' ? f.customBudget : f.budget || '').trim();
    let customParsedBudget: ReturnType<typeof parseCustomBudgetInput> | null = null;
    if (f.budget === 'custom') {
      const parsed = parseCustomBudgetInput(f.customBudgetMin, f.customBudgetMax);
      if (parsed.valid) {
        customParsedBudget = parsed;
        rawBudgetString = parsed.label;
      }
      if (!rawBudgetString) {
        onShowToast('Please enter Min or Max custom budget (e.g. 2.4 or 240000 to 5).', 'warning');
        return;
      }
    }
    const resolvedAcademicYear =
      f.academicYear === 'custom'
        ? f.customAcademicYear.trim() || '2026-27'
        : f.academicYear.trim() || '2026-27';
    const matchedPreset = LEAD_BUDGETS.find((b) => b.value === rawBudgetString || b.label === rawBudgetString);
    let budgetMin = 200000;
    let budgetMax = 300000;
    if (customParsedBudget && customParsedBudget.valid) {
      budgetMin = customParsedBudget.budgetMin;
      budgetMax = customParsedBudget.budgetMax;
    } else if (matchedPreset && matchedPreset.value !== 'custom') {
      budgetMin = matchedPreset.min;
      budgetMax = matchedPreset.max;
    } else if (rawBudgetString) {
      const cleanNums = rawBudgetString.replace(/,/g, '');
      const rangeLakh = cleanNums.match(/(\d+(?:\.\d+)?)\s*(?:l|lac|lakh|lakhs)?\s*(?:-|to|–|—)\s*(\d+(?:\.\d+)?)\s*(?:l|lac|lakh|lakhs)?/i);
      const lakhMatch = cleanNums.match(/(\d+(?:\.\d+)?)\s*(l|lac|lakh|lakhs)/i);
      const pureNumMatch = cleanNums.match(/\d{4,8}/);
      if (rangeLakh) {
        const v1 = parseFloat(rangeLakh[1]);
        const v2 = parseFloat(rangeLakh[2]);
        budgetMin = v1 < 1000 ? Math.round(v1 * 100000) : Math.round(v1);
        budgetMax = v2 < 1000 ? Math.round(v2 * 100000) : Math.round(v2);
      } else if (lakhMatch) {
        const val = parseFloat(lakhMatch[1]) * 100000;
        budgetMin = Math.round(val * 0.9);
        budgetMax = Math.round(val * 1.1);
      } else if (pureNumMatch) {
        const val = parseInt(pureNumMatch[0], 10);
        budgetMin = Math.round(val * 0.9);
        budgetMax = Math.round(val * 1.1);
      }
    }
    if (selectedStates.length === 0 && selectedCities.length === 0) {
      onShowToast('Please select at least one preferred admission state or city.', 'danger');
      return;
    }
    const joinedStates = selectedStates.join(', ');
    const joinedCities = selectedCities.join(', ');
    const resolvedBudgetLabel = rawBudgetString
      ? formatFeeWithRupee(rawBudgetString)
      : '₹3L – ₹4L';

    setSubmitting(true);
    try {
      const res = await apiCall('/leads', 'POST', {
        studentName: f.studentName.trim(),
        academicYear: resolvedAcademicYear,
        admissionClass: f.admissionClass,
        applyingForGrade: f.admissionClass,
        fatherName: f.fatherName.trim() || undefined,
        fatherOccupation: f.fatherOccupation.trim() || undefined,
        motherName: f.motherName.trim() || undefined,
        motherOccupation: f.motherOccupation.trim() || undefined,
        guardianMobile: f.guardianMobile.trim() || undefined,
        parentName: f.fatherName.trim() || f.motherName.trim() || undefined,
        mobile: f.mobile.trim(),
        fatherPhone: f.mobile.trim(),
        alternateMobile: f.altMobile.trim() || undefined,
        whatsappNumber: f.whatsapp.trim() || undefined,
        email: f.email.trim() || undefined,
        parentEmail: f.email.trim() || undefined,
        preferredContactTime:
          f.contactTime === 'custom'
            ? f.customContactDateTime.trim() || 'Custom Date & Time'
            : f.contactTime,
        board: f.board,
        preferredBoard: f.board,
        schoolType: f.schoolType,
        city: f.cityResident.trim() || undefined,
        preferredLocation: joinedCities
          ? joinedStates
            ? `${joinedCities} (${joinedStates})`
            : joinedCities
          : joinedStates,
        state: joinedStates || joinedCities,
        budget_range: resolvedBudgetLabel,
        annualBudget: resolvedBudgetLabel,
        budgetMin,
        budgetMax,
        gender: f.studentGender,
        studentGender: f.studentGender,
        schoolGenderPref: f.schoolGenderPref,
        previousClassPercentage: f.prevClassPct.trim() || undefined,
        leadSource: f.source,
        sourceDetail: f.sourceDetail.trim() || undefined,
        initial_remark: f.remark.trim() || undefined,
        dpdpConsent,
        allowCreateNewAfterExpiry: allowCreateNewAfterExpiry || Boolean(expiredMatch),
      });
      const createdLead = res?.lead || res?.data?.lead || res?.data || {
        studentName: f.studentName.trim(),
        admissionClass: f.admissionClass,
        fatherName: f.fatherName.trim(),
        motherName: f.motherName.trim(),
        mobile: f.mobile.trim(),
        fatherPhone: f.mobile.trim(),
        alternateMobile: f.altMobile.trim(),
        email: f.email.trim(),
        annualBudget: resolvedBudgetLabel,
        budget_range: resolvedBudgetLabel,
        score: 85,
      };
      onShowToast(
        `Lead "${f.studentName}" submitted & verified! Record is now live in table.`,
        'success'
      );
      resetForm();
      onSuccess(createdLead);
      onClose();
    } catch (err: any) {
      onShowToast(err?.message || 'Lead creation failed.', 'danger');
    } finally {
      setSubmitting(false);
    }
  };

  const handleReopenExpiredMatch = async () => {
    if (!expiredMatch?.id) return;
    try {
      await apiCall(`/leads/${expiredMatch.id}/reopen`, 'POST', {
        reason: 'Reopened from new inquiry expired-match prompt',
      });
      onShowToast('Previous expired lead reopened!', 'success');
      onSuccess();
      onClose();
    } catch (err: any) {
      onShowToast(err?.message || 'Please create a new lead.', 'danger');
    }
  };

  const grid: React.CSSProperties = {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
    gap: '12px',
  };
  const secTitle: React.CSSProperties = {
    fontSize: '12.5px',
    fontWeight: 800,
    color: '#123B70',
    margin: '16px 0 8px',
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    textTransform: 'uppercase',
    letterSpacing: '0.4px',
  };
  const tabs: Array<[string, string, string]> = [
    ['sec-student', 'Student & Family', 'users'],
    ['sec-academic', 'Academic', 'graduation-cap'],
    ['sec-contact', 'Contact', 'phone'],
    ['sec-source', 'Source', 'target'],
  ];

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div
        className="modal-content"
        onClick={(e) => e.stopPropagation()}
        style={{ maxWidth: '900px', width: '96vw' }}
      >
        <div className="modal-header">
          <h3 style={{ fontSize: '16px', fontWeight: 800, color: 'var(--primary-navy)' }}>
            <CrmIcon name="plus" size={16} /> Create Student & Parent Lead
          </h3>
          <button type="button" className="btn btn-sm btn-outline" onClick={onClose}>
            <CrmIcon name="x" size={16} />
          </button>
        </div>

        <div
          style={{
            display: 'flex',
            gap: '6px',
            padding: '8px 16px',
            borderBottom: '1px solid #E2E8F0',
            overflowX: 'auto',
          }}
        >
          {tabs.map(([id, label, icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => goSection(id)}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                border: 'none',
                background: activeSection === id ? '#EFF6FF' : 'transparent',
                color: activeSection === id ? '#1D4ED8' : '#475569',
                fontWeight: 700,
                fontSize: '12px',
                padding: '6px 12px',
                borderRadius: '8px',
                cursor: 'pointer',
                whiteSpace: 'nowrap',
              }}
            >
              <CrmIcon name={icon} size={14} /> {label}
            </button>
          ))}
        </div>

        <form onSubmit={handleSubmit}>
          <div className="modal-body" style={{ maxHeight: '62vh', overflowY: 'auto' }}>
            {phoneAlreadyRegistered && (
              <div
                style={{
                  background: '#FEF2F2',
                  border: '1.5px solid #EF4444',
                  color: '#991B1B',
                  padding: '12px 14px',
                  borderRadius: '10px',
                  fontSize: '12.5px',
                  marginBottom: '14px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '10px',
                }}
              >
                <CrmIcon name="alert" size={20} />
                <div>
                  <div style={{ fontWeight: 800, fontSize: '13px' }}>
                    This Phone Number is Already Registered!
                  </div>
                  <div style={{ marginTop: '2px', lineHeight: '1.4' }}>
                    This mobile number is already registered in the database: Lead ID <strong>{phoneAlreadyRegistered.leadNumber}</strong>
                    {phoneAlreadyRegistered.studentName && <> (Student: <strong>{phoneAlreadyRegistered.studentName}</strong>)</>}
                    {phoneAlreadyRegistered.counsellor && <> — Counsellor: <strong>{phoneAlreadyRegistered.counsellor}</strong></>}.
                    <br />
                    Duplicate leads with the same mobile number cannot be submitted.
                  </div>
                </div>
              </div>
            )}
            {emailAlreadyRegistered && (
              <div
                style={{
                  background: '#FEF2F2',
                  border: '1.5px solid #EF4444',
                  color: '#991B1B',
                  padding: '12px 14px',
                  borderRadius: '10px',
                  fontSize: '12.5px',
                  marginBottom: '14px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '10px',
                }}
              >
                <CrmIcon name="alert" size={20} />
                <div>
                  <div style={{ fontWeight: 800, fontSize: '13px' }}>
                    This Email Address is Already Registered!
                  </div>
                  <div style={{ marginTop: '2px', lineHeight: '1.4' }}>
                    This email address is already registered in the database: Lead ID <strong>{emailAlreadyRegistered.leadNumber}</strong>
                    {emailAlreadyRegistered.studentName && <> (Student: <strong>{emailAlreadyRegistered.studentName}</strong>)</>}
                    {emailAlreadyRegistered.counsellor && <> — Counsellor: <strong>{emailAlreadyRegistered.counsellor}</strong></>}.
                    <br />
                    Each parent or student lead requires a unique email address.
                  </div>
                </div>
              </div>
            )}
            {dupWarning && !phoneAlreadyRegistered && (
              <div
                style={{
                  background: '#FFFBEB', border: '1px solid #F59E0B', color: '#92400E',
                  padding: '10px', borderRadius: '8px', fontSize: '12px', marginBottom: '12px',
                }}
              >
                <CrmIcon name="alert" size={16} /> Possible duplicate found:{' '}
                <strong>{dupWarning.studentName}</strong> ({dupWarning.leadNumber})
              </div>
            )}
            {expiredMatch && (
              <div
                style={{
                  background: '#EFF6FF', border: '1.5px solid #3B82F6', color: '#1E3A8A',
                  padding: '12px 14px', borderRadius: '10px', fontSize: '12.5px', marginBottom: '12px',
                  display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap',
                }}
              >
                <div>
                  <div style={{ fontWeight: 800 }}>
                    {expiredMatch.forceExpired || expiredMatch.force_expired
                      ? `This lead [${expiredMatch.leadNumber || expiredMatch.lead_id || ''}] was Force-Expired (Day 360). Please create a new lead.`
                      : `This lead was expired [${expiredMatch.leadNumber || expiredMatch.lead_id || ''}] – ${expiredMatch.daysAgo ?? expiredMatch.days_ago ?? 90} days ago. Reopen?`}
                  </div>
                  <div style={{ fontSize: '11.5px', color: '#334155', marginTop: '2px' }}>
                    Choose whether to reopen the existing lead (same ID, remarks preserved) or create a brand-new lead.
                  </div>
                </div>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  {!(expiredMatch.forceExpired || expiredMatch.force_expired) && (
                    <button type="button" className="btn btn-sm btn-primary" onClick={handleReopenExpiredMatch}>
                      Reopen (Same ID)
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-sm btn-outline"
                    onClick={() => {
                      setAllowCreateNewAfterExpiry(true);
                      setPhoneAlreadyRegistered(null);
                      setExpiredMatch(null);
                      onShowToast('Proceeding to create a new lead record.', 'warning');
                    }}
                  >
                    Create New
                  </button>
                </div>
              </div>
            )}

            {/* STUDENT & FAMILY */}
            <div id="sec-student" style={{ ...secTitle, marginTop: 0 }}>
              <CrmIcon name="users" size={14} /> Section 1 — Student & Family
            </div>
            <div style={grid}>
              <div className="form-group">
                <label className="form-label">Student Name *</label>
                <input className="form-control" required value={f.studentName} onChange={set('studentName')} onBlur={runDuplicateAndExpiredChecks} placeholder="e.g. Aarav Rawat" />
              </div>
              <div className="form-group">
                <label className="form-label">Academic Year *</label>
                <select className="form-control" value={f.academicYear} onChange={set('academicYear')}>
                  {masterOpts.academicYears.map((y) => (
                    <option key={y} value={y}>{y}</option>
                  ))}
                  <option value="custom">+ Manual Entry (Custom Year)</option>
                </select>
                {f.academicYear === 'custom' && (
                  <input
                    type="text"
                    className="form-control"
                    required
                    style={{ marginTop: '6px' }}
                    placeholder="Type academic year manually (e.g. 2029-30)"
                    value={f.customAcademicYear}
                    onChange={set('customAcademicYear')}
                  />
                )}
              </div>
              <div className="form-group">
                <label className="form-label">Class / Grade *</label>
                <select className="form-control" required value={f.admissionClass} onChange={set('admissionClass')} onBlur={runDuplicateAndExpiredChecks}>
                  <option value="">Select</option>
                  {masterOpts.classes.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </div>
              <div className="form-group">
                <label className="form-label">Father's Name</label>
                <input className="form-control" value={f.fatherName} onChange={set('fatherName')} />
              </div>
              <div className="form-group">
                <label className="form-label">Father's Occupation</label>
                <input className="form-control" value={f.fatherOccupation} onChange={set('fatherOccupation')} />
              </div>
              <div className="form-group">
                <label className="form-label">Mother's Name</label>
                <input className="form-control" value={f.motherName} onChange={set('motherName')} />
              </div>
              <div className="form-group">
                <label className="form-label">Mother's Occupation</label>
                <input className="form-control" value={f.motherOccupation} onChange={set('motherOccupation')} />
              </div>
              <div className="form-group">
                <label className="form-label">Guardian Mobile</label>
                <input className="form-control" inputMode="tel" value={f.guardianMobile} onChange={set('guardianMobile')} />
              </div>
            </div>

            {/* CONTACT */}
            <div id="sec-contact" style={secTitle}>
              <CrmIcon name="phone" size={14} /> Contact
            </div>
            <div style={grid}>
              <div className="form-group">
                <label className="form-label">
                  Mobile Primary (+91) *
                  {phoneAlreadyRegistered && (
                    <span style={{ color: '#DC2626', marginLeft: '6px', fontWeight: 700, fontSize: '11px' }}>
                      (Already Registered)
                    </span>
                  )}
                  {phoneFormatError && !phoneAlreadyRegistered && (
                    <span style={{ color: '#DC2626', marginLeft: '6px', fontWeight: 700, fontSize: '11px' }}>
                      (Invalid / Fake Number)
                    </span>
                  )}
                </label>
                <input
                  className="form-control"
                  required
                  inputMode="tel"
                  maxLength={13}
                  placeholder="Enter real 10-digit mobile number"
                  value={f.mobile}
                  onChange={(e) => {
                    set('mobile')(e);
                    const digits = e.target.value.replace(/\D/g, '');
                    if (digits.length >= 10) {
                      const ten = digits.slice(-10);
                      if (isFakeIndianMobile(ten)) {
                        setPhoneFormatError('Dummy or repeated numbers are not allowed. Please enter a valid 10-digit number.');
                        setPhoneAlreadyRegistered(null);
                        return;
                      }
                      setPhoneFormatError(null);
                      apiCall('/leads/check-duplicate', 'POST', { mobile: e.target.value })
                        .then((res) => {
                          if (res?.phoneAlreadyExists && res?.phoneMatchedLead) {
                            setPhoneAlreadyRegistered(res.phoneMatchedLead);
                          } else {
                            setPhoneAlreadyRegistered(null);
                          }
                        })
                        .catch(() => {});
                    } else {
                      setPhoneAlreadyRegistered(null);
                      setPhoneFormatError(null);
                    }
                  }}
                  onBlur={runDuplicateAndExpiredChecks}
                  style={{
                    borderColor: phoneAlreadyRegistered || phoneFormatError ? '#EF4444' : undefined,
                    backgroundColor: phoneAlreadyRegistered || phoneFormatError ? '#FEF2F2' : undefined,
                  }}
                />
                {phoneAlreadyRegistered && (
                  <div style={{ color: '#DC2626', fontSize: '11px', marginTop: '4px', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '4px' }}>
                    <CrmIcon name="alert" size={12} color="#DC2626" /> This mobile number is already registered: Lead ID {phoneAlreadyRegistered.leadNumber} ({phoneAlreadyRegistered.studentName})
                  </div>
                )}
                {phoneFormatError && !phoneAlreadyRegistered && (
                  <div style={{ color: '#DC2626', fontSize: '11px', marginTop: '4px', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '4px' }}>
                    <CrmIcon name="alert" size={12} color="#DC2626" /> {phoneFormatError}
                  </div>
                )}
              </div>
              <div className="form-group">
                <label className="form-label">Mobile Alt</label>
                <input className="form-control" inputMode="tel" value={f.altMobile} onChange={set('altMobile')} />
              </div>
              <div className="form-group">
                <label className="form-label">WhatsApp Number</label>
                <input className="form-control" inputMode="tel" placeholder="Same as primary if empty" value={f.whatsapp} onChange={set('whatsapp')} />
              </div>
              <div className="form-group">
                <label className="form-label">
                  Email *
                  {emailAlreadyRegistered && (
                    <span style={{ color: '#DC2626', marginLeft: '6px', fontWeight: 700, fontSize: '11px' }}>
                      (Already Registered)
                    </span>
                  )}
                  {emailFormatError && !emailAlreadyRegistered && (
                    <span style={{ color: '#DC2626', marginLeft: '6px', fontWeight: 700, fontSize: '11px' }}>
                      (Invalid / Fake Email)
                    </span>
                  )}
                </label>
                <input
                  className="form-control"
                  type="email"
                  required
                  placeholder="Enter real & unique email address"
                  value={f.email}
                  onChange={(e) => {
                    set('email')(e);
                    const val = e.target.value.trim().toLowerCase();
                    if (!val) {
                      setEmailAlreadyRegistered(null);
                      setEmailFormatError(null);
                      return;
                    }
                    if (val.includes('@') && val.includes('.')) {
                      if (isFakeEmail(val)) {
                        setEmailFormatError('Test or placeholder emails are not allowed. Please enter a valid email address.');
                        setEmailAlreadyRegistered(null);
                        return;
                      }
                      setEmailFormatError(null);
                      apiCall('/leads/check-duplicate', 'POST', { email: val })
                        .then((res) => {
                          if (res?.emailAlreadyExists && res?.emailMatchedLead) {
                            setEmailAlreadyRegistered(res.emailMatchedLead);
                          } else {
                            setEmailAlreadyRegistered(null);
                          }
                        })
                        .catch(() => {});
                    } else {
                      setEmailAlreadyRegistered(null);
                    }
                  }}
                  onBlur={runDuplicateAndExpiredChecks}
                  style={{
                    borderColor: emailAlreadyRegistered || emailFormatError ? '#EF4444' : undefined,
                    backgroundColor: emailAlreadyRegistered || emailFormatError ? '#FEF2F2' : undefined,
                  }}
                />
                {emailAlreadyRegistered && (
                  <div style={{ color: '#DC2626', fontSize: '11px', marginTop: '4px', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '4px' }}>
                    <CrmIcon name="alert" size={12} color="#DC2626" /> This email address is already registered: Lead ID {emailAlreadyRegistered.leadNumber} ({emailAlreadyRegistered.studentName})
                  </div>
                )}
                {emailFormatError && !emailAlreadyRegistered && (
                  <div style={{ color: '#DC2626', fontSize: '11px', marginTop: '4px', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '4px' }}>
                    <CrmIcon name="alert" size={12} color="#DC2626" /> {emailFormatError}
                  </div>
                )}
              </div>
              <div className="form-group">
                <label className="form-label">Preferred Contact Time</label>
                <select className="form-control" value={f.contactTime} onChange={set('contactTime')}>
                  {masterOpts.contactTimes.map((ct) => (
                    <option key={ct} value={ct.toLowerCase()}>{ct}</option>
                  ))}
                  <option value="custom">Custom Date &amp; Time (Manual)</option>
                </select>
                {f.contactTime === 'custom' && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', marginTop: '8px' }}>
                    <input
                      type="datetime-local"
                      className="form-control"
                      onChange={(e) => {
                        if (e.target.value) {
                          const formatted = new Date(e.target.value).toLocaleString('en-IN', {
                            day: '2-digit',
                            month: 'short',
                            year: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                            hour12: true,
                          });
                          setF((p) => ({ ...p, customContactDateTime: formatted }));
                        }
                      }}
                    />
                    <input
                      type="text"
                      className="form-control"
                      placeholder="Or type date & time manually (e.g. 25 Nov, 4:30 PM)"
                      value={f.customContactDateTime}
                      onChange={set('customContactDateTime')}
                    />
                  </div>
                )}
              </div>
              <div className="lead-state-city-grid">
              <div className="form-group" ref={statePickerRef} style={{ position: 'relative', marginBottom: 0 }}>
                <label className="form-label" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <span>Preferred Admission State(s) *</span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
                    <span style={{ fontSize: '11px', fontWeight: 700, color: '#2563EB', background: '#EFF6FF', padding: '2px 8px', borderRadius: '999px' }}>
                      {selectedStates.length} {selectedStates.length === 1 ? 'state' : 'states'}
                    </span>
                    {selectedStates.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedStates([]);
                          setSelectedCities([]);
                        }}
                        style={{ border: 'none', background: 'transparent', color: '#DC2626', fontSize: '11px', fontWeight: 700, cursor: 'pointer', padding: 0 }}
                      >
                        Clear
                      </button>
                    )}
                  </span>
                </label>
                <div
                  onClick={() => setStateDropdownOpen(true)}
                  style={{
                    minHeight: '42px',
                    padding: '6px 10px',
                    border: stateDropdownOpen ? '1.5px solid #2563EB' : '1px solid #CBD5E1',
                    borderRadius: '8px',
                    background: '#FFFFFF',
                    display: 'flex',
                    flexWrap: 'wrap',
                    alignItems: 'center',
                    gap: '6px',
                    cursor: 'text',
                    boxShadow: stateDropdownOpen ? '0 0 0 3px rgba(37, 99, 235, 0.12)' : 'none',
                  }}
                >
                  {selectedStates.map((st) => (
                    <span
                      key={st}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px',
                        padding: '4px 9px',
                        borderRadius: '6px',
                        background: '#F1F5F9',
                        border: '1px solid #CBD5E1',
                        color: '#1E293B',
                        fontSize: '12.5px',
                        fontWeight: 600,
                      }}
                    >
                      <button
                        type="button"
                        onClick={(ev) => {
                          ev.stopPropagation();
                          togglePreferredState(st);
                        }}
                        aria-label={`Remove ${st}`}
                        style={{
                          border: 'none',
                          background: 'transparent',
                          color: '#64748B',
                          cursor: 'pointer',
                          padding: 0,
                          lineHeight: 1,
                          fontSize: '14px',
                          fontWeight: 700,
                        }}
                      >
                        ×
                      </button>
                      <span>{st}</span>
                    </span>
                  ))}
                  <input
                    type="text"
                    value={stateSearch}
                    onFocus={() => setStateDropdownOpen(true)}
                    onChange={(e) => {
                      setStateSearch(e.target.value);
                      setStateDropdownOpen(true);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && stateSearch.trim()) {
                        e.preventDefault();
                        const exact = filteredStates[0] || stateSearch.trim();
                        if (!selectedStates.includes(exact)) {
                          togglePreferredState(exact);
                        }
                        setStateSearch('');
                      } else if (e.key === 'Backspace' && !stateSearch && selectedStates.length > 0) {
                        togglePreferredState(selectedStates[selectedStates.length - 1]);
                      }
                    }}
                    placeholder={selectedStates.length === 0 ? 'Search & select admission states (e.g. Uttarakhand, Delhi...)' : 'Search & add more states...'}
                    style={{
                      flex: 1,
                      minWidth: '170px',
                      border: 'none',
                      outline: 'none',
                      fontSize: '13px',
                      padding: '4px 2px',
                      background: 'transparent',
                    }}
                  />
                </div>
                {stateDropdownOpen && (
                  <div
                    style={{
                      position: 'absolute',
                      top: '100%',
                      left: 0,
                      right: 0,
                      marginTop: '4px',
                      background: '#FFFFFF',
                      border: '1px solid #CBD5E1',
                      borderRadius: '10px',
                      boxShadow: '0 10px 25px rgba(15, 23, 42, 0.14)',
                      maxHeight: '210px',
                      overflowY: 'auto',
                      zIndex: 60,
                    }}
                  >
                    {filteredStates.length === 0 ? (
                      <div style={{ padding: '10px 12px', fontSize: '12.5px', color: '#64748B', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span>No matching state found</span>
                        {stateSearch.trim() && (
                          <button
                            type="button"
                            className="btn btn-sm btn-primary"
                            onClick={() => togglePreferredState(stateSearch.trim())}
                          >
                            + Add "{stateSearch.trim()}"
                          </button>
                        )}
                      </div>
                    ) : (
                      filteredStates.map((st) => {
                        const isPicked = selectedStates.includes(st);
                        return (
                          <div
                            key={st}
                            onMouseDown={(ev) => {
                              ev.preventDefault();
                              togglePreferredState(st);
                            }}
                            style={{
                              padding: '8px 12px',
                              fontSize: '13px',
                              cursor: 'pointer',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              background: isPicked ? '#EFF6FF' : '#FFFFFF',
                              color: isPicked ? '#1D4ED8' : '#1E293B',
                              fontWeight: isPicked ? 700 : 500,
                              borderBottom: '1px solid #F1F5F9',
                            }}
                          >
                            <span>{st}</span>
                            {isPicked && <span style={{ fontSize: '12px', fontWeight: 700 }}>✓ Selected</span>}
                          </div>
                        );
                      })
                    )}
                  </div>
                )}
              </div>
              <div className="form-group" ref={cityPickerRef} style={{ position: 'relative', marginBottom: 0 }}>
                <label className="form-label" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <span>Preferred Admission City(s)</span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
                    <span style={{ fontSize: '11px', fontWeight: 700, color: '#059669', background: '#ECFDF5', padding: '2px 8px', borderRadius: '999px' }}>
                      {selectedCities.length} {selectedCities.length === 1 ? 'city' : 'cities'}
                    </span>
                    {selectedCities.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setSelectedCities([])}
                        style={{ border: 'none', background: 'transparent', color: '#DC2626', fontSize: '11px', fontWeight: 700, cursor: 'pointer', padding: 0 }}
                      >
                        Clear
                      </button>
                    )}
                  </span>
                </label>
                <div
                  onClick={() => setCityDropdownOpen(true)}
                  style={{
                    minHeight: '42px',
                    maxHeight: '128px',
                    overflowY: 'auto',
                    padding: '6px 10px',
                    border: cityDropdownOpen ? '1.5px solid #2563EB' : '1px solid #CBD5E1',
                    borderRadius: '8px',
                    background: '#FFFFFF',
                    display: 'flex',
                    flexWrap: 'wrap',
                    alignItems: 'center',
                    gap: '6px',
                    cursor: 'text',
                    boxShadow: cityDropdownOpen ? '0 0 0 3px rgba(37, 99, 235, 0.12)' : 'none',
                  }}
                >
                  {selectedCities.map((ct) => (
                    <span
                      key={ct}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px',
                        padding: '4px 9px',
                        borderRadius: '6px',
                        background: '#F1F5F9',
                        border: '1px solid #CBD5E1',
                        color: '#1E293B',
                        fontSize: '12.5px',
                        fontWeight: 600,
                      }}
                    >
                      <button
                        type="button"
                        onClick={(ev) => {
                          ev.stopPropagation();
                          togglePreferredCity(ct);
                        }}
                        aria-label={`Remove ${ct}`}
                        style={{
                          border: 'none',
                          background: 'transparent',
                          color: '#64748B',
                          cursor: 'pointer',
                          padding: 0,
                          lineHeight: 1,
                          fontSize: '14px',
                          fontWeight: 700,
                        }}
                      >
                        ×
                      </button>
                      <span>{ct}</span>
                    </span>
                  ))}
                  <input
                    type="text"
                    value={citySearch}
                    onFocus={() => setCityDropdownOpen(true)}
                    onChange={(e) => {
                      setCitySearch(e.target.value);
                      setCityDropdownOpen(true);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && citySearch.trim()) {
                        e.preventDefault();
                        const topMatch = filteredCities[0];
                        if (topMatch) {
                          togglePreferredCity(topMatch.city, topMatch.state);
                        } else {
                          togglePreferredCity(citySearch.trim());
                        }
                        setCitySearch('');
                      } else if (e.key === 'Backspace' && !citySearch && selectedCities.length > 0) {
                        togglePreferredCity(selectedCities[selectedCities.length - 1]);
                      }
                    }}
                    placeholder={
                      selectedCities.length === 0
                        ? 'Search any Indian city (e.g. Mumbai, Pune, Dehradun, Delhi...)'
                        : 'Search & add more cities...'
                    }
                    style={{
                      flex: 1,
                      minWidth: '180px',
                      border: 'none',
                      outline: 'none',
                      fontSize: '13px',
                      padding: '4px 2px',
                      background: 'transparent',
                    }}
                  />
                </div>
                {cityDropdownOpen && (
                  <div
                    style={{
                      position: 'absolute',
                      top: '100%',
                      left: 0,
                      right: 0,
                      marginTop: '4px',
                      background: '#FFFFFF',
                      border: '1px solid #CBD5E1',
                      borderRadius: '10px',
                      boxShadow: '0 10px 25px rgba(15, 23, 42, 0.14)',
                      maxHeight: '220px',
                      overflowY: 'auto',
                      zIndex: 60,
                    }}
                  >
                    {filteredCities.length === 0 ? (
                      <div style={{ padding: '10px 12px', fontSize: '12.5px', color: '#64748B', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span>No matching city found</span>
                        {citySearch.trim() && (
                          <button
                            type="button"
                            className="btn btn-sm btn-primary"
                            onClick={() => togglePreferredCity(citySearch.trim())}
                          >
                            + Add "{citySearch.trim()}"
                          </button>
                        )}
                      </div>
                    ) : (
                      filteredCities.map((item) => {
                        const isPicked = selectedCities.some(
                          (c) => c.toLowerCase() === item.city.toLowerCase()
                        );
                        return (
                          <div
                            key={`${item.city}-${item.state}`}
                            onMouseDown={(ev) => {
                              ev.preventDefault();
                              togglePreferredCity(item.city, item.state);
                            }}
                            style={{
                              padding: '8px 12px',
                              fontSize: '13px',
                              cursor: 'pointer',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              background: isPicked ? '#ECFDF5' : '#FFFFFF',
                              color: isPicked ? '#047857' : '#1E293B',
                              fontWeight: isPicked ? 700 : 500,
                              borderBottom: '1px solid #F1F5F9',
                            }}
                          >
                            <span>
                              {item.city}{' '}
                              <span style={{ fontSize: '11.5px', color: '#64748B', fontWeight: 500 }}>
                                ({item.state})
                              </span>
                            </span>
                            {isPicked && <span style={{ fontSize: '12px', fontWeight: 700 }}>✓ Selected</span>}
                          </div>
                        );
                      })
                    )}
                  </div>
                )}
              </div>
              </div>
              <div className="form-group">
                <label className="form-label">City Resident (Home City)</label>
                <input className="form-control" placeholder="e.g. Lucknow, Mumbai" value={f.cityResident} onChange={set('cityResident')} />
              </div>
            </div>

            {/* ACADEMIC */}
            <div id="sec-academic" style={secTitle}>
              <CrmIcon name="graduation-cap" size={14} /> Academic & Preferences
            </div>
            <div style={grid}>
              <div className="form-group">
                <label className="form-label">Board *</label>
                <select className="form-control" value={f.board} onChange={set('board')}>
                  {masterOpts.boards.map((b) => (
                    <option key={b} value={b}>{b}</option>
                  ))}
                </select>
              </div>
              <div className="form-group">
                <label className="form-label">School Type *</label>
                <select className="form-control" value={f.schoolType} onChange={set('schoolType')}>
                  {masterOpts.schoolTypes.map((st) => (
                    <option key={st} value={st.toLowerCase().replace(/[\s-]+/g, '_')}>{st}</option>
                  ))}
                </select>
              </div>
              <div className="form-group">
                <label className="form-label">Annual Fees / Budget (₹) *</label>
                <BudgetDropdown
                  options={masterOpts.feeRanges}
                  value={f.budget}
                  customValue="custom"
                  customLabel={f.customBudget}
                  customMin={f.customBudgetMin}
                  customMax={f.customBudgetMax}
                  onChange={(val) => {
                    setF((prev) => ({
                      ...prev,
                      budget: val,
                      customBudget: val === 'custom' ? prev.customBudget : '',
                      customBudgetMin: val === 'custom' ? prev.customBudgetMin : '',
                      customBudgetMax: val === 'custom' ? prev.customBudgetMax : '',
                    }));
                  }}
                  onApplyCustom={({ label, budgetMin: lo, budgetMax: hi }) => {
                    setF((prev) => ({
                      ...prev,
                      budget: 'custom',
                      customBudget: label,
                      customBudgetMin: String(lo),
                      customBudgetMax: String(hi),
                    }));
                  }}
                />
              </div>
              <div className="form-group">
                <label className="form-label">Student Gender</label>
                <select className="form-control" value={f.studentGender} onChange={set('studentGender')}>
                  <option value="male">Male</option>
                  <option value="female">Female</option>
                  <option value="other">Other</option>
                </select>
              </div>
              <div className="form-group">
                <label className="form-label">School Gender Preference *</label>
                <select className="form-control" value={f.schoolGenderPref} onChange={set('schoolGenderPref')}>
                  {masterOpts.genderPrefs.map((gp) => (
                    <option key={gp} value={gp.toLowerCase().includes('boys only') ? 'boys' : gp.toLowerCase().includes('girls only') ? 'girls' : gp.toLowerCase().includes('co-ed') ? 'co_ed' : gp}>
                      {gp}
                    </option>
                  ))}
                </select>
              </div>
              <div className="form-group">
                <label className="form-label">Previous Class %</label>
                <input className="form-control" inputMode="decimal" placeholder="e.g. 85" value={f.prevClassPct} onChange={set('prevClassPct')} />
              </div>
            </div>

            {/* SOURCE */}
            <div id="sec-source" style={secTitle}>
              <CrmIcon name="target" size={14} /> Source
            </div>
            <div style={grid}>
              <div className="form-group">
                <label className="form-label">Source *</label>
                <select className="form-control" value={f.source} onChange={set('source')}>
                  {masterOpts.leadSources.map((s) => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
              </div>
              <div className="form-group">
                <label className="form-label">Source Detail (Referral name / Campaign)</label>
                <input className="form-control" value={f.sourceDetail} onChange={set('sourceDetail')} />
              </div>
            </div>
            <div className="form-group" style={{ marginTop: '12px' }}>
              <label className="form-label">Initial Remark</label>
              <textarea className="form-control" rows={3} value={f.remark} onChange={set('remark')} />
            </div>

            <label
              style={{
                display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12.5px',
                marginTop: '10px', background: '#ECFDF5', border: '1px solid #A7F3D0',
                padding: '10px 12px', borderRadius: '8px', cursor: 'pointer',
              }}
            >
              <input type="checkbox" checked={dpdpConsent} onChange={(e) => setDpdpConsent(e.target.checked)} />
              <span>I confirm parent consent for data storage (DPDP) *</span>
            </label>
          </div>
          <div className="modal-footer">
            <button type="button" className="btn btn-outline" onClick={onClose}>
              Cancel
            </button>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={
                submitting ||
                !!phoneAlreadyRegistered ||
                !!emailAlreadyRegistered ||
                !!phoneFormatError ||
                !!emailFormatError
              }
              style={{
                opacity:
                  phoneAlreadyRegistered ||
                  emailAlreadyRegistered ||
                  phoneFormatError ||
                  emailFormatError
                    ? 0.6
                    : 1,
                cursor:
                  phoneAlreadyRegistered ||
                  emailAlreadyRegistered ||
                  phoneFormatError ||
                  emailFormatError
                    ? 'not-allowed'
                    : 'pointer',
                background:
                  phoneAlreadyRegistered ||
                  emailAlreadyRegistered ||
                  phoneFormatError ||
                  emailFormatError
                    ? '#DC2626'
                    : undefined,
                borderColor:
                  phoneAlreadyRegistered ||
                  emailAlreadyRegistered ||
                  phoneFormatError ||
                  emailFormatError
                    ? '#DC2626'
                    : undefined,
              }}
            >
              {phoneAlreadyRegistered
                ? 'Phone Number Already Registered (Cannot Submit)'
                : emailAlreadyRegistered
                ? 'Email Already Registered (Cannot Submit)'
                : phoneFormatError || emailFormatError
                ? 'Enter Valid Phone & Email (Cannot Submit)'
                : submitting
                ? 'Creating Lead...'
                : 'Create Lead'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
