import React, { useState, useEffect } from 'react';
import CrmIcon from '../../components/CrmIcon';
import { apiCall } from '../../lib/api';
import { useAuthStore } from '../../stores/authStore';
import { hasRole } from '../../lib/roles';
import { PostTourDecisionModal } from './PostTourDecisionModal';
import {
  ConCallMode,
  ConCallOutcome,
  CONCALL_MODE_META,
  CONCALL_OUTCOME_META,
  PARENT_CONCERN_TAGS,
  SCHOOL_REMARK_TAGS,
  parseConCallPayload,
  cleanIndianPhone,
  type InlineVisitMode,
  type InlineVisitStatus,
  type InlineVisitParentRating,
  type InlineVisitSchoolResponse,
  type InlineVisitFinalDecision,
} from '../../lib/conCallUtils';

interface TourItem {
  id: string;
  leadId: string;
  schoolId?: string | null;
  schoolName?: string | null;
  tourType: 'CONFERENCE_CALL' | 'ONLINE_ZOOM' | 'VISIT_PHYSICAL' | 'OFFLINE_CAMPUS' | 'RESCHEDULED';
  scheduledAt: string;
  zoomMeetingUrl?: string | null;
  status: string;
  reminder10mSent?: boolean;
  managerAlert5mSent?: boolean;
  proceedAdmission?: boolean | null;
  postTourFeedback?: string | null;
  lead?: {
    id: string;
    leadNumber: string;
    studentName: string;
    parentName: string;
    parentPhone: string;
    city?: string;
    budgetMax?: number;
  };
  school?: {
    id: string;
    name: string;
    city?: string;
    state?: string;
    phone?: string;
    admissionsEmail?: string;
    feesDisplay?: string;
    details?: any;
  };
}

function toLocalDateTimeStr(dateInput?: string | Date): string {
  const d = dateInput ? new Date(dateInput) : new Date(Date.now() + 86400000);
  if (Number.isNaN(d.getTime())) return new Date(Date.now() + 86400000).toISOString().slice(0, 16);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function DateTimeAmPmInput({
  value,
  onChange,
  compact = false,
}: {
  value: string;
  onChange: (nextVal: string) => void;
  compact?: boolean;
}) {
  const safeVal = value && value.includes('T') ? value : toLocalDateTimeStr();
  const [datePart, timePartRaw = '11:00'] = safeVal.split('T');
  const [hRaw = '11', mRaw = '00'] = timePartRaw.split(':');
  const h24 = Math.min(23, Math.max(0, Number(hRaw) || 0));
  const minVal = Math.min(59, Math.max(0, Number(mRaw) || 0));
  const ampm: 'AM' | 'PM' = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;

  const emit = (nextDate: string, nextH12: number, nextMin: number, nextAmPm: 'AM' | 'PM') => {
    let computed24 = nextH12 % 12;
    if (nextAmPm === 'PM') computed24 += 12;
    const hh = String(computed24).padStart(2, '0');
    const mm = String(nextMin).padStart(2, '0');
    onChange(`${nextDate || datePart}T${hh}:${mm}`);
  };

  const ctrlStyle: React.CSSProperties = compact
    ? { fontSize: '11.5px', padding: '4px 6px', height: '30px', minWidth: 0 }
    : { fontSize: '12.5px', padding: '6px 8px', height: '36px', minWidth: 0 };

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: '5px', flexWrap: 'wrap', width: '100%' }}>
      <input
        type="date"
        className="form-control"
        style={{ ...ctrlStyle, flex: '1 1 122px' }}
        value={datePart}
        onChange={(e) => emit(e.target.value, h12, minVal, ampm)}
      />
      <select
        className="form-control"
        style={{ ...ctrlStyle, width: compact ? '54px' : '62px', flexShrink: 0 }}
        value={h12}
        onChange={(e) => emit(datePart, Number(e.target.value), minVal, ampm)}
        aria-label="Hour"
      >
        {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((hr) => (
          <option key={hr} value={hr}>
            {String(hr).padStart(2, '0')}
          </option>
        ))}
      </select>
      <select
        className="form-control"
        style={{ ...ctrlStyle, width: compact ? '54px' : '62px', flexShrink: 0 }}
        value={minVal}
        onChange={(e) => emit(datePart, h12, Number(e.target.value), ampm)}
        aria-label="Minute"
      >
        {Array.from({ length: 60 }, (_, i) => i).map((mn) => (
          <option key={mn} value={mn}>
            {String(mn).padStart(2, '0')}
          </option>
        ))}
      </select>
      <select
        className="form-control"
        style={{ ...ctrlStyle, width: compact ? '60px' : '68px', flexShrink: 0, fontWeight: 700, color: '#1D4ED8' }}
        value={ampm}
        onChange={(e) => emit(datePart, h12, minVal, e.target.value as 'AM' | 'PM')}
        aria-label="AM or PM"
      >
        <option value="AM">AM</option>
        <option value="PM">PM</option>
      </select>
    </div>
  );
}

