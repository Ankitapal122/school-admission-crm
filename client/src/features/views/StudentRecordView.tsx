import React, { useEffect, useState } from 'react';
import { apiCall, downloadApiFile } from '../../lib/api';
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
  const [quickNoteOpen, setQuickNoteOpen] = useState(false);
  const [quickNoteText, setQuickNoteText] = useState('');
  const [savingNote, setSavingNote] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [liveFeeData, setLiveFeeData] = useState<{
    admissionId: string;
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

  // Always scroll cleanly to the top when opening a Student Record Details page or returning to list
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
    const mainEl = document.querySelector('.main-content') as HTMLElement | null;
    if (mainEl) mainEl.scrollTop = 0;
  }, [selectedId]);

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
        const matchedAdms = (Array.isArray(rawList) ? rawList : []).filter((a: any) => {
          const aLeadId =
            typeof a?.leadId === 'object' && a?.leadId
              ? String(a.leadId.id || a.leadId._id || '')
              : String(a?.leadId || a?.lead?.id || '');
          return aLeadId === String(selectedRecord.leadId);
        });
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
            admissionId: primaryAdm.id || '',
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
  // SCREEN 2: EXECUTIVE 2-COLUMN DETAIL VIEW (MATCHING IMAGE 2 LAYOUT)
  // =========================================================================
  if (selectedRecord) {
    const cityInfo = formatCompactCity(selectedRecord.city);
    const allVisits = [
      ...selectedRecord.onlineVisits.map((v: any) => ({ ...v, modeLabel: 'Online Zoom Visit' })),
      ...selectedRecord.offlineVisits.map((v: any) => ({ ...v, modeLabel: 'Offline Campus Visit' })),
    ].sort(
      (a, b) =>
        new Date(b.scheduledAt || 0).getTime() - new Date(a.scheduledAt || 0).getTime(),
    );

    const latestAdm = selectedRecord.admissions[selectedRecord.admissions.length - 1] || null;
    const totalPaidFallback = selectedRecord.feePayments.reduce(
      (s: number, f: any) => s + Number(f.amount || 0),
      0,
    );

    const callLogs = Array.isArray(leadDetail?.callLogs) ? leadDetail.callLogs : [];
    const sortedCalls = [...callLogs].sort(
      (a: any, b: any) =>
        new Date(a.calledAt || a.createdAt || 0).getTime() -
        new Date(b.calledAt || b.createdAt || 0).getTime(),
    );
    const firstCall = sortedCalls[0] || null;
    const shortlists = Array.isArray(leadDetail?.shortlists) ? leadDetail.shortlists : [];
    const remarks = Array.isArray(leadDetail?.remarks) ? leadDetail.remarks : [];

    const effTotalFee = liveFeeData?.totalFee || Number(latestAdm?.totalFee || 0);
    const effTotalPaid = liveFeeData ? liveFeeData.totalPaid : totalPaidFallback;
    const effBalance = liveFeeData ? liveFeeData.balanceDue : Math.max(0, effTotalFee - effTotalPaid);
    const instRows = liveFeeData?.installments || [];
    const paidInstCount = instRows.filter(
      (x: any) =>
        String(x.status || '').toUpperCase() === 'PAID' ||
        Number(x.paidAmount || 0) > 0 ||
        Boolean(x.paidAt),
    ).length;
    const isFullPaidOneTime =
      effTotalFee > 0 && effBalance === 0 && (instRows.length <= 1 || paidInstCount === 1);
    const isFullPaidAll = effTotalFee > 0 && effBalance === 0;
    const hasAdmitted = Boolean(latestAdm || liveFeeData?.admissionId);
    const selectedSchoolName =
      liveFeeData?.schoolName ||
      latestAdm?.schoolName ||
      allVisits[0]?.schoolName ||
      selectedRecord.conCalls[0]?.schoolName ||
      '-';

    const cleanPhone = String(selectedRecord.parentPhone || '').replace(/\D/g, '').slice(-10);
    const initials = String(selectedRecord.studentName || 'ST')
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w: string) => w[0]?.toUpperCase() || '')
      .join('') || 'ST';

    const assignedManagerName =
      leadDetail?.assignedManager?.fullName ||
      leadDetail?.assignedManagerName ||
      'Senior Manager';

    const timelineEvents: Array<{ ts: number; label: string; sub?: string }> = [];
    if (selectedRecord.registeredOn) {
      timelineEvents.push({
        ts: new Date(selectedRecord.registeredOn).getTime(),
        label: 'Lead Registered',
        sub: selectedRecord.studentName,
      });
    }
    sortedCalls.forEach((c: any) => {
      const dt = c.calledAt || c.createdAt;
      if (dt) {
        timelineEvents.push({
          ts: new Date(dt).getTime(),
          label: `Call Logged (${String(c.outcome || 'Contacted').replace(/_/g, ' ')})`,
          sub: c.notes || undefined,
        });
      }
    });
    shortlists.forEach((sl: any) => {
      const dt = sl.createdAt || sl.updatedAt;
      if (dt) {
        timelineEvents.push({
          ts: new Date(dt).getTime(),
          label: `School Sent: ${sl.school?.name || sl.schoolName || 'Partner School'}`,
        });
      }
    });
    selectedRecord.conCalls.forEach((cc: any) => {
      if (cc.scheduledAt) {
        timelineEvents.push({
          ts: new Date(cc.scheduledAt).getTime(),
          label: `Conference Call — ${cc.schoolName}`,
          sub: cc.parentFeedback || undefined,
        });
      }
    });
    allVisits.forEach((v: any) => {
      if (v.scheduledAt) {
        timelineEvents.push({
          ts: new Date(v.scheduledAt).getTime(),
          label: `${v.modeLabel} — ${v.schoolName}`,
          sub: v.parentNote || undefined,
        });
      }
    });
    if (latestAdm?.admissionDate) {
      timelineEvents.push({
        ts: new Date(latestAdm.admissionDate).getTime(),
        label: `Admission Confirmed — ${selectedSchoolName}`,
      });
    }
    instRows.forEach((ins: any) => {
      if (ins.paidAt) {
        timelineEvents.push({
          ts: new Date(ins.paidAt).getTime(),
          label: `Fee Paid: ₹${Math.round(Number(ins.paidAmount || ins.amount || 0)).toLocaleString('en-IN')}`,
          sub: ins.title || ins.label || undefined,
        });
      }
    });
    const sortedTimeline = timelineEvents
      .filter((e) => Number.isFinite(e.ts) && e.ts > 0)
      .sort((a, b) => b.ts - a.ts)
      .slice(0, 10);

    const firstConCall = selectedRecord.conCalls[0] || null;
    const latestVisit = allVisits[0] || null;
    const firstPaidInst = instRows.find((x: any) => x.paidAt || String(x.status || '').toUpperCase() === 'PAID');
    const stepperSteps = [
      {
        title: 'Lead Registered',
        date: selectedRecord.registeredOn ? formatIstDateTime(selectedRecord.registeredOn) : '',
        statusLabel: 'Completed',
        state: 'done' as const,
      },
      {
        title: 'First Contact',
        date: firstCall ? formatIstDateTime(firstCall.calledAt || firstCall.createdAt) : '',
        statusLabel: firstCall ? 'Completed' : 'Pending',
        state: firstCall ? ('done' as const) : ('pending' as const),
      },
      {
        title: 'Conference Call',
        date: firstConCall?.scheduledAt ? formatIstDateTime(firstConCall.scheduledAt) : '',
        statusLabel: firstConCall ? 'Completed' : 'Pending',
        state: firstConCall ? ('done' as const) : ('pending' as const),
      },
      {
        title: 'Zoom / Campus Visits',
        date: latestVisit?.scheduledAt ? formatIstDateTime(latestVisit.scheduledAt) : '',
        statusLabel: latestVisit ? 'Completed' : 'Pending',
        state: latestVisit ? ('done' as const) : ('pending' as const),
      },
      {
        title: 'Admission Confirmed',
        date: latestAdm?.admissionDate ? formatIstDateOnly(latestAdm.admissionDate) : '',
        statusLabel: hasAdmitted ? 'Active / Success' : 'Pending',
        state: hasAdmitted ? ('active' as const) : ('pending' as const),
      },
      {
        title: 'Fee Payment',
        date: firstPaidInst?.paidAt ? formatIstDateOnly(firstPaidInst.paidAt) : '',
        statusLabel: isFullPaidAll
          ? 'Full Paid'
          : effTotalPaid > 0
            ? 'Partial Paid'
            : 'Pending',
        state: isFullPaidAll ? ('done' as const) : effTotalPaid > 0 ? ('active' as const) : ('pending' as const),
      },
    ];

    const handleSaveQuickNote = async (e: React.FormEvent) => {
      e.preventDefault();
      if (!quickNoteText.trim()) return;
      setSavingNote(true);
      try {
        await apiCall(`/leads/${selectedRecord.leadId}/remarks`, 'POST', {
          content: quickNoteText.trim(),
        });
        setQuickNoteText('');
        setQuickNoteOpen(false);
        const refreshed = await apiCall(`/leads/${selectedRecord.leadId}`, 'GET', null, { skipCache: true }).catch(() => null);
        if (refreshed) setLeadDetail(refreshed?.lead || refreshed?.data || refreshed);
      } catch {} finally {
        setSavingNote(false);
      }
    };

    const handleGenerateInvoice = async () => {
      if (liveFeeData?.admissionId) {
        try {
          await downloadApiFile(
            `/applications/${liveFeeData.admissionId}/receipt-pdf`,
            `BoardingEdu_Receipt_${selectedRecord.leadNumber || 'Student'}.pdf`,
          );
          return;
        } catch {}
      }
      onNavigateTab('fee-installments');
    };

    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
        <style>{`
          .sr-exec-grid { display: grid; grid-template-columns: minmax(0, 1.7fr) minmax(265px, 1fr); gap: 14px; align-items: start; }
          @media (max-width: 760px) { .sr-exec-grid { grid-template-columns: 1fr; } }
        `}</style>

        {/* Row 1: Back Breadcrumb */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-sm btn-outline"
            onClick={() => onSelectId(null)}
            style={{
              background: '#FFFFFF',
              borderRadius: '8px',
              padding: '6px 13px',
              fontWeight: 700,
              fontSize: '12.5px',
            }}
          >
            ← Back to Student Record
          </button>
          <span style={{ fontSize: '17px', fontWeight: 800, color: '#0F172A' }}>
            Student Record Details — {selectedRecord.studentName}
          </span>
        </div>

        {/* Row 2: Title + Badges + Action Toolbar */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '10px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <h2 style={{ margin: 0, fontSize: '17.5px', fontWeight: 800, color: '#0F172A' }}>
              Student Record: {selectedRecord.studentName}
            </h2>
            <span
              style={{
                fontSize: '11.5px',
                fontWeight: 700,
                background: '#EFF6FF',
                color: '#1D4ED8',
                padding: '3px 9px',
                borderRadius: '6px',
                border: '1px solid #BFDBFE',
              }}
            >
              {selectedRecord.leadNumber}
            </span>
            {hasAdmitted && (
              <span
                style={{
                  fontSize: '11.5px',
                  fontWeight: 700,
                  background: '#DCFCE7',
                  color: '#166534',
                  padding: '3px 10px',
                  borderRadius: '999px',
                }}
              >
                Admission Confirmed
              </span>
            )}
            <span
              style={{
                fontSize: '11.5px',
                fontWeight: 700,
                background: '#F1F5F9',
                color: '#334155',
                padding: '3px 10px',
                borderRadius: '999px',
              }}
            >
              Active Seeker
            </span>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', position: 'relative' }}>
            <button
              type="button"
              className="btn btn-sm btn-outline"
              style={{ background: '#FFFFFF', fontWeight: 700, fontSize: '12px', display: 'inline-flex', alignItems: 'center', gap: '5px' }}
              onClick={() => onNavigateTab('fee-installments')}
            >
              <CrmIcon name="rupee" size={13} color="#334155" /> Record Fees
            </button>
            <button
              type="button"
              className="btn btn-sm btn-outline"
              style={{ background: '#FFFFFF', fontWeight: 700, fontSize: '12px', display: 'inline-flex', alignItems: 'center', gap: '5px' }}
              onClick={() => onNavigateTab('school-visits')}
            >
              <CrmIcon name="calendar" size={13} color="#334155" /> Manage Visits
            </button>
            {cleanPhone && (
              <a
                href={`tel:+91${cleanPhone}`}
                className="btn btn-sm btn-outline"
                style={{ background: '#FFFFFF', fontWeight: 700, fontSize: '12px', display: 'inline-flex', alignItems: 'center', gap: '5px', textDecoration: 'none', color: '#0F172A' }}
              >
                <CrmIcon name="phone" size={13} color="#334155" /> Call Parent
              </a>
            )}
            <button
              type="button"
              className="btn btn-sm btn-outline"
              style={{ background: quickNoteOpen ? '#EFF6FF' : '#FFFFFF', fontWeight: 700, fontSize: '12px', display: 'inline-flex', alignItems: 'center', gap: '5px' }}
              onClick={() => setQuickNoteOpen((p) => !p)}
            >
              <CrmIcon name="edit" size={13} color="#334155" /> Add Note
            </button>
            <div style={{ position: 'relative' }}>
              <button
                type="button"
                className="btn btn-sm btn-outline"
                style={{ background: '#FFFFFF', fontWeight: 700, fontSize: '12px' }}
                onClick={() => setMoreMenuOpen((p) => !p)}
              >
                More Actions ▾
              </button>
              {moreMenuOpen && (
                <div
                  style={{
                    position: 'absolute',
                    right: 0,
                    top: 'calc(100% + 6px)',
                    background: '#FFFFFF',
                    border: '1px solid #E2E8F0',
                    borderRadius: '10px',
                    boxShadow: '0 10px 28px rgba(15,23,42,0.14)',
                    padding: '6px',
                    minWidth: '170px',
                    zIndex: 50,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '2px',
                  }}
                >
                  {cleanPhone && (
                    <a
                      href={`https://wa.me/91${cleanPhone}`}
                      target="_blank"
                      rel="noreferrer"
                      onClick={() => setMoreMenuOpen(false)}
                      style={{ padding: '7px 10px', fontSize: '12.5px', fontWeight: 600, color: '#15803D', textDecoration: 'none', borderRadius: '6px' }}
                    >
                      WhatsApp Parent
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      onNavigateTab('leads');
                    }}
                    style={{ textAlign: 'left', padding: '7px 10px', fontSize: '12.5px', fontWeight: 600, color: '#0F172A', background: 'transparent', border: 'none', cursor: 'pointer', borderRadius: '6px' }}
                  >
                    Open Leads View
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      onRefresh();
                    }}
                    style={{ textAlign: 'left', padding: '7px 10px', fontSize: '12.5px', fontWeight: 600, color: '#1D4ED8', background: 'transparent', border: 'none', cursor: 'pointer', borderRadius: '6px' }}
                  >
                    Refresh Record
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Inline Quick Add Note Box */}
        {quickNoteOpen && (
          <form
            onSubmit={handleSaveQuickNote}
            className="card"
            style={{ padding: '12px 16px', borderRadius: '12px', border: '1px solid #BFDBFE', background: '#F8FAFC', display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}
          >
            <input
              type="text"
              className="form-control"
              placeholder="Write a quick note for this student record..."
              value={quickNoteText}
              onChange={(e) => setQuickNoteText(e.target.value)}
              style={{ flex: 1, minWidth: '220px', fontSize: '13px' }}
            />
            <button type="submit" className="btn btn-sm btn-primary" disabled={savingNote || !quickNoteText.trim()}>
              {savingNote ? 'Saving...' : 'Save Note'}
            </button>
            <button type="button" className="btn btn-sm btn-outline" onClick={() => setQuickNoteOpen(false)}>
              Cancel
            </button>
          </form>
        )}

        {/* Row 3: 6-Step Horizontal Admission Progress Stepper */}
        <div
          className="card"
          style={{
            padding: '16px 20px',
            borderRadius: '12px',
            border: '1px solid #E2E8F0',
            background: '#FFFFFF',
            overflowX: 'auto',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', minWidth: '600px', gap: '6px' }}>
            {stepperSteps.map((st, idx) => {
              const isDone = st.state === 'done';
              const isActive = st.state === 'active';
              const circleBg = isDone ? '#16A34A' : isActive ? '#2563EB' : '#F1F5F9';
              const circleColor = isDone || isActive ? '#FFFFFF' : '#94A3B8';
              const statusColor = isDone ? '#15803D' : isActive ? '#1D4ED8' : '#64748B';
              return (
                <React.Fragment key={st.title}>
                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', flex: '1 1 0' }}>
                    <div
                      style={{
                        width: '24px',
                        height: '24px',
                        borderRadius: '999px',
                        background: circleBg,
                        color: circleColor,
                        border: isDone || isActive ? 'none' : '1.5px solid #CBD5E1',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontSize: '12px',
                        fontWeight: 800,
                        flexShrink: 0,
                        marginTop: '1px',
                      }}
                    >
                      {isDone || isActive ? '✓' : idx === 5 ? '₹' : idx + 1}
                    </div>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: '12px', fontWeight: 700, color: '#0F172A', lineHeight: 1.25 }}>
                        {st.title}
                      </div>
                      {st.date && (
                        <div style={{ fontSize: '10.5px', color: '#64748B', marginTop: '2px', whiteSpace: 'nowrap' }}>
                          {st.date}
                        </div>
                      )}
                      <div style={{ fontSize: '10.5px', fontWeight: 700, color: statusColor, marginTop: '1px' }}>
                        {st.statusLabel}
                      </div>
                    </div>
                  </div>
                  {idx < stepperSteps.length - 1 && (
                    <div
                      style={{
                        height: '2px',
                        width: '28px',
                        background: isDone ? '#16A34A' : '#E2E8F0',
                        marginTop: '12px',
                        flexShrink: 0,
                      }}
                    />
                  )}
                </React.Fragment>
              );
            })}
          </div>
        </div>

        {/* Row 4: 2-Column Main Workspace Grid */}
        <div className="sr-exec-grid">
          {/* LEFT MAIN COLUMN */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            {/* Card 1: Student & Parent Profile Summary */}
            <div className="card" style={{ padding: '18px 20px', borderRadius: '12px', border: '1px solid #E2E8F0', background: '#FFFFFF' }}>
              <h3 style={{ margin: '0 0 14px 0', fontSize: '14.5px', fontWeight: 800, color: '#0F172A', display: 'flex', alignItems: 'center', gap: '7px' }}>
                <CrmIcon name="users" size={15} color="#1D4ED8" />
                Student &amp; Parent Profile Summary
              </h3>
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '14px' }}>
                <div
                  style={{
                    width: '44px',
                    height: '44px',
                    borderRadius: '999px',
                    background: '#E2E8F0',
                    color: '#0F172A',
                    fontWeight: 800,
                    fontSize: '15px',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0,
                  }}
                >
                  {initials}
                </div>
                <div>
                  <div style={{ fontSize: '15px', fontWeight: 800, color: '#0F172A' }}>{selectedRecord.studentName}</div>
                  <div style={{ fontSize: '12px', color: '#64748B' }}>Lead ID: {selectedRecord.leadNumber}</div>
                </div>
              </div>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))',
                  gap: '12px 16px',
                  fontSize: '12.5px',
                }}
              >
                <div>
                  <div style={{ fontSize: '11px', color: '#64748B', fontWeight: 600 }}>Father Name</div>
                  <div style={{ fontWeight: 700, color: '#0F172A', marginTop: '2px' }}>{selectedRecord.parentName}</div>
                </div>
                <div>
                  <div style={{ fontSize: '11px', color: '#64748B', fontWeight: 600 }}>Phone</div>
                  <div style={{ fontWeight: 700, color: '#0F172A', marginTop: '2px' }}>{selectedRecord.parentPhone || '-'}</div>
                </div>
                <div>
                  <div style={{ fontSize: '11px', color: '#64748B', fontWeight: 600 }}>Email</div>
                  <div style={{ fontWeight: 700, color: '#0F172A', marginTop: '2px', wordBreak: 'break-all' }}>{selectedRecord.email || '-'}</div>
                </div>
                <div>
                  <div style={{ fontSize: '11px', color: '#64748B', fontWeight: 600 }}>Target Class &amp; Board</div>
                  <div style={{ fontWeight: 700, color: '#0F172A', marginTop: '2px' }}>
                    {selectedRecord.classGrade} • {selectedRecord.board}
                  </div>
                </div>
                <div>
                  <div style={{ fontSize: '11px', color: '#64748B', fontWeight: 600 }}>Annual Budget</div>
                  <div style={{ fontWeight: 700, color: '#0F172A', marginTop: '2px' }}>{selectedRecord.budget || '-'}</div>
                </div>
                <div title={cityInfo.full}>
                  <div style={{ fontSize: '11px', color: '#64748B', fontWeight: 600 }}>State / Region</div>
                  <div style={{ fontWeight: 700, color: '#0F172A', marginTop: '2px' }}>
                    {selectedRecord.state && selectedRecord.state !== '-' ? `${selectedRecord.state} ` : ''}
                    <span style={{ fontWeight: 500, color: '#475569' }}>({cityInfo.text})</span>
                  </div>
                </div>
                <div>
                  <div style={{ fontSize: '11px', color: '#64748B', fontWeight: 600 }}>Registration Date</div>
                  <div style={{ fontWeight: 700, color: '#0F172A', marginTop: '2px' }}>{formatIstDateTime(selectedRecord.registeredOn)}</div>
                </div>
                <div>
                  <div style={{ fontSize: '11px', color: '#64748B', fontWeight: 600 }}>Total Activity</div>
                  <div style={{ fontWeight: 700, color: '#0F172A', marginTop: '2px' }}>
                    {selectedRecord.conCalls.length} Conf. Call • {allVisits.length} Visits • {selectedRecord.admissions.length} Admission
                  </div>
                </div>
              </div>
            </div>

            {/* Card 2: Admission Status & Selected School */}
            <div className="card" style={{ padding: '18px 20px', borderRadius: '12px', border: '1px solid #E2E8F0', background: '#FFFFFF' }}>
              <h3 style={{ margin: '0 0 12px 0', fontSize: '14.5px', fontWeight: 800, color: '#0F172A', display: 'flex', alignItems: 'center', gap: '7px' }}>
                <CrmIcon name="graduation-cap" size={15} color="#1D4ED8" />
                Admission Status &amp; Selected School
              </h3>
              {!hasAdmitted ? (
                <div style={{ fontSize: '13px', color: '#64748B' }}>Admission not confirmed yet.</div>
              ) : (
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(145px, 1fr))',
                    gap: '12px',
                    alignItems: 'center',
                    fontSize: '12.5px',
                  }}
                >
                  <div>
                    <div style={{ fontSize: '11px', color: '#64748B' }}>Selected School</div>
                    <div style={{ fontWeight: 800, color: '#0F172A', marginTop: '2px' }}>{selectedSchoolName}</div>
                  </div>
                  <div>
                    <div style={{ fontSize: '11px', color: '#64748B' }}>Status</div>
                    <span
                      style={{
                        display: 'inline-block',
                        marginTop: '3px',
                        fontSize: '11px',
                        fontWeight: 700,
                        background: '#DCFCE7',
                        color: '#166534',
                        padding: '3px 10px',
                        borderRadius: '999px',
                      }}
                    >
                      {latestAdm?.status || 'Admission Confirmed'}
                    </span>
                  </div>
                  <div>
                    <div style={{ fontSize: '11px', color: '#64748B' }}>Admission Form Date</div>
                    <div style={{ fontWeight: 700, color: '#0F172A', marginTop: '2px' }}>
                      {formatIstDateOnly(latestAdm?.admissionDate || selectedRecord.registeredOn)}
                    </div>
                  </div>
                  <div>
                    <div style={{ fontSize: '11px', color: '#64748B' }}>Details</div>
                    <div style={{ fontSize: '12px', color: '#334155', marginTop: '2px' }}>
                      {allVisits[0]?.parentNote || 'Parent liked the school; seat confirmed.'}
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Card 3: School Visiting History (Online & Offline) */}
            <div className="card" style={{ padding: '18px 20px', borderRadius: '12px', border: '1px solid #E2E8F0', background: '#FFFFFF' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
                <h3 style={{ margin: 0, fontSize: '14.5px', fontWeight: 800, color: '#0F172A', display: 'flex', alignItems: 'center', gap: '7px' }}>
                  <CrmIcon name="building" size={15} color="#1D4ED8" />
                  School Visiting History (Online &amp; Offline)
                </h3>
                <span style={{ fontSize: '12px', color: '#64748B', fontWeight: 600 }}>
                  {allVisits.length} Visit{allVisits.length === 1 ? '' : 's'} Recorded
                </span>
              </div>
              {allVisits.length === 0 ? (
                <div style={{ fontSize: '13px', color: '#64748B' }}>No online or offline school visits recorded yet.</div>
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
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          flexWrap: 'wrap',
                          gap: '10px',
                          padding: '10px 2px',
                          borderTop: idx > 0 ? '1px solid #F1F5F9' : 'none',
                          fontSize: '12.5px',
                        }}
                      >
                        <div style={{ flex: '1 1 220px' }}>
                          <div style={{ fontWeight: 700, color: '#0F172A' }}>
                            {v.modeLabel} — {v.schoolName}
                          </div>
                          {(v.parentNote || v.alternativeSchoolName || v.rescheduleReason) && (
                            <div style={{ fontSize: '11.5px', color: '#64748B', marginTop: '2px' }}>
                              {[
                                v.parentNote,
                                v.alternativeSchoolName ? `Tried: ${v.alternativeSchoolName}` : '',
                                v.isRescheduled && v.rescheduleReason && v.rescheduleReason !== v.parentNote
                                  ? `Reschedule Reason: ${v.rescheduleReason}`
                                  : '',
                              ]
                                .filter(Boolean)
                                .join(' — ')}
                            </div>
                          )}
                          {Array.isArray(v.rescheduleHistory) && v.rescheduleHistory.length > 0 && (
                            <div style={{ marginTop: '5px', display: 'flex', flexDirection: 'column', gap: '3px' }}>
                              {v.rescheduleHistory.map((rh: any, rIdx: number) => (
                                <div
                                  key={rIdx}
                                  style={{
                                    fontSize: '11px',
                                    background: '#FFFBEB',
                                    border: '1px solid #FDE68A',
                                    color: '#92400E',
                                    borderRadius: '5px',
                                    padding: '3px 7px',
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
                        <div style={{ color: '#334155', fontWeight: 600, fontSize: '12px', whiteSpace: 'nowrap' }}>
                          {formatIstDateTime(v.scheduledAt)}
                        </div>
                        <div>
                          <span
                            style={{
                              fontSize: '11px',
                              fontWeight: 700,
                              padding: '3px 10px',
                              borderRadius: '999px',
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
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Card 4: Conference Call History */}
            <div className="card" style={{ padding: '18px 20px', borderRadius: '12px', border: '1px solid #E2E8F0', background: '#FFFFFF' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
                <h3 style={{ margin: 0, fontSize: '14.5px', fontWeight: 800, color: '#0F172A', display: 'flex', alignItems: 'center', gap: '7px' }}>
                  <CrmIcon name="phone" size={15} color="#1D4ED8" />
                  Conference Call History
                </h3>
                <span style={{ fontSize: '12px', color: '#64748B', fontWeight: 600 }}>
                  Total Calls: {selectedRecord.conCalls.length}
                </span>
              </div>
              {selectedRecord.conCalls.length === 0 ? (
                <div style={{ fontSize: '13px', color: '#64748B' }}>No conference calls recorded yet.</div>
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
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          flexWrap: 'wrap',
                          gap: '10px',
                          padding: '10px 2px',
                          borderTop: idx > 0 ? '1px solid #F1F5F9' : 'none',
                          fontSize: '12.5px',
                        }}
                      >
                        <div style={{ flex: '1 1 220px' }}>
                          <div style={{ fontWeight: 700, color: '#0F172A' }}>
                            Call {idx + 1} — {cc.schoolName}
                          </div>
                          <div style={{ fontSize: '11.5px', color: '#64748B', marginTop: '2px' }}>
                            {[
                              cc.parentFeedback ? `Parent: ${cc.parentFeedback}` : '',
                              cc.schoolFeedback ? `School: ${cc.schoolFeedback}` : '',
                              cc.alternativeSchoolName ? `Next School: ${cc.alternativeSchoolName}` : '',
                              cc.isRescheduled && cc.rescheduleReason ? `Reschedule Reason: ${cc.rescheduleReason}` : '',
                            ]
                              .filter(Boolean)
                              .join(' — ') || (cc.outcome ? String(cc.outcome).replace(/_/g, ' ') : 'Awaiting feedback')}
                          </div>
                          {Array.isArray(cc.rescheduleHistory) && cc.rescheduleHistory.length > 0 && (
                            <div style={{ marginTop: '5px', display: 'flex', flexDirection: 'column', gap: '3px' }}>
                              {cc.rescheduleHistory.map((rh: any, rIdx: number) => (
                                <div
                                  key={rIdx}
                                  style={{
                                    fontSize: '11px',
                                    background: '#FFFBEB',
                                    border: '1px solid #FDE68A',
                                    color: '#92400E',
                                    borderRadius: '5px',
                                    padding: '3px 7px',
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
                        <div style={{ color: '#334155', fontWeight: 600, fontSize: '12px', whiteSpace: 'nowrap' }}>
                          {formatIstDateTime(cc.scheduledAt)}
                        </div>
                        <div>
                          <span
                            style={{
                              fontSize: '11px',
                              fontWeight: 700,
                              padding: '3px 10px',
                              borderRadius: '999px',
                              background: isNotLiked ? '#FEE2E2' : isLiked ? '#DCFCE7' : '#FEF3C7',
                              color: isNotLiked ? '#991B1B' : isLiked ? '#166534' : '#92400E',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {isNotLiked ? 'Not Liked' : isLiked ? 'Liked' : cc.status || 'Scheduled'}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Card 5: Schools Shared on WhatsApp */}
            {shortlists.length > 0 && (
              <div className="card" style={{ padding: '16px 20px', borderRadius: '12px', border: '1px solid #E2E8F0', background: '#FFFFFF' }}>
                <h3 style={{ margin: '0 0 10px 0', fontSize: '14px', fontWeight: 800, color: '#0F172A', display: 'flex', alignItems: 'center', gap: '7px' }}>
                  <CrmIcon name="message-square" size={15} color="#16A34A" />
                  Schools Shared on WhatsApp ({shortlists.length})
                </h3>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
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
                        fontSize: '12px',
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
              </div>
            )}
          </div>

          {/* RIGHT SIDEBAR COLUMN */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            {/* Right Card 1: Fee Payment & Financial Summary */}
            <div className="card" style={{ padding: '18px 20px', borderRadius: '12px', border: '1px solid #E2E8F0', background: '#FFFFFF' }}>
              <h3 style={{ margin: '0 0 12px 0', fontSize: '14.5px', fontWeight: 800, color: '#0F172A', display: 'flex', alignItems: 'center', gap: '7px' }}>
                <CrmIcon name="rupee" size={15} color="#1D4ED8" />
                Fee Payment &amp; Financial Summary
              </h3>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '10px', marginBottom: '12px' }}>
                <div>
                  <div
                    style={{
                      fontSize: '16px',
                      fontWeight: 800,
                      color: isFullPaidAll ? '#15803D' : effTotalPaid > 0 ? '#B45309' : '#0F172A',
                    }}
                  >
                    {isFullPaidOneTime
                      ? 'Full Paid (One Time)'
                      : isFullPaidAll
                        ? 'Full Fee Paid'
                        : effTotalPaid > 0
                          ? 'Partial Paid'
                          : 'Payment Pending'}
                  </div>
                  <div style={{ fontSize: '11.5px', color: '#64748B', marginTop: '2px' }}>
                    {isFullPaidAll
                      ? 'Balance ₹0 — All fees cleared'
                      : effTotalPaid > 0
                        ? `Remaining ₹${Math.round(effBalance).toLocaleString('en-IN')}`
                        : 'Awaiting First Installment'}
                  </div>
                </div>
                <div style={{ textAlign: 'right' }}>
                  <div style={{ fontSize: '10.5px', color: '#64748B', fontWeight: 600 }}>Annual Budget</div>
                  <div style={{ fontSize: '13.5px', fontWeight: 800, color: '#0F172A' }}>
                    {selectedRecord.budget || '-'}
                  </div>
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', marginBottom: '14px' }}>
                <button
                  type="button"
                  className="btn btn-sm btn-outline"
                  style={{ background: '#FFFFFF', fontWeight: 700, fontSize: '12px', justifyContent: 'center' }}
                  onClick={() => onNavigateTab('fee-installments')}
                >
                  Record Fee Payment
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-outline"
                  style={{ background: '#FFFFFF', fontWeight: 700, fontSize: '12px', justifyContent: 'center' }}
                  onClick={handleGenerateInvoice}
                >
                  Generate Invoice
                </button>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', fontSize: '12.5px', borderTop: '1px solid #F1F5F9', paddingTop: '12px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px' }}>
                  <span style={{ color: '#64748B' }}>Selected School</span>
                  <strong style={{ color: '#0F172A', textAlign: 'right' }}>{selectedSchoolName}</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px' }}>
                  <span style={{ color: '#64748B' }}>Term / Annual Fees</span>
                  <strong style={{ color: '#0F172A' }}>
                    {effTotalFee > 0 ? `₹${Math.round(effTotalFee).toLocaleString('en-IN')}/yr` : '-'}
                  </strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px' }}>
                  <span style={{ color: '#64748B' }}>Paid</span>
                  <strong style={{ color: '#15803D' }}>₹{Math.round(effTotalPaid).toLocaleString('en-IN')}</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px' }}>
                  <span style={{ color: '#64748B' }}>Pending</span>
                  <strong style={{ color: effBalance === 0 ? '#15803D' : '#B45309' }}>
                    ₹{Math.round(effBalance).toLocaleString('en-IN')}
                  </strong>
                </div>
              </div>

              {instRows.length > 0 && (
                <div style={{ marginTop: '12px', borderTop: '1px solid #F1F5F9', paddingTop: '10px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  <div style={{ fontSize: '11px', fontWeight: 700, color: '#64748B', textTransform: 'uppercase' }}>
                    Installment Breakdown
                  </div>
                  {instRows.map((ins: any, idx: number) => {
                    const targetAmt = Number(ins.amount || 0);
                    const isPaid = String(ins.status || '').toUpperCase() === 'PAID' || Boolean(ins.paidAt);
                    const paidAmt = Number(ins.paidAmount || (isPaid ? targetAmt : 0) || 0);
                    return (
                      <div
                        key={ins.id || idx}
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: '8px',
                          padding: '6px 8px',
                          borderRadius: '7px',
                          background: isPaid ? '#F0FDF4' : '#FFFBEB',
                          border: isPaid ? '1px solid #BBF7D0' : '1px solid #FDE68A',
                          fontSize: '11.5px',
                        }}
                      >
                        <div>
                          <div style={{ fontWeight: 700, color: '#0F172A' }}>
                            {ins.title || ins.label || `Installment ${idx + 1}`}
                          </div>
                          <div style={{ fontSize: '10.5px', color: '#64748B' }}>
                            {isPaid ? `Paid: ${formatIstDateOnly(ins.paidAt || ins.updatedAt)}` : `Due: ${formatIstDateOnly(ins.dueDate)}`}
                            {ins.paymentMode ? ` • ${ins.paymentMode}` : ''}
                          </div>
                        </div>
                        <div style={{ textAlign: 'right' }}>
                          <div style={{ fontWeight: 800, color: isPaid ? '#15803D' : '#B45309' }}>
                            ₹{Math.round(isPaid ? paidAmt : targetAmt).toLocaleString('en-IN')}
                          </div>
                          <div style={{ fontSize: '10px', fontWeight: 700, color: isPaid ? '#166534' : '#92400E' }}>
                            {isPaid ? 'Paid' : 'Pending'}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Right Card 2: Assigned Manager & Communication Log */}
            <div className="card" style={{ padding: '18px 20px', borderRadius: '12px', border: '1px solid #E2E8F0', background: '#FFFFFF' }}>
              <h3 style={{ margin: '0 0 12px 0', fontSize: '14.5px', fontWeight: 800, color: '#0F172A', display: 'flex', alignItems: 'center', gap: '7px' }}>
                <CrmIcon name="user-check" size={15} color="#1D4ED8" />
                Assigned Manager &amp; Communication Log
              </h3>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', fontSize: '12.5px' }}>
                <div>
                  <div style={{ fontSize: '11px', color: '#64748B', fontWeight: 600 }}>Manager</div>
                  <div style={{ fontWeight: 800, color: '#0F172A', marginTop: '2px' }}>{assignedManagerName}</div>
                </div>
                <div>
                  <div style={{ fontSize: '11px', color: '#64748B', fontWeight: 600 }}>First Contact</div>
                  <div style={{ fontWeight: 700, color: '#0F172A', marginTop: '2px' }}>
                    {firstCall ? `Completed on ${formatIstDateOnly(firstCall.calledAt || firstCall.createdAt)}` : 'Not contacted yet'}
                  </div>
                </div>
                <div style={{ borderTop: '1px solid #F1F5F9', paddingTop: '10px' }}>
                  <div style={{ fontSize: '11.5px', color: '#64748B', fontWeight: 700, marginBottom: '8px' }}>
                    Activity Timeline
                  </div>
                  {sortedTimeline.length === 0 ? (
                    <div style={{ fontSize: '12px', color: '#64748B' }}>No activity recorded yet.</div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', borderLeft: '2px solid #E2E8F0', paddingLeft: '12px', marginLeft: '4px' }}>
                      {sortedTimeline.map((ev, eIdx) => (
                        <div key={eIdx} style={{ position: 'relative' }}>
                          <span
                            style={{
                              position: 'absolute',
                              left: '-17px',
                              top: '4px',
                              width: '8px',
                              height: '8px',
                              borderRadius: '999px',
                              background: eIdx === 0 ? '#2563EB' : '#CBD5E1',
                            }}
                          />
                          <div style={{ fontSize: '11.5px', fontWeight: 700, color: '#334155' }}>
                            {formatIstDateTime(new Date(ev.ts))}
                          </div>
                          <div style={{ fontSize: '11.5px', color: '#475569' }}>{ev.label}</div>
                          {ev.sub && (
                            <div style={{ fontSize: '11px', color: '#64748B' }}>{ev.sub}</div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                {remarks.length > 0 && (
                  <div style={{ borderTop: '1px solid #F1F5F9', paddingTop: '10px' }}>
                    <div style={{ fontSize: '11.5px', color: '#64748B', fontWeight: 700, marginBottom: '6px' }}>
                      Recent Notes ({remarks.length})
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                      {remarks.slice(0, 3).map((rk: any, rIdx: number) => (
                        <div key={rk.id || rIdx} style={{ fontSize: '11.5px', color: '#334155', background: '#F8FAFC', padding: '6px 8px', borderRadius: '6px', border: '1px solid #E2E8F0' }}>
                          <div>{rk.content}</div>
                          <div style={{ fontSize: '10px', color: '#64748B', marginTop: '2px' }}>
                            {rk.userName || 'Staff'} • {formatIstDateTime(rk.createdAt)}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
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
