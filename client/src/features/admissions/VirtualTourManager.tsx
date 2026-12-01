import React, { useState, useEffect } from 'react';
import CrmIcon from '../../components/CrmIcon';
import { apiCall } from '../../lib/api';

interface TourItem {
  id: string;
  leadId: string;
  schoolId?: string | null;
  schoolName?: string | null;
  tourType: 'ONLINE_ZOOM' | 'VISIT_PHYSICAL' | 'OFFLINE_CAMPUS';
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
  const [filterType, setFilterType] = useState<'ALL' | 'ONLINE_ZOOM' | 'VISIT_PHYSICAL'>('ALL');

  // Schedule modal
  const [showScheduleModal, setShowScheduleModal] = useState(false);
  const [newLeadId, setNewLeadId] = useState('');
  const [newSchoolId, setNewSchoolId] = useState('');
  const [newTourType, setNewTourType] = useState<'ONLINE_ZOOM' | 'VISIT_PHYSICAL'>('ONLINE_ZOOM');
  const [newScheduledAt, setNewScheduledAt] = useState(
    new Date(Date.now() + 86400000).toISOString().slice(0, 16)
  );
  const [newZoomUrl, setNewZoomUrl] = useState('');
  const [scheduling, setScheduling] = useState(false);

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
  const [proceedDecision, setProceedDecision] = useState<'YES' | 'NO'>('YES');
  const [postFeedback, setPostFeedback] = useState('');
  const [agreedFeeVal, setAgreedFeeVal] = useState('450000');
  const [paymentStatus, setPaymentStatus] = useState<'FULL_PAID' | 'TOKEN_PAID' | 'INSTALLMENTS'>('FULL_PAID');
  const [paymentMode, setPaymentMode] = useState<string>('UPI');
  const [transactionRef, setTransactionRef] = useState<string>('');
  const [savingFeedback, setSavingFeedback] = useState(false);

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
      await apiCall('/applications/tours/schedule', 'POST', {
        leadId: newLeadId,
        schoolId: newSchoolId || undefined,
        schoolName: selectedSchool?.name || undefined,
        tourType: newTourType,
        scheduledAt: new Date(newScheduledAt).toISOString(),
        zoomMeetingUrl: newTourType === 'ONLINE_ZOOM' ? newZoomUrl : undefined,
      });
      onShowToast(
        `${newTourType === 'ONLINE_ZOOM' ? 'Virtual Zoom Tour' : 'Campus Visit'} scheduled! Parent & Manager notified.`,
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

  const handleCompleteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!completingTour) return;
    setSavingFeedback(true);
    try {
      await apiCall(`/applications/tours/${completingTour.id}/complete`, 'POST', {
        proceedAdmission: proceedDecision === 'YES',
        feedback: postFeedback.trim(),
        totalFee: Number(agreedFeeVal || 450000),
        paymentStatus: proceedDecision === 'YES' ? paymentStatus : undefined,
        paymentMode: proceedDecision === 'YES' ? paymentMode : undefined,
        transactionRef: proceedDecision === 'YES' && transactionRef ? transactionRef.trim() : undefined,
      });
      onShowToast(
        proceedDecision === 'YES'
          ? paymentStatus === 'FULL_PAID'
            ? 'Tour completed! Full fee payment recorded & admission confirmed!'
            : paymentStatus === 'TOKEN_PAID'
            ? 'Tour completed! Token fee recorded & remaining installments scheduled.'
            : 'Tour completed! Admission confirmed & 3-Tier Milestone Fee Installment plan generated.'
          : 'Tour marked as completed (Not proceeding with admission).',
        'success'
      );
      setCompletingTour(null);
      setPostFeedback('');
      setTransactionRef('');
      fetchTours();
      onRefresh();
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to complete tour.', 'danger');
    } finally {
      setSavingFeedback(false);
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
      return t.tourType === filterType;
    })
    .sort((a: any, b: any) => {
      const tA = new Date(a.createdAt || a.updatedAt || a.scheduledAt || 0).getTime();
      const tB = new Date(b.createdAt || b.updatedAt || b.scheduledAt || 0).getTime();
      return tB - tA;
    });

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
        <div style={{ display: 'flex', gap: '8px' }}>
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
            gridTemplateColumns: 'repeat(auto-fill, minmax(360px, 1fr))',
            gap: '16px',
          }}
        >
          {filteredTours.map((tour) => {
            const timeBadge = getTimeBadge(tour.scheduledAt);
            const isCompleted = tour.status === 'COMPLETED';
            const isZoom = tour.tourType === 'ONLINE_ZOOM';

            return (
              <div
                key={tour.id}
                style={{
                  background: '#FFFFFF',
                  borderRadius: '12px',
                  border: isCompleted
                    ? '1px solid #E2E8F0'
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
                      background: isZoom ? '#EFF6FF' : '#FEF3C7',
                      color: isZoom ? '#1D4ED8' : '#B45309',
                      fontWeight: 700,
                      fontSize: '11px',
                      padding: '3px 8px',
                      borderRadius: '6px',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px',
                    }}
                  >
                    {isZoom ? (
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
                        setProceedDecision('YES');
                        setPostFeedback('');
                        setAgreedFeeVal(String(tour.lead?.budgetMax || 450000));
                      }}
                    >
                      <CrmIcon name="check-circle" size={14} /> Complete &amp; Record Fees
                    </button>
                  )}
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
                    onChange={(e) => setNewLeadId(e.target.value)}
                  >
                    <option value="">-- Select Student / Lead --</option>
                    {leads.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.studentName} (Parent: {l.parentName || 'Parent'} - {l.fatherPhone || l.mobile})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="form-group">
                  <label className="form-label">Select Partner School *</label>
                  <select
                    className="form-control"
                    value={newSchoolId}
                    onChange={(e) => setNewSchoolId(e.target.value)}
                  >
                    <option value="">-- General / To Be Decided --</option>
                    {schools.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.city})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="form-group">
                  <label className="form-label">Tour Type *</label>
                  <div style={{ display: 'flex', gap: '10px' }}>
                    <button
                      type="button"
                      className={`btn btn-sm ${newTourType === 'ONLINE_ZOOM' ? 'btn-primary' : 'btn-outline'}`}
                      style={{ flex: 1, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}
                      onClick={() => setNewTourType('ONLINE_ZOOM')}
                    >
                      <CrmIcon name="video" size={14} /> Online Live Zoom Tour
                    </button>
                    <button
                      type="button"
                      className={`btn btn-sm ${newTourType === 'VISIT_PHYSICAL' ? 'btn-primary' : 'btn-outline'}`}
                      style={{ flex: 1, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}
                      onClick={() => setNewTourType('VISIT_PHYSICAL')}
                    >
                      <CrmIcon name="building" size={14} /> Physical Campus Visit
                    </button>
                  </div>
                </div>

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

                {newTourType === 'ONLINE_ZOOM' && (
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

      {/* Post-Tour Feedback & Admission Proceed Modal */}
      {completingTour && (
        <div className="modal-overlay" onClick={() => setCompletingTour(null)}>
          <div
            className="modal-content"
            style={{
              maxWidth: '540px',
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
                  <CrmIcon name="check-circle" size={16} /> Post-Tour Feedback &amp; Admission Decision
                </h3>
                <span style={{ fontSize: '12px', color: '#64748B' }}>
                  Tour for <strong>{completingTour.lead?.studentName}</strong> ({completingTour.schoolName || 'School'})
                </span>
              </div>
              <button className="btn btn-sm btn-outline" onClick={() => setCompletingTour(null)}>
                <CrmIcon name="x" size={16} />
              </button>
            </div>

            <form
              onSubmit={handleCompleteSubmit}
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
                <div
                  style={{
                    background: '#F8FAFC',
                    border: '1px solid #E2E8F0',
                    borderRadius: '10px',
                    padding: '14px',
                  }}
                >
                  <label
                    className="form-label"
                    style={{ fontSize: '13px', fontWeight: 800, color: '#0F172A', marginBottom: '8px' }}
                  >
                    Proceed with admission? *
                  </label>
                  <div style={{ display: 'flex', gap: '12px' }}>
                    <button
                      type="button"
                      className={`btn ${proceedDecision === 'YES' ? 'btn-success' : 'btn-outline'}`}
                      style={{
                        flex: 1,
                        padding: '12px',
                        fontSize: '14px',
                        fontWeight: 700,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '6px',
                      }}
                      onClick={() => setProceedDecision('YES')}
                    >
                      <CrmIcon name="check" size={18} /> Yes, Proceed with Admission
                    </button>
                    <button
                      type="button"
                      className={`btn ${proceedDecision === 'NO' ? 'btn-danger' : 'btn-outline'}`}
                      style={{
                        flex: 1,
                        padding: '12px',
                        fontSize: '14px',
                        fontWeight: 700,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '6px',
                      }}
                      onClick={() => setProceedDecision('NO')}
                    >
                      <CrmIcon name="x" size={18} /> No, Not Proceeding
                    </button>
                  </div>
                </div>

                {proceedDecision === 'YES' && (
                  <div
                    style={{
                      background: '#F0FDF4',
                      border: '1px solid #BBF7D0',
                      borderRadius: '10px',
                      padding: '14px',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '12px',
                    }}
                  >
                    <div className="form-group" style={{ margin: 0 }}>
                      <label className="form-label" style={{ color: '#166534', fontWeight: 800 }}>
                        Agreed Annual Fee (₹) *
                      </label>
                      <input
                        type="number"
                        className="form-control"
                        required
                        value={agreedFeeVal}
                        onChange={(e) => setAgreedFeeVal(e.target.value)}
                        placeholder="2000000"
                        style={{ fontSize: '15px', fontWeight: 700 }}
                      />
                    </div>

                    {/* Fee Payment Options */}
                    <div>
                      <label className="form-label" style={{ color: '#166534', fontWeight: 800, marginBottom: '6px' }}>
                        Fee Payment Status / Mode *
                      </label>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: '8px' }}>
                        <button
                          type="button"
                          onClick={() => setPaymentStatus('FULL_PAID')}
                          style={{
                            padding: '10px 8px',
                            borderRadius: '8px',
                            border: `2px solid ${paymentStatus === 'FULL_PAID' ? '#16A34A' : '#CBD5E1'}`,
                            background: paymentStatus === 'FULL_PAID' ? '#DCFCE7' : '#FFFFFF',
                            color: paymentStatus === 'FULL_PAID' ? '#166534' : '#475569',
                            fontWeight: 800,
                            fontSize: '12px',
                            cursor: 'pointer',
                            textAlign: 'center',
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '5px' }}><CrmIcon name="wallet" size={14} /> Full Fees Paid</div>
                          <div style={{ fontSize: '10.5px', fontWeight: 500, marginTop: '2px' }}>(100% Complete)</div>
                        </button>
                        <button
                          type="button"
                          onClick={() => setPaymentStatus('TOKEN_PAID')}
                          style={{
                            padding: '10px 8px',
                            borderRadius: '8px',
                            border: `2px solid ${paymentStatus === 'TOKEN_PAID' ? '#2563EB' : '#CBD5E1'}`,
                            background: paymentStatus === 'TOKEN_PAID' ? '#DBEAFE' : '#FFFFFF',
                            color: paymentStatus === 'TOKEN_PAID' ? '#1E40AF' : '#475569',
                            fontWeight: 800,
                            fontSize: '12px',
                            cursor: 'pointer',
                            textAlign: 'center',
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '5px' }}><CrmIcon name="zap" size={14} /> Token Paid</div>
                          <div style={{ fontSize: '10.5px', fontWeight: 500, marginTop: '2px' }}>(30% Now, 70% Later)</div>
                        </button>
                        <button
                          type="button"
                          onClick={() => setPaymentStatus('INSTALLMENTS')}
                          style={{
                            padding: '10px 8px',
                            borderRadius: '8px',
                            border: `2px solid ${paymentStatus === 'INSTALLMENTS' ? '#0F172A' : '#CBD5E1'}`,
                            background: paymentStatus === 'INSTALLMENTS' ? '#F1F5F9' : '#FFFFFF',
                            color: paymentStatus === 'INSTALLMENTS' ? '#0F172A' : '#475569',
                            fontWeight: 800,
                            fontSize: '12px',
                            cursor: 'pointer',
                            textAlign: 'center',
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '5px' }}><CrmIcon name="calendar" size={14} /> Installments</div>
                          <div style={{ fontSize: '10.5px', fontWeight: 500, marginTop: '2px' }}>(3-Tier Milestones)</div>
                        </button>
                      </div>
                    </div>

                    {paymentStatus === 'FULL_PAID' && (
                      <div style={{ background: '#DCFCE7', borderRadius: '8px', padding: '10px 12px', fontSize: '12px', color: '#166534' }}>
                        <CrmIcon name="check-circle" size={14} color="#166534" /> <strong>100% Full Payment Paid:</strong> ₹{Number(agreedFeeVal || 0).toLocaleString('en-IN')} will be recorded as received. Admission confirmed and receipt will be generated immediately!
                      </div>
                    )}

                    {paymentStatus === 'TOKEN_PAID' && (
                      <div style={{ background: '#EFF6FF', borderRadius: '8px', padding: '10px 12px', fontSize: '12px', color: '#1E40AF' }}>
                        <CrmIcon name="zap" size={14} color="#1E40AF" /> <strong>30% Token Paid:</strong> ₹{Math.round(Number(agreedFeeVal || 0) * 0.3).toLocaleString('en-IN')} recorded as received today. Remaining 2 term installments will be scheduled.
                      </div>
                    )}

                    {paymentStatus === 'INSTALLMENTS' && (
                      <div style={{ fontSize: '11.5px', color: '#166534' }}>
                        <div style={{ fontWeight: 700, marginBottom: '4px' }}>3-Tier Milestone Fee Schedule:</div>
                        <ul style={{ margin: 0, paddingLeft: '16px' }}>
                          <li>Milestone 1: 30% Token / Confirmation (Immediate)</li>
                          <li>Milestone 2: 50% Term 2 (After 2 Months)</li>
                          <li>Milestone 3: 20% Final Clearance (Month 4)</li>
                        </ul>
                      </div>
                    )}

                    {(paymentStatus === 'FULL_PAID' || paymentStatus === 'TOKEN_PAID') && (
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.2fr', gap: '8px', marginTop: '2px' }}>
                        <div>
                          <label className="form-label" style={{ fontSize: '11.5px', color: '#166534', fontWeight: 700 }}>
                            Payment Method:
                          </label>
                          <select
                            className="form-control"
                            value={paymentMode}
                            onChange={(e) => setPaymentMode(e.target.value)}
                            style={{ fontSize: '12.5px', fontWeight: 600 }}
                          >
                            <option value="UPI">UPI / GPay / PhonePe</option>
                            <option value="NET_BANKING">Bank Transfer (NEFT/RTGS)</option>
                            <option value="CASH">Cash Deposit</option>
                            <option value="CHEQUE">Cheque / DD</option>
                            <option value="CARD">Debit / Credit Card</option>
                          </select>
                        </div>
                        <div>
                          <label className="form-label" style={{ fontSize: '11.5px', color: '#166534', fontWeight: 700 }}>
                            UTR / Transaction Ref:
                          </label>
                          <input
                            type="text"
                            className="form-control"
                            placeholder="e.g. UPI/810422/TXN01"
                            value={transactionRef}
                            onChange={(e) => setTransactionRef(e.target.value)}
                            style={{ fontSize: '12px' }}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                )}

                <div className="form-group">
                  <label className="form-label">Post-Tour Parent Feedback &amp; Observations *</label>
                  <textarea
                    rows={3}
                    className="form-control"
                    required
                    placeholder="Parent liked the campus facilities, hostel food, agreed on payment schedule..."
                    value={postFeedback}
                    onChange={(e) => setPostFeedback(e.target.value)}
                  />
                </div>
              </div>

              <div
                className="modal-footer"
                style={{
                  flexShrink: 0,
                  borderTop: '1px solid #E2E8F0',
                  background: '#FFFFFF',
                  padding: '12px 18px',
                }}
              >
                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={() => setCompletingTour(null)}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingFeedback}
                  className={`btn ${proceedDecision === 'YES' ? 'btn-success' : 'btn-primary'}`}
                >
                  {savingFeedback ? 'Saving...' : 'Save Decision & Close Tour'}
                </button>
              </div>
            </form>
          </div>
        </div>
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
