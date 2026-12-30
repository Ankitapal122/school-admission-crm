import React, { useEffect, useMemo, useRef, useState } from 'react';
import { apiCall } from '../../lib/api';
import { parseConCallPayload } from '../../lib/conCallUtils';
import CrmIcon from '../../components/CrmIcon';
import StudentRecordView from './StudentRecordView';
import ConCallSidePanel from './ConCallSidePanel';

export type PipelineSection = 'conference-call' | 'campus-visiting' | 'admission' | 'student-record';

interface Props {
  section: PipelineSection;
  leads: any[];
  admissions: any[];
  schools: any[];
  onNavigateTab: (tab: string) => void;
  onRefresh: () => void;
  onShowToast: (msg: string, type?: 'success' | 'danger' | 'warning') => void;
}

const toIstDateKey = (dt: Date | string | null | undefined): string => {
  if (!dt) return '';
  const d = new Date(dt);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }); // YYYY-MM-DD in IST
};

const isSameIstDay = (dt: Date | string | null | undefined, ref: Date = new Date()): boolean => {
  const k = toIstDateKey(dt);
  return Boolean(k) && k === toIstDateKey(ref);
};

const getYesterdayRef = (): Date => new Date(Date.now() - 24 * 60 * 60 * 1000);

const formatIstDateTime = (dt: Date | string | null | undefined): string => {
  if (!dt) return 'Not Scheduled';
  const d = new Date(dt);
  if (Number.isNaN(d.getTime())) return 'Not Scheduled';
  const datePart = d.toLocaleDateString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  const timePart = d.toLocaleTimeString('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
  return `${datePart}, ${timePart}`;
};

const cleanPhone = (raw?: string | null) => String(raw || '').replace(/\D/g, '').slice(-10);

const extractId = (val: any): string => {
  if (!val) return '';
  if (typeof val === 'string') return val;
  if (typeof val === 'object') return String(val.id || val._id || '');
  return String(val);
};

const formatPhoneDisplay = (raw?: string | null) => {
  const digits = cleanPhone(raw);
  if (digits.length !== 10) return raw || '-';
  return `+91 ${digits.slice(0, 5)} ${digits.slice(5)}`;
};

const formatCompactLocation = (raw?: string | null): { primary: string; extraCount: number; full: string } => {
  const full = String(raw || '').trim();
  if (!full) return { primary: '', extraCount: 0, full: '' };
  const parts = full
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length <= 1) {
    return { primary: full, extraCount: 0, full };
  }
  // If last segment contains a state in parentheses like "Vaishali (Bihar)", show the state cleanly
  const stateMatch = full.match(/\(([^()]{2,30})\)\s*$/);
  const primary = stateMatch ? stateMatch[1].trim() : parts[0];
  return { primary, extraCount: parts.length - 1, full };
};

const chipStyle: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: '4px',
  fontSize: '11px',
  fontWeight: 600,
  color: '#475569',
  background: '#F8FAFC',
  border: '1px solid #E2E8F0',
  borderRadius: '6px',
  padding: '2px 7px',
  lineHeight: 1.35,
  whiteSpace: 'nowrap',
};

const thStyle: React.CSSProperties = {
  padding: '12px 14px',
  textAlign: 'left',
  fontSize: '11px',
  fontWeight: 700,
  letterSpacing: '0.04em',
  textTransform: 'uppercase',
  color: '#64748B',
  background: '#F8FAFC',
  borderTop: '1px solid #E2E8F0',
  borderBottom: '1px solid #E2E8F0',
  whiteSpace: 'nowrap',
};

const tdStyle: React.CSSProperties = {
  padding: '14px 14px',
  verticalAlign: 'middle',
  borderBottom: '1px solid #F1F5F9',
  fontSize: '13px',
  color: '#0F172A',
};

