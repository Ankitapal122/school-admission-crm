import React, { useEffect, useState } from 'react';
import { apiCall } from '../../lib/api';
import CrmIcon from '../../components/CrmIcon';

interface Props {
  records: any[];
  loading: boolean;
  search: string;
  onSearchChange: (val: string) => void;
  recordFilter: 'all' | 'concall' | 'visiting' | 'admitted';
  onFilterChange: (val: 'all' | 'concall' | 'visiting' | 'admitted') => void;
  selectedId: string | null;
  onSelectId: (id: string | null) => void;
  onNavigateTab: (tab: string) => void;
  onRefresh: () => void;
}

const formatIstDateTime = (dt: Date | string | null | undefined): string => {
  if (!dt) return 'Not Recorded';
  const d = new Date(dt);
  if (Number.isNaN(d.getTime())) return 'Not Recorded';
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

const formatIstDateOnly = (dt: Date | string | null | undefined): string => {
  if (!dt) return 'Not Recorded';
  const d = new Date(dt);
  if (Number.isNaN(d.getTime())) return 'Not Recorded';
  return d.toLocaleDateString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
};

const formatCompactCity = (raw?: string | null): { text: string; full: string } => {
  const full = String(raw || '').trim();
  if (!full || full === '-') return { text: '-', full: '' };
  const parts = full
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length <= 3) return { text: full, full };
  return {
    text: `${parts.slice(0, 3).join(', ')} (+${parts.length - 3} more)`,
    full,
  };
};

const AvatarPlaceholder: React.FC<{ size?: number }> = ({ size = 104 }) => (
  <div
    style={{
      width: `${size}px`,
      height: `${size}px`,
      borderRadius: '10px',
      background: '#DCE3EC',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
      overflow: 'hidden',
    }}
  >
    <svg width={size * 0.62} height={size * 0.62} viewBox="0 0 24 24" fill="#FFFFFF">
      <circle cx="12" cy="8" r="4.2" />
      <path d="M4 20.5c0-4.2 3.6-7 8-7s8 2.8 8 7" />
    </svg>
  </div>
);

