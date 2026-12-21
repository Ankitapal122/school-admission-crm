import React, { useState, useEffect } from 'react';
import CrmIcon from '../../components/CrmIcon';
import { apiCall } from '../../lib/api';
import { PostTourDecisionModal } from './PostTourDecisionModal';

interface TourItem {
  id: string;
  leadId: string;
  schoolId?: string | null;
  schoolName?: string | null;
  tourType: 'ONLINE_ZOOM' | 'VISIT_PHYSICAL' | 'OFFLINE_CAMPUS' | 'RESCHEDULED';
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
    feesDisplay?: string;
    details?: any;
  };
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
  const [tours, setTours] = useState<TourItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [filterType, setFilterType] = useState<'ALL' | 'ONLINE_ZOOM' | 'VISIT_PHYSICAL' | 'RESCHEDULED'>('ALL');

  // Schedule modal
  const [showScheduleModal, setShowScheduleModal] = useState(false);
  const [newLeadId, setNewLeadId] = useState('');
  const [newSchoolId, setNewSchoolId] = useState('');
  const [newTourType, setNewTourType] = useState<'ONLINE_ZOOM' | 'VISIT_PHYSICAL' | 'RESCHEDULED'>('ONLINE_ZOOM');
  const [rescheduleMode, setRescheduleMode] = useState<'ONLINE' | 'OFFLINE'>('ONLINE');
  const [rescheduleReason, setRescheduleReason] = useState('Missed Previous Online Zoom (No-Show)');
  const [newScheduledAt, setNewScheduledAt] = useState(
    new Date(Date.now() + 86400000).toISOString().slice(0, 16)
  );
  const [newZoomUrl, setNewZoomUrl] = useState('');
  const [scheduling, setScheduling] = useState(false);
  const [selectedLeadDetail, setSelectedLeadDetail] = useState<any | null>(null);
  const [loadingLeadSchools, setLoadingLeadSchools] = useState(false);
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

  const handleScheduleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newLeadId) {
      onShowToast('Please select a student lead.', 'warning');
      return;
    }
    setScheduling(true);
    try {
      const selectedSchool = schools.find((s) => s.id === newSchoolId);
      const isOnlineEffective =
        newTourType === 'ONLINE_ZOOM' || (newTourType === 'RESCHEDULED' && rescheduleMode === 'ONLINE');
      const reasonText =
        newTourType === 'RESCHEDULED'
          ? `[${rescheduleMode === 'ONLINE' ? 'Online Zoom' : 'Offline Campus'} Reschedule] ${rescheduleReason}`
          : undefined;
      await apiCall('/applications/tours/schedule', 'POST', {
        leadId: newLeadId,
        schoolId: newSchoolId || undefined,
        schoolName: selectedSchool?.name || undefined,
        tourType: newTourType,
        scheduledAt: new Date(newScheduledAt).toISOString(),
        zoomMeetingUrl: isOnlineEffective ? newZoomUrl : undefined,
        rescheduleReason: reasonText,
      });
      onShowToast(
        `${
          newTourType === 'RESCHEDULED'
            ? 'Revisit / Reschedule'
            : newTourType === 'ONLINE_ZOOM'
            ? 'Virtual Zoom Tour'
            : 'Campus Visit'
        } scheduled! Parent & Manager notified.`,
        'success'
      );
      setShowScheduleModal(false);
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
            All Tours ({tours.length})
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
          <button className="btn btn-sm btn-primary" onClick={() => setShowScheduleModal(true)}>
            <CrmIcon name="calendar" size={14} /> Schedule New Tour / Visit
          </button>
        </div>
      </div>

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
            const isRescheduled = tour.tourType === 'RESCHEDULED';
            const isZoom =
              tour.tourType === 'ONLINE_ZOOM' ||
              (isRescheduled && !String(tour.postTourFeedback || '').toLowerCase().includes('offline'));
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
                  }}
                >
                  <span
                    style={{
                      background: isRescheduled ? '#F3E8FF' : isZoom ? '#EFF6FF' : '#FEF3C7',
                      color: isRescheduled ? '#6B21A8' : isZoom ? '#1D4ED8' : '#B45309',
                      fontWeight: 700,
                      fontSize: '11px',
                      padding: '3px 8px',
                      borderRadius: '6px',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px',
                    }}
                  >
                    {isRescheduled ? (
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
                  <h4
                    style={{
                      margin: '0 0 2px 0',
                      fontSize: '15px',
                      fontWeight: 800,
                      color: '#0F172A',
                    }}
                  >
                    {tour.lead?.studentName || 'Student'}
                  </h4>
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
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px' }}>
                    <span style={{ color: '#64748B' }}>Scheduled For:</span>
                    <strong style={{ color: '#0F172A' }}>
                      {new Date(tour.scheduledAt).toLocaleString('en-IN', {
                        day: 'numeric',
                        month: 'short',
                        year: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </strong>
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
                        borderTop: '1px dashed #FCD34D',
                        color: '#B45309',
                        fontWeight: 700,
                        fontSize: '11.5px',
                      }}
                    >
                      <CrmIcon name="alert" size={13} color="#B45309" /> Google Meet / Zoom link pending — please share manually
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
                {isCompleted && (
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

                {/* Action buttons */}
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginTop: 'auto', paddingTop: '4px' }}>
                  {isZoom && !isCompleted && (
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
                        background: tour.zoomMeetingUrl ? '#2563EB' : '#D97706',
                        borderColor: tour.zoomMeetingUrl ? '#2563EB' : '#D97706',
                      }}
                      onClick={() => {
                        setLinkModalTour(tour);
                        setManualMeetLink(tour.zoomMeetingUrl || '');
                        setManualLinkTime(
                          tour.scheduledAt ? new Date(tour.scheduledAt).toISOString().slice(0, 16) : ''
                        );
                      }}
                    >
                      <CrmIcon name="video" size={14} />{' '}
                      {tour.zoomMeetingUrl ? 'Update / Resend Link' : 'Send Meet / Zoom Link'}
                    </button>
                  )}

                  {!isZoom && !isCompleted && (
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

                  {isZoom && tour.zoomMeetingUrl && (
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

                  {!isCompleted && (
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
                      <CrmIcon name="check-circle" size={14} /> Complete &amp; Record Fees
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

      {/* Schedule Tour Modal */}
      {showScheduleModal && (
        <div className="modal-overlay" onClick={() => setShowScheduleModal(false)}>
          <div
            className="modal-content"
            style={{
              maxWidth: '520px',
              maxHeight: '90vh',
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header" style={{ flexShrink: 0 }}>
              <div>
                <h3 style={{ fontSize: '16px', fontWeight: 800, color: '#0F172A', margin: 0 }}>
                  <CrmIcon name="calendar" size={16} /> Schedule Virtual Tour or Campus Visit
                </h3>
                <span style={{ fontSize: '12px', color: '#64748B' }}>
                  Parent will receive instant confirmation &amp; reminder on WhatsApp
                </span>
              </div>
              <button className="btn btn-sm btn-outline" onClick={() => setShowScheduleModal(false)}>
                <CrmIcon name="x" size={16} />
              </button>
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
                  gap: '14px',
                  overflowY: 'auto',
                  flex: 1,
                  minHeight: 0,
                }}
              >
                <div className="form-group">
                  <label className="form-label">Select Student Lead *</label>
                  <select
                    className="form-control"
                    required
                    value={newLeadId}
                    onChange={(e) => {
                      setNewLeadId(e.target.value);
                      setNewSchoolId('');
                    }}
                  >
                    <option value="">-- Select Student / Lead --</option>
                    {leads.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.studentName} (Parent: {l.parentName || 'Parent'} - {l.fatherPhone || l.mobile || l.parentPhone || ''})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="form-group" style={{ position: 'relative', width: '100%' }}>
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
                          fontSize: '11.5px',
                          fontWeight: 700,
                          cursor: 'pointer',
                          padding: 0,
                          marginBottom: '4px',
                        }}
                      >
                        {showAllAreaSchools
                          ? `Show ${selectedLeadAreaLabel} Schools Only`
                          : `Show All India Schools (${schools.length})`}
                      </button>
                    )}
                  </div>

                  {/* Contained In-Box Custom Dropdown (Never overflows outside modal) */}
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
                      <div style={{ maxHeight: '220px', overflowY: 'auto', WebkitOverflowScrolling: 'touch' }}>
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
                                    letterSpacing: '0.03em',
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
                                        whiteSpace: 'normal',
                                        wordBreak: 'break-word',
                                      }}
                                    >
                                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '8px' }}>
                                        <span style={{ fontSize: '12.5px', fontWeight: active ? 800 : 700, color: active ? '#1D4ED8' : '#0F172A', lineHeight: 1.35 }}>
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
                                    letterSpacing: '0.03em',
                                  }}
                                >
                                  {showAllAreaSchools
                                    ? `All Partner Schools (${groupedModalSchools.areaList.length})`
                                    : selectedLeadAreaLabel
                                      ? `More Schools in ${selectedLeadAreaLabel} (${groupedModalSchools.areaList.length})`
                                      : `All Partner Schools (${groupedModalSchools.areaList.length})`}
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
                                        gap: '3px',
                                        whiteSpace: 'normal',
                                        wordBreak: 'break-word',
                                      }}
                                    >
                                      <span style={{ fontSize: '12.5px', fontWeight: active ? 800 : 600, color: active ? '#1D4ED8' : '#0F172A', lineHeight: 1.35 }}>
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

                  {selectedLeadObj && (
                    <small
                      style={{
                        color: groupedModalSchools.totalCount > 0 ? '#15803D' : '#B91C1C',
                        fontSize: '11.5px',
                        fontWeight: 600,
                        display: 'block',
                        marginTop: '4px',
                      }}
                    >
                      {loadingLeadSchools
                        ? `Checking schools shared with ${selectedLeadObj.studentName}...`
                        : groupedModalSchools.topShared.length > 0
                          ? `Top: ${groupedModalSchools.topShared.length} WhatsApp/Shortlisted school(s) • Below: ${groupedModalSchools.areaList.length} more school(s) in ${selectedLeadAreaLabel || 'selected area'}`
                          : selectedLeadAreaLabel
                            ? groupedModalSchools.areaList.length > 0
                              ? `Showing ${groupedModalSchools.areaList.length} school(s) in ${selectedLeadObj.studentName}'s selected area (${selectedLeadAreaLabel})`
                              : `No schools found in ${selectedLeadObj.studentName}'s selected area (${selectedLeadAreaLabel}).`
                            : `Showing ${groupedModalSchools.areaList.length} partner school(s)`}
                    </small>
                  )}
                </div>

                <div className="form-group">
                  <label className="form-label">Tour Type *</label>
                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className={`btn btn-sm ${newTourType === 'ONLINE_ZOOM' ? 'btn-primary' : 'btn-outline'}`}
                      style={{ flex: '1 1 130px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}
                      onClick={() => setNewTourType('ONLINE_ZOOM')}
                    >
                      <CrmIcon name="video" size={14} /> Online Live Zoom Tour
                    </button>
                    <button
                      type="button"
                      className={`btn btn-sm ${newTourType === 'VISIT_PHYSICAL' ? 'btn-primary' : 'btn-outline'}`}
                      style={{ flex: '1 1 130px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}
                      onClick={() => setNewTourType('VISIT_PHYSICAL')}
                    >
                      <CrmIcon name="building" size={14} /> Physical Campus Visit
                    </button>
                    <button
                      type="button"
                      className={`btn btn-sm ${newTourType === 'RESCHEDULED' ? 'btn-primary' : 'btn-outline'}`}
                      style={{
                        flex: '1 1 130px',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '6px',
                        ...(newTourType === 'RESCHEDULED' ? { background: '#7C3AED', borderColor: '#7C3AED' } : {}),
                      }}
                      onClick={() => setNewTourType('RESCHEDULED')}
                    >
                      <CrmIcon name="refresh-cw" size={14} /> Revisit / Reschedule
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

                <div className="form-group">
                  <label className="form-label">Scheduled Date &amp; Time *</label>
                  <input
                    type="datetime-local"
                    className="form-control"
                    required
                    value={newScheduledAt}
                    onChange={(e) => setNewScheduledAt(e.target.value)}
                  />
                </div>

                {(newTourType === 'ONLINE_ZOOM' || (newTourType === 'RESCHEDULED' && rescheduleMode === 'ONLINE')) && (
                  <div className="form-group">
                    <label className="form-label">Google Meet / Zoom Link (Optional — Manager can add later)</label>
                    <input
                      type="url"
                      className="form-control"
                      value={newZoomUrl}
                      onChange={(e) => setNewZoomUrl(e.target.value)}
                      placeholder="https://meet.google.com/... or https://zoom.us/j/..."
                    />
                    <small style={{ color: '#64748B', fontSize: '11px' }}>
                      Manager will receive a dashboard alert &amp; parent will receive an automatic WhatsApp reminder 1 hour before the visit.
                    </small>
                  </div>
                )}
              </div>

              <div className="modal-footer">
                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={() => setShowScheduleModal(false)}
                >
                  Cancel
                </button>
                <button type="submit" disabled={scheduling} className="btn btn-primary">
                  {scheduling ? 'Scheduling...' : 'Confirm & Schedule Tour'}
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
