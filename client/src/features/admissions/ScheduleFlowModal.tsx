import React, { useEffect, useMemo, useRef, useState } from 'react';
import { apiCall } from '../../lib/api';
import { useAuthStore } from '../../stores/authStore';
import CrmIcon from '../../components/CrmIcon';

export type ScheduleCategory = 'con_call' | 'online' | 'offline';
export type ScheduleActionMode = 'now' | 'reschedule';

interface ScheduleFlowProps {
  leads: any[];
  schools: any[];
  tours: any[];
  onRefresh: () => void;
  onToursRefresh: () => void;
  onShowToast: (msg: string, type?: 'success' | 'danger' | 'warning') => void;
}

const toLocalIsoMinute = (d: Date) => {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

const parseAmPmParts = (val: string) => {
  const m = String(val || '').match(/^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/);
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const datePart = m ? m[1] : `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const h24 = m ? Number(m[2]) : now.getHours();
  const minPart = m ? m[3] : pad(now.getMinutes());
  const ampm: 'AM' | 'PM' = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return { datePart, hour12: pad(h12), minute: minPart, ampm };
};

const buildIsoFromAmPm = (datePart: string, hour12Str: string, minuteStr: string, ampm: 'AM' | 'PM') => {
  let h = Number(hour12Str) || 12;
  if (ampm === 'AM') h = h === 12 ? 0 : h;
  else h = h === 12 ? 12 : h + 12;
  return `${datePart}T${String(h).padStart(2, '0')}:${minuteStr}`;
};

const formatReadableDateTime = (dt: string | Date | null | undefined) => {
  if (!dt) return 'Not Scheduled';
  const d = new Date(dt);
  if (Number.isNaN(d.getTime())) return 'Not Scheduled';
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
};

const formatPhoneDisplay = (raw?: string | null) => {
  const d = String(raw || '').replace(/\D/g, '').slice(-10);
  if (d.length !== 10) return raw || '';
  return `+91 ${d.slice(0, 5)} ${d.slice(5)}`;
};

const RESCHEDULE_REASONS = [
  'Parent requested different time slot',
  'Parent missed previous call / visit',
  'School coordinator requested reschedule',
  'Parent wants follow-up discussion / revisit',
  'Travel / network issue',
  'Other / Custom Reason (Type Manually)',
];

const HOURS_12 = Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, '0'));
const MINUTES_60 = Array.from({ length: 60 }, (_, i) => String(i).padStart(2, '0'));

export const ScheduleTourDropdownAndModal: React.FC<ScheduleFlowProps> = ({
  leads,
  schools,
  tours,
  onRefresh,
  onToursRefresh,
  onShowToast,
}) => {
  const { user } = useAuthStore();
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [selectedStep1, setSelectedStep1] = useState<ScheduleCategory | null>(null);

  // Active modal state
  const [activeFlow, setActiveFlow] = useState<{
    category: ScheduleCategory;
    mode: ScheduleActionMode;
  } | null>(null);

  // Form states
  const [selectedLeadId, setSelectedLeadId] = useState('');
  const [selectedTourId, setSelectedTourId] = useState('');
  const [selectedSchoolId, setSelectedSchoolId] = useState('');
  const [leadSearch, setLeadSearch] = useState('');
  const [leadDropdownOpen, setLeadDropdownOpen] = useState(false);
  const [schoolSearch, setSchoolSearch] = useState('');
  const [schoolDropdownOpen, setSchoolDropdownOpen] = useState(false);
  const [scheduledAtStr, setScheduledAtStr] = useState('');
  const [meetingPlatform, setMeetingPlatform] = useState<'ZOOM' | 'GOOGLE_MEET'>('ZOOM');
  const [meetingLink, setMeetingLink] = useState('');
  const [campusAddress, setCampusAddress] = useState('');
  const [visitorsCount, setVisitorsCount] = useState('2 (Parent + Student)');
  const [visitPurpose, setVisitPurpose] = useState('Campus Tour, Classrooms, Principal Meeting');
  const [rescheduleReason, setRescheduleReason] = useState(RESCHEDULE_REASONS[0]);
  const [customRescheduleReason, setCustomRescheduleReason] = useState('');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [selectedLeadDetail, setSelectedLeadDetail] = useState<any>(null);
  const [loadingLeadSchools, setLoadingLeadSchools] = useState(false);

  // Close dropdown on outside click
  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, []);

  const conCallLeadIds = useMemo(() => {
    const set = new Set<string>();
    for (const t of tours || []) {
      if (t.tourType === 'CONFERENCE_CALL' && t.leadId) set.add(t.leadId);
    }
    return set;
  }, [tours]);

  const existingToursForCategory = useMemo(() => {
    if (!activeFlow) return [];
    return (tours || []).filter((t) => {
      if (String(t.status || '').toUpperCase() === 'CANCELLED') return false;
      if (activeFlow.category === 'con_call') return t.tourType === 'CONFERENCE_CALL';
      if (activeFlow.category === 'online')
        return t.tourType === 'ONLINE_ZOOM' || t.tourType === 'CONFERENCE_CALL';
      return (
        t.tourType === 'VISIT_PHYSICAL' ||
        t.tourType === 'OFFLINE_CAMPUS' ||
        t.tourType === 'CONFERENCE_CALL'
      );
    });
  }, [tours, activeFlow]);

  const eligibleLeads = useMemo(() => {
    if (!activeFlow) return [];
    const list = [...(leads || [])].sort(
      (a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime(),
    );
    if (activeFlow.mode === 'now' && (activeFlow.category === 'online' || activeFlow.category === 'offline')) {
      const conCallOnly = list.filter((l) => conCallLeadIds.has(l.id));
      return conCallOnly.length > 0 ? conCallOnly : list;
    }
    return list;
  }, [leads, activeFlow, conCallLeadIds]);

  const filteredLeads = useMemo(() => {
    const q = leadSearch.trim().toLowerCase();
    if (!q) return eligibleLeads.slice(0, 60);
    return eligibleLeads
      .filter((l) =>
        `${l.studentName || ''} ${l.fatherName || l.parentName || ''} ${l.parentPhone || ''} ${l.leadNumber || ''} ${l.city || ''}`
          .toLowerCase()
          .includes(q),
      )
      .slice(0, 60);
  }, [eligibleLeads, leadSearch]);

  const filteredSchools = useMemo(() => {
    const q = schoolSearch.trim().toLowerCase();
    const list = schools || [];
    if (!q) return list.slice(0, 60);
    return list
      .filter((s) => `${s.name || ''} ${s.city || ''} ${s.state || ''}`.toLowerCase().includes(q))
      .slice(0, 60);
  }, [schools, schoolSearch]);

  const selectedLeadObj = useMemo(
    () => (leads || []).find((l) => l.id === selectedLeadId) || null,
    [leads, selectedLeadId],
  );
  const selectedSchoolObj = useMemo(
    () => (schools || []).find((s) => s.id === selectedSchoolId) || null,
    [schools, selectedSchoolId],
  );
  const selectedExistingTour = useMemo(
    () => (tours || []).find((t) => t.id === selectedTourId) || null,
    [tours, selectedTourId],
  );

  // Fetch full lead details (WhatsApp logs, shortlists, applications) whenever a lead is selected
  useEffect(() => {
    if (!activeFlow || !selectedLeadId) {
      setSelectedLeadDetail(null);
      return;
    }
    let cancelled = false;
    setLoadingLeadSchools(true);
    apiCall(`/leads/${selectedLeadId}`)
      .then((res) => {
        if (cancelled) return;
        const detail = res?.lead || res?.data?.lead || res?.data || res;
        setSelectedLeadDetail(detail || null);
      })
      .catch(() => {
        if (!cancelled) setSelectedLeadDetail(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingLeadSchools(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeFlow, selectedLeadId]);

  // Schools sent on WhatsApp or shortlisted for the selected parent (WhatsApp-sent FIRST!)
  const parentSharedSchools = useMemo(() => {
    if (!selectedLeadObj) return [] as Array<{ school: any; tag: string }>;
    const detail =
      selectedLeadDetail && selectedLeadDetail.id === selectedLeadObj.id
        ? selectedLeadDetail
        : selectedLeadObj;
    const foundMap = new Map<string, { school: any; tag: string }>();

    const addMatch = (sc: any, tag: string) => {
      if (!sc?.id) return;
      if (!foundMap.has(sc.id)) {
        foundMap.set(sc.id, { school: sc, tag });
      }
    };

    // 1. Schools sent on WhatsApp to this parent FIRST
    const waLogs = Array.isArray(detail?.whatsappLogs) ? detail.whatsappLogs : [];
    const waTextRaw = waLogs
      .map((w: any) => String(w.messageBody || w.message || ''))
      .join('\n')
      .toLowerCase();

    if (waTextRaw.trim()) {
      let remainingText = waTextRaw;
      const schoolsByLen = [...(schools || [])].sort(
        (a, b) => String(b.name || '').trim().length - String(a.name || '').trim().length,
      );
      for (const sc of schoolsByLen) {
        const nm = String(sc.name || '').trim().toLowerCase();
        if (nm.length < 4) continue;
        const escaped = nm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const rx = new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, 'i');
        if (rx.test(remainingText)) {
          addMatch(sc, 'Sent on WhatsApp');
          remainingText = remainingText.replace(new RegExp(escaped, 'gi'), ' ');
        }
      }
    }

    // 2. Shortlisted schools on the lead
    const shortlists = Array.isArray(detail?.shortlists) ? detail.shortlists : [];
    for (const sl of shortlists) {
      const sc =
        (schools || []).find((s) => s.id === (sl.schoolId || sl.school?.id)) ||
        (sl.school?.id ? sl.school : null);
      if (sc) addMatch(sc, 'Shortlisted');
    }

    // 3. Applications & existing tours for this lead
    const apps = Array.isArray(detail?.applications) ? detail.applications : [];
    for (const app of apps) {
      const sc = (schools || []).find((s) => s.id === (app.schoolId || app.school?.id));
      if (sc) addMatch(sc, 'Shortlisted');
    }
    for (const t of tours || []) {
      if (t.leadId === selectedLeadObj.id && t.schoolId) {
        const sc = (schools || []).find((s) => s.id === t.schoolId);
        if (sc) addMatch(sc, 'Previously Selected');
      }
    }

    return Array.from(foundMap.values());
  }, [selectedLeadObj, selectedLeadDetail, schools, tours]);

  const groupedSchools = useMemo(() => {
    const q = schoolSearch.trim().toLowerCase();
    const matches = (sc: any) =>
      !q || `${sc.name || ''} ${sc.city || ''} ${sc.state || ''}`.toLowerCase().includes(q);
    const sharedIds = new Set(parentSharedSchools.map((x) => x.school.id));
    const topShared = parentSharedSchools.filter((x) => matches(x.school));
    const otherSchools = (schools || [])
      .filter((s) => !sharedIds.has(s.id) && matches(s))
      .slice(0, 50);
    return { topShared, otherSchools };
  }, [parentSharedSchools, schools, schoolSearch]);

  // Auto-fill campus address when school changes
  useEffect(() => {
    if (!selectedSchoolObj) return;
    const addr =
      selectedSchoolObj.address ||
      selectedSchoolObj.details?.address ||
      [selectedSchoolObj.name, selectedSchoolObj.city, selectedSchoolObj.state].filter(Boolean).join(', ');
    if (addr) setCampusAddress(addr);
  }, [selectedSchoolObj]);

  const openModal = (category: ScheduleCategory, mode: ScheduleActionMode) => {
    setMenuOpen(false);
    setActiveFlow({ category, mode });
    setLeadSearch('');
    setSchoolSearch('');
    setLeadDropdownOpen(false);
    setSchoolDropdownOpen(false);
    setMeetingPlatform('ZOOM');
    setMeetingLink('');
    setRescheduleReason(RESCHEDULE_REASONS[0]);
    setCustomRescheduleReason('');
    setNotes('');
    setVisitorsCount('2 (Parent + Student)');
    setVisitPurpose('Campus Tour, Classrooms, Principal Meeting');

    const defaultTime =
      mode === 'now'
        ? new Date(Date.now() + 15 * 60 * 1000)
        : (() => {
            const d = new Date(Date.now() + 24 * 60 * 60 * 1000);
            d.setHours(10, 30, 0, 0);
            return d;
          })();
    setScheduledAtStr(toLocalIsoMinute(defaultTime));

    if (mode === 'reschedule') {
      const matchingTour = (tours || []).find((t) => {
        if (String(t.status || '').toUpperCase() === 'CANCELLED') return false;
        if (category === 'con_call') return t.tourType === 'CONFERENCE_CALL';
        if (category === 'online') return t.tourType === 'ONLINE_ZOOM';
        return t.tourType === 'VISIT_PHYSICAL' || t.tourType === 'OFFLINE_CAMPUS';
      });
      if (matchingTour) {
        setSelectedTourId(matchingTour.id);
        setSelectedLeadId(matchingTour.leadId || '');
        setSelectedSchoolId(matchingTour.schoolId || '');
      } else {
        setSelectedTourId('');
        setSelectedLeadId('');
        setSelectedSchoolId('');
      }
    } else {
      setSelectedTourId('');
      setSelectedLeadId('');
      setSelectedSchoolId('');
      setCampusAddress('');
    }
  };

  const handleSetNow = () => {
    setScheduledAtStr(toLocalIsoMinute(new Date(Date.now() + 5 * 60 * 1000)));
  };

  const handleSetNextSlot = () => {
    const d = new Date(Date.now() + 24 * 60 * 60 * 1000);
    d.setHours(10, 30, 0, 0);
    setScheduledAtStr(toLocalIsoMinute(d));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeFlow) return;
    if (!selectedLeadId) {
      onShowToast('Please select a Student Lead first.', 'warning');
      return;
    }
    if (!scheduledAtStr) {
      onShowToast('Please select Scheduled Date & Time.', 'warning');
      return;
    }

    const isoTime = new Date(scheduledAtStr).toISOString();
    setSubmitting(true);
    try {
      if (activeFlow.mode === 'reschedule') {
        const isCustomReason = rescheduleReason === 'Other / Custom Reason (Type Manually)';
        const effectiveReason = isCustomReason ? customRescheduleReason.trim() : rescheduleReason;
        if (isCustomReason && !effectiveReason) {
          onShowToast('Please type your custom reason for rescheduling.', 'warning');
          setSubmitting(false);
          return;
        }
        // If rescheduling an existing matching tour directly, update its scheduled time + reset status to SCHEDULED
        const sameTypeMatch =
          selectedExistingTour &&
          ((activeFlow.category === 'con_call' && selectedExistingTour.tourType === 'CONFERENCE_CALL') ||
            (activeFlow.category === 'online' && selectedExistingTour.tourType === 'ONLINE_ZOOM') ||
            (activeFlow.category === 'offline' &&
              (selectedExistingTour.tourType === 'VISIT_PHYSICAL' ||
                selectedExistingTour.tourType === 'OFFLINE_CAMPUS')));

        if (sameTypeMatch && selectedExistingTour) {
          await apiCall(`/applications/tours/${selectedExistingTour.id}/reschedule-time`, 'PATCH', {
            scheduledAt: isoTime,
            reason: effectiveReason,
          });
          onShowToast(
            'Rescheduled successfully! Updated WhatsApp confirmation sent to Parent & School.',
            'success',
          );
        } else {
          const modePrefix =
            activeFlow.category === 'con_call'
              ? '[Con Call Reschedule]'
              : activeFlow.category === 'online'
              ? `[Online Zoom Reschedule - ${meetingPlatform === 'GOOGLE_MEET' ? 'Google Meet' : 'Zoom'}]`
              : '[Offline Campus Reschedule]';
          const reasonCombined = `${modePrefix} ${effectiveReason}${notes.trim() ? ` — ${notes.trim()}` : ''}${
            activeFlow.category === 'offline' && campusAddress.trim() ? ` | Address: ${campusAddress.trim()}` : ''
          }`;
          await apiCall('/applications/tours/schedule', 'POST', {
            leadId: selectedLeadId,
            schoolId: selectedSchoolId || undefined,
            schoolName: selectedSchoolObj?.name || undefined,
            tourType: 'RESCHEDULED',
            scheduledAt: isoTime,
            zoomMeetingUrl: activeFlow.category === 'online' ? meetingLink.trim() || undefined : undefined,
            rescheduleReason: reasonCombined,
            notes: notes.trim() || undefined,
          });
          onShowToast(
            'Revisit / Reschedule booked! WhatsApp confirmation sent to Parent & School.',
            'success',
          );
        }
      } else {
        const tourType =
          activeFlow.category === 'con_call'
            ? 'CONFERENCE_CALL'
            : activeFlow.category === 'online'
            ? 'ONLINE_ZOOM'
            : 'VISIT_PHYSICAL';

        const extraNotes = [
          notes.trim(),
          activeFlow.category === 'online' ? `Platform: ${meetingPlatform === 'GOOGLE_MEET' ? 'Google Meet' : 'Zoom'}` : '',
          activeFlow.category === 'offline' && campusAddress.trim() ? `Campus Address: ${campusAddress.trim()}` : '',
          activeFlow.category === 'offline' && visitorsCount.trim() ? `Visitors: ${visitorsCount.trim()}` : '',
          activeFlow.category === 'offline' && visitPurpose.trim() ? `Purpose: ${visitPurpose.trim()}` : '',
        ]
          .filter(Boolean)
          .join(' | ');

        await apiCall('/applications/tours/schedule', 'POST', {
          leadId: selectedLeadId,
          schoolId: selectedSchoolId || undefined,
          schoolName: selectedSchoolObj?.name || undefined,
          tourType,
          conCallMode: activeFlow.category === 'con_call' ? 'NORMAL_CALL' : undefined,
          scheduledAt: isoTime,
          zoomMeetingUrl: activeFlow.category === 'online' ? meetingLink.trim() || undefined : undefined,
          notes: extraNotes || undefined,
        });
        onShowToast(
          `${
            activeFlow.category === 'con_call'
              ? 'Conference Call'
              : activeFlow.category === 'online'
              ? 'Online Visiting (Virtual Tour)'
              : 'Offline Campus Visit'
          } scheduled! Instant WhatsApp confirmation sent to Parent & School.`,
          'success',
        );
      }

      setActiveFlow(null);
      onToursRefresh();
      onRefresh();
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to schedule. Please check details and try again.', 'danger');
    } finally {
      setSubmitting(false);
    }
  };

  const parts = parseAmPmParts(scheduledAtStr);

  const step1Items: { key: ScheduleCategory; title: string; subtitle: string; icon: 'phone' | 'video' | 'building' }[] =
    [
      {
        key: 'con_call',
        title: 'Conference Call (Parent & School)',
        subtitle: 'Three-way call between parent, school, & manager',
        icon: 'phone',
      },
      {
        key: 'online',
        title: 'Online Visiting School (Virtual Zoom Tour)',
        subtitle: 'Virtual campus tour via Zoom / Google Meet',
        icon: 'video',
      },
      {
        key: 'offline',
        title: 'Offline Visiting School (Campus Visit)',
        subtitle: 'In-person physical school visit & tour',
        icon: 'building',
      },
    ];

  const isReschedule = activeFlow?.mode === 'reschedule';

  const modalHeaderInfo = activeFlow
    ? activeFlow.category === 'con_call'
      ? isReschedule
        ? {
            title: 'Reschedule / Book Revisit Conference Call',
            subtitle: 'Reschedule an existing call or book a follow-up conversation with Parent & School',
            badge: 'Reschedule / Revisit',
            typePill: 'Conference Call [Revisit]',
            submitLabel: 'Confirm & Reschedule',
            icon: 'refresh-cw' as const,
          }
        : {
            title: 'Schedule Conference Call (Parent & School)',
            subtitle: 'Parent & School will receive instant confirmation and conference call details on WhatsApp',
            badge: 'Schedule Now • Instant Booking',
            typePill: 'Conference Call (Parent + School)',
            submitLabel: 'Confirm & Schedule Now',
            icon: 'phone' as const,
          }
      : activeFlow.category === 'online'
      ? isReschedule
        ? {
            title: 'Reschedule Online Visiting (Virtual Tour)',
            subtitle: 'Reschedule an existing virtual tour or book a follow-up Zoom / Google Meet session',
            badge: 'Reschedule / Revisit',
            typePill: 'Online Visiting (Zoom) [Revisit]',
            submitLabel: 'Confirm & Reschedule',
            icon: 'refresh-cw' as const,
          }
        : {
            title: 'Schedule Online Visiting (Virtual Zoom Tour)',
            subtitle: 'Book and schedule an online virtual campus tour via Zoom / Google Meet for Parent & Student',
            badge: 'Schedule Now • Instant Booking',
            typePill: 'Online Visiting School (Zoom)',
            submitLabel: 'Confirm & Schedule Now',
            icon: 'video' as const,
          }
      : isReschedule
      ? {
          title: 'Reschedule Offline Visiting (Physical Campus Visit)',
          subtitle: 'Reschedule an existing in-person campus visit or book a follow-up tour with Parent & Student',
          badge: 'Reschedule / Revisit',
          typePill: 'Offline Campus Visit [Revisit]',
          submitLabel: 'Confirm & Reschedule',
          icon: 'refresh-cw' as const,
        }
      : {
          title: 'Schedule Offline Visiting (Physical Campus Visit)',
          subtitle: 'Schedule an in-person physical school tour and campus visit for Parent & Student',
          badge: 'Schedule Now • Instant Booking',
          typePill: 'Offline Campus Visit [Physical]',
          submitLabel: 'Confirm & Schedule Visit',
          icon: 'building' as const,
        }
    : null;

  return (
    <>
      {/* 2-Step Dropdown Trigger Button: Step 1 first (3 types), then Step 2 on click (Schedule Now / Reschedule) */}
      <div ref={menuRef} style={{ position: 'relative', display: 'inline-block' }}>
        <button
          type="button"
          className="btn btn-sm btn-primary"
          onClick={() => {
            setMenuOpen((o) => {
              if (!o) setSelectedStep1(null);
              return !o;
            });
          }}
          style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}
        >
          <CrmIcon name="calendar" size={14} color="#FFFFFF" />
          <span>Schedule New Tour / Visit</span>
          <CrmIcon name="chevron-down" size={13} color="#FFFFFF" />
        </button>

        {menuOpen && (
          <div
            style={{
              position: 'absolute',
              right: 0,
              top: 'calc(100% + 8px)',
              zIndex: 1400,
              display: 'flex',
              flexDirection: 'row',
              alignItems: 'flex-start',
              gap: '8px',
              flexWrap: 'nowrap',
              width: 'max-content',
              maxWidth: 'calc(100vw - 24px)',
            }}
          >
            {/* STEP 2: SCHEDULE — Opens on the LEFT ONLY after clicking a Step 1 option */}
            {selectedStep1 && (
              <div
                style={{
                  width: '255px',
                  maxWidth: 'calc(100vw - 32px)',
                  background: '#FFFFFF',
                  border: '1px solid #E2E8F0',
                  borderRadius: '12px',
                  boxShadow: '0 14px 36px rgba(15, 23, 42, 0.16)',
                  padding: '10px',
                  flexShrink: 0,
                }}
              >
                <div
                  style={{
                    fontSize: '10.5px',
                    fontWeight: 800,
                    color: '#2563EB',
                    letterSpacing: '0.05em',
                    padding: '2px 8px 8px',
                    textTransform: 'uppercase',
                  }}
                >
                  STEP 2: {selectedStep1 === 'con_call' ? 'CONFERENCE CALL' : selectedStep1 === 'online' ? 'ONLINE VISITING' : 'OFFLINE VISITING'}
                </div>

                <button
                  type="button"
                  onClick={() => openModal(selectedStep1, 'now')}
                  style={{
                    width: '100%',
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: '10px',
                    padding: '10px',
                    borderRadius: '9px',
                    border: '1px solid #E2E8F0',
                    background: '#F8FAFC',
                    cursor: 'pointer',
                    textAlign: 'left',
                    marginBottom: '6px',
                  }}
                >
                  <span
                    style={{
                      width: '28px',
                      height: '28px',
                      borderRadius: '8px',
                      background: '#FEF3C7',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0,
                    }}
                  >
                    <CrmIcon name="zap" size={14} color="#D97706" />
                  </span>
                  <div>
                    <div style={{ fontSize: '13px', fontWeight: 700, color: '#0F172A' }}>Schedule Now</div>
                    <div style={{ fontSize: '11px', color: '#64748B', marginTop: '2px' }}>
                      Book and schedule a new {selectedStep1 === 'con_call' ? 'call' : 'visit'} immediately
                    </div>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => openModal(selectedStep1, 'reschedule')}
                  style={{
                    width: '100%',
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: '10px',
                    padding: '10px',
                    borderRadius: '9px',
                    border: '1px solid #E2E8F0',
                    background: '#FFFFFF',
                    cursor: 'pointer',
                    textAlign: 'left',
                  }}
                >
                  <span
                    style={{
                      width: '28px',
                      height: '28px',
                      borderRadius: '8px',
                      background: '#EFF6FF',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0,
                    }}
                  >
                    <CrmIcon name="refresh-cw" size={14} color="#2563EB" />
                  </span>
                  <div>
                    <div style={{ fontSize: '13px', fontWeight: 700, color: '#0F172A' }}>Reschedule / Revisit</div>
                    <div style={{ fontSize: '11px', color: '#64748B', marginTop: '2px' }}>
                      Change timing or book a follow-up {selectedStep1 === 'con_call' ? 'call' : 'visit'}
                    </div>
                  </div>
                </button>
              </div>
            )}

            {/* STEP 1: SELECT TYPE (3 Options — Always shown first!) */}
            <div
              style={{
                width: '295px',
                maxWidth: 'calc(100vw - 32px)',
                background: '#FFFFFF',
                border: '1px solid #E2E8F0',
                borderRadius: '12px',
                boxShadow: '0 14px 36px rgba(15, 23, 42, 0.16)',
                padding: '10px',
                flexShrink: 0,
              }}
            >
              <div
                style={{
                  fontSize: '10.5px',
                  fontWeight: 800,
                  color: '#64748B',
                  letterSpacing: '0.05em',
                  padding: '2px 8px 8px',
                  textTransform: 'uppercase',
                }}
              >
                STEP 1: SELECT TYPE
              </div>
              {step1Items.map((item) => {
                const active = selectedStep1 === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => setSelectedStep1(item.key)}
                    style={{
                      width: '100%',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '10px',
                      padding: '10px',
                      borderRadius: '9px',
                      border: active ? '1px solid #BFDBFE' : '1px solid transparent',
                      background: active ? '#EFF6FF' : '#FFFFFF',
                      cursor: 'pointer',
                      textAlign: 'left',
                      marginBottom: '4px',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'flex-start', gap: '10px', minWidth: 0 }}>
                      <span
                        style={{
                          width: '28px',
                          height: '28px',
                          borderRadius: '8px',
                          background: active ? '#DBEAFE' : '#F1F5F9',
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          flexShrink: 0,
                        }}
                      >
                        <CrmIcon name={item.icon} size={14} color={active ? '#1D4ED8' : '#475569'} />
                      </span>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: '12.5px', fontWeight: 700, color: active ? '#1E40AF' : '#0F172A' }}>
                          {item.title}
                        </div>
                        <div style={{ fontSize: '11px', color: '#64748B', marginTop: '2px' }}>{item.subtitle}</div>
                      </div>
                    </div>
                    <span style={{ fontSize: '14px', fontWeight: 700, color: active ? '#1D4ED8' : '#94A3B8' }}>›</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* 6 TAILORED MODALS (Images 3, 4, 5, 6, 7, 8) — Fixed Header + Scrollable Body + ALWAYS-VISIBLE Sticky Footer */}
      {activeFlow && modalHeaderInfo && (
        <div
          className="modal-overlay"
          style={{ zIndex: 2500 }}
          onClick={() => !submitting && setActiveFlow(null)}
        >
          <div
            className="modal-content"
            style={{
              maxWidth: '640px',
              width: '95vw',
              maxHeight: '88vh',
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
              borderRadius: '16px',
              padding: 0,
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header (Fixed) */}
            <div
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                justifyContent: 'space-between',
                gap: '12px',
                padding: '16px 22px 12px',
                borderBottom: '1px solid #F1F5F9',
                flexShrink: 0,
                background: '#FFFFFF',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: '12px' }}>
                <div
                  style={{
                    width: '38px',
                    height: '38px',
                    borderRadius: '10px',
                    background: isReschedule ? '#FEF3C7' : '#EFF6FF',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0,
                  }}
                >
                  <CrmIcon
                    name={modalHeaderInfo.icon}
                    size={19}
                    color={isReschedule ? '#D97706' : '#2563EB'}
                  />
                </div>
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 800, color: '#0F172A' }}>
                      {modalHeaderInfo.title}
                    </h3>
                    <span
                      style={{
                        fontSize: '10.5px',
                        fontWeight: 700,
                        padding: '3px 9px',
                        borderRadius: '999px',
                        background: isReschedule ? '#FEF3C7' : '#DCFCE7',
                        color: isReschedule ? '#92400E' : '#166534',
                      }}
                    >
                      {modalHeaderInfo.badge}
                    </span>
                  </div>
                  <p style={{ margin: '4px 0 0 0', fontSize: '12px', color: '#64748B' }}>
                    {modalHeaderInfo.subtitle}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActiveFlow(null)}
                style={{
                  border: 'none',
                  background: 'transparent',
                  cursor: 'pointer',
                  padding: '4px',
                  color: '#64748B',
                }}
              >
                <CrmIcon name="x" size={18} color="#64748B" />
              </button>
            </div>

            {/* Modal Form Wrapper (Flex Column: Scrollable Body + Sticky Footer) */}
            <form
              onSubmit={handleSubmit}
              style={{
                display: 'flex',
                flexDirection: 'column',
                flex: 1,
                minHeight: 0,
                overflow: 'hidden',
              }}
            >
              <div
                style={{
                  padding: '14px 22px 16px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '12px',
                  flex: 1,
                  overflowY: 'auto',
                  minHeight: 0,
                }}
              >
              {/* 1. Student Lead (or Existing Tour for Reschedule) */}
              <div style={{ position: 'relative' }}>
                <label style={{ display: 'block', fontSize: '11px', fontWeight: 800, color: '#475569', marginBottom: '6px', letterSpacing: '0.03em' }}>
                  {isReschedule ? 'SELECT STUDENT LEAD & EXISTING RECORD *' : 'SELECT STUDENT LEAD *'}
                </label>

                {isReschedule && existingToursForCategory.length > 0 ? (
                  <>
                    <select
                      className="form-control"
                      value={selectedTourId}
                      onChange={(e) => {
                        const tid = e.target.value;
                        setSelectedTourId(tid);
                        const found = existingToursForCategory.find((x) => x.id === tid);
                        if (found) {
                          setSelectedLeadId(found.leadId || '');
                          setSelectedSchoolId(found.schoolId || '');
                        }
                      }}
                      style={{ width: '100%', fontSize: '13px', fontWeight: 600 }}
                    >
                      <option value="">-- Select Existing Call / Visit to Reschedule --</option>
                      {existingToursForCategory.map((t) => {
                        const l = t.lead || leads.find((x) => x.id === t.leadId) || {};
                        return (
                          <option key={t.id} value={t.id}>
                            {l.studentName || 'Student'} — {l.applyingForGrade || l.classGrade || 'Class'} • {t.schoolName || t.school?.name || 'School'} ({l.leadNumber || 'Lead'})
                          </option>
                        );
                      })}
                    </select>
                    {selectedExistingTour && (
                      <div style={{ fontSize: '11.5px', color: '#64748B', marginTop: '4px' }}>
                        Previous Scheduled Time:{' '}
                        <strong>{formatReadableDateTime(selectedExistingTour.scheduledAt)}</strong> • Status:{' '}
                        <strong>{selectedExistingTour.status || 'SCHEDULED'}</strong>
                      </div>
                    )}
                  </>
                ) : (
                  <div>
                    <button
                      type="button"
                      className="form-control"
                      onClick={() => {
                        setLeadDropdownOpen((o) => !o);
                        setSchoolDropdownOpen(false);
                      }}
                      style={{
                        width: '100%',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        textAlign: 'left',
                        background: '#FFFFFF',
                        cursor: 'pointer',
                        fontSize: '13px',
                        fontWeight: 600,
                      }}
                    >
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {selectedLeadObj
                          ? `${selectedLeadObj.studentName} — ${selectedLeadObj.applyingForGrade || selectedLeadObj.classGrade || 'Class'} • ${selectedLeadObj.board || selectedLeadObj.preferredBoard || 'Board'} (${selectedLeadObj.leadNumber || 'Lead'})`
                          : '-- Select Student Lead --'}
                      </span>
                      <CrmIcon name="chevron-down" size={14} color="#64748B" />
                    </button>
                    {selectedLeadObj && (
                      <div style={{ fontSize: '11.5px', color: '#64748B', marginTop: '4px' }}>
                        Parent: <strong>{selectedLeadObj.fatherName || selectedLeadObj.parentName || 'Parent'}</strong> (
                        {formatPhoneDisplay(selectedLeadObj.parentPhone || selectedLeadObj.whatsappNumber)})
                      </div>
                    )}
                    {leadDropdownOpen && (
                      <div
                        style={{
                          position: 'absolute',
                          left: 0,
                          right: 0,
                          top: '100%',
                          marginTop: '4px',
                          background: '#FFFFFF',
                          border: '1px solid #CBD5E1',
                          borderRadius: '10px',
                          boxShadow: '0 12px 28px rgba(15,23,42,0.16)',
                          zIndex: 60,
                          padding: '6px',
                        }}
                      >
                        <input
                          type="text"
                          className="form-control"
                          placeholder="Search student, parent, phone, ID..."
                          value={leadSearch}
                          onChange={(e) => setLeadSearch(e.target.value)}
                          style={{ marginBottom: '6px', fontSize: '12.5px', height: '34px' }}
                        />
                        <div style={{ maxHeight: '190px', overflowY: 'auto' }}>
                          {filteredLeads.map((l) => (
                            <button
                              key={l.id}
                              type="button"
                              onClick={() => {
                                setSelectedLeadId(l.id);
                                setLeadDropdownOpen(false);
                              }}
                              style={{
                                width: '100%',
                                textAlign: 'left',
                                padding: '8px 10px',
                                border: 'none',
                                borderRadius: '7px',
                                background: selectedLeadId === l.id ? '#EFF6FF' : 'transparent',
                                color: '#0F172A',
                                fontSize: '12.5px',
                                cursor: 'pointer',
                              }}
                            >
                              <div style={{ fontWeight: 700 }}>
                                {l.studentName} ({l.leadNumber || 'Lead'})
                              </div>
                              <div style={{ fontSize: '11px', color: '#64748B' }}>
                                Parent: {l.fatherName || l.parentName || 'Parent'} •{' '}
                                {formatPhoneDisplay(l.parentPhone || l.whatsappNumber)}
                              </div>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* 2. Partner School + Locked Call/Visit Type */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '12px' }}>
                <div style={{ position: 'relative' }}>
                  <label style={{ display: 'block', fontSize: '11px', fontWeight: 800, color: '#475569', marginBottom: '6px' }}>
                    SELECT PARTNER SCHOOL *
                  </label>
                  <button
                    type="button"
                    className="form-control"
                    onClick={() => {
                      setSchoolDropdownOpen((o) => !o);
                      setLeadDropdownOpen(false);
                    }}
                    style={{
                      width: '100%',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      textAlign: 'left',
                      background: '#FFFFFF',
                      cursor: 'pointer',
                      fontSize: '12.5px',
                      fontWeight: 600,
                    }}
                  >
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {selectedSchoolObj ? selectedSchoolObj.name : '-- Select Partner School --'}
                    </span>
                    <CrmIcon name="chevron-down" size={14} color="#64748B" />
                  </button>
                  {schoolDropdownOpen && (
                    <div
                      style={{
                        position: 'absolute',
                        left: 0,
                        right: 0,
                        top: '100%',
                        marginTop: '4px',
                        background: '#FFFFFF',
                        border: '1px solid #CBD5E1',
                        borderRadius: '10px',
                        boxShadow: '0 12px 28px rgba(15,23,42,0.16)',
                        zIndex: 60,
                        padding: '6px',
                      }}
                    >
                      <input
                        type="text"
                        className="form-control"
                        placeholder="Search school name or city..."
                        value={schoolSearch}
                        onChange={(e) => setSchoolSearch(e.target.value)}
                        style={{ marginBottom: '6px', fontSize: '12.5px', height: '34px' }}
                      />
                      <div style={{ maxHeight: '210px', overflowY: 'auto' }}>
                        {loadingLeadSchools && (
                          <div style={{ padding: '8px 10px', fontSize: '11.5px', color: '#64748B' }}>
                            Loading WhatsApp-sent schools for this parent...
                          </div>
                        )}
                        {groupedSchools.topShared.length > 0 && (
                          <>
                            <div
                              style={{
                                fontSize: '10px',
                                fontWeight: 800,
                                color: '#15803D',
                                background: '#F0FDF4',
                                padding: '4px 8px',
                                borderRadius: '6px',
                                marginBottom: '4px',
                                letterSpacing: '0.04em',
                              }}
                            >
                              SENT ON WHATSAPP / SHORTLISTED ({groupedSchools.topShared.length})
                            </div>
                            {groupedSchools.topShared.map(({ school: s, tag }) => (
                              <button
                                key={s.id}
                                type="button"
                                onClick={() => {
                                  setSelectedSchoolId(s.id);
                                  setSchoolDropdownOpen(false);
                                }}
                                style={{
                                  width: '100%',
                                  textAlign: 'left',
                                  padding: '7px 10px',
                                  border: 'none',
                                  borderRadius: '7px',
                                  background: selectedSchoolId === s.id ? '#EFF6FF' : '#F8FAFC',
                                  color: '#0F172A',
                                  fontSize: '12px',
                                  cursor: 'pointer',
                                  marginBottom: '3px',
                                }}
                              >
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '6px' }}>
                                  <span style={{ fontWeight: 700 }}>{s.name}</span>
                                  <span
                                    style={{
                                      fontSize: '9.5px',
                                      fontWeight: 800,
                                      padding: '2px 6px',
                                      borderRadius: '999px',
                                      background: tag === 'Sent on WhatsApp' ? '#DCFCE7' : '#DBEAFE',
                                      color: tag === 'Sent on WhatsApp' ? '#166534' : '#1E40AF',
                                      whiteSpace: 'nowrap',
                                    }}
                                  >
                                    {tag}
                                  </span>
                                </div>
                                <div style={{ fontSize: '11px', color: '#64748B' }}>
                                  {[s.city, s.state].filter(Boolean).join(', ')}
                                </div>
                              </button>
                            ))}
                          </>
                        )}
                        {groupedSchools.otherSchools.length > 0 && (
                          <>
                            <div
                              style={{
                                fontSize: '10px',
                                fontWeight: 800,
                                color: '#64748B',
                                padding: '6px 8px 4px',
                                letterSpacing: '0.04em',
                              }}
                            >
                              {groupedSchools.topShared.length > 0 ? 'ALL OTHER SCHOOLS' : 'ALL SCHOOLS'}
                            </div>
                            {groupedSchools.otherSchools.map((s) => (
                              <button
                                key={s.id}
                                type="button"
                                onClick={() => {
                                  setSelectedSchoolId(s.id);
                                  setSchoolDropdownOpen(false);
                                }}
                                style={{
                                  width: '100%',
                                  textAlign: 'left',
                                  padding: '7px 10px',
                                  border: 'none',
                                  borderRadius: '7px',
                                  background: selectedSchoolId === s.id ? '#EFF6FF' : 'transparent',
                                  color: '#0F172A',
                                  fontSize: '12px',
                                  cursor: 'pointer',
                                }}
                              >
                                <div style={{ fontWeight: 700 }}>{s.name}</div>
                                <div style={{ fontSize: '11px', color: '#64748B' }}>
                                  {[s.city, s.state].filter(Boolean).join(', ')}
                                </div>
                              </button>
                            ))}
                          </>
                        )}
                      </div>
                    </div>
                  )}
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '11px', fontWeight: 800, color: '#475569', marginBottom: '6px' }}>
                    {activeFlow.category === 'con_call' ? 'TOUR / CALL TYPE' : 'TOUR / VISIT TYPE *'}
                  </label>
                  <div
                    style={{
                      height: '38px',
                      borderRadius: '8px',
                      border: '1px solid #CBD5E1',
                      background: '#F8FAFC',
                      padding: '0 12px',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '7px',
                      fontSize: '12.5px',
                      fontWeight: 700,
                      color: '#1E293B',
                    }}
                  >
                    <CrmIcon
                      name={
                        activeFlow.category === 'con_call'
                          ? 'phone'
                          : activeFlow.category === 'online'
                          ? 'video'
                          : 'building'
                      }
                      size={14}
                      color="#2563EB"
                    />
                    <span>{modalHeaderInfo.typePill}</span>
                  </div>
                </div>
              </div>

              {/* 3. Online Platform Picker (Images 5 & 6) */}
              {activeFlow.category === 'online' && (
                <div>
                  <label style={{ display: 'block', fontSize: '11px', fontWeight: 800, color: '#475569', marginBottom: '6px' }}>
                    MEETING PLATFORM &amp; LINK *
                  </label>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', marginBottom: '8px' }}>
                    <button
                      type="button"
                      onClick={() => setMeetingPlatform('ZOOM')}
                      style={{
                        padding: '9px 12px',
                        borderRadius: '9px',
                        border: meetingPlatform === 'ZOOM' ? '1.5px solid #2563EB' : '1px solid #CBD5E1',
                        background: meetingPlatform === 'ZOOM' ? '#EFF6FF' : '#FFFFFF',
                        color: meetingPlatform === 'ZOOM' ? '#1D4ED8' : '#334155',
                        fontWeight: 700,
                        fontSize: '12.5px',
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '6px',
                      }}
                    >
                      <CrmIcon name="video" size={14} color={meetingPlatform === 'ZOOM' ? '#2563EB' : '#64748B'} />
                      Zoom Meeting
                    </button>
                    <button
                      type="button"
                      onClick={() => setMeetingPlatform('GOOGLE_MEET')}
                      style={{
                        padding: '9px 12px',
                        borderRadius: '9px',
                        border: meetingPlatform === 'GOOGLE_MEET' ? '1.5px solid #16A34A' : '1px solid #CBD5E1',
                        background: meetingPlatform === 'GOOGLE_MEET' ? '#F0FDF4' : '#FFFFFF',
                        color: meetingPlatform === 'GOOGLE_MEET' ? '#15803D' : '#334155',
                        fontWeight: 700,
                        fontSize: '12.5px',
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '6px',
                      }}
                    >
                      <CrmIcon name="video" size={14} color={meetingPlatform === 'GOOGLE_MEET' ? '#16A34A' : '#64748B'} />
                      Google Meet
                    </button>
                  </div>
                  <input
                    type="text"
                    className="form-control"
                    placeholder={`Optional: Paste ${meetingPlatform === 'ZOOM' ? 'Zoom' : 'Google Meet'} link (or share manually later)`}
                    value={meetingLink}
                    onChange={(e) => setMeetingLink(e.target.value)}
                    style={{ fontSize: '12.5px' }}
                  />
                </div>
              )}

              {/* 4. Reschedule Reason Dropdown + Manual Custom Reason Input (Images 4, 6, 8) */}
              {isReschedule && (
                <div>
                  <label style={{ display: 'block', fontSize: '11px', fontWeight: 800, color: '#475569', marginBottom: '6px' }}>
                    REASON FOR RESCHEDULING / REVISIT *
                  </label>
                  <select
                    className="form-control"
                    value={rescheduleReason}
                    onChange={(e) => setRescheduleReason(e.target.value)}
                    style={{ width: '100%', fontSize: '13px', fontWeight: 600 }}
                  >
                    {RESCHEDULE_REASONS.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                  {rescheduleReason === 'Other / Custom Reason (Type Manually)' && (
                    <input
                      type="text"
                      className="form-control"
                      value={customRescheduleReason}
                      onChange={(e) => setCustomRescheduleReason(e.target.value)}
                      placeholder="Type your custom reason for rescheduling / revisit..."
                      style={{ marginTop: '8px', fontSize: '12.5px' }}
                      autoFocus
                    />
                  )}
                </div>
              )}

              {/* 5. Campus Visit Address (Images 7 & 8) */}
              {activeFlow.category === 'offline' && (
                <div>
                  <label style={{ display: 'block', fontSize: '11px', fontWeight: 800, color: '#475569', marginBottom: '6px' }}>
                    CAMPUS VISIT ADDRESS
                  </label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="School campus address (included in WhatsApp confirmation)"
                    value={campusAddress}
                    onChange={(e) => setCampusAddress(e.target.value)}
                    style={{ fontSize: '12.5px' }}
                  />
                </div>
              )}

              {/* 6. Scheduled Date & Time (AM / PM) + Quick Action Pill */}
              <div>
                <label style={{ display: 'block', fontSize: '11px', fontWeight: 800, color: '#475569', marginBottom: '6px' }}>
                  {isReschedule ? 'NEW SCHEDULED DATE & TIME *' : 'SCHEDULED DATE & TIME *'}
                </label>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                  <input
                    type="date"
                    className="form-control"
                    style={{ width: '148px', fontSize: '12.5px' }}
                    value={parts.datePart}
                    onChange={(e) =>
                      setScheduledAtStr(buildIsoFromAmPm(e.target.value, parts.hour12, parts.minute, parts.ampm))
                    }
                  />
                  <select
                    className="form-control"
                    style={{ width: '64px', fontSize: '12.5px', padding: '4px 6px' }}
                    value={parts.hour12}
                    onChange={(e) =>
                      setScheduledAtStr(buildIsoFromAmPm(parts.datePart, e.target.value, parts.minute, parts.ampm))
                    }
                  >
                    {HOURS_12.map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </select>
                  <select
                    className="form-control"
                    style={{ width: '64px', fontSize: '12.5px', padding: '4px 6px' }}
                    value={parts.minute}
                    onChange={(e) =>
                      setScheduledAtStr(buildIsoFromAmPm(parts.datePart, parts.hour12, e.target.value, parts.ampm))
                    }
                  >
                    {MINUTES_60.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                  <select
                    className="form-control"
                    style={{ width: '68px', fontSize: '12.5px', fontWeight: 700, padding: '4px 6px' }}
                    value={parts.ampm}
                    onChange={(e) =>
                      setScheduledAtStr(
                        buildIsoFromAmPm(parts.datePart, parts.hour12, parts.minute, e.target.value as 'AM' | 'PM'),
                      )
                    }
                  >
                    <option value="AM">AM</option>
                    <option value="PM">PM</option>
                  </select>

                  {isReschedule ? (
                    <button
                      type="button"
                      onClick={handleSetNextSlot}
                      style={{
                        border: '1px solid #FDE68A',
                        background: '#FFFBEB',
                        color: '#92400E',
                        fontSize: '11.5px',
                        fontWeight: 700,
                        padding: '7px 11px',
                        borderRadius: '8px',
                        cursor: 'pointer',
                      }}
                    >
                      Next Available Slot
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleSetNow}
                      style={{
                        border: '1px solid #BFDBFE',
                        background: '#EFF6FF',
                        color: '#1D4ED8',
                        fontSize: '11.5px',
                        fontWeight: 700,
                        padding: '7px 11px',
                        borderRadius: '8px',
                        cursor: 'pointer',
                      }}
                    >
                      Set for Immediately (Now)
                    </button>
                  )}
                </div>
                <div style={{ fontSize: '11.5px', color: '#64748B', marginTop: '4px' }}>
                  Scheduled IST: <strong>{formatReadableDateTime(scheduledAtStr)}</strong>
                </div>
              </div>

              {/* 7. Offline Visit Attendees & Purpose (Image 7) */}
              {activeFlow.category === 'offline' && !isReschedule && (
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                  <div>
                    <label style={{ display: 'block', fontSize: '11px', fontWeight: 800, color: '#475569', marginBottom: '5px' }}>
                      NO. OF VISITORS
                    </label>
                    <input
                      type="text"
                      className="form-control"
                      value={visitorsCount}
                      onChange={(e) => setVisitorsCount(e.target.value)}
                      style={{ fontSize: '12.5px' }}
                    />
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: '11px', fontWeight: 800, color: '#475569', marginBottom: '5px' }}>
                      VISIT PURPOSE
                    </label>
                    <input
                      type="text"
                      className="form-control"
                      value={visitPurpose}
                      onChange={(e) => setVisitPurpose(e.target.value)}
                      style={{ fontSize: '12.5px' }}
                    />
                  </div>
                </div>
              )}

              {/* 8. Notes / Agenda */}
              <div>
                <label style={{ display: 'block', fontSize: '11px', fontWeight: 800, color: '#475569', marginBottom: '6px' }}>
                  {isReschedule
                    ? 'REVISIT NOTES / DISCUSSION UPDATE'
                    : activeFlow.category === 'con_call'
                    ? 'DISCUSSION AGENDA / NOTES (Optional)'
                    : activeFlow.category === 'online'
                    ? 'VIRTUAL TOUR AGENDA / NOTES (Optional)'
                    : 'SPECIAL REQUESTS / VISITOR NOTES (Optional)'}
                </label>
                <textarea
                  className="form-control"
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Enter key discussion points, parent preferences, or special requests..."
                  style={{ fontSize: '12.5px', resize: 'vertical' }}
                />
              </div>

              {/* 9. Assigned Manager / Host */}
              <div>
                <label style={{ display: 'block', fontSize: '11px', fontWeight: 800, color: '#475569', marginBottom: '6px' }}>
                  ASSIGNED MANAGER / HOST
                </label>
                <div
                  style={{
                    height: '38px',
                    borderRadius: '8px',
                    border: '1px solid #E2E8F0',
                    background: '#F8FAFC',
                    padding: '0 12px',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                    fontSize: '12.5px',
                    fontWeight: 700,
                    color: '#0F172A',
                  }}
                >
                  <span
                    style={{
                      width: '22px',
                      height: '22px',
                      borderRadius: '999px',
                      background: '#2563EB',
                      color: '#FFFFFF',
                      fontSize: '10px',
                      fontWeight: 800,
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    {(user?.fullName || 'SM').slice(0, 2).toUpperCase()}
                  </span>
                  <span>{user?.fullName || 'Senior Manager'}</span>
                </div>
              </div>

              {/* 10. Automated Notifications Summary Box */}
              <div
                style={{
                  background: isReschedule ? '#FFFBEB' : '#EFF6FF',
                  border: `1px solid ${isReschedule ? '#FDE68A' : '#BFDBFE'}`,
                  borderRadius: '10px',
                  padding: '10px 12px',
                  fontSize: '12px',
                  color: isReschedule ? '#78350F' : '#1E3A8A',
                }}
              >
                <div style={{ fontWeight: 800, fontSize: '11px', marginBottom: '6px', letterSpacing: '0.03em' }}>
                  {isReschedule ? 'NOTIFICATIONS & AUTOMATION' : 'AUTOMATED NOTIFICATIONS'}
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                  <div>• Instant WhatsApp confirmation to Parent &amp; School Representative simultaneously</div>
                  <div>• Automatic WhatsApp reminders 1 hour, 5 minutes, and 2 minutes before scheduled time</div>
                  <div>• 5-minute before alert sent directly to the assigned Manager</div>
                </div>
              </div>

              </div>

              {/* ALWAYS-VISIBLE Sticky Footer Buttons */}
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'flex-end',
                  gap: '10px',
                  padding: '12px 22px',
                  borderTop: '1px solid #E2E8F0',
                  background: '#FFFFFF',
                  flexShrink: 0,
                }}
              >
                <button
                  type="button"
                  className="btn btn-outline"
                  disabled={submitting}
                  onClick={() => setActiveFlow(null)}
                >
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={submitting}>
                  <CrmIcon name={modalHeaderInfo.icon} size={14} color="#FFFFFF" />{' '}
                  {submitting ? 'Saving...' : modalHeaderInfo.submitLabel}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
};

export default ScheduleTourDropdownAndModal;