export const StudentRecordView: React.FC<Props> = ({
  records,
  loading,
  search,
  onSearchChange,
  recordFilter,
  onFilterChange,
  selectedId,
  onSelectId,
  onNavigateTab,
  onRefresh,
}) => {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [leadDetail, setLeadDetail] = useState<any | null>(null);
  const [liveFeeData, setLiveFeeData] = useState<{
    totalFee: number;
    totalPaid: number;
    balanceDue: number;
    installments: any[];
    schoolName: string;
    academicYear: string;
  } | null>(null);

  const selectedRecord = selectedId
    ? records.find((r) => r.leadId === selectedId) || null
    : null;

  useEffect(() => {
    if (!selectedRecord?.leadId) {
      setLeadDetail(null);
      setLiveFeeData(null);
      return;
    }
    let active = true;
    apiCall(`/leads/${selectedRecord.leadId}`, 'GET', null, { skipCache: true })
      .then((res) => {
        if (!active) return;
        setLeadDetail(res?.lead || res?.data || res || null);
      })
      .catch(() => {
        if (active) setLeadDetail(null);
      });

    // Fetch live Admission & Installment records for this student so Total Fee, Paid, Remaining Balance & One-Time Full Paid show accurately
    (async () => {
      try {
        const admRes = await apiCall(`/applications?leadId=${encodeURIComponent(selectedRecord.leadId)}`, 'GET', null, {
          skipCache: true,
        }).catch(() => null);
        const rawList = Array.isArray(admRes)
          ? admRes
          : admRes?.admissions || admRes?.applications || admRes?.data?.admissions || admRes?.data || [];
        const matchedAdms = (Array.isArray(rawList) ? rawList : []).filter(
          (a: any) => a?.leadId === selectedRecord.leadId,
        );
        if (!active) return;
        if (matchedAdms.length === 0) {
          setLiveFeeData(null);
          return;
        }
        const primaryAdm = matchedAdms[0];
        const instRes = await apiCall(`/applications/${primaryAdm.id}/installments`, 'GET', null, {
          skipCache: true,
        }).catch(() => null);
        const instList = Array.isArray(instRes)
          ? instRes
          : instRes?.installments || instRes?.data?.installments || instRes?.data || [];
        const cleanInst = Array.isArray(instList) ? instList : [];

        const totalFeeFromInst = cleanInst.reduce((acc: number, x: any) => acc + Number(x.amount || 0), 0);
        const totalFee =
          Number(primaryAdm.feeAgreed || primaryAdm.totalFee || primaryAdm.agreedFee || 0) || totalFeeFromInst;
        const totalPaidFromInst = cleanInst.reduce((acc: number, x: any) => {
          const isPaid = String(x.status || '').toUpperCase() === 'PAID' || Boolean(x.paidAt);
          const paidVal = Number(x.paidAmount || (isPaid ? x.amount : 0) || 0);
          return acc + paidVal;
        }, 0);
        const totalPaid =
          totalPaidFromInst > 0
            ? totalPaidFromInst
            : Number(primaryAdm.paidAmount || primaryAdm.feePaid || 0);
        const balanceDue = Math.max(0, totalFee - totalPaid);

        if (active) {
          setLiveFeeData({
            totalFee,
            totalPaid,
            balanceDue,
            installments: cleanInst,
            schoolName: primaryAdm.schoolName || primaryAdm.school?.name || '',
            academicYear: primaryAdm.academicYear || '2026-27',
          });
        }
      } catch {
        if (active) setLiveFeeData(null);
      }
    })();

    return () => {
      active = false;
    };
  }, [selectedRecord?.leadId]);

  // =========================================================================
  // SCREEN 2: DETAIL VIEW (EXACT IMAGE 3 LAYOUT when clicking "View")
  // =========================================================================
  if (selectedRecord) {
    const cityInfo = formatCompactCity(selectedRecord.city);
    const allVisits = [
      ...selectedRecord.onlineVisits.map((v: any) => ({ ...v, modeLabel: 'Online Zoom Visit' })),
      ...selectedRecord.offlineVisits.map((v: any) => ({ ...v, modeLabel: 'Offline Campus Visit' })),
    ].sort(
      (a, b) =>
        new Date(a.scheduledAt || 0).getTime() - new Date(b.scheduledAt || 0).getTime(),
    );

    const latestAdm = selectedRecord.admissions[selectedRecord.admissions.length - 1] || null;
    const totalPaid = selectedRecord.feePayments.reduce(
      (s: number, f: any) => s + Number(f.amount || 0),
      0,
    );

    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
        {/* Top Back Bar */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-sm btn-outline"
            onClick={() => onSelectId(null)}
            style={{
              background: '#FFFFFF',
              borderRadius: '8px',
              padding: '7px 14px',
              fontWeight: 700,
              fontSize: '12.5px',
            }}
          >
            ← Back to Student Record
          </button>
          <h2 style={{ margin: 0, fontSize: '18px', fontWeight: 800, color: '#0F172A' }}>
            Student Record Details — {selectedRecord.studentName}
          </h2>
        </div>

        {/* Profile Summary Card */}
        <div
          className="card"
          style={{
            padding: '18px 22px',
            borderRadius: '14px',
            border: '1px solid #E2E8F0',
            display: 'flex',
            alignItems: 'center',
            gap: '18px',
            flexWrap: 'wrap',
          }}
        >
          <AvatarPlaceholder size={86} />
          <div style={{ flex: 1, minWidth: '240px' }}>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: '10px',
                marginBottom: '10px',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <span style={{ fontSize: '17px', fontWeight: 800, color: '#0F172A' }}>
                  {selectedRecord.studentName} ({selectedRecord.leadNumber})
                </span>
                <span
                  style={{
                    fontSize: '11px',
                    fontWeight: 700,
                    background: '#DCFCE7',
                    color: '#166534',
                    padding: '3px 9px',
                    borderRadius: '999px',
                  }}
                >
                  Active Seeker
                </span>
              </div>
              <div style={{ display: 'flex', gap: '8px' }}>
                <button
                  type="button"
                  className="btn btn-sm btn-outline"
                  style={{ background: '#EFF6FF', borderColor: '#BFDBFE', color: '#1D4ED8', fontWeight: 700 }}
                  onClick={() => onNavigateTab('school-visits')}
                >
                  Manage Visits
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-outline"
                  style={{ fontWeight: 700 }}
                  onClick={() => onNavigateTab('fee-installments')}
                >
                  Record Fees
                </button>
              </div>
            </div>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
                gap: '6px 20px',
                fontSize: '12.5px',
                color: '#334155',
              }}
            >
              <div><span style={{ color: '#64748B' }}>Father Name:</span> <strong>{selectedRecord.parentName}</strong></div>
              <div><span style={{ color: '#64748B' }}>Mobile:</span> <strong>{selectedRecord.parentPhone || '-'}</strong></div>
              <div><span style={{ color: '#64748B' }}>Email:</span> <strong>{selectedRecord.email || '-'}</strong></div>
              <div><span style={{ color: '#64748B' }}>Class / Board:</span> <strong>{selectedRecord.classGrade} • {selectedRecord.board}</strong></div>
              <div><span style={{ color: '#64748B' }}>Annual Budget:</span> <strong>{selectedRecord.budget || '-'}</strong></div>
              <div><span style={{ color: '#64748B' }}>State:</span> <strong>{selectedRecord.state || '-'}</strong></div>
              <div title={cityInfo.full}><span style={{ color: '#64748B' }}>City Name:</span> <strong>{cityInfo.text}</strong></div>
              <div><span style={{ color: '#64748B' }}>Registered On:</span> <strong>{formatIstDateTime(selectedRecord.registeredOn)}</strong></div>
              <div>
                <span style={{ color: '#64748B' }}>Total Activity:</span>{' '}
                <strong style={{ color: '#1D4ED8' }}>
                  {selectedRecord.conCalls.length} Con Calls • {allVisits.length} Visits
                </strong>
              </div>
            </div>
          </div>
        </div>

        {/* Section 0: Manager First Contact & Schools Sent History (with Exact Date & Time) */}
        {(() => {
          const callLogs = Array.isArray(leadDetail?.callLogs) ? leadDetail.callLogs : [];
          const sortedCalls = [...callLogs].sort(
            (a: any, b: any) => new Date(a.calledAt || a.createdAt || 0).getTime() - new Date(b.calledAt || b.createdAt || 0).getTime(),
          );
          const firstCall = sortedCalls[0] || null;
          const shortlists = Array.isArray(leadDetail?.shortlists) ? leadDetail.shortlists : [];
          const remarks = Array.isArray(leadDetail?.remarks) ? leadDetail.remarks : [];
          const schoolDispatchRemarks = remarks.filter((r: any) =>
            /sent.*school|whatsapp.*school|school.*sent|dispatched/i.test(String(r.content || '')),
          );
          return (
            <div className="card" style={{ padding: '18px 22px', borderRadius: '14px', border: '1px solid #E2E8F0' }}>
              <h3 style={{ margin: '0 0 12px 0', fontSize: '15px', fontWeight: 800, color: '#0F172A', display: 'flex', alignItems: 'center', gap: '8px' }}>
                <CrmIcon name="clock" size={16} color="#1D4ED8" />
                Manager First Contact &amp; Schools Dispatched History
              </h3>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', fontSize: '13px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px', padding: '8px 10px', background: '#F8FAFC', borderRadius: '8px', border: '1px solid #E2E8F0' }}>
                  <span>
                    <strong style={{ color: '#0F172A' }}>First Manager Contact:</strong>{' '}
                    {firstCall ? `${firstCall.outcome ? String(firstCall.outcome).replace(/_/g, ' ') : 'Called'} (${firstCall.notes || 'Call logged'})` : 'Not called yet'}
                  </span>
                  <strong style={{ color: '#1D4ED8' }}>
                    {firstCall ? formatIstDateTime(firstCall.calledAt || firstCall.createdAt) : '-'}
                  </strong>
                </div>

                {shortlists.length > 0 ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                    <div style={{ fontSize: '12px', fontWeight: 700, color: '#475569' }}>
                      Schools Shortlisted / Sent ({shortlists.length}):
                    </div>
                    {shortlists.map((sl: any, idx: number) => (
                      <div
                        key={sl.id || idx}
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          flexWrap: 'wrap',
                          gap: '8px',
                          padding: '7px 10px',
                          background: '#F0FDF4',
                          borderRadius: '8px',
                          border: '1px solid #BBF7D0',
                          fontSize: '12.5px',
                        }}
                      >
                        <strong style={{ color: '#166534' }}>
                          {idx + 1}. {sl.school?.name || sl.schoolName || 'Partner School'}
                        </strong>
                        <span style={{ color: '#15803D', fontWeight: 600 }}>
                          Sent On: {formatIstDateTime(sl.createdAt || sl.updatedAt)}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : schoolDispatchRemarks.length > 0 ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                    {schoolDispatchRemarks.slice(0, 6).map((rk: any, idx: number) => (
                      <div
                        key={rk.id || idx}
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          flexWrap: 'wrap',
                          gap: '8px',
                          padding: '7px 10px',
                          background: '#F0FDF4',
                          borderRadius: '8px',
                          border: '1px solid #BBF7D0',
                          fontSize: '12.5px',
                        }}
                      >
                        <span style={{ color: '#166534' }}>{rk.content}</span>
                        <span style={{ color: '#15803D', fontWeight: 600 }}>{formatIstDateTime(rk.createdAt)}</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div style={{ fontSize: '12.5px', color: '#64748B' }}>
                    No schools sent on WhatsApp recorded yet.
                  </div>
                )}
              </div>
            </div>
          );
        })()}

        {/* Section 1: Conference Call History (Horizontal Rows — Exact Image 3) */}
        <div className="card" style={{ padding: '18px 22px', borderRadius: '14px', border: '1px solid #E2E8F0' }}>
          <h3 style={{ margin: '0 0 12px 0', fontSize: '15px', fontWeight: 800, color: '#0F172A', display: 'flex', alignItems: 'center', gap: '8px' }}>
            <CrmIcon name="phone" size={16} color="#1D4ED8" />
            Conference Call History{' '}
            <span style={{ color: '#2563EB', fontWeight: 700 }}>(Total Calls: {selectedRecord.conCalls.length})</span>
          </h3>
          {selectedRecord.conCalls.length === 0 ? (
            <div style={{ fontSize: '13px', color: '#64748B', padding: '6px 0' }}>
              No conference calls recorded yet.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              {selectedRecord.conCalls.map((cc: any, idx: number) => {
                const outcomeText = String(cc.outcome || '').toUpperCase();
                const isNotLiked = outcomeText.includes('NOT') || outcomeText.includes('REJECT') || outcomeText.includes('SWITCH');
                const isLiked = outcomeText.includes('INTERESTED') || outcomeText.includes('LIKED') || outcomeText.includes('VISIT') || outcomeText.includes('ADMISSION');
                return (
                  <div
                    key={cc.id}
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'minmax(220px, 1.4fr) minmax(170px, 1fr) minmax(240px, 1.5fr)',
                      gap: '12px',
                      alignItems: 'center',
                      padding: '12px 4px',
                      borderTop: idx > 0 ? '1px solid #F1F5F9' : 'none',
                      fontSize: '13px',
                    }}
                  >
                    <div style={{ fontWeight: 700, color: '#0F172A' }}>
                      Call {idx + 1} — {cc.schoolName}
                    </div>
                    <div style={{ color: '#334155', fontWeight: 600 }}>
                      {formatIstDateTime(cc.scheduledAt)}
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      <span
                        style={{
                          fontSize: '11.5px',
                          fontWeight: 700,
                          padding: '3px 10px',
                          borderRadius: '6px',
                          background: isNotLiked ? '#FEE2E2' : isLiked ? '#DCFCE7' : '#FEF3C7',
                          color: isNotLiked ? '#991B1B' : isLiked ? '#166534' : '#92400E',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {isNotLiked ? 'Not Liked' : isLiked ? 'Liked' : cc.status || 'Scheduled'}
                      </span>
                      <span style={{ fontSize: '12px', color: '#475569' }}>
                        {[
                          cc.parentFeedback ? `Parent: ${cc.parentFeedback}` : '',
                          cc.schoolFeedback ? `School: ${cc.schoolFeedback}` : '',
                          cc.alternativeSchoolName ? `Next School: ${cc.alternativeSchoolName}` : '',
                          cc.isRescheduled && cc.rescheduleReason ? `Reschedule Reason: ${cc.rescheduleReason}` : '',
                        ]
                          .filter(Boolean)
                          .join(' — ') || (cc.outcome ? String(cc.outcome).replace(/_/g, ' ') : 'Awaiting feedback')}
                      </span>
                      {Array.isArray(cc.rescheduleHistory) && cc.rescheduleHistory.length > 0 && (
                        <div style={{ width: '100%', marginTop: '6px', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                          {cc.rescheduleHistory.map((rh: any, rIdx: number) => (
                            <div
                              key={rIdx}
                              style={{
                                fontSize: '11.5px',
                                background: '#FFFBEB',
                                border: '1px solid #FDE68A',
                                color: '#92400E',
                                borderRadius: '6px',
                                padding: '4px 8px',
                              }}
                            >
                              <strong>Rescheduled #{rIdx + 1}:</strong>{' '}
                              {rh.previousScheduledAt ? `${formatIstDateTime(rh.previousScheduledAt)} -> ` : ''}
                              <strong>{formatIstDateTime(rh.newScheduledAt)}</strong>
                              {rh.reason ? ` | Reason: ${rh.reason}` : ''}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Section 2: School Visiting History (Online & Offline) — Horizontal Rows */}
        <div className="card" style={{ padding: '18px 22px', borderRadius: '14px', border: '1px solid #E2E8F0' }}>
          <h3 style={{ margin: '0 0 12px 0', fontSize: '15px', fontWeight: 800, color: '#0F172A', display: 'flex', alignItems: 'center', gap: '8px' }}>
            <CrmIcon name="building" size={16} color="#1D4ED8" />
            School Visiting History (Online &amp; Offline)
          </h3>
          {allVisits.length === 0 ? (
            <div style={{ fontSize: '13px', color: '#64748B', padding: '6px 0' }}>
              No online or offline school visits recorded yet.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              {allVisits.map((v: any, idx: number) => {
                const ratingUp = String(v.parentRating || v.finalDecision || '').toUpperCase();
                const isNotLiked = ratingUp.includes('NOT') || ratingUp.includes('TRY_ANOTHER');
                const isApproved =
                  ratingUp.includes('LIKED') ||
                  ratingUp.includes('ADMISSION') ||
                  String(v.status || '').toUpperCase() === 'COMPLETED';
                return (
                  <div
                    key={v.id}
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'minmax(220px, 1.4fr) minmax(170px, 1fr) minmax(240px, 1.5fr)',
                      gap: '12px',
                      alignItems: 'center',
                      padding: '12px 4px',
                      borderTop: idx > 0 ? '1px solid #F1F5F9' : 'none',
                      fontSize: '13px',
                    }}
                  >
                    <div style={{ fontWeight: 700, color: '#0F172A' }}>
                      {v.modeLabel} — {v.schoolName}
                    </div>
                    <div style={{ color: '#334155', fontWeight: 600 }}>
                      {formatIstDateTime(v.scheduledAt)}
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      <span
                        style={{
                          fontSize: '11.5px',
                          fontWeight: 700,
                          padding: '3px 10px',
                          borderRadius: '6px',
                          background: isNotLiked ? '#FEF3C7' : isApproved ? '#DCFCE7' : '#EFF6FF',
                          color: isNotLiked ? '#92400E' : isApproved ? '#166534' : '#1D4ED8',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {isNotLiked
                          ? 'Not Liked'
                          : v.finalDecision === 'ADMISSION_CONFIRMED'
                          ? 'Completed & Approved'
                          : v.parentRating
                          ? String(v.parentRating).replace(/_/g, ' ')
                          : String(v.status || 'Scheduled').replace(/_/g, ' ')}
                      </span>
                      {(v.parentNote || v.alternativeSchoolName || v.rescheduleReason) && (
                        <span style={{ fontSize: '12px', color: '#475569' }}>
                          {[
                            v.parentNote,
                            v.alternativeSchoolName ? `Tried: ${v.alternativeSchoolName}` : '',
                            v.isRescheduled && v.rescheduleReason && v.rescheduleReason !== v.parentNote
                              ? `Reschedule Reason: ${v.rescheduleReason}`
                              : '',
                          ]
                            .filter(Boolean)
                            .join(' — ')}
                        </span>
                      )}
                      {Array.isArray(v.rescheduleHistory) && v.rescheduleHistory.length > 0 && (
                        <div style={{ width: '100%', marginTop: '6px', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                          {v.rescheduleHistory.map((rh: any, rIdx: number) => (
                            <div
                              key={rIdx}
                              style={{
                                fontSize: '11.5px',
                                background: '#FFFBEB',
                                border: '1px solid #FDE68A',
                                color: '#92400E',
                                borderRadius: '6px',
                                padding: '4px 8px',
                              }}
                            >
                              <strong>Rescheduled #{rIdx + 1}:</strong>{' '}
                              {rh.previousScheduledAt ? `${formatIstDateTime(rh.previousScheduledAt)} -> ` : ''}
                              <strong>{formatIstDateTime(rh.newScheduledAt)}</strong>
                              {rh.reason ? ` | Reason: ${rh.reason}` : ''}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Section 3: Admission Status */}
        <div className="card" style={{ padding: '18px 22px', borderRadius: '14px', border: '1px solid #E2E8F0' }}>
          <h3 style={{ margin: '0 0 12px 0', fontSize: '15px', fontWeight: 800, color: '#0F172A', display: 'flex', alignItems: 'center', gap: '8px' }}>
            <CrmIcon name="graduation-cap" size={16} color="#1D4ED8" />
            Admission Status
          </h3>
          {!latestAdm ? (
            <div style={{ fontSize: '13px', color: '#64748B' }}>Admission not confirmed yet.</div>
          ) : (
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'minmax(220px, 1.4fr) minmax(180px, 1fr) minmax(180px, 1fr)',
                gap: '12px',
                alignItems: 'center',
                fontSize: '13px',
              }}
            >
              <div>
                <span style={{ color: '#64748B' }}>Selected School: </span>
                <strong style={{ color: '#0F172A' }}>{latestAdm.schoolName}</strong>
              </div>
              <div>
                <span style={{ color: '#64748B' }}>Admission Form Date: </span>
                <strong style={{ color: '#0F172A' }}>{formatIstDateOnly(latestAdm.admissionDate)}</strong>
              </div>
              <div>
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '5px',
                    fontSize: '12px',
                    fontWeight: 700,
                    background: '#DCFCE7',
                    color: '#166534',
                    padding: '4px 12px',
                    borderRadius: '999px',
                  }}
                >
                  <CrmIcon name="check-circle" size={13} color="#166534" />
                  {latestAdm.status || 'Admission Confirmed'}
                </span>
              </div>
            </div>
          )}
        </div>

        {/* Section 4: Fee Payment Record (Total Fee, Paid, Remaining Balance & One-Time Full Paid vs Installments) */}
        {(() => {
          const effTotalFee = liveFeeData?.totalFee || Number(latestAdm?.totalFee || 0);
          const effTotalPaid = liveFeeData ? liveFeeData.totalPaid : totalPaid;
          const effBalance = liveFeeData ? liveFeeData.balanceDue : Math.max(0, effTotalFee - effTotalPaid);
          const instRows = liveFeeData?.installments || [];
          const paidInstCount = instRows.filter(
            (x: any) => String(x.status || '').toUpperCase() === 'PAID' || Number(x.paidAmount || 0) > 0 || Boolean(x.paidAt),
          ).length;
          const isFullPaidOneTime =
            effTotalFee > 0 && effBalance === 0 && (instRows.length <= 1 || paidInstCount === 1);
          const isFullPaidAll = effTotalFee > 0 && effBalance === 0;
          const hasAnyFeeInfo = effTotalFee > 0 || effTotalPaid > 0 || instRows.length > 0 || selectedRecord.feePayments.length > 0;

          return (
            <div className="card" style={{ padding: '18px 22px', borderRadius: '14px', border: '1px solid #E2E8F0' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px', marginBottom: '12px' }}>
                <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 800, color: '#0F172A', display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <CrmIcon name="rupee" size={16} color="#1D4ED8" />
                  Fee Payment Record
                </h3>
                {hasAnyFeeInfo && (
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px',
                      fontSize: '11.5px',
                      fontWeight: 800,
                      padding: '4px 12px',
                      borderRadius: '999px',
                      background: isFullPaidAll ? '#DCFCE7' : effTotalPaid > 0 ? '#FEF3C7' : '#F1F5F9',
                      color: isFullPaidAll ? '#166534' : effTotalPaid > 0 ? '#92400E' : '#475569',
                      border: isFullPaidAll ? '1px solid #86EFAC' : effTotalPaid > 0 ? '1px solid #FDE68A' : '1px solid #CBD5E1',
                    }}
                  >
                    {isFullPaidOneTime
                      ? 'Full Fee Paid in One Time (Balance ₹0)'
                      : isFullPaidAll
                        ? 'Full Fee Paid (All Installments Completed)'
                        : effTotalPaid > 0
                          ? `Partial / Installment Paid (Remaining: ₹${Math.round(effBalance).toLocaleString('en-IN')})`
                          : 'Payment Pending'}
                  </span>
                )}
              </div>

              {!hasAnyFeeInfo ? (
                <div style={{ fontSize: '13px', color: '#64748B' }}>No fee payment recorded yet.</div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                  {/* 3-Box Summary Strip: Total Fee | Paid | Remaining Balance */}
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
                      gap: '10px',
                    }}
                  >
                    <div style={{ padding: '10px 14px', borderRadius: '10px', background: '#F8FAFC', border: '1px solid #E2E8F0' }}>
                      <div style={{ fontSize: '11px', fontWeight: 700, color: '#64748B', textTransform: 'uppercase' }}>
                        Total School Fee
                      </div>
                      <div style={{ fontSize: '16px', fontWeight: 800, color: '#0F172A', marginTop: '2px' }}>
                        ₹{Math.round(effTotalFee).toLocaleString('en-IN')}
                      </div>
                    </div>
                    <div style={{ padding: '10px 14px', borderRadius: '10px', background: '#F0FDF4', border: '1px solid #BBF7D0' }}>
                      <div style={{ fontSize: '11px', fontWeight: 700, color: '#15803D', textTransform: 'uppercase' }}>
                        Amount Paid
                      </div>
                      <div style={{ fontSize: '16px', fontWeight: 800, color: '#15803D', marginTop: '2px' }}>
                        ₹{Math.round(effTotalPaid).toLocaleString('en-IN')}
                      </div>
                    </div>
                    <div
                      style={{
                        padding: '10px 14px',
                        borderRadius: '10px',
                        background: effBalance === 0 ? '#F0FDF4' : '#FFFBEB',
                        border: effBalance === 0 ? '1px solid #BBF7D0' : '1px solid #FDE68A',
                      }}
                    >
                      <div
                        style={{
                          fontSize: '11px',
                          fontWeight: 700,
                          color: effBalance === 0 ? '#15803D' : '#B45309',
                          textTransform: 'uppercase',
                        }}
                      >
                        Remaining Balance
                      </div>
                      <div
                        style={{
                          fontSize: '16px',
                          fontWeight: 800,
                          color: effBalance === 0 ? '#15803D' : '#B45309',
                          marginTop: '2px',
                        }}
                      >
                        ₹{Math.round(effBalance).toLocaleString('en-IN')}
                      </div>
                    </div>
                  </div>

                  {/* Detailed Installment / Milestone Rows */}
                  {instRows.length > 0 ? (
                    <div style={{ display: 'flex', flexDirection: 'column' }}>
                      {instRows.map((ins: any, idx: number) => {
                        const targetAmt = Number(ins.amount || 0);
                        const isPaid = String(ins.status || '').toUpperCase() === 'PAID' || Boolean(ins.paidAt);
                        const paidAmt = Number(ins.paidAmount || (isPaid ? targetAmt : 0) || 0);
                        const remAmt = Math.max(0, targetAmt - paidAmt);
                        return (
                          <div
                            key={ins.id || idx}
                            style={{
                              display: 'grid',
                              gridTemplateColumns: 'minmax(180px, 1.3fr) minmax(170px, 1.1fr) minmax(160px, 1fr) minmax(140px, 0.9fr)',
                              gap: '10px',
                              alignItems: 'center',
                              padding: '10px 4px',
                              borderTop: idx > 0 ? '1px solid #F1F5F9' : 'none',
                              fontSize: '12.5px',
                            }}
                          >
                            <div>
                              <strong style={{ color: '#0F172A' }}>
                                {ins.title || ins.label || `Installment ${ins.installmentNo || idx + 1}`}
                              </strong>
                              {ins.paymentMode && (
                                <span style={{ color: '#64748B', fontSize: '11.5px', display: 'block' }}>
                                  Mode: {ins.paymentMode}
                                  {ins.transactionRef ? ` • Ref: ${ins.transactionRef}` : ''}
                                </span>
                              )}
                            </div>
                            <div>
                              <span style={{ color: '#64748B' }}>Amount: </span>
                              <strong style={{ color: '#0F172A' }}>₹{Math.round(targetAmt).toLocaleString('en-IN')}</strong>
                              {paidAmt > 0 && remAmt > 0 && (
                                <span style={{ display: 'block', fontSize: '11.5px', color: '#B45309' }}>
                                  Paid ₹{Math.round(paidAmt).toLocaleString('en-IN')} • Due ₹{Math.round(remAmt).toLocaleString('en-IN')}
                                </span>
                              )}
                            </div>
                            <div>
                              <span style={{ color: '#64748B' }}>{isPaid ? 'Paid Date: ' : 'Due Date: '}</span>
                              <strong style={{ color: '#0F172A' }}>
                                {formatIstDateOnly(isPaid ? ins.paidAt || ins.updatedAt : ins.dueDate)}
                              </strong>
                            </div>
                            <div>
                              <span
                                style={{
                                  display: 'inline-block',
                                  fontSize: '11.5px',
                                  fontWeight: 700,
                                  padding: '3px 10px',
                                  borderRadius: '6px',
                                  background: isPaid ? '#DCFCE7' : '#FEF3C7',
                                  color: isPaid ? '#166534' : '#92400E',
                                }}
                              >
                                {isPaid ? 'Paid - Confirmed' : `Pending (₹${Math.round(remAmt).toLocaleString('en-IN')})`}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : selectedRecord.feePayments.length > 0 ? (
                    <div style={{ display: 'flex', flexDirection: 'column' }}>
                      {selectedRecord.feePayments.map((fp: any, idx: number) => (
                        <div
                          key={fp.id}
                          style={{
                            display: 'grid',
                            gridTemplateColumns: 'minmax(200px, 1.2fr) minmax(240px, 1.5fr) minmax(160px, 1fr)',
                            gap: '12px',
                            alignItems: 'center',
                            padding: '10px 4px',
                            borderTop: idx > 0 ? '1px solid #F1F5F9' : 'none',
                            fontSize: '13px',
                          }}
                        >
                          <div>
                            <span style={{ color: '#64748B' }}>Fee Paid Date: </span>
                            <strong style={{ color: '#0F172A' }}>{formatIstDateOnly(fp.paidDate)}</strong>
                          </div>
                          <div>
                            <span style={{ color: '#64748B' }}>Amount: </span>
                            <strong style={{ color: '#0F172A' }}>
                              ₹{Number(fp.amount || 0).toLocaleString('en-IN')} ({fp.title})
                            </strong>
                          </div>
                          <div>
                            <span
                              style={{
                                display: 'inline-block',
                                fontSize: '12px',
                                fontWeight: 700,
                                background: '#DCFCE7',
                                color: '#166534',
                                padding: '4px 12px',
                                borderRadius: '999px',
                              }}
                            >
                              Paid - Confirmed
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              )}
            </div>
          );
        })()}
      </div>
    );
  }

  // =========================================================================
  // SCREEN 1: LIST VIEW (EXACT IMAGE 2 — Admission Seeker Card Format + "View" button)
  // =========================================================================
  const allCount = records.length;
  const conCallCount = records.filter((r) => r.conCalls.length > 0).length;
  const visitedCount = records.filter((r) => r.onlineVisits.length > 0 || r.offlineVisits.length > 0).length;
  const admittedCount = records.filter((r) => r.admissions.length > 0 || r.feePayments.length > 0).length;

  const toggleAll = () => {
    if (selectedIds.length === records.length) setSelectedIds([]);
    else setSelectedIds(records.map((r) => r.leadId));
  };

  const toggleOne = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
      {/* Navy Banner Header (Exact Image 2) */}
      <div
        style={{
          background: 'linear-gradient(135deg, #16367A 0%, #1D4ED8 100%)',
          borderRadius: '14px',
          padding: '18px 22px',
          color: '#FFFFFF',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '12px',
        }}
      >
        <div>
          <h2 style={{ margin: 0, fontSize: '18px', fontWeight: 800, display: 'flex', alignItems: 'center', gap: '8px' }}>
            <CrmIcon name="users" size={19} color="#FFFFFF" />
            Admission Pipeline — Student Record ({allCount})
          </h2>
          <p style={{ margin: '4px 0 0 0', fontSize: '12.5px', opacity: 0.9 }}>
            Complete history of conference calls, online &amp; offline visits, admission dates, and fee payments for every student.
          </p>
        </div>

        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
          {(
            [
              { id: 'all', label: `All (${allCount})` },
              { id: 'concall', label: `Con Calls (${conCallCount})` },
              { id: 'visiting', label: `Visited (${visitedCount})` },
              { id: 'admitted', label: `Admitted (${admittedCount})` },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => onFilterChange(t.id)}
              style={{
                border: 'none',
                borderRadius: '8px',
                padding: '6px 12px',
                fontSize: '12px',
                fontWeight: 700,
                cursor: 'pointer',
                background: recordFilter === t.id ? '#FFFFFF' : 'rgba(255,255,255,0.16)',
                color: recordFilter === t.id ? '#1E3A8A' : '#FFFFFF',
              }}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* Toolbar Row (Exact Image 2) */}
      <div
        className="card"
        style={{
          padding: '12px 16px',
          borderRadius: '12px',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '10px',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-sm btn-outline"
            onClick={toggleAll}
            style={{ fontWeight: 600 }}
          >
            <input
              type="checkbox"
              checked={records.length > 0 && selectedIds.length === records.length}
              onChange={() => {}}
              style={{ marginRight: '6px' }}
            />
            Select All
          </button>
          <button type="button" className="btn btn-sm btn-outline" onClick={onRefresh}>
            <CrmIcon name="refresh" size={14} /> Refresh
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
          <div style={{ position: 'relative', width: '280px', maxWidth: '100%' }}>
            <span style={{ position: 'absolute', left: '11px', top: '50%', transform: 'translateY(-50%)', display: 'inline-flex', pointerEvents: 'none' }}>
              <CrmIcon name="search" size={14} color="#94A3B8" />
            </span>
            <input
              type="text"
              className="form-control"
              style={{ width: '100%', paddingLeft: '32px', fontSize: '12.5px', height: '36px' }}
              placeholder="Search student name, Lead ID, parent name, mobile..."
              value={search}
              onChange={(e) => onSearchChange(e.target.value)}
            />
          </div>
          <span style={{ fontSize: '12.5px', color: '#64748B', fontWeight: 600 }}>
            Showing {records.length} student records
          </span>
        </div>
      </div>

      {/* Student Cards (Exact Image 2 — Admission Seeker Card Format with bottom-right "View" button) */}
      {loading ? (
        <div className="card" style={{ padding: '36px', textAlign: 'center', color: '#64748B' }}>
          Loading student records...
        </div>
      ) : records.length === 0 ? (
        <div className="card" style={{ padding: '36px', textAlign: 'center', color: '#64748B' }}>
          No student records found for this filter.
        </div>
      ) : (
        records.map((rec) => {
          const cityInfo = formatCompactCity(rec.city);
          const visitTotal = rec.onlineVisits.length + rec.offlineVisits.length;
          return (
            <div
              key={rec.leadId}
              className="card"
              style={{
                padding: '16px 20px',
                borderRadius: '14px',
                border: '1px solid #E2E8F0',
                display: 'flex',
                flexDirection: 'column',
                gap: '14px',
              }}
            >
              {/* Card Top Row */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '10px',
                  borderBottom: '1px solid #F1F5F9',
                  paddingBottom: '10px',
                }}
              >
                <input
                  type="checkbox"
                  checked={selectedIds.includes(rec.leadId)}
                  onChange={() => toggleOne(rec.leadId)}
                />
                <span style={{ fontSize: '16px', fontWeight: 700, color: '#0F172A' }}>{rec.studentName}</span>
                <span
                  style={{
                    fontSize: '11.5px',
                    fontWeight: 800,
                    background: '#E0F2FE',
                    color: '#0369A1',
                    padding: '2px 9px',
                    borderRadius: '6px',
                  }}
                >
                  {rec.leadNumber}
                </span>
              </div>

              {/* Card Body: Left Avatar + 2-Column Info Grid + Bottom-Right "View" Button */}
              <div style={{ display: 'flex', gap: '20px', alignItems: 'flex-start', flexWrap: 'wrap' }}>
                <AvatarPlaceholder size={104} />

                <div
                  style={{
                    flex: 1,
                    minWidth: '240px',
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))',
                    gap: '6px 28px',
                    fontSize: '13px',
                  }}
                >
                  <div style={{ display: 'grid', gridTemplateColumns: '115px 12px 1fr', gap: '4px' }}>
                    <span style={{ color: '#64748B' }}>Student Name</span><span>:</span><strong style={{ color: '#0F172A' }}>{rec.studentName}</strong>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '115px 12px 1fr', gap: '4px' }}>
                    <span style={{ color: '#64748B' }}>Category</span><span>:</span><strong style={{ color: '#0F172A' }}>Boarding School</strong>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '115px 12px 1fr', gap: '4px' }}>
                    <span style={{ color: '#64748B' }}>Father Name</span><span>:</span><strong style={{ color: '#0F172A' }}>{rec.parentName}</strong>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '115px 12px 1fr', gap: '4px' }}>
                    <span style={{ color: '#64748B' }}>Mobile</span><span>:</span><strong style={{ color: '#0F172A' }}>{rec.parentPhone || '-'}</strong>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '115px 12px 1fr', gap: '4px' }}>
                    <span style={{ color: '#64748B' }}>Email</span><span>:</span><strong style={{ color: '#0F172A' }}>{rec.email || '-'}</strong>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '115px 12px 1fr', gap: '4px' }}>
                    <span style={{ color: '#64748B' }}>State Name</span><span>:</span><strong style={{ color: '#0F172A' }}>{rec.state || '-'}</strong>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '115px 12px 1fr', gap: '4px' }}>
                    <span style={{ color: '#64748B' }}>Annual Budget</span><span>:</span><strong style={{ color: '#0F172A' }}>{rec.budget || '-'}</strong>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '115px 12px 1fr', gap: '4px' }}>
                    <span style={{ color: '#64748B' }}>Class / Board</span><span>:</span><strong style={{ color: '#0F172A' }}>{rec.classGrade} • {rec.board}</strong>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '115px 12px 1fr', gap: '4px' }} title={cityInfo.full}>
                    <span style={{ color: '#64748B' }}>City Name</span><span>:</span><strong style={{ color: '#0F172A' }}>{cityInfo.text}</strong>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '115px 12px 1fr', gap: '4px' }}>
                    <span style={{ color: '#64748B' }}>Pipeline Record</span><span>:</span>
                    <strong style={{ color: '#15803D' }}>
                      {rec.conCalls.length} Con Calls • {visitTotal} Visits{rec.admissions.length > 0 ? ' • Admitted' : ''}
                    </strong>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '115px 12px 1fr', gap: '4px' }}>
                    <span style={{ color: '#64748B' }}>Registered On</span><span>:</span><strong style={{ color: '#0F172A' }}>{formatIstDateTime(rec.registeredOn)}</strong>
                  </div>
                </div>
              </div>

              {/* Bottom-Right "View" Button (Exact Image 2) */}
              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button
                  type="button"
                  onClick={() => onSelectId(rec.leadId)}
                  style={{
                    background: '#0284C7',
                    color: '#FFFFFF',
                    border: 'none',
                    borderRadius: '8px',
                    padding: '8px 22px',
                    fontSize: '13px',
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  View
                </button>
              </div>
            </div>
          );
        })
      )}
    </div>
  );
};

export default StudentRecordView;
