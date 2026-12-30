import React, { useEffect, useMemo, useRef, useState } from 'react';
import CrmIcon from '../../components/CrmIcon';
import { apiCall } from '../../lib/api';
import { useAuthStore } from '../../stores/authStore';

function parseFeeStringToInr(raw: any): number {
  if (raw === null || raw === undefined) return 0;
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return Math.round(raw);
  const s = String(raw).replace(/,/g, '').trim();
  if (!s) return 0;
  const lakhMatch = s.match(/(\d+(?:\.\d+)?)\s*(?:l|lac|lakh|lakhs)\b/i);
  if (lakhMatch) return Math.round(parseFloat(lakhMatch[1]) * 100000);
  const numMatch = s.match(/(\d{4,8})/);
  if (numMatch) return Math.round(Number(numMatch[1]));
  return 0;
}

function resolveExactSchoolFee(sc: any): { amount: number; display: string } {
  if (!sc) return { amount: 0, display: '' };
  const det = sc.details || {};
  const minVal = Number(sc.minFeeAnnual || sc.fees_min || det.minFeeAnnual || det.annualFee || 0);
  const maxVal = Number(sc.maxFeeAnnual || sc.fees_max || det.maxFeeAnnual || 0);
  const parsedDisplay = parseFeeStringToInr(sc.feesDisplay || sc.fees_display || det.feeRange || det.fees);
  const amount = minVal > 0 ? Math.round(minVal) : parsedDisplay > 0 ? parsedDisplay : maxVal > 0 ? Math.round(maxVal) : 0;
  const display =
    sc.feesDisplay ||
    sc.fees_display ||
    det.feeRange ||
    (minVal > 0 && maxVal > minVal
      ? `₹${Math.round(minVal).toLocaleString('en-IN')} – ₹${Math.round(maxVal).toLocaleString('en-IN')}`
      : amount > 0
        ? `₹${amount.toLocaleString('en-IN')}`
        : '');
  return { amount, display };
}

export interface PostTourItem {
  id: string;
  leadId: string;
  schoolId?: string | null;
  schoolName?: string | null;
  tourType: string;
  scheduledAt: string;
  lead?: {
    id: string;
    leadNumber?: string;
    studentName: string;
    parentName?: string;
    parentPhone?: string;
    budgetMax?: number;
    applyingForGrade?: string;
    classGrade?: string;
    admissionClass?: string;
  };
  school?: {
    id: string;
    name: string;
    minFeeAnnual?: number;
  };
}

interface MilestoneRow {
  id: string;
  label: string;
  pct: number;
  due: string;
}

interface LedgerPayment {
  id: string;
  msId: string;
  amount: number;
  date: string;
  method: string;
  utr: string;
  by: string;
  receipt: string;
  reversalOf: string | null;
  note: string;
  reversed: boolean;
}

type PlanMode = 'FULL_PAID' | 'TOKEN_PAID' | 'INSTALLMENTS';

const todayStr = () => new Date().toISOString().slice(0, 10);
const addDaysStr = (days: number) =>
  new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
const formatInr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;