export function VirtualTourManager({
  leads = [],
  schools = [],
  onRefresh,
  onShowToast,
}: {
  leads?: any[];
  schools?: any[];
  onRefresh: () => void;
  onShowToast: (m: string, t?: 'success' | 'danger' | 'warning') => void;
}) {
  const { user } = useAuthStore();
  const isSuperAdmin = hasRole(user?.role, 'SUPER_ADMIN');
  const [tours, setTours] = useState<TourItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [deletingTourId, setDeletingTourId] = useState<string | null>(null);
  const [filterType, setFilterType] = useState<'ALL' | 'CONFERENCE_CALL' | 'ONLINE_ZOOM' | 'VISIT_PHYSICAL' | 'RESCHEDULED'>('ALL');

  const handleDeleteTour = async (tour: TourItem) => {
    if (!isSuperAdmin) return;
    const label = tour.tourType === 'CONFERENCE_CALL' ? 'Con Call' : 'Visit / Tour';
    const student = tour.lead?.studentName || 'Student';
    if (!window.confirm(`Delete this ${label} for ${student} (${tour.schoolName || tour.school?.name || 'School'})?`)) {
      return;
    }
    setDeletingTourId(tour.id);
    try {
      await apiCall(`/applications/tours/${tour.id}`, 'DELETE');
      onShowToast(`${label} for ${student} deleted successfully!`, 'success');
      fetchTours();
      onRefresh();
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to delete entry.', 'danger');
    } finally {
      setDeletingTourId(null);
    }
  };

  // Schedule modal
  const [showScheduleModal, setShowScheduleModal] = useState(false);
  const [showConCallView, setShowConCallView] = useState(false);
  const [newLeadId, setNewLeadId] = useState('');
  const [newSchoolId, setNewSchoolId] = useState('');
  const [newTourType, setNewTourType] = useState<'CONFERENCE_CALL' | 'ONLINE_ZOOM' | 'VISIT_PHYSICAL' | 'RESCHEDULED'>('CONFERENCE_CALL');
  const [conCallSubType, setConCallSubType] = useState<'CON_CALL' | 'WHATSAPP_CONF' | 'MANAGER_CONF'>('CON_CALL');
  const [newConCallMode, setNewConCallMode] = useState<ConCallMode>('NORMAL_CALL');
  const [rescheduleMode, setRescheduleMode] = useState<'ONLINE' | 'OFFLINE'>('ONLINE');
  const [rescheduleReason, setRescheduleReason] = useState('Missed Previous Online Zoom (No-Show)');
  const [newScheduledAt, setNewScheduledAt] = useState(
    new Date(Date.now() + 86400000).toISOString().slice(0, 16)
  );
  const [newZoomUrl, setNewZoomUrl] = useState('');
  const [scheduling, setScheduling] = useState(false);
  const [selectedLeadDetail, setSelectedLeadDetail] = useState<any | null>(null);
  const [loadingLeadSchools, setLoadingLeadSchools] = useState(false);
  const [leadDropdownOpen, setLeadDropdownOpen] = useState(false);
  const [leadSearchQuery, setLeadSearchQuery] = useState('');
  const [schoolDropdownOpen, setSchoolDropdownOpen] = useState(false);
  const [schoolSearchQuery, setSchoolSearchQuery] = useState('');
  const [showAllAreaSchools, setShowAllAreaSchools] = useState(false);

  // Manual Send Google Meet / Zoom Link Modal (Manager)
  const [linkModalTour, setLinkModalTour] = useState<TourItem | null>(null);
  const [manualMeetLink, setManualMeetLink] = useState('');
  const [manualLinkTime, setManualLinkTime] = useState('');
  const [sendingLink, setSendingLink] = useState(false);

  // Manual Send School Address Modal (Manager - Offline Visit)
  const [addressModalTour, setAddressModalTour] = useState<TourItem | null>(null);
  const [manualAddress, setManualAddress] = useState('');
  const [manualAddressTime, setManualAddressTime] = useState('');
  const [manualAddressNotes, setManualAddressNotes] = useState('');
  const [sendingAddress, setSendingAddress] = useState(false);

  // Post-Tour Feedback Modal
  const [completingTour, setCompletingTour] = useState<TourItem | null>(null);

  // Con Call Dual Feedback Modal (Parent Feedback + School Feedback + Tags + Alternative School)
  const [conCallFeedbackTour, setConCallFeedbackTour] = useState<TourItem | null>(null);
  const [ccParentFeedback, setCcParentFeedback] = useState('');
  const [ccSchoolFeedback, setCcSchoolFeedback] = useState('');
  const [ccParentConcerns, setCcParentConcerns] = useState<string[]>([]);
  const [ccSchoolRemarks, setCcSchoolRemarks] = useState<string[]>([]);
  const [ccOutcome, setCcOutcome] = useState<ConCallOutcome>('INTERESTED_VISIT');
  const [ccAltSchoolId, setCcAltSchoolId] = useState('');
  const [ccAltSchoolSearch, setCcAltSchoolSearch] = useState('');
  const [ccAltDropdownOpen, setCcAltDropdownOpen] = useState(false);
  const [savingConCallFeedback, setSavingConCallFeedback] = useState(false);

  // Inline Edit Scheduled Date & Time on Card
  const [editingTimeTourId, setEditingTimeTourId] = useState<string | null>(null);
  const [editingTimeValue, setEditingTimeValue] = useState<string>('');
  const [savingEditedTime, setSavingEditedTime] = useState(false);

  const handleSaveEditedScheduledTime = async (tour: TourItem) => {
    if (!editingTimeValue) {
      onShowToast('Please pick a valid date & time.', 'warning');
      return;
    }
    setSavingEditedTime(true);
    try {
      await apiCall(`/applications/tours/${tour.id}/reschedule-time`, 'PATCH', {
        scheduledAt: new Date(editingTimeValue).toISOString(),
      });
      onShowToast('Scheduled Date & Time updated successfully!', 'success');
      setEditingTimeTourId(null);
      setEditingTimeValue('');
      fetchTours();
      onRefresh();
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to update scheduled time.', 'danger');
    } finally {
      setSavingEditedTime(false);
    }
  };

  // Inline Visit Mode & Date inside the same Con Call Card (NO duplicate boxes!)
  const [inlineVisitModeMap, setInlineVisitModeMap] = useState<Record<string, InlineVisitMode>>({});
  const [inlineVisitDateMap, setInlineVisitDateMap] = useState<Record<string, string>>({});
  const [savingInlineVisitId, setSavingInlineVisitId] = useState<string | null>(null);

  // Fill Visit Feedback & Response Modal (Visit Status + Parent Response + School Response + Final Decision -> Fees)
  const [visitFeedbackTour, setVisitFeedbackTour] = useState<TourItem | null>(null);
  const [vfStatus, setVfStatus] = useState<InlineVisitStatus>('COMPLETED');
  const [vfParentRating, setVfParentRating] = useState<InlineVisitParentRating>('LIKED');
  const [vfParentNote, setVfParentNote] = useState('');
  const [vfSchoolResponse, setVfSchoolResponse] = useState<InlineVisitSchoolResponse>('SEAT_AVAILABLE');
  const [vfSchoolNote, setVfSchoolNote] = useState('');
  const [vfFinalDecision, setVfFinalDecision] = useState<InlineVisitFinalDecision>('ADMISSION_CONFIRMED');
  const [vfAltSchoolId, setVfAltSchoolId] = useState('');
  const [vfAltSchoolSearch, setVfAltSchoolSearch] = useState('');
  const [vfAltDropdownOpen, setVfAltDropdownOpen] = useState(false);
  const [savingVisitFeedback, setSavingVisitFeedback] = useState(false);

  const handleSaveInlineVisitSchedule = async (tour: TourItem, mode: InlineVisitMode, dtStr: string) => {
    if (!dtStr) {
      onShowToast('Please choose Date & Time for the visit.', 'warning');
      return;
    }
    setSavingInlineVisitId(tour.id);
    try {
      await apiCall(`/applications/tours/${tour.id}/inline-visit`, 'PATCH', {
        mode,
        scheduledAt: new Date(dtStr).toISOString(),
        status: 'SCHEDULED',
      });
      onShowToast(
        `${mode === 'OFFLINE_CAMPUS' ? 'Offline Campus Visit' : 'Online Visit (Zoom)'} saved inside this card & synced to Student + School Dossiers!`,
        'success',
      );
      fetchTours();
      onRefresh();
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to save visit schedule.', 'danger');
    } finally {
      setSavingInlineVisitId(null);
    }
  };

  const handleOpenVisitFeedbackModal = (tour: TourItem) => {
    const parsed = parseConCallPayload(tour.postTourFeedback);
    const v = parsed.visit || {};
    setVisitFeedbackTour(tour);
    setVfStatus((v.status && v.status !== 'SCHEDULED' ? v.status : 'COMPLETED') as InlineVisitStatus);
    setVfParentRating(v.parentRating || 'LIKED');
    setVfParentNote(v.parentNote || '');
    setVfSchoolResponse(v.schoolResponse || 'SEAT_AVAILABLE');
    setVfSchoolNote(v.schoolNote || '');
    setVfFinalDecision(v.finalDecision || 'ADMISSION_CONFIRMED');
    setVfAltSchoolId(v.alternativeSchoolId || '');
    setVfAltSchoolSearch(v.alternativeSchoolName || '');
    setVfAltDropdownOpen(false);
  };

  const handleSubmitVisitFeedback = async (e: React.FormEvent, openFeesAfter = false) => {
    e.preventDefault();
    if (!visitFeedbackTour) return;
    const altSc = vfFinalDecision === 'TRY_ANOTHER_SCHOOL' ? schools.find((s) => s.id === vfAltSchoolId) : null;
    if (vfFinalDecision === 'TRY_ANOTHER_SCHOOL' && !altSc) {
      onShowToast('Please select an alternative school to suggest.', 'warning');
      return;
    }
    const parsed = parseConCallPayload(visitFeedbackTour.postTourFeedback);
    const mode = inlineVisitModeMap[visitFeedbackTour.id] || parsed.visit?.mode || 'ONLINE_ZOOM';
    setSavingVisitFeedback(true);
    try {
      await apiCall(`/applications/tours/${visitFeedbackTour.id}/inline-visit`, 'PATCH', {
        mode,
        status: vfStatus,
        parentRating: vfParentRating,
        parentNote: vfParentNote.trim(),
        schoolResponse: vfSchoolResponse,
        schoolNote: vfSchoolNote.trim(),
        finalDecision: vfFinalDecision,
        alternativeSchoolId: altSc?.id || '',
        alternativeSchoolName: altSc?.name || '',
      });
      if (altSc && visitFeedbackTour.leadId) {
        await apiCall(`/leads/${visitFeedbackTour.leadId}/shortlist`, 'POST', {
          school_id: altSc.id,
          priority_rank: 1,
        }).catch(() => {});
      }
      const targetTour = visitFeedbackTour;
      setVisitFeedbackTour(null);
      onShowToast('Visit Feedback & Response saved to Student & School Dossiers!', 'success');
      fetchTours();
      onRefresh();
      if (openFeesAfter || vfFinalDecision === 'ADMISSION_CONFIRMED') {
        setCompletingTour(targetTour);
      }
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to save visit feedback.', 'danger');
    } finally {
      setSavingVisitFeedback(false);
    }
  };

  // Active Con Call Session Tracker (Live Timer + 1-Min Minimum Unlock — Feedback opens ONLY after clicking End Call!)
  const [activeConCall, setActiveConCall] = useState<{
    tour: TourItem;
    parentDialed: boolean;
    schoolDialed: boolean;
    channel: 'NORMAL' | 'WHATSAPP';
    parentPhone: string;
    schoolPhone: string;
    startedAt: number;
  } | null>(null);
  const [activeConCallSec, setActiveConCallSec] = useState(0);
  const [conCallDurationSec, setConCallDurationSec] = useState(0);
  const [sendingBothRemId, setSendingBothRemId] = useState<string | null>(null);

  const handleOpenConCallFeedback = (tour: TourItem, durationSec = 0) => {
    const parsed = parseConCallPayload(tour.postTourFeedback);
    setConCallFeedbackTour(tour);
    setConCallDurationSec(durationSec || parsed.callDurationSec || 0);
    setCcParentFeedback(parsed.parentFeedback || '');
    setCcSchoolFeedback(parsed.schoolFeedback || '');
    setCcParentConcerns(Array.isArray(parsed.parentConcerns) ? parsed.parentConcerns : []);
    setCcSchoolRemarks(Array.isArray(parsed.schoolRemarks) ? parsed.schoolRemarks : []);
    setCcOutcome(parsed.outcome || 'INTERESTED_VISIT');
    setCcAltSchoolId(parsed.alternativeSchoolId || '');
    setCcAltSchoolSearch(parsed.alternativeSchoolName || '');
    setCcAltDropdownOpen(false);
  };

  // Live 1-second timer while Con Call is active (NEVER auto-opens feedback on focus!)
  useEffect(() => {
    if (!activeConCall) {
      setActiveConCallSec(0);
      return;
    }
    setActiveConCallSec(Math.max(0, Math.floor((Date.now() - activeConCall.startedAt) / 1000)));
    const timer = setInterval(() => {
      setActiveConCallSec(Math.max(0, Math.floor((Date.now() - activeConCall.startedAt) / 1000)));
    }, 1000);
    return () => clearInterval(timer);
  }, [activeConCall]);

  const handleConCallDialStep = (
    tour: TourItem,
    party: 'PARENT' | 'SCHOOL',
    channel: 'NORMAL' | 'WHATSAPP',
    parentPhone: string,
    schoolPhone: string,
  ) => {
    setActiveConCall((prev) => {
      const sameTour = prev && prev.tour.id === tour.id;
      return {
        tour,
        parentDialed: party === 'PARENT' ? true : Boolean(sameTour && prev.parentDialed),
        schoolDialed: party === 'SCHOOL' ? true : Boolean(sameTour && prev.schoolDialed),
        channel,
        parentPhone,
        schoolPhone,
        startedAt: sameTour ? prev.startedAt : Date.now(),
      };
    });
    if (party === 'PARENT') {
      onShowToast('Con Call timer started! Come back to CRM & tap "Call School" to merge school into the call.', 'success');
    } else {
      onShowToast('School added to Con Call! Tap "End Call & Fill Feedback" once call completes (min 1 min).', 'success');
    }
  };

  const handleSendConCallReminderBoth = async (
    tour: TourItem,
    parentCleanPhone: string,
    schoolCleanPhone: string,
  ) => {
    const parentName = tour.lead?.parentName || 'Parent';
    const studentName = tour.lead?.studentName || 'Student';
    const schoolName = tour.schoolName || tour.school?.name || 'School';
    const timeStr = new Date(tour.scheduledAt).toLocaleString('en-IN', {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });
    const parentMsg =
      `Hello ${parentName},\n\n` +
      `*Conference Call Reminder:* Your BoardingEdu *Con Call* with *${schoolName}* for *${studentName}* is scheduled at *${timeStr}*.\n\n` +
      `Our Manager is about to connect you with the school admissions team. Please keep your phone ready!`;
    const schoolMsg =
      `Hello *${schoolName} Admissions Team*,\n\n` +
      `*Conference Call Reminder:* Your BoardingEdu *Con Call* with Parent *${parentName}* (Student: *${studentName}*) is scheduled at *${timeStr}*.\n\n` +
      `Our Manager is about to connect the conference call. Please stay available!`;

    setSendingBothRemId(tour.id);
    try {
      let botSent = 0;
      if (parentCleanPhone.length === 10) {
        const pRes = await apiCall('/whatsapp/bot/send-direct', 'POST', {
          phone: `91${parentCleanPhone}`,
          message: parentMsg,
          leadId: tour.leadId,
        }).catch(() => null);
        if (pRes?.success || pRes?.sent || pRes?.data?.sent) botSent += 1;
      }
      if (schoolCleanPhone.length === 10) {
        const sRes = await apiCall('/whatsapp/bot/send-direct', 'POST', {
          phone: `91${schoolCleanPhone}`,
          message: schoolMsg,
          leadId: tour.leadId,
        }).catch(() => null);
        if (sRes?.success || sRes?.sent || sRes?.data?.sent) botSent += 1;
      }

      if (botSent > 0) {
        onShowToast(
          `WhatsApp reminder sent directly to ${botSent === 2 ? 'both Parent & School' : 'recipient'}!`,
          'success',
        );
      } else {
        if (parentCleanPhone.length === 10) {
          window.open(
            `https://wa.me/91${parentCleanPhone}?text=${encodeURIComponent(parentMsg)}`,
            '_blank',
            'noopener,noreferrer',
          );
        }
        onShowToast(
          'WhatsApp Bot is not connected — opened WhatsApp for Parent. Tap "WA School" to notify school too!',
          'warning',
        );
      }
    } finally {
      setSendingBothRemId(null);
    }
  };

  const handleSubmitConCallFeedback = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!conCallFeedbackTour) return;
    if (!ccParentFeedback.trim() && !ccSchoolFeedback.trim()) {
      onShowToast('Please enter Parent Feedback or School Feedback.', 'warning');
      return;
    }
    const altSchoolObj =
      ccOutcome === 'SUGGEST_ANOTHER_SCHOOL'
        ? schools.find((s) => s.id === ccAltSchoolId)
        : null;
    if (ccOutcome === 'SUGGEST_ANOTHER_SCHOOL' && !altSchoolObj) {
      onShowToast('Please select an Alternative Partner School to recommend.', 'warning');
      return;
    }
    const parsed = parseConCallPayload(conCallFeedbackTour.postTourFeedback);
    setSavingConCallFeedback(true);
    try {
      await apiCall(`/applications/tours/${conCallFeedbackTour.id}/complete`, 'POST', {
        proceedAdmission: false,
        conCallMode: parsed.conCallMode || 'NORMAL_CALL',
        parentFeedback: ccParentFeedback.trim(),
        schoolFeedback: ccSchoolFeedback.trim(),
        parentConcerns: ccParentConcerns,
        schoolRemarks: ccSchoolRemarks,
        outcome: ccOutcome,
        alternativeSchoolId: altSchoolObj?.id || '',
        alternativeSchoolName: altSchoolObj?.name || '',
        callDurationSec: conCallDurationSec || 0,
        feedback: `Parent: ${ccParentFeedback.trim()} | School: ${ccSchoolFeedback.trim()}`,
      });
      if (altSchoolObj && conCallFeedbackTour.leadId) {
        await apiCall(`/leads/${conCallFeedbackTour.leadId}/shortlist`, 'POST', {
          school_id: altSchoolObj.id,
          priority_rank: 1,
        }).catch(() => {});
      }
      onShowToast('Con Call feedback saved to both Student Dossier & School Dossier!', 'success');
      setConCallFeedbackTour(null);
      setCcParentFeedback('');
      setCcSchoolFeedback('');
      setCcParentConcerns([]);
      setCcSchoolRemarks([]);
      setCcAltSchoolId('');
      setCcAltSchoolSearch('');
      fetchTours();
      onRefresh();
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to save Con Call feedback.', 'danger');
    } finally {
      setSavingConCallFeedback(false);
    }
  };

  const fetchTours = async () => {
    setLoading(true);
    try {
      const res = await apiCall('/applications/tours/upcoming');
      const list = Array.isArray(res) ? res : res?.data || [];
      setTours(list);
    } catch (err: any) {
      // quiet fail or toast
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchTours();
  }, []);

  // Leads that already have an active card below (hide them when scheduling a fresh lead)
  const existingTourLeadIds = React.useMemo(() => {
    const set = new Set<string>();
    for (const t of tours) {
      if (t.leadId && String(t.status || '').toUpperCase() !== 'CANCELLED') {
        set.add(t.leadId);
      }
    }
    return set;
  }, [tours]);

  // Leads that already have an Online/Offline Visit card or inline visit
  const existingVisitLeadIds = React.useMemo(() => {
    const set = new Set<string>();
    for (const t of tours) {
      if (!t.leadId || String(t.status || '').toUpperCase() === 'CANCELLED') continue;
      if (t.tourType === 'ONLINE_ZOOM' || t.tourType === 'VISIT_PHYSICAL' || t.tourType === 'OFFLINE_CAMPUS') {
        set.add(t.leadId);
      } else if (t.tourType === 'CONFERENCE_CALL') {
        const parsed = parseConCallPayload(t.postTourFeedback);
        if (parsed.visit?.scheduledAt) set.add(t.leadId);
      }
    }
    return set;
  }, [tours]);

  // Leads that have at least one Conference Call (Con Call) — required before Online/Offline School Visit
  const conCallLeadIds = React.useMemo(() => {
    const set = new Set<string>();
    for (const t of tours) {
      if (t.tourType === 'CONFERENCE_CALL' && t.leadId) set.add(t.leadId);
    }
    return set;
  }, [tours]);

  const requiresConCallLead =
    !showConCallView && (newTourType === 'ONLINE_ZOOM' || newTourType === 'VISIT_PHYSICAL');

  const modalSelectableLeads = React.useMemo(() => {
    const sortedLeads = [...leads].sort((a, b) => {
      const tA = new Date(a.createdAt || a.updatedAt || 0).getTime();
      const tB = new Date(b.createdAt || b.updatedAt || 0).getTime();
      return tB - tA;
    });
    if (newTourType === 'RESCHEDULED') return sortedLeads;
    if (requiresConCallLead) {
      return sortedLeads.filter((l) => conCallLeadIds.has(l.id) && !existingVisitLeadIds.has(l.id));
    }
    // Fresh / new leads only (exclude leads that already have a card below)
    return sortedLeads.filter((l) => !existingTourLeadIds.has(l.id));
  }, [leads, newTourType, requiresConCallLead, conCallLeadIds, existingTourLeadIds, existingVisitLeadIds]);

  const handleScheduleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newLeadId) {
      onShowToast('Please select a student lead.', 'warning');
      return;
    }
    if (
      (newTourType === 'ONLINE_ZOOM' || newTourType === 'VISIT_PHYSICAL') &&
      !conCallLeadIds.has(newLeadId)
    ) {
      onShowToast(
        'Con Call required first: Only parents who have had a Con Call can schedule an Online or Offline School Visit.',
        'warning',
      );
      return;
    }
    if (newTourType !== 'RESCHEDULED') {
      const selectedScObj = schools.find((s) => s.id === newSchoolId);
      const selectedScNameLower = String(selectedScObj?.name || '').trim().toLowerCase();
      const existingDup = tours.find((t) => {
        if (t.leadId !== newLeadId || t.tourType !== newTourType) return false;
        if (String(t.status || '').toUpperCase() === 'CANCELLED') return false;
        if (newSchoolId && t.schoolId) return t.schoolId === newSchoolId;
        if (selectedScNameLower && (t.schoolName || t.school?.name)) {
          return String(t.schoolName || t.school?.name).trim().toLowerCase() === selectedScNameLower;
        }
        return !newSchoolId;
      });
      if (existingDup) {
        onShowToast(
          `Already scheduled for this student & school! Use the "Edit" button on the existing card to change the date & time.`,
          'warning',
        );
        return;
      }
    }
    setScheduling(true);
    try {
      const selectedSchool = schools.find((s) => s.id === newSchoolId);
      const isConCall = newTourType === 'CONFERENCE_CALL';
      const isOnlineEffective =
        newTourType === 'ONLINE_ZOOM' ||
        (newTourType === 'RESCHEDULED' && rescheduleMode === 'ONLINE') ||
        isConCall;
      const reasonText =
        newTourType === 'RESCHEDULED'
          ? `[${rescheduleMode === 'ONLINE' ? 'Online Zoom' : 'Offline Campus'} Reschedule] ${rescheduleReason}`
          : undefined;
      const effectiveConCallMode: ConCallMode =
        conCallSubType === 'WHATSAPP_CONF' ? 'WHATSAPP_CALL' : newConCallMode;
      await apiCall('/applications/tours/schedule', 'POST', {
        leadId: newLeadId,
        schoolId: newSchoolId || undefined,
        schoolName: selectedSchool?.name || undefined,
        tourType: newTourType,
        conCallMode: isConCall ? effectiveConCallMode : undefined,
        scheduledAt: new Date(newScheduledAt).toISOString(),
        zoomMeetingUrl: isOnlineEffective ? newZoomUrl : undefined,
        rescheduleReason: reasonText,
      });
      onShowToast(
        `${
          isConCall
            ? `Con Call (${CONCALL_MODE_META[effectiveConCallMode].shortLabel})`
            : newTourType === 'RESCHEDULED'
            ? 'Revisit / Reschedule'
            : newTourType === 'ONLINE_ZOOM'
            ? 'Virtual Zoom Tour'
            : 'Campus Visit'
        } scheduled! Parent & Manager notified.`,
        'success'
      );
      setShowScheduleModal(false);
      setShowConCallView(false);
      fetchTours();
      onRefresh();
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to schedule tour.', 'danger');
    } finally {
      setScheduling(false);
    }
  };

  const getTimeBadge = (isoDate: string) => {
    const diff = new Date(isoDate).getTime() - Date.now();
    const diffMins = Math.round(diff / 60000);
    if (diffMins < 0) {
      return { text: 'Past Tour', icon: 'clock', color: '#64748B', bg: '#F1F5F9' };
    }
    if (diffMins <= 15) {
      return { text: `In ${diffMins} mins!`, icon: 'alert', color: '#DC2626', bg: '#FEE2E2' };
    }
    if (diffMins <= 60) {
      return { text: `In ${diffMins} mins`, icon: 'clock', color: '#D97706', bg: '#FEF3C7' };
    }
    if (diffMins <= 1440) {
      const hrs = Math.round(diffMins / 60);
      return { text: `In ${hrs} hours`, icon: 'calendar', color: '#2563EB', bg: '#EFF6FF' };
    }
    const days = Math.round(diffMins / 1440);
    return { text: `In ${days} days`, icon: 'calendar', color: '#475569', bg: '#F8FAFC' };
  };

  const handleSendManualLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!linkModalTour) return;
    if (!manualMeetLink.trim()) {
      onShowToast('Please paste a Google Meet or Zoom link.', 'warning');
      return;
    }
    setSendingLink(true);
    try {
      const res = await apiCall(`/applications/tours/${linkModalTour.id}/send-link`, 'PATCH', {
        meetingLink: manualMeetLink.trim(),
        scheduledAt: manualLinkTime ? new Date(manualLinkTime).toISOString() : undefined,
      });
      onShowToast(res?.message || 'Meeting link saved & sent to parent!', 'success');
      if (!res?.delivered && res?.waMeUrl) {
        window.open(res.waMeUrl, '_blank');
      }
      setLinkModalTour(null);
      setManualMeetLink('');
      fetchTours();
      onRefresh();
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to send meeting link.', 'danger');
    } finally {
      setSendingLink(false);
    }
  };

  const handleSendManualAddress = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!addressModalTour) return;
    if (!manualAddress.trim()) {
      onShowToast('Please enter the school campus address.', 'warning');
      return;
    }
    setSendingAddress(true);
    try {
      const res = await apiCall(`/applications/tours/${addressModalTour.id}/send-address`, 'PATCH', {
        address: manualAddress.trim(),
        scheduledAt: manualAddressTime ? new Date(manualAddressTime).toISOString() : undefined,
        notes: manualAddressNotes.trim(),
      });
      onShowToast(res?.message || 'School address sent to parent on WhatsApp!', 'success');
      if (!res?.delivered && res?.waMeUrl) {
        window.open(res.waMeUrl, '_blank');
      }
      setAddressModalTour(null);
      setManualAddress('');
      setManualAddressNotes('');
      fetchTours();
      onRefresh();
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to send school address.', 'danger');
    } finally {
      setSendingAddress(false);
    }
  };

  const filteredTours = tours
    .filter((t) => {
      if (filterType === 'ALL') return true;
      if (filterType === 'VISIT_PHYSICAL') {
        return t.tourType === 'VISIT_PHYSICAL' || t.tourType === 'OFFLINE_CAMPUS';
      }
      if (filterType === 'RESCHEDULED') {
        return t.tourType === 'RESCHEDULED';
      }
      return t.tourType === filterType;
    })
    .sort((a: any, b: any) => {
      const tA = new Date(a.createdAt || a.updatedAt || a.scheduledAt || 0).getTime();
      const tB = new Date(b.createdAt || b.updatedAt || b.scheduledAt || 0).getTime();
      return tB - tA;
    });

  // Track how many DIFFERENT schools each lead has viewed / rescheduled without proceeding (3+ => Genuine Lead Warning)
  const leadSchoolStats = React.useMemo(() => {
    const map = new Map<string, { schools: Set<string>; hasProceeded: boolean; totalTours: number }>();
    for (const t of tours) {
      if (!t.leadId) continue;
      if (!map.has(t.leadId)) {
        map.set(t.leadId, { schools: new Set<string>(), hasProceeded: false, totalTours: 0 });
      }
      const entry = map.get(t.leadId)!;
      entry.totalTours += 1;
      if (t.proceedAdmission === true) entry.hasProceeded = true;
      const sName = String(t.schoolName || t.school?.name || '').trim();
      if (sName && sName.toLowerCase() !== 'boarding school') {
        entry.schools.add(sName);
      }
    }
    return map;
  }, [tours]);

  // Strictly filter Partner Schools by the selected student lead's preferred area/city/state (Image 1 fix)
  const selectedLeadObj = leads.find((l) => l.id === newLeadId);
  const selectedLeadAreaLabel = React.useMemo(() => {
    if (!selectedLeadObj) return '';
    return String(
      selectedLeadObj.preferredLocation ||
        selectedLeadObj.city ||
        selectedLeadObj.state ||
        selectedLeadObj.remarksJson?.state ||
        ''
    ).trim();
  }, [selectedLeadObj]);

  const filteredModalSchools = React.useMemo(() => {
    if (!selectedLeadObj || !selectedLeadAreaLabel) return schools;
    const rawLoc = selectedLeadAreaLabel;
    const parenMatch = rawLoc.match(/\(([^)]+)\)/);
    const statesFromParen = parenMatch
      ? parenMatch[1].split(/[,&]/).map((s) => s.trim().toLowerCase()).filter(Boolean)
      : [];
    const fallbackState = String(selectedLeadObj.state || selectedLeadObj.remarksJson?.state || '').trim().toLowerCase();
    const states = statesFromParen.length > 0 ? statesFromParen : (fallbackState ? [fallbackState] : []);
    const citiesPart = parenMatch ? rawLoc.slice(0, parenMatch.index).trim() : rawLoc;
    const tokens = citiesPart
      .split(/[,/|]/)
      .map((t) => t.trim().toLowerCase())
      .filter((t) => t.length >= 2);

    const escapeRx = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const matched = schools.filter((sc: any) => {
      const scCity = String(sc.city || '').trim().toLowerCase();
      const scState = String(sc.state || '').trim().toLowerCase();
      if (states.length > 0 && scState && !states.some((st) => scState === st || scState.includes(st) || st.includes(scState))) {
        return false;
      }
      if (tokens.length > 0) {
        const cityHit = tokens.some((tok) => {
          if (scCity === tok || scState === tok) return true;
          const rx = new RegExp(`\\b${escapeRx(tok)}\\b`, 'i');
          return rx.test(scCity) || rx.test(scState);
        });
        if (cityHit) return true;
      }
      if (states.length > 0 && scState) {
        return states.some((st) => scState === st || scState.includes(st) || st.includes(scState));
      }
      return false;
    });
    return matched;
  }, [schools, selectedLeadObj, selectedLeadAreaLabel]);

  // Fetch full lead details (shortlists, WhatsApp logs, remarks) when a lead is selected in Schedule modal
  useEffect(() => {
    if (!showScheduleModal || !newLeadId) {
      setSelectedLeadDetail(null);
      setSchoolDropdownOpen(false);
      setSchoolSearchQuery('');
      setShowAllAreaSchools(false);
      return;
    }
    let cancelled = false;
    setLoadingLeadSchools(true);
    setShowAllAreaSchools(false);
    setSchoolSearchQuery('');
    apiCall(`/leads/${newLeadId}`)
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
  }, [showScheduleModal, newLeadId]);

  // Schools sent on WhatsApp or shortlisted for the selected parent (WhatsApp-sent FIRST, then Shortlisted)
  const parentSharedSchools = React.useMemo(() => {
    if (!selectedLeadObj) return [] as Array<{ school: any; tag: string }>;
    const detail = selectedLeadDetail && selectedLeadDetail.id === selectedLeadObj.id ? selectedLeadDetail : selectedLeadObj;
    const foundMap = new Map<string, { school: any; tag: string }>();

    const addMatch = (sc: any, tag: string) => {
      if (!sc?.id) return;
      if (!foundMap.has(sc.id)) {
        foundMap.set(sc.id, { school: sc, tag });
      }
    };

    // 1. Schools sent on WhatsApp to this parent FIRST (match longest names first & mask matched spans to avoid false substring hits like "Shri Ram Centennial" inside "Viraj Shri Ram Centennial")
    const waLogs = Array.isArray(detail?.whatsappLogs) ? detail.whatsappLogs : [];
    const waTextRaw = waLogs
      .map((w: any) => String(w.messageBody || w.message || ''))
      .join('\n')
      .toLowerCase();

    if (waTextRaw.trim()) {
      let remainingText = waTextRaw;
      const schoolsByLen = [...schools].sort(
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
        schools.find((s) => s.id === (sl.schoolId || sl.school?.id)) ||
        (sl.school?.id ? sl.school : null);
      if (sc) addMatch(sc, 'Shortlisted');
    }

    // 3. Applications for this lead
    const apps = Array.isArray(detail?.applications) ? detail.applications : [];
    for (const app of apps) {
      const sc = schools.find((s) => s.id === (app.schoolId || app.school?.id));
      if (sc) addMatch(sc, 'Shortlisted');
    }

    return Array.from(foundMap.values());
  }, [selectedLeadObj, selectedLeadDetail, schools]);

  // Combined ordered list: Top = WhatsApp-sent & Shortlisted schools, Bottom = Remaining schools in parent's selected area
  const groupedModalSchools = React.useMemo(() => {
    const q = schoolSearchQuery.trim().toLowerCase();
    const matchesSearch = (sc: any) =>
      !q || `${sc.name || ''} ${sc.city || ''} ${sc.state || ''}`.toLowerCase().includes(q);

    const topShared = parentSharedSchools.filter(({ school }) => matchesSearch(school));
    const sharedIds = new Set(parentSharedSchools.map((p) => p.school.id));

    const areaList = (showAllAreaSchools ? schools : filteredModalSchools)
      .filter((s) => !sharedIds.has(s.id) && matchesSearch(s))
      .map((s) => ({ school: s, tag: undefined as string | undefined }));

    return { topShared, areaList, totalCount: topShared.length + areaList.length };
  }, [parentSharedSchools, showAllAreaSchools, filteredModalSchools, schools, schoolSearchQuery]);

  const selectedModalSchoolObj = React.useMemo(() => {
    if (!newSchoolId) return null;
    return (
      schools.find((s) => s.id === newSchoolId) ||
      parentSharedSchools.find((p) => p.school.id === newSchoolId)?.school ||
      null
    );
  }, [newSchoolId, schools, parentSharedSchools]);

  const handleOpenRescheduleForTour = (tour: TourItem) => {
    setNewLeadId(tour.leadId);
    setNewSchoolId('');
    setNewTourType('RESCHEDULED');
    const wasOffline = tour.tourType === 'VISIT_PHYSICAL' || tour.tourType === 'OFFLINE_CAMPUS';
    setRescheduleMode(wasOffline ? 'OFFLINE' : 'ONLINE');
    setRescheduleReason(
      wasOffline
        ? 'Missed Previous Offline Campus Visit'
        : 'Missed Previous Online Zoom (No-Show)'
    );
    setNewZoomUrl(tour.zoomMeetingUrl || '');
    setNewScheduledAt(new Date(Date.now() + 86400000).toISOString().slice(0, 16));
    setShowScheduleModal(true);
  };

  return (
    <div>
      {/* Header action strip */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '12px',
          marginBottom: '16px',
        }}
      >
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <button
            className={`btn btn-sm ${filterType === 'ALL' ? 'btn-primary' : 'btn-outline'}`}
            onClick={() => setFilterType('ALL')}
          >
            All ({tours.length})
          </button>
          <button
            className={`btn btn-sm ${filterType === 'CONFERENCE_CALL' ? 'btn-primary' : 'btn-outline'}`}
            style={filterType === 'CONFERENCE_CALL' ? { background: '#0F766E', borderColor: '#0F766E' } : { borderColor: '#99F6E4', color: '#0F766E' }}
            onClick={() => setFilterType('CONFERENCE_CALL')}
          >
            <CrmIcon name="phone" size={14} style={{ marginRight: '6px' }} />
            Con Calls ({tours.filter((t) => t.tourType === 'CONFERENCE_CALL').length})
          </button>
          <button
            className={`btn btn-sm ${filterType === 'ONLINE_ZOOM' ? 'btn-primary' : 'btn-outline'}`}
            onClick={() => setFilterType('ONLINE_ZOOM')}
          >
            <CrmIcon name="video" size={14} style={{ marginRight: '6px' }} />
            Online Zoom ({tours.filter((t) => t.tourType === 'ONLINE_ZOOM').length})
          </button>
          <button
            className={`btn btn-sm ${filterType === 'VISIT_PHYSICAL' ? 'btn-primary' : 'btn-outline'}`}
            onClick={() => setFilterType('VISIT_PHYSICAL')}
          >
            <CrmIcon name="building" size={14} style={{ marginRight: '6px' }} />
            Campus Visits ({tours.filter((t) => t.tourType === 'VISIT_PHYSICAL' || t.tourType === 'OFFLINE_CAMPUS').length})
          </button>
          <button
            className={`btn btn-sm ${filterType === 'RESCHEDULED' ? 'btn-primary' : 'btn-outline'}`}
            onClick={() => setFilterType('RESCHEDULED')}
          >
            <CrmIcon name="refresh-cw" size={14} style={{ marginRight: '6px' }} />
            Rescheduled / Revisit ({tours.filter((t) => t.tourType === 'RESCHEDULED').length})
          </button>
        </div>

        <div style={{ display: 'flex', gap: '8px' }}>
          <button className="btn btn-sm btn-outline" onClick={fetchTours} disabled={loading}>
            <CrmIcon name="refresh-cw" size={14} /> Refresh
          </button>
          <button
            className="btn btn-sm btn-primary"
            onClick={() => {
              setNewLeadId('');
              setNewSchoolId('');
              setNewTourType('CONFERENCE_CALL');
              setShowConCallView(false);
              setShowScheduleModal(true);
            }}
          >
            <CrmIcon name="calendar" size={14} /> Schedule New Tour / Visit
          </button>
        </div>
      </div>

      {/* Floating Live Con Call Timer Banner (Exact same UX as Manager Lead Call — Feedback unlocks after 1 min & opens ONLY on End Call!) */}
      {activeConCall && (
        <div
          style={{
            position: 'fixed',
            bottom: '18px',
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 2600,
            background: '#0F172A',
            color: '#FFFFFF',
            padding: '12px 16px',
            borderRadius: '14px',
            boxShadow: '0 16px 40px rgba(15, 23, 42, 0.42)',
            border: activeConCallSec >= 60 ? '1.5px solid #22C55E' : '1.5px solid #F59E0B',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
            flexWrap: 'wrap',
            maxWidth: '94vw',
            width: 'max-content',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12.5px', fontWeight: 700, flexWrap: 'wrap' }}>
            <CrmIcon name="phone" size={16} color={activeConCallSec >= 60 ? '#4ADE80' : '#FBBF24'} />
            <span>
              Con Call in progress: {activeConCall.tour.lead?.studentName} &harr;{' '}
              {activeConCall.tour.schoolName || activeConCall.tour.school?.name || 'School'} •{' '}
              <span style={{ fontFamily: 'monospace', color: activeConCallSec >= 60 ? '#4ADE80' : '#FBBF24' }}>
                {String(Math.floor(activeConCallSec / 60)).padStart(2, '0')}:
                {String(activeConCallSec % 60).padStart(2, '0')}
              </span>
            </span>
            <span
              style={{
                fontSize: '11px',
                padding: '2px 8px',
                borderRadius: '999px',
                background: activeConCallSec >= 60 ? 'rgba(34,197,94,0.2)' : 'rgba(245,158,11,0.2)',
                color: activeConCallSec >= 60 ? '#86EFAC' : '#FDE68A',
                fontWeight: 700,
              }}
            >
              {activeConCallSec >= 60
                ? '✓ Feedback Unlocked (1m+)'
                : `Min 1 min needed (${60 - activeConCallSec}s left)`}
            </span>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            {activeConCall.schoolPhone.length === 10 && !activeConCall.schoolDialed && (
              <a
                href={
                  activeConCall.channel === 'WHATSAPP'
                    ? `https://wa.me/91${activeConCall.schoolPhone}`
                    : `tel:+91${activeConCall.schoolPhone}`
                }
                target={activeConCall.channel === 'WHATSAPP' ? '_blank' : undefined}
                rel={activeConCall.channel === 'WHATSAPP' ? 'noreferrer' : undefined}
                onClick={() =>
                  handleConCallDialStep(
                    activeConCall.tour,
                    'SCHOOL',
                    activeConCall.channel,
                    activeConCall.parentPhone,
                    activeConCall.schoolPhone,
                  )
                }
                style={{
                  background: '#2563EB',
                  color: '#FFFFFF',
                  padding: '7px 12px',
                  borderRadius: '8px',
                  fontSize: '12px',
                  fontWeight: 700,
                  textDecoration: 'none',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '5px',
                }}
              >
                <CrmIcon name={activeConCall.channel === 'WHATSAPP' ? 'whatsapp' : 'phone'} size={13} color="#FFFFFF" />
                {activeConCall.channel === 'WHATSAPP' ? 'Add School (WA)' : 'Call School'}
              </a>
            )}
            <button
              type="button"
              onClick={() => {
                const finalSec = Math.max(
                  activeConCallSec,
                  Math.floor((Date.now() - activeConCall.startedAt) / 1000),
                );
                if (finalSec < 60) {
                  onShowToast(
                    `Con Call abhi ${finalSec}s hui hai — feedback form 1 minute (${60 - finalSec}s baaki) ke baad unlock hoga!`,
                    'warning',
                  );
                  return;
                }
                const t = activeConCall.tour;
                setActiveConCall(null);
                setActiveConCallSec(0);
                handleOpenConCallFeedback(t, finalSec);
              }}
              style={{
                background: activeConCallSec >= 60 ? '#DC2626' : '#475569',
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
                setActiveConCall(null);
                setActiveConCallSec(0);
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

      {/* Info notice about 1-Hour Reminder & Manager Manual Link/Address */}
      <div
        style={{
          background: 'linear-gradient(90deg, #EFF6FF 0%, #F0FDF4 100%)',
          border: '1px solid #BFDBFE',
          borderRadius: '10px',
          padding: '12px 16px',
          marginBottom: '18px',
          display: 'flex',
          alignItems: 'center',
          gap: '12px',
          fontSize: '12.5px',
          color: '#1E3A8A',
        }}
      >
        <CrmIcon name="sparkles" size={20} color="#2563EB" />
        <div>
          <strong>1-Hour Automated Online Visit Reminders Active:</strong> Manager manually shares the <strong>Google Meet / Zoom link</strong> (for Online Visits) or <strong>School Address</strong> (for Offline Visits). <strong>1 hour before</strong> any Online Visit, the Manager gets a dashboard alert and the Parent automatically receives a WhatsApp reminder!
        </div>
      </div>

      {/* Tours Grid */}
      {filteredTours.length === 0 ? (
        <div
          style={{
            background: '#FFFFFF',
            borderRadius: '12px',
            border: '1px dashed #CBD5E1',
            padding: '40px 20px',
            textAlign: 'center',
            color: '#64748B',
          }}
        >
          <div style={{ marginBottom: '8px', display: 'flex', justifyContent: 'center' }}>
            <CrmIcon name="video" size={36} color="#94A3B8" />
          </div>
          <div style={{ fontWeight: 700, fontSize: '15px', color: '#1E293B', marginBottom: '4px' }}>
            No Virtual Tours Scheduled
          </div>
          <p style={{ fontSize: '13px', maxWidth: '420px', margin: '0 auto 16px' }}>
            When parents request school details on WhatsApp and select &quot;Online Tour&quot;, or when staff schedules a visit, they will automatically appear here.
          </p>
          <button className="btn btn-sm btn-primary" onClick={() => setShowScheduleModal(true)}>
            Schedule First Tour
          </button>
        </div>
      ) : (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 320px), 1fr))',
            gap: '16px',
          }}
        >
          {filteredTours.map((tour) => {
            const timeBadge = getTimeBadge(tour.scheduledAt);
            const isCompleted = tour.status === 'COMPLETED';
            const isConCall = tour.tourType === 'CONFERENCE_CALL';
            const isRescheduled = tour.tourType === 'RESCHEDULED';
            const isZoom =
              tour.tourType === 'ONLINE_ZOOM' ||
              (isRescheduled && !String(tour.postTourFeedback || '').toLowerCase().includes('offline'));
            const ccData = isConCall ? parseConCallPayload(tour.postTourFeedback) : null;
            const ccMode: ConCallMode = (ccData?.conCallMode as ConCallMode) || 'NORMAL_CALL';
            const ccModeMeta = CONCALL_MODE_META[ccMode] || CONCALL_MODE_META.NORMAL_CALL;
            const ccOutcomeMeta = ccData?.outcome ? CONCALL_OUTCOME_META[ccData.outcome] : null;
            const parentCleanPhone = cleanIndianPhone(tour.lead?.parentPhone);
            const schoolRawPhone =
              tour.school?.phone ||
              (tour.school?.details as any)?.phone ||
              schools.find((s) => s.id === tour.schoolId || (tour.schoolName && String(s.name || '').toLowerCase() === String(tour.schoolName).toLowerCase()))?.phone ||
              '';
            const schoolCleanPhone = cleanIndianPhone(schoolRawPhone);
            const leadStat = leadSchoolStats.get(tour.leadId);
            const distinctSchoolsArr = leadStat ? Array.from(leadStat.schools) : [];
            const showGenuineWarning = Boolean(leadStat && distinctSchoolsArr.length >= 3 && !leadStat.hasProceeded);

            return (
              <div
                key={tour.id}
                style={{
                  background: '#FFFFFF',
                  borderRadius: '12px',
                  border: showGenuineWarning
                    ? '1.5px solid #FCA5A5'
                    : isCompleted
                    ? '1px solid #E2E8F0'
                    : isConCall
                    ? '1.5px solid #5EEAD4'
                    : isRescheduled
                    ? '1.5px solid #C4B5FD'
                    : '1px solid #BFDBFE',
                  boxShadow: '0 2px 8px rgba(0,0,0,0.04)',
                  padding: '18px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '12px',
                  position: 'relative',
                  overflow: 'hidden',
                }}
              >
                {/* Genuine Lead Check Alert when Parent viewed 3+ different schools without finalizing */}
                {showGenuineWarning && (
                  <div
                    style={{
                      background: '#FEF2F2',
                      border: '1px solid #FCA5A5',
                      borderRadius: '8px',
                      padding: '8px 10px',
                      fontSize: '11.5px',
                      color: '#991B1B',
                      lineHeight: 1.45,
                    }}
                  >
                    <strong style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                      <CrmIcon name="alert" size={13} color="#DC2626" /> Genuine Lead Check Required:
                    </strong> This parent has viewed/tried{' '}
                    <strong>{distinctSchoolsArr.length} different schools</strong> ({distinctSchoolsArr.join(', ')}) without liking or finalizing any. Please verify if this lead is genuine!
                  </div>
                )}

                {/* Top strip */}
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'flex-start',
                    gap: '8px',
                    flexWrap: 'wrap',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                    <span
                      style={{
                        background: isConCall ? '#CCFBF1' : isRescheduled ? '#F3E8FF' : isZoom ? '#EFF6FF' : '#FEF3C7',
                        color: isConCall ? '#0F766E' : isRescheduled ? '#6B21A8' : isZoom ? '#1D4ED8' : '#B45309',
                        fontWeight: 700,
                        fontSize: '11px',
                        padding: '3px 8px',
                        borderRadius: '6px',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '4px',
                      }}
                    >
                      {isConCall ? (
                        <>
                          <CrmIcon name="phone" size={13} /> Con Call (Parent + School)
                        </>
                      ) : isRescheduled ? (
                        <>
                          <CrmIcon name="refresh-cw" size={13} /> Revisit / Reschedule
                        </>
                      ) : isZoom ? (
                        <>
                          <CrmIcon name="video" size={13} /> Online Live Zoom Tour
                        </>
                      ) : (
                        <>
                          <CrmIcon name="building" size={13} /> Physical Campus Visit
                        </>
                      )}
                    </span>
                    {isConCall && (
                      <span
                        style={{
                          background: ccModeMeta.bg,
                          color: ccModeMeta.color,
                          fontWeight: 700,
                          fontSize: '10.5px',
                          padding: '2px 7px',
                          borderRadius: '999px',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                        }}
                      >
                        <CrmIcon name={ccModeMeta.icon} size={11} color={ccModeMeta.color} />
                        {ccModeMeta.shortLabel}
                      </span>
                    )}
                  </div>
                  <span
                    style={{
                      background: timeBadge.bg,
                      color: timeBadge.color,
                      fontWeight: 700,
                      fontSize: '11px',
                      padding: '3px 8px',
                      borderRadius: '6px',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px',
                    }}
                  >
                    <CrmIcon name={timeBadge.icon} size={12} color={timeBadge.color} />
                    {timeBadge.text}
                  </span>
                </div>

                {/* Student & School Info */}
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', marginBottom: '2px' }}>
                    <h4
                      style={{
                        margin: 0,
                        fontSize: '15px',
                        fontWeight: 800,
                        color: '#0F172A',
                        minWidth: 0,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {tour.lead?.studentName || 'Student'}
                    </h4>
                    {isSuperAdmin && (
                      <button
                        type="button"
                        disabled={deletingTourId === tour.id}
                        onClick={() => handleDeleteTour(tour)}
                        title="Admin Only: Delete this entry"
                        style={{
                          flexShrink: 0,
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                          padding: '3px 8px',
                          borderRadius: '6px',
                          border: '1px solid #FECACA',
                          background: '#FEF2F2',
                          color: '#DC2626',
                          fontSize: '11px',
                          fontWeight: 700,
                          cursor: deletingTourId === tour.id ? 'not-allowed' : 'pointer',
                        }}
                      >
                        <CrmIcon name="trash" size={12} color="#DC2626" />
                        {deletingTourId === tour.id ? '...' : 'Delete'}
                      </button>
                    )}
                  </div>
                  <div style={{ fontSize: '12px', color: '#475569' }}>
                    Parent: <strong>{tour.lead?.parentName || 'Parent'}</strong> ({tour.lead?.parentPhone || 'Phone N/A'})
                  </div>
                  <div
                    style={{
                      fontSize: '12px',
                      color: '#1D4ED8',
                      fontWeight: 600,
                      marginTop: '4px',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '4px',
                    }}
                  >
                    <CrmIcon name="school" size={13} /> {tour.schoolName || tour.school?.name || 'Boarding School'}
                  </div>
                </div>

                {/* Schedule & Link box */}
                <div
                  style={{
                    background: '#F8FAFC',
                    padding: '10px 12px',
                    borderRadius: '8px',
                    border: '1px solid #E2E8F0',
                    fontSize: '12px',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '6px', marginBottom: '4px', flexWrap: 'wrap' }}>
                    <span style={{ color: '#64748B' }}>Scheduled For:</span>
                    {editingTimeTourId === tour.id ? (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', width: '100%', marginTop: '4px' }}>
                        <DateTimeAmPmInput
                          value={editingTimeValue}
                          onChange={setEditingTimeValue}
                          compact
                        />
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', justifyContent: 'flex-end' }}>
                          <button
                            type="button"
                            onClick={() => setEditingTimeTourId(null)}
                            className="btn btn-sm btn-outline"
                            style={{ fontSize: '11px', padding: '4px 10px' }}
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={savingEditedTime}
                            onClick={() => handleSaveEditedScheduledTime(tour)}
                            className="btn btn-sm btn-primary"
                            style={{ fontSize: '11px', padding: '4px 12px', fontWeight: 700 }}
                          >
                            {savingEditedTime ? 'Saving...' : 'Save Time'}
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                        <strong style={{ color: '#0F172A' }}>
                          {new Date(tour.scheduledAt).toLocaleString('en-IN', {
                            day: 'numeric',
                            month: 'short',
                            year: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </strong>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingTimeTourId(tour.id);
                            const dt = new Date(tour.scheduledAt);
                            const localIso = new Date(dt.getTime() - dt.getTimezoneOffset() * 60000)
                              .toISOString()
                              .slice(0, 16);
                            setEditingTimeValue(localIso);
                          }}
                          title="Edit Scheduled Date & Time"
                          style={{
                            border: '1px solid #BFDBFE',
                            background: '#EFF6FF',
                            color: '#1D4ED8',
                            borderRadius: '5px',
                            padding: '1px 7px',
                            fontSize: '10.5px',
                            fontWeight: 700,
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '3px',
                          }}
                        >
                          <CrmIcon name="edit" size={10} color="#1D4ED8" /> Edit
                        </button>
                      </div>
                    )}
                  </div>
                  {isZoom && tour.zoomMeetingUrl ? (
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: '6px',
                        marginTop: '6px',
                        paddingTop: '6px',
                        borderTop: '1px dashed #E2E8F0',
                      }}
                    >
                      <span style={{ color: '#64748B', whiteSpace: 'nowrap' }}>Meet / Zoom Link:</span>
                      <a
                        href={tour.zoomMeetingUrl}
                        target="_blank"
                        rel="noreferrer"
                        style={{
                          color: '#2563EB',
                          textDecoration: 'none',
                          fontWeight: 600,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                          maxWidth: '200px',
                        }}
                      >
                        {tour.zoomMeetingUrl}
                      </a>
                    </div>
                  ) : isZoom && !isCompleted ? (
                    <div
                      style={{
                        marginTop: '6px',
                        paddingTop: '6px',
                        borderTop: '1px dashed #CBD5E1',
                        color: '#475569',
                        fontWeight: 600,
                        fontSize: '11.5px',
                      }}
                    >
                      Manager shares meeting link manually with Parent &amp; School. Fill feedback below after the online visit.
                    </div>
                  ) : null}
                </div>

                {/* Reschedule reason badge if rescheduled & not yet completed */}
                {isRescheduled && !isCompleted && tour.postTourFeedback && (
                  <div
                    style={{
                      background: '#FAF5FF',
                      border: '1px solid #E9D5FF',
                      padding: '7px 10px',
                      borderRadius: '8px',
                      fontSize: '11.5px',
                      color: '#6B21A8',
                      fontWeight: 600,
                    }}
                  >
                    {tour.postTourFeedback}
                  </div>
                )}

                {/* Status & Feedback if completed */}
                {isCompleted && !isConCall && (
                  <div
                    style={{
                      background: tour.proceedAdmission ? '#F0FDF4' : '#FEF2F2',
                      border: tour.proceedAdmission ? '1px solid #BBF7D0' : '1px solid #FECACA',
                      padding: '8px 12px',
                      borderRadius: '8px',
                      fontSize: '12px',
                    }}
                  >
                    <div
                      style={{
                        fontWeight: 700,
                        color: tour.proceedAdmission ? '#166534' : '#991B1B',
                        marginBottom: '2px',
                      }}
                    >
                      {tour.proceedAdmission ? (
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                          <CrmIcon name="check-circle" size={13} color="#166534" /> Admission Decision: PROCEED TO ADMISSION
                        </span>
                      ) : (
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                          <CrmIcon name="x-circle" size={13} color="#991B1B" /> Admission Decision: NOT PROCEEDING
                        </span>
                      )}
                    </div>
                    {tour.postTourFeedback && (
                      <div style={{ color: '#475569', fontStyle: 'italic' }}>
                        &quot;{tour.postTourFeedback}&quot;
                      </div>
                    )}
                  </div>
                )}

                {/* Con Call Completed Dual Feedback (Parent Feedback + School Feedback) */}
                {isCompleted && isConCall && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                    {ccOutcomeMeta && (
                      <div
                        style={{
                          background: ccOutcomeMeta.bg,
                          border: `1px solid ${ccOutcomeMeta.border}`,
                          color: ccOutcomeMeta.color,
                          padding: '6px 10px',
                          borderRadius: '8px',
                          fontSize: '11.5px',
                          fontWeight: 700,
                          display: 'flex',
                          alignItems: 'center',
                          gap: '5px',
                        }}
                      >
                        <CrmIcon name="check-circle" size={13} color={ccOutcomeMeta.color} />
                        {ccOutcomeMeta.label}
                      </div>
                    )}
                    {ccData?.parentFeedback && (
                      <div
                        style={{
                          background: '#EFF6FF',
                          border: '1px solid #BFDBFE',
                          borderRadius: '8px',
                          padding: '7px 10px',
                          fontSize: '11.5px',
                          color: '#1E3A8A',
                        }}
                      >
                        <strong>Parent Feedback:</strong> {ccData.parentFeedback}
                      </div>
                    )}
                    {ccData?.schoolFeedback && (
                      <div
                        style={{
                          background: '#F0FDF4',
                          border: '1px solid #BBF7D0',
                          borderRadius: '8px',
                          padding: '7px 10px',
                          fontSize: '11.5px',
                          color: '#166534',
                        }}
                      >
                        <strong>School Feedback:</strong> {ccData.schoolFeedback}
                      </div>
                    )}
                  </div>
                )}

                {/* Con Call Quick Connect Strip (Reminder -> Normal Call / WhatsApp -> Auto Feedback) */}
                {isConCall && !isCompleted && (
                  <div
                    style={{
                      background: '#F0FDFA',
                      border: '1px solid #99F6E4',
                      borderRadius: '8px',
                      padding: '9px 10px',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '7px',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '6px' }}>
                      <span style={{ fontSize: '11px', fontWeight: 800, color: '#0F766E' }}>
                        Connect Manager + Parent + School ({ccModeMeta.label}):
                      </span>
                      <button
                        type="button"
                        disabled={sendingBothRemId === tour.id}
                        onClick={() => handleSendConCallReminderBoth(tour, parentCleanPhone, schoolCleanPhone)}
                        style={{
                          fontSize: '10.5px',
                          fontWeight: 700,
                          padding: '3px 8px',
                          borderRadius: '6px',
                          border: '1px solid #86EFAC',
                          background: '#DCFCE7',
                          color: '#15803D',
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                        }}
                      >
                        <CrmIcon name="whatsapp" size={11} color="#15803D" />
                        {sendingBothRemId === tour.id ? 'Sending...' : 'Send Reminder to Both'}
                      </button>
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                      {parentCleanPhone.length === 10 && (
                        <a
                          href={`tel:+91${parentCleanPhone}`}
                          onClick={() =>
                            handleConCallDialStep(tour, 'PARENT', 'NORMAL', parentCleanPhone, schoolCleanPhone)
                          }
                          className="btn btn-sm btn-outline"
                          style={{
                            fontSize: '11px',
                            padding: '4px 9px',
                            textDecoration: 'none',
                            color: '#0F766E',
                            borderColor: activeConCall?.tour.id === tour.id && activeConCall.parentDialed ? '#16A34A' : '#5EEAD4',
                            background: activeConCall?.tour.id === tour.id && activeConCall.parentDialed ? '#DCFCE7' : '#FFFFFF',
                            fontWeight: 700,
                          }}
                        >
                          <CrmIcon name="phone" size={11} />{' '}
                          {activeConCall?.tour.id === tour.id && activeConCall.parentDialed ? 'Parent Dialed ✓' : 'Call Parent'}
                        </a>
                      )}
                      {schoolCleanPhone.length === 10 ? (
                        <a
                          href={`tel:+91${schoolCleanPhone}`}
                          onClick={() =>
                            handleConCallDialStep(tour, 'SCHOOL', 'NORMAL', parentCleanPhone, schoolCleanPhone)
                          }
                          className="btn btn-sm btn-outline"
                          style={{
                            fontSize: '11px',
                            padding: '4px 9px',
                            textDecoration: 'none',
                            color: '#1D4ED8',
                            borderColor: activeConCall?.tour.id === tour.id && activeConCall.parentDialed ? '#2563EB' : '#93C5FD',
                            background: activeConCall?.tour.id === tour.id && activeConCall.parentDialed ? '#DBEAFE' : '#FFFFFF',
                            fontWeight: 700,
                          }}
                        >
                          <CrmIcon name="phone" size={11} /> Call School
                        </a>
                      ) : (
                        <span style={{ fontSize: '10.5px', color: '#B45309', alignSelf: 'center', fontWeight: 600 }}>
                          (Add school phone in All Schools)
                        </span>
                      )}
                      {parentCleanPhone.length === 10 && (
                        <a
                          href={`https://wa.me/91${parentCleanPhone}?text=${encodeURIComponent(
                            `Hello ${tour.lead?.parentName || 'Parent'}, your BoardingEdu Conference Call with ${tour.schoolName || tour.school?.name || 'the school'} is scheduled on ${new Date(tour.scheduledAt).toLocaleString('en-IN')}.`
                          )}`}
                          target="_blank"
                          rel="noreferrer"
                          onClick={() =>
                            handleConCallDialStep(tour, 'PARENT', 'WHATSAPP', parentCleanPhone, schoolCleanPhone)
                          }
                          className="btn btn-sm btn-outline"
                          style={{ fontSize: '11px', padding: '4px 9px', textDecoration: 'none', color: '#15803D', borderColor: '#86EFAC', background: '#FFFFFF' }}
                        >
                          <CrmIcon name="whatsapp" size={11} /> WA Parent
                        </a>
                      )}
                      {schoolCleanPhone.length === 10 && (
                        <a
                          href={`https://wa.me/91${schoolCleanPhone}?text=${encodeURIComponent(
                            `Hello ${tour.schoolName || tour.school?.name || 'Admissions Team'}, BoardingEdu Conference Call with parent ${tour.lead?.parentName || ''} (Student: ${tour.lead?.studentName || ''}) is scheduled on ${new Date(tour.scheduledAt).toLocaleString('en-IN')}.`
                          )}`}
                          target="_blank"
                          rel="noreferrer"
                          onClick={() =>
                            handleConCallDialStep(tour, 'SCHOOL', 'WHATSAPP', parentCleanPhone, schoolCleanPhone)
                          }
                          className="btn btn-sm btn-outline"
                          style={{ fontSize: '11px', padding: '4px 9px', textDecoration: 'none', color: '#15803D', borderColor: '#86EFAC', background: '#FFFFFF' }}
                        >
                          <CrmIcon name="whatsapp" size={11} /> WA School
                        </a>
                      )}
                    </div>
                  </div>
                )}

                {/* Action buttons */}
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginTop: 'auto', paddingTop: '4px' }}>
                  {isConCall && (() => {
                    const savedVisit = ccData?.visit;
                    const activeMode: InlineVisitMode =
                      inlineVisitModeMap[tour.id] || savedVisit?.mode || 'ONLINE_ZOOM';
                    const defaultDt = savedVisit?.scheduledAt
                      ? new Date(savedVisit.scheduledAt).toISOString().slice(0, 16)
                      : new Date(Date.now() + 86400000).toISOString().slice(0, 16);
                    const activeDt = inlineVisitDateMap[tour.id] ?? defaultDt;
                    const vStatusLabel =
                      savedVisit?.status === 'COMPLETED'
                        ? 'Completed'
                        : savedVisit?.status === 'NO_SHOW'
                        ? 'Parent No-Show'
                        : savedVisit?.status === 'RESCHEDULED'
                        ? 'Rescheduled'
                        : savedVisit?.scheduledAt
                        ? 'Scheduled'
                        : 'Not Scheduled';

                    return (
                      <div style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          style={{
                            width: '100%',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: '6px',
                            background: isCompleted ? '#1E40AF' : '#16A34A',
                            borderColor: isCompleted ? '#1E40AF' : '#16A34A',
                            fontWeight: 700,
                          }}
                          onClick={() => handleOpenConCallFeedback(tour)}
                        >
                          <CrmIcon name="check-circle" size={14} color="#FFFFFF" />
                          {isCompleted ? 'Update Con Call Feedback' : 'Record Parent & School Feedback'}
                        </button>

                        {/* INLINE NEXT VISIT BLOCK (Matches Image 5 — No Separate Duplicate Cards!) */}
                        <div
                          style={{
                            background: '#F8FAFC',
                            border: '1px solid #E2E8F0',
                            borderRadius: '10px',
                            padding: '10px',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: '8px',
                          }}
                        >
                          <div style={{ fontSize: '10.5px', fontWeight: 800, color: '#475569', letterSpacing: '0.03em' }}>
                            CHOOSE NEXT VISIT MODE:
                          </div>
                          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '6px' }}>
                            <button
                              type="button"
                              onClick={() =>
                                setInlineVisitModeMap((prev) => ({ ...prev, [tour.id]: 'ONLINE_ZOOM' }))
                              }
                              style={{
                                padding: '6px 8px',
                                borderRadius: '7px',
                                fontSize: '11.5px',
                                fontWeight: 700,
                                cursor: 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: '5px',
                                background: activeMode === 'ONLINE_ZOOM' ? '#2563EB' : '#FFFFFF',
                                color: activeMode === 'ONLINE_ZOOM' ? '#FFFFFF' : '#334155',
                                border: activeMode === 'ONLINE_ZOOM' ? '1px solid #2563EB' : '1px solid #CBD5E1',
                              }}
                            >
                              <CrmIcon name="video" size={12} color={activeMode === 'ONLINE_ZOOM' ? '#FFFFFF' : '#475569'} />
                              Online Visit (Zoom)
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setInlineVisitModeMap((prev) => ({ ...prev, [tour.id]: 'OFFLINE_CAMPUS' }))
                              }
                              style={{
                                padding: '6px 8px',
                                borderRadius: '7px',
                                fontSize: '11.5px',
                                fontWeight: 700,
                                cursor: 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: '5px',
                                background: activeMode === 'OFFLINE_CAMPUS' ? '#2563EB' : '#FFFFFF',
                                color: activeMode === 'OFFLINE_CAMPUS' ? '#FFFFFF' : '#334155',
                                border: activeMode === 'OFFLINE_CAMPUS' ? '1px solid #2563EB' : '1px solid #CBD5E1',
                              }}
                            >
                              <CrmIcon name="building" size={12} color={activeMode === 'OFFLINE_CAMPUS' ? '#FFFFFF' : '#475569'} />
                              Offline Campus Visit
                            </button>
                          </div>

                          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                            <DateTimeAmPmInput
                              value={activeDt}
                              onChange={(val) =>
                                setInlineVisitDateMap((prev) => ({ ...prev, [tour.id]: val }))
                              }
                              compact
                            />
                            <button
                              type="button"
                              disabled={savingInlineVisitId === tour.id}
                              onClick={() => handleSaveInlineVisitSchedule(tour, activeMode, activeDt)}
                              className="btn btn-sm btn-primary"
                              style={{
                                width: '100%',
                                fontSize: '11.5px',
                                fontWeight: 700,
                                padding: '6px 10px',
                                background: '#1E40AF',
                                borderColor: '#1E40AF',
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: '5px',
                              }}
                            >
                              <CrmIcon name="calendar" size={12} color="#FFFFFF" />
                              {savingInlineVisitId === tour.id ? 'Saving...' : 'Save & Schedule Visit'}
                            </button>
                          </div>

                          {/* Saved Inline Visit Feedback Summary (if already recorded) */}
                          {savedVisit && (savedVisit.parentRating || savedVisit.schoolResponse) && (
                            <div
                              style={{
                                background: '#FFFFFF',
                                border: '1px solid #BBF7D0',
                                borderRadius: '8px',
                                padding: '7px 9px',
                                fontSize: '11px',
                                display: 'flex',
                                flexDirection: 'column',
                                gap: '3px',
                              }}
                            >
                              <div style={{ fontWeight: 800, color: '#0F766E' }}>
                                {savedVisit.mode === 'OFFLINE_CAMPUS' ? 'Offline Campus Visit' : 'Online Visit (Zoom)'} — {vStatusLabel}
                              </div>
                              {savedVisit.parentRating && (
                                <div style={{ color: '#1E3A8A' }}>
                                  <strong>Parent:</strong> {savedVisit.parentRating.replace(/_/g, ' ')}
                                  {savedVisit.parentNote ? ` — ${savedVisit.parentNote}` : ''}
                                </div>
                              )}
                              {savedVisit.schoolResponse && (
                                <div style={{ color: '#166534' }}>
                                  <strong>School:</strong> {savedVisit.schoolResponse.replace(/_/g, ' ')}
                                  {savedVisit.schoolNote ? ` — ${savedVisit.schoolNote}` : ''}
                                </div>
                              )}
                              {savedVisit.finalDecision && (
                                <div style={{ fontWeight: 700, color: '#1D4ED8' }}>
                                  Decision: {savedVisit.finalDecision.replace(/_/g, ' ')}
                                  {savedVisit.alternativeSchoolName ? ` (${savedVisit.alternativeSchoolName})` : ''}
                                </div>
                              )}
                            </div>
                          )}

                          {/* Status Row + Fill Visit Feedback & Response Button */}
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
                            <span style={{ fontSize: '11.5px', fontWeight: 700, color: '#334155' }}>
                              Status: <span style={{ color: savedVisit?.status === 'COMPLETED' ? '#15803D' : '#1D4ED8' }}>{vStatusLabel}</span>
                            </span>
                            <button
                              type="button"
                              onClick={() => handleOpenVisitFeedbackModal(tour)}
                              className="btn btn-sm btn-success"
                              style={{
                                fontSize: '11px',
                                fontWeight: 700,
                                padding: '5px 10px',
                                background: '#16A34A',
                                borderColor: '#16A34A',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px',
                              }}
                            >
                              <CrmIcon name="file-text" size={12} color="#FFFFFF" />
                              Fill Visit Feedback &amp; Response
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })()}

                  {!isConCall && !isZoom && !isCompleted && (
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      style={{
                        flex: 1,
                        minWidth: '140px',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '6px',
                        background: '#0F766E',
                        borderColor: '#0F766E',
                      }}
                      onClick={() => {
                        setAddressModalTour(tour);
                        const defaultAddr =
                          tour.school?.details?.address ||
                          `${tour.schoolName || tour.school?.name || ''}${tour.school?.city ? `, ${tour.school.city}` : ''}${tour.school?.state ? `, ${tour.school.state}` : ''}`;
                        setManualAddress(defaultAddr);
                        setManualAddressTime(
                          tour.scheduledAt ? new Date(tour.scheduledAt).toISOString().slice(0, 16) : ''
                        );
                        setManualAddressNotes('');
                      }}
                    >
                      <CrmIcon name="map-pin" size={14} /> Send School Address
                    </button>
                  )}

                  {!isConCall && isZoom && tour.zoomMeetingUrl && (
                    <a
                      href={tour.zoomMeetingUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="btn btn-sm btn-outline"
                      style={{
                        textDecoration: 'none',
                        textAlign: 'center',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '5px',
                      }}
                    >
                      <CrmIcon name="external-link" size={13} /> Join
                    </a>
                  )}

                  {!isConCall && !isCompleted && (
                    <button
                      className="btn btn-sm btn-success"
                      style={{
                        flex: 1,
                        minWidth: '150px',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '6px',
                      }}
                      onClick={() => {
                        setCompletingTour(tour);
                      }}
                    >
                      <CrmIcon name="check-circle" size={14} />{' '}
                      {isZoom ? 'Fill Feedback & Record Fees' : 'Complete & Record Fees'}
                    </button>
                  )}

                  <button
                    type="button"
                    className="btn btn-sm btn-outline"
                    style={{
                      flex: '1 1 100%',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '6px',
                      borderColor: '#C4B5FD',
                      color: '#6B21A8',
                      fontWeight: 700,
                    }}
                    onClick={() => handleOpenRescheduleForTour(tour)}
                  >
                    <CrmIcon name="refresh-cw" size={13} /> Reschedule / Try Another School
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Schedule Tour / Con Call Modal */}
      {showScheduleModal && (
        <div
          className="modal-overlay"
          onClick={() => {
            setShowScheduleModal(false);
            setShowConCallView(false);
          }}
        >
          <div
            className="modal-content"
            style={{
              maxWidth: showConCallView ? '700px' : '520px',
              width: '95vw',
              maxHeight: '92vh',
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
              borderRadius: '14px',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header" style={{ flexShrink: 0 }}>
              <div>
                <h3 style={{ fontSize: '16px', fontWeight: 800, color: '#0F172A', margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <CrmIcon name={showConCallView ? 'phone' : 'calendar'} size={17} color="#2563EB" />
                  Schedule Con Call, Virtual Tour or Visit
                </h3>
                <span style={{ fontSize: '12px', color: '#64748B' }}>
                  {showConCallView
                    ? 'Connect Parent and School through Manager and track complete communication'
                    : 'Parent will receive instant confirmation & reminder on WhatsApp'}
                </span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                {showConCallView && (
                  <button
                    type="button"
                    className="btn btn-sm btn-outline"
                    style={{ fontSize: '11.5px', fontWeight: 700 }}
                    onClick={() => setShowConCallView(false)}
                  >
                    &larr; Tour Types
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-sm btn-outline"
                  onClick={() => {
                    setShowScheduleModal(false);
                    setShowConCallView(false);
                  }}
                >
                  <CrmIcon name="x" size={16} />
                </button>
              </div>
            </div>

            <form
              onSubmit={handleScheduleSubmit}
              style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, overflow: 'hidden' }}
            >
              <div
                className="modal-body"
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '13px',
                  overflowY: 'auto',
                  flex: 1,
                  minHeight: 0,
                }}
              >
                {/* Lead & School Selectors (Side-by-side in Con Call view, stacked in standard view) */}
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: showConCallView ? 'repeat(auto-fit, minmax(230px, 1fr))' : '1fr',
                    gap: '12px',
                  }}
                >
                  <div className="form-group" style={{ marginBottom: 0, position: 'relative' }}>
                    <label className="form-label">
                      Select Student Lead *{' '}
                      {requiresConCallLead ? (
                        <span style={{ fontSize: '10.5px', fontWeight: 700, color: '#0F766E', marginLeft: '4px' }}>
                          (Con Call Parents Only)
                        </span>
                      ) : newTourType !== 'RESCHEDULED' ? (
                        <span style={{ fontSize: '10.5px', fontWeight: 700, color: '#2563EB', marginLeft: '4px' }}>
                          (New Leads Only — {modalSelectableLeads.length})
                        </span>
                      ) : null}
                    </label>
                    {/* Contained In-Box Lead Dropdown (Never overflows outside modal!) */}
                    {(() => {
                      const activeLeadObj = modalSelectableLeads.find((l) => l.id === newLeadId) || null;
                      const lq = leadSearchQuery.trim().toLowerCase();
                      const filteredLeads = lq
                        ? modalSelectableLeads.filter((l) =>
                            `${l.studentName || ''} ${l.parentName || ''} ${l.fatherName || ''} ${l.fatherPhone || l.mobile || l.parentPhone || ''}`
                              .toLowerCase()
                              .includes(lq)
                          )
                        : modalSelectableLeads;
                      return (
                        <>
                          <button
                            type="button"
                            className="form-control"
                            onClick={() => {
                              setLeadDropdownOpen((v) => !v);
                              setSchoolDropdownOpen(false);
                            }}
                            style={{
                              width: '100%',
                              maxWidth: '100%',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: '8px',
                              textAlign: 'left',
                              background: '#FFFFFF',
                              cursor: 'pointer',
                              minHeight: '38px',
                            }}
                          >
                            <span
                              style={{
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                                minWidth: 0,
                                flex: 1,
                                color: activeLeadObj ? '#0F172A' : '#475569',
                                fontWeight: activeLeadObj ? 600 : 400,
                              }}
                            >
                              {activeLeadObj
                                ? `${activeLeadObj.studentName} (Parent: ${activeLeadObj.parentName || 'Parent'} - ${activeLeadObj.fatherPhone || activeLeadObj.mobile || activeLeadObj.parentPhone || ''})`
                                : requiresConCallLead
                                ? modalSelectableLeads.length > 0
                                  ? '-- Select Con Call Parent / Lead --'
                                  : '-- No Pending Con Call Parents --'
                                : modalSelectableLeads.length > 0
                                ? '-- Select New Student / Lead --'
                                : '-- All Leads Already Scheduled Below --'}
                            </span>
                            <span style={{ fontSize: '11px', color: '#64748B', flexShrink: 0 }}>
                              {leadDropdownOpen ? '▴' : '▾'}
                            </span>
                          </button>

                          {leadDropdownOpen && (
                            <div
                              style={{
                                marginTop: '6px',
                                width: '100%',
                                maxWidth: '100%',
                                boxSizing: 'border-box',
                                background: '#FFFFFF',
                                border: '1.5px solid #93C5FD',
                                borderRadius: '10px',
                                boxShadow: '0 8px 22px rgba(15, 23, 42, 0.12)',
                                overflow: 'hidden',
                              }}
                            >
                              <div style={{ padding: '7px 8px', borderBottom: '1px solid #F1F5F9', background: '#F8FAFC' }}>
                                <input
                                  type="text"
                                  className="form-control"
                                  style={{ fontSize: '12px', padding: '5px 9px', width: '100%', boxSizing: 'border-box' }}
                                  placeholder="Search student name, parent, or mobile..."
                                  value={leadSearchQuery}
                                  onChange={(e) => setLeadSearchQuery(e.target.value)}
                                  autoFocus
                                />
                              </div>
                              <div style={{ maxHeight: '190px', overflowY: 'auto', WebkitOverflowScrolling: 'touch' }}>
                                {filteredLeads.length === 0 ? (
                                  <div style={{ padding: '12px', fontSize: '12px', color: '#64748B', textAlign: 'center' }}>
                                    No matching leads found.
                                  </div>
                                ) : (
                                  filteredLeads.map((l) => {
                                    const active = l.id === newLeadId;
                                    return (
                                      <button
                                        key={l.id}
                                        type="button"
                                        onClick={() => {
                                          setNewLeadId(l.id);
                                          if (requiresConCallLead) {
                                            const ccTour = tours.find((t) => t.tourType === 'CONFERENCE_CALL' && t.leadId === l.id);
                                            setNewSchoolId(ccTour?.schoolId || '');
                                          } else {
                                            setNewSchoolId('');
                                          }
                                          setLeadDropdownOpen(false);
                                          setLeadSearchQuery('');
                                        }}
                                        style={{
                                          width: '100%',
                                          textAlign: 'left',
                                          padding: '8px 11px',
                                          border: 'none',
                                          borderBottom: '1px solid #F1F5F9',
                                          background: active ? '#EFF6FF' : '#FFFFFF',
                                          cursor: 'pointer',
                                          display: 'flex',
                                          flexDirection: 'column',
                                          gap: '2px',
                                        }}
                                      >
                                        <span style={{ fontSize: '12.5px', fontWeight: active ? 800 : 700, color: active ? '#1D4ED8' : '#0F172A' }}>
                                          {l.studentName}
                                        </span>
                                        <span style={{ fontSize: '11px', color: '#64748B' }}>
                                          Parent: {l.parentName || l.fatherName || 'Parent'} • {l.fatherPhone || l.mobile || l.parentPhone || 'N/A'}
                                        </span>
                                      </button>
                                    );
                                  })
                                )}
                              </div>
                            </div>
                          )}
                        </>
                      );
                    })()}
                    {requiresConCallLead && (
                      <div style={{ marginTop: '4px', fontSize: '11px', color: modalSelectableLeads.length > 0 ? '#0F766E' : '#B45309', fontWeight: 600, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
                        <span>
                          {modalSelectableLeads.length > 0
                            ? `Only parents with a Con Call (${modalSelectableLeads.length}) can book Online / Offline Visits.`
                            : 'Schedule a Con Call first — only Con Call parents can book Online / Offline Visits.'}
                        </span>
                        {modalSelectableLeads.length === 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              setNewTourType('CONFERENCE_CALL');
                              setShowConCallView(true);
                            }}
                            style={{ border: 'none', background: '#0F766E', color: '#FFFFFF', borderRadius: '5px', padding: '2px 8px', fontSize: '10.5px', fontWeight: 700, cursor: 'pointer' }}
                          >
                            Schedule Con Call First
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="form-group" style={{ position: 'relative', width: '100%', marginBottom: 0 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      <label className="form-label" style={{ marginBottom: '4px' }}>
                        Select Partner School *
                      </label>
                      {selectedLeadObj && selectedLeadAreaLabel && (
                        <button
                          type="button"
                          onClick={() => setShowAllAreaSchools((v) => !v)}
                          style={{
                            border: 'none',
                            background: 'transparent',
                            color: '#2563EB',
                            fontSize: '11px',
                            fontWeight: 700,
                            cursor: 'pointer',
                            padding: 0,
                            marginBottom: '4px',
                          }}
                        >
                          {showAllAreaSchools ? 'Area Only' : `All India (${schools.length})`}
                        </button>
                      )}
                    </div>

                    <button
                      type="button"
                      className="form-control"
                      onClick={() => setSchoolDropdownOpen((v) => !v)}
                      style={{
                        width: '100%',
                        maxWidth: '100%',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '8px',
                        textAlign: 'left',
                        background: '#FFFFFF',
                        cursor: 'pointer',
                        minHeight: '38px',
                      }}
                    >
                      <span
                        style={{
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                          minWidth: 0,
                          flex: 1,
                          color: selectedModalSchoolObj ? '#0F172A' : '#475569',
                          fontWeight: selectedModalSchoolObj ? 600 : 400,
                        }}
                      >
                        {selectedModalSchoolObj
                          ? `${selectedModalSchoolObj.name} (${selectedModalSchoolObj.city || ''}${selectedModalSchoolObj.state ? `, ${selectedModalSchoolObj.state}` : ''})`
                          : '-- General / To Be Decided --'}
                      </span>
                      <span style={{ fontSize: '11px', color: '#64748B', flexShrink: 0 }}>
                        {schoolDropdownOpen ? '▴' : '▾'}
                      </span>
                    </button>

                    {schoolDropdownOpen && (
                      <div
                        style={{
                          marginTop: '6px',
                          width: '100%',
                          maxWidth: '100%',
                          boxSizing: 'border-box',
                          background: '#FFFFFF',
                          border: '1.5px solid #93C5FD',
                          borderRadius: '10px',
                          boxShadow: '0 8px 22px rgba(15, 23, 42, 0.12)',
                          overflow: 'hidden',
                        }}
                      >
                        {(groupedModalSchools.totalCount > 4 || schoolSearchQuery) && (
                          <div style={{ padding: '8px', borderBottom: '1px solid #F1F5F9', background: '#F8FAFC' }}>
                            <input
                              type="text"
                              className="form-control"
                              style={{ fontSize: '12px', padding: '6px 10px', width: '100%', boxSizing: 'border-box' }}
                              placeholder="Search school name or city..."
                              value={schoolSearchQuery}
                              onChange={(e) => setSchoolSearchQuery(e.target.value)}
                            />
                          </div>
                        )}
                        <div style={{ maxHeight: '200px', overflowY: 'auto', WebkitOverflowScrolling: 'touch' }}>
                          <button
                            type="button"
                            onClick={() => {
                              setNewSchoolId('');
                              setSchoolDropdownOpen(false);
                            }}
                            style={{
                              width: '100%',
                              textAlign: 'left',
                              padding: '9px 12px',
                              border: 'none',
                              borderBottom: '1px solid #F1F5F9',
                              background: !newSchoolId ? '#EFF6FF' : '#FFFFFF',
                              color: !newSchoolId ? '#1D4ED8' : '#475569',
                              fontSize: '12.5px',
                              fontWeight: !newSchoolId ? 700 : 500,
                              cursor: 'pointer',
                            }}
                          >
                            -- General / To Be Decided --
                          </button>
                          {loadingLeadSchools ? (
                            <div style={{ padding: '12px', fontSize: '12px', color: '#64748B', textAlign: 'center' }}>
                              Loading parent&apos;s WhatsApp &amp; area schools...
                            </div>
                          ) : groupedModalSchools.totalCount === 0 ? (
                            <div style={{ padding: '12px', fontSize: '12px', color: '#64748B', textAlign: 'center' }}>
                              No matching schools found.
                            </div>
                          ) : (
                            <>
                              {groupedModalSchools.topShared.length > 0 && (
                                <>
                                  <div
                                    style={{
                                      padding: '6px 12px',
                                      background: '#EFF6FF',
                                      borderBottom: '1px solid #DBEAFE',
                                      fontSize: '10.5px',
                                      fontWeight: 800,
                                      color: '#1D4ED8',
                                      textTransform: 'uppercase',
                                    }}
                                  >
                                    Sent on WhatsApp &amp; Shortlisted ({groupedModalSchools.topShared.length})
                                  </div>
                                  {groupedModalSchools.topShared.map(({ school: s, tag }) => {
                                    const active = newSchoolId === s.id;
                                    return (
                                      <button
                                        key={`shared-${s.id}`}
                                        type="button"
                                        onClick={() => {
                                          setNewSchoolId(s.id);
                                          setSchoolDropdownOpen(false);
                                        }}
                                        style={{
                                          width: '100%',
                                          textAlign: 'left',
                                          padding: '9px 12px',
                                          border: 'none',
                                          borderBottom: '1px solid #F1F5F9',
                                          background: active ? '#EFF6FF' : '#FFFFFF',
                                          color: '#0F172A',
                                          cursor: 'pointer',
                                          display: 'flex',
                                          flexDirection: 'column',
                                          gap: '3px',
                                        }}
                                      >
                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '8px' }}>
                                          <span style={{ fontSize: '12.5px', fontWeight: active ? 800 : 700, color: active ? '#1D4ED8' : '#0F172A' }}>
                                            {s.name}
                                          </span>
                                          {tag && (
                                            <span
                                              style={{
                                                fontSize: '10px',
                                                fontWeight: 700,
                                                padding: '2px 6px',
                                                borderRadius: '999px',
                                                flexShrink: 0,
                                                background: tag === 'Sent on WhatsApp' ? '#DBEAFE' : '#DCFCE7',
                                                color: tag === 'Sent on WhatsApp' ? '#1D4ED8' : '#15803D',
                                              }}
                                            >
                                              {tag}
                                            </span>
                                          )}
                                        </div>
                                        <span style={{ fontSize: '11px', color: '#64748B' }}>
                                          {s.city || ''}{s.state ? `, ${s.state}` : ''}
                                        </span>
                                      </button>
                                    );
                                  })}
                                </>
                              )}
                              {groupedModalSchools.areaList.length > 0 && (
                                <>
                                  <div
                                    style={{
                                      padding: '6px 12px',
                                      background: '#F8FAFC',
                                      borderBottom: '1px solid #E2E8F0',
                                      fontSize: '10.5px',
                                      fontWeight: 800,
                                      color: '#475569',
                                      textTransform: 'uppercase',
                                    }}
                                  >
                                    {showAllAreaSchools
                                      ? `All Partner Schools (${groupedModalSchools.areaList.length})`
                                      : `More Area Schools (${groupedModalSchools.areaList.length})`}
                                  </div>
                                  {groupedModalSchools.areaList.map(({ school: s }) => {
                                    const active = newSchoolId === s.id;
                                    return (
                                      <button
                                        key={`area-${s.id}`}
                                        type="button"
                                        onClick={() => {
                                          setNewSchoolId(s.id);
                                          setSchoolDropdownOpen(false);
                                        }}
                                        style={{
                                          width: '100%',
                                          textAlign: 'left',
                                          padding: '9px 12px',
                                          border: 'none',
                                          borderBottom: '1px solid #F1F5F9',
                                          background: active ? '#EFF6FF' : '#FFFFFF',
                                          color: '#0F172A',
                                          cursor: 'pointer',
                                          display: 'flex',
                                          flexDirection: 'column',
                                          gap: '2px',
                                        }}
                                      >
                                        <span style={{ fontSize: '12.5px', fontWeight: active ? 800 : 600, color: active ? '#1D4ED8' : '#0F172A' }}>
                                          {s.name}
                                        </span>
                                        <span style={{ fontSize: '11px', color: '#64748B' }}>
                                          {s.city || ''}{s.state ? `, ${s.state}` : ''}
                                        </span>
                                      </button>
                                    );
                                  })}
                                </>
                              )}
                            </>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {/* FULL CON CALL VIEW (Matches Second Image when Conference Call is clicked) */}
                {showConCallView ? (
                  <>
                    {/* Choose Tour Type (3 Cards) */}
                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label className="form-label" style={{ display: 'flex', alignItems: 'center', gap: '6px', fontWeight: 800, color: '#0F172A', fontSize: '12.5px' }}>
                        <CrmIcon name="phone" size={14} color="#2563EB" /> Choose Tour Type
                      </label>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '8px' }}>
                        {(
                          [
                            { id: 'CON_CALL', title: 'Con Call', sub: '(Parent + School)', icon: 'phone', iconColor: '#2563EB' },
                            { id: 'WHATSAPP_CONF', title: 'WhatsApp', sub: 'Conference Call', icon: 'whatsapp', iconColor: '#16A34A' },
                            { id: 'MANAGER_CONF', title: 'Manager + Parent +', sub: 'School Conference', icon: 'users', iconColor: '#2563EB' },
                          ] as const
                        ).map((card) => {
                          const active = conCallSubType === card.id;
                          return (
                            <button
                              key={card.id}
                              type="button"
                              onClick={() => {
                                setConCallSubType(card.id);
                                if (card.id === 'WHATSAPP_CONF') setNewConCallMode('WHATSAPP_CALL');
                                if (card.id === 'CON_CALL' || card.id === 'MANAGER_CONF') setNewConCallMode('NORMAL_CALL');
                              }}
                              style={{
                                padding: '12px 10px',
                                borderRadius: '10px',
                                background: active ? '#EFF6FF' : '#FFFFFF',
                                border: active ? '1.5px solid #2563EB' : '1px solid #CBD5E1',
                                cursor: 'pointer',
                                display: 'flex',
                                flexDirection: 'column',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: '4px',
                                textAlign: 'center',
                              }}
                            >
                              <CrmIcon name={card.icon} size={20} color={card.iconColor} />
                              <span style={{ fontSize: '12px', fontWeight: 800, color: '#0F172A', lineHeight: 1.25 }}>
                                {card.title}
                              </span>
                              <span style={{ fontSize: '11px', color: '#475569', lineHeight: 1.2 }}>
                                {card.sub}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Con Call Mode (Optional) */}
                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label className="form-label" style={{ display: 'flex', alignItems: 'center', gap: '6px', fontWeight: 800, color: '#0F172A', fontSize: '12.5px' }}>
                        <CrmIcon name="settings" size={14} color="#2563EB" /> Con Call Mode (Optional)
                      </label>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '8px', maxWidth: '400px' }}>
                        <button
                          type="button"
                          onClick={() => setNewConCallMode('NORMAL_CALL')}
                          style={{
                            padding: '8px 12px',
                            borderRadius: '8px',
                            fontSize: '12.5px',
                            fontWeight: newConCallMode === 'NORMAL_CALL' ? 700 : 600,
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: '6px',
                            background: newConCallMode === 'NORMAL_CALL' ? '#EFF6FF' : '#FFFFFF',
                            color: newConCallMode === 'NORMAL_CALL' ? '#1D4ED8' : '#334155',
                            border: newConCallMode === 'NORMAL_CALL' ? '1.5px solid #2563EB' : '1px solid #CBD5E1',
                          }}
                        >
                          <CrmIcon name="phone" size={14} color="#2563EB" /> Normal Call
                        </button>
                        <button
                          type="button"
                          onClick={() => setNewConCallMode('WHATSAPP_CALL')}
                          style={{
                            padding: '8px 12px',
                            borderRadius: '8px',
                            fontSize: '12.5px',
                            fontWeight: newConCallMode === 'WHATSAPP_CALL' ? 700 : 600,
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: '6px',
                            background: newConCallMode === 'WHATSAPP_CALL' ? '#F0FDF4' : '#FFFFFF',
                            color: newConCallMode === 'WHATSAPP_CALL' ? '#15803D' : '#334155',
                            border: newConCallMode === 'WHATSAPP_CALL' ? '1.5px solid #16A34A' : '1px solid #CBD5E1',
                          }}
                        >
                          <CrmIcon name="whatsapp" size={14} color="#16A34A" /> WhatsApp Call
                        </button>
                      </div>
                    </div>

                    {/* Scheduled Date & Time (AM / PM) * */}
                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label className="form-label" style={{ display: 'flex', alignItems: 'center', gap: '6px', fontWeight: 800, color: '#0F172A', fontSize: '12.5px' }}>
                        <CrmIcon name="calendar" size={14} color="#2563EB" /> Scheduled Date &amp; Time (AM / PM) *
                      </label>
                      <DateTimeAmPmInput value={newScheduledAt} onChange={setNewScheduledAt} />
                    </div>
                  </>
                ) : (
                  <>
                    {/* STANDARD TOUR TYPE PICKER VIEW */}
                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label className="form-label">Tour Type *</label>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '8px' }}>
                        <button
                          type="button"
                          className={`btn btn-sm ${newTourType === 'CONFERENCE_CALL' ? 'btn-primary' : 'btn-outline'}`}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'flex-start',
                            gap: '6px',
                            padding: '8px 11px',
                            fontSize: '12px',
                            fontWeight: 700,
                          }}
                          onClick={() => {
                            setNewTourType('CONFERENCE_CALL');
                            setShowConCallView(true);
                          }}
                        >
                          <CrmIcon name="phone" size={14} color={newTourType === 'CONFERENCE_CALL' ? '#FFFFFF' : '#334155'} />
                          Conference Call (Parent + School)
                        </button>
                        <button
                          type="button"
                          className={`btn btn-sm ${newTourType === 'ONLINE_ZOOM' ? 'btn-primary' : 'btn-outline'}`}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'flex-start',
                            gap: '6px',
                            padding: '8px 11px',
                            fontSize: '12px',
                            fontWeight: 600,
                          }}
                          onClick={() => setNewTourType('ONLINE_ZOOM')}
                        >
                          <CrmIcon name="video" size={14} color={newTourType === 'ONLINE_ZOOM' ? '#FFFFFF' : '#334155'} />
                          Online Live Zoom Tour
                        </button>
                        <button
                          type="button"
                          className={`btn btn-sm ${newTourType === 'VISIT_PHYSICAL' ? 'btn-primary' : 'btn-outline'}`}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'flex-start',
                            gap: '6px',
                            padding: '8px 11px',
                            fontSize: '12px',
                            fontWeight: 600,
                          }}
                          onClick={() => setNewTourType('VISIT_PHYSICAL')}
                        >
                          <CrmIcon name="building" size={14} color={newTourType === 'VISIT_PHYSICAL' ? '#FFFFFF' : '#334155'} />
                          Physical Campus Visit
                        </button>
                        <button
                          type="button"
                          className={`btn btn-sm ${newTourType === 'RESCHEDULED' ? 'btn-primary' : 'btn-outline'}`}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'flex-start',
                            gap: '6px',
                            padding: '8px 11px',
                            fontSize: '12px',
                            fontWeight: 600,
                            ...(newTourType === 'RESCHEDULED' ? { background: '#7C3AED', borderColor: '#7C3AED' } : {}),
                          }}
                          onClick={() => setNewTourType('RESCHEDULED')}
                        >
                          <CrmIcon name="refresh-cw" size={14} color={newTourType === 'RESCHEDULED' ? '#FFFFFF' : '#334155'} />
                          Revisit / Reschedule
                        </button>
                      </div>
                    </div>

                    {newTourType === 'RESCHEDULED' && (
                      <div
                        style={{
                          background: '#FAF5FF',
                          border: '1px solid #E9D5FF',
                          borderRadius: '10px',
                          padding: '12px',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '10px',
                        }}
                      >
                        <div className="form-group" style={{ marginBottom: 0 }}>
                          <label className="form-label">Reschedule Mode *</label>
                          <div style={{ display: 'flex', gap: '8px' }}>
                            <button
                              type="button"
                              className={`btn btn-sm ${rescheduleMode === 'ONLINE' ? 'btn-primary' : 'btn-outline'}`}
                              style={{ flex: 1 }}
                              onClick={() => setRescheduleMode('ONLINE')}
                            >
                              Online Zoom
                            </button>
                            <button
                              type="button"
                              className={`btn btn-sm ${rescheduleMode === 'OFFLINE' ? 'btn-primary' : 'btn-outline'}`}
                              style={{ flex: 1 }}
                              onClick={() => setRescheduleMode('OFFLINE')}
                            >
                              Offline Campus Visit
                            </button>
                          </div>
                        </div>
                        <div className="form-group" style={{ marginBottom: 0 }}>
                          <label className="form-label">Reason for Reschedule / Revisit *</label>
                          <select
                            className="form-control"
                            value={rescheduleReason}
                            onChange={(e) => setRescheduleReason(e.target.value)}
                          >
                            <option value="Missed Previous Online Zoom (No-Show)">Missed Previous Online Zoom (No-Show)</option>
                            <option value="Missed Previous Offline Campus Visit">Missed Previous Offline Campus Visit</option>
                            <option value="Did Not Like Previous School — Trying Another School">Did Not Like Previous School — Trying Another School</option>
                            <option value="Parent Requested New Date / Time">Parent Requested New Date / Time</option>
                          </select>
                        </div>
                      </div>
                    )}

                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label className="form-label">Scheduled Date &amp; Time (AM / PM) *</label>
                      <DateTimeAmPmInput value={newScheduledAt} onChange={setNewScheduledAt} />
                    </div>
                  </>
                )}
              </div>

              <div className="modal-footer" style={{ flexShrink: 0 }}>
                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={() => {
                    setShowScheduleModal(false);
                    setShowConCallView(false);
                  }}
                >
                  Cancel
                </button>
                <button type="submit" disabled={scheduling} className="btn btn-primary" style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                  <CrmIcon name="calendar" size={14} color="#FFFFFF" />
                  {scheduling
                    ? 'Scheduling...'
                    : showConCallView
                    ? 'Confirm & Schedule Con Call'
                    : 'Confirm & Schedule Tour'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Post-Tour Feedback & Consolidated Fee Ledger Modal */}
      {completingTour && (
        <PostTourDecisionModal
          tour={completingTour}
          onClose={() => setCompletingTour(null)}
          onCompleted={() => {
            setCompletingTour(null);
            fetchTours();
            onRefresh();
          }}
          onShowToast={onShowToast}
        />
      )}

      {/* Fill Visit Feedback & Response Modal (Inline Visit Status + Parent Response + School Response + Final Decision -> Fees) */}
      {visitFeedbackTour && (() => {
        const vfAltQ = vfAltSchoolSearch.trim().toLowerCase();
        const vfAltMatches = schools
          .filter((s) => s.id !== visitFeedbackTour.schoolId)
          .filter((s) => !vfAltQ || `${s.name || ''} ${s.city || ''} ${s.state || ''} ${s.board || ''}`.toLowerCase().includes(vfAltQ))
          .slice(0, 35);
        return (
          <div className="modal-overlay" onClick={() => setVisitFeedbackTour(null)}>
            <div
              className="modal-content"
              style={{ maxWidth: '640px', width: '96vw', maxHeight: '92vh', display: 'flex', flexDirection: 'column', overflow: 'hidden', borderRadius: '14px' }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="modal-header" style={{ flexShrink: 0, padding: '14px 18px' }}>
                <div>
                  <h3 style={{ fontSize: '16px', fontWeight: 800, color: '#0F172A', margin: 0, display: 'flex', alignItems: 'center', gap: '7px' }}>
                    <CrmIcon name="file-text" size={17} color="#16A34A" />
                    Fill Visit Feedback &amp; Response
                  </h3>
                  <span style={{ fontSize: '12px', color: '#64748B' }}>
                    {visitFeedbackTour.lead?.studentName} ({visitFeedbackTour.lead?.parentName || 'Parent'}) &harr;{' '}
                    {visitFeedbackTour.schoolName || visitFeedbackTour.school?.name || 'School'}
                  </span>
                </div>
                <button type="button" className="btn btn-sm btn-outline" onClick={() => setVisitFeedbackTour(null)}>
                  <CrmIcon name="x" size={16} />
                </button>
              </div>

              <form onSubmit={(e) => handleSubmitVisitFeedback(e, false)} style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, overflow: 'hidden' }}>
                <div className="modal-body" style={{ overflowY: 'auto', flex: 1, display: 'flex', flexDirection: 'column', gap: '14px', padding: '16px 18px' }}>
                  {/* 1. Visit Status */}
                  <div className="form-group" style={{ margin: 0 }}>
                    <label className="form-label" style={{ fontSize: '12px', fontWeight: 800, color: '#0F172A' }}>
                      Visit Status *
                    </label>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '8px' }}>
                      {(
                        [
                          { id: 'COMPLETED' as InlineVisitStatus, label: 'Completed' },
                          { id: 'NO_SHOW' as InlineVisitStatus, label: 'Parent No-Show' },
                          { id: 'RESCHEDULED' as InlineVisitStatus, label: 'Rescheduled' },
                        ]
                      ).map((opt) => {
                        const active = vfStatus === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => setVfStatus(opt.id)}
                            style={{
                              padding: '8px 10px',
                              borderRadius: '8px',
                              fontSize: '12px',
                              fontWeight: 700,
                              cursor: 'pointer',
                              background: active ? '#EFF6FF' : '#FFFFFF',
                              color: active ? '#1D4ED8' : '#334155',
                              border: active ? '1.5px solid #2563EB' : '1px solid #CBD5E1',
                            }}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* 2. Parent Feedback (Response) */}
                  <div className="form-group" style={{ margin: 0 }}>
                    <label className="form-label" style={{ fontSize: '12px', fontWeight: 800, color: '#1E3A8A' }}>
                      Parent Feedback (Response) *
                    </label>
                    <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '7px' }}>
                      {(
                        [
                          { id: 'LIKED' as InlineVisitParentRating, label: 'Liked' },
                          { id: 'AVERAGE' as InlineVisitParentRating, label: 'Average' },
                          { id: 'NOT_INTERESTED' as InlineVisitParentRating, label: 'Not Interested' },
                        ]
                      ).map((opt) => {
                        const active = vfParentRating === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => setVfParentRating(opt.id)}
                            style={{
                              padding: '5px 12px',
                              borderRadius: '999px',
                              fontSize: '11.5px',
                              fontWeight: 700,
                              cursor: 'pointer',
                              background: active ? '#DBEAFE' : '#FFFFFF',
                              color: active ? '#1D4ED8' : '#334155',
                              border: active ? '1.5px solid #2563EB' : '1px solid #CBD5E1',
                            }}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                    <textarea
                      rows={2}
                      className="form-control"
                      required
                      value={vfParentNote}
                      onChange={(e) => setVfParentNote(e.target.value)}
                      placeholder="e.g. Liked hostel & sports facilities, ready for admission..."
                      style={{ fontSize: '12.5px', background: '#EFF6FF', borderColor: '#BFDBFE' }}
                    />
                  </div>

                  {/* 3. School Feedback (Response) */}
                  <div className="form-group" style={{ margin: 0 }}>
                    <label className="form-label" style={{ fontSize: '12px', fontWeight: 800, color: '#166534' }}>
                      School Feedback (Response) *
                    </label>
                    <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '7px' }}>
                      {(
                        [
                          { id: 'SELECTED' as InlineVisitSchoolResponse, label: 'Selected' },
                          { id: 'SEAT_AVAILABLE' as InlineVisitSchoolResponse, label: 'Seat Available' },
                          { id: 'WAITING' as InlineVisitSchoolResponse, label: 'Waiting' },
                          { id: 'REJECTED' as InlineVisitSchoolResponse, label: 'Rejected' },
                        ]
                      ).map((opt) => {
                        const active = vfSchoolResponse === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => setVfSchoolResponse(opt.id)}
                            style={{
                              padding: '5px 12px',
                              borderRadius: '999px',
                              fontSize: '11.5px',
                              fontWeight: 700,
                              cursor: 'pointer',
                              background: active ? '#DCFCE7' : '#FFFFFF',
                              color: active ? '#15803D' : '#334155',
                              border: active ? '1.5px solid #16A34A' : '1px solid #CBD5E1',
                            }}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                    <textarea
                      rows={2}
                      className="form-control"
                      required
                      value={vfSchoolNote}
                      onChange={(e) => setVfSchoolNote(e.target.value)}
                      placeholder="e.g. Seat available in Class 9, admission form can be issued..."
                      style={{ fontSize: '12.5px', background: '#F0FDF4', borderColor: '#BBF7D0' }}
                    />
                  </div>

                  {/* 4. Final Decision / Next Step (Dropdown) */}
                  <div className="form-group" style={{ margin: 0 }}>
                    <label className="form-label" style={{ fontSize: '12px', fontWeight: 800, color: '#0F172A' }}>
                      Final Decision / Next Step *
                    </label>
                    <select
                      className="form-control"
                      value={vfFinalDecision}
                      onChange={(e) => setVfFinalDecision(e.target.value as InlineVisitFinalDecision)}
                    >
                      <option value="ADMISSION_CONFIRMED">Admission Confirmed (Proceed to Fees)</option>
                      <option value="NEED_SECOND_VISIT">Need Second Visit / Time</option>
                      <option value="TRY_ANOTHER_SCHOOL">Try Another School</option>
                    </select>
                  </div>

                  {/* Conditional: Admission Confirmed -> Record Admission Fees / 3-Tier Installment info */}
                  {vfFinalDecision === 'ADMISSION_CONFIRMED' && (
                    <div
                      style={{
                        background: '#ECFDF5',
                        border: '1px solid #86EFAC',
                        borderRadius: '10px',
                        padding: '10px 12px',
                        fontSize: '12px',
                        color: '#166534',
                        fontWeight: 600,
                      }}
                    >
                      Clicking <strong>&quot;Save &amp; Record Admission Fees / 3-Tier Installment&quot;</strong> will save this visit feedback to both Student &amp; School Dossiers and immediately open the Fee &amp; 3-Tier Installment Ledger.
                    </div>
                  )}

                  {/* Conditional: Try Another School -> Alternative School Selector */}
                  {vfFinalDecision === 'TRY_ANOTHER_SCHOOL' && (
                    <div className="form-group" style={{ margin: 0 }}>
                      <label className="form-label" style={{ fontSize: '11.5px', fontWeight: 700, color: '#475569' }}>
                        Suggest Alternative School *
                      </label>
                      <input
                        type="text"
                        className="form-control"
                        value={vfAltSchoolSearch}
                        onFocus={() => setVfAltDropdownOpen(true)}
                        onChange={(e) => {
                          setVfAltSchoolSearch(e.target.value);
                          setVfAltSchoolId('');
                          setVfAltDropdownOpen(true);
                        }}
                        placeholder="Search & select another partner school..."
                      />
                      {vfAltDropdownOpen && (
                        <div style={{ marginTop: '4px', maxHeight: '150px', overflowY: 'auto', border: '1px solid #CBD5E1', borderRadius: '8px', background: '#FFFFFF' }}>
                          {vfAltMatches.map((s) => (
                            <button
                              key={s.id}
                              type="button"
                              onClick={() => {
                                setVfAltSchoolId(s.id);
                                setVfAltSchoolSearch(`${s.name} (${s.city || ''}${s.state ? `, ${s.state}` : ''})`);
                                setVfAltDropdownOpen(false);
                              }}
                              style={{ width: '100%', textAlign: 'left', padding: '7px 10px', border: 'none', borderBottom: '1px solid #F1F5F9', background: '#FFFFFF', cursor: 'pointer', fontSize: '12px', fontWeight: 600 }}
                            >
                              {s.name} ({s.city || ''}{s.state ? `, ${s.state}` : ''})
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <div className="modal-footer" style={{ flexShrink: 0, padding: '12px 18px' }}>
                  <button type="button" className="btn btn-outline" onClick={() => setVisitFeedbackTour(null)}>
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingVisitFeedback}
                    className="btn btn-success"
                    style={{ fontWeight: 700, background: '#16A34A', borderColor: '#16A34A' }}
                  >
                    {savingVisitFeedback
                      ? 'Saving...'
                      : vfFinalDecision === 'ADMISSION_CONFIRMED'
                      ? 'Save & Record Admission Fees / 3-Tier Installment'
                      : 'Save Visit Feedback'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}

      {/* Con Call Dual Feedback Modal (Exact Reference Design: Parent + School + Tag Chips + 6 Outcomes + Conditional Alternative School) */}
      {conCallFeedbackTour && (() => {
        const altQuery = ccAltSchoolSearch.trim().toLowerCase();
        const altMatches = schools
          .filter((s) => s.id !== conCallFeedbackTour.schoolId)
          .filter((s) => !altQuery || `${s.name || ''} ${s.city || ''} ${s.state || ''} ${s.board || ''}`.toLowerCase().includes(altQuery))
          .slice(0, 35);
        const toggleTag = (list: string[], setList: React.Dispatch<React.SetStateAction<string[]>>, tag: string) => {
          setList(list.includes(tag) ? list.filter((t) => t !== tag) : [...list, tag]);
        };
        return (
          <div className="modal-overlay" onClick={() => setConCallFeedbackTour(null)}>
            <div
              className="modal-content"
              style={{ maxWidth: '720px', width: '96vw', maxHeight: '92vh', display: 'flex', flexDirection: 'column', overflow: 'hidden', borderRadius: '14px' }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="modal-header" style={{ flexShrink: 0, padding: '14px 18px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <CrmIcon name="phone" size={20} color="#475569" />
                  <div>
                    <h3 style={{ fontSize: '16px', fontWeight: 800, color: '#0F172A', margin: 0 }}>
                      Con Call Feedback — Parent &amp; School
                    </h3>
                    <span style={{ fontSize: '12px', color: '#64748B' }}>
                      {conCallFeedbackTour.lead?.studentName} ({conCallFeedbackTour.lead?.parentName || 'Parent'}) &harr;{' '}
                      {conCallFeedbackTour.schoolName || conCallFeedbackTour.school?.name || 'School'}
                      {conCallDurationSec > 0
                        ? ` • Call Duration: ${String(Math.floor(conCallDurationSec / 60)).padStart(2, '0')}:${String(conCallDurationSec % 60).padStart(2, '0')}`
                        : ''}
                    </span>
                  </div>
                </div>
                <button type="button" className="btn btn-sm btn-outline" onClick={() => setConCallFeedbackTour(null)}>
                  <CrmIcon name="x" size={16} />
                </button>
              </div>

              <form onSubmit={handleSubmitConCallFeedback} style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, overflow: 'hidden' }}>
                <div className="modal-body" style={{ overflowY: 'auto', flex: 1, display: 'flex', flexDirection: 'column', gap: '14px', padding: '16px 18px' }}>
                  {/* 1. Parent Feedback + Parent Concerns Chips */}
                  <div className="form-group" style={{ margin: 0 }}>
                    <label className="form-label" style={{ fontSize: '11.5px', fontWeight: 800, color: '#334155', letterSpacing: '0.02em', textTransform: 'uppercase' }}>
                      Parent Feedback (Saved to Student Dossier &amp; School Dossier) <span style={{ color: '#DC2626' }}>*</span>
                    </label>
                    <textarea
                      rows={3}
                      className="form-control"
                      required
                      value={ccParentFeedback}
                      onChange={(e) => setCcParentFeedback(e.target.value)}
                      placeholder="Parent wants a boarding school with strong sports facilities and CBSE board. Found current school fees slightly high, willing to check alternatives."
                      style={{ background: '#FFFFFF', borderColor: '#CBD5E1', fontSize: '12.5px', borderRadius: '8px' }}
                    />
                    <div style={{ marginTop: '8px' }}>
                      <div style={{ fontSize: '11.5px', fontWeight: 700, color: '#334155', marginBottom: '6px' }}>
                        Parent Concerns / Dislikes (Select if any):
                      </div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                        {PARENT_CONCERN_TAGS.map((tag) => {
                          const active = ccParentConcerns.includes(tag);
                          return (
                            <button
                              key={tag}
                              type="button"
                              onClick={() => toggleTag(ccParentConcerns, setCcParentConcerns, tag)}
                              style={{
                                padding: '4px 10px',
                                borderRadius: '999px',
                                fontSize: '11px',
                                fontWeight: active ? 700 : 600,
                                cursor: 'pointer',
                                background: active ? '#EFF6FF' : '#FFFFFF',
                                color: active ? '#1D4ED8' : '#334155',
                                border: active ? '1.5px solid #2563EB' : '1px solid #CBD5E1',
                              }}
                            >
                              {tag}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  {/* 2. School Feedback + School Remarks Chips */}
                  <div className="form-group" style={{ margin: 0 }}>
                    <label className="form-label" style={{ fontSize: '11.5px', fontWeight: 800, color: '#334155', letterSpacing: '0.02em', textTransform: 'uppercase' }}>
                      School Feedback (Saved to School Dossier &amp; Student Dossier) <span style={{ color: '#DC2626' }}>*</span>
                    </label>
                    <textarea
                      rows={3}
                      className="form-control"
                      required
                      value={ccSchoolFeedback}
                      onChange={(e) => setCcSchoolFeedback(e.target.value)}
                      placeholder="Seat available for Class 9. Shared fee structure and hostel rules. Scholarship discussion pending entrance test."
                      style={{ background: '#FFFFFF', borderColor: '#CBD5E1', fontSize: '12.5px', borderRadius: '8px' }}
                    />
                    <div style={{ marginTop: '8px' }}>
                      <div style={{ fontSize: '11.5px', fontWeight: 700, color: '#334155', marginBottom: '6px' }}>
                        School Admission Team Remarks / Objections:
                      </div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                        {SCHOOL_REMARK_TAGS.map((tag) => {
                          const active = ccSchoolRemarks.includes(tag);
                          return (
                            <button
                              key={tag}
                              type="button"
                              onClick={() => toggleTag(ccSchoolRemarks, setCcSchoolRemarks, tag)}
                              style={{
                                padding: '4px 10px',
                                borderRadius: '999px',
                                fontSize: '11px',
                                fontWeight: active ? 700 : 600,
                                cursor: 'pointer',
                                background: active ? '#F0FDF4' : '#FFFFFF',
                                color: active ? '#15803D' : '#334155',
                                border: active ? '1.5px solid #16A34A' : '1px solid #CBD5E1',
                              }}
                            >
                              {tag}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  {/* 3. Con Call Outcome (3x2 Grid — 6 Options) */}
                  <div className="form-group" style={{ margin: 0 }}>
                    <label className="form-label" style={{ fontSize: '11.5px', fontWeight: 800, color: '#334155', letterSpacing: '0.02em', textTransform: 'uppercase' }}>
                      Con Call Outcome <span style={{ color: '#DC2626' }}>*</span>
                    </label>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(195px, 1fr))', gap: '8px' }}>
                      {(
                        [
                          'INTERESTED_VISIT',
                          'PROCEED_ADMISSION',
                          'FOLLOW_UP',
                          'SUGGEST_ANOTHER_SCHOOL',
                          'NOT_INTERESTED',
                          'CALL_INCOMPLETE',
                        ] as ConCallOutcome[]
                      ).map((out) => {
                        const meta = CONCALL_OUTCOME_META[out];
                        const active = ccOutcome === out;
                        return (
                          <button
                            key={out}
                            type="button"
                            onClick={() => setCcOutcome(out)}
                            style={{
                              padding: '10px 12px',
                              borderRadius: '9px',
                              fontSize: '12px',
                              fontWeight: active ? 700 : 600,
                              cursor: 'pointer',
                              textAlign: 'left',
                              display: 'flex',
                              alignItems: 'center',
                              gap: '8px',
                              background: active ? meta.bg : '#FFFFFF',
                              color: active ? meta.color : '#334155',
                              border: active ? `1.5px solid ${meta.border}` : '1px solid #CBD5E1',
                            }}
                          >
                            <CrmIcon name={meta.icon} size={15} color={active ? meta.color : '#64748B'} />
                            <span style={{ lineHeight: 1.3 }}>{meta.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* 4. Conditional Alternative School Selection (when Suggest Another School is selected) */}
                  {ccOutcome === 'SUGGEST_ANOTHER_SCHOOL' && (
                    <div
                      style={{
                        borderTop: '1px solid #E2E8F0',
                        paddingTop: '12px',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '6px',
                      }}
                    >
                      <div style={{ fontSize: '11.5px', fontWeight: 800, color: '#0F172A', letterSpacing: '0.02em' }}>
                        CONDITIONAL ALTERNATIVE SCHOOL SELECTION
                      </div>
                      <label className="form-label" style={{ fontSize: '11px', fontWeight: 700, color: '#475569', margin: 0 }}>
                        RECOMMEND ALTERNATIVE SCHOOL (PARENT REQUESTED SWITCH) <span style={{ color: '#DC2626' }}>*</span>
                      </label>
                      <div style={{ position: 'relative' }}>
                        <input
                          type="text"
                          className="form-control"
                          value={ccAltSchoolSearch}
                          onFocus={() => setCcAltDropdownOpen(true)}
                          onChange={(e) => {
                            setCcAltSchoolSearch(e.target.value);
                            setCcAltSchoolId('');
                            setCcAltDropdownOpen(true);
                          }}
                          placeholder="Search & Select Alternative Partner School (e.g. Doon International, GD Goenka...)"
                          style={{ fontSize: '12.5px', borderRadius: '8px' }}
                        />
                        {ccAltDropdownOpen && (
                          <div
                            style={{
                              marginTop: '4px',
                              maxHeight: '165px',
                              overflowY: 'auto',
                              background: '#FFFFFF',
                              border: '1px solid #CBD5E1',
                              borderRadius: '8px',
                              boxShadow: '0 8px 20px rgba(15,23,42,0.12)',
                            }}
                          >
                            {altMatches.length === 0 ? (
                              <div style={{ padding: '10px', fontSize: '12px', color: '#64748B', textAlign: 'center' }}>
                                No matching schools found.
                              </div>
                            ) : (
                              altMatches.map((s) => (
                                <button
                                  key={s.id}
                                  type="button"
                                  onClick={() => {
                                    setCcAltSchoolId(s.id);
                                    setCcAltSchoolSearch(`${s.name} (${s.city || ''}${s.state ? `, ${s.state}` : ''})`);
                                    setCcAltDropdownOpen(false);
                                  }}
                                  style={{
                                    width: '100%',
                                    textAlign: 'left',
                                    padding: '8px 10px',
                                    border: 'none',
                                    borderBottom: '1px solid #F1F5F9',
                                    background: ccAltSchoolId === s.id ? '#EFF6FF' : '#FFFFFF',
                                    cursor: 'pointer',
                                    display: 'flex',
                                    justifyContent: 'space-between',
                                    alignItems: 'center',
                                    gap: '8px',
                                  }}
                                >
                                  <span style={{ fontSize: '12px', fontWeight: 700, color: '#0F172A' }}>
                                    {s.name}{' '}
                                    <span style={{ fontWeight: 500, color: '#64748B' }}>
                                      ({s.city || ''}{s.state ? `, ${s.state}` : ''})
                                    </span>
                                  </span>
                                  <span style={{ fontSize: '10.5px', fontWeight: 700, color: '#1D4ED8' }}>
                                    {s.board || ''}
                                  </span>
                                </button>
                              ))
                            )}
                          </div>
                        )}
                      </div>
                      <small style={{ fontSize: '11px', color: '#64748B' }}>
                        Manager Note: Current school will be marked as &quot;Rejected by Parent&quot; for this lead; newly suggested school will sync to Student Dossier.
                      </small>
                    </div>
                  )}
                </div>

                <div className="modal-footer" style={{ flexShrink: 0, padding: '12px 18px' }}>
                  <button type="button" className="btn btn-outline" onClick={() => setConCallFeedbackTour(null)}>
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingConCallFeedback}
                    className="btn btn-success"
                    style={{ fontWeight: 700, background: '#10B981', borderColor: '#10B981' }}
                  >
                    {savingConCallFeedback ? 'Saving Feedback...' : 'Save Con Call Feedback'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}

      {/* Manager Manual Google Meet / Zoom Link Modal */}
      {linkModalTour && (
        <div className="modal-overlay" onClick={() => setLinkModalTour(null)}>
          <div className="modal-content" style={{ maxWidth: '480px' }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div>
                <h3 style={{ fontSize: '15.5px', fontWeight: 800, color: '#0F172A', margin: 0 }}>
                  <CrmIcon name="video" size={16} /> Send Google Meet / Zoom Link
                </h3>
                <span style={{ fontSize: '12px', color: '#64748B' }}>
                  {linkModalTour.lead?.studentName} ({linkModalTour.lead?.parentPhone}) — {linkModalTour.schoolName || linkModalTour.school?.name}
                </span>
              </div>
              <button className="btn btn-sm btn-outline" onClick={() => setLinkModalTour(null)}>
                <CrmIcon name="x" size={16} />
              </button>
            </div>
            <form onSubmit={handleSendManualLink}>
              <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                <div className="form-group" style={{ margin: 0 }}>
                  <label className="form-label">Google Meet / Zoom Link *</label>
                  <input
                    type="url"
                    className="form-control"
                    required
                    value={manualMeetLink}
                    onChange={(e) => setManualMeetLink(e.target.value)}
                    placeholder="https://meet.google.com/abc-defg-hij"
                  />
                </div>
                <div className="form-group" style={{ margin: 0 }}>
                  <label className="form-label">Confirmed Visit Date &amp; Time *</label>
                  <input
                    type="datetime-local"
                    className="form-control"
                    required
                    value={manualLinkTime}
                    onChange={(e) => setManualLinkTime(e.target.value)}
                  />
                  <small style={{ color: '#64748B', fontSize: '11px' }}>
                    1 hour before this time, you will get a Dashboard Alert &amp; the parent will automatically receive a WhatsApp reminder!
                  </small>
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-outline" onClick={() => setLinkModalTour(null)}>
                  Cancel
                </button>
                <button type="submit" disabled={sendingLink} className="btn btn-primary">
                  {sendingLink ? 'Sending...' : 'Save & Send on WhatsApp'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Manager Manual Offline School Address Modal */}
      {addressModalTour && (
        <div className="modal-overlay" onClick={() => setAddressModalTour(null)}>
          <div className="modal-content" style={{ maxWidth: '480px' }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div>
                <h3 style={{ fontSize: '15.5px', fontWeight: 800, color: '#0F172A', margin: 0 }}>
                  <CrmIcon name="map-pin" size={16} /> Send School Address on WhatsApp
                </h3>
                <span style={{ fontSize: '12px', color: '#64748B' }}>
                  {addressModalTour.lead?.studentName} ({addressModalTour.lead?.parentPhone}) — {addressModalTour.schoolName || addressModalTour.school?.name}
                </span>
              </div>
              <button className="btn btn-sm btn-outline" onClick={() => setAddressModalTour(null)}>
                <CrmIcon name="x" size={16} />
              </button>
            </div>
            <form onSubmit={handleSendManualAddress}>
              <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                <div className="form-group" style={{ margin: 0 }}>
                  <label className="form-label">Full School Campus Address *</label>
                  <textarea
                    rows={3}
                    className="form-control"
                    required
                    value={manualAddress}
                    onChange={(e) => setManualAddress(e.target.value)}
                    placeholder="Enter exact campus address, landmark, city & state..."
                  />
                </div>
                <div className="form-group" style={{ margin: 0 }}>
                  <label className="form-label">Visit Date &amp; Time</label>
                  <input
                    type="datetime-local"
                    className="form-control"
                    value={manualAddressTime}
                    onChange={(e) => setManualAddressTime(e.target.value)}
                  />
                </div>
                <div className="form-group" style={{ margin: 0 }}>
                  <label className="form-label">Additional Instructions (Optional)</label>
                  <input
                    type="text"
                    className="form-control"
                    value={manualAddressNotes}
                    onChange={(e) => setManualAddressNotes(e.target.value)}
                    placeholder="e.g. Meet Admission Coordinator at Main Gate"
                  />
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-outline" onClick={() => setAddressModalTour(null)}>
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={sendingAddress}
                  className="btn btn-primary"
                  style={{ background: '#0F766E', borderColor: '#0F766E' }}
                >
                  {sendingAddress ? 'Sending...' : 'Send Address on WhatsApp'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