export const AdmissionPipelineView: React.FC<Props> = ({
  section,
  leads,
  admissions,
  schools,
  onNavigateTab,
  onRefresh,
  onShowToast,
}) => {
  const [tours, setTours] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [timeFilter, setTimeFilter] = useState<'today' | 'upcoming' | 'yesterday' | 'all'>('all');
  const [callCategoryFilter, setCallCategoryFilter] = useState<'all' | 'normal' | 'rescheduled'>('all');
  const [selectedDate, setSelectedDate] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'scheduled' | 'feedback' | 'pending'>('all');
  const [schoolFilter, setSchoolFilter] = useState<string>('all');
  const [visitModeFilter, setVisitModeFilter] = useState<'all' | 'offline' | 'online'>('all');
  const [recordFilter, setRecordFilter] = useState<'all' | 'concall' | 'visiting' | 'admitted'>('all');
  const [sidePanelMode, setSidePanelMode] = useState<null | 'timeline' | 'schedule'>(null);
  const [sidePanelRow, setSidePanelRow] = useState<any | null>(null);
  const [dismissedReminderIds, setDismissedReminderIds] = useState<string[]>([]);
  const [selectedStudentRecordId, setSelectedStudentRecordId] = useState<string | null>(() => {
    try {
      return new URLSearchParams(window.location.search).get('studentRecord') || null;
    } catch {
      return null;
    }
  });
  const pendingRecordIdRef = useRef<string | null>(null);

  const handleSelectStudentRecord = (id: string | null) => {
    setSelectedStudentRecordId(id);
    try {
      const url = new URL(window.location.href);
      if (id) url.searchParams.set('studentRecord', id);
      else url.searchParams.delete('studentRecord');
      window.history.pushState({ studentRecordId: id }, '', url.toString());
    } catch {}
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
    const mainEl = document.querySelector('.main-content') as HTMLElement | null;
    if (mainEl) mainEl.scrollTop = 0;
  };

  useEffect(() => {
    const onPopState = () => {
      try {
        const sid = new URLSearchParams(window.location.search).get('studentRecord') || null;
        setSelectedStudentRecordId(sid);
      } catch {
        setSelectedStudentRecordId(null);
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);
  const [page, setPage] = useState(1);
  const [rowsPerPage, setRowsPerPage] = useState(10);

  const openStudentRecordForRow = (leadId?: string | null) => {
    pendingRecordIdRef.current = leadId || null;
    setRecordFilter('all');
    setSearch('');
    handleSelectStudentRecord(leadId || null);
    onNavigateTab('pipeline:student-record');
  };

  const fetchTours = async () => {
    setLoading(true);
    try {
      const res = await apiCall('/applications/tours/upcoming', 'GET', null, { skipCache: true });
      const list = Array.isArray(res) ? res : res?.data || res?.tours || [];
      setTours(list);
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to load pipeline records.', 'danger');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchTours();
    setPage(1);
    if (section === 'student-record' && pendingRecordIdRef.current) {
      handleSelectStudentRecord(pendingRecordIdRef.current);
      pendingRecordIdRef.current = null;
    } else if (section !== 'student-record') {
      handleSelectStudentRecord(null);
    } else {
      const sid = new URLSearchParams(window.location.search).get('studentRecord');
      if (!sid) setSelectedStudentRecordId(null);
    }
  }, [section]);

  useEffect(() => {
    setPage(1);
  }, [search, timeFilter, selectedDate, visitModeFilter, rowsPerPage]);

  const leadMap = useMemo(() => {
    const m = new Map<string, any>();
    for (const l of leads || []) {
      if (l?.id) m.set(l.id, l);
    }
    return m;
  }, [leads]);

  const schoolMap = useMemo(() => {
    const m = new Map<string, any>();
    for (const s of schools || []) {
      if (s?.id) m.set(s.id, s);
    }
    return m;
  }, [schools]);

  // 1. CONFERENCE CALL RECORDS
  const conCallRows = useMemo(() => {
    const rows: any[] = [];
    const seenLeadIds = new Set<string>();
    const now = new Date();
    const todayKey = toIstDateKey(now);
    const tomorrowKey = toIstDateKey(new Date(now.getTime() + 24 * 60 * 60 * 1000));
    const yesterday = getYesterdayRef();

    for (const t of tours) {
      const isConCallTour = t.tourType === 'CONFERENCE_CALL';
      let reschedMeta: any = {};
      let reschedNote = '';
      if (t.tourType === 'RESCHEDULED') {
        if (typeof t.postTourFeedback === 'string' && t.postTourFeedback.startsWith('VISIT_JSON:')) {
          try {
            reschedMeta = JSON.parse(t.postTourFeedback.slice('VISIT_JSON:'.length)) || {};
            reschedNote = reschedMeta.notes || reschedMeta.rescheduleReason || '';
          } catch {}
        } else if (typeof t.postTourFeedback === 'string' && !t.postTourFeedback.startsWith('CONCALL_JSON:')) {
          reschedNote = t.postTourFeedback;
        }
      }
      const isReschedConCall =
        t.tourType === 'RESCHEDULED' && /con\s*call|conference/i.test(String(reschedNote || ''));
      if (!isConCallTour && !isReschedConCall) continue;
      if (String(t.status || '').toUpperCase() === 'CANCELLED') continue;
      const lead = { ...(leadMap.get(t.leadId) || {}), ...(t.lead || {}) };
      const school = { ...(schoolMap.get(t.schoolId) || {}), ...(t.school || {}) };
      const meta: any = isConCallTour ? parseConCallPayload(t.postTourFeedback) : reschedMeta;
      if (t.leadId) seenLeadIds.add(t.leadId);
      const schedDate = t.scheduledAt ? new Date(t.scheduledAt) : null;
      const dKey = toIstDateKey(t.scheduledAt);
      const isToday = dKey === todayKey;
      const isTomorrow = Boolean(t.scheduledAt) && dKey === tomorrowKey;
      const isFuture = Boolean(t.scheduledAt) && Boolean(dKey) && dKey > todayKey;
      const isYesterday = isSameIstDay(schedDate, yesterday);
      const isPast = Boolean(dKey) && dKey < todayKey;
      const hasFeedback = Boolean(meta.outcome || meta.parentFeedback || meta.schoolFeedback);
      const reschedHistory = Array.isArray(meta.rescheduleHistory) ? meta.rescheduleHistory : [];
      const latestResched = reschedHistory.length > 0 ? reschedHistory[reschedHistory.length - 1] : null;
      const isRescheduled = Boolean(
        isReschedConCall || meta.isRescheduled || reschedHistory.length > 0 || meta.rescheduleReason,
      );
      const previousScheduledAt = latestResched?.previousScheduledAt || meta.previousScheduledAt || null;
      const rescheduleReason =
        latestResched?.reason || meta.rescheduleReason || (isReschedConCall ? reschedNote : '') || '';
      const isDueNow =
        Boolean(schedDate) &&
        !hasFeedback &&
        Math.abs((schedDate as Date).getTime() - now.getTime()) <= 15 * 60 * 1000;

      rows.push({
        id: t.id,
        leadId: t.leadId,
        schoolId: t.schoolId,
        leadNumber: lead.leadNumber || lead.leadCode || '-',
        version: lead.cycleCount ? `v${lead.cycleCount}` : 'v2',
        studentName: lead.studentName || 'Student',
        classGrade: lead.applyingForGrade || lead.classGrade || '',
        board: lead.board || lead.preferredBoard || '',
        city: lead.city || lead.preferredLocation || lead.state || '',
        parentName: lead.fatherName || lead.parentName || 'Parent',
        parentPhone: lead.parentPhone || lead.whatsappNumber || '',
        schoolName: t.schoolName || school.name || '',
        scheduledAt: t.scheduledAt,
        dateKey: dKey,
        isToday,
        isTomorrow,
        isFuture,
        isYesterday,
        isPast,
        isDueNow,
        isRescheduled,
        previousScheduledAt,
        rescheduleReason,
        status: t.status || 'SCHEDULED',
        hasFeedback,
        parentFeedback: meta.parentFeedback || '',
        schoolFeedback: meta.schoolFeedback || '',
        outcome: meta.outcome || '',
      });
    }

    for (const l of leads || []) {
      if (String(l.status || '').toLowerCase() !== 'conference_call') continue;
      if (seenLeadIds.has(l.id)) continue;
      const refDt = l.updatedAt || l.createdAt || null;
      const dKey = toIstDateKey(refDt);
      rows.push({
        id: `lead-cc-${l.id}`,
        leadId: l.id,
        leadNumber: l.leadNumber || l.leadCode || '-',
        version: l.cycleCount ? `v${l.cycleCount}` : 'v2',
        studentName: l.studentName || 'Student',
        classGrade: l.applyingForGrade || l.classGrade || '',
        board: l.board || l.preferredBoard || '',
        city: l.city || l.preferredLocation || l.state || '',
        parentName: l.fatherName || l.parentName || 'Parent',
        parentPhone: l.parentPhone || l.whatsappNumber || '',
        schoolName: l.preferredSchool || l.shortlistedSchools?.[0]?.school?.name || '',
        scheduledAt: null,
        dateKey: dKey,
        isToday: dKey === todayKey,
        isTomorrow: false,
        isFuture: false,
        isYesterday: isSameIstDay(refDt, yesterday),
        isPast: Boolean(dKey) && dKey < todayKey,
        isDueNow: false,
        status: 'PENDING_SCHEDULE',
        hasFeedback: false,
        parentFeedback: '',
        schoolFeedback: '',
        outcome: '',
      });
    }

    return rows.sort((a, b) => {
      if (a.isToday !== b.isToday) return a.isToday ? -1 : 1;
      const ta = a.scheduledAt ? new Date(a.scheduledAt).getTime() : 0;
      const tb = b.scheduledAt ? new Date(b.scheduledAt).getTime() : 0;
      return tb - ta;
    });
  }, [tours, leads, leadMap, schoolMap]);

  // 2. CAMPUS VISITING RECORDS
  const visitingRows = useMemo(() => {
    const rows: any[] = [];
    const now = new Date();
    const todayKey = toIstDateKey(now);
    const tomorrowKey = toIstDateKey(new Date(now.getTime() + 24 * 60 * 60 * 1000));
    const yesterday = getYesterdayRef();

    for (const t of tours) {
      if (String(t.status || '').toUpperCase() === 'CANCELLED') continue;
      const lead = { ...(leadMap.get(t.leadId) || {}), ...(t.lead || {}) };
      const school = { ...(schoolMap.get(t.schoolId) || {}), ...(t.school || {}) };

      if (t.tourType === 'CONFERENCE_CALL') {
        const meta = parseConCallPayload(t.postTourFeedback);
        const v = meta.visit;
        if (v && (v.scheduledAt || v.status || v.parentRating)) {
          const isOffline = v.mode === 'OFFLINE_CAMPUS';
          const schedDate = v.scheduledAt ? new Date(v.scheduledAt) : null;
          const dKey = toIstDateKey(v.scheduledAt || v.updatedAt);
          rows.push({
            id: `inline-${t.id}`,
            leadId: t.leadId,
            leadNumber: lead.leadNumber || lead.leadCode || '-',
            version: lead.cycleCount ? `v${lead.cycleCount}` : 'v2',
            studentName: lead.studentName || 'Student',
            classGrade: lead.applyingForGrade || lead.classGrade || '',
            board: lead.board || lead.preferredBoard || '',
            city: lead.city || lead.preferredLocation || lead.state || '',
            parentName: lead.fatherName || lead.parentName || 'Parent',
            parentPhone: lead.parentPhone || lead.whatsappNumber || '',
            schoolName: t.schoolName || school.name || '',
            mode: isOffline ? 'OFFLINE' : 'ONLINE',
            modeLabel: isOffline ? 'Offline Campus Visit' : 'Online Visit (Zoom)',
            scheduledAt: v.scheduledAt || null,
            dateKey: dKey,
            isToday: dKey === todayKey,
            isTomorrow: Boolean(v.scheduledAt) && dKey === tomorrowKey,
            isFuture: Boolean(v.scheduledAt) && Boolean(dKey) && dKey > todayKey,
            isYesterday: isSameIstDay(schedDate, yesterday),
            isPast: Boolean(dKey) && dKey < todayKey,
            isRescheduled: Boolean((v as any).isRescheduled),
            status: v.status || 'SCHEDULED',
            parentNote: v.parentNote || v.parentRating || '',
          });
        }
        continue;
      }

      if (['ONLINE_ZOOM', 'VISIT_PHYSICAL', 'OFFLINE_CAMPUS', 'RESCHEDULED'].includes(t.tourType)) {
        let noteClean = '';
        if (typeof t.postTourFeedback === 'string' && t.postTourFeedback.startsWith('VISIT_JSON:')) {
          try {
            const parsed = JSON.parse(t.postTourFeedback.slice('VISIT_JSON:'.length)) || {};
            noteClean = parsed.notes || parsed.rescheduleReason || '';
          } catch {}
        } else if (typeof t.postTourFeedback === 'string' && !t.postTourFeedback.startsWith('CONCALL_JSON:')) {
          noteClean = t.postTourFeedback;
        }
        if (t.tourType === 'RESCHEDULED' && /con\s*call|conference/i.test(noteClean)) continue;
        const isOffline =
          t.tourType === 'VISIT_PHYSICAL' ||
          t.tourType === 'OFFLINE_CAMPUS' ||
          String(t.postTourFeedback || '').toLowerCase().includes('offline');
        const schedDate = t.scheduledAt ? new Date(t.scheduledAt) : null;
        const dKey = toIstDateKey(t.scheduledAt);
        rows.push({
          id: t.id,
          leadId: t.leadId,
          leadNumber: lead.leadNumber || lead.leadCode || '-',
          version: lead.cycleCount ? `v${lead.cycleCount}` : 'v2',
          studentName: lead.studentName || 'Student',
          classGrade: lead.applyingForGrade || lead.classGrade || '',
          board: lead.board || lead.preferredBoard || '',
          city: lead.city || lead.preferredLocation || lead.state || '',
          parentName: lead.fatherName || lead.parentName || 'Parent',
          parentPhone: lead.parentPhone || lead.whatsappNumber || '',
          schoolName: t.schoolName || school.name || '',
          mode: isOffline ? 'OFFLINE' : 'ONLINE',
          modeLabel:
            t.tourType === 'RESCHEDULED'
              ? isOffline
                ? 'Rescheduled Offline'
                : 'Rescheduled Online'
              : isOffline
              ? 'Offline Campus Visit'
              : 'Online Visit (Zoom)',
          scheduledAt: t.scheduledAt,
          dateKey: dKey,
          isToday: dKey === todayKey,
          isTomorrow: Boolean(t.scheduledAt) && dKey === tomorrowKey,
          isFuture: Boolean(t.scheduledAt) && Boolean(dKey) && dKey > todayKey,
          isYesterday: isSameIstDay(schedDate, yesterday),
          isPast: Boolean(dKey) && dKey < todayKey,
          isRescheduled: t.tourType === 'RESCHEDULED',
          status: t.status || 'SCHEDULED',
          parentNote: noteClean,
        });
      }
    }

    for (const l of leads || []) {
      if (String(l.status || '').toLowerCase() !== 'visit_registration') continue;
      if (rows.some((r) => r.leadId === l.id)) continue;
      const refDt = l.updatedAt || l.createdAt || null;
      const dKey = toIstDateKey(refDt);
      rows.push({
        id: `lead-visit-${l.id}`,
        leadId: l.id,
        leadNumber: l.leadNumber || l.leadCode || '-',
        version: l.cycleCount ? `v${l.cycleCount}` : 'v2',
        studentName: l.studentName || 'Student',
        classGrade: l.applyingForGrade || l.classGrade || '',
        board: l.board || l.preferredBoard || '',
        city: l.city || l.preferredLocation || l.state || '',
        parentName: l.fatherName || l.parentName || 'Parent',
        parentPhone: l.parentPhone || l.whatsappNumber || '',
        schoolName: l.preferredSchool || l.shortlistedSchools?.[0]?.school?.name || '',
        mode: 'OFFLINE',
        modeLabel: 'Campus Visit Interested',
        scheduledAt: null,
        dateKey: dKey,
        isToday: dKey === todayKey,
        isTomorrow: false,
        isFuture: false,
        isYesterday: isSameIstDay(refDt, yesterday),
        isPast: Boolean(dKey) && dKey < todayKey,
        isRescheduled: false,
        status: 'INTERESTED',
        parentNote: '',
      });
    }

    return rows.sort((a, b) => {
      if (a.isToday !== b.isToday) return a.isToday ? -1 : 1;
      const ta = a.scheduledAt ? new Date(a.scheduledAt).getTime() : 0;
      const tb = b.scheduledAt ? new Date(b.scheduledAt).getTime() : 0;
      return tb - ta;
    });
  }, [tours, leads, leadMap, schoolMap]);

  // 3. ADMISSION READY / CONFIRMED RECORDS
  const admissionRows = useMemo(() => {
    const rows: any[] = [];
    const seenLeadIds = new Set<string>();
    const now = new Date();
    const todayKey = toIstDateKey(now);
    const tomorrowKey = toIstDateKey(new Date(now.getTime() + 24 * 60 * 60 * 1000));
    const yesterday = getYesterdayRef();

    for (const adm of admissions || []) {
      const admLeadId = extractId(adm.leadId) || extractId(adm.lead);
      const admSchoolId = extractId(adm.schoolId) || extractId(adm.school);
      const lead = { ...(leadMap.get(admLeadId) || {}), ...(adm.lead || {}), ...(typeof adm.leadId === 'object' && adm.leadId ? adm.leadId : {}) };
      const school = { ...(schoolMap.get(admSchoolId) || {}), ...(adm.school || {}), ...(typeof adm.schoolId === 'object' && adm.schoolId ? adm.schoolId : {}) };
      if (admLeadId) seenLeadIds.add(admLeadId);
      const totalFee = Number(adm.totalFee || adm.feeAgreed || adm.agreedFee || 0);
      const paidFee = Number(adm.paidAmount || adm.feePaid || adm.paidFee || 0);
      const refDt = adm.admissionDate || adm.expectedAdmissionDate || adm.updatedAt || adm.createdAt || null;
      const dKey = toIstDateKey(refDt);
      const refDateObj = refDt ? new Date(refDt) : null;
      const isDueNow =
        Boolean(refDateObj) &&
        paidFee < totalFee &&
        Math.abs((refDateObj as Date).getTime() - now.getTime()) <= 15 * 60 * 1000;
      rows.push({
        id: adm.id,
        leadId: admLeadId,
        leadNumber: adm.applicationNumber || adm.admissionNumber || lead.leadNumber || '-',
        version: lead.cycleCount ? `v${lead.cycleCount}` : 'v2',
        studentName: adm.studentName || lead.studentName || 'Student',
        classGrade: adm.grade || lead.applyingForGrade || lead.classGrade || '',
        board: lead.board || lead.preferredBoard || '',
        city: lead.city || lead.preferredLocation || lead.state || '',
        parentName: lead.fatherName || lead.parentName || adm.parentName || 'Parent',
        parentPhone: lead.parentPhone || lead.whatsappNumber || adm.parentPhone || '',
        schoolName: adm.schoolName || school.name || '',
        stageLabel: String(adm.status || 'ADMISSION_CONFIRMED').replace(/_/g, ' '),
        source: 'ADMISSION_RECORD',
        totalFee,
        paidFee,
        balanceFee: Math.max(0, totalFee - paidFee),
        scheduledAt: refDt,
        dateKey: dKey,
        isToday: dKey === todayKey,
        isTomorrow: Boolean(refDt) && dKey === tomorrowKey,
        isFuture: Boolean(refDt) && Boolean(dKey) && dKey > todayKey,
        isYesterday: isSameIstDay(refDt, yesterday),
        isPast: Boolean(dKey) && dKey < todayKey,
        isDueNow,
      });
    }

    for (const t of tours) {
      if (t.tourType !== 'CONFERENCE_CALL') continue;
      const meta = parseConCallPayload(t.postTourFeedback);
      const confirmed =
        meta.visit?.finalDecision === 'ADMISSION_CONFIRMED' ||
        String(meta.outcome || '').toUpperCase().includes('ADMISSION');
      if (!confirmed) continue;
      if (t.leadId && seenLeadIds.has(t.leadId)) continue;
      if (t.leadId) seenLeadIds.add(t.leadId);
      const lead = { ...(leadMap.get(t.leadId) || {}), ...(t.lead || {}) };
      const school = { ...(schoolMap.get(t.schoolId) || {}), ...(t.school || {}) };
      const refDt = meta.visit?.updatedAt || t.updatedAt || t.scheduledAt || null;
      const dKey = toIstDateKey(refDt);
      rows.push({
        id: `visit-adm-${t.id}`,
        leadId: t.leadId,
        leadNumber: lead.leadNumber || lead.leadCode || '-',
        version: lead.cycleCount ? `v${lead.cycleCount}` : 'v2',
        studentName: lead.studentName || 'Student',
        classGrade: lead.applyingForGrade || lead.classGrade || '',
        board: lead.board || lead.preferredBoard || '',
        city: lead.city || lead.preferredLocation || lead.state || '',
        parentName: lead.fatherName || lead.parentName || 'Parent',
        parentPhone: lead.parentPhone || lead.whatsappNumber || '',
        schoolName: t.schoolName || school.name || '',
        stageLabel: 'Admission Confirmed',
        source: 'VISIT_CONFIRMED',
        totalFee: 0,
        paidFee: 0,
        balanceFee: 0,
        scheduledAt: refDt,
        dateKey: dKey,
        isToday: dKey === todayKey,
        isTomorrow: Boolean(refDt) && dKey === tomorrowKey,
        isFuture: Boolean(refDt) && Boolean(dKey) && dKey > todayKey,
        isYesterday: isSameIstDay(refDt, yesterday),
        isPast: Boolean(dKey) && dKey < todayKey,
        isDueNow: false,
      });
    }

    for (const l of leads || []) {
      const st = String(l.status || '').toLowerCase();
      if (st !== 'selected' && st !== 'admission_done') continue;
      if (seenLeadIds.has(l.id)) continue;
      seenLeadIds.add(l.id);
      const refDt = l.expectedAdmissionDate || l.updatedAt || l.createdAt || null;
      const dKey = toIstDateKey(refDt);
      rows.push({
        id: `lead-adm-${l.id}`,
        leadId: l.id,
        leadNumber: l.leadNumber || l.leadCode || '-',
        version: l.cycleCount ? `v${l.cycleCount}` : 'v2',
        studentName: l.studentName || 'Student',
        classGrade: l.applyingForGrade || l.classGrade || '',
        board: l.board || l.preferredBoard || '',
        city: l.city || l.preferredLocation || l.state || '',
        parentName: l.fatherName || l.parentName || 'Parent',
        parentPhone: l.parentPhone || l.whatsappNumber || '',
        schoolName: l.preferredSchool || l.shortlistedSchools?.[0]?.school?.name || '',
        stageLabel: st === 'admission_done' ? 'Admission Done' : 'Selected — Ready',
        source: 'LEAD_STAGE',
        totalFee: 0,
        paidFee: 0,
        balanceFee: 0,
        scheduledAt: refDt,
        dateKey: dKey,
        isToday: dKey === todayKey,
        isTomorrow: Boolean(refDt) && dKey === tomorrowKey,
        isFuture: Boolean(refDt) && Boolean(dKey) && dKey > todayKey,
        isYesterday: isSameIstDay(refDt, yesterday),
        isPast: Boolean(dKey) && dKey < todayKey,
        isDueNow: false,
      });
    }

    return rows.sort((a, b) => {
      const ta = a.scheduledAt ? new Date(a.scheduledAt).getTime() : 0;
      const tb = b.scheduledAt ? new Date(b.scheduledAt).getTime() : 0;
      return tb - ta;
    });
  }, [admissions, tours, leads, leadMap, schoolMap]);

  // 4. COMPLETE PER-STUDENT JOURNEY RECORDS (Con Calls, Online Visits, Offline Visits, Admissions & Fee Dates)
  const studentRecordCards = useMemo(() => {
    const byLead = new Map<string, any>();

    const ensureEntry = (leadId: string, fallbackLead: any = {}) => {
      const lead = { ...(leadMap.get(leadId) || {}), ...(fallbackLead || {}) };
      if (!byLead.has(leadId)) {
        byLead.set(leadId, {
          leadId,
          leadNumber: lead.leadNumber || lead.leadCode || '-',
          studentName: lead.studentName || 'Student',
          parentName: lead.fatherName || lead.parentName || 'Parent',
          parentPhone: lead.parentPhone || lead.whatsappNumber || '',
          email: lead.parentEmail || lead.email || '-',
          classGrade: lead.applyingForGrade || lead.classGrade || '-',
          board: lead.board || lead.preferredBoard || '-',
          budget:
            lead.annualBudget ||
            lead.budget_range ||
            lead.budgetRange ||
            lead.budget ||
            '-',
          city: lead.preferredLocation || lead.city || lead.state || '-',
          state:
            lead.preferredState ||
            lead.state ||
            (lead.remarksJson as any)?.state ||
            (() => {
              const m = String(lead.preferredLocation || lead.city || '').match(/\(([^()]{2,30})\)/);
              return m ? m[1].trim() : '-';
            })(),
          registeredOn: lead.createdAt || null,
          status: lead.status || 'new',
          conCalls: [] as any[],
          onlineVisits: [] as any[],
          offlineVisits: [] as any[],
          admissions: [] as any[],
          feePayments: [] as any[],
          lastActivityTs: lead.updatedAt ? new Date(lead.updatedAt).getTime() : 0,
        });
      }
      return byLead.get(leadId);
    };

    // Seed all leads that have tours, admissions, or pipeline status
    for (const t of tours || []) {
      if (!t.leadId) continue;
      if (String(t.status || '').toUpperCase() === 'CANCELLED') continue;
      const entry = ensureEntry(t.leadId, t.lead);
      const school = { ...(schoolMap.get(t.schoolId) || {}), ...(t.school || {}) };
      const schoolName = t.schoolName || school.name || 'Partner School';
      const ts = t.scheduledAt ? new Date(t.scheduledAt).getTime() : 0;
      if (ts > entry.lastActivityTs) entry.lastActivityTs = ts;

      if (t.tourType === 'CONFERENCE_CALL') {
        const meta: any = parseConCallPayload(t.postTourFeedback);
        entry.conCalls.push({
          id: t.id,
          schoolName,
          scheduledAt: t.scheduledAt,
          createdAt: t.createdAt || null,
          status: t.status || 'SCHEDULED',
          outcome: meta.outcome || '',
          parentFeedback: meta.parentFeedback || '',
          schoolFeedback: meta.schoolFeedback || '',
          alternativeSchoolName: meta.alternativeSchoolName || '',
          isRescheduled: Boolean(meta.isRescheduled),
          rescheduleReason: meta.rescheduleReason || '',
          rescheduleHistory: Array.isArray(meta.rescheduleHistory) ? meta.rescheduleHistory : [],
        });

        // Also capture inline Online / Offline Visit inside Con Call card
        const v = meta.visit;
        if (v && (v.scheduledAt || v.status || v.parentRating)) {
          const visitItem = {
            id: `inline-${t.id}`,
            schoolName,
            scheduledAt: v.scheduledAt || v.updatedAt || t.scheduledAt,
            status: v.status || 'SCHEDULED',
            parentRating: v.parentRating || '',
            parentNote: v.parentNote || '',
            schoolResponse: v.schoolResponse || '',
            schoolNote: v.schoolNote || '',
            finalDecision: v.finalDecision || '',
            alternativeSchoolName: v.alternativeSchoolName || '',
            isRescheduled: Boolean((v as any).isRescheduled),
            rescheduleHistory: Array.isArray(v.rescheduleHistory) ? v.rescheduleHistory : [],
          };
          if (v.mode === 'OFFLINE_CAMPUS') entry.offlineVisits.push(visitItem);
          else entry.onlineVisits.push(visitItem);

          if (v.finalDecision === 'ADMISSION_CONFIRMED') {
            entry.admissions.push({
              id: `visit-adm-${t.id}`,
              schoolName,
              admissionDate: v.updatedAt || v.scheduledAt || t.updatedAt,
              status: 'Admission Confirmed (Visit Feedback)',
              totalFee: 0,
              paidFee: 0,
            });
          }
        }
      } else if (['ONLINE_ZOOM', 'VISIT_PHYSICAL', 'OFFLINE_CAMPUS', 'RESCHEDULED'].includes(t.tourType)) {
        let vMeta: any = {};
        let noteText = '';
        if (typeof t.postTourFeedback === 'string' && t.postTourFeedback.startsWith('VISIT_JSON:')) {
          try {
            vMeta = JSON.parse(t.postTourFeedback.slice('VISIT_JSON:'.length)) || {};
            noteText = vMeta.notes || vMeta.rescheduleReason || '';
          } catch {}
        } else if (typeof t.postTourFeedback === 'string' && !t.postTourFeedback.startsWith('CONCALL_JSON:')) {
          noteText = t.postTourFeedback;
        }
        const isConCallResched =
          t.tourType === 'RESCHEDULED' && /con\s*call|conference/i.test(String(noteText || ''));
        if (isConCallResched) {
          entry.conCalls.push({
            id: t.id,
            schoolName,
            scheduledAt: t.scheduledAt,
            createdAt: t.createdAt || null,
            status: `Rescheduled (${t.status || 'SCHEDULED'})`,
            outcome: '',
            parentFeedback: noteText,
            schoolFeedback: '',
            alternativeSchoolName: '',
            isRescheduled: true,
            rescheduleReason: noteText,
            rescheduleHistory: Array.isArray(vMeta.rescheduleHistory) ? vMeta.rescheduleHistory : [],
          });
        } else {
          const isOffline =
            t.tourType === 'VISIT_PHYSICAL' ||
            t.tourType === 'OFFLINE_CAMPUS' ||
            String(noteText || '').toLowerCase().includes('offline');
          const visitItem = {
            id: t.id,
            schoolName,
            scheduledAt: t.scheduledAt,
            createdAt: t.createdAt || null,
            status:
              t.tourType === 'RESCHEDULED' || vMeta.isRescheduled
                ? `Rescheduled (${t.status || 'SCHEDULED'})`
                : t.status || 'SCHEDULED',
            parentRating: '',
            parentNote: noteText,
            schoolResponse: '',
            schoolNote: '',
            finalDecision: '',
            alternativeSchoolName: '',
            isRescheduled: t.tourType === 'RESCHEDULED' || Boolean(vMeta.isRescheduled),
            rescheduleReason: vMeta.rescheduleReason || (t.tourType === 'RESCHEDULED' ? noteText : ''),
            rescheduleHistory: Array.isArray(vMeta.rescheduleHistory) ? vMeta.rescheduleHistory : [],
          };
          if (isOffline) entry.offlineVisits.push(visitItem);
          else entry.onlineVisits.push(visitItem);
        }
      }
    }

    // Admissions & Fee Installment payment dates
    for (const adm of admissions || []) {
      const lid = extractId(adm.leadId) || extractId(adm.lead) || `adm-only-${adm.id}`;
      const admLeadFallback = {
        ...(adm.lead || {}),
        ...(typeof adm.leadId === 'object' && adm.leadId ? adm.leadId : {}),
        studentName: adm.studentName || adm.lead?.studentName || (typeof adm.leadId === 'object' ? adm.leadId?.studentName : ''),
        parentName: adm.parentName || adm.lead?.parentName || (typeof adm.leadId === 'object' ? adm.leadId?.parentId?.name : ''),
        parentPhone: adm.parentPhone || adm.lead?.parentPhone || (typeof adm.leadId === 'object' ? adm.leadId?.parentId?.mobile : ''),
      };
      const entry = ensureEntry(lid, admLeadFallback);
      const admSchoolId = extractId(adm.schoolId) || extractId(adm.school);
      const school = {
        ...(schoolMap.get(admSchoolId) || {}),
        ...(adm.school || {}),
        ...(typeof adm.schoolId === 'object' && adm.schoolId ? adm.schoolId : {}),
      };
      const schoolName = adm.schoolName || school.name || 'Partner School';
      const admDate = adm.admissionDate || adm.createdAt || adm.updatedAt;
      const ts = admDate ? new Date(admDate).getTime() : 0;
      if (ts > entry.lastActivityTs) entry.lastActivityTs = ts;

      const totalFee = Number(adm.feeAgreed || adm.totalFee || adm.agreedFee || 0);
      const paidFee = Number(adm.paidAmount || adm.feePaid || adm.paidFee || 0);

      entry.admissions.push({
        id: adm.id,
        applicationNumber: adm.applicationNumber || '',
        schoolName,
        admissionDate: admDate,
        status: String(adm.status || 'ADMISSION_CONFIRMED').replace(/_/g, ' '),
        totalFee,
        paidFee,
        balanceFee: Math.max(0, totalFee - paidFee),
      });

      const installments = Array.isArray(adm.installments) ? adm.installments : [];
      for (const ins of installments) {
        if (String(ins.status || '').toUpperCase() === 'PAID' || Number(ins.paidAmount || 0) > 0 || ins.paidAt) {
          entry.feePayments.push({
            id: ins.id || `${adm.id}-${ins.title}`,
            schoolName,
            title: ins.title || 'Fee Installment',
            amount: Number(ins.paidAmount || ins.amount || 0),
            paidDate: ins.paidAt || ins.updatedAt || adm.updatedAt,
            mode: ins.paymentMode || ins.mode || '',
            status: ins.status || 'PAID',
          });
        }
      }
      if (installments.length === 0 && paidFee > 0) {
        entry.feePayments.push({
          id: `paid-${adm.id}`,
          schoolName,
          title: 'Admission Fee Paid',
          amount: paidFee,
          paidDate: adm.updatedAt || adm.createdAt,
          mode: adm.paymentMode || '',
          status: 'PAID',
        });
      }
    }

    // Include all leads in studentRecordCards so Student Record matches Admission Seeker count & shows everyone cleanly
    for (const l of leads || []) {
      ensureEntry(l.id, l);
    }

    const list = Array.from(byLead.values());
    for (const item of list) {
      item.conCalls.sort((a: any, b: any) => new Date(a.scheduledAt || 0).getTime() - new Date(b.scheduledAt || 0).getTime());
      item.onlineVisits.sort((a: any, b: any) => new Date(a.scheduledAt || 0).getTime() - new Date(b.scheduledAt || 0).getTime());
      item.offlineVisits.sort((a: any, b: any) => new Date(a.scheduledAt || 0).getTime() - new Date(b.scheduledAt || 0).getTime());
      item.admissions.sort((a: any, b: any) => new Date(a.admissionDate || 0).getTime() - new Date(b.admissionDate || 0).getTime());
      item.feePayments.sort((a: any, b: any) => new Date(a.paidDate || 0).getTime() - new Date(b.paidDate || 0).getTime());
    }
    return list.sort((a, b) => b.lastActivityTs - a.lastActivityTs);
  }, [tours, admissions, leads, leadMap, schoolMap]);

  const filteredStudentRecords = useMemo(() => {
    const query = search.trim().toLowerCase();
    return studentRecordCards.filter((r) => {
      if (recordFilter === 'concall' && r.conCalls.length === 0) return false;
      if (recordFilter === 'visiting' && r.onlineVisits.length === 0 && r.offlineVisits.length === 0) return false;
      if (recordFilter === 'admitted' && r.admissions.length === 0 && r.feePayments.length === 0) return false;
      if (!query) return true;
      const schoolsStr = [
        ...r.conCalls.map((c: any) => c.schoolName),
        ...r.onlineVisits.map((v: any) => v.schoolName),
        ...r.offlineVisits.map((v: any) => v.schoolName),
        ...r.admissions.map((a: any) => a.schoolName),
      ]
        .join(' ')
        .toLowerCase();
      return (
        String(r.studentName).toLowerCase().includes(query) ||
        String(r.parentName).toLowerCase().includes(query) ||
        String(r.parentPhone).toLowerCase().includes(query) ||
        String(r.leadNumber).toLowerCase().includes(query) ||
        schoolsStr.includes(query)
      );
    });
  }, [studentRecordCards, recordFilter, search]);

  const q = search.trim().toLowerCase();

  const activeRows = useMemo(() => {
    const base =
      section === 'conference-call'
        ? conCallRows
        : section === 'campus-visiting'
        ? visitingRows
        : admissionRows;

    return base.filter((r) => {
      if (selectedDate) {
        if (r.dateKey !== selectedDate) return false;
      } else {
        if (timeFilter === 'today' && !r.isToday) return false;
        if (timeFilter === 'upcoming' && !r.isFuture) return false;
        if (timeFilter === 'yesterday') {
          if (section === 'conference-call') {
            if (!r.isPast && !r.isYesterday) return false;
          } else if (!r.isYesterday) {
            return false;
          }
        }
      }
      if (section === 'conference-call') {
        if (callCategoryFilter === 'normal' && r.isRescheduled) return false;
        if (callCategoryFilter === 'rescheduled' && !r.isRescheduled) return false;
        if (statusFilter === 'feedback' && !r.hasFeedback) return false;
        if (statusFilter === 'scheduled' && (!r.scheduledAt || r.hasFeedback)) return false;
        if (statusFilter === 'pending' && Boolean(r.scheduledAt)) return false;
        if (schoolFilter !== 'all' && String(r.schoolName || '') !== schoolFilter) return false;
      }
      if (section === 'campus-visiting') {
        if (visitModeFilter === 'offline' && r.mode !== 'OFFLINE') return false;
        if (visitModeFilter === 'online' && r.mode !== 'ONLINE') return false;
      }
      if (!q) return true;
      return (
        String(r.studentName).toLowerCase().includes(q) ||
        String(r.parentName).toLowerCase().includes(q) ||
        String(r.parentPhone).toLowerCase().includes(q) ||
        String(r.schoolName).toLowerCase().includes(q) ||
        String(r.leadNumber).toLowerCase().includes(q)
      );
    });
  }, [section, conCallRows, visitingRows, admissionRows, timeFilter, callCategoryFilter, selectedDate, statusFilter, schoolFilter, visitModeFilter, q]);

  const totalPages = Math.max(1, Math.ceil(activeRows.length / rowsPerPage));
  const safePage = Math.min(page, totalPages);
  const startIdx = (safePage - 1) * rowsPerPage;
  const pagedRows = activeRows.slice(startIdx, startIdx + rowsPerPage);

  const normalConCallRows = conCallRows.filter((r) => !r.isRescheduled);
  const rescheduledConCallRows = conCallRows.filter((r) => r.isRescheduled);
  const normalConCallCount = normalConCallRows.length;
  const rescheduledConCallCount = rescheduledConCallRows.length;
  const categoryConCallBase =
    callCategoryFilter === 'normal'
      ? normalConCallRows
      : callCategoryFilter === 'rescheduled'
      ? rescheduledConCallRows
      : conCallRows;
  const todayConCallCount = categoryConCallBase.filter((r) => r.isToday).length;
  const upcomingConCallRows = categoryConCallBase.filter((r) => r.isFuture);
  const upcomingConCallCount = upcomingConCallRows.length;
  const pastConCallCount = categoryConCallBase.filter((r) => r.isPast || r.isYesterday).length;
  const totalTodayAllConCalls = conCallRows.filter((r) => r.isToday).length;
  const totalFutureAllConCalls = conCallRows.filter((r) => r.isFuture).length;
  const dueNowConCall =
    section === 'conference-call'
      ? conCallRows.find((r) => r.isDueNow && !dismissedReminderIds.includes(r.id)) || null
      : null;
  const conCallSchools = useMemo(() => {
    const set = new Set<string>();
    conCallRows.forEach((r) => {
      if (r.schoolName) set.add(r.schoolName);
    });
    return Array.from(set).sort();
  }, [conCallRows]);
  const nextUpcomingPreview = upcomingConCallRows.length > 0
    ? (() => {
        const sorted = [...upcomingConCallRows].sort(
          (a, b) => new Date(a.scheduledAt || 0).getTime() - new Date(b.scheduledAt || 0).getTime(),
        );
        const first = sorted[0];
        const dStr = first.scheduledAt
          ? new Date(first.scheduledAt).toLocaleDateString('en-IN', {
              timeZone: 'Asia/Kolkata',
              day: '2-digit',
              month: 'short',
            })
          : '';
        return `${first.studentName} on ${dStr}`;
      })()
    : '';
  const todayVisitRows = visitingRows.filter((r) => r.isToday);
  const yesterdayVisitRows = visitingRows.filter((r) => r.isYesterday);
  const upcomingVisitRows = visitingRows.filter((r) => r.isFuture);
  const todayVisitCount = todayVisitRows.length;
  const yesterdayVisitCount = yesterdayVisitRows.length;
  const upcomingVisitCount = upcomingVisitRows.length;
  const todayVisitOnline = todayVisitRows.filter((r) => r.mode === 'ONLINE').length;
  const todayVisitOffline = todayVisitRows.filter((r) => r.mode === 'OFFLINE').length;
  const yestVisitOnline = yesterdayVisitRows.filter((r) => r.mode === 'ONLINE').length;
  const yestVisitOffline = yesterdayVisitRows.filter((r) => r.mode === 'OFFLINE').length;
  const upVisitOnline = upcomingVisitRows.filter((r) => r.mode === 'ONLINE').length;
  const upVisitOffline = upcomingVisitRows.filter((r) => r.mode === 'OFFLINE').length;
  const visitTimeScopedBase = selectedDate
    ? visitingRows.filter((r) => r.dateKey === selectedDate)
    : timeFilter === 'today'
      ? todayVisitRows
      : timeFilter === 'yesterday'
        ? yesterdayVisitRows
        : timeFilter === 'upcoming'
          ? upcomingVisitRows
          : visitingRows;
  const offlineVisitCount = visitTimeScopedBase.filter((r) => r.mode === 'OFFLINE').length;
  const onlineVisitCount = visitTimeScopedBase.filter((r) => r.mode === 'ONLINE').length;
  const totalOnlineVisits = visitingRows.filter((r) => r.mode === 'ONLINE').length;
  const totalOfflineVisits = visitingRows.filter((r) => r.mode === 'OFFLINE').length;
  const todayAdmCount = admissionRows.filter((r) => r.isToday).length;
  const yesterdayAdmCount = admissionRows.filter((r) => r.isYesterday).length;
  const upcomingAdmCount = admissionRows.filter((r) => r.isFuture).length;
  const dueNowAdmission =
    section === 'admission'
      ? admissionRows.find((r) => (r.isDueNow || (r.isToday && r.paidFee <= 0)) && !dismissedReminderIds.includes(r.id)) || null
      : null;

  const handleExportConCallCsv = () => {
    const headers = ['Lead ID', 'Student Name', 'Class', 'Parent Name', 'Phone', 'Assigned School', 'Scheduled Date & Time', 'Status', 'Feedback'];
    const lines = [
      headers.join(','),
      ...activeRows.map((r) =>
        [
          r.leadNumber,
          r.studentName,
          r.classGrade,
          r.parentName,
          r.parentPhone,
          r.schoolName,
          formatIstDateTime(r.scheduledAt),
          r.hasFeedback ? 'Feedback Saved' : r.scheduledAt ? 'Scheduled' : 'Pending',
          r.parentFeedback || '',
        ]
          .map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`)
          .join(','),
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `BoardingEdu_ConferenceCalls_${toIstDateKey(new Date())}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const sectionMeta = {
    'conference-call': {
      crumb: 'Conference Call',
      title: 'Admission Pipeline — Conference Call',
      subtitle: "Track today's scheduled parent-school conference calls and follow-up discussions",
      icon: 'phone' as const,
      color: '#0D9488',
    },
    'campus-visiting': {
      crumb: 'Campus Visiting',
      title: 'Admission Pipeline — Campus Visiting',
      subtitle: 'All parents who confirmed Campus Visiting (Offline Campus Visits & Online Zoom Tours)',
      icon: 'building' as const,
      color: '#2563EB',
    },
    admission: {
      crumb: 'Admission',
      title: 'Admission Pipeline — Admission',
      subtitle: 'All parents & students who confirmed admission and are ready for fee enrollment',
      icon: 'user-check' as const,
      color: '#15803D',
    },
    'student-record': {
      crumb: 'Student Record',
      title: 'Admission Pipeline — Student Record',
      subtitle: 'Complete per-student history: Conference Calls, Online & Offline School Visits, School Switches, Admission Date & Fee Payment Dates',
      icon: 'file-text' as const,
      color: '#1D4ED8',
    },
  }[section];

  const kpiCards =
    section === 'conference-call'
      ? [
          {
            label: 'All Scheduled (Normal)',
            value: normalConCallCount,
            sub: 'Regular planned calls',
            pill: '',
            icon: 'phone' as const,
            bg: '#F0FDFA',
            border: '#CCFBF1',
            titleColor: '#0F766E',
            valColor: '#134E4A',
            onClick: () => {
              setCallCategoryFilter('normal');
              setTimeFilter('all');
              setSelectedDate('');
            },
          },
          {
            label: 'Rescheduled Calls',
            value: rescheduledConCallCount,
            sub: 'Moved to future / new slots',
            pill: '',
            icon: 'refresh' as const,
            bg: '#FFFBEB',
            border: '#FDE68A',
            titleColor: '#B45309',
            valColor: '#92400E',
            onClick: () => {
              setCallCategoryFilter('rescheduled');
              setTimeFilter('all');
              setSelectedDate('');
            },
          },
          {
            label: "Today's Active",
            value: totalTodayAllConCalls,
            sub: totalTodayAllConCalls === 0 ? 'No calls today' : 'Calls scheduled for today',
            pill: '',
            icon: 'calendar' as const,
            bg: '#EFF6FF',
            border: '#DBEAFE',
            titleColor: '#1D4ED8',
            valColor: '#1E3A8A',
            onClick: () => {
              setTimeFilter('today');
              setSelectedDate('');
            },
          },
          {
            label: 'Future Scheduled',
            value: totalFutureAllConCalls,
            sub: totalFutureAllConCalls === 0 ? 'No upcoming calls' : 'Upcoming dates & beyond',
            pill: nextUpcomingPreview,
            icon: 'clock' as const,
            bg: '#F5F3FF',
            border: '#DDD6FE',
            titleColor: '#6D28D9',
            valColor: '#4C1D95',
            onClick: () => {
              setTimeFilter('upcoming');
              setSelectedDate('');
            },
          },
        ]
      : section === 'campus-visiting'
      ? [
          {
            label: "Today's Visits",
            value: todayVisitCount,
            sub: `${todayVisitOnline} Online • ${todayVisitOffline} Offline`,
            pill: '',
            icon: 'calendar' as const,
            bg: '#EFF6FF',
            border: '#DBEAFE',
            titleColor: '#1D4ED8',
            valColor: '#1E3A8A',
            onClick: () => {
              setTimeFilter('today');
              setSelectedDate('');
            },
          },
          {
            label: "Yesterday's Visits",
            value: yesterdayVisitCount,
            sub: `${yestVisitOnline} Online • ${yestVisitOffline} Offline`,
            pill: '',
            icon: 'clock' as const,
            bg: '#F8FAFC',
            border: '#E2E8F0',
            titleColor: '#334155',
            valColor: '#0F172A',
            onClick: () => {
              setTimeFilter('yesterday');
              setSelectedDate('');
            },
          },
          {
            label: 'Upcoming & Future',
            value: upcomingVisitCount,
            sub: `${upVisitOnline} Online • ${upVisitOffline} Offline`,
            pill: '',
            icon: 'video' as const,
            bg: '#F5F3FF',
            border: '#DDD6FE',
            titleColor: '#6D28D9',
            valColor: '#4C1D95',
            onClick: () => {
              setTimeFilter('upcoming');
              setSelectedDate('');
            },
          },
          {
            label: 'Total Visiting Parents',
            value: visitingRows.length,
            sub: `${totalOnlineVisits} Online • ${totalOfflineVisits} Offline`,
            pill: '',
            icon: 'bar-chart' as const,
            bg: '#FFFBEB',
            border: '#FDE68A',
            titleColor: '#B45309',
            valColor: '#78350F',
            onClick: () => {
              setTimeFilter('all');
              setSelectedDate('');
            },
          },
        ]
      : [
          {
            label: "Today's Admissions",
            value: todayAdmCount,
            sub: todayAdmCount === 0 ? 'No admissions scheduled today' : `${todayAdmCount} ready / processing today`,
            pill: '',
            icon: 'user-check' as const,
            bg: '#F0FDF4',
            border: '#DCFCE7',
            titleColor: '#15803D',
            valColor: '#14532D',
            onClick: () => {
              setTimeFilter('today');
              setSelectedDate('');
            },
          },
          {
            label: 'Upcoming & Future',
            value: upcomingAdmCount,
            sub: upcomingAdmCount === 0 ? 'No future admissions set' : 'Scheduled tomorrow & beyond',
            pill: '',
            icon: 'calendar' as const,
            bg: '#F5F3FF',
            border: '#DDD6FE',
            titleColor: '#6D28D9',
            valColor: '#4C1D95',
            onClick: () => {
              setTimeFilter('upcoming');
              setSelectedDate('');
            },
          },
          {
            label: 'Ready for Fee Entry',
            value: admissionRows.filter((r) => r.paidFee <= 0).length,
            sub: 'Awaiting 1st installment entry',
            pill: '',
            icon: 'rupee' as const,
            bg: '#FFFBEB',
            border: '#FEF3C7',
            titleColor: '#B45309',
            valColor: '#78350F',
            onClick: () => {
              setTimeFilter('all');
              setSelectedDate('');
            },
          },
          {
            label: 'Total Enrolled',
            value: admissionRows.length,
            sub: `${admissionRows.filter((r) => r.paidFee > 0).length} fees recorded • Confirmed`,
            pill: '',
            icon: 'check-circle' as const,
            bg: '#F8FAFC',
            border: '#E2E8F0',
            titleColor: '#334155',
            valColor: '#0F172A',
            onClick: () => {
              setTimeFilter('all');
              setSelectedDate('');
            },
          },
        ];

  if (section === 'student-record') {
    return (
      <StudentRecordView
        records={filteredStudentRecords}
        loading={loading}
        search={search}
        onSearchChange={setSearch}
        recordFilter={recordFilter}
        onFilterChange={setRecordFilter}
        selectedId={selectedStudentRecordId}
        onSelectId={handleSelectStudentRecord}
        onNavigateTab={onNavigateTab}
        onRefresh={() => {
          fetchTours();
          onRefresh();
          onShowToast('Student records refreshed!', 'success');
        }}
      />
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
      {/* Top Pipeline Switcher (Exact Image 2 pill bar) */}
      <div
        className="admissions-subtabs-bar"
        style={{
          marginBottom: 0,
          background: '#FFFFFF',
          border: '1px solid #E2E8F0',
          borderRadius: '10px',
          padding: '4px',
          width: 'fit-content',
          maxWidth: '100%',
        }}
      >
        <button
          type="button"
          className={`btn btn-sm ${section === 'conference-call' ? 'btn-primary' : ''}`}
          style={
            section === 'conference-call'
              ? { borderRadius: '7px', fontWeight: 700 }
              : {
                  background: 'transparent',
                  border: 'none',
                  color: '#475569',
                  fontWeight: 600,
                  borderRadius: '7px',
                }
          }
          onClick={() => onNavigateTab('pipeline:conference-call')}
        >
          <CrmIcon name="phone" size={14} color={section === 'conference-call' ? '#FFFFFF' : '#475569'} />
          <span>Conference Call ({conCallRows.length})</span>
        </button>
        <button
          type="button"
          className={`btn btn-sm ${section === 'campus-visiting' ? 'btn-primary' : ''}`}
          style={
            section === 'campus-visiting'
              ? { borderRadius: '7px', fontWeight: 700 }
              : {
                  background: 'transparent',
                  border: 'none',
                  color: '#475569',
                  fontWeight: 600,
                  borderRadius: '7px',
                }
          }
          onClick={() => onNavigateTab('pipeline:campus-visiting')}
        >
          <CrmIcon name="building" size={14} color={section === 'campus-visiting' ? '#FFFFFF' : '#475569'} />
          <span>Campus Visiting ({visitingRows.length})</span>
        </button>
        <button
          type="button"
          className={`btn btn-sm ${section === 'admission' ? 'btn-primary' : ''}`}
          style={
            section === 'admission'
              ? { borderRadius: '7px', fontWeight: 700 }
              : {
                  background: 'transparent',
                  border: 'none',
                  color: '#475569',
                  fontWeight: 600,
                  borderRadius: '7px',
                }
          }
          onClick={() => onNavigateTab('pipeline:admission')}
        >
          <CrmIcon name="user-check" size={14} color={section === 'admission' ? '#FFFFFF' : '#475569'} />
          <span>Admission ({admissionRows.length})</span>
        </button>
        <button
          type="button"
          className="btn btn-sm"
          style={{
            background: 'transparent',
            border: 'none',
            color: '#475569',
            fontWeight: 600,
            borderRadius: '7px',
          }}
          onClick={() => onNavigateTab('pipeline:student-record')}
        >
          <CrmIcon name="file-text" size={14} color="#475569" />
          <span>Student Record ({studentRecordCards.length})</span>
        </button>
      </div>

      {/* Main White Card */}
      <div
        className="card"
        style={{
          padding: 0,
          overflow: 'hidden',
          borderRadius: '14px',
          border: '1px solid #E2E8F0',
          boxShadow: '0 2px 10px rgba(15, 23, 42, 0.04)',
        }}
      >
        {/* Top Section (Breadcrumb, Title, KPI Cards, Filter Bar) */}
        <div style={{ padding: '20px 22px 16px' }}>
          {/* Breadcrumb */}
          <div style={{ fontSize: '12px', color: '#64748B', marginBottom: '6px', fontWeight: 500 }}>
            Admission Pipeline <span style={{ margin: '0 5px', color: '#94A3B8' }}>/</span>
            <span style={{ color: '#0F172A', fontWeight: 700 }}>{sectionMeta.crumb}</span>
          </div>

          {/* Header Row */}
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'flex-start',
              flexWrap: 'wrap',
              gap: '12px',
              marginBottom: '18px',
            }}
          >
            <div>
              <h2
                style={{
                  margin: 0,
                  fontSize: '19px',
                  fontWeight: 800,
                  color: '#0F172A',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                }}
              >
                <CrmIcon name={sectionMeta.icon} size={20} color={sectionMeta.color} />
                {sectionMeta.title}
              </h2>
              <p style={{ margin: '4px 0 0 0', fontSize: '12.5px', color: '#64748B' }}>
                {sectionMeta.subtitle}
              </p>
            </div>

            <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-sm btn-outline"
                onClick={() => {
                  fetchTours();
                  onRefresh();
                  onShowToast('Admission Pipeline refreshed!', 'success');
                }}
              >
                <CrmIcon name="refresh" size={14} /> Refresh
              </button>
              {section === 'conference-call' && (
                <button
                  type="button"
                  className="btn btn-sm btn-outline"
                  onClick={handleExportConCallCsv}
                >
                  <CrmIcon name="download" size={14} /> Export CSV
                </button>
              )}
              {section === 'conference-call' ? (
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  onClick={() => {
                    setSidePanelRow(null);
                    setSidePanelMode('schedule');
                  }}
                >
                  + Schedule Conference Call
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  onClick={() =>
                    onNavigateTab(section === 'admission' ? 'fee-installments' : 'school-visits')
                  }
                >
                  <CrmIcon name={section === 'admission' ? 'rupee' : 'calendar'} size={14} />
                  {section === 'admission' ? 'Open Fee & Installments' : 'Schedule / Manage Visits'}
                </button>
              )}
            </div>
          </div>

          {/* Live CALL REMINDER • DUE NOW Banner (Exact Image 2 & 3) */}
          {dueNowConCall && (
            <div
              style={{
                background: '#FFFBEB',
                border: '1px solid #FDE68A',
                borderRadius: '12px',
                padding: '12px 16px',
                marginBottom: '16px',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: '10px',
                boxShadow: '0 4px 14px rgba(217, 119, 6, 0.12)',
              }}
            >
              <div>
                <div style={{ fontSize: '11px', fontWeight: 800, color: '#B45309', letterSpacing: '0.04em', textTransform: 'uppercase' }}>
                  Call Reminder • Due Now
                </div>
                <div style={{ fontSize: '13.5px', fontWeight: 800, color: '#0F172A', marginTop: '2px' }}>
                  Conference Call with {dueNowConCall.parentName} (Parent of {dueNowConCall.studentName} - {dueNowConCall.leadNumber})
                </div>
                <div style={{ fontSize: '12px', color: '#475569', marginTop: '2px' }}>
                  Scheduled for {formatIstDateTime(dueNowConCall.scheduledAt)} • {dueNowConCall.schoolName || 'Partner School'}
                </div>
              </div>
              <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                {cleanPhone(dueNowConCall.parentPhone) && (
                  <a
                    href={`tel:+91${cleanPhone(dueNowConCall.parentPhone)}`}
                    className="btn btn-sm"
                    style={{ background: '#16A34A', color: '#FFFFFF', border: 'none', fontWeight: 700, textDecoration: 'none' }}
                  >
                    Start Call
                  </a>
                )}
                <button
                  type="button"
                  className="btn btn-sm btn-outline"
                  style={{ background: '#FFFFFF', fontWeight: 700 }}
                  onClick={() => {
                    setSidePanelRow(dueNowConCall);
                    setSidePanelMode('schedule');
                  }}
                >
                  Reschedule
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-outline"
                  style={{ background: '#FFFFFF', fontWeight: 600 }}
                  onClick={() => setDismissedReminderIds((prev) => [...prev, dueNowConCall.id])}
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}

          {/* Live ADMISSION REMINDER • TODAY Banner */}
          {dueNowAdmission && (
            <div
              style={{
                background: '#F0FDF4',
                border: '1px solid #BBF7D0',
                borderRadius: '12px',
                padding: '12px 16px',
                marginBottom: '16px',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: '10px',
                boxShadow: '0 4px 14px rgba(22, 163, 74, 0.1)',
              }}
            >
              <div>
                <div style={{ fontSize: '11px', fontWeight: 800, color: '#15803D', letterSpacing: '0.04em', textTransform: 'uppercase' }}>
                  Admission Scheduled Today • Action Required
                </div>
                <div style={{ fontSize: '13.5px', fontWeight: 800, color: '#0F172A', marginTop: '2px' }}>
                  {dueNowAdmission.studentName} ({dueNowAdmission.leadNumber}) — {dueNowAdmission.schoolName || 'Partner School'}
                </div>
                <div style={{ fontSize: '12px', color: '#475569', marginTop: '2px' }}>
                  Parent: {dueNowAdmission.parentName} • {formatIstDateTime(dueNowAdmission.scheduledAt)}
                </div>
              </div>
              <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  style={{ fontWeight: 700 }}
                  onClick={() => onNavigateTab('fee-installments')}
                >
                  Collect Fees
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-outline"
                  style={{ background: '#FFFFFF', fontWeight: 700 }}
                  onClick={() => openStudentRecordForRow(dueNowAdmission.leadId)}
                >
                  Student Record
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-outline"
                  style={{ background: '#FFFFFF', fontWeight: 600 }}
                  onClick={() => setDismissedReminderIds((prev) => [...prev, dueNowAdmission.id])}
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}

          {/* 4 KPI Cards */}
          <style>{`
            .cc-kpi-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; margin-bottom: 18px; }
            .cc-desktop-table { display: block; }
            .cc-mobile-cards { display: none; }
            @media (max-width: 768px) {
              .cc-kpi-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; margin-bottom: 14px; }
              .cc-desktop-table { display: none !important; }
              .cc-mobile-cards { display: flex !important; flex-direction: column; gap: 12px; padding: 0 14px 14px; }
            }
          `}</style>
          <div className="cc-kpi-grid">
            {kpiCards.map((k) => (
              <div
                key={k.label}
                onClick={(k as any).onClick}
                style={{
                  background: k.bg,
                  border: `1px solid ${k.border}`,
                  borderRadius: '12px',
                  padding: '13px 15px',
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  cursor: (k as any).onClick ? 'pointer' : 'default',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: '12px', fontWeight: 700, color: k.titleColor }}>{k.label}</span>
                  <CrmIcon name={k.icon} size={16} color={k.titleColor} />
                </div>
                <div style={{ fontSize: '26px', fontWeight: 800, color: k.valColor, margin: '8px 0 4px', lineHeight: 1 }}>
                  {k.value}
                </div>
                <div style={{ fontSize: '11.5px', color: '#64748B', fontWeight: 500 }}>{k.sub}</div>
                {(k as any).pill && (
                  <span
                    style={{
                      display: 'inline-block',
                      marginTop: '6px',
                      width: 'fit-content',
                      fontSize: '11px',
                      fontWeight: 700,
                      background: '#EDE9FE',
                      color: '#5B21B6',
                      padding: '2px 8px',
                      borderRadius: '6px',
                    }}
                  >
                    {(k as any).pill}
                  </span>
                )}
              </div>
            ))}
          </div>

          {/* Conference Call Category Switcher: Normal vs Rescheduled (Exact Image 1 & 2) */}
          {section === 'conference-call' && (
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center', marginBottom: '12px' }}>
              {(
                [
                  { id: 'all', label: `All Calls (${conCallRows.length})`, activeBg: '#1E3A8A', activeColor: '#FFFFFF', border: '#BFDBFE' },
                  { id: 'normal', label: `Normal / Regular (${normalConCallCount})`, activeBg: '#0F766E', activeColor: '#FFFFFF', border: '#99F6E4' },
                  { id: 'rescheduled', label: `Rescheduled Calls (${rescheduledConCallCount})`, activeBg: '#D97706', activeColor: '#FFFFFF', border: '#FDE68A' },
                ] as const
              ).map((cat) => {
                const isAct = callCategoryFilter === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => {
                      setCallCategoryFilter(cat.id);
                      setSelectedDate('');
                    }}
                    style={{
                      border: `1px solid ${isAct ? cat.activeBg : cat.border}`,
                      borderRadius: '999px',
                      padding: '6px 14px',
                      fontSize: '12px',
                      fontWeight: 700,
                      cursor: 'pointer',
                      background: isAct ? cat.activeBg : cat.id === 'rescheduled' ? '#FFFBEB' : '#FFFFFF',
                      color: isAct ? cat.activeColor : cat.id === 'rescheduled' ? '#B45309' : '#334155',
                      boxShadow: isAct ? '0 2px 6px rgba(15, 23, 42, 0.12)' : 'none',
                    }}
                  >
                    {cat.label}
                  </button>
                );
              })}
            </div>
          )}

          {/* Segmented Filter Bar + Search */}
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: '10px',
            }}
          >
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
              <div
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  background: '#F1F5F9',
                  padding: '4px',
                  borderRadius: '10px',
                  border: '1px solid #E2E8F0',
                }}
              >
                {(
                  section === 'conference-call'
                    ? ([
                        { id: 'today', label: `Today (${todayConCallCount})` },
                        { id: 'upcoming', label: `Upcoming & Future (${upcomingConCallCount})` },
                        { id: 'yesterday', label: `Yesterday / Past (${pastConCallCount})` },
                        { id: 'all', label: `All History (${categoryConCallBase.length})` },
                      ] as const)
                    : section === 'campus-visiting'
                    ? ([
                        { id: 'today', label: `Today (${todayVisitCount})` },
                        { id: 'yesterday', label: `Yesterday (${yesterdayVisitCount})` },
                        { id: 'upcoming', label: `Upcoming & Future (${upcomingVisitCount})` },
                        { id: 'all', label: `All History (${visitingRows.length})` },
                      ] as const)
                    : ([
                        { id: 'today', label: `Today (${todayAdmCount})` },
                        { id: 'yesterday', label: `Yesterday (${yesterdayAdmCount})` },
                        { id: 'upcoming', label: `Upcoming & Future (${upcomingAdmCount})` },
                        { id: 'all', label: `All History (${admissionRows.length})` },
                      ] as const)
                ).map((f) => {
                  const active = !selectedDate && timeFilter === f.id;
                  return (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => {
                        setSelectedDate('');
                        setTimeFilter(f.id);
                      }}
                      style={{
                        border: 'none',
                        borderRadius: '7px',
                        padding: '6px 12px',
                        fontSize: '12px',
                        fontWeight: active ? 700 : 600,
                        cursor: 'pointer',
                        background: active ? '#2563EB' : 'transparent',
                        color: active ? '#FFFFFF' : '#475569',
                        boxShadow: active ? '0 1px 3px rgba(37,99,235,0.25)' : 'none',
                      }}
                    >
                      {f.label}
                    </button>
                  );
                })}
              </div>

              {/* Filter by specific Date */}
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                <input
                  type="date"
                  className="form-control"
                  title="Filter records by specific date"
                  value={selectedDate}
                  onChange={(e) => setSelectedDate(e.target.value)}
                  style={{ height: '36px', fontSize: '12px', width: '145px', padding: '4px 8px' }}
                />
                {selectedDate && (
                  <button
                    type="button"
                    className="btn btn-sm btn-outline"
                    style={{ height: '36px', padding: '0 8px', fontSize: '12px' }}
                    onClick={() => setSelectedDate('')}
                    title="Clear date filter"
                  >
                    ×
                  </button>
                )}
              </div>

              {section === 'conference-call' && (
                <>
                  <select
                    className="form-control"
                    style={{ height: '36px', fontSize: '12px', width: '135px', padding: '4px 8px' }}
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value as any)}
                  >
                    <option value="all">All Statuses</option>
                    <option value="scheduled">Scheduled</option>
                    <option value="feedback">Feedback Saved</option>
                    <option value="pending">Schedule Pending</option>
                  </select>
                  {conCallSchools.length > 0 && (
                    <select
                      className="form-control"
                      style={{ height: '36px', fontSize: '12px', width: '155px', padding: '4px 8px' }}
                      value={schoolFilter}
                      onChange={(e) => setSchoolFilter(e.target.value)}
                    >
                      <option value="all">All Schools</option>
                      {conCallSchools.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  )}
                </>
              )}

              {section === 'campus-visiting' && (
                <div
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px',
                    background: '#F1F5F9',
                    padding: '4px',
                    borderRadius: '10px',
                    border: '1px solid #E2E8F0',
                  }}
                >
                  {(
                    [
                      { id: 'all', label: `All Modes (${visitTimeScopedBase.length})` },
                      { id: 'offline', label: `Offline (${offlineVisitCount})` },
                      { id: 'online', label: `Online (${onlineVisitCount})` },
                    ] as const
                  ).map((m) => {
                    const active = visitModeFilter === m.id;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setVisitModeFilter(m.id)}
                        style={{
                          border: 'none',
                          borderRadius: '7px',
                          padding: '6px 11px',
                          fontSize: '12px',
                          fontWeight: active ? 700 : 600,
                          cursor: 'pointer',
                          background: active ? '#FFFFFF' : 'transparent',
                          color: active ? '#0F172A' : '#475569',
                          boxShadow: active ? '0 1px 3px rgba(15,23,42,0.08)' : 'none',
                        }}
                      >
                        {m.label}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Search Input with Icon + Filter Button */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', maxWidth: '100%' }}>
              <div style={{ position: 'relative', width: '280px', maxWidth: '100%' }}>
                <span
                  style={{
                    position: 'absolute',
                    left: '11px',
                    top: '50%',
                    transform: 'translateY(-50%)',
                    display: 'inline-flex',
                    pointerEvents: 'none',
                  }}
                >
                  <CrmIcon name="search" size={14} color="#94A3B8" />
                </span>
                <input
                  type="text"
                  className="form-control"
                  style={{ width: '100%', paddingLeft: '32px', fontSize: '12.5px', height: '36px' }}
                  placeholder="Search student, parent, school, phone..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
              <button
                type="button"
                title="Reset filters"
                onClick={() => {
                  setSearch('');
                  setSelectedDate('');
                  setTimeFilter('all');
                  setCallCategoryFilter('all');
                  setStatusFilter('all');
                  setSchoolFilter('all');
                  setVisitModeFilter('all');
                }}
                style={{
                  width: '36px',
                  height: '36px',
                  borderRadius: '8px',
                  border: '1px solid #E2E8F0',
                  background: '#FFFFFF',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: 'pointer',
                  flexShrink: 0,
                }}
              >
                <CrmIcon name="filter" size={15} color="#475569" />
              </button>
            </div>
          </div>
        </div>

        {/* Table + Optional Right Side Panel (Exact Image 2 & Image 4) */}
        <style>{`
          .cc-split-grid { display: grid; grid-template-columns: minmax(0, 1fr) 340px; gap: 16px; align-items: start; padding: 0 18px 18px; }
          @media (max-width: 920px) { .cc-split-grid { grid-template-columns: 1fr; } }
        `}</style>
        <div className={section === 'conference-call' && sidePanelMode ? 'cc-split-grid' : undefined}>
          <div style={{ minWidth: 0 }}>
        {/* Table Body */}
        {loading ? (
          <div style={{ textAlign: 'center', padding: '40px', color: '#64748B', fontSize: '13px' }}>
            Loading pipeline records...
          </div>
        ) : pagedRows.length === 0 ? (
          <div style={{ padding: '24px 22px 28px' }}>
            <div
              style={{
                textAlign: 'center',
                padding: '32px',
                background: '#F8FAFC',
                borderRadius: '10px',
                border: '1px dashed #CBD5E1',
                color: '#64748B',
                fontSize: '13px',
              }}
            >
              No records found for this filter.
            </div>
          </div>
        ) : (
          <>
          {/* Mobile Card List View (Exact Image 2 for <= 768px) */}
          {section === 'conference-call' && (
            <div className="cc-mobile-cards">
              {pagedRows.map((row) => {
                const phone = cleanPhone(row.parentPhone);
                const reschedLabel = row.isRescheduled
                  ? row.isFuture
                    ? 'RESCHEDULED TO FUTURE'
                    : row.isToday
                      ? 'RESCHEDULED TO TODAY'
                      : 'RESCHEDULED'
                  : row.hasFeedback
                    ? 'FEEDBACK SAVED'
                    : 'NORMAL (REGULAR)';
                return (
                  <div
                    key={`mob-${row.id}`}
                    style={{
                      background: row.isRescheduled ? '#FFFDF5' : '#FFFFFF',
                      border: `1px solid ${row.isRescheduled ? '#FDE68A' : '#E2E8F0'}`,
                      borderRadius: '12px',
                      padding: '14px',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '8px',
                      boxShadow: '0 2px 6px rgba(15,23,42,0.04)',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                      <span style={{ fontSize: '12px', fontWeight: 800, color: '#475569' }}>{row.leadNumber}</span>
                      <span
                        style={{
                          fontSize: '10.5px',
                          fontWeight: 800,
                          padding: '3px 9px',
                          borderRadius: '999px',
                          background: row.isRescheduled ? '#FEF3C7' : row.hasFeedback ? '#DCFCE7' : '#EFF6FF',
                          color: row.isRescheduled ? '#B45309' : row.hasFeedback ? '#166534' : '#1D4ED8',
                        }}
                      >
                        {reschedLabel}
                      </span>
                    </div>

                    <div style={{ fontSize: '14px', fontWeight: 800, color: '#0F172A' }}>
                      {row.studentName}
                      {(row.classGrade || row.board) && (
                        <span style={{ fontWeight: 500, color: '#475569', fontSize: '12.5px' }}>
                          {' '}• {[row.classGrade, row.board].filter(Boolean).join(' • ')}
                        </span>
                      )}
                    </div>

                    <div style={{ fontSize: '12.5px', color: '#334155', display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <CrmIcon name="users" size={13} color="#64748B" />
                      <span>
                        <strong>{row.parentName}</strong> • {formatPhoneDisplay(row.parentPhone)}
                      </span>
                    </div>

                    {row.schoolName && (
                      <div style={{ fontSize: '12.5px', color: '#1D4ED8', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <CrmIcon name="building" size={13} color="#2563EB" />
                        <span>{row.schoolName}</span>
                      </div>
                    )}

                    <div style={{ fontSize: '12.5px', color: '#0F172A', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <CrmIcon name="clock" size={13} color={row.isRescheduled ? '#D97706' : '#2563EB'} />
                      <span>
                        {row.isRescheduled ? 'New Time: ' : ''}
                        {formatIstDateTime(row.scheduledAt)}
                        {row.isTomorrow ? ' (Tomorrow)' : row.isToday ? ' (Today)' : ''}
                      </span>
                    </div>

                    {row.isRescheduled && row.previousScheduledAt && (
                      <div style={{ fontSize: '11.5px', color: '#64748B', textDecoration: 'line-through' }}>
                        Was: {formatIstDateTime(row.previousScheduledAt)}
                      </div>
                    )}

                    {(row.rescheduleReason || row.parentFeedback) && (
                      <div style={{ fontSize: '11.5px', color: '#475569', background: '#F8FAFC', padding: '6px 8px', borderRadius: '6px' }}>
                        {row.rescheduleReason ? `Reason: ${row.rescheduleReason}` : row.parentFeedback}
                      </div>
                    )}

                    <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginTop: '4px' }}>
                      {phone && (
                        <a
                          href={`tel:+91${phone}`}
                          className="btn btn-sm"
                          style={{ flex: 1, minWidth: '90px', justifyContent: 'center', background: '#16A34A', color: '#FFFFFF', border: 'none', fontWeight: 700, textDecoration: 'none', fontSize: '11.5px' }}
                        >
                          Start Call
                        </a>
                      )}
                      <button
                        type="button"
                        className="btn btn-sm btn-outline"
                        style={{ flex: 1, minWidth: '95px', justifyContent: 'center', fontWeight: 700, fontSize: '11.5px', background: '#FFFFFF' }}
                        onClick={() => {
                          setSidePanelRow(row);
                          setSidePanelMode('timeline');
                        }}
                      >
                        View History
                      </button>
                      {phone && (
                        <a
                          href={`https://wa.me/91${phone}`}
                          target="_blank"
                          rel="noreferrer"
                          className="btn btn-sm btn-outline"
                          style={{ flex: 1, minWidth: '95px', justifyContent: 'center', fontWeight: 700, fontSize: '11.5px', color: '#15803D', borderColor: '#BBF7D0', background: '#F0FDF4', textDecoration: 'none' }}
                        >
                          Message Parent
                        </a>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          {/* Campus Visiting Mobile Card List View (Exact Image 3 for <= 768px) */}
          {section === 'campus-visiting' && (
            <div className="cc-mobile-cards">
              {pagedRows.map((row) => {
                const phone = cleanPhone(row.parentPhone);
                const isOffline = row.mode === 'OFFLINE';
                const isCompleted = String(row.status || '').toUpperCase() === 'COMPLETED';
                return (
                  <div
                    key={`mob-vis-${row.id}`}
                    style={{
                      background: '#FFFFFF',
                      border: '1px solid #E2E8F0',
                      borderRadius: '12px',
                      padding: '14px',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '8px',
                      boxShadow: '0 2px 6px rgba(15,23,42,0.04)',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                      <span style={{ fontSize: '12px', fontWeight: 800, color: '#475569' }}>{row.leadNumber}</span>
                      <span
                        style={{
                          fontSize: '10.5px',
                          fontWeight: 800,
                          padding: '3px 9px',
                          borderRadius: '999px',
                          background: isOffline ? '#FEF3C7' : '#DBEAFE',
                          color: isOffline ? '#B45309' : '#1D4ED8',
                        }}
                      >
                        {isOffline ? 'OFFLINE CAMPUS VISIT' : 'ONLINE VISIT (ZOOM)'}
                      </span>
                    </div>

                    <div style={{ fontSize: '14px', fontWeight: 800, color: '#0F172A' }}>
                      {row.studentName}
                      {(row.classGrade || row.board) && (
                        <span style={{ fontWeight: 500, color: '#475569', fontSize: '12.5px' }}>
                          {' '}• {[row.classGrade, row.board].filter(Boolean).join(' • ')}
                        </span>
                      )}
                    </div>

                    <div style={{ fontSize: '12.5px', color: '#334155', display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <CrmIcon name="users" size={13} color="#64748B" />
                      <span>
                        <strong>{row.parentName}</strong> • {formatPhoneDisplay(row.parentPhone)}
                      </span>
                    </div>

                    {row.schoolName && (
                      <div style={{ fontSize: '12.5px', color: '#1D4ED8', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <CrmIcon name="building" size={13} color="#2563EB" />
                        <span>{row.schoolName}</span>
                      </div>
                    )}

                    <div style={{ fontSize: '12.5px', color: '#0F172A', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <CrmIcon name="calendar" size={13} color={isOffline ? '#D97706' : '#2563EB'} />
                      <span>
                        {formatIstDateTime(row.scheduledAt)}
                        {row.isToday ? ' (Today)' : row.isTomorrow ? ' (Tomorrow)' : row.isYesterday ? ' (Yesterday)' : ''}
                      </span>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      <span
                        style={{
                          fontSize: '10.5px',
                          fontWeight: 800,
                          padding: '3px 8px',
                          borderRadius: '6px',
                          background: isCompleted ? '#DCFCE7' : '#FEF3C7',
                          color: isCompleted ? '#166534' : '#92400E',
                        }}
                      >
                        {String(row.status || 'SCHEDULED').replace(/_/g, ' ')}
                      </span>
                      {row.parentNote && (
                        <span style={{ fontSize: '11.5px', color: '#475569' }}>{row.parentNote}</span>
                      )}
                    </div>

                    <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginTop: '4px' }}>
                      {phone && (
                        <a
                          href={`tel:+91${phone}`}
                          className="btn btn-sm btn-outline"
                          style={{ flex: 1, minWidth: '80px', justifyContent: 'center', fontWeight: 700, fontSize: '11.5px', textDecoration: 'none', color: '#0F172A' }}
                        >
                          Call
                        </a>
                      )}
                      {phone && (
                        <a
                          href={`https://wa.me/91${phone}`}
                          target="_blank"
                          rel="noreferrer"
                          className="btn btn-sm btn-outline"
                          style={{ flex: 1, minWidth: '85px', justifyContent: 'center', fontWeight: 700, fontSize: '11.5px', color: '#15803D', borderColor: '#BBF7D0', background: '#F0FDF4', textDecoration: 'none' }}
                        >
                          WhatsApp
                        </a>
                      )}
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        style={{ flex: 1, minWidth: '90px', justifyContent: 'center', fontWeight: 700, fontSize: '11.5px' }}
                        onClick={() => openStudentRecordForRow(row.leadId)}
                      >
                        Open Visit
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-outline"
                        style={{ flex: 1, minWidth: '85px', justifyContent: 'center', fontWeight: 700, fontSize: '11.5px' }}
                        onClick={() => onNavigateTab('school-visits')}
                      >
                        Reschedule
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          {/* Admission Mobile Card List View (Exact Image 2 for <= 768px) */}
          {section === 'admission' && (
            <div className="cc-mobile-cards">
              {pagedRows.map((row) => {
                const phone = cleanPhone(row.parentPhone);
                const isPaid = row.paidFee > 0;
                return (
                  <div
                    key={`mob-adm-${row.id}`}
                    style={{
                      background: '#FFFFFF',
                      border: '1px solid #E2E8F0',
                      borderRadius: '12px',
                      padding: '14px',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '8px',
                      boxShadow: '0 2px 6px rgba(15,23,42,0.04)',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                      <span style={{ fontSize: '12px', fontWeight: 800, color: '#475569' }}>
                        {row.leadNumber} ({row.version})
                      </span>
                      <span
                        style={{
                          fontSize: '10.5px',
                          fontWeight: 800,
                          padding: '3px 9px',
                          borderRadius: '999px',
                          background: row.isFuture ? '#EDE9FE' : isPaid ? '#DCFCE7' : '#FEF3C7',
                          color: row.isFuture ? '#5B21B6' : isPaid ? '#166534' : '#B45309',
                        }}
                      >
                        {row.isFuture ? 'UPCOMING ADMISSION' : row.stageLabel}
                      </span>
                    </div>

                    <div style={{ fontSize: '14px', fontWeight: 800, color: '#0F172A' }}>
                      {row.studentName}
                      {(row.classGrade || row.board) && (
                        <span style={{ fontWeight: 500, color: '#475569', fontSize: '12.5px' }}>
                          {' '}• {[row.classGrade, row.board].filter(Boolean).join(' • ')}
                        </span>
                      )}
                    </div>

                    <div style={{ fontSize: '12.5px', color: '#334155', display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <CrmIcon name="users" size={13} color="#64748B" />
                      <span>
                        <strong>{row.parentName}</strong> • {formatPhoneDisplay(row.parentPhone)}
                      </span>
                    </div>

                    {row.schoolName && (
                      <div style={{ fontSize: '12.5px', color: '#1D4ED8', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <CrmIcon name="building" size={13} color="#2563EB" />
                        <span>{row.schoolName}</span>
                      </div>
                    )}

                    <div style={{ fontSize: '12.5px', color: '#0F172A', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <CrmIcon name="calendar" size={13} color="#16A34A" />
                      <span>
                        {formatIstDateTime(row.scheduledAt)}
                        {row.isToday ? ' (Today)' : row.isTomorrow ? ' (Tomorrow)' : row.isFuture ? ' (Future)' : row.isYesterday ? ' (Yesterday)' : ''}
                      </span>
                    </div>

                    <div style={{ fontSize: '12px', background: '#F8FAFC', padding: '7px 10px', borderRadius: '8px', border: '1px solid #E2E8F0', display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '6px' }}>
                      {row.totalFee > 0 ? (
                        <>
                          <span style={{ fontWeight: 800, color: '#15803D' }}>Paid: ₹{row.paidFee.toLocaleString('en-IN')}</span>
                          <span style={{ fontWeight: 700, color: '#334155' }}>Total: ₹{row.totalFee.toLocaleString('en-IN')}</span>
                        </>
                      ) : (
                        <span style={{ fontWeight: 700, color: '#B45309' }}>Pending Fee Entry</span>
                      )}
                    </div>

                    <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginTop: '4px' }}>
                      {phone && (
                        <a
                          href={`https://wa.me/91${phone}`}
                          target="_blank"
                          rel="noreferrer"
                          className="btn btn-sm"
                          style={{ flex: 1, minWidth: '90px', justifyContent: 'center', background: '#16A34A', color: '#FFFFFF', border: 'none', fontWeight: 700, fontSize: '11.5px', textDecoration: 'none' }}
                        >
                          WhatsApp
                        </a>
                      )}
                      <button
                        type="button"
                        className="btn btn-sm btn-outline"
                        style={{ flex: 1, minWidth: '90px', justifyContent: 'center', fontWeight: 700, fontSize: '11.5px', background: '#FFFFFF' }}
                        onClick={() => onNavigateTab('fee-installments')}
                      >
                        Collect Fees
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        style={{ flex: 1, minWidth: '95px', justifyContent: 'center', fontWeight: 700, fontSize: '11.5px' }}
                        onClick={() => openStudentRecordForRow(row.leadId)}
                      >
                        Student Record
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          <div className="table-responsive cc-desktop-table" style={{ width: '100%', overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: '880px' }}>
              <thead>
                <tr>
                  <th style={thStyle}>Lead ID</th>
                  <th style={thStyle}>Student &amp; Class</th>
                  <th style={thStyle}>Parent Contact</th>
                  <th style={thStyle}>Assigned School</th>
                  <th style={thStyle}>
                    {section === 'conference-call'
                      ? 'Con Call Date & Time'
                      : section === 'campus-visiting'
                      ? 'Visit Mode & Time'
                      : 'Fee Summary'}
                  </th>
                  <th style={thStyle}>
                    {section === 'conference-call' ? 'Status / Feedback' : 'Status'}
                  </th>
                  <th style={{ ...thStyle, textAlign: 'right', paddingRight: '20px' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {pagedRows.map((row) => {
                  const phone = cleanPhone(row.parentPhone);
                  return (
                    <tr key={row.id} style={{ background: '#FFFFFF' }}>
                      {/* Lead ID */}
                      <td style={tdStyle}>
                        <div style={{ fontWeight: 700, color: '#0F172A', fontSize: '13px' }}>{row.leadNumber}</div>
                        <span
                          style={{
                            display: 'inline-block',
                            marginTop: '4px',
                            fontSize: '10.5px',
                            fontWeight: 700,
                            color: '#64748B',
                            background: '#F1F5F9',
                            padding: '1px 7px',
                            borderRadius: '999px',
                          }}
                        >
                          {row.version}
                        </span>
                      </td>

                      {/* Student & Class */}
                      <td style={{ ...tdStyle, maxWidth: '240px' }}>
                        <div style={{ fontWeight: 700, color: '#0F172A', marginBottom: '3px' }}>{row.studentName}</div>
                        {(row.classGrade || row.board) && (
                          <div style={{ fontSize: '12px', color: '#64748B', marginBottom: '5px', lineHeight: 1.35 }}>
                            {[row.classGrade, row.board].filter(Boolean).join(' • ')}
                          </div>
                        )}
                        {(() => {
                          const loc = formatCompactLocation(row.city);
                          if (!loc.primary) return null;
                          return (
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px' }} title={loc.full}>
                              <span style={chipStyle}>
                                <CrmIcon name="map-pin" size={11} color="#64748B" />
                                {loc.primary}
                              </span>
                              {loc.extraCount > 0 && (
                                <span style={chipStyle}>+{loc.extraCount} cities</span>
                              )}
                            </div>
                          );
                        })()}
                      </td>

                      {/* Parent Contact */}
                      <td style={{ ...tdStyle, whiteSpace: 'nowrap' }}>
                        <div style={{ fontWeight: 700, color: '#0F172A', marginBottom: '4px' }}>{row.parentName}</div>
                        <div
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '5px',
                            fontSize: '12px',
                            color: '#64748B',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          <CrmIcon name="phone" size={12} color="#94A3B8" />
                          <span>{formatPhoneDisplay(row.parentPhone)}</span>
                        </div>
                      </td>

                      {/* Assigned School */}
                      <td style={tdStyle}>
                        {row.schoolName ? (
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontWeight: 600, color: '#1D4ED8' }}>
                            <CrmIcon name="building" size={14} color="#2563EB" />
                            <span>{row.schoolName}</span>
                          </div>
                        ) : (
                          <div>
                            <button
                              type="button"
                              onClick={() => onNavigateTab('school-visits')}
                              style={{
                                border: '1px dashed #CBD5E1',
                                background: '#FFFFFF',
                                color: '#334155',
                                fontSize: '11.5px',
                                fontWeight: 600,
                                padding: '4px 10px',
                                borderRadius: '7px',
                                cursor: 'pointer',
                              }}
                            >
                              + Assign School
                            </button>
                            <div style={{ fontSize: '11px', color: '#94A3B8', marginTop: '4px' }}>To Be Assigned</div>
                          </div>
                        )}
                      </td>

                      {/* Date & Time OR Fee Summary */}
                      <td style={tdStyle}>
                        {section === 'admission' ? (
                          <div>
                            {row.totalFee > 0 ? (
                              <div>
                                <div style={{ fontWeight: 700, color: '#15803D', fontSize: '12.5px' }}>
                                  Paid: ₹{row.paidFee.toLocaleString('en-IN')}
                                </div>
                                <div style={{ fontSize: '11.5px', color: '#64748B', marginTop: '2px' }}>
                                  Total: ₹{row.totalFee.toLocaleString('en-IN')}
                                </div>
                              </div>
                            ) : (
                              <span style={{ fontSize: '12px', color: '#B45309', fontWeight: 600 }}>
                                Pending Fee Entry
                              </span>
                            )}
                            {row.scheduledAt && (
                              <div style={{ fontSize: '11px', color: '#475569', marginTop: '4px', display: 'flex', alignItems: 'center', gap: '5px', flexWrap: 'wrap' }}>
                                <span>{formatIstDateTime(row.scheduledAt)}</span>
                                {(row.isToday || row.isTomorrow || row.isFuture || row.isYesterday) && (
                                  <span
                                    style={{
                                      fontSize: '9.5px',
                                      fontWeight: 800,
                                      padding: '1px 6px',
                                      borderRadius: '999px',
                                      background: row.isToday ? '#DCFCE7' : row.isFuture ? '#EDE9FE' : '#F1F5F9',
                                      color: row.isToday ? '#166534' : row.isFuture ? '#5B21B6' : '#475569',
                                    }}
                                  >
                                    {row.isToday ? 'TODAY' : row.isTomorrow ? 'TOMORROW' : row.isFuture ? 'FUTURE' : 'YESTERDAY'}
                                  </span>
                                )}
                              </div>
                            )}
                          </div>
                        ) : (
                          <div>
                            {section === 'campus-visiting' && (
                              <span
                                style={{
                                  display: 'inline-block',
                                  marginBottom: '5px',
                                  fontSize: '10.5px',
                                  fontWeight: 700,
                                  padding: '2px 8px',
                                  borderRadius: '999px',
                                  background: row.mode === 'OFFLINE' ? '#FEF3C7' : '#DBEAFE',
                                  color: row.mode === 'OFFLINE' ? '#92400E' : '#1E40AF',
                                }}
                              >
                                {row.modeLabel}
                              </span>
                            )}
                            <div
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: '6px',
                                fontWeight: 700,
                                color: '#0F172A',
                                fontSize: '12.5px',
                              }}
                            >
                              <CrmIcon name="calendar" size={13} color={row.scheduledAt ? '#2563EB' : '#D97706'} />
                              <span>{formatIstDateTime(row.scheduledAt)}</span>
                            </div>
                            {row.isDueNow ? (
                              <span
                                style={{
                                  display: 'inline-block',
                                  marginTop: '4px',
                                  fontSize: '10px',
                                  fontWeight: 800,
                                  background: '#FEF3C7',
                                  color: '#B45309',
                                  padding: '2px 7px',
                                  borderRadius: '999px',
                                }}
                              >
                                LIVE / DUE NOW
                              </span>
                            ) : row.isToday ? (
                              <span
                                style={{
                                  display: 'inline-block',
                                  marginTop: '4px',
                                  fontSize: '10px',
                                  fontWeight: 800,
                                  background: '#DCFCE7',
                                  color: '#166534',
                                  padding: '2px 7px',
                                  borderRadius: '999px',
                                }}
                              >
                                TODAY
                              </span>
                            ) : row.isTomorrow ? (
                              <span
                                style={{
                                  display: 'inline-block',
                                  marginTop: '4px',
                                  fontSize: '10px',
                                  fontWeight: 800,
                                  background: '#FEF3C7',
                                  color: '#92400E',
                                  padding: '2px 7px',
                                  borderRadius: '999px',
                                }}
                              >
                                TOMORROW / UPCOMING
                              </span>
                            ) : row.isFuture ? (
                              <span
                                style={{
                                  display: 'inline-block',
                                  marginTop: '4px',
                                  fontSize: '10px',
                                  fontWeight: 800,
                                  background: '#EDE9FE',
                                  color: '#5B21B6',
                                  padding: '2px 7px',
                                  borderRadius: '999px',
                                }}
                              >
                                FUTURE
                              </span>
                            ) : row.isYesterday ? (
                              <span
                                style={{
                                  display: 'inline-block',
                                  marginTop: '4px',
                                  fontSize: '10px',
                                  fontWeight: 800,
                                  background: '#F1F5F9',
                                  color: '#475569',
                                  padding: '2px 7px',
                                  borderRadius: '999px',
                                }}
                              >
                                YESTERDAY
                              </span>
                            ) : row.isPast && row.scheduledAt ? (
                              <span
                                style={{
                                  display: 'inline-block',
                                  marginTop: '4px',
                                  fontSize: '10px',
                                  fontWeight: 800,
                                  background: '#F1F5F9',
                                  color: '#64748B',
                                  padding: '2px 7px',
                                  borderRadius: '999px',
                                }}
                              >
                                PAST
                              </span>
                            ) : !row.scheduledAt ? (
                              <button
                                type="button"
                                onClick={() => {
                                  if (section === 'conference-call') {
                                    setSidePanelRow(row);
                                    setSidePanelMode('schedule');
                                  } else {
                                    onNavigateTab('school-visits');
                                  }
                                }}
                                style={{
                                  marginTop: '4px',
                                  border: 'none',
                                  background: 'transparent',
                                  color: '#2563EB',
                                  fontSize: '11.5px',
                                  fontWeight: 700,
                                  padding: 0,
                                  cursor: 'pointer',
                                }}
                              >
                                + Schedule {section === 'conference-call' ? 'Call' : 'Visit'}
                              </button>
                            ) : null}
                            {row.isRescheduled && row.previousScheduledAt && (
                              <div style={{ fontSize: '11px', color: '#94A3B8', textDecoration: 'line-through', marginTop: '4px' }}>
                                Was: {formatIstDateTime(row.previousScheduledAt)}
                              </div>
                            )}
                          </div>
                        )}
                      </td>

                      {/* Status / Feedback */}
                      <td style={{ ...tdStyle, maxWidth: '210px' }}>
                        {section === 'conference-call' ? (
                          row.isRescheduled ? (
                            <div>
                              <span
                                style={{
                                  display: 'inline-block',
                                  fontSize: '10.5px',
                                  fontWeight: 800,
                                  background: '#FEF3C7',
                                  color: '#B45309',
                                  padding: '4px 9px',
                                  borderRadius: '7px',
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                {row.isFuture
                                  ? 'RESCHEDULED TO FUTURE'
                                  : row.isToday
                                    ? 'RESCHEDULED TO TODAY'
                                    : 'RESCHEDULED'}
                              </span>
                              {(row.rescheduleReason || row.parentFeedback) && (
                                <div style={{ fontSize: '11.5px', color: '#475569', marginTop: '4px' }}>
                                  {row.rescheduleReason || row.parentFeedback}
                                </div>
                              )}
                            </div>
                          ) : row.hasFeedback ? (
                            <div>
                              <span
                                style={{
                                  display: 'inline-block',
                                  fontSize: '11px',
                                  fontWeight: 700,
                                  background: '#DCFCE7',
                                  color: '#166534',
                                  padding: '4px 10px',
                                  borderRadius: '7px',
                                }}
                              >
                                Feedback Saved
                              </span>
                              {row.parentFeedback && (
                                <div style={{ fontSize: '11.5px', color: '#475569', marginTop: '4px' }}>
                                  {row.parentFeedback}
                                </div>
                              )}
                            </div>
                          ) : (
                            <div>
                              <span
                                style={{
                                  display: 'inline-block',
                                  fontSize: '11px',
                                  fontWeight: 700,
                                  background: row.scheduledAt ? '#F1F5F9' : '#FEF3C7',
                                  color: row.scheduledAt ? '#334155' : '#92400E',
                                  padding: '4px 10px',
                                  borderRadius: '7px',
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                {row.scheduledAt ? 'Normal (Regular)' : 'Schedule Pending'}
                              </span>
                              {row.scheduledAt && (
                                <div style={{ fontSize: '11px', color: '#64748B', marginTop: '3px' }}>
                                  Scheduled directly, no changes
                                </div>
                              )}
                            </div>
                          )
                        ) : section === 'campus-visiting' ? (
                          <span
                            style={{
                              display: 'inline-block',
                              fontSize: '11.5px',
                              fontWeight: 700,
                              background:
                                String(row.status).toUpperCase() === 'COMPLETED' ? '#DCFCE7' : '#FEF3C7',
                              color:
                                String(row.status).toUpperCase() === 'COMPLETED' ? '#166534' : '#92400E',
                              padding: '5px 10px',
                              borderRadius: '7px',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {String(row.status || 'SCHEDULED').replace(/_/g, ' ')}
                          </span>
                        ) : (
                          <span
                            style={{
                              display: 'inline-block',
                              fontSize: '11.5px',
                              fontWeight: 700,
                              background: '#DCFCE7',
                              color: '#166534',
                              padding: '5px 10px',
                              borderRadius: '7px',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {row.stageLabel}
                          </span>
                        )}
                      </td>

                      {/* Actions */}
                      <td style={{ ...tdStyle, textAlign: 'right', paddingRight: '20px' }}>
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                          {phone && (
                            <a
                              href={`tel:+91${phone}`}
                              title="Call Parent"
                              style={{
                                width: '32px',
                                height: '32px',
                                borderRadius: '8px',
                                border: '1px solid #E2E8F0',
                                background: '#FFFFFF',
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                color: '#475569',
                              }}
                            >
                              <CrmIcon name="phone" size={14} color="#475569" />
                            </a>
                          )}
                          {phone && (
                            <a
                              href={`https://wa.me/91${phone}`}
                              target="_blank"
                              rel="noreferrer"
                              title="WhatsApp Parent"
                              style={{
                                width: '32px',
                                height: '32px',
                                borderRadius: '8px',
                                border: '1px solid #BBF7D0',
                                background: '#F0FDF4',
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                              }}
                            >
                              <CrmIcon name="message-square" size={14} color="#16A34A" />
                            </a>
                          )}
                          {section === 'conference-call' && (
                            <button
                              type="button"
                              className="btn btn-sm btn-outline"
                              style={{
                                height: '32px',
                                padding: '0 11px',
                                fontWeight: 700,
                                fontSize: '12px',
                                borderRadius: '8px',
                                whiteSpace: 'nowrap',
                                background:
                                  sidePanelMode === 'timeline' && sidePanelRow?.id === row.id
                                    ? '#EFF6FF'
                                    : '#FFFFFF',
                                color: '#1D4ED8',
                                borderColor: '#BFDBFE',
                              }}
                              onClick={() => {
                                setSidePanelRow(row);
                                setSidePanelMode('timeline');
                              }}
                            >
                              View
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn btn-sm btn-primary"
                            style={{
                              height: '32px',
                              padding: '0 12px',
                              fontWeight: 700,
                              fontSize: '12px',
                              borderRadius: '8px',
                              whiteSpace: 'nowrap',
                            }}
                            onClick={() => openStudentRecordForRow(row.leadId)}
                          >
                            {section === 'admission' ? 'Student Record' : 'Open Visit'}
                          </button>
                          <button
                            type="button"
                            title={section === 'admission' ? 'Record Fees / Installments' : 'Open School Visits & Meetings'}
                            onClick={() =>
                              onNavigateTab(section === 'admission' ? 'fee-installments' : 'school-visits')
                            }
                            style={{
                              width: '32px',
                              height: '32px',
                              borderRadius: '8px',
                              border: '1px solid #E2E8F0',
                              background: '#FFFFFF',
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              color: '#475569',
                              cursor: 'pointer',
                              fontWeight: 800,
                              fontSize: '14px',
                              lineHeight: 1,
                            }}
                          >
                            •••
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          </>
        )}

        {/* Pagination Footer */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '10px',
            padding: '14px 20px',
            borderTop: '1px solid #F1F5F9',
            background: '#FFFFFF',
            fontSize: '12.5px',
            color: '#64748B',
          }}
        >
          <div>
            Showing{' '}
            <strong style={{ color: '#0F172A' }}>
              {activeRows.length === 0 ? 0 : startIdx + 1}–{Math.min(startIdx + rowsPerPage, activeRows.length)}
            </strong>{' '}
            of <strong style={{ color: '#0F172A' }}>{activeRows.length}</strong> results
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
              <button
                type="button"
                className="btn btn-sm btn-outline"
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                style={{ padding: '4px 10px', fontSize: '12px' }}
              >
                ‹ Prev
              </button>
              <span
                style={{
                  minWidth: '28px',
                  height: '28px',
                  borderRadius: '7px',
                  background: '#EFF6FF',
                  color: '#1D4ED8',
                  fontWeight: 700,
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: '12px',
                }}
              >
                {safePage}
              </span>
              <button
                type="button"
                className="btn btn-sm btn-outline"
                disabled={safePage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                style={{ padding: '4px 10px', fontSize: '12px' }}
              >
                Next ›
              </button>
            </div>

            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
              <span>Rows per page:</span>
              <select
                className="form-control"
                style={{ width: '64px', height: '30px', padding: '2px 8px', fontSize: '12px' }}
                value={rowsPerPage}
                onChange={(e) => setRowsPerPage(Number(e.target.value))}
              >
                <option value={10}>10</option>
                <option value={25}>25</option>
                <option value={50}>50</option>
              </select>
            </div>
          </div>
        </div>
          </div>

          {section === 'conference-call' && sidePanelMode && (
            <ConCallSidePanel
              mode={sidePanelMode}
              row={sidePanelRow}
              studentRecord={
                sidePanelRow?.leadId
                  ? studentRecordCards.find((r) => r.leadId === sidePanelRow.leadId) || null
                  : null
              }
              leads={leads}
              schools={schools}
              onClose={() => {
                setSidePanelMode(null);
                setSidePanelRow(null);
              }}
              onSwitchToSchedule={(prefill) => {
                setSidePanelRow(prefill || sidePanelRow);
                setSidePanelMode('schedule');
              }}
              onOpenFullRecord={(leadId) => {
                setSidePanelMode(null);
                openStudentRecordForRow(leadId);
              }}
              onSaved={(scheduledDateKey) => {
                setSidePanelMode(null);
                setSidePanelRow(null);
                fetchTours();
                onRefresh();
                const todayKey = toIstDateKey(new Date());
                if (scheduledDateKey > todayKey) setTimeFilter('upcoming');
                else if (scheduledDateKey === todayKey) setTimeFilter('today');
                else setTimeFilter('all');
              }}
              onShowToast={onShowToast}
            />
          )}
        </div>
      </div>
    </div>
  );
};

export default AdmissionPipelineView;