export function PostTourDecisionModal({
  tour,
  onClose,
  onCompleted,
  onShowToast,
}: {
  tour: PostTourItem;
  onClose: () => void;
  onCompleted: () => void;
  onShowToast: (msg: string, type?: 'success' | 'danger' | 'warning') => void;
}) {
  const { user } = useAuthStore();
  const initialSchoolFee = resolveExactSchoolFee(tour.school);
  const defaultFee = initialSchoolFee.amount || Number(tour.lead?.budgetMax || 0) || 250000;
  const staffName = (user as any)?.fullName || (user as any)?.name || '';

  const [proceed, setProceed] = useState<'YES' | 'NO' | null>('YES');
  const [academicYear, setAcademicYear] = useState('2026-27');
  const [fee, setFee] = useState<number>(defaultFee);
  const [schoolFeeHint, setSchoolFeeHint] = useState<string>(initialSchoolFee.display);
  const [studentStd, setStudentStd] = useState<string>(
    String(
      (tour.lead as any)?.applyingForGrade ||
        (tour.lead as any)?.classGrade ||
        (tour.lead as any)?.admissionClass ||
        '',
    ).trim(),
  );
  const userEditedFeeRef = useRef(false);

  // Always fetch the live proceeding school's exact fee (and student's confirmed class/std) so Agreed Annual Fee matches the confirmed school & std
  useEffect(() => {
    let active = true;
    const targetId = tour.schoolId || tour.school?.id || '';
    const targetName = String(tour.schoolName || tour.school?.name || '').trim().toLowerCase();

    const loadContext = async () => {
      try {
        if (!studentStd && tour.leadId) {
          const lRes = await apiCall(`/leads/${tour.leadId}`, 'GET', null, { skipCache: true }).catch(() => null);
          const lObj = lRes?.lead || lRes?.data || lRes;
          const gr = String(lObj?.applyingForGrade || lObj?.classGrade || lObj?.admissionClass || '').trim();
          if (active && gr) setStudentStd(gr);
        }

        if (!targetId && !targetName) return;
        let matched: any = null;
        if (targetId) {
          const single = await apiCall(`/schools/${targetId}`, 'GET', null, { skipCache: true }).catch(() => null);
          matched = single?.school || single?.data || (single?.id ? single : null);
        }
        if (!matched && targetName) {
          const res = await apiCall(
            `/schools?search=${encodeURIComponent(tour.schoolName || tour.school?.name || '')}`,
            'GET',
            null,
            { skipCache: true },
          ).catch(() => null);
          const list = Array.isArray(res) ? res : res?.schools || res?.data?.schools || res?.data || [];
          matched =
            list.find((s: any) => String(s?.name || '').trim().toLowerCase() === targetName) ||
            list.find((s: any) => String(s?.name || '').trim().toLowerCase().includes(targetName)) ||
            null;
        }
        if (!active || !matched) return;
        const resolved = resolveExactSchoolFee(matched);
        if (resolved.display) setSchoolFeeHint(resolved.display);
        if (resolved.amount > 0 && !userEditedFeeRef.current) {
          setFee(resolved.amount);
        }
      } catch {}
    };
    loadContext();
    return () => {
      active = false;
    };
  }, [tour.id, tour.schoolId, tour.schoolName, tour.leadId]);
  const [mode, setMode] = useState<PlanMode | null>('FULL_PAID');
  const [milestones, setMilestones] = useState<MilestoneRow[]>([
    { id: 'm1', label: 'Full fees (100%)', pct: 100, due: todayStr() },
  ]);
  const [payments, setPayments] = useState<LedgerPayment[]>([
    {
      id: 'auto-full-pay',
      msId: 'm1',
      amount: defaultFee,
      date: todayStr(),
      method: 'UPI / GPay / PhonePe',
      utr: 'FULL-PAID',
      by: staffName || 'Manager',
      receipt: `RCPT-${new Date().getFullYear()}-0001`,
      reversalOf: null,
      note: 'Full annual school fee paid (Balance ₹0)',
      reversed: false,
    },
  ]);

  // Keep auto full-fee payment synced with the loaded/edited school fee so Balance stays ₹0 in Full Fees Paid mode
  useEffect(() => {
    if (mode !== 'FULL_PAID') return;
    setPayments((prev) => {
      const hasAuto = prev.some((p) => p.id === 'auto-full-pay' && !p.reversed);
      if (!hasAuto) return prev;
      return prev.map((p) => (p.id === 'auto-full-pay' ? { ...p, amount: fee } : p));
    });
  }, [fee, mode]);
  const [feedback, setFeedback] = useState('');
  const [saving, setSaving] = useState(false);

  // Payment entry form state
  const [pMsId, setPMsId] = useState('m1');
  const [pAmt, setPAmt] = useState('');
  const [pDate, setPDate] = useState(todayStr());
  const [pMethod, setPMethod] = useState('UPI / GPay / PhonePe');
  const [pUtr, setPUtr] = useState('');
  const [pBy, setPBy] = useState(staffName);
  const [pErr, setPErr] = useState('');
  const [uidCounter, setUidCounter] = useState(2);
  const [receiptCounter, setReceiptCounter] = useState(0);

  const msAmt = (m: MilestoneRow) => Math.round((fee * (Number(m.pct) || 0)) / 100);
  const msPaid = (id: string) =>
    payments.filter((p) => p.msId === id).reduce((acc, p) => acc + p.amount, 0);

  // Auto-fill AMOUNT (INR) whenever Payment Type milestone (e.g., Token 30%, Balance 70%, 1st/2nd/3rd installment) or fee changes
  useEffect(() => {
    const selectedMs = milestones.find((m) => m.id === pMsId);
    if (!selectedMs) return;
    const targetAmt = Math.round((fee * (Number(selectedMs.pct) || 0)) / 100);
    const alreadyPaid = payments
      .filter((p) => p.msId === selectedMs.id && !p.reversed)
      .reduce((acc, p) => acc + p.amount, 0);
    const remaining = Math.max(0, targetAmt - alreadyPaid);
    setPAmt(remaining > 0 ? String(remaining) : '');
  }, [pMsId, milestones, fee, payments]);
  const totalPaid = useMemo(
    () => payments.reduce((acc, p) => acc + p.amount, 0),
    [payments]
  );
  const labelOf = (id: string) =>
    milestones.find((m) => m.id === id)?.label || 'Removed milestone';

  const statusText = useMemo(() => {
    if (proceed === 'NO') return 'Not proceeding';
    if (proceed !== 'YES' || !mode) return 'Pending';
    if (milestones.length && milestones.every((m) => msPaid(m.id) >= msAmt(m))) {
      return 'Full paid';
    }
    const today = todayStr();
    if (milestones.some((m) => m.due && m.due < today && msPaid(m.id) < msAmt(m))) {
      return 'Overdue';
    }
    return totalPaid > 0 ? 'Partial' : 'Pending';
  }, [proceed, mode, milestones, payments, fee, totalPaid]);

  const validationErrors = useMemo(() => {
    const errs: string[] = [];
    if (proceed === null) errs.push('Choose a decision.');
    if (proceed === 'YES') {
      if (!(fee > 0)) errs.push('Enter the agreed annual fee.');
      if (!mode) {
        errs.push('Choose a fee payment plan.');
      } else {
        const tot = milestones.reduce((a, m) => a + (Number(m.pct) || 0), 0);
        if (tot !== 100) errs.push(`Milestones must total 100% (currently ${tot}%).`);
        if (milestones.some((m) => !m.due)) errs.push('Enter a due date for every milestone.');
        if (milestones.some((m) => msPaid(m.id) > msAmt(m))) {
          errs.push('A milestone has been paid above its target amount.');
        }
        if (
          (mode === 'FULL_PAID' || mode === 'TOKEN_PAID') &&
          milestones.length &&
          msPaid(milestones[0].id) < msAmt(milestones[0])
        ) {
          errs.push('Record the payment for the first milestone using "Add Payment" below.');
        }
      }
    }
    if (!feedback.trim()) errs.push('Enter post-tour parent feedback.');
    return errs;
  }, [proceed, fee, mode, milestones, payments, feedback]);

  const handleSelectProceed = (val: 'YES' | 'NO') => {
    setProceed(val);
    if (val !== 'YES') {
      setMode(null);
      setMilestones([]);
    } else if (!mode) {
      handleSelectMode('FULL_PAID');
    }
  };

  const handleSelectMode = (nextMode: PlanMode) => {
    const hasManualPayments = payments.some((p) => !p.reversed && p.amount > 0 && p.id !== 'auto-full-pay');
    if (hasManualPayments) {
      onShowToast('Reverse the existing payments before changing the payment plan.', 'warning');
      return;
    }
    setMode(nextMode);
    let nextUid = uidCounter;
    const makeId = () => `m${++nextUid}`;
    const presets: Record<PlanMode, Array<[string, number, string]>> = {
      FULL_PAID: [['Full fees (100%)', 100, todayStr()]],
      TOKEN_PAID: [
        ['Token paid (30%)', 30, todayStr()],
        ['Balance (70%)', 70, addDaysStr(60)],
      ],
      INSTALLMENTS: [
        ['1st installment (30%)', 30, todayStr()],
        ['2nd installment (50%)', 50, addDaysStr(60)],
        ['3rd installment (20%)', 20, addDaysStr(120)],
      ],
    };
    const nextMs = presets[nextMode].map(([label, pct, due]) => ({
      id: makeId(),
      label,
      pct,
      due,
    }));
    setUidCounter(nextUid);
    setMilestones(nextMs);
    if (nextMs[0]) setPMsId(nextMs[0].id);
    if (nextMode === 'FULL_PAID' && nextMs[0]) {
      setPayments([
        {
          id: 'auto-full-pay',
          msId: nextMs[0].id,
          amount: fee,
          date: pDate || todayStr(),
          method: pMethod || 'UPI / GPay / PhonePe',
          utr: pUtr.trim() || 'FULL-PAID',
          by: pBy || staffName || 'Manager',
          receipt: `RCPT-${new Date().getFullYear()}-0001`,
          reversalOf: null,
          note: 'Full annual school fee paid (Balance ₹0)',
          reversed: false,
        },
      ]);
    } else {
      setPayments([]);
    }
    setPErr('');
  };

  const handleMilestoneChange = (id: string, key: 'pct' | 'due', value: string) => {
    setMilestones((prev) =>
      prev.map((m) =>
        m.id === id ? { ...m, [key]: key === 'pct' ? Number(value) || 0 : value } : m
      )
    );
  };

  const handleAddPayment = () => {
    const ms = milestones.find((m) => m.id === pMsId);
    const amount = Number(pAmt);
    const utrClean = pUtr.trim();
    const byClean = pBy.trim();
    const errs: string[] = [];

    if (!ms) errs.push('Choose a payment milestone.');
    if (!(amount > 0)) errs.push('Enter a valid amount.');
    if (ms) {
      const rem = msAmt(ms) - msPaid(ms.id);
      if (amount > rem) errs.push(`Remaining balance for ${ms.label} is only ${formatInr(rem)}.`);
    }
    if (!pDate) errs.push('Enter a payment date.');
    if (pMethod !== 'Cash' && !utrClean) errs.push('UTR / Transaction Ref is required for non-cash payments.');
    if (
      utrClean &&
      payments.some(
        (p) =>
          p.amount > 0 &&
          !p.reversed &&
          p.utr &&
          p.utr.toLowerCase() === utrClean.toLowerCase()
      )
    ) {
      errs.push('This UTR is already recorded (duplicate).');
    }
    if (errs.length) {
      setPErr(errs.join(' '));
      return;
    }

    setPErr('');
    const nextRc = receiptCounter + 1;
    setReceiptCounter(nextRc);
    const nextId = `p${uidCounter + 1}`;
    setUidCounter((c) => c + 1);
    const receiptNo = `SCH/${academicYear.replace('-', '/')}/${String(nextRc).padStart(4, '0')}`;

    setPayments((prev) => [
      ...prev,
      {
        id: nextId,
        msId: ms!.id,
        amount,
        date: pDate,
        method: pMethod,
        utr: utrClean,
        by: byClean,
        receipt: receiptNo,
        reversalOf: null,
        note: '',
        reversed: false,
      },
    ]);
    setPAmt('');
    setPUtr('');
    onShowToast(`Payment ${formatInr(amount)} added (${receiptNo}).`, 'success');
  };

  const handleReversePayment = (payId: string) => {
    const orig = payments.find((p) => p.id === payId);
    if (!orig || orig.reversed) return;
    const reason = window.prompt('Enter the reason for reversal:');
    if (!reason || !reason.trim()) return;
    const revId = `p${uidCounter + 1}`;
    setUidCounter((c) => c + 1);
    setPayments((prev) => [
      ...prev.map((p) => (p.id === payId ? { ...p, reversed: true } : p)),
      {
        id: revId,
        msId: orig.msId,
        amount: -orig.amount,
        date: todayStr(),
        method: 'Reversal',
        utr: '',
        by: staffName,
        receipt: '',
        reversalOf: orig.receipt,
        note: reason.trim(),
        reversed: false,
      },
    ]);
    onShowToast(`Payment ${orig.receipt} reversed.`, 'warning');
  };

  const downloadReceipt = (p: LedgerPayment) => {
    const student = tour.lead?.studentName || 'Student';
    const school = tour.schoolName || tour.school?.name || 'Partner School';
    const txt = [
      'BOARDINGEDU — SCHOOL FEE RECEIPT',
      '----------------------------------------',
      `Receipt No: ${p.receipt}`,
      `Student: ${student} (${school})`,
      `Academic Year: ${academicYear}`,
      `Date: ${p.date}`,
      `Milestone: ${labelOf(p.msId)}`,
      `Amount Paid: ${formatInr(p.amount)}`,
      `Payment Method: ${p.method}`,
      `UTR / Ref: ${p.utr || '-'}`,
      `Received By: ${p.by || '-'}`,
      p.reversed ? 'STATUS: REVERSED' : 'STATUS: PAID',
    ].join('\n');
    const url = URL.createObjectURL(new Blob([txt], { type: 'text/plain;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${p.receipt.replace(/\//g, '-')}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadAllReceipts = () => {
    const list = payments.filter((p) => p.receipt);
    if (!list.length) {
      onShowToast('No receipts recorded yet. Add a payment first.', 'warning');
      return;
    }
    list.forEach(downloadReceipt);
  };

  const handleSendAnnualStatement = () => {
    const cleanPhone = String(tour.lead?.parentPhone || '').replace(/\D/g, '').slice(-10);
    const bal = Math.max(0, fee - totalPaid);
    const student = tour.lead?.studentName || 'Student';
    const school = tour.schoolName || tour.school?.name || 'School';
    const lines = [
      `Hello ${tour.lead?.parentName || 'Parent'},`,
      '',
      `*Annual Fee Statement (${academicYear})*`,
      `Student: *${student}*`,
      `School: *${school}*`,
      `Agreed Annual Fee: *${formatInr(fee)}*`,
      `Total Paid: *${formatInr(totalPaid)}*`,
      `Balance Due: *${formatInr(bal)}*`,
      `Status: *${statusText}*`,
      '',
      'Warm Regards,',
      'BoardingEdu Admissions Team',
    ].join('\n');
    const url = cleanPhone
      ? `https://wa.me/91${cleanPhone}?text=${encodeURIComponent(lines)}`
      : `https://wa.me/?text=${encodeURIComponent(lines)}`;
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  const handleSaveSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (validationErrors.length > 0) return;
    setSaving(true);
    try {
      const firstActivePay = payments.find((p) => p.amount > 0 && !p.reversed);
      const normalizedMode =
        firstActivePay?.method === 'NEFT / RTGS'
          ? 'NET_BANKING'
          : firstActivePay?.method === 'Cheque'
          ? 'CHEQUE'
          : firstActivePay?.method === 'Cash'
          ? 'CASH'
          : 'UPI';

      await apiCall(`/applications/tours/${tour.id}/complete`, 'POST', {
        proceedAdmission: proceed === 'YES',
        fromInlineVisit: tour.tourType === 'CONFERENCE_CALL',
        feedback: feedback.trim(),
        totalFee: fee,
        academicYear,
        paymentStatus: proceed === 'YES' ? mode : undefined,
        paymentMode: proceed === 'YES' ? normalizedMode : undefined,
        transactionRef: proceed === 'YES' && firstActivePay?.utr ? firstActivePay.utr : undefined,
        milestones:
          proceed === 'YES'
            ? milestones.map((m) => ({
                id: m.id,
                label: m.label,
                pct: m.pct,
                due: m.due,
                amount: msAmt(m),
                paidAmount: msPaid(m.id),
              }))
            : undefined,
        payments: proceed === 'YES' ? payments : undefined,
      });

      onShowToast(
        proceed === 'YES'
          ? `Decision saved! Status: ${statusText} | Paid: ${formatInr(totalPaid)} | Balance: ${formatInr(Math.max(0, fee - totalPaid))}`
          : 'Tour marked as completed (Not proceeding with admission).',
        'success'
      );
      onCompleted();
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to save post-tour decision.', 'danger');
    } finally {
      setSaving(false);
    }
  };

  const selectedMs = milestones.find((m) => m.id === pMsId);
  const selectedMsRem = selectedMs ? Math.max(0, msAmt(selectedMs) - msPaid(selectedMs.id)) : 0;
  const receiptsList = payments.filter((p) => p.receipt);
  const pendingDues = milestones
    .filter((m) => msPaid(m.id) < msAmt(m))
    .sort((a, b) => (a.due || '9999-12-31').localeCompare(b.due || '9999-12-31'));
  const balance = Math.max(0, fee - totalPaid);

  const badgeStyle: React.CSSProperties =
    statusText === 'Full paid'
      ? { background: '#DCFCE7', color: '#166534', border: '1px solid #86EFAC' }
      : statusText === 'Overdue'
      ? { background: '#FEE2E2', color: '#991B1B', border: '1px solid #FCA5A5' }
      : statusText === 'Partial'
      ? { background: '#DBEAFE', color: '#1E40AF', border: '1px solid #93C5FD' }
      : { background: '#EFF6FF', color: '#1E3A8A', border: '1px solid #BFDBFE' };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div
        className="modal-content"
        style={{
          maxWidth: '820px',
          width: '96%',
          maxHeight: '92vh',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          borderRadius: '12px',
          border: '1px solid #BFDBFE',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className="modal-header"
          style={{
            flexShrink: 0,
            padding: '14px 20px',
            borderBottom: '1px solid #DBEAFE',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-start',
            gap: '10px',
            background: '#FFFFFF',
          }}
        >
          <div>
            <h3
              style={{
                fontSize: '17px',
                fontWeight: 800,
                color: '#1E3A8A',
                margin: 0,
                display: 'inline-flex',
                alignItems: 'center',
                gap: '7px',
              }}
            >
              <CrmIcon name="check-circle" size={17} color="#1D4ED8" />
              Post-Tour Feedback &amp; Admission Decision
            </h3>
            <div style={{ fontSize: '12.5px', color: '#64748B', marginTop: '3px' }}>
              Tour for <strong>{tour.lead?.studentName || 'Student'}</strong> (
              {tour.schoolName || tour.school?.name || 'School'})
            </div>
          </div>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
            <span
              style={{
                ...badgeStyle,
                padding: '4px 12px',
                borderRadius: '999px',
                fontSize: '11.5px',
                fontWeight: 700,
                whiteSpace: 'nowrap',
              }}
            >
              {statusText}
            </span>
            <button type="button" className="btn btn-sm btn-outline" onClick={onClose}>
              <CrmIcon name="x" size={16} />
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <form
          onSubmit={handleSaveSubmit}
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
              padding: '16px 20px',
              background: '#F8FBFF',
            }}
          >
            {/* Section 1: Proceed with admission */}
            <div
              style={{
                background: '#FFFFFF',
                border: '1px solid #BFDBFE',
                borderRadius: '10px',
                padding: '14px',
              }}
            >
              <label
                className="form-label"
                style={{
                  fontSize: '12px',
                  fontWeight: 700,
                  textTransform: 'uppercase',
                  color: '#1E3A8A',
                  marginBottom: '8px',
                }}
              >
                Proceed with admission? *
              </label>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '10px' }}>
                <button
                  type="button"
                  onClick={() => handleSelectProceed('YES')}
                  style={{
                    border: `2px solid ${proceed === 'YES' ? '#1D4ED8' : '#BFDBFE'}`,
                    borderRadius: '8px',
                    padding: '12px',
                    textAlign: 'center',
                    cursor: 'pointer',
                    background: proceed === 'YES' ? '#1D4ED8' : '#FFFFFF',
                    color: proceed === 'YES' ? '#FFFFFF' : '#1E3A8A',
                    fontWeight: 700,
                    fontSize: '13.5px',
                  }}
                >
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                    <CrmIcon name="check" size={16} /> Yes, Proceed with Admission
                  </div>
                  <div
                    style={{
                      fontSize: '11.5px',
                      fontWeight: 400,
                      marginTop: '3px',
                      color: proceed === 'YES' ? '#DBEAFE' : '#64748B',
                    }}
                  >
                    Record fee and payment details
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectProceed('NO')}
                  style={{
                    border: `2px solid ${proceed === 'NO' ? '#1E3A8A' : '#BFDBFE'}`,
                    borderRadius: '8px',
                    padding: '12px',
                    textAlign: 'center',
                    cursor: 'pointer',
                    background: proceed === 'NO' ? '#1E3A8A' : '#FFFFFF',
                    color: proceed === 'NO' ? '#FFFFFF' : '#1E3A8A',
                    fontWeight: 700,
                    fontSize: '13.5px',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '6px',
                  }}
                >
                  <CrmIcon name="x" size={16} /> No, Not Proceeding
                </button>
              </div>
            </div>

            {/* Section 2: Fee & Consolidated Ledger */}
            {proceed === 'YES' && (
              <div
                style={{
                  background: '#EFF6FF',
                  border: '1px solid #BFDBFE',
                  borderRadius: '10px',
                  padding: '14px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '12px',
                }}
              >
                {/* Confirmed Student, Std & School Fee Summary Bar */}
                <div
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '8px 16px',
                    padding: '10px 14px',
                    borderRadius: '10px',
                    background: '#F0F9FF',
                    border: '1px solid #BAE6FD',
                    fontSize: '12.5px',
                    color: '#0C4A6E',
                  }}
                >
                  <div>
                    <strong>Student:</strong> {tour.lead?.studentName || 'Student'}
                    {studentStd ? (
                      <>
                        {' '}
                        &bull; <strong>Std / Class:</strong>{' '}
                        {/^class\s/i.test(studentStd) ? studentStd : `Class ${studentStd}`}
                      </>
                    ) : null}
                  </div>
                  <div>
                    <strong>School:</strong> {tour.schoolName || tour.school?.name || 'Partner School'}
                    {schoolFeeHint ? (
                      <>
                        {' '}
                        &bull; <strong>School Fee:</strong> {schoolFeeHint}
                      </>
                    ) : null}
                  </div>
                </div>

                {/* Annual Fee + Academic Year */}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '12px' }}>
                  <div>
                    <label className="form-label" style={{ fontSize: '11.5px', fontWeight: 700, color: '#1E3A8A', textTransform: 'uppercase' }}>
                      Agreed Annual Fee (INR) *
                    </label>
                    <input
                      type="number"
                      min={1}
                      className="form-control"
                      value={fee || ''}
                      onChange={(e) => {
                        userEditedFeeRef.current = true;
                        setFee(Number(e.target.value) || 0);
                      }}
                      style={{ fontWeight: 700, fontSize: '14px', background: '#FFFFFF' }}
                    />
                    {schoolFeeHint && (
                      <div style={{ fontSize: '11px', color: '#475569', marginTop: '4px', fontWeight: 600 }}>
                        {tour.schoolName || tour.school?.name || 'School'} Fee: <strong>{schoolFeeHint}</strong>
                      </div>
                    )}
                  </div>
                  <div>
                    <label className="form-label" style={{ fontSize: '11.5px', fontWeight: 700, color: '#1E3A8A', textTransform: 'uppercase' }}>
                      Academic Year
                    </label>
                    <select
                      className="form-control"
                      value={academicYear}
                      onChange={(e) => setAcademicYear(e.target.value)}
                      style={{ fontWeight: 600, fontSize: '13.5px', background: '#FFFFFF' }}
                    >
                      <option value="2026-27">2026-27</option>
                      <option value="2027-28">2027-28</option>
                      <option value="2028-29">2028-29</option>
                    </select>
                  </div>
                </div>

                {/* 3 Payment Plans */}
                <div>
                  <label className="form-label" style={{ fontSize: '11.5px', fontWeight: 700, color: '#1E3A8A', textTransform: 'uppercase', marginBottom: '6px' }}>
                    Fee Payment Status / Mode *
                  </label>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '8px' }}>
                    {(
                      [
                        ['FULL_PAID', 'wallet', 'Full Fees Paid', '100% in one payment'],
                        ['TOKEN_PAID', 'zap', 'Token Paid', '30% now, 70% later'],
                        ['INSTALLMENTS', 'calendar', 'Installments', 'Paid in milestones'],
                      ] as const
                    ).map(([key, icon, title, sub]) => {
                      const active = mode === key;
                      return (
                        <button
                          key={key}
                          type="button"
                          onClick={() => handleSelectMode(key)}
                          style={{
                            border: `2px solid ${active ? '#1D4ED8' : '#BFDBFE'}`,
                            borderRadius: '8px',
                            padding: '10px 8px',
                            textAlign: 'center',
                            cursor: 'pointer',
                            background: active ? '#1D4ED8' : '#FFFFFF',
                            color: active ? '#FFFFFF' : '#1E3A8A',
                            fontWeight: 700,
                            fontSize: '12.5px',
                          }}
                        >
                          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                            <CrmIcon name={icon} size={14} /> {title}
                          </div>
                          <div style={{ fontSize: '11px', fontWeight: 400, marginTop: '2px', color: active ? '#DBEAFE' : '#64748B' }}>
                            {sub}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Editable Milestones Table */}
                {mode && (
                  <div style={{ background: '#FFFFFF', border: '1px solid #BFDBFE', borderRadius: '8px', padding: '10px 12px', overflowX: 'auto' }}>
                    <label className="form-label" style={{ fontSize: '11.5px', fontWeight: 700, color: '#1E3A8A', textTransform: 'uppercase', marginBottom: '6px' }}>
                      Milestones (Total must be 100%)
                    </label>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12.5px' }}>
                      <thead>
                        <tr style={{ background: '#EFF6FF', color: '#1E3A8A' }}>
                          <th style={{ textAlign: 'left', padding: '6px', borderBottom: '1px solid #DBEAFE' }}>Milestone</th>
                          <th style={{ textAlign: 'left', padding: '6px', borderBottom: '1px solid #DBEAFE' }}>%</th>
                          <th style={{ textAlign: 'left', padding: '6px', borderBottom: '1px solid #DBEAFE' }}>Due Date</th>
                          <th style={{ textAlign: 'left', padding: '6px', borderBottom: '1px solid #DBEAFE' }}>Amount</th>
                        </tr>
                      </thead>
                      <tbody>
                        {milestones.map((m) => (
                          <tr key={m.id}>
                            <td style={{ padding: '6px', borderBottom: '1px solid #DBEAFE', fontWeight: 600 }}>{m.label}</td>
                            <td style={{ padding: '6px', borderBottom: '1px solid #DBEAFE' }}>
                              <input
                                type="number"
                                min={0}
                                max={100}
                                disabled={mode === 'FULL_PAID'}
                                value={m.pct}
                                onChange={(e) => handleMilestoneChange(m.id, 'pct', e.target.value)}
                                className="form-control"
                                style={{ width: '74px', padding: '4px 6px', fontSize: '12.5px' }}
                              />
                            </td>
                            <td style={{ padding: '6px', borderBottom: '1px solid #DBEAFE' }}>
                              <input
                                type="date"
                                value={m.due}
                                onChange={(e) => handleMilestoneChange(m.id, 'due', e.target.value)}
                                className="form-control"
                                style={{ padding: '4px 6px', fontSize: '12.5px' }}
                              />
                            </td>
                            <td style={{ padding: '6px', borderBottom: '1px solid #DBEAFE', whiteSpace: 'nowrap' }}>
                              <strong>{formatInr(msAmt(m))}</strong>{' '}
                              <span style={{ color: '#64748B', fontSize: '11.5px' }}>(paid {formatInr(msPaid(m.id))})</span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {/* Consolidated Fee Ledger + Receipts + Upcoming Dues */}
                {mode && (
                  <>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '12px' }}>
                      {/* Left: Consolidated Fee Ledger */}
                      <div style={{ background: '#FFFFFF', border: '1px solid #BFDBFE', borderRadius: '8px', padding: '12px', overflowX: 'auto' }}>
                        <h4 style={{ fontSize: '13.5px', fontWeight: 800, color: '#1E3A8A', margin: '0 0 2px' }}>
                          Consolidated Fee Ledger
                        </h4>
                        <div style={{ fontSize: '11.5px', color: '#64748B', marginBottom: '8px' }}>
                          Academic year {academicYear}
                        </div>
                        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px' }}>
                          <thead>
                            <tr style={{ background: '#EFF6FF', color: '#1E3A8A' }}>
                              <th style={{ textAlign: 'left', padding: '5px', borderBottom: '1px solid #DBEAFE' }}>Date</th>
                              <th style={{ textAlign: 'left', padding: '5px', borderBottom: '1px solid #DBEAFE' }}>Milestone</th>
                              <th style={{ textAlign: 'left', padding: '5px', borderBottom: '1px solid #DBEAFE' }}>Amount</th>
                              <th style={{ textAlign: 'left', padding: '5px', borderBottom: '1px solid #DBEAFE' }}>Method</th>
                              <th style={{ textAlign: 'left', padding: '5px', borderBottom: '1px solid #DBEAFE' }}>Txn ID</th>
                              <th style={{ padding: '5px', borderBottom: '1px solid #DBEAFE' }} />
                            </tr>
                          </thead>
                          <tbody>
                            {payments.length === 0 ? (
                              <tr>
                                <td colSpan={6} style={{ padding: '10px 5px', color: '#64748B' }}>
                                  No payments recorded yet
                                </td>
                              </tr>
                            ) : (
                              payments.map((p) => (
                                <tr key={p.id}>
                                  <td style={{ padding: '5px', borderBottom: '1px solid #DBEAFE', whiteSpace: 'nowrap' }}>{p.date}</td>
                                  <td style={{ padding: '5px', borderBottom: '1px solid #DBEAFE' }}>
                                    {labelOf(p.msId)}
                                    {p.reversalOf && (
                                      <div style={{ fontSize: '10.5px', color: '#64748B' }}>
                                        Reversal of {p.reversalOf}{p.note ? `: ${p.note}` : ''}
                                      </div>
                                    )}
                                  </td>
                                  <td style={{ padding: '5px', borderBottom: '1px solid #DBEAFE', fontWeight: 700, color: p.amount < 0 ? '#DC2626' : '#0F172A', whiteSpace: 'nowrap' }}>
                                    {formatInr(p.amount)}
                                  </td>
                                  <td style={{ padding: '5px', borderBottom: '1px solid #DBEAFE' }}>{p.method}</td>
                                  <td style={{ padding: '5px', borderBottom: '1px solid #DBEAFE' }}>{p.utr || '-'}</td>
                                  <td style={{ padding: '5px', borderBottom: '1px solid #DBEAFE' }}>
                                    {p.reversed ? (
                                      <span style={{ fontSize: '11px', fontWeight: 700, color: '#64748B' }}>Reversed</span>
                                    ) : p.reversalOf ? null : (
                                      <button
                                        type="button"
                                        className="btn btn-sm btn-outline"
                                        style={{ padding: '2px 7px', fontSize: '11px' }}
                                        onClick={() => handleReversePayment(p.id)}
                                      >
                                        Reverse
                                      </button>
                                    )}
                                  </td>
                                </tr>
                              ))
                            )}
                          </tbody>
                        </table>
                      </div>

                      {/* Right: Receipts + Upcoming Dues */}
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                        <div style={{ background: '#FFFFFF', border: '1px solid #BFDBFE', borderRadius: '8px', padding: '12px' }}>
                          <h4 style={{ fontSize: '13.5px', fontWeight: 800, color: '#1E3A8A', margin: '0 0 8px' }}>
                            Fee Receipts &amp; Invoices
                          </h4>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', marginBottom: '8px' }}>
                            <button
                              type="button"
                              className="btn btn-sm btn-primary"
                              style={{ width: '100%', justifyContent: 'center' }}
                              onClick={handleDownloadAllReceipts}
                            >
                              <CrmIcon name="download" size={13} /> Download All Receipts
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm btn-outline"
                              style={{ width: '100%', justifyContent: 'center', borderColor: '#2563EB', color: '#1D4ED8' }}
                              onClick={handleSendAnnualStatement}
                            >
                              <CrmIcon name="whatsapp" size={13} /> Send Annual Statement to Parent
                            </button>
                          </div>
                          {receiptsList.length === 0 ? (
                            <div style={{ fontSize: '12px', color: '#64748B' }}>No receipts yet</div>
                          ) : (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
                              {receiptsList.map((p) => (
                                <div
                                  key={p.id}
                                  style={{
                                    display: 'flex',
                                    justifyContent: 'space-between',
                                    alignItems: 'center',
                                    gap: '6px',
                                    fontSize: '11.5px',
                                    padding: '4px 0',
                                    borderBottom: '1px solid #DBEAFE',
                                  }}
                                >
                                  <span>
                                    {p.receipt} &bull; {formatInr(p.amount)}
                                    {p.reversed ? ' (reversed)' : ''}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => downloadReceipt(p)}
                                    style={{
                                      background: 'none',
                                      border: 'none',
                                      color: '#1D4ED8',
                                      cursor: 'pointer',
                                      fontSize: '11.5px',
                                      textDecoration: 'underline',
                                      padding: 0,
                                    }}
                                  >
                                    Download
                                  </button>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>

                        <div style={{ background: '#FFFFFF', border: '1px solid #BFDBFE', borderRadius: '8px', padding: '12px' }}>
                          <h4 style={{ fontSize: '13.5px', fontWeight: 800, color: '#1E3A8A', margin: '0 0 8px' }}>
                            Upcoming Fees &amp; Due Alerts
                          </h4>
                          {pendingDues.length === 0 ? (
                            <div style={{ fontSize: '12px', fontWeight: 700, color: '#15803D', display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                              <CrmIcon name="check-circle" size={13} color="#15803D" /> All fees paid
                            </div>
                          ) : (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                              {pendingDues.map((m) => {
                                const over = Boolean(m.due && m.due < todayStr());
                                return (
                                  <div
                                    key={m.id}
                                    style={{
                                      display: 'flex',
                                      justifyContent: 'space-between',
                                      alignItems: 'center',
                                      gap: '8px',
                                      fontSize: '12px',
                                      padding: '4px 0',
                                      borderBottom: '1px solid #DBEAFE',
                                    }}
                                  >
                                    <div>
                                      <div style={{ fontWeight: 600 }}>{m.label}</div>
                                      <div style={{ fontSize: '11px', color: '#64748B' }}>
                                        Due: {m.due || '-'} &bull; Balance {formatInr(msAmt(m) - msPaid(m.id))}
                                      </div>
                                    </div>
                                    <span
                                      style={{
                                        fontSize: '11px',
                                        fontWeight: 700,
                                        padding: '2px 8px',
                                        borderRadius: '999px',
                                        background: over ? '#DC2626' : '#EFF6FF',
                                        color: over ? '#FFFFFF' : '#1E3A8A',
                                      }}
                                    >
                                      {over ? 'Overdue' : 'Upcoming'}
                                    </span>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Summary Bar */}
                    <div
                      style={{
                        background: '#FFFFFF',
                        border: '1px solid #93C5FD',
                        borderRadius: '8px',
                        padding: '10px 12px',
                        fontSize: '12.5px',
                        color: '#1E3A8A',
                        display: 'flex',
                        flexWrap: 'wrap',
                        gap: '12px',
                      }}
                    >
                      <span>Fee: <strong>{formatInr(fee)}</strong></span>
                      <span>|</span>
                      <span>Paid: <strong style={{ color: '#15803D' }}>{formatInr(totalPaid)}</strong></span>
                      <span>|</span>
                      <span>Balance: <strong style={{ color: balance > 0 ? '#B45309' : '#15803D' }}>{formatInr(balance)}</strong></span>
                      <span>|</span>
                      <span>Status: <strong>{statusText}</strong></span>
                    </div>

                    {/* Record Payment Card */}
                    <div style={{ background: '#FFFFFF', border: '1px solid #BFDBFE', borderRadius: '8px', padding: '12px' }}>
                      <h4 style={{ fontSize: '13.5px', fontWeight: 800, color: '#1E3A8A', margin: '0 0 2px' }}>
                        Record Payment
                      </h4>
                      <div style={{ fontSize: '11.5px', color: '#64748B', marginBottom: '10px' }}>
                        Choose a milestone, then enter amount, date and payment method
                      </div>

                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '10px' }}>
                        <div>
                          <label className="form-label" style={{ fontSize: '11px', fontWeight: 700, color: '#1E3A8A' }}>
                            Payment Type *
                          </label>
                          <select
                            className="form-control"
                            value={pMsId}
                            onChange={(e) => setPMsId(e.target.value)}
                            style={{ fontSize: '12.5px' }}
                          >
                            {milestones.map((m) => (
                              <option key={m.id} value={m.id}>
                                {m.label}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="form-label" style={{ fontSize: '11px', fontWeight: 700, color: '#1E3A8A' }}>
                            Amount (INR) *
                          </label>
                          <input
                            type="number"
                            min={1}
                            className="form-control"
                            value={pAmt}
                            onChange={(e) => setPAmt(e.target.value)}
                            placeholder={`Max ${formatInr(selectedMsRem)}`}
                            style={{ fontSize: '12.5px' }}
                          />
                        </div>
                        <div>
                          <label className="form-label" style={{ fontSize: '11px', fontWeight: 700, color: '#1E3A8A' }}>
                            Date *
                          </label>
                          <input
                            type="date"
                            className="form-control"
                            value={pDate}
                            onChange={(e) => setPDate(e.target.value)}
                            style={{ fontSize: '12.5px' }}
                          />
                        </div>
                      </div>

                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '10px', marginTop: '10px' }}>
                        <div>
                          <label className="form-label" style={{ fontSize: '11px', fontWeight: 700, color: '#1E3A8A' }}>
                            Payment Method *
                          </label>
                          <select
                            className="form-control"
                            value={pMethod}
                            onChange={(e) => setPMethod(e.target.value)}
                            style={{ fontSize: '12.5px' }}
                          >
                            <option value="UPI / GPay / PhonePe">UPI / GPay / PhonePe</option>
                            <option value="NEFT / RTGS">NEFT / RTGS</option>
                            <option value="Cheque">Cheque</option>
                            <option value="Cash">Cash</option>
                          </select>
                        </div>
                        <div>
                          <label className="form-label" style={{ fontSize: '11px', fontWeight: 700, color: '#1E3A8A' }}>
                            UTR / Transaction Ref
                          </label>
                          <input
                            type="text"
                            className="form-control"
                            value={pUtr}
                            onChange={(e) => setPUtr(e.target.value)}
                            placeholder="e.g. UPI/810422/TXN01"
                            style={{ fontSize: '12.5px' }}
                          />
                        </div>
                        <div>
                          <label className="form-label" style={{ fontSize: '11px', fontWeight: 700, color: '#1E3A8A' }}>
                            Received By
                          </label>
                          <input
                            type="text"
                            className="form-control"
                            value={pBy}
                            onChange={(e) => setPBy(e.target.value)}
                            placeholder="Counsellor or manager name"
                            style={{ fontSize: '12.5px' }}
                          />
                        </div>
                      </div>

                      {pErr && (
                        <div style={{ color: '#DC2626', fontSize: '12px', fontWeight: 600, marginTop: '8px' }}>
                          {pErr}
                        </div>
                      )}

                      <div style={{ marginTop: '10px', display: 'flex', gap: '8px', alignItems: 'center' }}>
                        <button type="button" className="btn btn-sm btn-primary" onClick={handleAddPayment}>
                          <CrmIcon name="plus" size={14} /> Add Payment
                        </button>
                        {selectedMsRem > 0 && (
                          <button
                            type="button"
                            className="btn btn-sm btn-outline"
                            onClick={() => setPAmt(String(selectedMsRem))}
                            style={{ fontSize: '11.5px' }}
                          >
                            Fill Full Due ({formatInr(selectedMsRem)})
                          </button>
                        )}
                      </div>
                    </div>
                  </>
                )}
              </div>
            )}

            {/* Section 3: Feedback */}
            <div style={{ background: '#FFFFFF', border: '1px solid #BFDBFE', borderRadius: '10px', padding: '14px' }}>
              <label className="form-label" style={{ fontSize: '12px', fontWeight: 700, textTransform: 'uppercase', color: '#1E3A8A' }}>
                Post-Tour Parent Feedback &amp; Observations *
              </label>
              <textarea
                rows={3}
                className="form-control"
                required
                placeholder="e.g. Parent liked campus facilities and hostel food, agreed on payment plan..."
                value={feedback}
                onChange={(e) => setFeedback(e.target.value)}
              />
            </div>

            {/* Validation Checklist */}
            {validationErrors.length > 0 && (
              <div
                style={{
                  background: '#EFF6FF',
                  border: '1px solid #BFDBFE',
                  borderRadius: '8px',
                  padding: '8px 12px',
                  fontSize: '12px',
                  color: '#1E3A8A',
                  fontWeight: 500,
                }}
              >
                {validationErrors.map((err, i) => (
                  <div key={i}>&bull; {err}</div>
                ))}
              </div>
            )}
          </div>

          {/* Sticky Footer */}
          <div
            className="modal-footer"
            style={{
              flexShrink: 0,
              borderTop: '1px solid #DBEAFE',
              background: '#FFFFFF',
              padding: '12px 20px',
              display: 'flex',
              justifyContent: 'flex-end',
              gap: '10px',
            }}
          >
            <button type="button" className="btn btn-outline" onClick={onClose}>
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || validationErrors.length > 0}
              className={`btn ${proceed === 'YES' ? 'btn-primary' : 'btn-danger'}`}
            >
              {saving ? 'Saving...' : 'Save Decision & Close Tour'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export default PostTourDecisionModal;
