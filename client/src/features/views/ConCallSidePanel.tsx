import React, { useEffect, useState } from 'react';
import { apiCall } from '../../lib/api';
import CrmIcon from '../../components/CrmIcon';

interface ConCallSidePanelProps {
  mode: 'timeline' | 'schedule';
  row: any | null;
  studentRecord: any | null;
  leads: any[];
  schools: any[];
  onClose: () => void;
  onSwitchToSchedule: (prefillRow?: any) => void;
  onOpenFullRecord: (leadId: string) => void;
  onSaved: (scheduledDateKey: string) => void;
  onShowToast: (msg: string, type?: 'success' | 'danger' | 'warning') => void;
}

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

const getDefaultTomorrowDate = (): string => {
  const d = new Date(Date.now() + 24 * 60 * 60 * 1000);
  return d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
};

export const ConCallSidePanel: React.FC<ConCallSidePanelProps> = ({
  mode,
  row,
  studentRecord,
  leads,
  schools,
  onClose,
  onSwitchToSchedule,
  onOpenFullRecord,
  onSaved,
  onShowToast,
}) => {
  // Timeline state
  const [leadDetail, setLeadDetail] = useState<any | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [noteOpen, setNoteOpen] = useState(false);
  const [noteText, setNoteText] = useState('');
  const [savingNote, setSavingNote] = useState(false);

  // Schedule form state
  const [selectedLeadId, setSelectedLeadId] = useState<string>('');
  const [selectedSchoolId, setSelectedSchoolId] = useState<string>('');
  const [callDate, setCallDate] = useState<string>(getDefaultTomorrowDate());
  const [callTime, setCallTime] = useState<string>('11:30');
  const [notes, setNotes] = useState<string>('');
  const [savingSchedule, setSavingSchedule] = useState(false);

  // Sync schedule prefill when opening schedule mode
  useEffect(() => {
    if (mode !== 'schedule') return;
    const preLeadId = row?.leadId || leads[0]?.id || '';
    setSelectedLeadId(preLeadId);
    const matchedSchool = schools.find(
      (s) => s.id === row?.schoolId || (row?.schoolName && s.name === row.schoolName),
    );
    setSelectedSchoolId(matchedSchool?.id || schools[0]?.id || '');
    setCallDate(getDefaultTomorrowDate());
    setCallTime('11:30');
    setNotes(
      row?.id && !String(row.id).startsWith('lead-cc-')
        ? `Rescheduled conference call for ${row.studentName || 'student'}`
        : '',
    );
  }, [mode, row?.leadId, row?.schoolName, row?.schoolId]);

  // Fetch live lead details (remarks + callLogs + shortlists) when in timeline mode
  useEffect(() => {
    if (mode !== 'timeline' || !row?.leadId) {
      setLeadDetail(null);
      return;
    }
    let active = true;
    setLoadingDetail(true);
    apiCall(`/leads/${row.leadId}`, 'GET', null, { skipCache: true })
      .then((res) => {
        if (active) setLeadDetail(res?.lead || res?.data || res || null);
      })
      .catch(() => {
        if (active) setLeadDetail(null);
      })
      .finally(() => {
        if (active) setLoadingDetail(false);
      });
    return () => {
      active = false;
    };
  }, [mode, row?.leadId]);

  const handleSaveNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteText.trim() || !row?.leadId) return;
    setSavingNote(true);
    try {
      await apiCall(`/leads/${row.leadId}/remarks`, 'POST', {
        content: noteText.trim(),
      });
      setNoteText('');
      setNoteOpen(false);
      onShowToast('Follow-up note added!', 'success');
      const res = await apiCall(`/leads/${row.leadId}`, 'GET', null, { skipCache: true }).catch(() => null);
      if (res) setLeadDetail(res?.lead || res?.data || res || null);
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to add note.', 'danger');
    } finally {
      setSavingNote(false);
    }
  };

  const handleSaveSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedLeadId || !selectedSchoolId || !callDate || !callTime) {
      onShowToast('Please select student, school, date and time.', 'warning');
      return;
    }
    setSavingSchedule(true);
    try {
      const scheduledAt = new Date(`${callDate}T${callTime}:00+05:30`).toISOString();
      await apiCall('/applications/tours/schedule', 'POST', {
        leadId: selectedLeadId,
        schoolId: selectedSchoolId,
        tourType: 'CONFERENCE_CALL',
        scheduledAt,
        notes: notes.trim() || undefined,
      });
      onShowToast('Conference call scheduled! Automated reminders are active.', 'success');
      onSaved(callDate);
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to schedule conference call.', 'danger');
    } finally {
      setSavingSchedule(false);
    }
  };

  const selectedLeadObj = leads.find((l) => l.id === selectedLeadId) || null;

  // Build unified chronological timeline for Image 4 drawer
  const timelineItems: Array<{
    ts: number;
    dateLabel: string;
    title: string;
    school?: string;
    outcome?: string;
    feedback?: string;
    badge?: string;
    color: string;
  }> = [];

  if (mode === 'timeline' && row) {
    const conCalls = Array.isArray(studentRecord?.conCalls) ? studentRecord.conCalls : [];
    conCalls.forEach((cc: any) => {
      const ts = cc.scheduledAt ? new Date(cc.scheduledAt).getTime() : 0;
      const isDone = Boolean(cc.outcome || cc.parentFeedback || cc.schoolFeedback || String(cc.status).toUpperCase() === 'COMPLETED');
      timelineItems.push({
        ts,
        dateLabel: formatIstDateTime(cc.scheduledAt),
        title: cc.isRescheduled
          ? 'Conference Call (Rescheduled)'
          : isDone
            ? 'Conference Call (Completed)'
            : 'Conference Call (Scheduled)',
        school: cc.schoolName,
        outcome: cc.outcome ? String(cc.outcome).replace(/_/g, ' ') : undefined,
        feedback: [
          cc.parentFeedback ? `Parent: ${cc.parentFeedback}` : '',
          cc.schoolFeedback ? `School: ${cc.schoolFeedback}` : '',
        ]
          .filter(Boolean)
          .join(' — '),
        color: isDone ? '#16A34A' : '#2563EB',
      });
      if (Array.isArray(cc.rescheduleHistory)) {
        cc.rescheduleHistory.forEach((rh: any, idx: number) => {
          const rTs = rh.rescheduledAt || rh.newScheduledAt ? new Date(rh.rescheduledAt || rh.newScheduledAt).getTime() : ts;
          timelineItems.push({
            ts: rTs,
            dateLabel: formatIstDateTime(rh.newScheduledAt || rh.rescheduledAt),
            title: `Call Rescheduled (#${idx + 1})`,
            school: cc.schoolName,
            feedback: rh.reason ? `Reason: ${rh.reason}` : 'Rescheduled to new time slot',
            color: '#D97706',
          });
        });
      }
    });

    const visits = [
      ...(Array.isArray(studentRecord?.onlineVisits)
        ? studentRecord.onlineVisits.map((v: any) => ({ ...v, modeLabel: 'Online Zoom Visit' }))
        : []),
      ...(Array.isArray(studentRecord?.offlineVisits)
        ? studentRecord.offlineVisits.map((v: any) => ({ ...v, modeLabel: 'Offline Campus Visit' }))
        : []),
    ];
    visits.forEach((v: any) => {
      const ts = v.scheduledAt ? new Date(v.scheduledAt).getTime() : 0;
      timelineItems.push({
        ts,
        dateLabel: formatIstDateTime(v.scheduledAt),
        title: `${v.modeLabel} (${String(v.status || 'SCHEDULED').replace(/_/g, ' ')})`,
        school: v.schoolName,
        feedback: v.parentNote || undefined,
        color: '#7C3AED',
      });
    });

    const callLogs = Array.isArray(leadDetail?.callLogs) ? leadDetail.callLogs : [];
    callLogs.forEach((cl: any) => {
      const dt = cl.calledAt || cl.createdAt;
      const ts = dt ? new Date(dt).getTime() : 0;
      timelineItems.push({
        ts,
        dateLabel: formatIstDateTime(dt),
        title: `Parent Call (${String(cl.outcome || 'Logged').replace(/_/g, ' ')})`,
        feedback: cl.notes || undefined,
        color: '#0D9488',
      });
    });

    const remarks = Array.isArray(leadDetail?.remarks) ? leadDetail.remarks : [];
    remarks.forEach((rk: any) => {
      const ts = rk.createdAt ? new Date(rk.createdAt).getTime() : 0;
      timelineItems.push({
        ts,
        dateLabel: formatIstDateTime(rk.createdAt),
        title: `Follow-up Note${rk.userName ? ` — ${rk.userName}` : ''}`,
        feedback: rk.content,
        color: '#475569',
      });
    });

    if (studentRecord?.registeredOn || leadDetail?.createdAt) {
      const regDt = studentRecord?.registeredOn || leadDetail?.createdAt;
      timelineItems.push({
        ts: new Date(regDt).getTime(),
        dateLabel: formatIstDateTime(regDt),
        title: 'Lead Registered / First Entry',
        feedback: `Lead ID: ${row.leadNumber}`,
        color: '#64748B',
      });
    }

    timelineItems.sort((a, b) => b.ts - a.ts);
  }

  return (
    <div
      className="card"
      style={{
        padding: '18px',
        borderRadius: '14px',
        border: '1px solid #E2E8F0',
        background: '#FFFFFF',
        boxShadow: '0 8px 24px rgba(15, 23, 42, 0.08)',
        position: 'sticky',
        top: '14px',
        display: 'flex',
        flexDirection: 'column',
        gap: '12px',
        maxHeight: 'calc(100vh - 110px)',
        overflowY: 'auto',
      }}
    >
      {mode === 'schedule' ? (
        <>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid #F1F5F9', paddingBottom: '10px' }}>
            <div>
              <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 800, color: '#0F172A' }}>
                {row ? 'Reschedule / New Call' : 'Schedule New Call'}
              </h3>
              <div style={{ fontSize: '11.5px', color: '#64748B', marginTop: '2px' }}>
                Auto WhatsApp reminders (1h, 5m, 2m) + Manager alert
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              style={{ border: 'none', background: '#F1F5F9', color: '#475569', width: '28px', height: '28px', borderRadius: '8px', cursor: 'pointer', fontWeight: 700 }}
            >
              ×
            </button>
          </div>

          <form onSubmit={handleSaveSchedule} style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <div>
              <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                Select Student
              </label>
              <select
                className="form-control"
                style={{ width: '100%', fontSize: '12.5px', height: '36px' }}
                value={selectedLeadId}
                onChange={(e) => setSelectedLeadId(e.target.value)}
                required
              >
                <option value="">-- Select Student --</option>
                {leads.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.studentName} ({l.leadNumber || l.leadCode || 'Lead'})
                  </option>
                ))}
              </select>
            </div>

            {selectedLeadObj && (
              <div>
                <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                  Parent Contact
                </label>
                <input
                  type="text"
                  className="form-control"
                  style={{ width: '100%', fontSize: '12.5px', height: '36px', background: '#F8FAFC' }}
                  readOnly
                  value={`${selectedLeadObj.fatherName || selectedLeadObj.parentName || 'Parent'} (${selectedLeadObj.parentPhone || selectedLeadObj.whatsappNumber || '-'})`}
                />
              </div>
            )}

            <div>
              <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                Select School
              </label>
              <select
                className="form-control"
                style={{ width: '100%', fontSize: '12.5px', height: '36px' }}
                value={selectedSchoolId}
                onChange={(e) => setSelectedSchoolId(e.target.value)}
                required
              >
                <option value="">-- Select School --</option>
                {schools.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
              <div>
                <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                  Call Date
                </label>
                <input
                  type="date"
                  className="form-control"
                  style={{ width: '100%', fontSize: '12.5px', height: '36px' }}
                  value={callDate}
                  onChange={(e) => setCallDate(e.target.value)}
                  required
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                  Call Time
                </label>
                <input
                  type="time"
                  className="form-control"
                  style={{ width: '100%', fontSize: '12.5px', height: '36px' }}
                  value={callTime}
                  onChange={(e) => setCallTime(e.target.value)}
                  required
                />
              </div>
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                Notes
              </label>
              <textarea
                className="form-control"
                rows={3}
                style={{ width: '100%', fontSize: '12.5px' }}
                placeholder="Discuss admission confirmation, fee details, seat availability..."
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </div>

            <div style={{ display: 'flex', gap: '8px', marginTop: '4px' }}>
              <button
                type="submit"
                className="btn btn-sm btn-primary"
                disabled={savingSchedule}
                style={{ flex: 1, height: '36px', fontWeight: 700 }}
              >
                {savingSchedule ? 'Saving...' : 'Save Schedule'}
              </button>
              <button
                type="button"
                className="btn btn-sm btn-outline"
                onClick={onClose}
                style={{ height: '36px', fontWeight: 600 }}
              >
                Cancel
              </button>
            </div>
          </form>
        </>
      ) : (
        <>
          {/* Timeline Header (Exact Image 4) */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '8px', borderBottom: '1px solid #F1F5F9', paddingBottom: '12px' }}>
            <div>
              <div style={{ fontSize: '14.5px', fontWeight: 800, color: '#0F172A' }}>
                Call History Timeline
              </div>
              <div style={{ fontSize: '13.5px', fontWeight: 700, color: '#1E293B', marginTop: '4px' }}>
                {row?.studentName} ({row?.leadNumber})
              </div>
              {(row?.classGrade || row?.board) && (
                <span
                  style={{
                    display: 'inline-block',
                    marginTop: '5px',
                    fontSize: '11px',
                    fontWeight: 600,
                    background: '#F1F5F9',
                    color: '#475569',
                    padding: '2px 8px',
                    borderRadius: '6px',
                  }}
                >
                  {[row?.classGrade, row?.board].filter(Boolean).join(' • ')}
                </span>
              )}
              <div style={{ fontSize: '11.5px', color: '#64748B', marginTop: '5px' }}>
                Parent: <strong style={{ color: '#0F172A' }}>{row?.parentName}</strong> • {row?.parentPhone || '-'}
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              title="Close panel"
              style={{ border: 'none', background: '#F1F5F9', color: '#475569', width: '28px', height: '28px', borderRadius: '8px', cursor: 'pointer', fontWeight: 700, flexShrink: 0 }}
            >
              ×
            </button>
          </div>

          {/* Vertical Timeline */}
          {loadingDetail && timelineItems.length === 0 ? (
            <div style={{ fontSize: '12.5px', color: '#64748B', padding: '14px 0', textAlign: 'center' }}>
              Loading history...
            </div>
          ) : timelineItems.length === 0 ? (
            <div style={{ fontSize: '12.5px', color: '#64748B', padding: '14px 0' }}>
              No conference call or follow-up history recorded yet.
            </div>
          ) : (
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: '14px',
                borderLeft: '2px solid #E2E8F0',
                paddingLeft: '14px',
                marginLeft: '6px',
              }}
            >
              {timelineItems.map((item, idx) => (
                <div key={idx} style={{ position: 'relative' }}>
                  <span
                    style={{
                      position: 'absolute',
                      left: '-20px',
                      top: '4px',
                      width: '10px',
                      height: '10px',
                      borderRadius: '999px',
                      background: item.color,
                      border: '2px solid #FFFFFF',
                      boxShadow: '0 0 0 1px #CBD5E1',
                    }}
                  />
                  <div style={{ fontSize: '11px', fontWeight: 600, color: '#64748B' }}>
                    {item.dateLabel}
                  </div>
                  <div style={{ fontSize: '12.5px', fontWeight: 800, color: '#0F172A', marginTop: '2px' }}>
                    {item.title}
                  </div>
                  {item.school && (
                    <div style={{ fontSize: '11.5px', color: '#1D4ED8', fontWeight: 600, marginTop: '2px' }}>
                      Assigned: {item.school}
                    </div>
                  )}
                  {item.outcome && (
                    <div style={{ fontSize: '11.5px', color: '#15803D', fontWeight: 600, marginTop: '2px' }}>
                      Outcome: {item.outcome}
                    </div>
                  )}
                  {item.feedback && (
                    <div style={{ fontSize: '11.5px', color: '#475569', marginTop: '2px', lineHeight: 1.45 }}>
                      {item.feedback}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* Inline Add Follow-up Note Box */}
          {noteOpen && (
            <form onSubmit={handleSaveNote} style={{ display: 'flex', flexDirection: 'column', gap: '6px', background: '#F8FAFC', padding: '10px', borderRadius: '8px', border: '1px solid #E2E8F0' }}>
              <textarea
                className="form-control"
                rows={2}
                placeholder="Write a follow-up note..."
                value={noteText}
                onChange={(e) => setNoteText(e.target.value)}
                style={{ fontSize: '12px', width: '100%' }}
              />
              <div style={{ display: 'flex', gap: '6px' }}>
                <button type="submit" className="btn btn-sm btn-primary" disabled={savingNote || !noteText.trim()} style={{ flex: 1 }}>
                  {savingNote ? 'Saving...' : 'Save Note'}
                </button>
                <button type="button" className="btn btn-sm btn-outline" onClick={() => setNoteOpen(false)}>
                  Cancel
                </button>
              </div>
            </form>
          )}

          {/* Bottom Action Buttons (Exact Image 4) */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', borderTop: '1px solid #F1F5F9', paddingTop: '12px', marginTop: 'auto' }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
              <button
                type="button"
                className="btn btn-sm btn-outline"
                style={{ fontSize: '12px', fontWeight: 700, justifyContent: 'center' }}
                onClick={() => setNoteOpen((p) => !p)}
              >
                + Add Follow-up Note
              </button>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                style={{ fontSize: '12px', fontWeight: 700, justifyContent: 'center' }}
                onClick={() => onSwitchToSchedule(row)}
              >
                Reschedule Call
              </button>
            </div>
            {row?.leadId && (
              <button
                type="button"
                className="btn btn-sm btn-outline"
                style={{ fontSize: '12px', fontWeight: 700, justifyContent: 'center', color: '#1D4ED8', borderColor: '#BFDBFE', background: '#EFF6FF' }}
                onClick={() => onOpenFullRecord(row.leadId)}
              >
                <CrmIcon name="file-text" size={13} color="#1D4ED8" /> Open Full Student Record
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
};

export default ConCallSidePanel;
