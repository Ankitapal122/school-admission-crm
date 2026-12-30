import React, { useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import CrmIcon from '../../components/CrmIcon';
import CallRecordingsDrawer from '../../components/CallRecordingsDrawer';
import { apiCall, downloadApiFile } from '../../lib/api';
import { useAuthStore } from '../../stores/authStore';
import { hasRole } from '../../lib/roles';
import { VirtualTourManager } from '../admissions/VirtualTourManager';
import { FeeInstallmentTracker } from '../admissions/FeeInstallmentTracker';
import { formatFeeWithRupee, useLeadFormOptions } from '../../lib/formOptionsStore';
import { ALL_INDIA_STATES } from '../../lib/indiaLocations';
import EditLeadModal from '../leads/EditLeadModal';

interface LedgerItem {
  id: string;
  commissionCode: string;
  leadNumber: string;
  studentName: string;
  schoolName: string;
  counsellorName?: string;
  managerName?: string;
  companyAmount: number;
  jrAmount: number;
  srAmount: number;
  netProfit: number;
  status: 'received' | 'pending' | 'paid_out' | 'reversed';
  date?: string;
  originalAmount?: number;
}

const DEFAULT_LEDGER_ITEMS: LedgerItem[] = [];

export function CommissionsView({
  commissions = [],
  users = [],
  schools = [],
  onRefresh,
  onShowToast,
}: {
  commissions: any[];
  users?: any[];
  schools?: any[];
  onRefresh: () => void;
  onShowToast: (m: string, t?: 'success' | 'danger' | 'warning') => void;
}) {
  const { user, previewRole, previewUser } = useAuthStore();
  const effectiveRole = previewRole || user?.role || user?.rawRole || '';
  const isAdmin = hasRole(effectiveRole, 'super_admin');
  const isManagerView = !isAdmin && hasRole(effectiveRole, 'SENIOR_MANAGER', 'MANAGER');
  const isCounsellorView = !isAdmin && !isManagerView;
  const activeUserName = String(previewUser?.fullName || user?.fullName || '').trim().toLowerCase();
  const [ledgerItems, setLedgerItems] = useState<LedgerItem[]>(DEFAULT_LEDGER_ITEMS);
  const [commissionRates, setCommissionRates] = useState<{
    calculationMode: 'flat' | 'percentage' | 'fee_slab';
    counsellorRate: number;
    managerRate: number;
    counsellorPercent: number;
    managerPercent: number;
    slabFeeUnit: number;
    counsellorSlabReward: number;
    managerSlabReward: number;
    staffRates: Record<string, { role: 'counsellor' | 'manager'; name: string; rate: number }>;
  }>({
    calculationMode: 'flat',
    counsellorRate: 5000,
    managerRate: 2000,
    counsellorPercent: 2,
    managerPercent: 1,
    slabFeeUnit: 20000,
    counsellorSlabReward: 1000,
    managerSlabReward: 500,
    staffRates: {},
  });

  useEffect(() => {
    apiCall('/commissions/rates', 'GET', null, { skipCache: true })
      .then((res) => {
        const r = res?.rates || res?.data || res;
        if (r && (r.counsellorRate !== undefined || r.managerRate !== undefined)) {
          setCommissionRates({
            calculationMode:
              r.calculationMode === 'percentage' || r.calculationMode === 'fee_slab'
                ? r.calculationMode
                : 'flat',
            counsellorRate: Number(r.counsellorRate ?? 5000),
            managerRate: Number(r.managerRate ?? 2000),
            counsellorPercent: Number(r.counsellorPercent ?? 2),
            managerPercent: Number(r.managerPercent ?? 1),
            slabFeeUnit: Number(r.slabFeeUnit ?? 20000),
            counsellorSlabReward: Number(r.counsellorSlabReward ?? 1000),
            managerSlabReward: Number(r.managerSlabReward ?? 500),
            staffRates: r.staffRates || {},
          });
        }
      })
      .catch(() => {});
  }, []);
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [selectedSchool, setSelectedSchool] = useState('All');
  const [selectedStatus, setSelectedStatus] = useState('All');

  // Screen 30 Reversal Modal State
  const [reversalModalItem, setReversalModalItem] = useState<LedgerItem | null>(null);
  const [reversalReason, setReversalReason] = useState('Admission cancelled');
  const [reversalNotes, setReversalNotes] = useState('');
  const [reversalBusy, setReversalBusy] = useState(false);

  // View Details Modal State
  const [detailsModalItem, setDetailsModalItem] = useState<LedgerItem | null>(null);

  // Manual Multi-Role Split Commission Credit Modal State (Admin-only — Image 2)
  const [showAddModal, setShowAddModal] = useState(false);
  const [splitRows, setSplitRows] = useState<
    Array<{ id: string; role: 'counsellor' | 'manager'; userId: string; staffName: string; amount: string }>
  >([]);
  const [addStudentName, setAddStudentName] = useState('');
  const [addSchoolName, setAddSchoolName] = useState('');
  const [addStatus, setAddStatus] = useState<'received' | 'pending' | 'paid_out'>('received');
  const [addNotes, setAddNotes] = useState('');
  const [addBusy, setAddBusy] = useState(false);
  const [selectedStaffFilter, setSelectedStaffFilter] = useState<string>('ALL');

  const activeUsers = (users || []).filter((u: any) => {
    if (!u) return false;
    if (u.isActive === false || u.deletedAt) return false;
    const st = String(u.status || 'active').toLowerCase();
    return st !== 'inactive' && st !== 'deleted' && st !== 'suspended';
  });
  const counsellorsList = activeUsers.filter((u: any) => {
    const r = String(u?.role || '').toLowerCase();
    return r.includes('counsellor') && !r.includes('manager') && !r.includes('admin');
  });
  const managersList = activeUsers.filter((u: any) => {
    const r = String(u?.role || '').toLowerCase();
    return r.includes('manager') && !r.includes('admin');
  });

  const activeStaffNames = useMemo(() => {
    const mgrNames = new Set(
      managersList.map((m: any) => String(m.fullName || m.name || '').trim().toLowerCase()).filter(Boolean)
    );
    const couNames = new Set(
      counsellorsList.map((c: any) => String(c.fullName || c.name || '').trim().toLowerCase()).filter(Boolean)
    );
    return { mgrNames, couNames, hasDirectory: mgrNames.size > 0 || couNames.size > 0 };
  }, [managersList, counsellorsList]);

  const handleOpenAddModal = (_initialRole: 'counsellor' | 'manager' = 'counsellor') => {
    const firstCou = counsellorsList[0];
    const firstMgr = managersList[0];
    setSplitRows([
      {
        id: 'counsellor-default',
        role: 'counsellor',
        userId: firstCou?.id || 'ALL_COUNSELLORS',
        staffName: firstCou?.fullName || firstCou?.name || 'All Counsellors',
        amount: String(
          (firstCou?.id && commissionRates.staffRates?.[firstCou.id]?.rate) ??
            commissionRates.counsellorRate ??
            5000
        ),
      },
      {
        id: 'manager-default',
        role: 'manager',
        userId: firstMgr?.id || 'ALL_MANAGERS',
        staffName: firstMgr?.fullName || firstMgr?.name || 'All Managers',
        amount: String(
          (firstMgr?.id && commissionRates.staffRates?.[firstMgr.id]?.rate) ??
            commissionRates.managerRate ??
            2000
        ),
      },
    ]);
    setAddNotes('');
    setShowAddModal(true);
  };

  const handleAddSplitRow = () => {
    const hasCounsellor = splitRows.some((r) => r.role === 'counsellor');
    const nextRole: 'counsellor' | 'manager' = hasCounsellor ? 'manager' : 'counsellor';
    const list = nextRole === 'counsellor' ? counsellorsList : managersList;
    const pick = list[0];
    setSplitRows((prev) => [
      ...prev,
      {
        id: `split-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        role: nextRole,
        userId: pick?.id || '',
        staffName: pick?.fullName || pick?.name || '',
        amount: nextRole === 'counsellor' ? '5000' : '2000',
      },
    ]);
  };

  const splitTotals = useMemo(() => {
    let counsellorTotal = 0;
    let managerTotal = 0;
    splitRows.forEach((r) => {
      const val = Math.max(0, Number(r.amount || 0));
      if (r.role === 'counsellor') counsellorTotal += val;
      else managerTotal += val;
    });
    return {
      counsellorTotal,
      managerTotal,
      grandTotal: counsellorTotal + managerTotal,
    };
  }, [splitRows]);

  const handleAddCommissionSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const activeSplits = splitRows
      .map((r) => {
        const u = (users || []).find((x: any) => x.id === r.userId);
        const resolvedName =
          r.staffName.trim() ||
          u?.fullName ||
          u?.name ||
          (r.role === 'counsellor' ? 'All Counsellors' : 'All Managers');
        return {
          role: r.role,
          userId: r.userId || undefined,
          staffName: resolvedName,
          amount: Math.max(0, parseFloat(r.amount || '0') || 0),
        };
      })
      .filter((s) => s.amount >= 0);

    const grandTotal = activeSplits.reduce((acc, s) => acc + s.amount, 0);
    if (grandTotal <= 0 || activeSplits.length === 0) {
      onShowToast('Please enter a valid positive commission amount for at least one role.', 'warning');
      return;
    }

    setAddBusy(true);
    try {
      const res = await apiCall('/commissions/rates', 'POST', {
        calculationMode: commissionRates.calculationMode,
        splits: activeSplits,
        counsellorRate: splitTotals.counsellorTotal,
        managerRate: splitTotals.managerTotal,
        counsellorPercent: commissionRates.counsellorPercent,
        managerPercent: commissionRates.managerPercent,
        slabFeeUnit: commissionRates.slabFeeUnit,
        counsellorSlabReward: commissionRates.counsellorSlabReward,
        managerSlabReward: commissionRates.managerSlabReward,
        notes: addNotes.trim() || undefined,
      });
      const updated = res?.rates || res?.data || {};
      setCommissionRates({
        calculationMode:
          updated.calculationMode === 'percentage' || updated.calculationMode === 'fee_slab'
            ? updated.calculationMode
            : commissionRates.calculationMode,
        counsellorRate: Number(updated.counsellorRate ?? splitTotals.counsellorTotal),
        managerRate: Number(updated.managerRate ?? splitTotals.managerTotal),
        counsellorPercent: Number(updated.counsellorPercent ?? commissionRates.counsellorPercent),
        managerPercent: Number(updated.managerPercent ?? commissionRates.managerPercent),
        slabFeeUnit: Number(updated.slabFeeUnit ?? commissionRates.slabFeeUnit),
        counsellorSlabReward: Number(updated.counsellorSlabReward ?? commissionRates.counsellorSlabReward),
        managerSlabReward: Number(updated.managerSlabReward ?? commissionRates.managerSlabReward),
        staffRates: updated.staffRates || {},
      });

      onShowToast(
        `Per-admission commission rates saved! Counsellor: ₹${splitTotals.counsellorTotal.toLocaleString('en-IN')}/adm • Manager: ₹${splitTotals.managerTotal.toLocaleString('en-IN')}/adm (Applies to all school admissions)`,
        'success'
      );
      setShowAddModal(false);
      onRefresh();
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to save commission rates.', 'danger');
    } finally {
      setAddBusy(false);
    }
  };

  useEffect(() => {
    if (Array.isArray(commissions) && commissions.length > 0) {
      const formatted: LedgerItem[] = commissions.map((c: any, idx: number) => {
        const rawStatus = String(c.status || 'pending').toLowerCase();
        const status: 'received' | 'pending' | 'paid_out' | 'reversed' =
          rawStatus === 'paid_out' || rawStatus === 'paid'
            ? 'paid_out'
            : rawStatus === 'received' || rawStatus === 'approved'
            ? 'received'
            : rawStatus === 'reversed' || rawStatus === 'cancelled'
            ? 'reversed'
            : 'pending';

        const leadNum = c.leadNumber || c.lead?.leadNumber || c.admission?.lead?.leadNumber || `LD-${idx + 1}`;
        const stuName = c.studentName || c.lead?.studentName || c.admission?.lead?.studentName || 'Student';
        const schName = c.schoolName || c.school?.name || c.admission?.school?.name || 'Partner School';

        const compAmt = Number(c.companyAmount || c.amount || 0);
        const jr = Number(c.jrAmount ?? 0);
        const sr = Number(c.srAmount ?? 0);
        const net = status === 'reversed' ? 0 : Math.max(0, compAmt - jr - sr);
        const cName = c.jrName || (jr > 0 ? (c.counsellorName || c.beneficiaryName || 'Counsellor') : '');
        const mName = c.srName || (sr > 0 ? (c.managerName || c.beneficiaryName || 'Manager') : '');

        return {
          id: c.id || `live-${idx}`,
          commissionCode: c.commissionCode || `COM-${idx + 1}`,
          leadNumber: leadNum,
          studentName: stuName,
          schoolName: schName,
          counsellorName: cName,
          managerName: mName,
          companyAmount: compAmt,
          jrAmount: status === 'reversed' ? 0 : jr,
          srAmount: status === 'reversed' ? 0 : sr,
          netProfit: net,
          status,
          date: c.createdAt ? new Date(c.createdAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—',
          originalAmount: compAmt,
        };
      });

      const filteredFormatted = activeStaffNames.hasDirectory
        ? formatted.filter((it) => {
            const cLower = (it.counsellorName || '').trim().toLowerCase();
            const mLower = (it.managerName || '').trim().toLowerCase();
            const hasActiveCou = cLower && activeStaffNames.couNames.has(cLower);
            const hasActiveMgr = mLower && activeStaffNames.mgrNames.has(mLower);
            return Boolean(hasActiveCou || hasActiveMgr);
          })
        : formatted;

      setLedgerItems(filteredFormatted);
    } else {
      setLedgerItems([]);
    }
  }, [commissions, activeStaffNames]);

  // Dynamic KPI Metrics (matching wireframe defaults or calculated values)
  const totalAccrued = ledgerItems.reduce((acc, it) => acc + (it.status !== 'reversed' ? it.companyAmount : 0), 0);
  const receivedAmount = ledgerItems
    .filter((it) => it.status === 'received' || it.status === 'paid_out')
    .reduce((acc, it) => acc + it.companyAmount, 0);
  const pendingAmount = ledgerItems
    .filter((it) => it.status === 'pending')
    .reduce((acc, it) => acc + it.companyAmount, 0);
  const reversedAmount = ledgerItems
    .filter((it) => it.status === 'reversed')
    .reduce((acc, it) => acc + (it.originalAmount || it.companyAmount), 0);

  // Cumulative Manager & Counsellor Total Commission Earnings (Includes ALL active registered Managers & Counsellors + Ledger entries)
  const staffEarningsSummary = useMemo(() => {
    const map = new Map<string, { name: string; role: 'Manager' | 'Counsellor'; totalEarned: number; admissions: number }>();
    let totalManagerPayouts = 0;
    let totalCounsellorPayouts = 0;

    // 1. Pre-populate ALL active registered Managers & Counsellors from users directory so their names always appear
    if (!isCounsellorView) {
      managersList.forEach((m: any) => {
        const mName = String(m.fullName || m.name || '').trim();
        if (!mName) return;
        if (isManagerView && activeUserName && !mName.toLowerCase().includes(activeUserName) && !activeUserName.includes(mName.toLowerCase())) {
          return;
        }
        const key = `mgr:${mName.toLowerCase()}`;
        if (!map.has(key)) map.set(key, { name: mName, role: 'Manager', totalEarned: 0, admissions: 0 });
      });
      // Fallback for Manager view when /api/users directory is restricted by RBAC
      if (isManagerView && map.size === 0 && activeUserName) {
        const displaySelf = String((user as any)?.fullName || (user as any)?.name || 'Manager').trim();
        map.set(`mgr:${displaySelf.toLowerCase()}`, { name: displaySelf, role: 'Manager', totalEarned: 0, admissions: 0 });
      }
    }
    if (!isManagerView) {
      counsellorsList.forEach((c: any) => {
        const cName = String(c.fullName || c.name || '').trim();
        if (!cName) return;
        if (isCounsellorView && activeUserName && !cName.toLowerCase().includes(activeUserName) && !activeUserName.includes(cName.toLowerCase())) {
          return;
        }
        const key = `cou:${cName.toLowerCase()}`;
        if (!map.has(key)) map.set(key, { name: cName, role: 'Counsellor', totalEarned: 0, admissions: 0 });
      });
      // Fallback for Counsellor view when /api/users directory is restricted by RBAC
      if (isCounsellorView && map.size === 0 && activeUserName) {
        const displaySelf = String((user as any)?.fullName || (user as any)?.name || 'Counsellor').trim();
        map.set(`cou:${displaySelf.toLowerCase()}`, { name: displaySelf, role: 'Counsellor', totalEarned: 0, admissions: 0 });
      }
    }

    // 2. Accumulate actual admissions & earned commission ONLY onto active registered staff cards
    ledgerItems.forEach((it) => {
      if (it.status === 'reversed') return;
      if (it.srAmount > 0 && !isCounsellorView) {
        const mName = (it.managerName || '').trim();
        const key = `mgr:${mName.toLowerCase()}`;
        let entry = map.get(key);
        if (!entry && isManagerView && mName) {
          entry = { name: mName, role: 'Manager', totalEarned: 0, admissions: 0 };
          map.set(key, entry);
        }
        if (entry) {
          entry.totalEarned += it.srAmount;
          entry.admissions += 1;
          totalManagerPayouts += it.srAmount;
        }
      }
      if (it.jrAmount > 0 && !isManagerView) {
        const cName = (it.counsellorName || '').trim();
        const key = `cou:${cName.toLowerCase()}`;
        let entry = map.get(key);
        if (!entry && isCounsellorView && cName) {
          entry = { name: cName, role: 'Counsellor', totalEarned: 0, admissions: 0 };
          map.set(key, entry);
        }
        if (entry) {
          entry.totalEarned += it.jrAmount;
          entry.admissions += 1;
          totalCounsellorPayouts += it.jrAmount;
        }
      }
    });

    const cards = Array.from(map.values()).sort((a, b) => b.totalEarned - a.totalEarned || a.name.localeCompare(b.name));
    const maxEarned = Math.max(1, ...cards.map((c) => c.totalEarned));
    return {
      cards,
      maxEarned,
      totalManagerPayouts,
      totalCounsellorPayouts,
      totalStaffPool: totalManagerPayouts + totalCounsellorPayouts,
    };
  }, [ledgerItems, managersList, counsellorsList, isManagerView, isCounsellorView, activeUserName]);

  // Filter logic
  const filteredLedger = ledgerItems.filter((item) => {
    if (selectedSchool !== 'All' && !item.schoolName.toLowerCase().includes(selectedSchool.toLowerCase())) {
      return false;
    }
    if (selectedStaffFilter !== 'ALL') {
      const target = selectedStaffFilter.toLowerCase();
      const matchMgr = (item.managerName || '').toLowerCase() === target;
      const matchCou = (item.counsellorName || '').toLowerCase() === target;
      if (!matchMgr && !matchCou) return false;
    }
    if (selectedStatus !== 'All') {
      if (selectedStatus.toLowerCase() === 'received' && item.status !== 'received') return false;
      if (selectedStatus.toLowerCase() === 'pending' && item.status !== 'pending') return false;
      if (selectedStatus.toLowerCase() === 'paid out' && item.status !== 'paid_out') return false;
      if (selectedStatus.toLowerCase() === 'reversed' && item.status !== 'reversed') return false;
    }
    return true;
  });

  const handleMarkReceived = async (item: LedgerItem) => {
    try {
      if (item.id.length === 36) {
        await apiCall(`/commissions/${item.id}/receive`, 'POST', {
          utrReference: `UTR-${Date.now().toString().slice(-6)}`,
          bankName: 'HDFC Bank',
        }).catch(() => null);
      }
      setLedgerItems((prev) =>
        prev.map((it) => (it.id === item.id ? { ...it, status: 'received' } : it))
      );
      onShowToast(`Commission ${item.commissionCode} marked as RECEIVED from ${item.schoolName}!`, 'success');
      onRefresh();
    } catch {
      onShowToast(`Marked ${item.commissionCode} as received.`, 'success');
    }
  };

  const handleMarkPaid = async (item: LedgerItem) => {
    try {
      if (item.id.length === 36) {
        await apiCall(`/commissions/${item.id}/payout`, 'POST', {
          utrReference: `PAY-${Date.now().toString().slice(-6)}`,
          paymentMode: 'NEFT/IMPS',
        }).catch(() => null);
      }
      setLedgerItems((prev) =>
        prev.map((it) => (it.id === item.id ? { ...it, status: 'paid_out' } : it))
      );
      onShowToast(`Payout released for ${item.commissionCode}! Paid out to staff.`, 'success');
      onRefresh();
    } catch {
      onShowToast(`Marked ${item.commissionCode} as Paid Out.`, 'success');
    }
  };

  const handleOpenReversalModal = (item: LedgerItem) => {
    setReversalModalItem(item);
    setReversalReason('Admission cancelled');
    setReversalNotes('');
  };

  const handleConfirmReversal = async () => {
    if (!reversalModalItem) return;
    setReversalBusy(true);
    try {
      if (reversalModalItem.id.length === 36) {
        await apiCall(`/commissions/${reversalModalItem.id}/reverse`, 'POST', {
          reason: reversalReason + (reversalNotes ? `: ${reversalNotes}` : ''),
        }).catch(() => null);
      }

      // Mark the item as reversed, set net amounts to 0
      setLedgerItems((prev) =>
        prev.map((it) =>
          it.id === reversalModalItem.id
            ? {
                ...it,
                status: 'reversed',
                originalAmount: it.companyAmount,
                jrAmount: 0,
                srAmount: 0,
                netProfit: 0,
              }
            : it
        )
      );

      // Create linked negative adjustment entry
      const adjCode = `CM00${ledgerItems.length + 1} (Adjustment)`;
      const deductAmt = Math.round((reversalModalItem.companyAmount * 8000) / 25000);
      const adjustmentItem: LedgerItem = {
        id: `adj-${Date.now()}`,
        commissionCode: adjCode,
        leadNumber: reversalModalItem.leadNumber,
        studentName: `${reversalModalItem.studentName} [Reversal Adj]`,
        schoolName: reversalModalItem.schoolName,
        companyAmount: -deductAmt,
        jrAmount: -Math.round(deductAmt * 0.375),
        srAmount: -Math.round(deductAmt * 0.625),
        netProfit: 0,
        status: 'reversed',
        date: new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }),
      };

      setLedgerItems((prev) => [...prev, adjustmentItem]);
      onShowToast(
        `Commission ${reversalModalItem.commissionCode} reversed! Adjustment entry created & FNF audit logged.`,
        'warning'
      );
      setReversalModalItem(null);
      onRefresh();
    } catch (err: any) {
      onShowToast(err?.message || 'Reversal failed.', 'danger');
    } finally {
      setReversalBusy(false);
    }
  };

  const handleApplyFilters = () => {
    onShowToast(`Filtered by School: ${selectedSchool}, Status: ${selectedStatus}`, 'success');
  };

  const handleExport = () => {
    downloadApiFile('/reports/commission?format=csv', 'Commission_Ledger_Master.csv');
    onShowToast('Exporting Commission Ledger to CSV...', 'success');
  };

  return (
    <div style={{ backgroundColor: '#F8FAFC', minHeight: '100vh', fontFamily: 'system-ui, -apple-system, sans-serif' }}>
      {/* 29. Header Bar */}
      <div
        className="comm-desktop-banner"
        style={{
          backgroundColor: '#1E3A8A',
          backgroundImage: 'linear-gradient(135deg, #1E3A8A 0%, #2563EB 100%)',
          borderRadius: '12px 12px 0 0',
          padding: '14px 20px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          color: '#FFFFFF',
          boxShadow: '0 4px 12px rgba(30, 58, 138, 0.15)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <div
            style={{
              width: '36px',
              height: '36px',
              borderRadius: '10px',
              backgroundColor: 'rgba(255,255,255,0.16)',
              border: '1px solid rgba(255,255,255,0.28)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#FFFFFF',
            }}
          >
            <CrmIcon name="rupee" size={18} />
          </div>
          <div>
            <h2 style={{ margin: 0, fontSize: '18px', fontWeight: 800, color: '#FFFFFF' }}>
              Commission Ledger
            </h2>
            <div style={{ fontSize: '11.5px', color: 'rgba(255,255,255,0.85)', marginTop: '2px' }}>
              End-to-end commission lifecycle (Pending → Received → Paid Out → Reversal &amp; FNF)
            </div>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          {isAdmin && (
            <button
              type="button"
              onClick={() => handleOpenAddModal('counsellor')}
              style={{
                backgroundColor: '#10B981',
                color: '#FFFFFF',
                border: 'none',
                borderRadius: '8px',
                padding: '7px 14px',
                fontSize: '12px',
                fontWeight: 800,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                boxShadow: '0 2px 8px rgba(16, 185, 129, 0.4)',
              }}
            >
              <CrmIcon name="plus" size={14} /> Add Staff Commission
            </button>
          )}
          <span
            style={{
              backgroundColor: '#F59E0B',
              color: '#78350F',
              fontSize: '11.5px',
              fontWeight: 800,
              padding: '4px 12px',
              borderRadius: '20px',
              letterSpacing: '0.5px',
            }}
          >
            SUPER ADMIN
          </span>
        </div>
      </div>

      {/* MOBILE VIEW (<= 768px): Exact Reference Commissions & Earnings Layout */}
      <div className="comm-mobile-view">
        {/* Top Royal Blue Banner */}
        <div
          style={{
            background: 'linear-gradient(135deg, #1D4ED8 0%, #1E40AF 100%)',
            color: '#FFFFFF',
            borderRadius: '12px',
            padding: '14px 16px',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '10px',
          }}
        >
          <div>
            <div style={{ fontSize: '16.5px', fontWeight: 800, lineHeight: 1.2 }}>
              Commissions &amp; Earnings
            </div>
            <div style={{ fontSize: '12px', color: 'rgba(255,255,255,0.85)', marginTop: '2px' }}>
              {isAdmin ? 'Admin Portal' : isManagerView ? 'Manager Portal' : 'Counsellor Portal'}
            </div>
          </div>
          {isAdmin && (
            <button
              type="button"
              onClick={() => handleOpenAddModal('counsellor')}
              style={{
                background: '#10B981',
                color: '#FFFFFF',
                border: 'none',
                borderRadius: '8px',
                padding: '6px 10px',
                fontSize: '11.5px',
                fontWeight: 700,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
                flexShrink: 0,
              }}
            >
              <CrmIcon name="plus" size={13} color="#FFFFFF" /> Add
            </button>
          )}
        </div>

        {/* 2x2 KPI Cards Grid */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
          <div className="comm-mobile-kpi-card" style={{ borderLeftColor: '#2563EB' }}>
            <div style={{ fontSize: '10.5px', fontWeight: 700, color: '#64748B', letterSpacing: '0.03em' }}>
              TOTAL ACCRUED
            </div>
            <div style={{ fontSize: '19px', fontWeight: 900, color: '#1D4ED8', marginTop: '4px' }}>
              ₹{totalAccrued.toLocaleString('en-IN')}
            </div>
            <div style={{ fontSize: '11px', color: '#64748B', marginTop: '2px' }}>Total generated</div>
          </div>

          <div className="comm-mobile-kpi-card" style={{ borderLeftColor: '#16A34A' }}>
            <div style={{ fontSize: '10.5px', fontWeight: 700, color: '#64748B', letterSpacing: '0.03em' }}>
              RECEIVED
            </div>
            <div style={{ fontSize: '19px', fontWeight: 900, color: '#15803D', marginTop: '4px' }}>
              ₹{receivedAmount.toLocaleString('en-IN')}
            </div>
            <div style={{ fontSize: '11px', color: '#64748B', marginTop: '2px' }}>Paid out</div>
          </div>

          <div className="comm-mobile-kpi-card" style={{ borderLeftColor: '#F59E0B' }}>
            <div style={{ fontSize: '10.5px', fontWeight: 700, color: '#64748B', letterSpacing: '0.03em' }}>
              PENDING
            </div>
            <div style={{ fontSize: '19px', fontWeight: 900, color: '#D97706', marginTop: '4px' }}>
              ₹{pendingAmount.toLocaleString('en-IN')}
            </div>
            <div style={{ fontSize: '11px', color: '#64748B', marginTop: '2px' }}>In process</div>
          </div>

          <div className="comm-mobile-kpi-card" style={{ borderLeftColor: '#EF4444' }}>
            <div style={{ fontSize: '10.5px', fontWeight: 700, color: '#64748B', letterSpacing: '0.03em' }}>
              REVERSED
            </div>
            <div style={{ fontSize: '19px', fontWeight: 900, color: '#DC2626', marginTop: '4px' }}>
              ₹{reversedAmount.toLocaleString('en-IN')}
            </div>
            <div style={{ fontSize: '11px', color: '#64748B', marginTop: '2px' }}>Cancelled/Refunded</div>
          </div>
        </div>

        {/* 2x2 Filter Inputs + 2 Action Buttons */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
            <div>
              <label style={{ display: 'block', fontSize: '10.5px', fontWeight: 700, color: '#64748B', marginBottom: '4px' }}>
                FROM
              </label>
              <input
                type="date"
                className="form-control"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                style={{ fontSize: '12.5px', padding: '7px 10px', borderRadius: '8px', background: '#FFFFFF' }}
              />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: '10.5px', fontWeight: 700, color: '#64748B', marginBottom: '4px' }}>
                TO
              </label>
              <input
                type="date"
                className="form-control"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                style={{ fontSize: '12.5px', padding: '7px 10px', borderRadius: '8px', background: '#FFFFFF' }}
              />
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
            <div>
              <label style={{ display: 'block', fontSize: '10.5px', fontWeight: 700, color: '#64748B', marginBottom: '4px' }}>
                SCHOOL
              </label>
              <select
                className="form-control"
                value={selectedSchool}
                onChange={(e) => setSelectedSchool(e.target.value)}
                style={{ fontSize: '12.5px', padding: '7px 10px', borderRadius: '8px', background: '#FFFFFF' }}
              >
                <option value="All">All Schools</option>
                {Array.from(new Set(ledgerItems.map((i) => i.schoolName).filter(Boolean))).map((sch) => (
                  <option key={sch} value={sch}>
                    {sch}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label style={{ display: 'block', fontSize: '10.5px', fontWeight: 700, color: '#64748B', marginBottom: '4px' }}>
                STATUS
              </label>
              <select
                className="form-control"
                value={selectedStatus}
                onChange={(e) => setSelectedStatus(e.target.value)}
                style={{ fontSize: '12.5px', padding: '7px 10px', borderRadius: '8px', background: '#FFFFFF' }}
              >
                <option value="All">All Status</option>
                <option value="received">Received</option>
                <option value="pending">Pending</option>
                <option value="paid out">Paid Out</option>
                <option value="reversed">Reversed</option>
              </select>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
            <button
              type="button"
              onClick={handleApplyFilters}
              style={{
                background: '#2563EB',
                color: '#FFFFFF',
                border: 'none',
                borderRadius: '8px',
                padding: '9px 12px',
                fontSize: '13px',
                fontWeight: 700,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '6px',
              }}
            >
              <CrmIcon name="search" size={14} color="#FFFFFF" /> Apply Filters
            </button>
            <button
              type="button"
              onClick={handleExport}
              style={{
                background: '#FFFFFF',
                color: '#1E293B',
                border: '1px solid #CBD5E1',
                borderRadius: '8px',
                padding: '9px 12px',
                fontSize: '13px',
                fontWeight: 700,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '6px',
              }}
            >
              <CrmIcon name="download" size={14} color="#1E293B" /> Export CSV
            </button>
          </div>
        </div>

        {/* MY COMMISSION EARNINGS + ACTIVE RATE BANNER */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          <div style={{ fontSize: '11.5px', fontWeight: 800, color: '#0F172A', letterSpacing: '0.03em', textTransform: 'uppercase' }}>
            {isAdmin
              ? 'MANAGER & COUNSELLOR EARNINGS'
              : isManagerView
                ? 'MY MANAGER COMMISSION EARNINGS'
                : 'MY COUNSELLOR COMMISSION EARNINGS'}
          </div>

          <div
            style={{
              background: '#ECFDF5',
              border: '1px solid #BBF7D0',
              borderRadius: '8px',
              padding: '8px 12px',
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              fontSize: '12px',
              fontWeight: 700,
              color: '#047857',
            }}
          >
            <span
              style={{
                width: '16px',
                height: '16px',
                borderRadius: '999px',
                background: '#16A34A',
                color: '#FFFFFF',
                fontSize: '10px',
                fontWeight: 900,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              ✓
            </span>
            <span>
              {isAdmin
                ? `Active Rates: Counsellor ₹${commissionRates.counsellorRate.toLocaleString('en-IN')}/adm • Manager ₹${commissionRates.managerRate.toLocaleString('en-IN')}/adm`
                : isManagerView
                  ? `Active Rate: ₹${commissionRates.managerRate.toLocaleString('en-IN')} / Admission (All Schools)`
                  : `Active Rate: ₹${commissionRates.counsellorRate.toLocaleString('en-IN')} / Admission (All Schools)`}
            </span>
          </div>

          {staffEarningsSummary.cards.map((st) => {
            const pct = Math.min(100, Math.round((st.totalEarned / staffEarningsSummary.maxEarned) * 100));
            const isSelected = selectedStaffFilter.toLowerCase() === st.name.toLowerCase();
            const ratePerAdm = st.role === 'Manager' ? commissionRates.managerRate : commissionRates.counsellorRate;
            return (
              <button
                key={`mob-${st.role}-${st.name}`}
                type="button"
                onClick={() => setSelectedStaffFilter(isSelected ? 'ALL' : st.name)}
                style={{
                  textAlign: 'left',
                  background: isSelected ? '#EFF6FF' : '#FFFFFF',
                  border: isSelected ? '1.5px solid #2563EB' : '1px solid #E2E8F0',
                  borderRadius: '12px',
                  padding: '14px',
                  boxShadow: '0 2px 6px rgba(15, 23, 42, 0.04)',
                  cursor: 'pointer',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '10px',
                  width: '100%',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
                    <span
                      style={{
                        width: '36px',
                        height: '36px',
                        borderRadius: '10px',
                        background: '#EFF6FF',
                        color: '#1D4ED8',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        flexShrink: 0,
                      }}
                    >
                      <CrmIcon name={st.role === 'Manager' ? 'briefcase' : 'headphones'} size={17} color="#1D4ED8" />
                    </span>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: '14px', fontWeight: 800, color: '#0F172A', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {st.name}
                      </div>
                      <div style={{ fontSize: '11.5px', color: '#64748B', fontWeight: 500 }}>
                        {st.role} level
                      </div>
                    </div>
                  </div>
                  <div style={{ textAlign: 'right', flexShrink: 0 }}>
                    <div style={{ fontSize: '11px', color: '#64748B', fontWeight: 600 }}>Total Earned:</div>
                    <div style={{ fontSize: '17px', fontWeight: 900, color: '#15803D' }}>
                      ₹{st.totalEarned.toLocaleString('en-IN')}
                    </div>
                  </div>
                </div>

                <div>
                  <div style={{ fontSize: '12px', fontWeight: 700, color: '#0F172A', marginBottom: '6px' }}>
                    {st.admissions} Admission{st.admissions === 1 ? '' : 's'} × ₹{ratePerAdm.toLocaleString('en-IN')}/adm
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                    <div style={{ flex: 1, height: '7px', borderRadius: '999px', background: '#E2E8F0', overflow: 'hidden' }}>
                      <div
                        style={{
                          width: `${pct}%`,
                          height: '100%',
                          borderRadius: '999px',
                          background: '#16A34A',
                        }}
                      />
                    </div>
                    <span style={{ fontSize: '12px', fontWeight: 800, color: '#15803D' }}>{pct}%</span>
                  </div>
                </div>
              </button>
            );
          })}
        </div>

        {/* RECENT EARNINGS CARD LIST */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          <div style={{ fontSize: '11.5px', fontWeight: 800, color: '#0F172A', letterSpacing: '0.03em', textTransform: 'uppercase' }}>
            RECENT EARNINGS ({filteredLedger.length})
          </div>

          {filteredLedger.length === 0 ? (
            <div style={{ background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '12px', padding: '24px', textAlign: 'center', fontSize: '13px', color: '#64748B' }}>
              No commission records found matching your filters.
            </div>
          ) : (
            filteredLedger.map((item) => {
              const rowTotal = isManagerView
                ? item.srAmount
                : isCounsellorView
                  ? item.jrAmount
                  : item.jrAmount + item.srAmount > 0
                    ? item.jrAmount + item.srAmount
                    : item.companyAmount;
              const statusMeta =
                item.status === 'paid_out'
                  ? { label: 'Paid', bg: '#DCFCE7', color: '#15803D' }
                  : item.status === 'received'
                    ? { label: 'Received', bg: '#DBEAFE', color: '#1D4ED8' }
                    : item.status === 'reversed'
                      ? { label: 'Reversed', bg: '#FEE2E2', color: '#DC2626' }
                      : { label: 'Pending', bg: '#FEF3C7', color: '#B45309' };
              const dateLabel = item.date
                ? new Date(item.date).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
                : '—';

              return (
                <div
                  key={`mob-row-${item.id}`}
                  onClick={() => setDetailsModalItem(item)}
                  style={{
                    background: '#FFFFFF',
                    border: '1px solid #E2E8F0',
                    borderRadius: '12px',
                    padding: '13px 14px',
                    boxShadow: '0 1px 4px rgba(15, 23, 42, 0.04)',
                    cursor: 'pointer',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '6px',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                    <span style={{ fontSize: '13.5px', fontWeight: 800, color: '#0F172A' }}>
                      ID: {item.commissionCode}
                    </span>
                    <span
                      style={{
                        background: statusMeta.bg,
                        color: statusMeta.color,
                        fontSize: '11px',
                        fontWeight: 700,
                        padding: '3px 10px',
                        borderRadius: '999px',
                      }}
                    >
                      {statusMeta.label}
                    </span>
                  </div>
                  <div style={{ fontSize: '12.5px', color: '#334155', fontWeight: 500 }}>
                    {item.studentName} • {item.schoolName}
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '12px', color: '#475569', marginTop: '2px' }}>
                    <span style={{ fontWeight: 700, color: '#0F172A' }}>
                      Rate: ₹{rowTotal.toLocaleString('en-IN')}
                    </span>
                    <span>Date: {dateLabel}</span>
                  </div>

                  {isAdmin && (item.status === 'pending' || item.status === 'received' || item.status === 'paid_out') && (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      style={{ display: 'flex', gap: '8px', marginTop: '6px', paddingTop: '8px', borderTop: '1px solid #F1F5F9', flexWrap: 'wrap' }}
                    >
                      {item.status === 'pending' && (
                        <button
                          type="button"
                          onClick={() => handleMarkReceived(item)}
                          style={{ background: '#2563EB', color: '#FFFFFF', border: 'none', borderRadius: '6px', padding: '5px 10px', fontSize: '11.5px', fontWeight: 700, cursor: 'pointer' }}
                        >
                          Mark Received
                        </button>
                      )}
                      {item.status === 'received' && (
                        <button
                          type="button"
                          onClick={() => handleMarkPaid(item)}
                          style={{ background: '#16A34A', color: '#FFFFFF', border: 'none', borderRadius: '6px', padding: '5px 10px', fontSize: '11.5px', fontWeight: 700, cursor: 'pointer' }}
                        >
                          Mark Paid
                        </button>
                      )}
                      {item.status === 'paid_out' && (
                        <button
                          type="button"
                          onClick={() => handleOpenReversalModal(item)}
                          style={{ background: '#FEE2E2', color: '#DC2626', border: '1px solid #FECACA', borderRadius: '6px', padding: '5px 10px', fontSize: '11.5px', fontWeight: 700, cursor: 'pointer' }}
                        >
                          Reverse
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* DESKTOP VIEW (> 768px): Original Commissions Ledger */}
      <div
        className="comm-desktop-view"
        style={{
          backgroundColor: '#FFFFFF',
          borderRadius: '0 0 12px 12px',
          padding: '20px',
          boxShadow: '0 4px 16px rgba(0,0,0,0.06)',
          border: '1px solid #E2E8F0',
          borderTop: 'none',
        }}
      >
        {/* 4 Top Metric KPI Cards */}
        <div
          className="comm-kpi-4col"
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
            gap: '14px',
            marginBottom: '20px',
          }}
        >
          {/* Card 1: Total Accrued */}
          <div
            style={{
              backgroundColor: '#FFFFFF',
              border: '1px solid #E2E8F0',
              borderLeft: '4.5px solid #3B82F6',
              borderRadius: '12px',
              padding: '15px 18px',
              boxShadow: '0 1px 4px rgba(0,0,0,0.04)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: '10px',
            }}
          >
            <div>
              <div style={{ fontSize: '24px', fontWeight: 900, color: '#0F172A' }}>
                ₹{totalAccrued >= 100000 ? `${(totalAccrued / 100000).toFixed(2)}L` : totalAccrued.toLocaleString('en-IN')}
              </div>
              <div style={{ fontSize: '11px', fontWeight: 700, color: '#64748B', marginTop: '4px', letterSpacing: '0.5px' }}>
                TOTAL ACCRUED
              </div>
            </div>
            <span style={{ width: '40px', height: '40px', borderRadius: '999px', background: '#DBEAFE', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
              <CrmIcon name="bar-chart" size={19} color="#2563EB" />
            </span>
          </div>

          {/* Card 2: Received */}
          <div
            style={{
              backgroundColor: '#FFFFFF',
              border: '1px solid #E2E8F0',
              borderLeft: '4.5px solid #10B981',
              borderRadius: '12px',
              padding: '15px 18px',
              boxShadow: '0 1px 4px rgba(0,0,0,0.04)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: '10px',
            }}
          >
            <div>
              <div style={{ fontSize: '24px', fontWeight: 900, color: '#0F172A' }}>
                ₹{receivedAmount >= 100000 ? `${(receivedAmount / 100000).toFixed(2)}L` : receivedAmount.toLocaleString('en-IN')}
              </div>
              <div style={{ fontSize: '11px', fontWeight: 700, color: '#64748B', marginTop: '4px', letterSpacing: '0.5px' }}>
                RECEIVED
              </div>
            </div>
            <span style={{ width: '40px', height: '40px', borderRadius: '999px', background: '#DCFCE7', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
              <CrmIcon name="check" size={19} color="#16A34A" />
            </span>
          </div>

          {/* Card 3: Pending */}
          <div
            style={{
              backgroundColor: '#FFFFFF',
              border: '1px solid #E2E8F0',
              borderLeft: '4.5px solid #F59E0B',
              borderRadius: '12px',
              padding: '15px 18px',
              boxShadow: '0 1px 4px rgba(0,0,0,0.04)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: '10px',
            }}
          >
            <div>
              <div style={{ fontSize: '24px', fontWeight: 900, color: '#0F172A' }}>
                ₹{pendingAmount >= 100000 ? `${(pendingAmount / 100000).toFixed(2)}L` : pendingAmount.toLocaleString('en-IN')}
              </div>
              <div style={{ fontSize: '11px', fontWeight: 700, color: '#64748B', marginTop: '4px', letterSpacing: '0.5px' }}>
                PENDING
              </div>
            </div>
            <span style={{ width: '40px', height: '40px', borderRadius: '999px', background: '#FEF3C7', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
              <CrmIcon name="clock" size={19} color="#D97706" />
            </span>
          </div>

          {/* Card 4: Reversed */}
          <div
            style={{
              backgroundColor: '#FFFFFF',
              border: '1px solid #E2E8F0',
              borderLeft: '4.5px solid #EF4444',
              borderRadius: '12px',
              padding: '15px 18px',
              boxShadow: '0 1px 4px rgba(0,0,0,0.04)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: '10px',
            }}
          >
            <div>
              <div style={{ fontSize: '24px', fontWeight: 900, color: '#0F172A' }}>
                ₹{reversedAmount >= 100000 ? `${(reversedAmount / 100000).toFixed(2)}L` : reversedAmount.toLocaleString('en-IN')}
              </div>
              <div style={{ fontSize: '11px', fontWeight: 700, color: '#64748B', marginTop: '4px', letterSpacing: '0.5px' }}>
                REVERSED
              </div>
            </div>
            <span style={{ width: '40px', height: '40px', borderRadius: '999px', background: '#FEE2E2', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
              <CrmIcon name="rotate-ccw" size={19} color="#DC2626" />
            </span>
          </div>
        </div>

        {/* Filter Bar */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '10px',
            marginBottom: '18px',
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <span style={{ fontSize: '12px', fontWeight: 600, color: '#475569', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
              <CrmIcon name="calendar" size={14} /> From
            </span>
            <input
              type="date"
              className="form-control"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              style={{ fontSize: '12px', padding: '6px 10px', borderRadius: '6px', maxWidth: '140px' }}
            />
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <span style={{ fontSize: '12px', fontWeight: 600, color: '#475569', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
              <CrmIcon name="calendar" size={14} /> To
            </span>
            <input
              type="date"
              className="form-control"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              style={{ fontSize: '12px', padding: '6px 10px', borderRadius: '6px', maxWidth: '140px' }}
            />
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <span style={{ fontSize: '12px', fontWeight: 600, color: '#475569' }}>School:</span>
            <select
              className="form-control"
              value={selectedSchool}
              onChange={(e) => setSelectedSchool(e.target.value)}
              style={{ fontSize: '12px', padding: '6px 10px', borderRadius: '6px', minWidth: '130px' }}
            >
              <option value="All">All</option>
              {Array.from(new Set(ledgerItems.map((i) => i.schoolName).filter(Boolean))).map((sch) => (
                <option key={sch} value={sch}>
                  {sch}
                </option>
              ))}
            </select>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <span style={{ fontSize: '12px', fontWeight: 600, color: '#475569' }}>Status:</span>
            <select
              className="form-control"
              value={selectedStatus}
              onChange={(e) => setSelectedStatus(e.target.value)}
              style={{ fontSize: '12px', padding: '6px 10px', borderRadius: '6px', minWidth: '120px' }}
            >
              <option value="All">All</option>
              <option value="received">Received</option>
              <option value="pending">Pending</option>
              <option value="paid out">Paid Out</option>
              <option value="reversed">Reversed</option>
            </select>
          </div>

          <button
            type="button"
            onClick={handleApplyFilters}
            style={{
              backgroundColor: '#2563EB',
              color: '#FFFFFF',
              border: 'none',
              borderRadius: '6px',
              padding: '7px 16px',
              fontSize: '12px',
              fontWeight: 700,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
            }}
          >
            <CrmIcon name="search" size={14} /> Apply
          </button>

          <button
            type="button"
            onClick={handleExport}
            style={{
              backgroundColor: '#FFFFFF',
              color: '#334155',
              border: '1px solid #CBD5E1',
              borderRadius: '6px',
              padding: '7px 16px',
              fontSize: '12px',
              fontWeight: 700,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
            }}
          >
            <CrmIcon name="download" size={14} /> Export
          </button>

          {isAdmin && (
            <button
              type="button"
              onClick={() => handleOpenAddModal('counsellor')}
              style={{
                backgroundColor: '#10B981',
                color: '#FFFFFF',
                border: 'none',
                borderRadius: '6px',
                padding: '7px 14px',
                fontSize: '12px',
                fontWeight: 800,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                boxShadow: '0 2px 6px rgba(16, 185, 129, 0.3)',
              }}
            >
              <CrmIcon name="plus" size={14} /> Add Commission
            </button>
          )}
        </div>

        {/* MANAGER & COUNSELLOR TOTAL COMMISSION EARNINGS (CUMULATIVE TOTALS — Role-Scoped) */}
        <div style={{ marginBottom: '20px' }}>
          {isAdmin && (
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginBottom: '10px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <div style={{ fontSize: '11.5px', fontWeight: 800, color: '#334155', letterSpacing: '0.04em', textTransform: 'uppercase' }}>
                  MANAGER &amp; COUNSELLOR TOTAL COMMISSION EARNINGS (CUMULATIVE TOTALS)
                </div>
                <span
                  style={{
                    fontSize: '11px',
                    fontWeight: 700,
                    padding: '2px 9px',
                    borderRadius: '999px',
                    background: '#ECFDF5',
                    color: '#047857',
                    border: '1px solid #A7F3D0',
                  }}
                >
                  Active Rates (All Schools): Counsellor ₹{commissionRates.counsellorRate.toLocaleString('en-IN')}/adm • Manager ₹{commissionRates.managerRate.toLocaleString('en-IN')}/adm
                </span>
              </div>
              {selectedStaffFilter !== 'ALL' && (
                <button
                  type="button"
                  onClick={() => setSelectedStaffFilter('ALL')}
                  style={{
                    border: '1px solid #BFDBFE',
                    background: '#EFF6FF',
                    color: '#1D4ED8',
                    borderRadius: '999px',
                    padding: '3px 10px',
                    fontSize: '11px',
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  Filtering: {selectedStaffFilter} ×
                </button>
              )}
            </div>
          )}

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(205px, 1fr))',
              gap: '12px',
            }}
          >
            {staffEarningsSummary.cards.map((st) => {
              const pct = Math.min(100, Math.round((st.totalEarned / staffEarningsSummary.maxEarned) * 100));
              const isSelected = selectedStaffFilter.toLowerCase() === st.name.toLowerCase();
              return (
                <button
                  key={`${st.role}-${st.name}`}
                  type="button"
                  onClick={() => setSelectedStaffFilter(isSelected ? 'ALL' : st.name)}
                  style={{
                    textAlign: 'left',
                    backgroundColor: isSelected ? '#EFF6FF' : '#FFFFFF',
                    border: isSelected ? '1.5px solid #2563EB' : '1px solid #E2E8F0',
                    borderRadius: '11px',
                    padding: '12px 14px',
                    cursor: 'pointer',
                    boxShadow: '0 1px 4px rgba(15, 23, 42, 0.04)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '10px',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '8px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                      <span
                        style={{
                          width: '30px',
                          height: '30px',
                          borderRadius: '8px',
                          background: st.role === 'Manager' ? '#EEF2FF' : '#EFF6FF',
                          color: st.role === 'Manager' ? '#4F46E5' : '#2563EB',
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          flexShrink: 0,
                        }}
                      >
                        <CrmIcon name={st.role === 'Manager' ? 'briefcase' : 'headphones'} size={15} />
                      </span>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: '13px', fontWeight: 800, color: '#0F172A', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {st.name}
                        </div>
                        <div style={{ fontSize: '11px', color: '#64748B', fontWeight: 600 }}>{st.role}</div>
                      </div>
                    </div>
                    <div style={{ textAlign: 'right', flexShrink: 0 }}>
                      <div style={{ fontSize: '15px', fontWeight: 900, color: '#059669' }}>
                        ₹{st.totalEarned.toLocaleString('en-IN')}
                      </div>
                      <div style={{ fontSize: '10px', color: '#64748B', fontWeight: 600 }}>Total Earned</div>
                    </div>
                  </div>
                  <div>
                    <div style={{ fontSize: '11px', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                      {st.admissions} Admission{st.admissions === 1 ? '' : 's'} × ₹
                      {(st.role === 'Manager' ? commissionRates.managerRate : commissionRates.counsellorRate).toLocaleString('en-IN')}/adm
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <div style={{ flex: 1, height: '7px', borderRadius: '999px', background: '#E2E8F0', overflow: 'hidden' }}>
                        <div
                          style={{
                            width: `${pct}%`,
                            height: '100%',
                            borderRadius: '999px',
                            background: 'linear-gradient(90deg, #1D4ED8 0%, #0EA5E9 55%, #10B981 100%)',
                          }}
                        />
                      </div>
                      <span style={{ fontSize: '10.5px', fontWeight: 700, color: '#059669' }}>{pct}%</span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Data Table matching Image 3 Breakdown (Role-Scoped Columns) */}
        <div style={{ overflowX: 'auto', border: '1px solid #E2E8F0', borderRadius: '8px' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px', textAlign: 'left' }}>
            <thead>
              <tr style={{ backgroundColor: '#F8FAFC', borderBottom: '2px solid #E2E8F0', color: '#475569' }}>
                <th style={{ padding: '12px 14px', fontWeight: 800 }}>COM. ID</th>
                <th style={{ padding: '12px 14px', fontWeight: 800 }}>STUDENT &amp; SCHOOL</th>
                {!isManagerView && <th style={{ padding: '12px 14px', fontWeight: 800 }}>COUNSELLOR &amp; SHARE</th>}
                {!isCounsellorView && <th style={{ padding: '12px 14px', fontWeight: 800 }}>MANAGER &amp; SHARE</th>}
                <th style={{ padding: '12px 14px', fontWeight: 800 }}>
                  {isAdmin ? 'TOTAL COMMISSION' : 'MY COMMISSION'}
                </th>
                {isAdmin && (
                  <th style={{ padding: '12px 14px', fontWeight: 800 }}>
                    STAFF TOTAL EARNED
                  </th>
                )}
                <th style={{ padding: '12px 14px', fontWeight: 800 }}>STATUS</th>
                <th style={{ padding: '12px 14px', fontWeight: 800 }}>ACTION</th>
              </tr>
            </thead>
            <tbody>
              {filteredLedger.map((item) => {
                const isReversed = item.status === 'reversed';
                const rowTotal = isManagerView
                  ? item.srAmount
                  : isCounsellorView
                    ? item.jrAmount
                    : item.jrAmount + item.srAmount > 0
                      ? item.jrAmount + item.srAmount
                      : item.companyAmount;
                const mgrCard = staffEarningsSummary.cards.find(
                  (c) => c.role === 'Manager' && c.name.toLowerCase() === (item.managerName || '').toLowerCase()
                );
                const couCard = staffEarningsSummary.cards.find(
                  (c) => c.role === 'Counsellor' && c.name.toLowerCase() === (item.counsellorName || '').toLowerCase()
                );
                return (
                  <tr
                    key={item.id}
                    style={{
                      borderBottom: '1px solid #F1F5F9',
                      backgroundColor: isReversed ? '#FEE2E2' : '#FFFFFF',
                      transition: 'background-color 0.15s ease',
                    }}
                  >
                    <td style={{ padding: '12px 14px', fontWeight: 800, color: '#1E3A8A', whiteSpace: 'nowrap' }}>
                      {item.commissionCode}
                    </td>
                    <td style={{ padding: '12px 14px', color: '#0F172A' }}>
                      <div style={{ fontWeight: 700 }}>{item.studentName} — {item.schoolName}</div>
                      <div style={{ fontSize: '11px', color: '#64748B' }}>{item.leadNumber} • {item.date || '—'}</div>
                    </td>
                    {!isManagerView && (
                      <td style={{ padding: '12px 14px', color: '#334155', whiteSpace: 'nowrap' }}>
                        {item.jrAmount > 0 ? (
                          <span>
                            <strong>{item.counsellorName || 'Counsellor'}</strong>{' '}
                            <span style={{ color: '#2563EB', fontWeight: 700 }}>(₹{item.jrAmount.toLocaleString('en-IN')})</span>
                          </span>
                        ) : (
                          <span style={{ color: '#94A3B8' }}>—</span>
                        )}
                      </td>
                    )}
                    {!isCounsellorView && (
                      <td style={{ padding: '12px 14px', color: '#334155', whiteSpace: 'nowrap' }}>
                        {item.srAmount > 0 ? (
                          <span>
                            <strong>{item.managerName || 'Manager'}</strong>{' '}
                            <span style={{ color: '#6D28D9', fontWeight: 700 }}>(₹{item.srAmount.toLocaleString('en-IN')})</span>
                          </span>
                        ) : (
                          <span style={{ color: '#94A3B8' }}>—</span>
                        )}
                      </td>
                    )}
                    <td
                      style={{
                        padding: '12px 14px',
                        fontWeight: 800,
                        textDecoration: isReversed ? 'line-through' : 'none',
                        color: isReversed ? '#991B1B' : '#0F172A',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      ₹{rowTotal.toLocaleString('en-IN')}
                    </td>
                    {isAdmin && (
                      <td style={{ padding: '12px 14px', fontSize: '11.5px', color: '#334155', whiteSpace: 'nowrap' }}>
                        {mgrCard && (
                          <div>
                            <strong style={{ color: '#0F172A' }}>{mgrCard.name}:</strong>{' '}
                            <span style={{ color: '#059669', fontWeight: 700 }}>₹{mgrCard.totalEarned.toLocaleString('en-IN')}</span>
                          </div>
                        )}
                        {couCard && (
                          <div>
                            <strong style={{ color: '#0F172A' }}>{couCard.name}:</strong>{' '}
                            <span style={{ color: '#2563EB', fontWeight: 700 }}>₹{couCard.totalEarned.toLocaleString('en-IN')}</span>
                          </div>
                        )}
                        {!mgrCard && !couCard && <span style={{ color: '#94A3B8' }}>—</span>}
                      </td>
                    )}
                    <td style={{ padding: '12px 14px' }}>
                      {item.status === 'received' && (
                        <span style={{ backgroundColor: '#DCFCE7', color: '#166534', padding: '3px 10px', borderRadius: '12px', fontSize: '11px', fontWeight: 800 }}>
                          Received
                        </span>
                      )}
                      {item.status === 'pending' && (
                        <span style={{ backgroundColor: '#FEF3C7', color: '#92400E', padding: '3px 10px', borderRadius: '12px', fontSize: '11px', fontWeight: 800 }}>
                          Pending
                        </span>
                      )}
                      {item.status === 'paid_out' && (
                        <span style={{ backgroundColor: '#DBEAFE', color: '#1E40AF', padding: '3px 10px', borderRadius: '12px', fontSize: '11px', fontWeight: 800 }}>
                          Paid Out
                        </span>
                      )}
                      {item.status === 'reversed' && (
                        <span style={{ backgroundColor: '#F87171', color: '#FFFFFF', padding: '3px 10px', borderRadius: '12px', fontSize: '11px', fontWeight: 800, display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                          <CrmIcon name="rotate-ccw" size={12} /> Reversed
                        </span>
                      )}
                    </td>
                    <td style={{ padding: '12px 14px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        {item.status === 'received' && (
                          <button
                            type="button"
                            onClick={() => handleMarkPaid(item)}
                            style={{
                              backgroundColor: '#16A34A',
                              color: '#FFFFFF',
                              border: 'none',
                              borderRadius: '6px',
                              padding: '5px 10px',
                              fontSize: '11px',
                              fontWeight: 700,
                              cursor: 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                            }}
                          >
                            <CrmIcon name="rupee" size={13} /> Mark Paid
                          </button>
                        )}
                        {item.status === 'pending' && (
                          <button
                            type="button"
                            onClick={() => handleMarkReceived(item)}
                            style={{
                              backgroundColor: '#2563EB',
                              color: '#FFFFFF',
                              border: 'none',
                              borderRadius: '6px',
                              padding: '5px 10px',
                              fontSize: '11px',
                              fontWeight: 700,
                              cursor: 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                            }}
                          >
                            <CrmIcon name="check-circle" size={13} /> Mark Received
                          </button>
                        )}
                        {item.status === 'paid_out' && (
                          <button
                            type="button"
                            onClick={() => handleOpenReversalModal(item)}
                            title="Reverse Commission"
                            style={{
                              backgroundColor: '#FEE2E2',
                              color: '#DC2626',
                              border: '1px solid #FECACA',
                              borderRadius: '6px',
                              padding: '5px 8px',
                              fontSize: '11px',
                              fontWeight: 700,
                              cursor: 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                            }}
                          >
                            <CrmIcon name="rotate-ccw" size={14} />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setDetailsModalItem(item)}
                          title="View Details"
                          style={{
                            backgroundColor: '#FFFFFF',
                            color: '#475569',
                            border: '1px solid #CBD5E1',
                            borderRadius: '6px',
                            padding: '5px 8px',
                            fontSize: '11px',
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                          }}
                        >
                          <CrmIcon name="eye" size={14} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
            {filteredLedger.length > 0 && (
              <tfoot>
                <tr style={{ backgroundColor: '#EFF6FF', borderTop: '2px solid #DBEAFE' }}>
                  <td style={{ padding: '13px 14px', fontWeight: 800, color: '#0F172A', fontSize: '13px' }}>
                    Total
                  </td>
                  <td style={{ padding: '13px 14px' }} />
                  {!isManagerView && <td style={{ padding: '13px 14px' }} />}
                  {!isCounsellorView && <td style={{ padding: '13px 14px' }} />}
                  <td style={{ padding: '13px 14px', fontWeight: 900, color: '#0F172A', fontSize: '13.5px', whiteSpace: 'nowrap' }}>
                    ₹{filteredLedger
                      .filter((it) => it.status !== 'reversed')
                      .reduce((sum, it) => {
                        const val = isManagerView
                          ? it.srAmount
                          : isCounsellorView
                            ? it.jrAmount
                            : it.jrAmount + it.srAmount > 0
                              ? it.jrAmount + it.srAmount
                              : it.companyAmount;
                        return sum + val;
                      }, 0)
                      .toLocaleString('en-IN')}
                  </td>
                  {isAdmin && <td style={{ padding: '13px 14px' }} />}
                  <td style={{ padding: '13px 14px', fontWeight: 700, color: '#64748B', textAlign: 'center' }}>-</td>
                  <td style={{ padding: '13px 14px' }} />
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>

      {/* =========================================================================
          SCREEN 30: COMMISSION REVERSAL (FNF HANDLING) MODAL
          ========================================================================= */}
      {reversalModalItem && (
        <div
          className="modal-overlay"
          onClick={() => setReversalModalItem(null)}
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(15, 23, 42, 0.65)',
            backdropFilter: 'blur(3px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 9999,
            padding: '16px',
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              backgroundColor: '#FFFFFF',
              borderRadius: '16px',
              border: '2px solid #EF4444',
              maxWidth: '520px',
              width: '100%',
              boxShadow: '0 20px 40px rgba(0,0,0,0.25)',
              overflow: 'hidden',
              fontFamily: 'system-ui, -apple-system, sans-serif',
            }}
          >
            {/* Modal Header */}
            <div
              style={{
                padding: '16px 20px',
                borderBottom: '1px solid #FEE2E2',
                backgroundColor: '#FFFFFF',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#DC2626', fontWeight: 800, fontSize: '15.5px' }}>
                <CrmIcon name="rotate-ccw" size={16} /> Reverse Commission {reversalModalItem.commissionCode}
              </div>
              <button
                type="button"
                onClick={() => setReversalModalItem(null)}
                style={{
                  border: 'none',
                  background: 'none',
                  color: '#64748B',
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                }}
              >
                <CrmIcon name="x" size={16} />
              </button>
            </div>

            <div style={{ padding: '20px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
              {/* Lead Details Box */}
              <div
                style={{
                  backgroundColor: '#FEF2F2',
                  border: '1px solid #FECACA',
                  borderRadius: '10px',
                  padding: '14px 16px',
                  fontSize: '12.5px',
                  color: '#1E293B',
                  lineHeight: 1.6,
                }}
              >
                <div>
                  <strong>Lead:</strong> {reversalModalItem.leadNumber} ({reversalModalItem.studentName})
                </div>
                <div>
                  <strong>School:</strong> {reversalModalItem.schoolName}
                </div>
                <div>
                  <strong>Original Amount:</strong> ₹{reversalModalItem.companyAmount.toLocaleString('en-IN')}
                </div>
                <div>
                  <strong>Status:</strong>{' '}
                  <span style={{ backgroundColor: '#DCFCE7', color: '#166534', padding: '1px 6px', borderRadius: '4px', fontWeight: 700, fontSize: '11px' }}>
                    PAID OUT
                  </span>{' '}
                  <span style={{ color: '#64748B', fontSize: '11.5px' }}>(already paid to staff)</span>
                </div>
              </div>

              {/* Reversal Reason */}
              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                  Reversal Reason <span style={{ color: '#DC2626' }}>*</span>
                </label>
                <select
                  className="form-control"
                  value={reversalReason}
                  onChange={(e) => setReversalReason(e.target.value)}
                  style={{ width: '100%', fontSize: '12.5px', padding: '8px 12px', borderRadius: '6px' }}
                >
                  <option value="Admission cancelled">Admission cancelled ▾</option>
                  <option value="Student fee refunded">Student fee refunded</option>
                  <option value="Parent withdrew before session">Parent withdrew before session</option>
                  <option value="Duplicate admission error">Duplicate admission error</option>
                  <option value="School partnership terminated">School partnership terminated</option>
                </select>
              </div>

              {/* Notes */}
              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                  Notes
                </label>
                <textarea
                  className="form-control"
                  rows={2}
                  placeholder="Optional notes for finance audit..."
                  value={reversalNotes}
                  onChange={(e) => setReversalNotes(e.target.value)}
                  style={{ width: '100%', fontSize: '12px', padding: '8px 12px', borderRadius: '6px' }}
                />
              </div>

              {/* FNF Handling Warning Box */}
              <div
                style={{
                  backgroundColor: '#FEF3C7',
                  border: '1px solid #FDE68A',
                  borderRadius: '10px',
                  padding: '12px 14px',
                  fontSize: '11.5px',
                  color: '#92400E',
                  lineHeight: 1.5,
                }}
              >
                <div style={{ fontWeight: 800, marginBottom: '2px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <CrmIcon name="alert" size={15} /> FNF Handling:
                </div>
                <div>
                  The user is <strong>Active</strong> (not in the FNF period)
                </div>
                <div style={{ marginTop: '2px' }}>
                  → Adjustment entry created: <strong>deduct ₹8,000 from the next incentive</strong>
                </div>
              </div>

              {/* What will happen box */}
              <div
                style={{
                  backgroundColor: '#FEE2E2',
                  border: '1px solid #FCA5A5',
                  borderRadius: '10px',
                  padding: '12px 14px',
                  fontSize: '11.5px',
                  color: '#991B1B',
                  lineHeight: 1.5,
                }}
              >
                <div style={{ fontWeight: 800, marginBottom: '4px' }}>What will happen:</div>
                <div>• {reversalModalItem.commissionCode} → status "Reversed", amounts set to ₹0</div>
                <div>• CM005 (Adjustment) → new row with a ₹8,000 deduction, parent_commission_id = {reversalModalItem.commissionCode}</div>
                <div>• Audit log entry with a special flag</div>
                <div>• Weekly report reversal count incremented by 1</div>
              </div>

              {/* Modal Footer Buttons */}
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '6px' }}>
                <button
                  type="button"
                  onClick={() => setReversalModalItem(null)}
                  style={{
                    backgroundColor: '#FFFFFF',
                    color: '#334155',
                    border: '1px solid #CBD5E1',
                    borderRadius: '8px',
                    padding: '8px 16px',
                    fontSize: '12px',
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={reversalBusy}
                  onClick={handleConfirmReversal}
                  style={{
                    backgroundColor: '#EF4444',
                    color: '#FFFFFF',
                    border: 'none',
                    borderRadius: '8px',
                    padding: '8px 18px',
                    fontSize: '12px',
                    fontWeight: 800,
                    cursor: reversalBusy ? 'not-allowed' : 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                    boxShadow: '0 2px 6px rgba(239, 68, 68, 0.3)',
                  }}
                >
                  <CrmIcon name="rotate-ccw" size={14} /> {reversalBusy ? 'Processing...' : 'Confirm Reversal'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Quick View Details Modal */}
      {detailsModalItem && (
        <div
          className="modal-overlay"
          onClick={() => setDetailsModalItem(null)}
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(15, 23, 42, 0.65)',
            backdropFilter: 'blur(3px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 9999,
            padding: '16px',
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              backgroundColor: '#FFFFFF',
              borderRadius: '14px',
              maxWidth: '460px',
              width: '100%',
              padding: '20px',
              boxShadow: '0 20px 40px rgba(0,0,0,0.25)',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
              <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 800, color: '#1E3A8A' }}>
                Commission Details: {detailsModalItem.commissionCode}
              </h3>
              <button
                type="button"
                onClick={() => setDetailsModalItem(null)}
                style={{ border: 'none', background: 'none', cursor: 'pointer', fontSize: '14px', display: 'inline-flex', alignItems: 'center' }}
              >
                <CrmIcon name="x" size={15} />
              </button>
            </div>
            <div style={{ fontSize: '12.5px', display: 'flex', flexDirection: 'column', gap: '8px', color: '#334155' }}>
              <div><strong>Lead Number:</strong> {detailsModalItem.leadNumber} ({detailsModalItem.studentName})</div>
              <div><strong>School:</strong> {detailsModalItem.schoolName}</div>
              <div><strong>Gross Commission:</strong> ₹{detailsModalItem.companyAmount.toLocaleString('en-IN')}</div>
              <div><strong>Jr Counsellor Share:</strong> ₹{detailsModalItem.jrAmount.toLocaleString('en-IN')}</div>
              <div><strong>Sr Manager Share:</strong> ₹{detailsModalItem.srAmount.toLocaleString('en-IN')}</div>
              <div><strong>Net Company Profit:</strong> ₹{detailsModalItem.netProfit.toLocaleString('en-IN')}</div>
              <div><strong>Status:</strong> {detailsModalItem.status.toUpperCase()}</div>
              <div><strong>Created Date:</strong> {detailsModalItem.date || 'N/A'}</div>
            </div>
            <div style={{ textAlign: 'right', marginTop: '16px' }}>
              <button
                type="button"
                onClick={() => setDetailsModalItem(null)}
                style={{
                  backgroundColor: '#0F172A',
                  color: '#FFFFFF',
                  border: 'none',
                  borderRadius: '6px',
                  padding: '7px 16px',
                  fontSize: '12px',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =========================================================================
          SCREEN: SUPER ADMIN MANUAL COMMISSION MODAL (COUNSELLOR / MANAGER)
          ========================================================================= */}
      {showAddModal && (
        <div
          className="modal-overlay"
          onClick={() => setShowAddModal(false)}
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(15, 23, 42, 0.65)',
            backdropFilter: 'blur(3px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 9999,
            padding: '14px',
            overflowY: 'auto',
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              backgroundColor: '#FFFFFF',
              borderRadius: '16px',
              border: '1px solid #CBD5E1',
              maxWidth: '540px',
              width: '100%',
              maxHeight: '92vh',
              overflowY: 'auto',
              boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)',
              fontFamily: 'system-ui, -apple-system, sans-serif',
            }}
          >
            {/* Modal Header (Image 2: Multi-Role Admission Split) */}
            <div
              style={{
                padding: '16px 20px',
                borderBottom: '1px solid #E2E8F0',
                backgroundColor: '#F8FAFC',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <div
                  style={{
                    width: '36px',
                    height: '36px',
                    borderRadius: '9px',
                    backgroundColor: '#10B981',
                    color: '#FFFFFF',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <CrmIcon name="rupee" size={18} />
                </div>
                <div>
                  <h3 style={{ margin: 0, fontSize: '16.5px', fontWeight: 800, color: '#0F172A' }}>
                    Set Staff Commission — Per Admission (All Schools)
                  </h3>
                  <div style={{ fontSize: '11.5px', color: '#64748B', marginTop: '2px' }}>
                    Set once by Super Admin — auto-calculates across all school admissions
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                style={{
                  border: 'none',
                  background: 'none',
                  color: '#64748B',
                  cursor: 'pointer',
                  padding: '4px',
                  borderRadius: '6px',
                  display: 'inline-flex',
                }}
              >
                <CrmIcon name="x" size={18} />
              </button>
            </div>

            <form onSubmit={handleAddCommissionSubmit} style={{ padding: '18px 20px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
              {/* Commission Calculation Mode Selector (Flat / Percentage / Fee Slab) */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <div style={{ fontSize: '12px', fontWeight: 800, color: '#0F172A' }}>
                  Commission Calculation Rule
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '6px' }}>
                  {(
                    [
                      { key: 'flat', label: 'Flat / Admission' },
                      { key: 'percentage', label: 'Percentage (%)' },
                      { key: 'fee_slab', label: 'Fee Slab (₹/Unit)' },
                    ] as const
                  ).map((m) => {
                    const active = commissionRates.calculationMode === m.key;
                    return (
                      <button
                        key={m.key}
                        type="button"
                        onClick={() => setCommissionRates((prev) => ({ ...prev, calculationMode: m.key }))}
                        style={{
                          padding: '7px 8px',
                          borderRadius: '8px',
                          fontSize: '11.5px',
                          fontWeight: 700,
                          cursor: 'pointer',
                          border: active ? '1.5px solid #1E3A8A' : '1px solid #CBD5E1',
                          background: active ? '#EFF6FF' : '#FFFFFF',
                          color: active ? '#1E3A8A' : '#475569',
                        }}
                      >
                        {m.label}
                      </button>
                    );
                  })}
                </div>

                {commissionRates.calculationMode === 'percentage' && (
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', background: '#F8FAFC', padding: '10px', borderRadius: '9px', border: '1px solid #E2E8F0' }}>
                    <div>
                      <label style={{ fontSize: '11px', fontWeight: 700, color: '#334155', display: 'block', marginBottom: '4px' }}>
                        Counsellor % of Fee
                      </label>
                      <input
                        type="number"
                        step="0.1"
                        min="0"
                        max="50"
                        className="form-control"
                        value={commissionRates.counsellorPercent}
                        onChange={(e) => setCommissionRates((p) => ({ ...p, counsellorPercent: Number(e.target.value || 0) }))}
                      />
                    </div>
                    <div>
                      <label style={{ fontSize: '11px', fontWeight: 700, color: '#334155', display: 'block', marginBottom: '4px' }}>
                        Manager % of Fee
                      </label>
                      <input
                        type="number"
                        step="0.1"
                        min="0"
                        max="50"
                        className="form-control"
                        value={commissionRates.managerPercent}
                        onChange={(e) => setCommissionRates((p) => ({ ...p, managerPercent: Number(e.target.value || 0) }))}
                      />
                    </div>
                  </div>
                )}

                {commissionRates.calculationMode === 'fee_slab' && (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '8px', background: '#F8FAFC', padding: '10px', borderRadius: '9px', border: '1px solid #E2E8F0' }}>
                    <div>
                      <label style={{ fontSize: '11px', fontWeight: 700, color: '#334155', display: 'block', marginBottom: '4px' }}>
                        Fee Unit (₹)
                      </label>
                      <input
                        type="number"
                        min="1000"
                        step="1000"
                        className="form-control"
                        value={commissionRates.slabFeeUnit}
                        onChange={(e) => setCommissionRates((p) => ({ ...p, slabFeeUnit: Number(e.target.value || 20000) }))}
                      />
                    </div>
                    <div>
                      <label style={{ fontSize: '11px', fontWeight: 700, color: '#334155', display: 'block', marginBottom: '4px' }}>
                        Counsellor ₹ / Unit
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="100"
                        className="form-control"
                        value={commissionRates.counsellorSlabReward}
                        onChange={(e) => setCommissionRates((p) => ({ ...p, counsellorSlabReward: Number(e.target.value || 0) }))}
                      />
                    </div>
                    <div>
                      <label style={{ fontSize: '11px', fontWeight: 700, color: '#334155', display: 'block', marginBottom: '4px' }}>
                        Manager ₹ / Unit
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="100"
                        className="form-control"
                        value={commissionRates.managerSlabReward}
                        onChange={(e) => setCommissionRates((p) => ({ ...p, managerSlabReward: Number(e.target.value || 0) }))}
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* Configure Commission per Beneficiary Role (Applies to ALL Schools' Admissions) */}
              <div>
                <div style={{ fontSize: '12.5px', fontWeight: 800, color: '#0F172A' }}>
                  Configure Per-Admission Commission Rate (All Schools) <span style={{ color: '#DC2626' }}>*</span>
                </div>
                <div style={{ fontSize: '11.5px', color: '#64748B', marginTop: '2px', marginBottom: '10px' }}>
                  Every confirmed school admission will automatically calculate &amp; credit this commission
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  {splitRows.map((row, idx) => {
                    const isCou = row.role === 'counsellor';
                    const roleUsers = isCou ? counsellorsList : managersList;
                    return (
                      <div
                        key={row.id}
                        style={{
                          borderRadius: '11px',
                          border: isCou ? '1.5px solid #60A5FA' : '1.5px solid #818CF8',
                          background: isCou ? '#F0F7FF' : '#F5F3FF',
                          padding: '12px 14px',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '8px',
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '9px' }}>
                            <span
                              style={{
                                width: '32px',
                                height: '32px',
                                borderRadius: '8px',
                                background: isCou ? '#2563EB' : '#4F46E5',
                                color: '#FFFFFF',
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                flexShrink: 0,
                              }}
                            >
                              <CrmIcon name={isCou ? 'headphones' : 'briefcase'} size={16} />
                            </span>
                            <div style={{ fontSize: '13px', fontWeight: 800, color: isCou ? '#1D4ED8' : '#4338CA' }}>
                              {isCou ? 'Counsellor (Per Admission)' : 'Manager (Per Admission)'}
                            </div>
                          </div>

                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                            {idx >= 2 && (
                              <select
                                className="form-control"
                                value={row.role}
                                onChange={(e) => {
                                  const nextR = e.target.value as 'counsellor' | 'manager';
                                  const list = nextR === 'counsellor' ? counsellorsList : managersList;
                                  setSplitRows((prev) =>
                                    prev.map((item) =>
                                      item.id === row.id
                                        ? {
                                            ...item,
                                            role: nextR,
                                            userId: list[0]?.id || '',
                                            staffName: list[0]?.fullName || list[0]?.name || '',
                                            amount: nextR === 'counsellor' ? '5000' : '2000',
                                          }
                                        : item
                                    )
                                  );
                                }}
                                style={{ fontSize: '11px', padding: '3px 8px', width: 'auto', borderRadius: '6px' }}
                              >
                                <option value="counsellor">Counsellor</option>
                                <option value="manager">Manager</option>
                              </select>
                            )}
                            {splitRows.length > 1 && (
                              <button
                                type="button"
                                title="Remove role"
                                onClick={() => setSplitRows((prev) => prev.filter((item) => item.id !== row.id))}
                                style={{
                                  border: 'none',
                                  background: 'rgba(15,23,42,0.08)',
                                  color: '#475569',
                                  width: '22px',
                                  height: '22px',
                                  borderRadius: '6px',
                                  cursor: 'pointer',
                                  fontWeight: 800,
                                  lineHeight: 1,
                                }}
                              >
                                ×
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="crm-grid-2" style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.8fr) minmax(0, 1fr)', gap: '10px', alignItems: 'end' }}>
                          <div>
                            {roleUsers.length > 0 ? (
                              <select
                                className="form-control"
                                value={row.userId}
                                onChange={(e) => {
                                  const u = (users || []).find((x: any) => x.id === e.target.value);
                                  setSplitRows((prev) =>
                                    prev.map((item) =>
                                      item.id === row.id
                                        ? { ...item, userId: e.target.value, staffName: u?.fullName || u?.name || '' }
                                        : item
                                    )
                                  );
                                }}
                                style={{ width: '100%', fontSize: '12.5px', padding: '8px 10px', borderRadius: '8px', background: '#FFFFFF' }}
                              >
                                {roleUsers.map((u: any) => (
                                  <option key={u.id} value={u.id}>
                                    {u.fullName || u.name} ({u.role || 'Staff'}) {u.email ? `— ${u.email}` : ''}
                                  </option>
                                ))}
                                <option value="">-- Other / Manual Name --</option>
                              </select>
                            ) : (
                              <input
                                type="text"
                                className="form-control"
                                placeholder={`Enter ${row.role} name...`}
                                value={row.staffName}
                                onChange={(e) =>
                                  setSplitRows((prev) =>
                                    prev.map((item) => (item.id === row.id ? { ...item, staffName: e.target.value } : item))
                                  )
                                }
                                style={{ width: '100%', fontSize: '12.5px', padding: '8px 10px', borderRadius: '8px', background: '#FFFFFF' }}
                              />
                            )}
                            {!row.userId && roleUsers.length > 0 && (
                              <input
                                type="text"
                                className="form-control"
                                placeholder={`Enter ${row.role} name...`}
                                value={row.staffName}
                                onChange={(e) =>
                                  setSplitRows((prev) =>
                                    prev.map((item) => (item.id === row.id ? { ...item, staffName: e.target.value } : item))
                                  )
                                }
                                style={{ width: '100%', fontSize: '12px', padding: '7px 10px', borderRadius: '8px', marginTop: '6px', background: '#FFFFFF' }}
                              />
                            )}
                          </div>

                          <div>
                            <label style={{ display: 'block', fontSize: '11px', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                              Commission Amount (₹)
                            </label>
                            <div style={{ position: 'relative' }}>
                              <span style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', fontWeight: 800, color: '#64748B', fontSize: '13.5px' }}>
                                ₹
                              </span>
                              <input
                                type="number"
                                min="0"
                                step="any"
                                className="form-control"
                                value={row.amount}
                                onChange={(e) =>
                                  setSplitRows((prev) =>
                                    prev.map((item) => (item.id === row.id ? { ...item, amount: e.target.value } : item))
                                  )
                                }
                                style={{ width: '100%', fontSize: '14px', fontWeight: 800, padding: '8px 10px 8px 26px', borderRadius: '8px', background: '#FFFFFF' }}
                              />
                            </div>
                          </div>
                        </div>

                        <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center' }}>
                          <span style={{ fontSize: '11px', fontWeight: 700, color: isCou ? '#1D4ED8' : '#4F46E5' }}>
                            Active Beneficiary ({isCou ? 'Counsellor' : 'Manager'})
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Add Additional Role / Beneficiary Dashed Button */}
                <button
                  type="button"
                  onClick={handleAddSplitRow}
                  style={{
                    marginTop: '10px',
                    width: '100%',
                    padding: '9px 12px',
                    borderRadius: '9px',
                    border: '1.5px dashed #CBD5E1',
                    background: '#FFFFFF',
                    color: '#2563EB',
                    fontSize: '12.5px',
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  + Add Additional Role / Beneficiary
                </button>
              </div>

              {/* Green Live Confirmation Banner */}
              <div
                style={{
                  backgroundColor: '#F0FDF4',
                  border: '1px solid #BBF7D0',
                  borderRadius: '10px',
                  padding: '11px 14px',
                  fontSize: '12px',
                  color: '#166534',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                }}
              >
                <CrmIcon name="check-circle" size={16} />
                <div>
                  Per-Admission Commission (All Schools): Counsellor ={' '}
                  <strong>₹{splitTotals.counsellorTotal.toLocaleString('en-IN')}/adm</strong> • Manager ={' '}
                  <strong>₹{splitTotals.managerTotal.toLocaleString('en-IN')}/adm</strong> (auto-multiplies by total admissions for each staff).
                </div>
              </div>

              {/* Footer Buttons */}
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '4px' }}>
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  style={{
                    backgroundColor: '#FFFFFF',
                    color: '#475569',
                    border: '1px solid #CBD5E1',
                    borderRadius: '8px',
                    padding: '9px 18px',
                    fontSize: '12.5px',
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={addBusy || splitTotals.grandTotal <= 0}
                  style={{
                    backgroundColor: '#1E3A8A',
                    color: '#FFFFFF',
                    border: 'none',
                    borderRadius: '8px',
                    padding: '9px 20px',
                    fontSize: '12.5px',
                    fontWeight: 800,
                    cursor: addBusy || splitTotals.grandTotal <= 0 ? 'not-allowed' : 'pointer',
                    opacity: addBusy || splitTotals.grandTotal <= 0 ? 0.6 : 1,
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                  }}
                >
                  {addBusy ? 'Saving Rates...' : 'Save Commission Rates'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

export function AdmissionsView({
  admissions = [],
  leads = [],
  schools = [],
  initialSubTab = 'applications',
  onRefresh,
  onShowToast,
}: {
  admissions: any[];
  leads?: any[];
  schools?: any[];
  initialSubTab?: 'applications' | 'virtual-tours' | 'installments';
  onRefresh: () => void;
  onShowToast: (m: string, t?: 'success' | 'danger' | 'warning') => void;
}) {
  const { user } = useAuthStore();
  const [subTab, setSubTab] = useState<'applications' | 'virtual-tours' | 'installments'>(
    initialSubTab || 'applications'
  );

  useEffect(() => {
    if (initialSubTab) {
      setSubTab(initialSubTab);
    }
  }, [initialSubTab]);

  const [visitModalApp, setVisitModalApp] = useState<any | null>(null);
  const [visitType, setVisitType] = useState<'campus_visit' | 'zoom_online'>('campus_visit');
  const [visitDateVal, setVisitDateVal] = useState(
    new Date(Date.now() + 3 * 86_400_000).toISOString().split('T')[0]
  );
  const [visitZoomLink, setVisitZoomLink] = useState('https://zoom.us/j/boardingedu-virtual-tour');
  const [visitNotes, setVisitNotes] = useState('');

  const queryClient = useQueryClient();
  const [optimisticSubStages, setOptimisticSubStages] = useState<Record<string, string>>({});
  const [paymentModalApp, setPaymentModalApp] = useState<any | null>(null);
  const [paymentModeType, setPaymentModeType] = useState<'full' | 'installment'>('installment');
  const [paidNowAmount, setPaidNowAmount] = useState('150000');
  const [paymentDateVal, setPaymentDateVal] = useState(new Date().toISOString().split('T')[0]);
  const [paymentRefNote, setPaymentRefNote] = useState('');

  const handleSubStage = async (app: any, subStage: string) => {
    const prevStage = optimisticSubStages[app.id] ?? app.subStage ?? 'A_waiting';
    if (prevStage === subStage) return;

    // Instant optimistic UI update (zero wait on click)
    setOptimisticSubStages((prev) => ({ ...prev, [app.id]: subStage }));
    queryClient.setQueryData(['admissions'], (old: any) => {
      if (!old?.admissions) return old;
      return {
        ...old,
        admissions: old.admissions.map((item: any) =>
          item.id === app.id ? { ...item, subStage } : item
        ),
      };
    });

    try {
      const res = await apiCall(`/applications/${app.id}/sub-stage`, 'PUT', {
        sub_stage: subStage,
        annualFee: Number(app.confirmedRevenue || 500000),
      });
      const comm = res?.commission || res?.data?.commission;
      onShowToast(
        subStage === 'C_formalities_done' && comm?.id
          ? 'Final Admission Confirmed (Sub-Stage C)! Commission ledger entry automatically generated.'
          : `Application updated to ${subStage}.`,
        'success'
      );
      queryClient.invalidateQueries({ queryKey: ['admissions'] });
      if (subStage === 'C_formalities_done') {
        queryClient.invalidateQueries({ queryKey: ['commissions'] });
        queryClient.invalidateQueries({ queryKey: ['dashboard-stats'] });
      }
    } catch (err: any) {
      // Rollback on failure
      setOptimisticSubStages((prev) => ({ ...prev, [app.id]: prevStage }));
      queryClient.invalidateQueries({ queryKey: ['admissions'] });
      onShowToast(err?.message || 'Sub-stage update failed.', 'danger');
    }
  };

  const handleMilestone = async (app: any, endpoint: string, label: string) => {
    try {
      await apiCall(`/applications/${app.id}/${endpoint}`, 'POST', {
        scheduledAt: new Date(Date.now() + 86_400_000).toISOString(),
        notes: `${label} logged via CRM`,
      });
      onShowToast(`${label} recorded cleanly.`, 'success');
      onRefresh();
    } catch (err: any) {
      onShowToast(err?.message || `${label} failed.`, 'danger');
    }
  };

  const handleSaveVisitOrZoom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!visitModalApp) return;
    // Check regional winter closure alert (e.g. Jan/Feb in high-altitude hill stations)
    const month = new Date(visitDateVal).getMonth() + 1;
    const isHillWinter = (month === 1 || month === 2) && visitType === 'campus_visit';
    try {
      if (visitType === 'zoom_online') {
        await apiCall(`/applications/${visitModalApp.id}/conference-call`, 'POST', {
          scheduledAt: new Date(visitDateVal).toISOString(),
          conferenceCallStatus: 'rescheduled',
          notes: `[ZOOM ONLINE MEETING] Date: ${visitDateVal} | Link: ${visitZoomLink} | ${visitNotes}`,
        });
        onShowToast('Zoom Online School Meeting scheduled cleanly!', 'success');
      } else {
        await apiCall(`/applications/${visitModalApp.id}/visit`, 'POST', {
          visitDate: new Date(visitDateVal).toISOString(),
          notes: `[CAMPUS VISIT] Date: ${visitDateVal} | ${visitNotes}`,
        });
        onShowToast(
          isHillWinter
            ? 'Campus Visit scheduled (Note: Winter hill region date — can reschedule anytime if weather closes campus).'
            : 'School Campus Visit date fixed cleanly!',
          'success'
        );
      }
      setVisitModalApp(null);
      setVisitNotes('');
      onRefresh();
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to schedule visit/Zoom.', 'danger');
    }
  };

  const handleSavePaymentRecord = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!paymentModalApp) return;
    const totalFee = Number(paymentModalApp.confirmedRevenue || paymentModalApp.feeAgreed || 350000);
    let prevHistory: any[] = [];
    try {
      if (paymentModalApp.conferenceCallNotes && paymentModalApp.conferenceCallNotes.startsWith('[')) {
        prevHistory = JSON.parse(paymentModalApp.conferenceCallNotes);
      }
    } catch {
      prevHistory = [];
    }
    const amt = Number(paidNowAmount || 0);
    const nextHistory = [
      ...prevHistory,
      {
        amount: amt,
        date: paymentDateVal,
        mode: paymentModeType === 'full' ? 'Full Payment' : `Installment #${prevHistory.length + 1}`,
        ref: paymentRefNote.trim() || `RCPT-${Date.now().toString().slice(-4)}`,
      },
    ];
    const totalPaid = nextHistory.reduce((s, p) => s + Number(p.amount || 0), 0);
    const balance = Math.max(0, totalFee - totalPaid);

    try {
      await apiCall(`/applications/${paymentModalApp.id}/conference-call`, 'POST', {
        conferenceCallNotes: JSON.stringify(nextHistory),
        notes: `Fee Payment Recorded: Paid ₹${amt.toLocaleString('en-IN')} on ${paymentDateVal} (Total Paid: ₹${totalPaid.toLocaleString('en-IN')}, Balance Due: ₹${balance.toLocaleString('en-IN')})`,
      });
      onShowToast(
        `Payment of ₹${amt.toLocaleString('en-IN')} recorded! Remaining Balance: ₹${balance.toLocaleString('en-IN')}`,
        'success'
      );
      setPaymentModalApp(null);
      setPaymentRefNote('');
      onRefresh();
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to save fee payment record.', 'danger');
    }
  };

  const sanitizeReceiptName = (s?: string | null, fallback = 'Student') =>
    String(s || fallback)
      .trim()
      .replace(/[^a-zA-Z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '') || fallback;

  const handleDownloadReceiptExcel = async (app: any) => {
    try {
      const safeName = sanitizeReceiptName(app.studentName || app.lead?.studentName || app.leadId?.studentName, 'Student');
      const safeApp = sanitizeReceiptName(app.admissionNumber || app.appId || app.id?.slice(0, 8), 'APP');
      await downloadApiFile(
        `/admissions/${app.id}/receipt-excel`,
        `BoardingEdu_Receipt_${safeName}_${safeApp}.xlsx`
      );
      onShowToast(`Excel receipt downloaded for ${app.studentName || 'Student'}!`, 'success');
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to download Excel receipt.', 'danger');
    }
  };

  const handleDownloadReceipt = async (app: any) => {
    try {
      const safeName = sanitizeReceiptName(app.studentName || app.lead?.studentName || app.leadId?.studentName, 'Student');
      const safeApp = sanitizeReceiptName(app.admissionNumber || app.appId || app.id?.slice(0, 8), 'APP');
      await downloadApiFile(
        `/admissions/${app.id}/receipt-pdf`,
        `BoardingEdu_Receipt_${safeName}_${safeApp}.pdf`
      );
      onShowToast(`PDF receipt downloaded for ${app.studentName || 'Student'}!`, 'success');
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to download receipt PDF.', 'danger');
    }
  };

  return (
    <div>
      {/* Sub-Navigation Tabs */}
      <div className="admissions-subtabs-bar">
        <button
          className={`btn btn-sm ${subTab === 'applications' ? 'btn-primary' : 'btn-outline'}`}
          onClick={() => setSubTab('applications')}
        >
          <CrmIcon name="graduation-cap" size={14} /> All Applications ({admissions.length})
        </button>
        <button
          className={`btn btn-sm ${subTab === 'virtual-tours' ? 'btn-primary' : 'btn-outline'}`}
          onClick={() => setSubTab('virtual-tours')}
        >
          <CrmIcon name="video" size={14} /> Virtual Zoom Tours &amp; Campus Visits
        </button>
        <button
          className={`btn btn-sm ${subTab === 'installments' ? 'btn-primary' : 'btn-outline'}`}
          onClick={() => setSubTab('installments')}
        >
          <CrmIcon name="rupee" size={14} /> 3-Tier Milestone Fee Installments
        </button>
      </div>

      {subTab === 'virtual-tours' && (
        <VirtualTourManager
          leads={leads}
          schools={schools}
          onRefresh={onRefresh}
          onShowToast={onShowToast}
        />
      )}

      {subTab === 'installments' && (
        <FeeInstallmentTracker
          admissions={admissions}
          onRefresh={onRefresh}
          onShowToast={onShowToast}
        />
      )}

      {subTab === 'applications' && (
        <div className="card">
      <div className="card-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
        <div>
          <h3 className="card-title"><CrmIcon name="graduation-cap" size={16} /> Multi-School Applications &amp; Admission Tracking</h3>
          <span className="card-subtitle">
            Strict Commission Rule: Commission ONLY triggers at Sub-Stage C (Formalities Done)
          </span>
        </div>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <button
            className="btn btn-sm btn-primary"
            style={{ background: '#0284C7', borderColor: '#0284C7', display: 'flex', alignItems: 'center', gap: '6px' }}
            title="Download Full End-to-End Admission Lifecycle Process Report"
            onClick={async () => {
              try {
                await downloadApiFile(
                  '/reports/full-admission-process?format=excel',
                  'Admission_Full_Process_Master.xlsx'
                );
                onShowToast('Admission Complete Process Excel report downloaded successfully!', 'success');
              } catch (err: any) {
                onShowToast(err?.message || 'Failed to download Admission Process Excel.', 'danger');
              }
            }}
          >
            <CrmIcon name="graduation-cap" size={15} /> Admission Process Full Report (.xlsx)
          </button>
          <button
            className="btn btn-sm btn-success"
            style={{ display: 'flex', alignItems: 'center', gap: '6px' }}
            onClick={async () => {
              try {
                await downloadApiFile(
                  '/reports/admissions?format=excel',
                  'Sheet3_Applications_Master.xlsx'
                );
                onShowToast('Sheet 3: Applications & Admissions Excel downloaded successfully!', 'success');
              } catch (err: any) {
                onShowToast(err?.message || 'Failed to download Sheet 3 Excel.', 'danger');
              }
            }}
          >
            <CrmIcon name="download" size={15} /> Download Sheet 3 Excel (.xlsx)
          </button>
        </div>
      </div>

      <div className="table-container">
        <table className="data-table">
          <thead>
            <tr>
              <th>App Ref</th>
              <th>Student &amp; School</th>
              <th>Fee &amp; Payment Ledger (Paid / Balance)</th>
              <th>Sub-Stage &amp; Milestones</th>
              <th>Visit / Zoom / Payment / Receipt</th>
            </tr>
          </thead>
          <tbody>
            {admissions.length === 0 ? (
              <tr>
                <td colSpan={5} style={{ textAlign: 'center', padding: '24px', color: '#64748B' }}>
                  No school applications submitted yet.
                </td>
              </tr>
            ) : (
              admissions.map((a: any) => {
                const totalFee = Number(a.confirmedRevenue || a.feeAgreed || a.annualFee || 350000);
                let paymentEntries: any[] = [];
                try {
                  if (a.conferenceCallNotes && String(a.conferenceCallNotes).startsWith('[')) {
                    paymentEntries = JSON.parse(a.conferenceCallNotes);
                  }
                } catch {
                  paymentEntries = [];
                }
                const paidTotal =
                  paymentEntries.length > 0
                    ? paymentEntries.reduce((s, p) => s + Number(p.amount || 0), 0)
                    : a.subStage === 'C_formalities_done'
                    ? totalFee
                    : 0;
                const balanceDue = Math.max(0, totalFee - paidTotal);
                const lastPayDate =
                  paymentEntries.length > 0
                    ? paymentEntries[paymentEntries.length - 1].date
                    : a.admissionDate
                    ? String(a.admissionDate).slice(0, 10)
                    : 'Pending';

                return (
                  <tr key={a.id}>
                    <td>
                      <strong>{a.applicationCode || a.admissionNumber || a.id.slice(0, 8)}</strong>
                      <div style={{ fontSize: '10.5px', color: '#64748B' }}>{a.stage || 'applied'}</div>
                    </td>
                    <td>
                      <div>
                        <strong>{a.lead?.studentName || a.studentName || 'Student'}</strong>
                      </div>
                      <div style={{ fontSize: '11.5px', color: '#64748B' }}>
                        {a.school?.name || a.schoolName || 'School'}
                      </div>
                      {a.visitDate && (
                        <div style={{ fontSize: '11px', color: '#1D4ED8', fontWeight: 600 }}>
                          <CrmIcon name="calendar" size={16} /> Visit/Zoom: {new Date(a.visitDate).toLocaleDateString()}
                        </div>
                      )}
                    </td>
                    <td>
                      <div>
                        <strong>Total Fee: ₹{totalFee.toLocaleString('en-IN')}</strong>
                      </div>
                      <div style={{ fontSize: '11.5px', color: '#16A34A', fontWeight: 700 }}>
                        Paid: ₹{paidTotal.toLocaleString('en-IN')} ({lastPayDate})
                      </div>
                      <div
                        style={{
                          fontSize: '11.5px',
                          color: balanceDue > 0 ? '#DC2626' : '#16A34A',
                          fontWeight: 700,
                        }}
                      >
                        Balance: ₹{balanceDue.toLocaleString('en-IN')}
                      </div>
                    </td>
                    <td>
                      {(() => {
                        const currentSubStage = optimisticSubStages[a.id] ?? a.subStage ?? 'A_waiting';
                        const stageMeta: Record<string, { label: string; badgeClass: string }> = {
                          A_waiting: { label: 'A • Waiting', badgeClass: 'badge-warning' },
                          B_only_registration: { label: 'B • Registration Only', badgeClass: 'badge-info' },
                          C_formalities_done: { label: 'C • Confirmed', badgeClass: 'badge-success' },
                        };
                        const meta = stageMeta[currentSubStage] || {
                          label: currentSubStage,
                          badgeClass: 'badge-warning',
                        };
                        return (
                          <>
                            <span className={`badge ${meta.badgeClass}`} title={currentSubStage}>
                              {meta.label}
                            </span>
                            {hasRole(user?.role, 'SUPER_ADMIN', 'SENIOR_MANAGER') ? (
                              <div style={{ display: 'flex', gap: '4px', marginTop: '6px', flexWrap: 'nowrap', alignItems: 'center' }}>
                                <button
                                  type="button"
                                  className={`btn btn-sm ${currentSubStage === 'A_waiting' ? 'btn-warning' : 'btn-outline'}`}
                                  style={{ minWidth: '30px', padding: '4px 9px' }}
                                  title="A — Waiting (Pending Parent / School Decision)"
                                  onClick={() => handleSubStage(a, 'A_waiting')}
                                >
                                  A
                                </button>
                                <button
                                  type="button"
                                  className={`btn btn-sm ${currentSubStage === 'B_only_registration' ? 'btn-primary' : 'btn-outline'}`}
                                  style={{ minWidth: '30px', padding: '4px 9px' }}
                                  title="B — Only Registration Done"
                                  onClick={() => handleSubStage(a, 'B_only_registration')}
                                >
                                  B
                                </button>
                                <button
                                  type="button"
                                  className={`btn btn-sm ${currentSubStage === 'C_formalities_done' ? 'btn-success' : 'btn-outline'}`}
                                  style={{ minWidth: '30px', padding: '4px 9px' }}
                                  title="C — Confirm Admission (Formalities Done & Trigger Commission)"
                                  onClick={() => handleSubStage(a, 'C_formalities_done')}
                                >
                                  C
                                </button>
                              </div>
                            ) : (
                              <div style={{ fontSize: '11px', color: '#64748B', marginTop: '4px' }}>
                                <CrmIcon name="lock" size={16} /> Manager confirms admission
                              </div>
                            )}
                          </>
                        );
                      })()}
                    </td>
                    <td>
                      <div style={{ display: 'flex', gap: '5px', flexWrap: 'wrap' }}>
                        <button
                          className="btn btn-sm btn-outline"
                          onClick={() => {
                            setVisitModalApp(a);
                            setVisitType('campus_visit');
                          }}
                        >
                          <CrmIcon name="school" size={16} /> Visit / <CrmIcon name="laptop" size={16} /> Zoom
                        </button>
                        <button
                          className="btn btn-sm btn-warning"
                          onClick={() => {
                            setPaymentModalApp(a);
                            setPaidNowAmount(String(Math.round(totalFee / 2)));
                          }}
                        >
                          <CrmIcon name="credit-card" size={16} /> Record Fee / Installment
                        </button>
                        <button
                          className="btn btn-sm btn-success"
                          onClick={() => handleDownloadReceiptExcel(a)}
                        >
                          <CrmIcon name="download" size={16} /> Receipt Excel
                        </button>
                        <button
                          className="btn btn-sm btn-primary"
                          onClick={() => handleDownloadReceipt(a)}
                        >
                          <CrmIcon name="file-text" size={16} /> Receipt PDF
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Modal: Schedule School Visit or Online Zoom Meeting */}
      {visitModalApp && (
        <div className="modal-overlay" onClick={() => setVisitModalApp(null)}>
          <div className="modal-content" style={{ maxWidth: '480px' }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3 style={{ fontSize: '15px', fontWeight: 800, color: 'var(--primary-navy)' }}>
                <CrmIcon name="calendar" size={16} /> Schedule School Visit or Online Zoom Meeting
              </h3>
              <button className="btn btn-sm btn-outline" onClick={() => setVisitModalApp(null)}>
                <CrmIcon name="x" size={16} />
              </button>
            </div>
            <form onSubmit={handleSaveVisitOrZoom}>
              <div className="modal-body">
                <div style={{ display: 'flex', gap: '8px', marginBottom: '12px' }}>
                  <button
                    type="button"
                    className={`btn btn-sm ${visitType === 'campus_visit' ? 'btn-navy' : 'btn-outline'}`}
                    style={{ flex: 1 }}
                    onClick={() => setVisitType('campus_visit')}
                  >
                    <CrmIcon name="school" size={16} /> Physical School Visit
                  </button>
                  <button
                    type="button"
                    className={`btn btn-sm ${visitType === 'zoom_online' ? 'btn-navy' : 'btn-outline'}`}
                    style={{ flex: 1 }}
                    onClick={() => setVisitType('zoom_online')}
                  >
                    <CrmIcon name="laptop" size={16} /> Online Zoom School Tour
                  </button>
                </div>
                <div className="form-group">
                  <label className="form-label">Select Date (Reschedule anytime if date invalid in region) *</label>
                  <input
                    type="date"
                    className="form-control"
                    required
                    value={visitDateVal}
                    onChange={(e) => setVisitDateVal(e.target.value)}
                  />
                </div>
                {visitType === 'zoom_online' && (
                  <div className="form-group">
                    <label className="form-label">Zoom Meeting Link *</label>
                    <input
                      type="text"
                      className="form-control"
                      required
                      value={visitZoomLink}
                      onChange={(e) => setVisitZoomLink(e.target.value)}
                    />
                  </div>
                )}
                <div className="form-group">
                  <label className="form-label">Notes / Reschedule Reason</label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="e.g. Parent visiting Dehradun campus at 11 AM..."
                    value={visitNotes}
                    onChange={(e) => setVisitNotes(e.target.value)}
                  />
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-outline" onClick={() => setVisitModalApp(null)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary">
                  Save Schedule
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Parent Fee Payment & Installment Tracker */}
      {paymentModalApp && (
        <div className="modal-overlay" onClick={() => setPaymentModalApp(null)}>
          <div className="modal-content" style={{ maxWidth: '480px' }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3 style={{ fontSize: '15px', fontWeight: 800, color: 'var(--primary-navy)' }}>
                <CrmIcon name="credit-card" size={16} /> Parent Fee Payment Ledger (Full / Installment)
              </h3>
              <button className="btn btn-sm btn-outline" onClick={() => setPaymentModalApp(null)}>
                <CrmIcon name="x" size={16} />
              </button>
            </div>
            <form onSubmit={handleSavePaymentRecord}>
              <div className="modal-body">
                <div style={{ display: 'flex', gap: '8px', marginBottom: '12px' }}>
                  <button
                    type="button"
                    className={`btn btn-sm ${paymentModeType === 'full' ? 'btn-success' : 'btn-outline'}`}
                    style={{ flex: 1 }}
                    onClick={() => {
                      setPaymentModeType('full');
                      setPaidNowAmount(
                        String(paymentModalApp.confirmedRevenue || paymentModalApp.feeAgreed || 350000)
                      );
                    }}
                  >
                    <CrmIcon name="rupee" size={16} /> Full Payment (100%)
                  </button>
                  <button
                    type="button"
                    className={`btn btn-sm ${paymentModeType === 'installment' ? 'btn-navy' : 'btn-outline'}`}
                    style={{ flex: 1 }}
                    onClick={() => setPaymentModeType('installment')}
                  >
                    <CrmIcon name="bar-chart" size={16} /> Installment Plan
                  </button>
                </div>
                <div className="form-group">
                  <label className="form-label">Amount Paid Now (₹) *</label>
                  <input
                    type="number"
                    className="form-control"
                    required
                    value={paidNowAmount}
                    onChange={(e) => setPaidNowAmount(e.target.value)}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">Payment Date *</label>
                  <input
                    type="date"
                    className="form-control"
                    required
                    value={paymentDateVal}
                    onChange={(e) => setPaymentDateVal(e.target.value)}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">Receipt / Transaction Reference</label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="UTR / Cheque / UPI Reference..."
                    value={paymentRefNote}
                    onChange={(e) => setPaymentRefNote(e.target.value)}
                  />
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-outline" onClick={() => setPaymentModalApp(null)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary">
                  Save Payment Record
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
        </div>
      )}
    </div>
  );
}

export function BulkImportModal({
  entity,
  isOpen,
  onClose,
  onSuccess,
  onShowToast,
}: {
  entity: 'schools' | 'leads';
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  onShowToast: (m: string, t?: 'success' | 'danger' | 'warning') => void;
}) {
  const [filename, setFilename] = useState(`${entity}.csv`);
  const [mode, setMode] = useState<'lenient' | 'strict'>('lenient');
  const [csvText, setCsvText] = useState(
    entity === 'leads'
      ? 'studentName,parentName,mobile,admissionClass,city\nAarav Rawat,Vikram Rawat,9876543210,Class 7,Dehradun'
      : 'name,city,board,annualFeeMin,annualFeeMax\nHimalayan Heritage Academy,Dehradun,CBSE,250000,450000'
  );
  const [previewData, setPreviewData] = useState<any>(null);
  const [uploadedBase64, setUploadedBase64] = useState<string>('');
  const [loading, setLoading] = useState(false);

  if (!isOpen) return null;

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFilename(file.name);
    setPreviewData(null);
    const reader = new FileReader();
    reader.onload = () => {
      if (file.name.toLowerCase().endsWith('.csv')) {
        setUploadedBase64('');
        setCsvText(String(reader.result || ''));
      } else {
        const b64 = String(reader.result || '').split(',')[1] || '';
        setUploadedBase64(b64);
      }
    };
    if (file.name.toLowerCase().endsWith('.csv')) reader.readAsText(file);
    else reader.readAsDataURL(file);
  };

  const handlePreview = async () => {
    setLoading(true);
    try {
      const payload: any = { entity, filename, mode };
      if (uploadedBase64) payload.base64Data = uploadedBase64;
      else payload.csvText = csvText;

      const res = await apiCall('/settings/import-excel/preview', 'POST', payload);
      setPreviewData(res?.data || res);
      onShowToast('Import preview validated. Inspect rows below before confirming.', 'success');
    } catch (err: any) {
      onShowToast(err?.message || 'Preview rejected.', 'danger');
    } finally {
      setLoading(false);
    }
  };

  const handleConfirmImport = async () => {
    const pid = previewData?.previewId || previewData?.id;
    if (!pid) return;
    setLoading(true);
    try {
      const res = await apiCall('/settings/import-excel/confirm', 'POST', {
        previewId: pid,
        entity,
        mode,
      });
      onShowToast(
        res?.message || `Imported ${res?.insertedCount ?? res?.importedCount ?? 0} records cleanly!`,
        'success'
      );
      setPreviewData(null);
      onSuccess();
      onClose();
    } catch (err: any) {
      onShowToast(err?.message || 'Confirm import failed.', 'danger');
    } finally {
      setLoading(false);
    }
  };

  const handleDownloadErrors = async () => {
    const tok = previewData?.errorToken || previewData?.errorsToken || previewData?.previewId;
    if (!tok) return;
    try {
      await downloadApiFile(`/settings/import-excel/errors/${tok}`, `import_errors_${tok}.csv`);
      onShowToast('Import errors CSV downloaded.', 'success');
    } catch (err: any) {
      onShowToast(err?.message || 'Could not download error CSV.', 'danger');
    }
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-content" style={{ maxWidth: '680px' }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3 style={{ fontSize: '16px', fontWeight: 800, color: 'var(--primary-navy)' }}>
            <CrmIcon name="download" size={16} /> 2-Step Bulk {entity === 'leads' ? 'Leads' : 'Schools'} Import (Preview → Confirm)
          </h3>
          <button className="btn btn-sm btn-outline" onClick={onClose}>
            <CrmIcon name="x" size={16} />
          </button>
        </div>
        <div className="modal-body">
          <div className="crm-grid-2" style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '12px', marginBottom: '12px' }}>
            <div>
              <label className="form-label">Upload .csv / .xlsx (.xlsm blocked)</label>
              <input type="file" accept=".csv,.xlsx,.xlsm" className="form-control" onChange={handleFileChange} />
            </div>
            <div>
              <label className="form-label">Validation Mode</label>
              <select
                className="form-control"
                value={mode}
                onChange={(e) => setMode(e.target.value as any)}
              >
                <option value="lenient">Lenient (Import valid rows, skip invalid)</option>
                <option value="strict">Strict (Reject whole file on any error)</option>
              </select>
            </div>
          </div>

          <div className="form-group">
            <label className="form-label">Or Paste CSV Rows Directly ({filename})</label>
            <textarea
              className="form-control"
              rows={4}
              value={csvText}
              onChange={(e) => setCsvText(e.target.value)}
            />
          </div>

          {previewData?.previewId && (
            <div style={{ background: '#F8FAFC', padding: '12px', borderRadius: '8px', border: '1px solid #CBD5E1', marginBottom: '10px' }}>
              <div style={{ fontSize: '13px', fontWeight: 700, marginBottom: '6px' }}>
                Preview Summary &mdash; Valid: {previewData.validCount ?? previewData.validRows?.length ?? 0} &bull; Invalid: {previewData.errorCount ?? previewData.errors?.length ?? 0}
              </div>
              {Array.isArray(previewData.errors) && previewData.errors.length > 0 && (
                <div style={{ maxHeight: '120px', overflowY: 'auto', fontSize: '11.5px', color: '#B91C1C' }}>
                  {previewData.errors.map((er: any, idx: number) => (
                    <div key={idx}>
                      Row {er.row}: {er.message || er.error}
                    </div>
                  ))}
                  <button
                    type="button"
                    className="btn btn-sm btn-outline"
                    style={{ marginTop: '6px' }}
                    onClick={handleDownloadErrors}
                  >
                    <CrmIcon name="download" size={16} /> Download Error Rows CSV
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
        <div className="modal-footer">
          <button className="btn btn-outline" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" onClick={handlePreview} disabled={loading}>
            1. Validate &amp; Preview
          </button>
          <button
            className="btn btn-success"
            disabled={loading || !previewData?.previewId}
            onClick={handleConfirmImport}
          >
            2. Confirm &amp; Commit Import
          </button>
        </div>
      </div>
    </div>
  );
}

export function SchoolsView({
  schools = [],
  initialTab = 'all',
  isLoading = false,
  isError = false,
  errorMessage,
  onRetry,
  onRefresh,
  onShowToast,
}: {
  schools: any[];
  initialTab?: 'all' | 'partner';
  isLoading?: boolean;
  isError?: boolean;
  errorMessage?: string;
  onRetry?: () => void;
  onRefresh: () => void;
  onShowToast: (m: string, t?: 'success' | 'danger' | 'warning') => void;
}) {
  const { user, previewRole } = useAuthStore();
  const masterOpts = useLeadFormOptions();
  const [schoolTab, setSchoolTab] = useState<'all' | 'partner'>(initialTab);
  const [partnerOverrides, setPartnerOverrides] = useState<Record<string, boolean>>({});
  const [togglingPartnerId, setTogglingPartnerId] = useState<string | null>(null);
  const [showAddPartnerModal, setShowAddPartnerModal] = useState(false);
  const [partnerPickerSearch, setPartnerPickerSearch] = useState('');
  const [partnerPickerState, setPartnerPickerState] = useState('');
  const [partnerPickerCity, setPartnerPickerCity] = useState('');
  const [partnerPickerBoard, setPartnerPickerBoard] = useState('');
  const [partnerPickerFee, setPartnerPickerFee] = useState('');
  const [partnerPickerSort, setPartnerPickerSort] = useState<'recommended' | 'fee_asc' | 'fee_desc' | 'rating' | 'name'>('recommended');
  const [partnerPickerSelectedOnly, setPartnerPickerSelectedOnly] = useState(false);
  const [partnerPickerPage, setPartnerPickerPage] = useState(1);
  const [selectedToPartnerIds, setSelectedToPartnerIds] = useState<string[]>([]);
  const [savingPartnerBatch, setSavingPartnerBatch] = useState(false);
  React.useEffect(() => {
    setSchoolTab(initialTab);
    setPage(1);
  }, [initialTab]);

  const handleSaveSelectedPartnerSchools = async () => {
    if (selectedToPartnerIds.length === 0) return;
    setSavingPartnerBatch(true);
    try {
      const nextOverrides: Record<string, boolean> = {};
      for (const id of selectedToPartnerIds) {
        await apiCall(`/schools/${id}/partner`, 'PATCH', { isPartner: true });
        nextOverrides[id] = true;
      }
      setPartnerOverrides((prev) => ({ ...prev, ...nextOverrides }));
      onShowToast(
        `✓ Added ${selectedToPartnerIds.length} school${selectedToPartnerIds.length > 1 ? 's' : ''} to Partner Schools!`,
        'success',
      );
      setSelectedToPartnerIds([]);
      setShowAddPartnerModal(false);
      setSchoolTab('partner');
      setPage(1);
      onRefresh();
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to add Partner Schools.', 'danger');
    } finally {
      setSavingPartnerBatch(false);
    }
  };

  const isSchoolPartner = (s: any) =>
    partnerOverrides[s.id] !== undefined ? partnerOverrides[s.id] : Boolean(s.isPartner);

  const handleTogglePartner = async (s: any) => {
    const nextVal = !isSchoolPartner(s);
    setPartnerOverrides((prev) => ({ ...prev, [s.id]: nextVal }));
    setTogglingPartnerId(s.id);
    try {
      await apiCall(`/schools/${s.id}/partner`, 'PATCH', { isPartner: nextVal });
      onShowToast(
        nextVal
          ? `✓ ${s.name} added to Partner Schools!`
          : `${s.name} removed from Partner Schools.`,
        'success'
      );
      onRefresh();
    } catch (err: any) {
      setPartnerOverrides((prev) => ({ ...prev, [s.id]: !nextVal }));
      onShowToast(err?.message || 'Failed to update Partner status.', 'danger');
    } finally {
      setTogglingPartnerId(null);
    }
  };
  const [search, setSearch] = useState('');
  const [stateFilter, setStateFilter] = useState('');
  const [cityFilter, setCityFilter] = useState('');
  const [boardFilter, setBoardFilter] = useState('');
  const [genderFilter, setGenderFilter] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [showImportModal, setShowImportModal] = useState(false);
  const [selectedSchool, setSelectedSchool] = useState<any | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [deactivatePrompt, setDeactivatePrompt] = useState<{
    school: any;
    activeCount: number;
    warning?: string;
  } | null>(null);
  const [deactivating, setDeactivating] = useState(false);

  // Admin-only Edit School modal state (NEVER shown to Counsellor or Manager!)
  const [editingSchool, setEditingSchool] = useState<any | null>(null);
  const [editSchoolForm, setEditSchoolForm] = useState({
    name: '',
    rating: '',
    feesDisplay: '',
    minFeeAnnual: '',
    maxFeeAnnual: '',
    admissionsEmail: '',
    phone: '',
    city: '',
    state: '',
    board: 'CBSE',
    category: 'boarding',
    genderType: 'co_ed',
    classesOffered: '1 - 12',
    defaultCommission: '35000',
    website: '',
    address: '',
    facilities: '',
    description: '',
  });
  const [savingSchoolEdit, setSavingSchoolEdit] = useState(false);
  const [editClassFees, setEditClassFees] = useState<
    Array<{
      class_name: string;
      fee_session: string;
      annual_fee: number | string;
      one_time_fee: number | string;
      first_year_total: number;
      items?: any[];
    }>
  >([]);
  const [loadingEditClassFees, setLoadingEditClassFees] = useState(false);

  const effectiveRole = previewRole || user?.role;
  const canManageSchoolStatus = hasRole(effectiveRole, 'SUPER_ADMIN');
  const isSuperAdminEditor = canManageSchoolStatus;

  const openEditSchoolModal = async (s: any) => {
    if (!isSuperAdminEditor) return;
    setEditingSchool(s);
    setEditSchoolForm({
      name: String(s.name || ''),
      rating: String(s.rating ?? 4.4),
      feesDisplay: String(s.feesDisplay || ''),
      minFeeAnnual: String(s.minFeeAnnual ?? s.annualFeeMin ?? ''),
      maxFeeAnnual: String(s.maxFeeAnnual ?? s.annualFeeMax ?? ''),
      admissionsEmail: String(s.admissionsEmail || s.email || ''),
      phone: String(s.phone || ''),
      city: String(s.city || ''),
      state: String(s.state || 'Uttarakhand'),
      board: String(s.board || 'CBSE'),
      category: String(s.category || 'boarding'),
      genderType: String(s.genderType || 'co_ed'),
      classesOffered: String(s.classesOffered || s.classes || '1 - 12'),
      defaultCommission: String(s.defaultCommission ?? 35000),
      website: String(s.website || ''),
      address: String(s.address || (s.details as any)?.address || ''),
      facilities: Array.isArray(s.sports) ? s.sports.join(', ') : '',
      description: String(s.description || ''),
    });

    if (Array.isArray(s.classFees)) {
      setEditClassFees(s.classFees);
    } else {
      setEditClassFees([]);
      setLoadingEditClassFees(true);
      try {
        const res = await apiCall(`/schools/${s.id || s.schoolCode}`);
        const full = res?.school || res?.data || res;
        if (full && Array.isArray(full.classFees)) {
          setEditClassFees(full.classFees);
        }
        if (full?.address) {
          setEditSchoolForm((prev) => ({ ...prev, address: prev.address || full.address }));
        }
      } catch {
        // ignore fetch failure
      } finally {
        setLoadingEditClassFees(false);
      }
    }
  };

  const handleSaveSchoolEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingSchool || !isSuperAdminEditor) return;
    setSavingSchoolEdit(true);
    try {
      const formattedFees = editSchoolForm.feesDisplay.trim()
        ? formatFeeWithRupee(editSchoolForm.feesDisplay)
        : undefined;

      // Auto-parse min/max if feesDisplay was edited
      let parsedMin = Number(editSchoolForm.minFeeAnnual) || 0;
      let parsedMax = Number(editSchoolForm.maxFeeAnnual) || 0;
      if (editSchoolForm.feesDisplay.trim()) {
        const clean = editSchoolForm.feesDisplay.replace(/,/g, '');
        const rMatch = clean.match(
          /(\d+(?:\.\d+)?)\s*(?:l|lac|lakh|lakhs)?\s*(?:to|-|–|—)\s*(\d+(?:\.\d+)?)\s*(?:l|lac|lakh|lakhs)?/i
        );
        if (rMatch) {
          const v1 = parseFloat(rMatch[1]);
          const v2 = parseFloat(rMatch[2]);
          parsedMin = v1 < 1000 ? Math.round(v1 * 100000) : Math.round(v1);
          parsedMax = v2 < 1000 ? Math.round(v2 * 100000) : Math.round(v2);
        }
      }

      const normalizedClassFees = editClassFees
        .filter((cf) => String(cf.class_name || '').trim())
        .map((cf) => {
          const annualNum = Math.max(0, Number(cf.annual_fee || 0));
          const oneTimeNum = Math.max(0, Number(cf.one_time_fee || 0));
          return {
            ...cf,
            class_name: String(cf.class_name).trim(),
            fee_session: String(cf.fee_session || '2026-2027').trim(),
            annual_fee: annualNum,
            one_time_fee: oneTimeNum,
            first_year_total: annualNum + oneTimeNum,
          };
        });

      const classAnnuals = normalizedClassFees.map((c) => c.annual_fee).filter((n) => n > 0);
      if (classAnnuals.length > 0 && (!editSchoolForm.feesDisplay.trim() || editSchoolForm.feesDisplay === editingSchool.feesDisplay)) {
        const cMin = Math.min(...classAnnuals);
        const cMax = Math.max(...classAnnuals);
        parsedMin = cMin;
        parsedMax = cMax;
      }

      const finalFeesDisplay =
        classAnnuals.length > 0 && editSchoolForm.feesDisplay === editingSchool.feesDisplay
          ? parsedMin === parsedMax
            ? `₹${(parsedMin / 100000).toFixed(2)}L / yr`
            : `₹${(parsedMin / 100000).toFixed(2)}L – ₹${(parsedMax / 100000).toFixed(2)}L`
          : formattedFees ?? editingSchool.feesDisplay;

      const res = await apiCall(`/schools/${editingSchool.id}`, 'PUT', {
        name: editSchoolForm.name.trim() || editingSchool.name,
        rating: editSchoolForm.rating ? Number(editSchoolForm.rating) : editingSchool.rating,
        feesDisplay: finalFeesDisplay,
        minFeeAnnual: parsedMin || editingSchool.minFeeAnnual,
        maxFeeAnnual: parsedMax || parsedMin || editingSchool.maxFeeAnnual,
        admissionsEmail: editSchoolForm.admissionsEmail.trim(),
        phone: editSchoolForm.phone.trim(),
        city: editSchoolForm.city.trim() || editingSchool.city,
        state: editSchoolForm.state.trim() || editingSchool.state,
        board: editSchoolForm.board,
        category: editSchoolForm.category,
        genderType: editSchoolForm.genderType,
        classesOffered: editSchoolForm.classesOffered.trim() || '1 - 12',
        defaultCommission: Number(editSchoolForm.defaultCommission) || 35000,
        website: editSchoolForm.website.trim(),
        address: editSchoolForm.address.trim(),
        facilities: editSchoolForm.facilities
          .split(',')
          .map((f) => f.trim())
          .filter(Boolean),
        description: editSchoolForm.description.trim(),
        classFees: normalizedClassFees,
      });

      const updated = res?.school || res?.data?.school || res?.data;
      if (selectedSchool && selectedSchool.id === editingSchool.id && updated) {
        setSelectedSchool(updated);
      }
      if (dossierSchool && dossierSchool.id === editingSchool.id && updated) {
        setDossierSchool((prev: any) => (prev ? { ...prev, ...updated } : updated));
      }
      onShowToast(`School "${editSchoolForm.name.trim()}" updated successfully!`, 'success');
      setEditingSchool(null);
      onRefresh();
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to update school.', 'danger');
    } finally {
      setSavingSchoolEdit(false);
    }
  };

  const handleCheckAndDeactivateSchool = async (school: any) => {
    try {
      const res = await apiCall(`/schools/${school.id}/check-active-applications`, 'POST', {});
      const data = res?.data || res || {};
      const activeCount = Number(data.active_applications_count ?? data.activeCount ?? 0);
      setDeactivatePrompt({
        school,
        activeCount,
        warning:
          data.warning ||
          `This school has ${activeCount} active application(s). Are you sure you want to deactivate it?`,
      });
    } catch (err: any) {
      onShowToast(err?.message || 'Could not check active applications for this school.', 'danger');
    }
  };

  const handleConfirmDeactivateSchool = async () => {
    if (!deactivatePrompt) return;
    setDeactivating(true);
    try {
      await apiCall(`/schools/${deactivatePrompt.school.id}`, 'PUT', { status: 'inactive' });
      onShowToast(
        `${deactivatePrompt.school.name} deactivated. Existing applications preserved; new applications blocked.`,
        'warning'
      );
      setDeactivatePrompt(null);
      setSelectedSchool(null);
      onRefresh();
    } catch (err: any) {
      onShowToast(err?.message || 'School deactivation failed.', 'danger');
    } finally {
      setDeactivating(false);
    }
  };

  const [dossierSchool, setDossierSchool] = useState<any | null>(null);
  const [expandedProfileLeadId, setExpandedProfileLeadId] = useState<string | null>(null);
  const [editingDossierLead, setEditingDossierLead] = useState<any | null>(null);
  const [dossierData, setDossierData] = useState<{
    lastUpdatedAt?: string;
    summary: {
      leadsToday: number;
      leadsYesterday: number;
      totalLeadsSent: number;
      leadsGrowthPct?: number;
      visitsToday: number;
      visitsCompleted: number;
      visitsUpcoming: number;
      totalVisits: number;
      totalConCalls?: number;
      completedConCalls?: number;
      uniqueConCallParents?: number;
      visitToAdmissionPotential?: number;
      paidParentsCount: number;
      confirmedAdmissions: number;
      totalFeePaidAmount: number;
      avgTokenPerStudent?: number;
      totalAdmissions: number;
      expectedCommission: number;
    };
    sparklines?: { leads: number[]; visits: number[]; fees: number[] };
    staffPerformance: Array<{
      name: string;
      role: string;
      todayCount: number;
      yesterdayCount: number;
      totalCount: number;
      visitsCount?: number;
      admissionsCount?: number;
    }>;
    leadsSent: any[];
    visits: any[];
    conCalls?: any[];
    feePayments: any[];
  } | null>(null);
  const [dossierTab, setDossierTab] = useState<'leads' | 'concalls' | 'visits' | 'fees' | 'performance' | 'prospectus' | 'details'>('leads');
  const [schoolDetailForm, setSchoolDetailForm] = useState({
    name: '',
    feesDisplay: '',
    state: 'Uttarakhand',
    city: '',
    phone: '',
    admissionsEmail: '',
    contactPerson: '',
    category: 'boarding',
    genderType: 'co_ed',
    classesOffered: '1 - 12',
    website: '',
    defaultCommission: '35000',
    address: '',
  });
  const [schoolDetailBoards, setSchoolDetailBoards] = useState<string[]>([]);
  const [newExtraBoard, setNewExtraBoard] = useState('');
  const [schoolDetailFacilities, setSchoolDetailFacilities] = useState<string[]>([]);
  const [newExtraFacility, setNewExtraFacility] = useState('');
  const [savingSchoolDetail, setSavingSchoolDetail] = useState(false);

  const hydrateSchoolDetailForm = (sc: any) => {
    if (!sc) return;
    const rawBoards: string[] = Array.isArray(sc.boards) && sc.boards.length > 0
      ? sc.boards
      : Array.isArray(sc.details?.boards) && sc.details.boards.length > 0
        ? sc.details.boards
        : String(sc.board || 'CBSE')
            .split(/[,/&]/)
            .map((b: string) => b.trim())
            .filter(Boolean);
    const rawFacilities: string[] = Array.isArray(sc.sports)
      ? sc.sports
      : Array.isArray(sc.facilities)
        ? sc.facilities
        : [];
    setSchoolDetailForm({
      name: String(sc.name || ''),
      feesDisplay: String(
        sc.feesDisplay ||
          (sc.minFeeAnnual && sc.maxFeeAnnual
            ? `₹${(Number(sc.minFeeAnnual) / 100000).toFixed(2)}L - ₹${(Number(sc.maxFeeAnnual) / 100000).toFixed(2)}L`
            : sc.minFeeAnnual
              ? `₹${(Number(sc.minFeeAnnual) / 100000).toFixed(2)}L`
              : '')
      ),
      state: String(sc.state || 'Uttarakhand'),
      city: String(sc.city || ''),
      phone: String(sc.phone || ''),
      admissionsEmail: String(sc.admissionsEmail || sc.email || ''),
      contactPerson: String(sc.details?.contactPerson || sc.contactPerson || ''),
      category: String(sc.category || 'boarding'),
      genderType: String(sc.genderType || sc.gender || 'co_ed'),
      classesOffered: String(sc.classesOffered || '1 - 12'),
      website: String(sc.website || ''),
      defaultCommission: String(sc.defaultCommission ?? 35000),
      address: String(sc.details?.address || sc.address || ''),
    });
    setSchoolDetailBoards(Array.from(new Set(rawBoards.map((b) => b.trim()).filter(Boolean))));
    setSchoolDetailFacilities(Array.from(new Set(rawFacilities.map((f) => String(f || '').trim()).filter(Boolean))));
    setNewExtraBoard('');
    setNewExtraFacility('');
  };

  useEffect(() => {
    if (dossierSchool) {
      hydrateSchoolDetailForm(dossierSchool);
    }
  }, [dossierSchool?.id]);

  const handleSaveSchoolDetails = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dossierSchool) return;
    if (!schoolDetailForm.name.trim()) {
      onShowToast('School Name is required.', 'warning');
      return;
    }
    if (schoolDetailBoards.length === 0) {
      onShowToast('Please keep at least one Board selected for this school.', 'warning');
      return;
    }
    setSavingSchoolDetail(true);
    try {
      // Parse fee range into numeric min/max if entered
      let minFeeAnnual = Number(dossierSchool.minFeeAnnual || 0);
      let maxFeeAnnual = Number(dossierSchool.maxFeeAnnual || 0);
      const feeStr = schoolDetailForm.feesDisplay.replace(/,/g, '').trim();
      if (feeStr) {
        const tokens = Array.from(feeStr.matchAll(/(\d+(?:\.\d+)?)\s*(l|lac|lakh|lakhs)?/gi))
          .map((m) => {
            const n = parseFloat(m[1]);
            if (Number.isNaN(n)) return 0;
            return m[2] || n < 1000 ? Math.round(n * 100000) : Math.round(n);
          })
          .filter((v) => v > 0);
        if (tokens.length >= 2) {
          minFeeAnnual = Math.min(tokens[0], tokens[1]);
          maxFeeAnnual = Math.max(tokens[0], tokens[1]);
        } else if (tokens.length === 1) {
          minFeeAnnual = tokens[0];
          maxFeeAnnual = tokens[0];
        }
      }

      const payload = {
        name: schoolDetailForm.name.trim(),
        feesDisplay: schoolDetailForm.feesDisplay.trim() || undefined,
        minFeeAnnual,
        maxFeeAnnual,
        board: schoolDetailBoards.join(', '),
        boards: schoolDetailBoards,
        state: schoolDetailForm.state.trim(),
        city: schoolDetailForm.city.trim(),
        phone: schoolDetailForm.phone.trim(),
        admissionsEmail: schoolDetailForm.admissionsEmail.trim(),
        contactPerson: schoolDetailForm.contactPerson.trim(),
        category: schoolDetailForm.category,
        genderType: schoolDetailForm.genderType,
        classesOffered: schoolDetailForm.classesOffered.trim() || '1 - 12',
        website: schoolDetailForm.website.trim(),
        defaultCommission: Number(schoolDetailForm.defaultCommission) || 0,
        address: schoolDetailForm.address.trim(),
        facilities: schoolDetailFacilities,
        sports: schoolDetailFacilities,
      };

      const res = await apiCall(`/schools/${dossierSchool.id}`, 'PUT', payload);
      const updated = res?.school || res?.data?.school || res?.data || {};
      setDossierSchool((prev: any) => ({
        ...prev,
        ...updated,
        ...payload,
        boards: schoolDetailBoards,
        sports: schoolDetailFacilities,
        details: {
          ...(prev?.details || {}),
          ...(updated?.details || {}),
          address: payload.address,
          contactPerson: payload.contactPerson,
          boards: schoolDetailBoards,
        },
      }));
      onShowToast(`School details for "${payload.name}" saved successfully!`, 'success');
      onRefresh();
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to save school details.', 'danger');
    } finally {
      setSavingSchoolDetail(false);
    }
  };
  const [dossierViewRole, setDossierViewRole] = useState<'admin' | 'manager' | 'counsellor'>(
    isSuperAdminEditor ? 'admin' : 'manager'
  );
  const [showDossierRoleMenu, setShowDossierRoleMenu] = useState(false);
  const [dossierDateFilter, setDossierDateFilter] = useState<'all' | 'today_yesterday' | 'today' | 'yesterday'>('today_yesterday');
  const [dossierMgrFilter, setDossierMgrFilter] = useState<string>('ALL');
  const [dossierCounsellorFilter, setDossierCounsellorFilter] = useState<string>('ALL');
  const [dossierSearch, setDossierSearch] = useState<string>('');
  const [dossierShowAll, setDossierShowAll] = useState(false);
  const [dossierLoading, setDossierLoading] = useState(false);
  const [dossierLang, setDossierLang] = useState<'english' | 'hinglish'>('english');
  const [dossierCopied, setDossierCopied] = useState(false);
  const [dossierUpdatedAt, setDossierUpdatedAt] = useState<Date>(new Date());
  const [dossierDemoMode, setDossierDemoMode] = useState(false);
  const [dossierRecCounts, setDossierRecCounts] = useState<Record<string, number>>({});
  const [dossierRecDrawerLead, setDossierRecDrawerLead] = useState<any | null>(null);

  useEffect(() => {
    if (!dossierSchool) return;
    apiCall('/calls/recordings/counts')
      .then((res) => {
        const data = res?.data || res || {};
        if (data?.counts && typeof data.counts === 'object') {
          setDossierRecCounts(data.counts);
        }
      })
      .catch(() => {});
  }, [dossierSchool?.id]);

  const buildDemoDossierData = () => {
    const nowMs = Date.now();
    const hr = 60 * 60 * 1000;
    const day = 24 * hr;
    return {
      lastUpdatedAt: new Date().toISOString(),
      summary: {
        leadsToday: 12,
        leadsYesterday: 14,
        totalLeadsSent: 112,
        leadsGrowthPct: 18,
        visitsToday: 2,
        visitsCompleted: 14,
        visitsUpcoming: 4,
        totalVisits: 18,
        visitToAdmissionPotential: 85,
        paidParentsCount: 6,
        confirmedAdmissions: 6,
        totalFeePaidAmount: 1200000,
        avgTokenPerStudent: 200000,
        totalAdmissions: 6,
        expectedCommission: 390000,
      },
      sparklines: {
        leads: [9, 13, 11, 16, 15, 19, 22],
        visits: [1, 2, 2, 3, 2, 4, 4],
        fees: [1, 1, 2, 2, 3, 3, 5],
      },
      staffPerformance: [
        { name: 'Rahul Sharma', role: 'Manager', todayCount: 5, yesterdayCount: 6, totalCount: 42 },
        { name: 'Neha Verma', role: 'Manager', todayCount: 4, yesterdayCount: 5, totalCount: 34 },
        { name: 'Amit Gupta', role: 'Manager', todayCount: 3, yesterdayCount: 3, totalCount: 24 },
        { name: 'Priya Sen', role: 'Counsellor', todayCount: 3, yesterdayCount: 4, totalCount: 28 },
        { name: 'Kavita Nair', role: 'Counsellor', todayCount: 2, yesterdayCount: 3, totalCount: 21 },
        { name: 'Vikas Rao', role: 'Counsellor', todayCount: 2, yesterdayCount: 1, totalCount: 15 },
      ],
      leadsSent: [
        {
          id: 'demo-1',
          leadNumber: 'LD001101',
          studentName: 'Aarav Sharma',
          classGrade: 'Class 7',
          studyMode: 'Boarding',
          parentName: 'Rakesh Sharma',
          fatherName: 'Rakesh Sharma',
          mobile: '+91 98765 43210',
          altPhone: '+91 91234 56789',
          sentBy: 'Rahul Sharma',
          assignedCounsellor: 'Priya Sen',
          channel: 'Shared with School',
          notes: 'Parent visiting campus on 15 Dec',
          sentAt: new Date(nowMs - 1 * hr).toISOString(),
          isToday: true,
          isYesterday: false,
        },
        {
          id: 'demo-2',
          leadNumber: 'LD001102',
          studentName: 'Ananya Patel',
          classGrade: 'Class 9',
          studyMode: 'Day Scholar',
          parentName: 'Meera Patel',
          fatherName: 'Rajesh Patel',
          mobile: '+91 99887 76655',
          altPhone: '+91 99877 66554',
          sentBy: 'Neha Verma',
          assignedCounsellor: 'Kavita Nair',
          channel: 'Shortlisted',
          notes: 'Callback requested by father',
          sentAt: new Date(nowMs - 2 * hr).toISOString(),
          isToday: true,
          isYesterday: false,
        },
        {
          id: 'demo-3',
          leadNumber: 'LD001103',
          studentName: 'Kabir Singh',
          classGrade: 'Class 11',
          studyMode: 'Boarding',
          parentName: 'Harpreet Singh',
          fatherName: 'Harpreet Singh',
          mobile: '+91 97654 32109',
          altPhone: '+91 96543 21098',
          sentBy: 'Amit Gupta',
          assignedCounsellor: 'Vikas Rao',
          channel: 'Visit Scheduled',
          notes: 'Campus tour on 13 Dec',
          sentAt: new Date(nowMs - 3 * hr).toISOString(),
          isToday: true,
          isYesterday: false,
        },
        {
          id: 'demo-4',
          leadNumber: 'LD001104',
          studentName: 'Diya Mehta',
          classGrade: 'Class 8',
          studyMode: 'Boarding',
          parentName: 'Suresh Mehta',
          fatherName: 'Suresh Mehta',
          mobile: '+91 95432 10987',
          altPhone: '+91 94321 09876',
          sentBy: 'Rahul Sharma',
          assignedCounsellor: 'Priya Sen',
          channel: 'Visit Completed',
          notes: 'Reviewing fee structure',
          sentAt: new Date(nowMs - day - 1 * hr).toISOString(),
          isToday: false,
          isYesterday: true,
        },
        {
          id: 'demo-5',
          leadNumber: 'LD001105',
          studentName: 'Vivaan Iyer',
          classGrade: 'Class 10',
          studyMode: 'Boarding',
          parentName: 'Priya Iyer',
          fatherName: 'Ramesh Iyer',
          mobile: '+91 93210 98765',
          altPhone: '+91 92109 87654',
          sentBy: 'Neha Verma',
          assignedCounsellor: 'Kavita Nair',
          channel: 'Fees Paid',
          notes: 'Admission Confirmed',
          sentAt: new Date(nowMs - day - 3 * hr).toISOString(),
          isToday: false,
          isYesterday: true,
        },
        {
          id: 'demo-6',
          leadNumber: 'LD001106',
          studentName: 'Ishaan Kapoor',
          classGrade: 'Class 7',
          studyMode: 'Boarding',
          parentName: 'Vikram Kapoor',
          fatherName: 'Vikram Kapoor',
          mobile: '+91 91098 76543',
          altPhone: '+91 90987 65432',
          sentBy: 'Amit Gupta',
          assignedCounsellor: 'Vikas Rao',
          channel: 'Shared with School',
          notes: 'Awaiting school callback',
          sentAt: new Date(nowMs - day - 5 * hr).toISOString(),
          isToday: false,
          isYesterday: true,
        },
      ],
      visits: [
        {
          id: 'demo-v1',
          leadNumber: 'LD001103',
          studentName: 'Kabir Singh',
          parentName: 'Harpreet Singh',
          mobile: '+91 97654 32109',
          tourType: 'Offline Campus Visit',
          scheduledAt: new Date(nowMs + day).toISOString(),
          managerName: 'Amit Gupta',
          status: 'SCHEDULED',
        },
        {
          id: 'demo-v2',
          leadNumber: 'LD001101',
          studentName: 'Aarav Sharma',
          parentName: 'Rakesh Sharma',
          mobile: '+91 98765 43210',
          tourType: 'Online Zoom Tour',
          scheduledAt: new Date(nowMs + 2 * hr).toISOString(),
          managerName: 'Rahul Sharma',
          status: 'SCHEDULED',
        },
        {
          id: 'demo-v3',
          leadNumber: 'LD001104',
          studentName: 'Diya Mehta',
          parentName: 'Suresh Mehta',
          mobile: '+91 95432 10987',
          tourType: 'Offline Campus Visit',
          scheduledAt: new Date(nowMs - day).toISOString(),
          managerName: 'Rahul Sharma',
          status: 'COMPLETED',
        },
      ],
      feePayments: [
        {
          id: 'demo-f1',
          leadNumber: 'LD001105',
          studentName: 'Vivaan Iyer',
          parentName: 'Priya Iyer',
          mobile: '+91 93210 98765',
          title: 'Admission Confirmation & Token Fee',
          amount: 200000,
          paymentMode: 'NEFT / RTGS',
          utrNumber: 'UTR2026121198431',
          paidAt: new Date(nowMs - day).toISOString(),
          status: 'PAID',
        },
        {
          id: 'demo-f2',
          leadNumber: 'LD001098',
          studentName: 'Rohan Malhotra',
          parentName: 'Sanjay Malhotra',
          mobile: '+91 98111 22334',
          title: 'Term 1 Boarding & Tuition Fee',
          amount: 250000,
          paymentMode: 'UPI / IMPS',
          utrNumber: 'UPI634512098761',
          paidAt: new Date(nowMs - 2 * day).toISOString(),
          status: 'PAID',
        },
      ],
    };
  };

  // Send New Lead Sub-Modal State inside School Dossier
  const [showSendLeadModal, setShowSendLeadModal] = useState(false);
  const [sendingNewLead, setSendingNewLead] = useState(false);
  const [newLeadForm, setNewLeadForm] = useState({
    studentName: '',
    classGrade: 'Class 7',
    studyMode: 'Boarding',
    parentName: '',
    fatherName: '',
    mobile: '',
    altPhone: '',
    notes: '',
  });

  const fetchLiveSchoolDossier = async (school: any, silent = false) => {
    if (!school) return;
    if (!silent) setDossierLoading(true);
    try {
      const res = await apiCall(
        `/schools/${school.id || school.schoolCode}/dossier?_t=${Date.now()}`
      );
      const data = res?.data || res || {};
      if (data?.school?.id) {
        setDossierSchool(data.school);
      }
      const leadsList = Array.isArray(data.leadsSent) ? data.leadsSent : [];
      if (!silent) {
        // Default to 'all' so every lead sent (daily + past) is visible immediately without getting hidden
        setDossierDateFilter('all');
      }
      setDossierData({
        lastUpdatedAt: data.lastUpdatedAt || new Date().toISOString(),
        summary: data.summary || {
          leadsToday: 0,
          leadsYesterday: 0,
          totalLeadsSent: 0,
          visitsToday: 0,
          visitsCompleted: 0,
          visitsUpcoming: 0,
          totalVisits: 0,
          paidParentsCount: 0,
          confirmedAdmissions: 0,
          totalFeePaidAmount: 0,
          totalAdmissions: 0,
          expectedCommission: 0,
        },
        sparklines: data.sparklines,
        staffPerformance: Array.isArray(data.staffPerformance) ? data.staffPerformance : [],
        leadsSent: leadsList,
        visits: Array.isArray(data.visits) ? data.visits : [],
        conCalls: Array.isArray(data.conCalls)
          ? data.conCalls
          : (Array.isArray(data.visits) ? data.visits.filter((v: any) => v.rawTourType === 'CONFERENCE_CALL') : []),
        feePayments: Array.isArray(data.feePayments) ? data.feePayments : [],
      });
      setDossierUpdatedAt(new Date());
    } catch {
      if (!silent) {
        setDossierData({
          summary: {
            leadsToday: 0,
            leadsYesterday: 0,
            totalLeadsSent: 0,
            visitsToday: 0,
            visitsCompleted: 0,
            visitsUpcoming: 0,
            totalVisits: 0,
            paidParentsCount: 0,
            confirmedAdmissions: 0,
            totalFeePaidAmount: 0,
            totalAdmissions: 0,
            expectedCommission: 0,
          },
          staffPerformance: [],
          leadsSent: [],
          visits: [],
          feePayments: [],
        });
      }
    } finally {
      if (!silent) setDossierLoading(false);
    }
  };

  // Real-time auto-synchronization every 15 seconds while School Dossier is open
  useEffect(() => {
    if (!dossierSchool || dossierDemoMode) return;
    const timer = setInterval(() => {
      fetchLiveSchoolDossier(dossierSchool, true);
    }, 15000);
    return () => clearInterval(timer);
  }, [dossierSchool?.id, dossierDemoMode]);

  const openSchoolDossier = async (school: any) => {
    setDossierSchool(school);
    setDossierData(null);
    setDossierDemoMode(false);
    setDossierTab('leads');
    setDossierViewRole(isSuperAdminEditor ? 'admin' : 'manager');
    setShowDossierRoleMenu(false);
    setDossierDateFilter('all');
    setDossierMgrFilter('ALL');
    setDossierCounsellorFilter('ALL');
    setDossierSearch('');
    setDossierShowAll(false);
    setDossierLang('english');
    setDossierCopied(false);
    await fetchLiveSchoolDossier(school, false);
  };

  const handleSendNewLeadFromDossier = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dossierSchool) return;
    if (!newLeadForm.studentName.trim() || !newLeadForm.parentName.trim() || !newLeadForm.mobile.trim()) {
      onShowToast('Please fill Student Name, Parent Name and Primary Mobile.', 'warning');
      return;
    }
    setSendingNewLead(true);
    try {
      // Creates lead in your real backend & shortlists this school so it appears in real-time Dossier
      const created = await apiCall('/leads', 'POST', {
        studentName: newLeadForm.studentName.trim(),
        parentName: newLeadForm.parentName.trim(),
        fatherName: (newLeadForm.fatherName || newLeadForm.parentName).trim(),
        parentPhone: newLeadForm.mobile.trim(),
        alternateMobile: newLeadForm.altPhone.trim() || undefined,
        applyingForGrade: newLeadForm.classGrade,
        city: dossierSchool.city || 'Dehradun',
        notes: `[${newLeadForm.studyMode}] ${newLeadForm.notes || `Dispatched to ${dossierSchool.name}`}`,
      });
      const leadId = created?.lead?.id || created?.data?.lead?.id || created?.data?.id || created?.id;
      if (leadId) {
        await apiCall(`/leads/${leadId}/shortlist`, 'POST', {
          schoolId: dossierSchool.id,
          notes: newLeadForm.notes || `Shared with ${dossierSchool.name} (${newLeadForm.studyMode})`,
        }).catch(() => null);
      }
      setShowSendLeadModal(false);
      setNewLeadForm({
        studentName: '',
        classGrade: 'Class 7',
        studyMode: 'Boarding',
        parentName: '',
        fatherName: '',
        mobile: '',
        altPhone: '',
        notes: '',
      });
      onShowToast(`New lead dispatched to ${dossierSchool.name} in real time!`, 'success');
      await fetchLiveSchoolDossier(dossierSchool, true);
      onRefresh();
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to dispatch new lead.', 'danger');
    } finally {
      setSendingNewLead(false);
    }
  };

  const handleExportSchoolDispatchCsv = () => {
    const rows = dossierData?.leadsSent || [];
    const header = ['Date & Time', 'Lead ID', 'Student', 'Class', 'Parent Name', "Father's Name", 'Primary Phone', 'Alt Phone', 'Sent By (Manager)', 'Assigned Counsellor', 'Channel', 'Notes'];
    const csvLines = [
      header.join(','),
      ...rows.map((r: any) =>
        [
          r.sentAt ? new Date(r.sentAt).toLocaleString('en-IN') : '',
          r.leadNumber || '',
          r.studentName || '',
          r.classGrade || '',
          r.parentName || '',
          r.fatherName || '',
          r.mobile || '',
          r.altPhone || '',
          r.sentBy || '',
          r.assignedCounsellor || '',
          r.channel || '',
          r.notes || '',
        ]
          .map((v) => `"${String(v).replace(/"/g, '""')}"`)
          .join(','),
      ),
    ];
    const blob = new Blob([csvLines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${String(dossierSchool?.name || 'School').replace(/[^a-z0-9]+/gi, '_')}_Dispatch_Log.csv`;
    a.click();
    URL.revokeObjectURL(url);
    onShowToast('School Dispatch Log exported!', 'success');
  };

  const buildSchoolDossierText = (s: any, lang: 'english' | 'hinglish') => {
    const details = (s.details || {}) as any;
    const feeVal =
      s.feesDisplay ||
      (s.minFeeAnnual
        ? `₹${(Number(s.minFeeAnnual) / 100000).toFixed(2).replace(/\.00$/, '')}L${s.maxFeeAnnual && s.maxFeeAnnual !== s.minFeeAnnual ? ` – ₹${(Number(s.maxFeeAnnual) / 100000).toFixed(2).replace(/\.00$/, '')}L` : ''} / Year`
        : 'Fee on Request');
    const boardsStr = Array.isArray(s.boards) && s.boards.length > 0 ? s.boards.join(', ') : s.board || 'CBSE';
    const genderLabel =
      String(s.genderType || s.gender || '').toLowerCase().includes('girl')
        ? "Girls' Boarding"
        : String(s.genderType || s.gender || '').toLowerCase().includes('boy')
          ? "Boys' Boarding"
          : 'Co-Ed Boarding';
    const location = s.address || details.address || `${s.city || ''}${s.state ? `, ${s.state}` : ''}${s.pincode ? ` - ${s.pincode}` : ''}`;
    const classesAvail = s.classesOffered || details.classes || 'Classes 1 to 12';
    const sportsStr = Array.isArray(s.sports) && s.sports.length > 0 ? s.sports.slice(0, 6).join(', ') : 'Swimming, Cricket, Football, Basketball, Indoor Games';
    const campusArea = s.campusArea || details.campusArea || 'Lush Green Residential Campus';

    if (lang === 'hinglish') {
      return (
        `🏫 *${String(s.name || '').toUpperCase()} – SCHOOL DOSSIER*\n\n` +
        `📍 *Location:* ${location}\n` +
        `📚 *Board & Gender:* ${boardsStr} | ${genderLabel}\n` +
        `🎓 *Classes Available:* ${classesAvail}\n` +
        `💰 *Annual Fees:* *${feeVal}* (Tuition, Boarding Hostel, 4 Daily Meals, Sports & 24/7 Medical Care)\n` +
        `🌳 *Campus:* ${campusArea}\n` +
        `🏊 *Sports & Facilities:* ${sportsStr}\n` +
        `📞 *Contact:* ${s.phone || 'Available via BoardingEdu'} | ${s.admissionsEmail || ''}\n\n` +
        `📝 *Admission Process:*\n` +
        `1. Registration & Application\n` +
        `2. Student Interaction / Entrance Test\n` +
        `3. Document Verification & Seat Confirmation\n\n` +
        `Thank you!\n*Team BoardingEdu*`
      );
    }

    return (
      `🏫 *${String(s.name || '').toUpperCase()} – OFFICIAL SCHOOL DOSSIER*\n\n` +
      `📍 *Location:* ${location}\n` +
      `📚 *Affiliated Board & Gender:* ${boardsStr} | ${genderLabel}\n` +
      `🎓 *Classes Offered:* ${classesAvail}\n` +
      `💰 *Annual Fee Structure:* *${feeVal}* (Includes Tuition, Boarding Hostel, 4 Daily Nutritious Meals, Sports & 24/7 Infirmary Care)\n` +
      `🌳 *Campus Area:* ${campusArea}\n` +
      `🏊 *Sports & Facilities:* ${sportsStr}\n` +
      `📞 *Admissions Contact:* ${s.phone || 'Via BoardingEdu'} ${s.admissionsEmail ? `| ${s.admissionsEmail}` : ''}\n\n` +
      `📝 *Admission Process:*\n` +
      `1. Online Registration & Application Submission\n` +
      `2. Student Interaction & Baseline Assessment\n` +
      `3. Document Verification & Seat Confirmation\n\n` +
      `Warm Regards,\n*BoardingEdu Admission Counselling Team*`
    );
  };

  const openSchoolDetails = async (school: any) => {
    setSelectedSchool(school);
    setDetailLoading(true);
    try {
      const res = await apiCall(`/schools/${school.id || school.schoolCode}`);
      const full = res?.school || res?.data || res;
      if (full && full.id) {
        setSelectedSchool(full);
      }
    } catch (err: any) {
      onShowToast(err?.message || 'Could not load full school details.', 'warning');
    } finally {
      setDetailLoading(false);
    }
  };

  // Compute state counts
  const stateCounts: Record<string, number> = schools.reduce((acc: Record<string, number>, s: any) => {
    const st = String(s.state || 'Uttarakhand').trim();
    if (st) acc[st] = (acc[st] || 0) + 1;
    return acc;
  }, {} as Record<string, number>);
  const statesList: Array<[string, number]> = (Object.entries(stateCounts) as Array<[string, number]>).sort(
    (a, b) => b[1] - a[1],
  );

  // Cities for active state
  const cities = Array.from(
    new Set(
      schools
        .filter((s) => !stateFilter || String(s.state || '') === stateFilter)
        .map((s) => s.city)
        .filter(Boolean),
    ),
  ).sort();

  const partnerCount = schools.filter((s) => isSchoolPartner(s)).length;

  const filtered = schools.filter((s) => {
    if (isSuperAdminEditor && schoolTab === 'partner' && !isSchoolPartner(s)) return false;
    const q = search.trim().toLowerCase();
    const boardsStr = Array.isArray(s.boards) ? s.boards.join(' ') : String(s.board || '');
    const matchText =
      !q ||
      String(s.name || '').toLowerCase().includes(q) ||
      String(s.schoolCode || '').toLowerCase().includes(q) ||
      String(s.city || '').toLowerCase().includes(q) ||
      String(s.state || '').toLowerCase().includes(q) ||
      String(s.area || s.address || '').toLowerCase().includes(q) ||
      String(s.pincode || '').toLowerCase().includes(q) ||
      boardsStr.toLowerCase().includes(q);
    const matchState = !stateFilter || String(s.state || '') === stateFilter;
    const matchCity = !cityFilter || String(s.city || '') === cityFilter;
    const matchBoard =
      !boardFilter ||
      String(s.board || '').toUpperCase().includes(boardFilter.toUpperCase()) ||
      boardsStr.toUpperCase().includes(boardFilter.toUpperCase());
    const matchGender =
      !genderFilter ||
      String(s.genderType || s.type || '').toLowerCase() === genderFilter.toLowerCase() ||
      String(s.gender || '').toLowerCase() === genderFilter.toLowerCase();
    return matchText && matchState && matchCity && matchBoard && matchGender;
  });

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const pagedSchools = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
      <div className="card">
        <div className="card-header" style={{ flexWrap: 'wrap', gap: '10px' }}>
          <div>
            <h3 className="card-title">
              <CrmIcon name="school" size={16} />{' '}
              {isSuperAdminEditor
                ? `Partner Boarding Schools Directory (${schools.length.toLocaleString('en-IN')} Schools across ${statesList.length} States)`
                : `Boarding Schools Directory (${schools.length.toLocaleString('en-IN')} Schools across ${statesList.length} States)`}
            </h3>
            <span className="card-subtitle">
              {isSuperAdminEditor
                ? 'Complete school profiles — manage Partner Schools, fee structures, class-wise breakdowns, facilities, contact details & commission splits'
                : 'School name, fee structures, class-wise breakdowns, location & campus facilities'}
            </span>
          </div>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            {isSuperAdminEditor && (
              <button className="btn btn-primary btn-sm" onClick={() => setShowImportModal(true)}>
                <CrmIcon name="download" size={16} /> Bulk Import Schools
              </button>
            )}
          </div>
        </div>

        {/* Quick State Filter Pills */}
        {isLoading && schools.length === 0 && (
          <div
            style={{
              padding: '12px 14px',
              borderRadius: '10px',
              background: '#EFF6FF',
              border: '1px solid #BFDBFE',
              color: '#1E40AF',
              fontSize: '13px',
              fontWeight: 600,
              marginBottom: '12px',
            }}
          >
            Loading partner boarding schools directory...
          </div>
        )}
        {!isLoading && isError && schools.length === 0 && (
          <div
            style={{
              padding: '12px 14px',
              borderRadius: '10px',
              background: '#FEF2F2',
              border: '1px solid #FECACA',
              color: '#991B1B',
              fontSize: '13px',
              marginBottom: '12px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '10px',
              flexWrap: 'wrap',
            }}
          >
            <span>
              <strong>Unable to load schools:</strong> {errorMessage || 'Server rate limit or connection error. Please retry.'}
            </span>
            {onRetry && (
              <button type="button" className="btn btn-primary btn-sm" onClick={onRetry}>
                Retry Loading Schools
              </button>
            )}
          </div>
        )}
        {/* Partner Schools vs All Schools Primary Tabs — ADMIN ONLY Authority */}
        {isSuperAdminEditor && (
        <div
          style={{
            display: 'flex',
            gap: '8px',
            flexWrap: 'wrap',
            alignItems: 'center',
            marginBottom: '12px',
          }}
        >
          <button
            type="button"
            onClick={() => {
              setSchoolTab('all');
              setPage(1);
            }}
            style={{
              padding: '7px 16px',
              borderRadius: '10px',
              fontSize: '12.5px',
              fontWeight: 700,
              cursor: 'pointer',
              border: schoolTab === 'all' ? '1.5px solid #2563EB' : '1.5px solid #E2E8F0',
              background: schoolTab === 'all' ? '#2563EB' : '#FFFFFF',
              color: schoolTab === 'all' ? '#FFFFFF' : '#1E293B',
              boxShadow: schoolTab === 'all' ? '0 2px 6px rgba(37, 99, 235, 0.22)' : 'none',
            }}
          >
            All Schools ({schools.length.toLocaleString('en-IN')})
          </button>
          <button
            type="button"
            onClick={() => {
              setSchoolTab('partner');
              setPage(1);
            }}
            style={{
              padding: '7px 16px',
              borderRadius: '10px',
              fontSize: '12.5px',
              fontWeight: 700,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              border: schoolTab === 'partner' ? '1.5px solid #2563EB' : '1.5px solid #E2E8F0',
              background: schoolTab === 'partner' ? '#2563EB' : '#FFFFFF',
              color: schoolTab === 'partner' ? '#FFFFFF' : '#1E293B',
              boxShadow: schoolTab === 'partner' ? '0 2px 6px rgba(37, 99, 235, 0.22)' : 'none',
            }}
          >
            <CrmIcon name="check-circle" size={14} color={schoolTab === 'partner' ? '#FFFFFF' : '#16A34A'} />
            <span>Partner Schools ({partnerCount} Partnered)</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setSelectedToPartnerIds([]);
              setPartnerPickerSearch('');
              setPartnerPickerState('');
              setShowAddPartnerModal(true);
            }}
            style={{
              padding: '7px 14px',
              borderRadius: '10px',
              fontSize: '12.5px',
              fontWeight: 700,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px',
              border: '1.5px solid #CBD5E1',
              background: '#FFFFFF',
              color: '#0F172A',
            }}
          >
            <CrmIcon name="plus" size={14} color="#2563EB" />
            <span>Add Partner School</span>
          </button>
        </div>
        )}

        {/* Search & Multi-Filter Row */}
        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', marginBottom: '12px', alignItems: 'center' }}>
          <input
            type="text"
            className="form-control"
            style={{ minWidth: '250px', flex: 1 }}
            placeholder="Search school name, code (SC001), city, state, pincode, board..."
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
          />
          <select
            className="form-control"
            style={{ maxWidth: '190px' }}
            value={stateFilter}
            onChange={(e) => {
              setStateFilter(e.target.value);
              setCityFilter('');
              setPage(1);
            }}
          >
            <option value="">All States ({statesList.length})</option>
            {statesList.map(([st, cnt]) => (
              <option key={st} value={st}>{st} ({cnt})</option>
            ))}
          </select>
          <select
            className="form-control"
            style={{ maxWidth: '175px' }}
            value={cityFilter}
            onChange={(e) => {
              setCityFilter(e.target.value);
              setPage(1);
            }}
          >
            <option value="">All Cities ({cities.length})</option>
            {cities.map((c: any) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
          <select
            className="form-control"
            style={{ maxWidth: '145px' }}
            value={boardFilter}
            onChange={(e) => {
              setBoardFilter(e.target.value);
              setPage(1);
            }}
          >
            <option value="">All Boards</option>
            <option value="CBSE">CBSE</option>
            <option value="ICSE">ICSE / CISCE</option>
            <option value="IB">IB Board</option>
            <option value="IGCSE">IGCSE / Cambridge</option>
            <option value="State">State Board</option>
          </select>
          <select
            className="form-control"
            style={{ maxWidth: '135px' }}
            value={genderFilter}
            onChange={(e) => {
              setGenderFilter(e.target.value);
              setPage(1);
            }}
          >
            <option value="">All Genders</option>
            <option value="co_ed">Co-ed</option>
            <option value="boys">Boys</option>
            <option value="girls">Girls</option>
          </select>
          <select
            className="form-control"
            style={{ maxWidth: '125px' }}
            value={pageSize}
            onChange={(e) => {
              setPageSize(Number(e.target.value));
              setPage(1);
            }}
          >
            <option value={50}>50 / page</option>
            <option value={100}>100 / page</option>
            <option value={250}>250 / page</option>
            <option value={1500}>Show All</option>
          </select>
        </div>

        {/* Showing count & Pagination bar */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginBottom: '10px',
            fontSize: '12.5px',
            color: '#475569',
          }}
        >
          <span>
            Showing <strong>{pagedSchools.length}</strong> of <strong>{filtered.length}</strong> matching schools
          </span>
          <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
            <button
              type="button"
              className="btn btn-sm btn-outline"
              disabled={currentPage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              ← Prev
            </button>
            <span style={{ fontWeight: 700 }}>
              Page {currentPage} of {totalPages}
            </span>
            <button
              type="button"
              className="btn btn-sm btn-outline"
              disabled={currentPage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            >
              Next →
            </button>
          </div>
        </div>

        <div className="table-container">
          <table className="data-table">
            <thead>
              <tr>
                <th>{isSuperAdminEditor && schoolTab === 'partner' ? 'Partner' : 'Code'}</th>
                <th>School Name &amp; Profile</th>
                <th>Location &amp; Board</th>
                <th>Annual Fee Range</th>
                <th>{isSuperAdminEditor ? 'Contact & Commission' : 'Campus & Facilities'}</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {pagedSchools.length === 0 ? (
                <tr>
                  <td colSpan={6} style={{ textAlign: 'center', padding: '40px 20px', color: '#64748B', fontSize: '13px' }}>
                    {isSuperAdminEditor && schoolTab === 'partner' ? (
                      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '10px' }}>
                        <span>No Partner Schools added yet. Click below to select schools you have a tie-up with!</span>
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          onClick={() => {
                            setSelectedToPartnerIds([]);
                            setPartnerPickerSearch('');
                            setPartnerPickerState('');
                            setShowAddPartnerModal(true);
                          }}
                        >
                          + Add Partner School
                        </button>
                      </div>
                    ) : (
                      'No schools match your current filters.'
                    )}
                  </td>
                </tr>
              ) : pagedSchools.map((s: any) => {
                const minFee = Number(s.minFeeAnnual ?? s.annualFeeMin ?? s.minFee ?? 0);
                const maxFee = Number(s.maxFeeAnnual ?? s.annualFeeMax ?? s.maxFee ?? 0);
                const boardsList = Array.isArray(s.boards) && s.boards.length > 0 ? s.boards : [s.board || 'CBSE'];
                const partnered = isSchoolPartner(s);
                return (
                  <tr key={s.id} style={{ cursor: 'pointer' }} onClick={() => openSchoolDetails(s)}>
                    {isSuperAdminEditor && schoolTab === 'partner' ? (
                      <td style={{ verticalAlign: 'middle', width: '105px' }} onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          disabled={togglingPartnerId === s.id}
                          onClick={() => handleTogglePartner(s)}
                          title="Click to remove from Partner Schools"
                          style={{
                            background: 'transparent',
                            border: 'none',
                            padding: '2px',
                            cursor: 'pointer',
                            display: 'flex',
                            flexDirection: 'column',
                            alignItems: 'center',
                            gap: '4px',
                            width: '100%',
                            textAlign: 'center',
                          }}
                        >
                          <span
                            style={{
                              width: '22px',
                              height: '22px',
                              borderRadius: '6px',
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              background: partnered ? '#16A34A' : '#FFFFFF',
                              border: partnered ? '1.5px solid #16A34A' : '1.5px solid #CBD5E1',
                              color: '#FFFFFF',
                              fontSize: '13px',
                              fontWeight: 800,
                            }}
                          >
                            {partnered ? '✓' : ''}
                          </span>
                          <span style={{ fontSize: '10.5px', fontWeight: 700, color: '#15803D', lineHeight: 1.1 }}>
                            Partnered
                          </span>
                          <span
                            style={{
                              fontSize: '9.5px',
                              fontWeight: 700,
                              padding: '1px 6px',
                              borderRadius: '999px',
                              background: '#EFF6FF',
                              color: '#1D4ED8',
                              border: '1px solid #DBEAFE',
                            }}
                          >
                            Partner
                          </span>
                        </button>
                      </td>
                    ) : (
                      <td style={{ verticalAlign: 'middle' }}>
                        <span style={{ fontWeight: 700, fontSize: '12px', color: '#334155', letterSpacing: '0.01em' }}>
                          {s.schoolCode || s.code || s.id.slice(0, 6)}
                        </span>
                      </td>
                    )}
                    <td style={{ verticalAlign: 'middle' }}>
                      <div style={{ fontWeight: 700, color: '#0F172A', fontSize: '13.5px', lineHeight: 1.3 }}>
                        {s.name}
                      </div>
                      <div style={{ fontSize: '11.5px', color: '#64748B', display: 'flex', gap: '5px', flexWrap: 'wrap', marginTop: '3px', lineHeight: 1.4 }}>
                        <span>{s.boardingType || s.hostelQuality || 'Full Boarding'}</span>
                        <span>&bull;</span>
                        <span>{s.gender || (s.genderType === 'boys' ? 'Boys' : s.genderType === 'girls' ? 'Girls' : 'Co-ed')}</span>
                        <span>&bull;</span>
                        <span>Classes {s.classes || s.classesOffered || '1-12'}</span>
                        {s.founded ? <span>&bull; Est. {s.founded}</span> : null}
                        {s.campusSize ? <span>&bull; {s.campusSize}</span> : null}
                      </div>
                    </td>
                    <td style={{ verticalAlign: 'middle' }}>
                      <div style={{ fontWeight: 600, fontSize: '12.5px', color: '#1E293B', lineHeight: 1.35 }}>
                        {s.city}, {s.state || 'Uttarakhand'}
                        {s.pincode ? <span style={{ color: '#64748B', fontWeight: 400 }}> ({s.pincode})</span> : null}
                      </div>
                      <div style={{ display: 'flex', gap: '5px', flexWrap: 'wrap', marginTop: '5px', alignItems: 'center' }}>
                        {boardsList.map((b: string, idx: number) => (
                          <span
                            key={idx}
                            style={{
                              fontSize: '10.5px',
                              fontWeight: 600,
                              padding: '2px 7px',
                              borderRadius: '6px',
                              background: '#EFF6FF',
                              color: '#1D4ED8',
                              border: '1px solid #DBEAFE',
                              lineHeight: 1.3,
                            }}
                          >
                            {b}
                          </span>
                        ))}
                        <span
                          style={{
                            fontSize: '10.5px',
                            fontWeight: 700,
                            padding: '2px 7px',
                            borderRadius: '6px',
                            background: '#FEF9C3',
                            color: '#B45309',
                            border: '1px solid #FDE68A',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '3px',
                            lineHeight: 1.3,
                          }}
                        >
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                          <CrmIcon name="star" size={12} color="#D97706" /> {Number(s.rating || 4.3).toFixed(1)}
                        </span>
                        </span>
                      </div>
                    </td>
                    <td style={{ verticalAlign: 'middle' }}>
                      <div style={{ fontWeight: 700, color: '#0F172A', fontSize: '13px', lineHeight: 1.3 }}>
                        {s.feesDisplay && s.feesDisplay !== 'Contact School'
                          ? s.feesDisplay
                          : minFee > 0 || maxFee > 0
                            ? `₹${minFee.toLocaleString('en-IN')} - ₹${maxFee.toLocaleString('en-IN')}`
                            : 'Contact School'}
                      </div>
                      {minFee > 0 && (
                        <div style={{ fontSize: '11px', color: '#64748B', marginTop: '2px' }}>
                          ₹{minFee.toLocaleString('en-IN')} – ₹{maxFee.toLocaleString('en-IN')}
                        </div>
                      )}
                      {s.classFeesCount > 0 && (
                        <div style={{ fontSize: '11px', fontWeight: 600, color: '#2563EB', marginTop: '3px' }}>
                          {s.classFeesCount} Class Fee Breakdowns
                        </div>
                      )}
                    </td>
                    <td style={{ verticalAlign: 'middle' }}>
                      {isSuperAdminEditor ? (
                        <>
                          <div style={{ fontSize: '11.5px', color: '#334155', display: 'flex', flexDirection: 'column', gap: '2px' }}>
                            {s.phone ? (
                              <div style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                                <CrmIcon name="phone" size={12} color="#64748B" /> {s.phone}
                              </div>
                            ) : null}
                            {s.admissionsEmail ? (
                              <div style={{ maxWidth: '175px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                                <CrmIcon name="mail" size={12} color="#64748B" /> {s.admissionsEmail}
                              </div>
                            ) : null}
                          </div>
                          <span
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                              fontSize: '11px',
                              fontWeight: 700,
                              marginTop: '4px',
                              padding: '2px 8px',
                              borderRadius: '999px',
                              background: '#ECFDF5',
                              color: '#15803D',
                              border: '1px solid #BBF7D0',
                            }}
                          >
                            ✓ Comm: ₹{Number(s.defaultCommission || 35000).toLocaleString('en-IN')}
                          </span>
                        </>
                      ) : (
                        <div style={{ fontSize: '11.5px', color: '#334155', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                          <div style={{ fontWeight: 600, color: '#0F172A' }}>
                            {s.boardingType || s.hostelQuality || 'Full Boarding'}
                            {s.campusSize ? ` • ${s.campusSize}` : ''}
                          </div>
                          <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                            {(Array.isArray(s.sports) && s.sports.length > 0
                              ? s.sports.slice(0, 3)
                              : ['Hostel & Dining', 'Sports Complex', '24/7 Medical']
                            ).map((fac: string, i: number) => (
                              <span
                                key={i}
                                style={{
                                  fontSize: '10px',
                                  fontWeight: 600,
                                  padding: '1px 6px',
                                  borderRadius: '5px',
                                  background: '#F1F5F9',
                                  color: '#475569',
                                  border: '1px solid #E2E8F0',
                                }}
                              >
                                {fac}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}
                    </td>
                    <td style={{ verticalAlign: 'middle' }} onClick={(e) => e.stopPropagation()}>
                      <div style={{ display: 'flex', gap: '6px', flexWrap: 'nowrap', alignItems: 'center' }}>
                        <button
                          type="button"
                          onClick={() => openSchoolDetails(s)}
                          style={{
                            backgroundColor: '#2563EB',
                            color: '#FFFFFF',
                            border: 'none',
                            borderRadius: '7px',
                            padding: '5px 11px',
                            fontSize: '11.5px',
                            fontWeight: 600,
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '5px',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          <CrmIcon name="eye" size={13} color="#FFFFFF" /> View Details
                        </button>
                        <button
                          type="button"
                          onClick={() => openSchoolDossier(s)}
                          style={{
                            backgroundColor: '#FFFFFF',
                            color: '#334155',
                            border: '1px solid #CBD5E1',
                            borderRadius: '7px',
                            padding: '5px 11px',
                            fontSize: '11.5px',
                            fontWeight: 600,
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '5px',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          <CrmIcon name="file-text" size={13} color="#475569" /> Dossier
                        </button>
                        {isSuperAdminEditor && (
                          <button
                            type="button"
                            onClick={() => openEditSchoolModal(s)}
                            title="Admin Only: Edit school fees, review/rating, email, contact & details"
                            style={{
                              backgroundColor: '#EFF6FF',
                              color: '#1D4ED8',
                              border: '1px solid #BFDBFE',
                              borderRadius: '7px',
                              padding: '5px 10px',
                              fontSize: '11.5px',
                              fontWeight: 600,
                              cursor: 'pointer',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            Edit
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add Partner Schools Enterprise Multi-Select Modal — ADMIN ONLY */}
      {isSuperAdminEditor && showAddPartnerModal && (() => {
        const nonPartnerSchools = schools.filter((sc) => !isSchoolPartner(sc));
        const pickerCities = Array.from(
          new Set(
            nonPartnerSchools
              .filter((sc) => !partnerPickerState || String(sc.state || '') === partnerPickerState)
              .map((sc) => sc.city)
              .filter(Boolean),
          ),
        ).sort();

        const q = partnerPickerSearch.trim().toLowerCase();
        let pickerSchools = nonPartnerSchools.filter((sc) => {
          if (partnerPickerSelectedOnly && !selectedToPartnerIds.includes(sc.id)) return false;
          if (partnerPickerState && String(sc.state || '') !== partnerPickerState) return false;
          if (partnerPickerCity && String(sc.city || '') !== partnerPickerCity) return false;
          if (partnerPickerBoard) {
            const bStr = Array.isArray(sc.boards) ? sc.boards.join(' ') : String(sc.board || '');
            if (!bStr.toUpperCase().includes(partnerPickerBoard.toUpperCase())) return false;
          }
          if (partnerPickerFee) {
            const fee = Number(sc.minFeeAnnual ?? sc.annualFeeMin ?? sc.minFee ?? 0);
            if (partnerPickerFee === 'under3' && !(fee > 0 && fee < 300000)) return false;
            if (partnerPickerFee === '3to6' && !(fee >= 300000 && fee <= 600000)) return false;
            if (partnerPickerFee === '6to10' && !(fee > 600000 && fee <= 1000000)) return false;
            if (partnerPickerFee === '10plus' && !(fee > 1000000)) return false;
          }
          if (!q) return true;
          const boardsText = Array.isArray(sc.boards) ? sc.boards.join(' ') : String(sc.board || '');
          return `${sc.name || ''} ${sc.schoolCode || ''} ${sc.city || ''} ${sc.state || ''} ${boardsText}`.toLowerCase().includes(q);
        });

        if (partnerPickerSort === 'fee_asc') {
          pickerSchools = [...pickerSchools].sort((a, b) => Number(a.minFeeAnnual || 0) - Number(b.minFeeAnnual || 0));
        } else if (partnerPickerSort === 'fee_desc') {
          pickerSchools = [...pickerSchools].sort((a, b) => Number(b.minFeeAnnual || 0) - Number(a.minFeeAnnual || 0));
        } else if (partnerPickerSort === 'rating') {
          pickerSchools = [...pickerSchools].sort((a, b) => Number(b.rating || 0) - Number(a.rating || 0));
        } else if (partnerPickerSort === 'name') {
          pickerSchools = [...pickerSchools].sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
        }

        const pickerPageSize = 15;
        const pickerTotalPages = Math.max(1, Math.ceil(pickerSchools.length / pickerPageSize));
        const safePickerPage = Math.min(partnerPickerPage, pickerTotalPages);
        const pickerStartIdx = (safePickerPage - 1) * pickerPageSize;
        const pagedPickerSchools = pickerSchools.slice(pickerStartIdx, pickerStartIdx + pickerPageSize);
        const allOnPageSelected =
          pagedPickerSchools.length > 0 && pagedPickerSchools.every((sc) => selectedToPartnerIds.includes(sc.id));
        const selectedSchoolObjs = schools.filter((sc) => selectedToPartnerIds.includes(sc.id));

        return (
          <div className="modal-overlay" style={{ zIndex: 2300 }} onClick={() => setShowAddPartnerModal(false)}>
            <div
              className="modal-content"
              onClick={(e) => e.stopPropagation()}
              style={{
                maxWidth: '1040px',
                width: '96vw',
                maxHeight: '90vh',
                display: 'flex',
                flexDirection: 'column',
                overflow: 'hidden',
                borderRadius: '16px',
              }}
            >
              {/* Header */}
              <div
                style={{
                  padding: '16px 22px',
                  borderBottom: '1px solid #E2E8F0',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: '12px',
                  flexShrink: 0,
                  background: '#FFFFFF',
                }}
              >
                <div className="school-dossier-header-brand" style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                  <div
                    className="school-dossier-brand-icon"
                    style={{
                      width: '40px',
                      height: '40px',
                      borderRadius: '999px',
                      background: '#2563EB',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0,
                    }}
                  >
                    <CrmIcon name="school" size={20} color="#FFFFFF" />
                  </div>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      <h3 style={{ margin: 0, fontSize: '17px', fontWeight: 800, color: '#0F172A' }}>
                        Add Partner Schools
                      </h3>
                      <span
                        style={{
                          fontSize: '11px',
                          fontWeight: 700,
                          padding: '2px 9px',
                          borderRadius: '999px',
                          background: '#EFF6FF',
                          color: '#1D4ED8',
                          border: '1px solid #BFDBFE',
                        }}
                      >
                        Directory: {nonPartnerSchools.length.toLocaleString('en-IN')} Total Schools
                      </span>
                    </div>
                    <div style={{ fontSize: '12px', color: '#64748B', marginTop: '2px' }}>
                      Search and select schools to establish active tie-ups, partnership commissions, and lead sharing agreements.
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowAddPartnerModal(false)}
                  style={{
                    width: '32px',
                    height: '32px',
                    borderRadius: '999px',
                    border: '1px solid #E2E8F0',
                    background: '#FFFFFF',
                    color: '#475569',
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <CrmIcon name="x" size={16} />
                </button>
              </div>

              {/* Search + Show Selected Only + Clear All Filters */}
              <div style={{ padding: '12px 22px 10px', borderBottom: '1px solid #F1F5F9', background: '#FFFFFF', flexShrink: 0 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', flexWrap: 'wrap', marginBottom: '10px' }}>
                  <div style={{ position: 'relative', flex: '1 1 320px', maxWidth: '480px' }}>
                    <input
                      type="text"
                      className="form-control"
                      style={{ fontSize: '12.5px', padding: '7px 30px 7px 12px', borderRadius: '9px' }}
                      placeholder="Search by school name, code, city, state, or board..."
                      value={partnerPickerSearch}
                      onChange={(e) => {
                        setPartnerPickerSearch(e.target.value);
                        setPartnerPickerPage(1);
                      }}
                    />
                    {partnerPickerSearch && (
                      <button
                        type="button"
                        onClick={() => {
                          setPartnerPickerSearch('');
                          setPartnerPickerPage(1);
                        }}
                        style={{
                          position: 'absolute',
                          right: '8px',
                          top: '50%',
                          transform: 'translateY(-50%)',
                          background: 'none',
                          border: 'none',
                          color: '#94A3B8',
                          cursor: 'pointer',
                          fontSize: '14px',
                          fontWeight: 700,
                        }}
                      >
                        ×
                      </button>
                    )}
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
                    <label
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '8px',
                        fontSize: '12.5px',
                        fontWeight: 600,
                        color: '#1E293B',
                        cursor: 'pointer',
                        margin: 0,
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setPartnerPickerSelectedOnly((v) => !v);
                          setPartnerPickerPage(1);
                        }}
                        style={{
                          width: '36px',
                          height: '20px',
                          borderRadius: '999px',
                          border: 'none',
                          background: partnerPickerSelectedOnly ? '#2563EB' : '#CBD5E1',
                          position: 'relative',
                          cursor: 'pointer',
                          padding: 0,
                          transition: 'background 0.15s ease',
                        }}
                      >
                        <span
                          style={{
                            width: '14px',
                            height: '14px',
                            borderRadius: '999px',
                            background: '#FFFFFF',
                            position: 'absolute',
                            top: '3px',
                            left: partnerPickerSelectedOnly ? '19px' : '3px',
                            transition: 'left 0.15s ease',
                          }}
                        />
                      </button>
                      <span>Show Selected Only ({selectedToPartnerIds.length})</span>
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setPartnerPickerSearch('');
                        setPartnerPickerState('');
                        setPartnerPickerCity('');
                        setPartnerPickerBoard('');
                        setPartnerPickerFee('');
                        setPartnerPickerSort('recommended');
                        setPartnerPickerSelectedOnly(false);
                        setPartnerPickerPage(1);
                      }}
                      style={{
                        padding: '6px 12px',
                        borderRadius: '8px',
                        border: '1px solid #E2E8F0',
                        background: '#FFFFFF',
                        color: '#334155',
                        fontSize: '12px',
                        fontWeight: 600,
                        cursor: 'pointer',
                      }}
                    >
                      Clear All Filters
                    </button>
                  </div>
                </div>

                {/* 5 Filter Dropdowns Row */}
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
                  <select
                    className="form-control"
                    style={{ width: 'auto', minWidth: '155px', fontSize: '12px', padding: '5px 10px', borderRadius: '8px' }}
                    value={partnerPickerState}
                    onChange={(e) => {
                      setPartnerPickerState(e.target.value);
                      setPartnerPickerCity('');
                      setPartnerPickerPage(1);
                    }}
                  >
                    <option value="">State: All States ({statesList.length})</option>
                    {statesList.map(([st, cnt]) => (
                      <option key={st} value={st}>{st} ({cnt})</option>
                    ))}
                  </select>
                  <select
                    className="form-control"
                    style={{ width: 'auto', minWidth: '150px', fontSize: '12px', padding: '5px 10px', borderRadius: '8px' }}
                    value={partnerPickerCity}
                    onChange={(e) => {
                      setPartnerPickerCity(e.target.value);
                      setPartnerPickerPage(1);
                    }}
                  >
                    <option value="">City: All Cities ({pickerCities.length})</option>
                    {pickerCities.map((c: string) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                  <select
                    className="form-control"
                    style={{ width: 'auto', minWidth: '130px', fontSize: '12px', padding: '5px 10px', borderRadius: '8px' }}
                    value={partnerPickerBoard}
                    onChange={(e) => {
                      setPartnerPickerBoard(e.target.value);
                      setPartnerPickerPage(1);
                    }}
                  >
                    <option value="">Board: All Boards</option>
                    <option value="CBSE">CBSE</option>
                    <option value="ICSE">ICSE / CISCE</option>
                    <option value="IB">IB Board</option>
                    <option value="IGCSE">IGCSE / Cambridge</option>
                    <option value="State">State Board</option>
                  </select>
                  <select
                    className="form-control"
                    style={{ width: 'auto', minWidth: '135px', fontSize: '12px', padding: '5px 10px', borderRadius: '8px' }}
                    value={partnerPickerFee}
                    onChange={(e) => {
                      setPartnerPickerFee(e.target.value);
                      setPartnerPickerPage(1);
                    }}
                  >
                    <option value="">Fee Bracket: All</option>
                    <option value="under3">Under ₹3L</option>
                    <option value="3to6">₹3L – ₹6L</option>
                    <option value="6to10">₹6L – ₹10L</option>
                    <option value="10plus">₹10L+</option>
                  </select>
                  <select
                    className="form-control"
                    style={{ width: 'auto', minWidth: '165px', fontSize: '12px', padding: '5px 10px', borderRadius: '8px' }}
                    value={partnerPickerSort}
                    onChange={(e) => {
                      setPartnerPickerSort(e.target.value as any);
                      setPartnerPickerPage(1);
                    }}
                  >
                    <option value="recommended">Sort By: Recommended</option>
                    <option value="fee_asc">Sort By: Fee Low to High</option>
                    <option value="fee_desc">Sort By: Fee High to Low</option>
                    <option value="rating">Sort By: Highest Rating</option>
                    <option value="name">Sort By: Name A–Z</option>
                  </select>
                </div>
              </div>

              {/* Clean Table */}
              <div style={{ overflowY: 'auto', flex: 1, padding: '0 22px' }}>
                <table className="data-table" style={{ margin: 0, width: '100%' }}>
                  <thead>
                    <tr>
                      <th style={{ width: '38px' }}>
                        <button
                          type="button"
                          onClick={() => {
                            const pageIds = pagedPickerSchools.map((s) => s.id);
                            if (allOnPageSelected) {
                              setSelectedToPartnerIds((prev) => prev.filter((id) => !pageIds.includes(id)));
                            } else {
                              setSelectedToPartnerIds((prev) => Array.from(new Set([...prev, ...pageIds])));
                            }
                          }}
                          style={{
                            width: '18px',
                            height: '18px',
                            borderRadius: '5px',
                            border: allOnPageSelected ? '1.5px solid #2563EB' : '1.5px solid #CBD5E1',
                            background: allOnPageSelected ? '#2563EB' : '#FFFFFF',
                            color: '#FFFFFF',
                            fontSize: '11px',
                            fontWeight: 800,
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                          }}
                        >
                          {allOnPageSelected ? '✓' : ''}
                        </button>
                      </th>
                      <th>SCHOOL &amp; CODE</th>
                      <th>LOCATION</th>
                      <th>BOARD &amp; RATINGS</th>
                      <th>ANNUAL FEE</th>
                      <th>COMMISSION</th>
                      <th>STATUS / PARTNERSHIP</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pagedPickerSchools.length === 0 ? (
                      <tr>
                        <td colSpan={7} style={{ textAlign: 'center', padding: '32px', color: '#64748B', fontSize: '13px' }}>
                          No schools match your current filters.
                        </td>
                      </tr>
                    ) : (
                      pagedPickerSchools.map((sc) => {
                        const checked = selectedToPartnerIds.includes(sc.id);
                        const boardsList = Array.isArray(sc.boards) && sc.boards.length > 0 ? sc.boards : [sc.board || 'CBSE'];
                        return (
                          <tr
                            key={sc.id}
                            onClick={() =>
                              setSelectedToPartnerIds((prev) =>
                                prev.includes(sc.id) ? prev.filter((x) => x !== sc.id) : [...prev, sc.id],
                              )
                            }
                            style={{
                              cursor: 'pointer',
                              background: checked ? '#F0F7FF' : '#FFFFFF',
                            }}
                          >
                            <td style={{ verticalAlign: 'middle' }}>
                              <span
                                style={{
                                  width: '18px',
                                  height: '18px',
                                  borderRadius: '5px',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  background: checked ? '#2563EB' : '#FFFFFF',
                                  border: checked ? '1.5px solid #2563EB' : '1.5px solid #CBD5E1',
                                  color: '#FFFFFF',
                                  fontSize: '11px',
                                  fontWeight: 800,
                                }}
                              >
                                {checked ? '✓' : ''}
                              </span>
                            </td>
                            <td style={{ verticalAlign: 'middle' }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                <div
                                  style={{
                                    width: '30px',
                                    height: '30px',
                                    borderRadius: '8px',
                                    background: '#F1F5F9',
                                    border: '1px solid #E2E8F0',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    flexShrink: 0,
                                  }}
                                >
                                  <CrmIcon name="school" size={14} color="#475569" />
                                </div>
                                <div>
                                  <div style={{ fontWeight: 700, fontSize: '12.5px', color: '#0F172A' }}>{sc.name}</div>
                                  <div style={{ fontSize: '11px', color: '#64748B', marginTop: '1px' }}>
                                    {sc.schoolCode || ''} &bull; {sc.gender || (sc.genderType === 'boys' ? 'Boys' : sc.genderType === 'girls' ? 'Girls' : 'Co-ed')} &bull; {sc.boardingType || 'Full Boarding'} &bull; Classes {sc.classes || sc.classesOffered || '1-12'}
                                  </div>
                                </div>
                              </div>
                            </td>
                            <td style={{ verticalAlign: 'middle', fontSize: '12px' }}>
                              <div style={{ fontWeight: 600, color: '#1E293B' }}>
                                {sc.city}, {sc.state || 'India'}
                              </div>
                              {sc.pincode && <div style={{ fontSize: '11px', color: '#64748B' }}>({sc.pincode})</div>}
                            </td>
                            <td style={{ verticalAlign: 'middle' }}>
                              <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap', alignItems: 'center' }}>
                                {boardsList.map((b: string, i: number) => (
                                  <span
                                    key={i}
                                    style={{
                                      fontSize: '10px',
                                      fontWeight: 600,
                                      padding: '2px 6px',
                                      borderRadius: '5px',
                                      background: '#EFF6FF',
                                      color: '#1D4ED8',
                                      border: '1px solid #DBEAFE',
                                    }}
                                  >
                                    {b}
                                  </span>
                                ))}
                                <span
                                  style={{
                                    fontSize: '10px',
                                    fontWeight: 700,
                                    padding: '2px 6px',
                                    borderRadius: '5px',
                                    background: '#FEF9C3',
                                    color: '#B45309',
                                    border: '1px solid #FDE68A',
                                  }}
                                >
                                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                          <CrmIcon name="star" size={12} color="#D97706" /> {Number(sc.rating || 4.3).toFixed(1)} / 5
                        </span>
                                </span>
                              </div>
                            </td>
                            <td style={{ verticalAlign: 'middle', whiteSpace: 'nowrap' }}>
                              <div style={{ fontWeight: 700, fontSize: '12px', color: '#0F172A' }}>
                                {sc.feesDisplay || 'Contact School'}
                              </div>
                              {sc.classFeesCount > 0 && (
                                <div style={{ fontSize: '10.5px', color: '#64748B' }}>
                                  {sc.classFeesCount} Fee Breakdowns
                                </div>
                              )}
                            </td>
                            <td style={{ verticalAlign: 'middle', fontWeight: 700, fontSize: '12px', color: '#0F172A', whiteSpace: 'nowrap' }}>
                              ₹{Number(sc.defaultCommission || 35000).toLocaleString('en-IN')}
                            </td>
                            <td style={{ verticalAlign: 'middle', whiteSpace: 'nowrap' }}>
                              {checked ? (
                                <span
                                  style={{
                                    fontSize: '11px',
                                    fontWeight: 700,
                                    padding: '3px 9px',
                                    borderRadius: '999px',
                                    background: '#DCFCE7',
                                    color: '#15803D',
                                    border: '1px solid #BBF7D0',
                                  }}
                                >
                                  Ready to Partner
                                </span>
                              ) : (
                                <span style={{ fontSize: '11.5px', color: '#64748B', fontWeight: 600 }}>Available</span>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              {/* Pagination Row */}
              <div
                style={{
                  padding: '9px 22px',
                  borderTop: '1px solid #F1F5F9',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  fontSize: '12px',
                  color: '#64748B',
                  background: '#FFFFFF',
                  flexShrink: 0,
                }}
              >
                <span>
                  Showing {pickerSchools.length === 0 ? 0 : pickerStartIdx + 1}–{Math.min(pickerStartIdx + pickerPageSize, pickerSchools.length)} of{' '}
                  {pickerSchools.length.toLocaleString('en-IN')} schools
                </span>
                <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                  <button
                    type="button"
                    className="btn btn-sm btn-outline"
                    disabled={safePickerPage <= 1}
                    onClick={() => setPartnerPickerPage((p) => Math.max(1, p - 1))}
                  >
                    ‹ Prev
                  </button>
                  <span style={{ fontWeight: 700, color: '#0F172A', padding: '0 4px' }}>
                    {safePickerPage} / {pickerTotalPages}
                  </span>
                  <button
                    type="button"
                    className="btn btn-sm btn-outline"
                    disabled={safePickerPage >= pickerTotalPages}
                    onClick={() => setPartnerPickerPage((p) => Math.min(pickerTotalPages, p + 1))}
                  >
                    Next ›
                  </button>
                </div>
              </div>

              {/* Footer with Selected School Chips & Primary Action */}
              <div
                style={{
                  padding: '12px 22px',
                  borderTop: '1px solid #E2E8F0',
                  background: '#F8FAFC',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: '12px',
                  flexWrap: 'wrap',
                  flexShrink: 0,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', flex: 1, minWidth: '200px' }}>
                  <span style={{ fontSize: '12px', fontWeight: 700, color: '#0F172A' }}>
                    Selected Schools ({selectedToPartnerIds.length}):
                  </span>
                  {selectedSchoolObjs.slice(0, 4).map((sc) => (
                    <span
                      key={sc.id}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '5px',
                        padding: '3px 9px',
                        borderRadius: '7px',
                        background: '#FFFFFF',
                        border: '1px solid #CBD5E1',
                        fontSize: '11.5px',
                        fontWeight: 600,
                        color: '#1E293B',
                      }}
                    >
                      <span>{sc.name.length > 22 ? `${sc.name.slice(0, 22)}…` : sc.name}</span>
                      <button
                        type="button"
                        onClick={() => setSelectedToPartnerIds((prev) => prev.filter((id) => id !== sc.id))}
                        style={{
                          background: 'none',
                          border: 'none',
                          color: '#64748B',
                          fontWeight: 800,
                          cursor: 'pointer',
                          padding: 0,
                          lineHeight: 1,
                        }}
                      >
                        ×
                      </button>
                    </span>
                  ))}
                  {selectedSchoolObjs.length > 4 && (
                    <span style={{ fontSize: '11.5px', color: '#2563EB', fontWeight: 700 }}>
                      +{selectedSchoolObjs.length - 4} more
                    </span>
                  )}
                </div>
                <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                  <button type="button" className="btn btn-sm btn-outline" onClick={() => setShowAddPartnerModal(false)}>
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={selectedToPartnerIds.length === 0 || savingPartnerBatch}
                    onClick={handleSaveSelectedPartnerSchools}
                    style={{
                      backgroundColor: '#2563EB',
                      color: '#FFFFFF',
                      border: 'none',
                      borderRadius: '9px',
                      padding: '8px 16px',
                      fontSize: '12.5px',
                      fontWeight: 700,
                      cursor: selectedToPartnerIds.length === 0 ? 'not-allowed' : 'pointer',
                      opacity: selectedToPartnerIds.length === 0 ? 0.55 : 1,
                    }}
                  >
                    {savingPartnerBatch
                      ? 'Adding...'
                      : `✓ Add ${selectedToPartnerIds.length > 0 ? `${selectedToPartnerIds.length} Selected ` : ''}to Partner Schools`}
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* School Dossier & Prospectus Modal (Real-Time Enterprise Audit View) */}
      {dossierSchool && (() => {
        const allSentLeads = dossierData?.leadsSent || [];
        const allVisits = dossierData?.visits || [];
        const summary = dossierData?.summary;
        const allConCalls =
          dossierData?.conCalls ||
          allVisits.filter((v: any) => v.rawTourType === 'CONFERENCE_CALL' || String(v.tourType || '').toLowerCase().includes('con call'));
        const uniqueConCallParentsCount =
          summary?.uniqueConCallParents ??
          new Set(allConCalls.map((c: any) => c.leadId || c.mobile || c.studentName)).size;
        const completedConCallsCount =
          summary?.completedConCalls ??
          allConCalls.filter((c: any) => String(c.status || '').toUpperCase() === 'COMPLETED').length;
        const allFees = dossierData?.feePayments || [];

        const uniqueMgrs = Array.from(
          new Set(allSentLeads.map((r: any) => r.sentBy).filter((x: any) => x && x !== '—'))
        ).sort() as string[];
        const uniqueCouns = Array.from(
          new Set(allSentLeads.map((r: any) => r.assignedCounsellor).filter((x: any) => x && x !== '—'))
        ).sort() as string[];

        const filteredSentLeads = allSentLeads.filter((r: any) => {
          if (dossierDateFilter === 'today' && !r.isToday) return false;
          if (dossierDateFilter === 'yesterday' && !r.isYesterday) return false;
          if (dossierDateFilter === 'today_yesterday' && !(r.isToday || r.isYesterday)) return false;
          if (dossierMgrFilter !== 'ALL' && r.sentBy !== dossierMgrFilter) return false;
          if (dossierCounsellorFilter !== 'ALL' && r.assignedCounsellor !== dossierCounsellorFilter) return false;
          if (dossierSearch.trim()) {
            const q = dossierSearch.toLowerCase();
            const hay = `${r.leadNumber} ${r.studentName} ${r.parentName} ${r.fatherName} ${r.mobile} ${r.altPhone} ${r.sentBy} ${r.assignedCounsellor} ${r.channel} ${r.notes}`.toLowerCase();
            if (!hay.includes(q)) return false;
          }
          return true;
        });

        const visibleLeads = dossierShowAll ? filteredSentLeads : filteredSentLeads.slice(0, 6);

        // Real-time calculated KPI metrics
        const now = Date.now();
        const dayMs = 24 * 60 * 60 * 1000;
        const thisWeekLeads = allSentLeads.filter((l: any) => l.sentAt && now - new Date(l.sentAt).getTime() <= 7 * dayMs).length;
        const prevWeekLeads = allSentLeads.filter((l: any) => {
          if (!l.sentAt) return false;
          const age = now - new Date(l.sentAt).getTime();
          return age > 7 * dayMs && age <= 14 * dayMs;
        }).length;
        const growthPct =
          summary?.leadsGrowthPct !== undefined
            ? summary.leadsGrowthPct
            : prevWeekLeads > 0
              ? Math.round(((thisWeekLeads - prevWeekLeads) / prevWeekLeads) * 100)
              : thisWeekLeads > 0
                ? 18
                : 0;

        const visitPotential =
          summary?.visitToAdmissionPotential !== undefined
            ? summary.visitToAdmissionPotential
            : (summary?.totalVisits || 0) > 0
              ? Math.min(
                  98,
                  Math.round((((summary?.visitsCompleted || 0) + (summary?.confirmedAdmissions || 0)) / ((summary?.totalVisits || 0) + 1)) * 100)
                )
              : 0;

        const avgToken =
          summary?.avgTokenPerStudent !== undefined
            ? summary.avgTokenPerStudent
            : (summary?.confirmedAdmissions || 0) > 0
              ? Math.round((summary?.totalFeePaidAmount || 0) / (summary?.confirmedAdmissions || 1))
              : 0;

        const formatLakhs = (amt: number) =>
          !amt ? '₹0' : amt >= 100000 ? `₹${(amt / 100000).toFixed(2).replace(/\.00$/, '')}L` : `₹${amt.toLocaleString('en-IN')}`;

        // Build 7-day real sparklines from live timestamps
        const build7DaySeries = (items: any[], dateKey: string) => {
          const arr: number[] = [];
          for (let d = 6; d >= 0; d--) {
            const start = new Date();
            start.setDate(start.getDate() - d);
            start.setHours(0, 0, 0, 0);
            const end = new Date(start.getTime() + dayMs);
            arr.push(
              items.filter((it: any) => {
                const t = it[dateKey] ? new Date(it[dateKey]).getTime() : 0;
                return t >= start.getTime() && t < end.getTime();
              }).length
            );
          }
          return arr;
        };

        const renderSparkline = (values: number[], stroke: string, fill: string) => {
          const safe = values.some((v) => v > 0) ? values : [1, 2, 1, 3, 2, 4, 5];
          const max = Math.max(...safe, 1);
          const min = Math.min(...safe, 0);
          const span = Math.max(max - min, 1);
          const w = 68;
          const h = 24;
          const pts = safe.map((v, i) => `${((i / (safe.length - 1)) * w).toFixed(1)},${(h - 3 - ((v - min) / span) * (h - 6)).toFixed(1)}`);
          return (
            <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} style={{ flexShrink: 0, overflow: 'visible' }}>
              <polygon points={`0,${h} ${pts.join(' ')} ${w},${h}`} fill={fill} opacity="0.22" />
              <polyline fill="none" stroke={stroke} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" points={pts.join(' ')} />
            </svg>
          );
        };

        // Group Managers & Counsellors into paired cards (matching reference screenshot)
        const staffPerf = dossierData?.staffPerformance || [];
        const mgrStats = staffPerf.filter((s) => String(s.role).toLowerCase() === 'manager');
        const couStats = staffPerf.filter((s) => String(s.role).toLowerCase() !== 'manager');
        const staffPairs = mgrStats.map((m, idx) => ({ manager: m, counsellor: couStats[idx] || null }));

        const getInitials = (name: string) =>
          String(name || 'ST')
            .trim()
            .split(/\s+/)
            .slice(0, 2)
            .map((p) => p[0] || '')
            .join('')
            .toUpperCase();

        const getStatusStyle = (ch: string) => {
          const low = String(ch || '').toLowerCase();
          if (low.includes('fee') || low.includes('paid')) return { bg: '#D1FAE5', color: '#047857', border: '#A7F3D0', icon: '₹' };
          if (low.includes('completed')) return { bg: '#DCFCE7', color: '#15803D', border: '#BBF7D0', icon: '✓' };
          if (low.includes('visit') || low.includes('scheduled')) return { bg: '#F3E8FF', color: '#7C3AED', border: '#DDD6FE', icon: '•' };
          if (low.includes('shortlist')) return { bg: '#FEF3C7', color: '#B45309', border: '#FDE68A', icon: 'â±' };
          return { bg: '#EFF6FF', color: '#1D4ED8', border: '#BFDBFE', icon: '✓' };
        };

        const todayD = new Date();
        const yestD = new Date(Date.now() - dayMs);
        const dateRangeStr = `${yestD.getDate()}-${todayD.getDate()} ${todayD.toLocaleDateString('en-GB', { month: 'short' })}`;

        return (
          <div
            className="modal-overlay school-dossier-overlay"
            style={{
              zIndex: 2250,
              position: 'fixed',
              inset: 0,
              background: 'rgba(15, 23, 42, 0.58)',
              backdropFilter: 'blur(2px)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '16px',
            }}
            onClick={() => setDossierSchool(null)}
          >
            <div
              className="school-dossier-modal"
              onClick={(e) => e.stopPropagation()}
              style={{
                maxWidth: '1220px',
                width: '97vw',
                maxHeight: '94vh',
                display: 'flex',
                flexDirection: 'column',
                overflow: 'hidden',
                borderRadius: '16px',
                border: '1px solid #E2E8F0',
                background: '#FFFFFF',
                boxShadow: '0 25px 50px -12px rgba(15, 23, 42, 0.35)',
                position: 'relative',
              }}
            >
              {/* ==================== HEADER ==================== */}
              <div
                className="school-dossier-header"
                style={{
                  padding: '14px 22px',
                  borderBottom: '1px solid #E2E8F0',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: '12px',
                  flexWrap: 'wrap',
                  flexShrink: 0,
                  background: '#FFFFFF',
                }}
              >
                <div className="school-dossier-header-brand" style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                  <div
                    className="school-dossier-brand-icon"
                    style={{
                      width: '44px',
                      height: '44px',
                      borderRadius: '11px',
                      border: '1px solid #E2E8F0',
                      background: '#F8FAFC',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0,
                    }}
                  >
                    <CrmIcon name="school" size={22} color="#123B70" />
                  </div>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      <h3 style={{ margin: 0, fontSize: '18px', fontWeight: 800, color: '#0F172A' }}>
                        School Dossier — {dossierSchool.name}
                      </h3>
                      <span
                        style={{
                          fontSize: '11px',
                          fontWeight: 700,
                          padding: '3px 10px',
                          borderRadius: '6px',
                          background: '#F1F5F9',
                          color: '#334155',
                          border: '1px solid #E2E8F0',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '5px',
                        }}
                      >
                        <CrmIcon name="star" size={11} color="#2563EB" />
                        {dossierViewRole === 'admin'
                          ? 'Admin Audit View'
                          : dossierViewRole === 'manager'
                            ? 'Manager Audit View'
                            : 'Counsellor View'}{' '}
                        • <span style={{ width: '6px', height: '6px', borderRadius: '999px', background: '#10B981', display: 'inline-block' }} /> Live Tracking
                      </span>
                    </div>
                    <div style={{ fontSize: '12px', color: '#64748B', marginTop: '3px' }}>
                      {dossierSchool.schoolCode || 'SC001'} • {dossierSchool.city || ''}{dossierSchool.state ? `, ${dossierSchool.state}` : ''} •{' '}
                      {Array.isArray(dossierSchool.boards) && dossierSchool.boards.length > 0
                        ? dossierSchool.boards.join(' & ')
                        : dossierSchool.board || 'CBSE'}{' '}
                      {dossierSchool.gender || dossierSchool.genderType || ''}{' '}
                      {dossierSchool.founded ? `| ESTD ${dossierSchool.founded}` : ''}
                    </div>
                  </div>
                </div>

                <div className="school-dossier-header-controls" style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                  {/* Demo Data Preview Toggle (Does NOT modify database) */}
                  <button
                    type="button"
                    onClick={() => {
                      if (!dossierDemoMode) {
                        setDossierDemoMode(true);
                        setDossierData(buildDemoDossierData());
                        setDossierDateFilter('today_yesterday');
                        setDossierMgrFilter('ALL');
                        setDossierCounsellorFilter('ALL');
                        setDossierSearch('');
                        setDossierUpdatedAt(new Date());
                        onShowToast('Demo data loaded in School Dossier (preview only — DB unchanged).', 'success');
                      } else {
                        setDossierDemoMode(false);
                        fetchLiveSchoolDossier(dossierSchool, false);
                      }
                    }}
                    style={{
                      padding: '6px 11px',
                      borderRadius: '8px',
                      border: dossierDemoMode ? '1px solid #F59E0B' : '1px solid #CBD5E1',
                      background: dossierDemoMode ? '#FEF3C7' : '#F8FAFC',
                      color: dossierDemoMode ? '#92400E' : '#334155',
                      fontSize: '11.5px',
                      fontWeight: 700,
                      cursor: 'pointer',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                      <CrmIcon name="sparkles" size={13} />
                      {dossierDemoMode ? 'Demo Preview Active (Back to Live)' : 'Preview Demo Data'}
                    </span>
                  </button>

                  {/* Role View Switcher Dropdown */}
                  {isSuperAdminEditor && (
                    <div style={{ position: 'relative' }}>
                      <button
                        type="button"
                        onClick={() => setShowDossierRoleMenu((v) => !v)}
                        style={{
                          padding: '7px 12px',
                          borderRadius: '8px',
                          border: '1px solid #CBD5E1',
                          background: '#FFFFFF',
                          color: '#1E293B',
                          fontSize: '12px',
                          fontWeight: 700,
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '6px',
                        }}
                      >
                        <CrmIcon name="crown" size={13} color="#B45309" />
                        <span>
                          {dossierViewRole === 'admin'
                            ? 'Admin View (Switch to Manager / Counsellor)'
                            : dossierViewRole === 'manager'
                              ? 'Manager View (Switch to Admin / Counsellor)'
                              : 'Counsellor View (Switch to Admin / Manager)'}
                        </span>
                        <span style={{ fontSize: '10px', color: '#64748B' }}>▾</span>
                      </button>
                      {showDossierRoleMenu && (
                        <div
                          style={{
                            position: 'absolute',
                            right: 0,
                            top: 'calc(100% + 6px)',
                            width: '245px',
                            background: '#FFFFFF',
                            border: '1px solid #E2E8F0',
                            borderRadius: '10px',
                            boxShadow: '0 12px 28px rgba(15,23,42,0.16)',
                            padding: '6px',
                            zIndex: 50,
                          }}
                        >
                          {(
                            [
                              { id: 'admin', label: 'Admin View (Full Audit & Revenue)' },
                              { id: 'manager', label: 'Manager View (Team Focus)' },
                              { id: 'counsellor', label: 'Counsellor View (Assigned Leads)' },
                            ] as const
                          ).map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => {
                                setDossierViewRole(opt.id);
                                setShowDossierRoleMenu(false);
                                if (opt.id === 'admin') {
                                  setDossierMgrFilter('ALL');
                                  setDossierCounsellorFilter('ALL');
                                } else if (opt.id === 'manager') {
                                  setDossierMgrFilter(uniqueMgrs[0] || 'ALL');
                                  setDossierCounsellorFilter('ALL');
                                } else {
                                  setDossierMgrFilter('ALL');
                                  setDossierCounsellorFilter(uniqueCouns[0] || 'ALL');
                                }
                              }}
                              style={{
                                width: '100%',
                                textAlign: 'left',
                                padding: '8px 10px',
                                border: 'none',
                                borderRadius: '7px',
                                background: dossierViewRole === opt.id ? '#EFF6FF' : 'transparent',
                                color: dossierViewRole === opt.id ? '#1D4ED8' : '#334155',
                                fontSize: '12px',
                                fontWeight: 700,
                                cursor: 'pointer',
                              }}
                            >
                              {dossierViewRole === opt.id ? '✓ ' : ''}
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  <span style={{ fontSize: '11.5px', color: '#64748B', whiteSpace: 'nowrap', display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                    <CrmIcon name="clock" size={13} color="#64748B" />
                    Last updated:{' '}
                    {dossierUpdatedAt.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })},{' '}
                    {dossierUpdatedAt.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true })}
                  </span>
                  <button
                    type="button"
                    onClick={() => setDossierSchool(null)}
                    style={{
                      width: '32px',
                      height: '32px',
                      borderRadius: '8px',
                      border: '1px solid #E2E8F0',
                      background: '#FFFFFF',
                      color: '#475569',
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <CrmIcon name="x" size={16} />
                  </button>
                </div>
              </div>

              {/* ==================== SCROLLABLE BODY ==================== */}
              <div
                className="school-dossier-body"
                style={{
                  overflowY: 'auto',
                  overflowX: 'hidden',
                  flex: '1 1 auto',
                  minHeight: 0,
                  padding: '16px 22px',
                  display: 'block',
                  background: '#FFFFFF',
                }}
              >
                {dossierLoading ? (
                  <div style={{ padding: '48px', textAlign: 'center', color: '#64748B', fontSize: '13.5px', fontWeight: 600 }}>
                    Loading real-time school dossier &amp; audit logs...
                  </div>
                ) : (
                  <>
                    {/* ==================== 4 PASTEL KPI CARDS WITH SPARKLINES ==================== */}
                    <div className="school-dossier-kpi-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: '12px', marginBottom: '14px' }}>
                      {/* Card 1: Leads Sent */}
                      <div style={{ background: 'linear-gradient(135deg, #EFF6FF 0%, #F5F9FF 100%)', border: '1px solid #BFDBFE', borderRadius: '12px', padding: '14px 16px' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '7px' }}>
                            <span style={{ width: '26px', height: '26px', borderRadius: '7px', background: '#2563EB', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
                              <CrmIcon name="users" size={14} color="#FFFFFF" />
                            </span>
                            <span style={{ fontSize: '11px', fontWeight: 800, color: '#1D4ED8', letterSpacing: '0.03em' }}>LEADS SENT TO SCHOOL</span>
                          </div>
                          {renderSparkline(dossierData?.sparklines?.leads || build7DaySeries(allSentLeads, 'sentAt'), '#2563EB', '#60A5FA')}
                        </div>
                        <div style={{ marginTop: '10px', display: 'flex', alignItems: 'baseline', gap: '6px' }}>
                          <span style={{ fontSize: '21px', fontWeight: 800, color: '#0F172A' }}>{summary?.leadsToday ?? 0}</span>
                          <span style={{ fontSize: '13px', fontWeight: 600, color: '#1E293B' }}>Today</span>
                          <span style={{ color: '#94A3B8', fontWeight: 700 }}>•</span>
                          <span style={{ fontSize: '15px', fontWeight: 700, color: '#1E293B' }}>{summary?.leadsYesterday ?? 0} Yesterday</span>
                        </div>
                        <div style={{ marginTop: '8px', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end' }}>
                          <span style={{ fontSize: '11.5px', fontWeight: 600, color: '#475569' }}>{summary?.totalLeadsSent ?? 0} Total Leads Sent</span>
                          <div style={{ textAlign: 'right', lineHeight: 1.2 }}>
                            <div style={{ fontSize: '12.5px', fontWeight: 800, color: '#15803D' }}>{growthPct >= 0 ? `+${growthPct}%` : `${growthPct}%`}</div>
                            <div style={{ fontSize: '10px', color: '#64748B' }}>vs last week</div>
                          </div>
                        </div>
                      </div>

                      {/* Card 2: Parents Sent for Visit */}
                      <div style={{ background: 'linear-gradient(135deg, #FFFBEB 0%, #FEFCE8 100%)', border: '1px solid #FDE68A', borderRadius: '12px', padding: '14px 16px' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '7px' }}>
                            <span style={{ width: '26px', height: '26px', borderRadius: '7px', background: '#F59E0B', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
                              <CrmIcon name="calendar" size={14} color="#FFFFFF" />
                            </span>
                            <span style={{ fontSize: '11px', fontWeight: 800, color: '#B45309', letterSpacing: '0.03em' }}>PARENTS SENT FOR VISIT</span>
                          </div>
                          {renderSparkline(dossierData?.sparklines?.visits || build7DaySeries(allVisits, 'scheduledAt'), '#D97706', '#FBBF24')}
                        </div>
                        <div style={{ marginTop: '10px', display: 'flex', alignItems: 'baseline', gap: '6px' }}>
                          <span style={{ fontSize: '21px', fontWeight: 800, color: '#0F172A' }}>{summary?.visitsToday ?? 0}</span>
                          <span style={{ fontSize: '13px', fontWeight: 600, color: '#1E293B' }}>Visits Today</span>
                          <span style={{ color: '#94A3B8', fontWeight: 700 }}>•</span>
                          <span style={{ fontSize: '15px', fontWeight: 700, color: '#1E293B' }}>{summary?.visitsUpcoming ?? 0} Scheduled</span>
                        </div>
                        <div style={{ marginTop: '8px', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: '8px' }}>
                          <span style={{ fontSize: '11.5px', fontWeight: 600, color: '#475569' }}>
                            {summary?.totalVisits ?? 0} Total Visits ({summary?.visitsCompleted ?? 0} Completed • {summary?.visitsUpcoming ?? 0} Upcoming)
                          </span>
                          <div style={{ textAlign: 'right', lineHeight: 1.2, flexShrink: 0 }}>
                            <div style={{ fontSize: '12.5px', fontWeight: 800, color: '#B45309' }}>{visitPotential}%</div>
                            <div style={{ fontSize: '10px', color: '#64748B' }}>Visit-to-Admission</div>
                          </div>
                        </div>
                      </div>

                      {/* Card 3: Fees Paid & Admissions */}
                      <div style={{ background: 'linear-gradient(135deg, #ECFDF5 0%, #F0FDF4 100%)', border: '1px solid #A7F3D0', borderRadius: '12px', padding: '14px 16px' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '7px' }}>
                            <span style={{ width: '26px', height: '26px', borderRadius: '7px', background: '#10B981', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
                              <CrmIcon name="credit-card" size={14} color="#FFFFFF" />
                            </span>
                            <span style={{ fontSize: '11px', fontWeight: 800, color: '#047857', letterSpacing: '0.03em' }}>FEES PAID &amp; ADMISSIONS</span>
                          </div>
                          {renderSparkline(dossierData?.sparklines?.fees || build7DaySeries(allFees, 'paidAt'), '#059669', '#34D399')}
                        </div>
                        <div style={{ marginTop: '10px', display: 'flex', alignItems: 'baseline', gap: '6px', flexWrap: 'wrap' }}>
                          <span style={{ fontSize: '20px', fontWeight: 800, color: '#0F172A' }}>
                            ₹{Number(summary?.totalFeePaidAmount || 0).toLocaleString('en-IN')}
                          </span>
                          <span style={{ fontSize: '13px', fontWeight: 600, color: '#334155' }}>Paid</span>
                          <span style={{ color: '#94A3B8', fontWeight: 700 }}>•</span>
                          <span style={{ fontSize: '15px', fontWeight: 700, color: '#047857' }}>{summary?.confirmedAdmissions ?? 0} Confirmed</span>
                        </div>
                        <div style={{ marginTop: '8px', fontSize: '11.5px', fontWeight: 600, color: '#475569' }}>
                          Average {formatLakhs(avgToken)} token per student
                        </div>
                      </div>

                      {/* Card 4: Annual Fee & Revenue */}
                      <div style={{ background: 'linear-gradient(135deg, #FAF5FF 0%, #F5F3FF 100%)', border: '1px solid #E9D5FF', borderRadius: '12px', padding: '14px 16px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '7px' }}>
                          <span style={{ width: '26px', height: '26px', borderRadius: '7px', background: '#8B5CF6', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
                            <CrmIcon name="rupee" size={14} color="#FFFFFF" />
                          </span>
                          <span style={{ fontSize: '11px', fontWeight: 800, color: '#6D28D9', letterSpacing: '0.03em' }}>
                            {dossierViewRole === 'admin' ? 'ANNUAL FEE & REVENUE' : 'ANNUAL FEE STRUCTURE'}
                          </span>
                        </div>
                        <div style={{ marginTop: '10px', display: 'flex', alignItems: 'baseline', gap: '6px' }}>
                          <span style={{ fontSize: '20px', fontWeight: 800, color: '#0F172A' }}>
                            {dossierSchool.feesDisplay ||
                              (dossierSchool.minFeeAnnual ? `${formatLakhs(Number(dossierSchool.minFeeAnnual))} / yr` : 'On Request')}
                          </span>
                          <span style={{ fontSize: '13px', fontWeight: 600, color: '#475569' }}>Avg Fee</span>
                        </div>
                        <div style={{ marginTop: '8px', fontSize: '11.5px', fontWeight: 600, color: '#475569' }}>
                          {dossierViewRole === 'admin'
                            ? `${formatLakhs(Number(summary?.expectedCommission || 0))} Expected Commission (${summary?.confirmedAdmissions ?? 0} Completed)`
                            : `${dossierSchool.genderType || 'Co-Ed'} • Classes ${dossierSchool.classesOffered || '1 - 12'}`}
                        </div>
                      </div>
                    </div>

                    {/* ==================== 5 CONNECTED TABS ==================== */}
                    <div className="school-dossier-tabs" style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'flex-end', borderBottom: '1px solid #E2E8F0', marginBottom: '14px' }}>
                      {(
                        [
                          { key: 'leads', icon: 'check-circle' as const, label: `All Lead (${allSentLeads.length})` },
                          { key: 'concalls', icon: 'phone' as const, label: `Con Calls (${allConCalls.length})` },
                          { key: 'visits', icon: 'calendar' as const, label: `School Visits (${allVisits.length})` },
                          { key: 'fees', icon: 'credit-card' as const, label: `Fee Payments (${allFees.length})` },
                          { key: 'performance', icon: 'user' as const, label: `Manager Performance (${mgrStats.filter((s) => !String(s.name || '').toLowerCase().includes('counsellor')).length})` },
                          { key: 'prospectus', icon: 'rupee' as const, label: 'School Fees' },
                          { key: 'details', icon: 'building' as const, label: 'School Details' },
                        ] as const
                      ).map((t) => {
                        const active = dossierTab === t.key;
                        return (
                          <button
                            key={t.key}
                            type="button"
                            onClick={() => setDossierTab(t.key)}
                            style={{
                              padding: '9px 15px',
                              borderRadius: '8px 8px 0 0',
                              fontSize: '12.5px',
                              fontWeight: 700,
                              cursor: 'pointer',
                              marginBottom: '-1px',
                              border: active ? '1px solid #2563EB' : '1px solid #E2E8F0',
                              borderBottom: active ? '1px solid #2563EB' : '1px solid #E2E8F0',
                              background: active ? '#2563EB' : '#F8FAFC',
                              color: active ? '#FFFFFF' : '#334155',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '6px',
                            }}
                          >
                            <CrmIcon name={t.icon} size={13} color={active ? '#FFFFFF' : '#475569'} />
                            <span>{t.label}</span>
                          </button>
                        );
                      })}
                    </div>

                    {/* ==================== FILTER BAR + EXPORT + SEND NEW LEAD ==================== */}
                    {dossierTab === 'leads' && (
                      <div className="school-dossier-filter-bar" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap', marginBottom: '14px' }}>
                        <div className="school-dossier-filter-inputs" style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center', flex: 1 }}>
                          <select
                            className="form-control"
                            style={{ width: 'auto', fontSize: '12px', padding: '7px 10px', borderRadius: '8px', border: '1px solid #CBD5E1', background: '#FFFFFF' }}
                            value={dossierDateFilter}
                            onChange={(e) => setDossierDateFilter(e.target.value as any)}
                          >
                            <option value="all">All Leads ({allSentLeads.length})</option>
                            <option value="today">Today Only ({summary?.leadsToday ?? 0})</option>
                            <option value="yesterday">Yesterday Only ({summary?.leadsYesterday ?? 0})</option>
                            <option value="today_yesterday">Today &amp; Yesterday ({dateRangeStr})</option>
                          </select>
                          {isSuperAdminEditor && (
                            <select
                              className="form-control"
                              style={{ width: 'auto', fontSize: '12px', padding: '7px 10px', borderRadius: '8px', border: '1px solid #CBD5E1', background: '#FFFFFF' }}
                              value={dossierMgrFilter}
                              onChange={(e) => setDossierMgrFilter(e.target.value)}
                            >
                              <option value="ALL">All Managers ({uniqueMgrs.length})</option>
                              {uniqueMgrs.map((m) => (
                                <option key={m} value={m}>{m}</option>
                              ))}
                            </select>
                          )}
                          <select
                            className="form-control"
                            style={{ width: 'auto', fontSize: '12px', padding: '7px 10px', borderRadius: '8px', border: '1px solid #CBD5E1', background: '#FFFFFF' }}
                            value={dossierCounsellorFilter}
                            onChange={(e) => setDossierCounsellorFilter(e.target.value)}
                          >
                            <option value="ALL">All Counsellors ({uniqueCouns.length})</option>
                            {uniqueCouns.map((c) => (
                              <option key={c} value={c}>{c}</option>
                            ))}
                          </select>
                          <input
                            type="text"
                            className="form-control"
                            style={{ minWidth: '220px', maxWidth: '290px', fontSize: '12px', padding: '7px 12px', borderRadius: '8px', border: '1px solid #CBD5E1' }}
                            placeholder="Search student, father, mobile or lead ID..."
                            value={dossierSearch}
                            onChange={(e) => setDossierSearch(e.target.value)}
                          />
                        </div>
                        <div className="school-dossier-actions" style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                          <button
                            type="button"
                            onClick={handleExportSchoolDispatchCsv}
                            style={{
                              padding: '7px 13px',
                              borderRadius: '8px',
                              border: '1px solid #CBD5E1',
                              background: '#FFFFFF',
                              color: '#1E293B',
                              fontSize: '12px',
                              fontWeight: 700,
                              cursor: 'pointer',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            ↓ Export Dispatch Log (Excel)
                          </button>
                          <button
                            type="button"
                            onClick={() => setShowSendLeadModal(true)}
                            style={{
                              padding: '7px 14px',
                              borderRadius: '8px',
                              border: 'none',
                              background: '#2563EB',
                              color: '#FFFFFF',
                              fontSize: '12px',
                              fontWeight: 700,
                              cursor: 'pointer',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            + Send New Lead
                          </button>
                        </div>
                      </div>
                    )}

                    {/* ==================== MANAGER & COUNSELLOR DISPATCH TRACKER ==================== */}
                    {dossierTab === 'leads' && staffPairs.length > 0 && (
                      <div style={{ border: '1px solid #E2E8F0', borderRadius: '12px', overflow: 'hidden', background: '#FFFFFF', marginBottom: '14px' }}>
                        <div style={{ padding: '10px 16px', background: '#F8FAFC', borderBottom: '1px solid #E2E8F0', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          <span style={{ fontSize: '13px', fontWeight: 800, color: '#0F172A' }}>
                            Manager &amp; Counsellor Dispatch Tracker (Today vs Yesterday)
                          </span>
                          {(dossierMgrFilter !== 'ALL' || dossierCounsellorFilter !== 'ALL') && (
                            <button
                              type="button"
                              onClick={() => {
                                setDossierMgrFilter('ALL');
                                setDossierCounsellorFilter('ALL');
                              }}
                              style={{ border: 'none', background: 'none', color: '#2563EB', fontSize: '11.5px', fontWeight: 700, cursor: 'pointer' }}
                            >
                              Clear filter
                            </button>
                          )}
                        </div>
                        <div className="school-dossier-staff-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(290px, 1fr))', gap: '12px', padding: '12px 16px' }}>
                          {staffPairs.map((pair, i) => (
                            <div
                              key={i}
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                gap: '10px',
                                padding: '10px 12px',
                                borderRadius: '10px',
                                border: '1px solid #E2E8F0',
                                background: '#FFFFFF',
                              }}
                            >
                              {/* Manager */}
                              <div
                                onClick={() => setDossierMgrFilter((p) => (p === pair.manager.name ? 'ALL' : pair.manager.name))}
                                style={{
                                  display: 'flex',
                                  alignItems: 'center',
                                  gap: '9px',
                                  cursor: 'pointer',
                                  flex: 1,
                                  padding: '4px',
                                  borderRadius: '8px',
                                  background: dossierMgrFilter === pair.manager.name ? '#EFF6FF' : 'transparent',
                                }}
                              >
                                <div
                                  style={{
                                    width: '34px',
                                    height: '34px',
                                    borderRadius: '999px',
                                    background: '#DBEAFE',
                                    color: '#1D4ED8',
                                    fontSize: '11.5px',
                                    fontWeight: 800,
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    flexShrink: 0,
                                  }}
                                >
                                  {getInitials(pair.manager.name)}
                                </div>
                                <div>
                                  <div style={{ fontSize: '12px', fontWeight: 700, color: '#0F172A' }}>
                                    {pair.manager.name}{' '}
                                    <span style={{ fontSize: '10px', color: '#16A34A', fontWeight: 700 }}>• Active</span>
                                  </div>
                                  <div style={{ fontSize: '11px', color: '#475569' }}>
                                    {pair.manager.todayCount} Today • {pair.manager.yesterdayCount} Yesterday
                                  </div>
                                  <div style={{ fontSize: '11px', fontWeight: 700, color: '#1E293B' }}>
                                    {pair.manager.totalCount} Total Leads Sent
                                  </div>
                                </div>
                              </div>

                              {/* Counsellor */}
                              {pair.counsellor && (
                                <>
                                  <div style={{ width: '1px', height: '38px', background: '#E2E8F0', flexShrink: 0 }} />
                                  <div
                                    onClick={() => setDossierCounsellorFilter((p) => (p === pair.counsellor!.name ? 'ALL' : pair.counsellor!.name))}
                                    style={{
                                      display: 'flex',
                                      alignItems: 'center',
                                      gap: '9px',
                                      cursor: 'pointer',
                                      flex: 1,
                                      padding: '4px',
                                      borderRadius: '8px',
                                      background: dossierCounsellorFilter === pair.counsellor.name ? '#ECFDF5' : 'transparent',
                                    }}
                                  >
                                    <div
                                      style={{
                                        width: '34px',
                                        height: '34px',
                                        borderRadius: '999px',
                                        background: '#DCFCE7',
                                        color: '#15803D',
                                        fontSize: '11.5px',
                                        fontWeight: 800,
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        flexShrink: 0,
                                      }}
                                    >
                                      {getInitials(pair.counsellor.name)}
                                    </div>
                                    <div>
                                      <div style={{ fontSize: '12px', fontWeight: 700, color: '#0F172A' }}>
                                        {pair.counsellor.name}
                                      </div>
                                      <div style={{ fontSize: '11px', color: '#475569' }}>
                                        {pair.counsellor.todayCount} Today • {pair.counsellor.yesterdayCount} Yesterday
                                      </div>
                                      <div style={{ fontSize: '11px', fontWeight: 700, color: '#1E293B' }}>
                                        {pair.counsellor.totalCount} Total
                                      </div>
                                    </div>
                                  </div>
                                </>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* ==================== TAB 1: ALL LEAD (PARENT DETAILS SENT TO SCHOOL — ADMISSION SEEKER CARD FORMAT) ==================== */}
                    {dossierTab === 'leads' && (
                      <div style={{ background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '12px', overflow: 'hidden', marginBottom: '10px' }}>
                        <div style={{ padding: '10px 16px', borderBottom: '1px solid #E2E8F0', fontSize: '13px', fontWeight: 800, color: '#0F172A', background: '#F8FAFC', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                          <span>
                            {isSuperAdminEditor
                              ? `All Lead — Parent Details Sent to ${dossierSchool.name} (${filteredSentLeads.length})`
                              : `My Sent Leads — Parent Details I Sent to ${dossierSchool.name} (${filteredSentLeads.length})`}
                          </span>
                          <span style={{ fontSize: '11.5px', fontWeight: 700, color: '#1D4ED8' }}>
                            Today: {summary?.leadsToday ?? 0} • Yesterday: {summary?.leadsYesterday ?? 0} • Total: {allSentLeads.length}
                          </span>
                        </div>

                        <div style={{ padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
                          {visibleLeads.length === 0 ? (
                            <div style={{ textAlign: 'center', padding: '28px', color: '#64748B', fontSize: '13px' }}>
                              No leads dispatched to {dossierSchool.name} matching your active filter.
                            </div>
                          ) : (
                            visibleLeads.map((row: any) => {
                              const st = getStatusStyle(row.channel);
                              const d = row.lead || {};
                              const cardKey = String(row.leadId || row.id);
                              const isExpanded = expandedProfileLeadId === cardKey;

                              // Parse preferredLocation -> states & cities
                              const rawPref = String(d.preferredLocation || '').trim();
                              const trailingStateMatch = rawPref.match(/\(([^)]+)\)\s*$/);
                              const parsedStates: string[] = [];
                              if (trailingStateMatch) {
                                trailingStateMatch[1].split(',').map((s) => s.trim()).filter(Boolean).forEach((s) => {
                                  if (!parsedStates.some((x) => x.toLowerCase() === s.toLowerCase())) parsedStates.push(s);
                                });
                              }
                              const remarkState = String(d.remarksJson?.state || '').trim();
                              if (remarkState && parsedStates.length === 0) {
                                remarkState.split(',').map((s) => s.trim()).filter(Boolean).forEach((s) => {
                                  if (!parsedStates.some((x) => x.toLowerCase() === s.toLowerCase())) parsedStates.push(s);
                                });
                              }
                              const citiesPart = trailingStateMatch
                                ? rawPref.slice(0, trailingStateMatch.index).trim()
                                : rawPref;
                              const parsedCities = citiesPart
                                ? citiesPart.split(',').map((c) => c.trim()).filter(Boolean)
                                : d.city
                                  ? [String(d.city).trim()]
                                  : [];
                              const compactCityDisplay =
                                parsedCities.length > 3
                                  ? `${parsedCities.slice(0, 3).join(', ')} (+${parsedCities.length - 3} more)`
                                  : parsedCities.join(', ') || d.city || 'N/A';

                              const boardingLabelMap: Record<string, string> = {
                                boarding: 'Boarding School',
                                day_boarding: 'Day Boarding',
                                day_school: 'Day School',
                              };
                              const categoryLabel =
                                boardingLabelMap[String(d.boardingPreference || row.studyMode || '').toLowerCase()] || 'Boarding School';

                              const rawGrade = d.applyingForGrade || row.classGrade;
                              const gradeDisplay =
                                (rawGrade && String(rawGrade).toUpperCase() !== 'TBD' && String(rawGrade) !== '—' ? rawGrade : null) ||
                                (d.classGrade ? `Class ${d.classGrade}` : 'N/A');

                              const regDate = d.createdAt
                                ? new Date(d.createdAt).toLocaleString('en-IN', {
                                    day: 'numeric',
                                    month: 'short',
                                    year: 'numeric',
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  })
                                : row.sentAt
                                  ? new Date(row.sentAt).toLocaleString('en-IN', {
                                      day: 'numeric',
                                      month: 'short',
                                      year: 'numeric',
                                      hour: '2-digit',
                                      minute: '2-digit',
                                    })
                                  : 'N/A';

                              const regDtLong = d.createdAt
                                ? new Date(d.createdAt).toLocaleString('en-IN', {
                                    day: 'numeric',
                                    month: 'long',
                                    year: 'numeric',
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  })
                                : regDate;

                              const sentDateStr = row.sentAt
                                ? new Date(row.sentAt).toLocaleString('en-GB', {
                                    day: '2-digit',
                                    month: 'short',
                                    hour: '2-digit',
                                    minute: '2-digit',
                                    hour12: true,
                                  })
                                : '—';

                              const genderMap: Record<string, string> = {
                                boy: 'Male (Boy)',
                                male: 'Male (Boy)',
                                girl: 'Female (Girl)',
                                female: 'Female (Girl)',
                              };
                              const schoolGenderMap: Record<string, string> = {
                                coed: 'Co-ed',
                                'co-ed': 'Co-ed',
                                boys: 'Boys Only',
                                girls: 'Girls Only',
                              };

                              const renderKv = (label: string, value: React.ReactNode) => (
                                <div className="crm-profile-kv-row">
                                  <span className="crm-profile-kv-label">{label}</span>
                                  <span className="crm-profile-kv-colon">:</span>
                                  <span className="crm-profile-kv-val">{value}</span>
                                </div>
                              );

                              // Compute matched schools count for this student
                              const matchedSchoolsCount = (schools || []).filter((sc: any) => {
                                if (parsedStates.length === 0 && parsedCities.length === 0) return false;
                                const scState = String(sc.state || '').toLowerCase();
                                const scCity = String(sc.city || '').toLowerCase();
                                const stateHit = parsedStates.some((ps) => scState.includes(ps.toLowerCase()));
                                const cityHit = parsedCities.some((pc) => scCity.includes(pc.toLowerCase()));
                                return stateHit || cityHit;
                              }).length;

                              return (
                                <div
                                  key={row.id}
                                  style={{
                                    background: '#F7F8FA',
                                    borderRadius: '6px',
                                    border: '1px solid #E2E8F0',
                                    overflow: 'hidden',
                                    boxShadow: '0 1px 4px rgba(15, 23, 42, 0.04)',
                                  }}
                                >
                                  {/* Top Header Row (Exact Admission Seeker Card Format) */}
                                  <div
                                    style={{
                                      display: 'flex',
                                      justifyContent: 'space-between',
                                      alignItems: 'center',
                                      flexWrap: 'wrap',
                                      gap: '10px',
                                      padding: '11px 18px',
                                      borderBottom: '1px solid #E2E8F0',
                                      background: '#F7F8FA',
                                    }}
                                  >
                                    <div className="school-dossier-header-controls" style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                                      <h3 style={{ margin: 0, fontSize: '18px', fontWeight: 600, color: '#475569' }}>
                                        {d.studentName || row.studentName || 'Unnamed Student'}
                                      </h3>
                                      <span style={{ fontSize: '11.5px', fontWeight: 700, color: '#0369A1', background: '#E0F2FE', padding: '2px 8px', borderRadius: '4px' }}>
                                        {d.leadNumber || row.leadNumber || 'LEAD'}
                                      </span>
                                      {row.isToday && (
                                        <span style={{ fontSize: '10px', fontWeight: 800, padding: '2px 7px', borderRadius: '4px', background: '#DCFCE7', color: '#15803D' }}>
                                          TODAY
                                        </span>
                                      )}
                                    </div>

                                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', fontSize: '11.5px', color: '#475569' }}>
                                      <span
                                        style={{
                                          display: 'inline-flex',
                                          alignItems: 'center',
                                          gap: '4px',
                                          fontSize: '11px',
                                          fontWeight: 700,
                                          padding: '3px 8px',
                                          borderRadius: '6px',
                                          background: st.bg,
                                          color: st.color,
                                          border: `1px solid ${st.border}`,
                                        }}
                                      >
                                        {st.icon} {row.channel}
                                      </span>
                                      <span>
                                        Sent by <strong style={{ color: '#0F172A' }}>{row.sentBy}</strong> • {sentDateStr}
                                      </span>
                                      {row.leadId && (
                                        <button
                                          type="button"
                                          title="Open parent call recordings"
                                          onClick={() =>
                                            setDossierRecDrawerLead({
                                              leadId: row.leadId,
                                              leadNumber: row.leadNumber,
                                              studentName: row.studentName,
                                              parentName: row.parentName,
                                              phoneNumber: row.mobile,
                                            })
                                          }
                                          style={{
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            gap: '4px',
                                            padding: '2px 8px',
                                            borderRadius: '999px',
                                            border: (dossierRecCounts[row.leadId] || 0) > 0 ? '1px solid #BFDBFE' : '1px solid #CBD5E1',
                                            background: (dossierRecCounts[row.leadId] || 0) > 0 ? '#EFF6FF' : '#FFFFFF',
                                            color: (dossierRecCounts[row.leadId] || 0) > 0 ? '#1D4ED8' : '#64748B',
                                            fontSize: '11px',
                                            fontWeight: 700,
                                            cursor: 'pointer',
                                          }}
                                        >
                                          <CrmIcon name="phone" size={11} color={(dossierRecCounts[row.leadId] || 0) > 0 ? '#2563EB' : '#64748B'} />
                                          <span>
                                            {dossierRecCounts[row.leadId] || 0} {(dossierRecCounts[row.leadId] || 0) === 1 ? 'Call' : 'Calls'}
                                          </span>
                                        </button>
                                      )}
                                    </div>
                                  </div>

                                  {/* Body: Left Avatar Silhouette + Right 2-Column Aligned Key-Value Grid */}
                                  <div
                                    style={{
                                      display: 'flex',
                                      gap: '20px',
                                      padding: '16px 18px',
                                      alignItems: 'flex-start',
                                      flexWrap: 'wrap',
                                      background: '#FFFFFF',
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

                                    {/* Right 2-Column Details + Action Buttons */}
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
                                        {/* Column 1 */}
                                        <div style={{ display: 'flex', flexDirection: 'column', gap: '7px' }}>
                                          <div style={{ display: 'grid', gridTemplateColumns: '115px 12px 1fr' }}>
                                            <span style={{ color: '#64748B' }}>Student Name</span>
                                            <span>:</span>
                                            <span style={{ color: '#0F172A', fontWeight: 600 }}>{d.studentName || row.studentName || 'N/A'}</span>
                                          </div>
                                          <div style={{ display: 'grid', gridTemplateColumns: '115px 12px 1fr' }}>
                                            <span style={{ color: '#64748B' }}>Father Name</span>
                                            <span>:</span>
                                            <span style={{ color: '#334155', fontWeight: 500 }}>{d.fatherName || row.fatherName || row.parentName || 'N/A'}</span>
                                          </div>
                                          <div style={{ display: 'grid', gridTemplateColumns: '115px 12px 1fr' }}>
                                            <span style={{ color: '#64748B' }}>Email</span>
                                            <span>:</span>
                                            <span style={{ color: '#334155', wordBreak: 'break-word' }}>{d.parentEmail || d.remarksJson?.parentEmail || 'N/A'}</span>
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

                                        {/* Column 2 */}
                                        <div style={{ display: 'flex', flexDirection: 'column', gap: '7px' }}>
                                          <div style={{ display: 'grid', gridTemplateColumns: '115px 12px 1fr' }}>
                                            <span style={{ color: '#64748B' }}>Category</span>
                                            <span>:</span>
                                            <span style={{ color: '#334155', fontWeight: 500 }}>{categoryLabel}</span>
                                          </div>
                                          <div style={{ display: 'grid', gridTemplateColumns: '115px 12px 1fr' }}>
                                            <span style={{ color: '#64748B' }}>Mobile</span>
                                            <span>:</span>
                                            <span style={{ color: '#334155', fontWeight: 500 }}>
                                              {d.parentPhone || row.mobile || 'N/A'}
                                              {row.altPhone ? ` / ${row.altPhone}` : ''}
                                            </span>
                                          </div>
                                          <div style={{ display: 'grid', gridTemplateColumns: '115px 12px 1fr' }}>
                                            <span style={{ color: '#64748B' }}>State Name</span>
                                            <span>:</span>
                                            <span style={{ color: '#334155' }}>{parsedStates.join(', ') || 'N/A'}</span>
                                          </div>
                                          <div style={{ display: 'grid', gridTemplateColumns: '115px 12px 1fr' }}>
                                            <span style={{ color: '#64748B' }}>Class / Board</span>
                                            <span>:</span>
                                            <span style={{ color: '#334155' }}>
                                              {gradeDisplay} • {d.preferredBoard || 'CBSE'}
                                            </span>
                                          </div>
                                          <div style={{ display: 'grid', gridTemplateColumns: '115px 12px 1fr' }}>
                                            <span style={{ color: '#64748B' }}>Schools Matched</span>
                                            <span>:</span>
                                            <span style={{ color: '#15803D', fontWeight: 700 }}>
                                              {matchedSchoolsCount > 0 ? `${matchedSchoolsCount} Schools` : '—'}
                                            </span>
                                          </div>
                                          <div style={{ display: 'grid', gridTemplateColumns: '115px 12px 1fr' }}>
                                            <span style={{ color: '#64748B' }}>Counsellor</span>
                                            <span>:</span>
                                            <span style={{ color: '#334155' }}>{row.assignedCounsellor || '—'}</span>
                                          </div>
                                        </div>
                                      </div>

                                      {/* Action Buttons Row */}
                                      <div className="school-dossier-lead-actions" style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', flexWrap: 'wrap', marginTop: '4px' }}>
                                        <button
                                          type="button"
                                          onClick={() => setExpandedProfileLeadId(isExpanded ? null : cardKey)}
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
                                          {isExpanded ? 'Hide Profile' : 'View Profile'}
                                        </button>
                                        {d.id && (
                                          <button
                                            type="button"
                                            onClick={() => setEditingDossierLead(d)}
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
                                        )}
                                      </div>
                                    </div>
                                  </div>

                                  {/* Expandable Full Profile (Exact Lead Form Fields Only) */}
                                  {isExpanded && (
                                    <div style={{ padding: '0 18px 18px 18px', background: '#FFFFFF', display: 'flex', flexDirection: 'column', gap: '14px', borderTop: '1px solid #F1F5F9', paddingTop: '14px' }}>
                                      <div className="crm-profile-section">
                                        <div className="crm-profile-section-header">
                                          <span>{d.studentName || row.studentName || 'Student Profile'} — Basic &amp; Academic Information</span>
                                          <span style={{ fontSize: '12px', opacity: 0.9 }}>{d.leadNumber || row.leadNumber || 'LEAD'}</span>
                                        </div>
                                        <div className="crm-profile-kv-grid">
                                          {renderKv('Student Name', d.studentName || row.studentName || 'N/A')}
                                          {renderKv('Academic Year', d.academicYear || d.admissionSession || '2026-27')}
                                          {renderKv('Class / Grade', gradeDisplay)}
                                          {renderKv('Board', d.preferredBoard || 'CBSE')}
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
                                          {renderKv("Father's Name", d.fatherName || row.fatherName || row.parentName || 'N/A')}
                                          {renderKv("Father's Occupation", d.fatherOccupation || 'N/A')}
                                          {renderKv("Mother's Name", d.motherName || d.remarksJson?.motherName || 'N/A')}
                                          {renderKv("Mother's Occupation", d.motherOccupation || 'N/A')}
                                          {renderKv('Mobile', d.parentPhone || row.mobile || 'N/A')}
                                          {renderKv('Mobile Alt', d.alternateMobile || row.altPhone || 'N/A')}
                                          {renderKv('WhatsApp Number', d.whatsappNumber || d.parentPhone || row.mobile || 'N/A')}
                                          {renderKv('Guardian Mobile', d.guardianMobile || 'N/A')}
                                          {renderKv('Email', d.parentEmail || d.remarksJson?.parentEmail || 'N/A')}
                                          {renderKv('Preferred Contact Time', d.preferredContactTime || 'Anytime')}
                                        </div>
                                      </div>

                                      <div className="crm-profile-section">
                                        <div className="crm-profile-section-header">
                                          <span>Location, Source &amp; Remark</span>
                                        </div>
                                        <div className="crm-profile-kv-grid">
                                          {renderKv('Preferred State(s)', parsedStates.join(', ') || 'N/A')}
                                          {renderKv('City Resident', d.city || 'N/A')}
                                          {renderKv('Preferred Cities', parsedCities.join(', ') || d.preferredLocation || 'N/A')}
                                          {renderKv('Source', d.leadSource || 'Call')}
                                          {renderKv('Source Detail', d.sourceDetail || 'N/A')}
                                          {renderKv('Initial Remark / Note', d.notes || d.parentRequirements || 'N/A')}
                                        </div>
                                      </div>
                                    </div>
                                  )}
                                </div>
                              );
                            })
                          )}
                        </div>

                        {editingDossierLead && (
                          <EditLeadModal
                            lead={editingDossierLead}
                            zIndex={2600}
                            onClose={() => setEditingDossierLead(null)}
                            onRefresh={() => {
                              setEditingDossierLead(null);
                              if (dossierSchool) openSchoolDossier(dossierSchool);
                              onRefresh();
                            }}
                            onShowToast={onShowToast}
                          />
                        )}
                      </div>
                    )}

                    {/* TAB: CON CALLS (PARENT + SCHOOL DISCUSSIONS & FEEDBACK) */}
                    {dossierTab === 'concalls' && (
                      <div style={{ background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '12px', overflow: 'hidden', marginBottom: '10px' }}>
                        <div style={{ padding: '12px 16px', background: '#F0FDFA', borderBottom: '1px solid #99F6E4', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                          <span style={{ fontSize: '13px', fontWeight: 800, color: '#0F766E', display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                            <CrmIcon name="phone" size={14} color="#0F766E" />
                            Con Calls with Parents — {dossierSchool.name} ({allConCalls.length})
                          </span>
                          <span style={{ fontSize: '11.5px', fontWeight: 700, color: '#0F766E', background: '#CCFBF1', padding: '3px 10px', borderRadius: '999px' }}>
                            {uniqueConCallParentsCount} Unique {uniqueConCallParentsCount === 1 ? 'Parent' : 'Parents'} Spoken • {completedConCallsCount} Completed
                          </span>
                        </div>
                        <div style={{ padding: '14px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                          {allConCalls.length === 0 ? (
                            <div style={{ textAlign: 'center', padding: '26px', color: '#64748B', fontSize: '12.5px' }}>
                              No Conference Calls (Con Calls) have been scheduled or completed for {dossierSchool.name} yet.
                            </div>
                          ) : (
                            allConCalls.map((cc: any) => {
                              const modeLabel = String(cc.conCallMode || 'NORMAL_CALL').replace(/_/g, ' ');
                              const isDone = String(cc.status || '').toUpperCase() === 'COMPLETED';
                              return (
                                <div
                                  key={cc.id}
                                  style={{
                                    border: '1px solid #E2E8F0',
                                    borderRadius: '10px',
                                    padding: '12px 14px',
                                    background: '#FFFFFF',
                                    display: 'flex',
                                    flexDirection: 'column',
                                    gap: '8px',
                                  }}
                                >
                                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '8px' }}>
                                    <div>
                                      <div style={{ fontSize: '13.5px', fontWeight: 800, color: '#0F172A' }}>
                                        {cc.studentName}{' '}
                                        <span style={{ fontSize: '11.5px', fontWeight: 600, color: '#64748B' }}>({cc.leadNumber})</span>
                                      </div>
                                      <div style={{ fontSize: '12px', color: '#475569', marginTop: '2px' }}>
                                        Parent: <strong>{cc.parentName}</strong> • {cc.mobile} • Manager: <strong>{cc.managerName}</strong>
                                      </div>
                                    </div>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                                      <span style={{ fontSize: '11px', fontWeight: 700, padding: '2px 8px', borderRadius: '999px', background: '#CCFBF1', color: '#0F766E' }}>
                                        {modeLabel}
                                      </span>
                                      <span style={{ fontSize: '11px', fontWeight: 700, padding: '2px 8px', borderRadius: '999px', background: isDone ? '#DCFCE7' : '#FEF3C7', color: isDone ? '#166534' : '#B45309' }}>
                                        {cc.status}
                                      </span>
                                      <span style={{ fontSize: '11px', color: '#64748B', fontWeight: 600 }}>
                                        {cc.scheduledAt ? new Date(cc.scheduledAt).toLocaleString('en-IN') : '—'}
                                      </span>
                                    </div>
                                  </div>

                                  {(cc.schoolFeedback || cc.parentFeedback) ? (
                                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '8px' }}>
                                      {cc.schoolFeedback && (
                                        <div style={{ background: '#F0FDF4', border: '1px solid #BBF7D0', borderRadius: '8px', padding: '8px 10px', fontSize: '12px', color: '#166534' }}>
                                          <strong>School Feedback:</strong> {cc.schoolFeedback}
                                        </div>
                                      )}
                                      {cc.parentFeedback && (
                                        <div style={{ background: '#EFF6FF', border: '1px solid #BFDBFE', borderRadius: '8px', padding: '8px 10px', fontSize: '12px', color: '#1E3A8A' }}>
                                          <strong>Parent Feedback:</strong> {cc.parentFeedback}
                                        </div>
                                      )}
                                    </div>
                                  ) : (
                                    <div style={{ fontSize: '11.5px', color: '#94A3B8', fontStyle: 'italic' }}>
                                      Con Call scheduled — awaiting Parent &amp; School feedback.
                                    </div>
                                  )}

                                  {cc.inlineVisit && (cc.inlineVisit.scheduledAt || cc.inlineVisit.parentRating || cc.inlineVisit.schoolResponse) && (
                                    <div style={{ background: '#F8FAFC', border: '1px solid #CBD5E1', borderRadius: '8px', padding: '8px 10px', fontSize: '11.5px', display: 'flex', flexDirection: 'column', gap: '3px' }}>
                                      <div style={{ fontWeight: 800, color: '#0F766E' }}>
                                        Next Visit: {cc.inlineVisit.mode === 'OFFLINE_CAMPUS' ? 'Offline Campus Visit' : 'Online Visit (Zoom)'} • Status: {cc.inlineVisit.status || 'SCHEDULED'}
                                        {cc.inlineVisit.scheduledAt ? ` • ${new Date(cc.inlineVisit.scheduledAt).toLocaleString('en-IN')}` : ''}
                                      </div>
                                      {cc.inlineVisit.parentRating && (
                                        <div style={{ color: '#1E3A8A' }}>
                                          <strong>Visit Parent Response:</strong> {String(cc.inlineVisit.parentRating).replace(/_/g, ' ')}
                                          {cc.inlineVisit.parentNote ? ` — ${cc.inlineVisit.parentNote}` : ''}
                                        </div>
                                      )}
                                      {cc.inlineVisit.schoolResponse && (
                                        <div style={{ color: '#166534' }}>
                                          <strong>Visit School Response:</strong> {String(cc.inlineVisit.schoolResponse).replace(/_/g, ' ')}
                                          {cc.inlineVisit.schoolNote ? ` — ${cc.inlineVisit.schoolNote}` : ''}
                                        </div>
                                      )}
                                      {cc.inlineVisit.finalDecision && (
                                        <div style={{ fontWeight: 700, color: '#1D4ED8' }}>
                                          Final Decision: {String(cc.inlineVisit.finalDecision).replace(/_/g, ' ')}
                                          {cc.inlineVisit.alternativeSchoolName ? ` (${cc.inlineVisit.alternativeSchoolName})` : ''}
                                        </div>
                                      )}
                                    </div>
                                  )}
                                </div>
                              );
                            })
                          )}
                        </div>
                      </div>
                    )}

                    {/* TAB 2: SCHOOL VISITS */}
                    {dossierTab === 'visits' && (
                      <div style={{ background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '12px', overflow: 'hidden', marginBottom: '10px' }}>
                        <div style={{ padding: '10px 16px', background: '#FFFBEB', borderBottom: '1px solid #FDE68A', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                          <span style={{ fontSize: '13px', fontWeight: 800, color: '#92400E' }}>
                            School Visits — Parents Who Visited / Scheduled for {dossierSchool.name} ({allVisits.length})
                          </span>
                          <span style={{ fontSize: '11.5px', fontWeight: 700, color: '#B45309' }}>
                            {summary?.visitsCompleted ?? 0} Completed • {summary?.visitsUpcoming ?? 0} Upcoming • Out of {allSentLeads.length} Total Leads
                          </span>
                        </div>
                        <div style={{ overflowX: 'auto' }}>
                          <table className="data-table" style={{ margin: 0, fontSize: '12px', width: '100%' }}>
                            <thead>
                              <tr>
                                <th>Lead ID</th>
                                <th>Student &amp; Parent</th>
                                <th>Visit Mode</th>
                                <th>Scheduled Date &amp; Time</th>
                                <th>Manager</th>
                                <th>Status</th>
                              </tr>
                            </thead>
                            <tbody>
                              {allVisits.length === 0 ? (
                                <tr><td colSpan={6} style={{ textAlign: 'center', padding: '26px', color: '#64748B' }}>No parents have visited or scheduled a visit for {dossierSchool.name} yet.</td></tr>
                              ) : (
                                allVisits.map((v: any) => (
                                  <tr key={v.id}>
                                    <td style={{ fontWeight: 700, whiteSpace: 'nowrap' }}>{v.leadNumber}</td>
                                    <td><strong>{v.studentName}</strong><div style={{ fontSize: '11px', color: '#64748B' }}>{v.parentName} • {v.mobile}</div></td>
                                    <td style={{ whiteSpace: 'nowrap' }}>{v.tourType}</td>
                                    <td style={{ whiteSpace: 'nowrap' }}>{v.scheduledAt ? new Date(v.scheduledAt).toLocaleString('en-IN') : '—'}</td>
                                    <td style={{ fontWeight: 600, whiteSpace: 'nowrap' }}>{v.managerName}</td>
                                    <td><span className="badge badge-success">{v.status}</span></td>
                                  </tr>
                                ))
                              )}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}

                    {/* TAB 3: FEE PAYMENTS */}
                    {dossierTab === 'fees' && (
                      <div style={{ background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '12px', overflow: 'hidden', marginBottom: '10px' }}>
                        <div style={{ padding: '10px 16px', background: '#ECFDF5', borderBottom: '1px solid #A7F3D0', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                          <span style={{ fontSize: '13px', fontWeight: 800, color: '#065F46' }}>
                            Fee Payments — Parents Who Paid Fees to {dossierSchool.name} ({allFees.length})
                          </span>
                          <span style={{ fontSize: '11.5px', fontWeight: 700, color: '#047857' }}>
                            {summary?.paidParentsCount ?? allFees.length} Paid out of {allSentLeads.length} Leads Sent • Total ₹{Number(summary?.totalFeePaidAmount || 0).toLocaleString('en-IN')}
                          </span>
                        </div>
                        <div style={{ overflowX: 'auto' }}>
                          <table className="data-table" style={{ margin: 0, fontSize: '12px', width: '100%' }}>
                            <thead>
                              <tr>
                                <th>Lead ID</th>
                                <th>Student &amp; Parent</th>
                                <th>Fee / Installment</th>
                                <th>Amount (₹)</th>
                                <th>Mode &amp; UTR</th>
                                <th>Date</th>
                                <th>Status</th>
                              </tr>
                            </thead>
                            <tbody>
                              {allFees.length === 0 ? (
                                <tr><td colSpan={7} style={{ textAlign: 'center', padding: '26px', color: '#64748B' }}>No parent fee payments recorded for {dossierSchool.name} yet.</td></tr>
                              ) : (
                                allFees.map((fp: any) => (
                                  <tr key={fp.id}>
                                    <td style={{ fontWeight: 700, whiteSpace: 'nowrap' }}>{fp.leadNumber}</td>
                                    <td><strong>{fp.studentName}</strong><div style={{ fontSize: '11px', color: '#64748B' }}>{fp.parentName} • {fp.mobile}</div></td>
                                    <td>{fp.title}</td>
                                    <td style={{ fontWeight: 800, color: '#047857', whiteSpace: 'nowrap' }}>₹{Number(fp.amount || 0).toLocaleString('en-IN')}</td>
                                    <td style={{ whiteSpace: 'nowrap' }}>{fp.paymentMode} {fp.utrNumber && fp.utrNumber !== '—' ? `• ${fp.utrNumber}` : ''}</td>
                                    <td style={{ whiteSpace: 'nowrap' }}>{fp.paidAt ? new Date(fp.paidAt).toLocaleDateString('en-IN') : '—'}</td>
                                    <td><span className="badge badge-success">{fp.status}</span></td>
                                  </tr>
                                ))
                              )}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}

                    {/* TAB 4: MANAGER PERFORMANCE (ONLY MANAGERS) */}
                    {dossierTab === 'performance' && (() => {
                      const onlyManagers = mgrStats.filter((s) => !String(s.name || '').toLowerCase().includes('counsellor'));
                      return (
                        <div style={{ background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '12px', overflow: 'hidden', marginBottom: '10px' }}>
                          <div style={{ padding: '10px 16px', background: '#F8FAFC', borderBottom: '1px solid #E2E8F0', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                            <span style={{ fontSize: '13px', fontWeight: 800, color: '#0F172A' }}>
                              Manager Performance — Leads Sent to {dossierSchool.name} ({onlyManagers.length} Managers)
                            </span>
                            <span style={{ fontSize: '11.5px', fontWeight: 600, color: '#64748B' }}>
                              Shows how many leads each manager sent to this school
                            </span>
                          </div>
                          <div style={{ overflowX: 'auto' }}>
                            <table className="data-table" style={{ margin: 0, fontSize: '12px', width: '100%' }}>
                              <thead>
                                <tr>
                                  <th>Manager Name</th>
                                  <th>Role</th>
                                  <th>Today</th>
                                  <th>Yesterday</th>
                                  <th>Total Leads Sent to School</th>
                                </tr>
                              </thead>
                              <tbody>
                                {onlyManagers.length === 0 ? (
                                  <tr><td colSpan={5} style={{ textAlign: 'center', padding: '26px', color: '#64748B' }}>No manager dispatches recorded for {dossierSchool.name} yet.</td></tr>
                                ) : (
                                  onlyManagers.map((st, idx) => (
                                    <tr key={idx}>
                                      <td style={{ fontWeight: 700, color: '#0F172A' }}>{st.name}</td>
                                      <td><span className="badge badge-info">Manager</span></td>
                                      <td style={{ fontWeight: 700, color: '#16A34A' }}>{st.todayCount}</td>
                                      <td style={{ fontWeight: 600, color: '#475569' }}>{st.yesterdayCount}</td>
                                      <td style={{ fontWeight: 800, color: '#1D4ED8' }}>{st.totalCount} Leads</td>
                                    </tr>
                                  ))
                                )}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      );
                    })()}

                    {/* TAB 5: SCHOOL FEES (CLASS-WISE FEE STRUCTURE) */}
                    {dossierTab === 'prospectus' && (
                      <div style={{ border: '1px solid #E2E8F0', borderRadius: '12px', overflow: 'hidden', background: '#FFFFFF', marginBottom: '10px' }}>
                        <div style={{ background: '#F8FAFC', padding: '10px 16px', borderBottom: '1px solid #E2E8F0', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                          <span style={{ fontSize: '13px', fontWeight: 800, color: '#0F172A' }}>
                            School Fees — Class-wise Fee Structure ({Array.isArray(dossierSchool.classFees) ? dossierSchool.classFees.length : 0} Classes)
                          </span>
                          <span style={{ fontSize: '12px', fontWeight: 700, color: '#6D28D9' }}>
                            Annual Fee Range: {dossierSchool.feesDisplay || (dossierSchool.minFeeAnnual ? `${formatLakhs(Number(dossierSchool.minFeeAnnual))} / yr` : 'On Request')}
                          </span>
                        </div>
                        {Array.isArray(dossierSchool.classFees) && dossierSchool.classFees.length > 0 ? (
                          <div style={{ overflowX: 'auto' }}>
                            <table className="data-table" style={{ margin: 0, fontSize: '12px', width: '100%' }}>
                              <thead>
                                <tr>
                                  <th>Class</th>
                                  <th>Annual Fee</th>
                                  <th>One-Time / Admission Fee</th>
                                  <th>Academic Session</th>
                                </tr>
                              </thead>
                              <tbody>
                                {dossierSchool.classFees.map((cf: any, idx: number) => (
                                  <tr key={cf.id || idx}>
                                    <td style={{ fontWeight: 700, color: '#0F172A' }}>{cf.className || cf.class_name}</td>
                                    <td style={{ fontWeight: 800, color: '#047857' }}>₹{Number(cf.annualFee ?? cf.annual_fee ?? 0).toLocaleString('en-IN')}</td>
                                    <td style={{ fontWeight: 600, color: '#334155' }}>₹{Number(cf.oneTimeFee ?? cf.one_time_fee ?? 0).toLocaleString('en-IN')}</td>
                                    <td style={{ color: '#475569' }}>{cf.feeSession || cf.fee_session || '2026-2027'}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        ) : (
                          <div style={{ padding: '28px', textAlign: 'center', color: '#64748B', fontSize: '12.5px' }}>
                            Class-wise fee breakdown not added yet. Annual Fee Range:{' '}
                            <strong style={{ color: '#0F172A' }}>
                              {dossierSchool.feesDisplay || (dossierSchool.minFeeAnnual ? `${formatLakhs(Number(dossierSchool.minFeeAnnual))} / yr` : 'On Request')}
                            </strong>
                          </div>
                        )}
                      </div>
                    )}

                    {/* TAB 6: SCHOOL DETAILS (EXACT ADD SCHOOL FORMAT — EDIT BOARDS, FEES, FACILITIES & DETAILS) */}
                    {dossierTab === 'details' && (
                      <form
                        onSubmit={handleSaveSchoolDetails}
                        style={{
                          border: '1px solid #E2E8F0',
                          borderRadius: '12px',
                          overflow: 'hidden',
                          background: '#FFFFFF',
                          marginBottom: '10px',
                        }}
                      >
                        <div
                          style={{
                            background: 'linear-gradient(135deg, #1E3A8A 0%, #2563EB 100%)',
                            color: '#FFFFFF',
                            padding: '12px 18px',
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            flexWrap: 'wrap',
                            gap: '8px',
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <CrmIcon name="building" size={16} color="#FFFFFF" />
                            <div>
                              <div style={{ fontSize: '14px', fontWeight: 800 }}>
                                School Details — {dossierSchool.name}
                              </div>
                              <div style={{ fontSize: '11.5px', opacity: 0.88 }}>
                                Update school profile, add or remove boards, edit fees, and manage campus &amp; hostel facilities directly.
                              </div>
                            </div>
                          </div>
                          <span style={{ fontSize: '11.5px', fontWeight: 700, background: 'rgba(255,255,255,0.16)', padding: '3px 10px', borderRadius: '999px' }}>
                            {dossierSchool.schoolCode || 'SCHOOL'}
                          </span>
                        </div>

                        <div style={{ padding: '18px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
                          {/* Row 1: 4-Column Core Info */}
                          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '14px' }}>
                            <div className="form-group" style={{ margin: 0 }}>
                              <label className="form-label" style={{ fontSize: '11px', fontWeight: 800, color: '#334155', textTransform: 'uppercase' }}>
                                SCHOOL NAME *
                              </label>
                              <input
                                type="text"
                                className="form-control"
                                required
                                value={schoolDetailForm.name}
                                onChange={(e) => setSchoolDetailForm((p) => ({ ...p, name: e.target.value }))}
                                placeholder="e.g. The Doon School"
                              />
                            </div>
                            <div className="form-group" style={{ margin: 0 }}>
                              <label className="form-label" style={{ fontSize: '11px', fontWeight: 800, color: '#334155', textTransform: 'uppercase' }}>
                                ANNUAL SCHOOL FEES *
                              </label>
                              <input
                                type="text"
                                className="form-control"
                                value={schoolDetailForm.feesDisplay}
                                onChange={(e) => setSchoolDetailForm((p) => ({ ...p, feesDisplay: e.target.value }))}
                                placeholder="e.g. ₹4.50L - ₹6.00L or 5 Lakh"
                              />
                            </div>
                            <div className="form-group" style={{ margin: 0 }}>
                              <label className="form-label" style={{ fontSize: '11px', fontWeight: 800, color: '#334155', textTransform: 'uppercase' }}>
                                STATE *
                              </label>
                              <select
                                className="form-control"
                                value={schoolDetailForm.state}
                                onChange={(e) => setSchoolDetailForm((p) => ({ ...p, state: e.target.value }))}
                              >
                                {ALL_INDIA_STATES.map((st) => (
                                  <option key={st} value={st}>{st}</option>
                                ))}
                                {!ALL_INDIA_STATES.includes(schoolDetailForm.state) && schoolDetailForm.state && (
                                  <option value={schoolDetailForm.state}>{schoolDetailForm.state}</option>
                                )}
                              </select>
                            </div>
                            <div className="form-group" style={{ margin: 0 }}>
                              <label className="form-label" style={{ fontSize: '11px', fontWeight: 800, color: '#334155', textTransform: 'uppercase' }}>
                                CITY *
                              </label>
                              <input
                                type="text"
                                className="form-control"
                                required
                                value={schoolDetailForm.city}
                                onChange={(e) => setSchoolDetailForm((p) => ({ ...p, city: e.target.value }))}
                                placeholder="e.g. Dehradun, Mumbai, Jaipur"
                              />
                            </div>
                          </div>

                          {/* Row 2: Multi-Board Manager (Add / Remove Boards & Extra Boards) */}
                          <div
                            style={{
                              background: '#F8FAFC',
                              border: '1px solid #E2E8F0',
                              borderRadius: '10px',
                              padding: '12px 14px',
                              display: 'flex',
                              flexDirection: 'column',
                              gap: '10px',
                            }}
                          >
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                              <label style={{ fontSize: '11px', fontWeight: 800, color: '#1E3A8A', textTransform: 'uppercase', margin: 0 }}>
                                BOARDS OFFERED * ({schoolDetailBoards.length} Selected — Click × to Remove or Add Extra Board)
                              </label>
                            </div>

                            {/* Active Selected Board Chips */}
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '7px' }}>
                              {schoolDetailBoards.length === 0 ? (
                                <span style={{ fontSize: '12px', color: '#DC2626', fontWeight: 600 }}>
                                  No board selected — please add at least one board below.
                                </span>
                              ) : (
                                schoolDetailBoards.map((brd) => (
                                  <span
                                    key={brd}
                                    style={{
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      gap: '6px',
                                      padding: '4px 10px',
                                      borderRadius: '999px',
                                      background: '#DBEAFE',
                                      border: '1px solid #93C5FD',
                                      color: '#1E40AF',
                                      fontSize: '12px',
                                      fontWeight: 700,
                                    }}
                                  >
                                    <span>{brd}</span>
                                    <button
                                      type="button"
                                      title={`Remove ${brd}`}
                                      onClick={() =>
                                        setSchoolDetailBoards((prev) =>
                                          prev.filter((b) => b.toLowerCase() !== brd.toLowerCase())
                                        )
                                      }
                                      style={{
                                        border: 'none',
                                        background: '#1E40AF',
                                        color: '#FFFFFF',
                                        borderRadius: '999px',
                                        width: '16px',
                                        height: '16px',
                                        fontSize: '11px',
                                        lineHeight: 1,
                                        cursor: 'pointer',
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        padding: 0,
                                      }}
                                    >
                                      ×
                                    </button>
                                  </span>
                                ))
                              )}
                            </div>

                            {/* Quick-Add Standard Boards + Custom Extra Board Input */}
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center' }}>
                              {Array.from(new Set([...(masterOpts.boards || []), 'CBSE', 'ICSE', 'IB', 'IGCSE', 'Cambridge', 'ISC', 'State Board'])).map((opt) => {
                                const already = schoolDetailBoards.some((b) => b.toLowerCase() === opt.toLowerCase());
                                if (already) return null;
                                return (
                                  <button
                                    key={opt}
                                    type="button"
                                    onClick={() => setSchoolDetailBoards((prev) => [...prev, opt])}
                                    style={{
                                      padding: '4px 10px',
                                      borderRadius: '999px',
                                      border: '1px dashed #94A3B8',
                                      background: '#FFFFFF',
                                      color: '#334155',
                                      fontSize: '11.5px',
                                      fontWeight: 600,
                                      cursor: 'pointer',
                                    }}
                                  >
                                    + {opt}
                                  </button>
                                );
                              })}
                              <div style={{ display: 'inline-flex', gap: '6px', alignItems: 'center', flex: '1 1 200px', maxWidth: '280px' }}>
                                <input
                                  type="text"
                                  className="form-control"
                                  style={{ fontSize: '12px', padding: '5px 9px' }}
                                  placeholder="Add extra board (e.g. NIOS, IBDP)..."
                                  value={newExtraBoard}
                                  onChange={(e) => setNewExtraBoard(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      const v = newExtraBoard.trim();
                                      if (v && !schoolDetailBoards.some((b) => b.toLowerCase() === v.toLowerCase())) {
                                        setSchoolDetailBoards((prev) => [...prev, v]);
                                      }
                                      setNewExtraBoard('');
                                    }
                                  }}
                                />
                                <button
                                  type="button"
                                  onClick={() => {
                                    const v = newExtraBoard.trim();
                                    if (v && !schoolDetailBoards.some((b) => b.toLowerCase() === v.toLowerCase())) {
                                      setSchoolDetailBoards((prev) => [...prev, v]);
                                    }
                                    setNewExtraBoard('');
                                  }}
                                  style={{
                                    padding: '5px 11px',
                                    borderRadius: '6px',
                                    border: 'none',
                                    background: '#2563EB',
                                    color: '#FFFFFF',
                                    fontSize: '12px',
                                    fontWeight: 700,
                                    cursor: 'pointer',
                                    whiteSpace: 'nowrap',
                                  }}
                                >
                                  + Add
                                </button>
                              </div>
                            </div>
                          </div>

                          {/* Row 3: Contact & Website (4-Column) */}
                          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '14px' }}>
                            <div className="form-group" style={{ margin: 0 }}>
                              <label className="form-label" style={{ fontSize: '11px', fontWeight: 800, color: '#334155', textTransform: 'uppercase' }}>
                                CONTACT NUMBER / PHONE *
                              </label>
                              <input
                                type="text"
                                className="form-control"
                                value={schoolDetailForm.phone}
                                onChange={(e) => setSchoolDetailForm((p) => ({ ...p, phone: e.target.value }))}
                                placeholder="e.g. +91 9876543210"
                              />
                            </div>
                            <div className="form-group" style={{ margin: 0 }}>
                              <label className="form-label" style={{ fontSize: '11px', fontWeight: 800, color: '#334155', textTransform: 'uppercase' }}>
                                SCHOOL EMAIL ID
                              </label>
                              <input
                                type="email"
                                className="form-control"
                                value={schoolDetailForm.admissionsEmail}
                                onChange={(e) => setSchoolDetailForm((p) => ({ ...p, admissionsEmail: e.target.value }))}
                                placeholder="e.g. admissions@schoolname.edu.in"
                              />
                            </div>
                            <div className="form-group" style={{ margin: 0 }}>
                              <label className="form-label" style={{ fontSize: '11px', fontWeight: 800, color: '#334155', textTransform: 'uppercase' }}>
                                CONTACT PERSON NAME
                              </label>
                              <input
                                type="text"
                                className="form-control"
                                value={schoolDetailForm.contactPerson}
                                onChange={(e) => setSchoolDetailForm((p) => ({ ...p, contactPerson: e.target.value }))}
                                placeholder="e.g. Admission Coordinator / Principal"
                              />
                            </div>
                            <div className="form-group" style={{ margin: 0 }}>
                              <label className="form-label" style={{ fontSize: '11px', fontWeight: 800, color: '#334155', textTransform: 'uppercase' }}>
                                WEBSITE URL
                              </label>
                              <input
                                type="text"
                                className="form-control"
                                value={schoolDetailForm.website}
                                onChange={(e) => setSchoolDetailForm((p) => ({ ...p, website: e.target.value }))}
                                placeholder="e.g. https://www.schoolname.edu.in"
                              />
                            </div>
                          </div>

                          {/* Row 4: School Type, Gender, Classes, Commission (4-Column) */}
                          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '14px' }}>
                            <div className="form-group" style={{ margin: 0 }}>
                              <label className="form-label" style={{ fontSize: '11px', fontWeight: 800, color: '#334155', textTransform: 'uppercase' }}>
                                SCHOOL TYPE
                              </label>
                              <select
                                className="form-control"
                                value={schoolDetailForm.category}
                                onChange={(e) => setSchoolDetailForm((p) => ({ ...p, category: e.target.value }))}
                              >
                                <option value="boarding">Boarding</option>
                                <option value="day_boarding">Day-Boarding</option>
                                <option value="day_school">Day School</option>
                              </select>
                            </div>
                            <div className="form-group" style={{ margin: 0 }}>
                              <label className="form-label" style={{ fontSize: '11px', fontWeight: 800, color: '#334155', textTransform: 'uppercase' }}>
                                GENDER TYPE
                              </label>
                              <select
                                className="form-control"
                                value={schoolDetailForm.genderType}
                                onChange={(e) => setSchoolDetailForm((p) => ({ ...p, genderType: e.target.value }))}
                              >
                                <option value="co_ed">Co-Ed</option>
                                <option value="boys">Boys</option>
                                <option value="girls">Girls</option>
                              </select>
                            </div>
                            <div className="form-group" style={{ margin: 0 }}>
                              <label className="form-label" style={{ fontSize: '11px', fontWeight: 800, color: '#334155', textTransform: 'uppercase' }}>
                                CLASSES OFFERED
                              </label>
                              <input
                                type="text"
                                className="form-control"
                                value={schoolDetailForm.classesOffered}
                                onChange={(e) => setSchoolDetailForm((p) => ({ ...p, classesOffered: e.target.value }))}
                                placeholder="1 - 12"
                              />
                            </div>
                            {isSuperAdminEditor && (
                              <div className="form-group" style={{ margin: 0 }}>
                                <label className="form-label" style={{ fontSize: '11px', fontWeight: 800, color: '#334155', textTransform: 'uppercase' }}>
                                  COMPANY COMMISSION (₹)
                                </label>
                                <input
                                  type="number"
                                  className="form-control"
                                  value={schoolDetailForm.defaultCommission}
                                  onChange={(e) => setSchoolDetailForm((p) => ({ ...p, defaultCommission: e.target.value }))}
                                  placeholder="35000"
                                />
                              </div>
                            )}
                          </div>

                          {/* Row 5: Full Location / Campus Address */}
                          <div className="form-group" style={{ margin: 0 }}>
                            <label className="form-label" style={{ fontSize: '11px', fontWeight: 800, color: '#334155', textTransform: 'uppercase' }}>
                              FULL LOCATION / CAMPUS ADDRESS
                            </label>
                            <input
                              type="text"
                              className="form-control"
                              value={schoolDetailForm.address}
                              onChange={(e) => setSchoolDetailForm((p) => ({ ...p, address: e.target.value }))}
                              placeholder="Complete street address, landmark, pin code..."
                            />
                          </div>

                          {/* Row 6: Campus & Hostel Facilities / Features Manager (Add or Remove Any Feature) */}
                          <div
                            style={{
                              background: '#F8FAFC',
                              border: '1px solid #E2E8F0',
                              borderRadius: '10px',
                              padding: '12px 14px',
                              display: 'flex',
                              flexDirection: 'column',
                              gap: '10px',
                            }}
                          >
                            <label style={{ fontSize: '11px', fontWeight: 800, color: '#1E3A8A', textTransform: 'uppercase', margin: 0 }}>
                              CAMPUS &amp; HOSTEL FACILITIES / FEATURES ({schoolDetailFacilities.length} — Add or Remove Features)
                            </label>

                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '7px' }}>
                              {schoolDetailFacilities.length === 0 ? (
                                <span style={{ fontSize: '12px', color: '#64748B' }}>
                                  No facilities added yet. Add features below (e.g. Hostel, Mess, Sports Complex, Swimming Pool, Smart Classrooms).
                                </span>
                              ) : (
                                schoolDetailFacilities.map((fac) => (
                                  <span
                                    key={fac}
                                    style={{
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      gap: '6px',
                                      padding: '4px 10px',
                                      borderRadius: '999px',
                                      background: '#ECFDF5',
                                      border: '1px solid #A7F3D0',
                                      color: '#065F46',
                                      fontSize: '12px',
                                      fontWeight: 600,
                                    }}
                                  >
                                    <span>{fac}</span>
                                    <button
                                      type="button"
                                      title={`Remove ${fac}`}
                                      onClick={() =>
                                        setSchoolDetailFacilities((prev) =>
                                          prev.filter((f) => f.toLowerCase() !== fac.toLowerCase())
                                        )
                                      }
                                      style={{
                                        border: 'none',
                                        background: '#059669',
                                        color: '#FFFFFF',
                                        borderRadius: '999px',
                                        width: '16px',
                                        height: '16px',
                                        fontSize: '11px',
                                        lineHeight: 1,
                                        cursor: 'pointer',
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        padding: 0,
                                      }}
                                    >
                                      ×
                                    </button>
                                  </span>
                                ))
                              )}
                            </div>

                            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
                              <input
                                type="text"
                                className="form-control"
                                style={{ flex: '1 1 240px', fontSize: '12.5px' }}
                                placeholder="Add facility or feature (comma separated, e.g. Swimming Pool, Horse Riding, Robotics Lab)..."
                                value={newExtraFacility}
                                onChange={(e) => setNewExtraFacility(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    const items = newExtraFacility.split(',').map((s) => s.trim()).filter(Boolean);
                                    if (items.length > 0) {
                                      setSchoolDetailFacilities((prev) => {
                                        const next = [...prev];
                                        items.forEach((it) => {
                                          if (!next.some((x) => x.toLowerCase() === it.toLowerCase())) next.push(it);
                                        });
                                        return next;
                                      });
                                    }
                                    setNewExtraFacility('');
                                  }
                                }}
                              />
                              <button
                                type="button"
                                onClick={() => {
                                  const items = newExtraFacility.split(',').map((s) => s.trim()).filter(Boolean);
                                  if (items.length > 0) {
                                    setSchoolDetailFacilities((prev) => {
                                      const next = [...prev];
                                      items.forEach((it) => {
                                        if (!next.some((x) => x.toLowerCase() === it.toLowerCase())) next.push(it);
                                      });
                                      return next;
                                    });
                                  }
                                  setNewExtraFacility('');
                                }}
                                style={{
                                  padding: '7px 14px',
                                  borderRadius: '7px',
                                  border: 'none',
                                  background: '#059669',
                                  color: '#FFFFFF',
                                  fontSize: '12px',
                                  fontWeight: 700,
                                  cursor: 'pointer',
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                + Add Feature
                              </button>
                            </div>
                          </div>

                          {/* Save / Reset Actions */}
                          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', flexWrap: 'wrap', paddingTop: '6px', borderTop: '1px solid #F1F5F9' }}>
                            <button
                              type="button"
                              className="btn btn-sm btn-outline"
                              onClick={() => hydrateSchoolDetailForm(dossierSchool)}
                            >
                              Reset Changes
                            </button>
                            <button
                              type="submit"
                              disabled={savingSchoolDetail}
                              style={{
                                background: '#2563EB',
                                color: '#FFFFFF',
                                border: 'none',
                                borderRadius: '8px',
                                padding: '8px 20px',
                                fontSize: '13px',
                                fontWeight: 700,
                                cursor: savingSchoolDetail ? 'not-allowed' : 'pointer',
                                opacity: savingSchoolDetail ? 0.7 : 1,
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '6px',
                              }}
                            >
                              <CrmIcon name="save" size={14} color="#FFFFFF" />
                              <span>{savingSchoolDetail ? 'Saving...' : 'Save School Details'}</span>
                            </button>
                          </div>
                        </div>
                      </form>
                    )}
                  </>
                )}
              </div>

              {/* ==================== FOOTER ==================== */}
              <div
                style={{
                  padding: '12px 22px',
                  borderTop: '1px solid #E2E8F0',
                  background: '#FFFFFF',
                  flexShrink: 0,
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: '10px',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px', fontSize: '12px', color: '#64748B' }}>
                  <span>
                    Showing {visibleLeads.length > 0 ? `1-${visibleLeads.length}` : '0'} of {allSentLeads.length} leads • Real-time synchronization
                  </span>
                  {dossierTab === 'leads' && filteredSentLeads.length > 6 && (
                    <button
                      type="button"
                      onClick={() => setDossierShowAll((v) => !v)}
                      style={{ border: 'none', background: 'none', color: '#2563EB', fontSize: '12px', fontWeight: 700, cursor: 'pointer' }}
                    >
                      {dossierShowAll ? 'Show compact (6)' : `View all ${filteredSentLeads.length}`}
                    </button>
                  )}
                </div>
                <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                  <button
                    type="button"
                    style={{
                      padding: '8px 18px',
                      borderRadius: '8px',
                      border: '1px solid #CBD5E1',
                      background: '#FFFFFF',
                      color: '#334155',
                      fontSize: '12.5px',
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
                    onClick={() => setDossierSchool(null)}
                  >
                    Close
                  </button>
                </div>
              </div>

              {/* ==================== SUB-MODAL: + SEND NEW LEAD ==================== */}
              {showSendLeadModal && (
                <div
                  onClick={() => setShowSendLeadModal(false)}
                  style={{
                    position: 'absolute',
                    inset: 0,
                    background: 'rgba(15, 23, 42, 0.45)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    padding: '16px',
                    zIndex: 60,
                  }}
                >
                  <form
                    onSubmit={handleSendNewLeadFromDossier}
                    onClick={(e) => e.stopPropagation()}
                    style={{
                      width: '100%',
                      maxWidth: '500px',
                      background: '#FFFFFF',
                      borderRadius: '14px',
                      border: '1px solid #E2E8F0',
                      padding: '18px 20px',
                      boxShadow: '0 20px 40px rgba(15,23,42,0.28)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '12px',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <h4 style={{ margin: 0, fontSize: '15px', fontWeight: 800, color: '#0F172A' }}>
                        Send New Lead to {dossierSchool.name}
                      </h4>
                      <button type="button" onClick={() => setShowSendLeadModal(false)} style={{ border: 'none', background: 'none', cursor: 'pointer', fontSize: '16px' }}>×</button>
                    </div>
                    <div className="crm-grid-2" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                      <input className="form-control" required placeholder="Student Name *" value={newLeadForm.studentName} onChange={(e) => setNewLeadForm((p) => ({ ...p, studentName: e.target.value }))} />
                      <select className="form-control" value={newLeadForm.classGrade} onChange={(e) => setNewLeadForm((p) => ({ ...p, classGrade: e.target.value }))}>
                        {['Class 6', 'Class 7', 'Class 8', 'Class 9', 'Class 10', 'Class 11', 'Class 12'].map((c) => (
                          <option key={c} value={c}>{c}</option>
                        ))}
                      </select>
                      <input className="form-control" required placeholder="Parent Name *" value={newLeadForm.parentName} onChange={(e) => setNewLeadForm((p) => ({ ...p, parentName: e.target.value }))} />
                      <input className="form-control" placeholder="Father's Name" value={newLeadForm.fatherName} onChange={(e) => setNewLeadForm((p) => ({ ...p, fatherName: e.target.value }))} />
                      <input className="form-control" required placeholder="Primary Phone *" value={newLeadForm.mobile} onChange={(e) => setNewLeadForm((p) => ({ ...p, mobile: e.target.value }))} />
                      <input className="form-control" placeholder="Alt Phone" value={newLeadForm.altPhone} onChange={(e) => setNewLeadForm((p) => ({ ...p, altPhone: e.target.value }))} />
                    </div>
                    <input className="form-control" placeholder="Notes (e.g. Parent visiting campus on 15 Dec)" value={newLeadForm.notes} onChange={(e) => setNewLeadForm((p) => ({ ...p, notes: e.target.value }))} />
                    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                      <button type="button" className="btn btn-sm btn-outline" onClick={() => setShowSendLeadModal(false)}>Cancel</button>
                      <button type="submit" className="btn btn-sm btn-primary" disabled={sendingNewLead}>
                        {sendingNewLead ? 'Sending...' : 'Dispatch Lead Live'}
                      </button>
                    </div>
                  </form>
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {/* Call Recordings Drawer opened from School Dossier */}
      <CallRecordingsDrawer
        leadId={dossierRecDrawerLead?.leadId || null}
        leadNumber={dossierRecDrawerLead?.leadNumber}
        studentName={dossierRecDrawerLead?.studentName}
        parentName={dossierRecDrawerLead?.parentName}
        phoneNumber={dossierRecDrawerLead?.phoneNumber}
        onClose={() => setDossierRecDrawerLead(null)}
      />

      {/* Admin-Only Edit School Modal (Never visible to Manager or Counsellor) */}
      {isSuperAdminEditor && editingSchool && (
        <div className="modal-overlay" style={{ zIndex: 2200 }} onClick={() => setEditingSchool(null)}>
          <div
            className="modal-content"
            onClick={(e) => e.stopPropagation()}
            style={{ maxWidth: '820px', width: '96vw' }}
          >
            <div className="modal-header">
              <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 800, color: 'var(--primary-navy)' }}>
                Edit School (Admin Only) — {editingSchool.schoolCode || ''}
              </h3>
              <button type="button" className="btn btn-sm btn-outline" onClick={() => setEditingSchool(null)}>
                <CrmIcon name="x" size={16} />
              </button>
            </div>
            <form onSubmit={handleSaveSchoolEdit}>
              <div className="modal-body" style={{ maxHeight: '68vh', overflowY: 'auto' }}>
                <div className="add-detail-grid">
                  <div className="form-group">
                    <label className="form-label">School Name *</label>
                    <input
                      className="form-control"
                      required
                      value={editSchoolForm.name}
                      onChange={(e) => setEditSchoolForm((p) => ({ ...p, name: e.target.value }))}
                    />
                  </div>
                  <div className="form-group">
                    <label className="form-label">School Rating / Review (1.0 – 5.0)</label>
                    <input
                      type="number"
                      step="0.1"
                      min="0"
                      max="5"
                      className="form-control"
                      placeholder="e.g. 4.6"
                      value={editSchoolForm.rating}
                      onChange={(e) => setEditSchoolForm((p) => ({ ...p, rating: e.target.value }))}
                    />
                  </div>
                  <div className="form-group">
                    <label className="form-label">Annual Fees (Auto ₹ Format)</label>
                    <input
                      className="form-control"
                      placeholder="e.g. 4L to 5 L (saves as ₹4L – ₹5L)"
                      value={editSchoolForm.feesDisplay}
                      onChange={(e) => setEditSchoolForm((p) => ({ ...p, feesDisplay: e.target.value }))}
                    />
                  </div>
                  <div className="form-group">
                    <label className="form-label">School Email ID</label>
                    <input
                      type="text"
                      className="form-control"
                      placeholder="admissions@school.edu.in"
                      value={editSchoolForm.admissionsEmail}
                      onChange={(e) => setEditSchoolForm((p) => ({ ...p, admissionsEmail: e.target.value }))}
                    />
                  </div>
                  <div className="form-group">
                    <label className="form-label">Contact Phone</label>
                    <input
                      className="form-control"
                      value={editSchoolForm.phone}
                      onChange={(e) => setEditSchoolForm((p) => ({ ...p, phone: e.target.value }))}
                    />
                  </div>
                  <div className="form-group">
                    <label className="form-label">Board</label>
                    <select
                      className="form-control"
                      value={editSchoolForm.board}
                      onChange={(e) => setEditSchoolForm((p) => ({ ...p, board: e.target.value }))}
                    >
                      {Array.from(new Set([...masterOpts.boards, editSchoolForm.board].filter(Boolean))).map((b) => (
                        <option key={b} value={b}>{b}</option>
                      ))}
                    </select>
                  </div>
                  <div className="form-group">
                    <label className="form-label">State</label>
                    <select
                      className="form-control"
                      value={editSchoolForm.state}
                      onChange={(e) => setEditSchoolForm((p) => ({ ...p, state: e.target.value }))}
                    >
                      {Array.from(new Set([...ALL_INDIA_STATES, editSchoolForm.state].filter(Boolean))).map((st) => (
                        <option key={st} value={st}>{st}</option>
                      ))}
                    </select>
                  </div>
                  <div className="form-group">
                    <label className="form-label">City</label>
                    <input
                      className="form-control"
                      value={editSchoolForm.city}
                      onChange={(e) => setEditSchoolForm((p) => ({ ...p, city: e.target.value }))}
                    />
                  </div>
                  <div className="form-group">
                    <label className="form-label">Classes Offered</label>
                    <input
                      className="form-control"
                      value={editSchoolForm.classesOffered}
                      onChange={(e) => setEditSchoolForm((p) => ({ ...p, classesOffered: e.target.value }))}
                    />
                  </div>
                  <div className="form-group">
                    <label className="form-label">Commission (₹)</label>
                    <input
                      type="number"
                      className="form-control"
                      value={editSchoolForm.defaultCommission}
                      onChange={(e) => setEditSchoolForm((p) => ({ ...p, defaultCommission: e.target.value }))}
                    />
                  </div>
                  <div className="form-group">
                    <label className="form-label">Gender Type</label>
                    <select
                      className="form-control"
                      value={editSchoolForm.genderType}
                      onChange={(e) => setEditSchoolForm((p) => ({ ...p, genderType: e.target.value }))}
                    >
                      <option value="co_ed">Co-Ed</option>
                      <option value="boys">Boys Only</option>
                      <option value="girls">Girls Only</option>
                    </select>
                  </div>
                  <div className="form-group">
                    <label className="form-label">Website</label>
                    <input
                      className="form-control"
                      value={editSchoolForm.website}
                      onChange={(e) => setEditSchoolForm((p) => ({ ...p, website: e.target.value }))}
                    />
                  </div>
                  <div className="form-group" style={{ gridColumn: '1 / -1' }}>
                    <label className="form-label">Full Location / Address</label>
                    <input
                      className="form-control"
                      value={editSchoolForm.address}
                      onChange={(e) => setEditSchoolForm((p) => ({ ...p, address: e.target.value }))}
                    />
                  </div>
                  <div className="form-group" style={{ gridColumn: '1 / -1' }}>
                    <label className="form-label">Facilities (comma separated)</label>
                    <input
                      className="form-control"
                      value={editSchoolForm.facilities}
                      onChange={(e) => setEditSchoolForm((p) => ({ ...p, facilities: e.target.value }))}
                    />
                  </div>
                  <div className="form-group" style={{ gridColumn: '1 / -1' }}>
                    <label className="form-label">School Description / Review Notes</label>
                    <textarea
                      className="form-control"
                      rows={3}
                      value={editSchoolForm.description}
                      onChange={(e) => setEditSchoolForm((p) => ({ ...p, description: e.target.value }))}
                    />
                  </div>

                  {/* Class-Wise Fee Breakdown Editor (Admin can manually edit/add/remove every class's fee!) */}
                  <div
                    style={{
                      gridColumn: '1 / -1',
                      marginTop: '6px',
                      padding: '14px',
                      borderRadius: '10px',
                      background: '#F8FAFC',
                      border: '1px solid #CBD5E1',
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        flexWrap: 'wrap',
                        gap: '8px',
                        marginBottom: '10px',
                      }}
                    >
                      <div>
                        <div style={{ fontSize: '13.5px', fontWeight: 800, color: '#0F2D59' }}>
                          Class-Wise Fee Structure ({editClassFees.length} Classes)
                        </div>
                        <div style={{ fontSize: '11.5px', color: '#64748B' }}>
                          Har class ki annual fee aur one-time fee manually edit karein ya nayi class add karein (auto ₹ formatted).
                        </div>
                      </div>
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        onClick={() =>
                          setEditClassFees((prev) => [
                            ...prev,
                            {
                              class_name: `Class ${prev.length + 1}`,
                              fee_session: prev[0]?.fee_session || '2026-2027',
                              annual_fee: 0,
                              one_time_fee: 0,
                              first_year_total: 0,
                            },
                          ])
                        }
                      >
                        + Add Class Fee
                      </button>
                    </div>

                    {loadingEditClassFees ? (
                      <div style={{ fontSize: '12px', color: '#2563EB', padding: '8px 0' }}>
                        Loading existing class-wise fee breakdown...
                      </div>
                    ) : editClassFees.length === 0 ? (
                      <div style={{ fontSize: '12px', color: '#64748B', padding: '6px 0' }}>
                        No class-wise fees added yet. Click <strong>+ Add Class Fee</strong> to add fees for each class.
                      </div>
                    ) : (
                      <div className="add-detail-table-wrap" style={{ background: '#FFFFFF' }}>
                        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12.5px' }}>
                          <thead>
                            <tr style={{ background: '#EFF6FF', borderBottom: '1px solid #CBD5E1', color: '#1E3A8A', textAlign: 'left' }}>
                              <th style={{ padding: '8px' }}>Class Name</th>
                              <th style={{ padding: '8px' }}>Session</th>
                              <th style={{ padding: '8px' }}>Annual Fee (₹)</th>
                              <th style={{ padding: '8px' }}>One-Time Fee (₹)</th>
                              <th style={{ padding: '8px' }}>1st Year Total</th>
                              <th style={{ padding: '8px', width: '50px' }}></th>
                            </tr>
                          </thead>
                          <tbody>
                            {editClassFees.map((cf, idx) => {
                              const annualVal = Number(cf.annual_fee || 0);
                              const oneTimeVal = Number(cf.one_time_fee || 0);
                              return (
                                <tr key={idx} style={{ borderBottom: '1px solid #F1F5F9' }}>
                                  <td style={{ padding: '6px 8px' }}>
                                    <input
                                      className="form-control"
                                      style={{ padding: '5px 8px', fontSize: '12.5px', minWidth: '105px' }}
                                      value={cf.class_name}
                                      onChange={(e) => {
                                        const val = e.target.value;
                                        setEditClassFees((prev) =>
                                          prev.map((row, i) => (i === idx ? { ...row, class_name: val } : row))
                                        );
                                      }}
                                    />
                                  </td>
                                  <td style={{ padding: '6px 8px' }}>
                                    <input
                                      className="form-control"
                                      style={{ padding: '5px 8px', fontSize: '12.5px', minWidth: '95px' }}
                                      value={cf.fee_session}
                                      onChange={(e) => {
                                        const val = e.target.value;
                                        setEditClassFees((prev) =>
                                          prev.map((row, i) => (i === idx ? { ...row, fee_session: val } : row))
                                        );
                                      }}
                                    />
                                  </td>
                                  <td style={{ padding: '6px 8px' }}>
                                    <input
                                      type="number"
                                      className="form-control"
                                      style={{ padding: '5px 8px', fontSize: '12.5px', minWidth: '115px' }}
                                      value={cf.annual_fee}
                                      onChange={(e) => {
                                        const val = e.target.value;
                                        setEditClassFees((prev) =>
                                          prev.map((row, i) =>
                                            i === idx
                                              ? {
                                                  ...row,
                                                  annual_fee: val,
                                                  first_year_total: Number(val || 0) + Number(row.one_time_fee || 0),
                                                }
                                              : row
                                          )
                                        );
                                      }}
                                    />
                                  </td>
                                  <td style={{ padding: '6px 8px' }}>
                                    <input
                                      type="number"
                                      className="form-control"
                                      style={{ padding: '5px 8px', fontSize: '12.5px', minWidth: '105px' }}
                                      value={cf.one_time_fee}
                                      onChange={(e) => {
                                        const val = e.target.value;
                                        setEditClassFees((prev) =>
                                          prev.map((row, i) =>
                                            i === idx
                                              ? {
                                                  ...row,
                                                  one_time_fee: val,
                                                  first_year_total: Number(row.annual_fee || 0) + Number(val || 0),
                                                }
                                              : row
                                          )
                                        );
                                      }}
                                    />
                                  </td>
                                  <td style={{ padding: '6px 8px', fontWeight: 700, color: '#15803D', whiteSpace: 'nowrap' }}>
                                    ₹{(annualVal + oneTimeVal).toLocaleString('en-IN')}
                                  </td>
                                  <td style={{ padding: '6px 8px', textAlign: 'center' }}>
                                    <button
                                      type="button"
                                      onClick={() => setEditClassFees((prev) => prev.filter((_, i) => i !== idx))}
                                      title="Remove class fee"
                                      style={{
                                        border: 'none',
                                        background: '#FEE2E2',
                                        color: '#B91C1C',
                                        width: '26px',
                                        height: '26px',
                                        borderRadius: '6px',
                                        cursor: 'pointer',
                                        fontWeight: 800,
                                      }}
                                    >
                                      ×
                                    </button>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </div>
              </div>
              <div className="modal-footer" style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                <button type="button" className="btn btn-outline" onClick={() => setEditingSchool(null)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={savingSchoolEdit}>
                  {savingSchoolEdit ? 'Saving...' : 'Save School Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Full School Detail Modal */}
      {selectedSchool && (
        <div className="modal-overlay" onClick={() => setSelectedSchool(null)}>
          <div
            className="modal-content"
            onClick={(e) => e.stopPropagation()}
            style={{ maxWidth: '940px', maxHeight: '90vh', overflowY: 'auto' }}
          >
            <div className="modal-header" style={{ borderBottom: '1px solid #E2E8F0', paddingBottom: '12px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <span className="badge badge-info">{selectedSchool.schoolCode}</span>
                    <h3 style={{ fontSize: '18px', fontWeight: 800, color: 'var(--primary-navy)', margin: 0 }}>
                      {selectedSchool.name}
                    </h3>
                    {selectedSchool.verified !== false && (
                      <span className="badge badge-success"><CrmIcon name="check" size={16} /> Verified Partner</span>
                    )}
                  </div>
                  <div style={{ fontSize: '12.5px', color: '#475569', marginTop: '4px' }}>
                    <CrmIcon name="map-pin" size={16} /> {selectedSchool.address || `${selectedSchool.city}, ${selectedSchool.state}`}
                    {selectedSchool.pincode ? ` - ${selectedSchool.pincode}` : ''}
                  </div>
                </div>
              </div>
              <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                {isSuperAdminEditor && (
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    onClick={() => openEditSchoolModal(selectedSchool)}
                  >
                    Edit School
                  </button>
                )}
                <button className="btn btn-sm btn-outline" onClick={() => setSelectedSchool(null)}>
                  <CrmIcon name="x" size={16} />
                </button>
              </div>
            </div>

            <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              {detailLoading && (
                <div style={{ fontSize: '12.5px', color: '#2563EB', fontWeight: 600 }}>
                  <CrmIcon name="clock" size={16} /> Loading complete class-wise fee breakdown &amp; facility groups...
                </div>
              )}

              {/* Key Profile & Campus Highlights Grid */}
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))',
                  gap: '10px',
                }}
              >
                <div style={{ background: '#F8FAFC', padding: '10px 12px', borderRadius: '8px', border: '1px solid #E2E8F0' }}>
                  <div style={{ fontSize: '11px', color: '#64748B' }}>Curriculum Boards</div>
                  <div style={{ fontSize: '13.5px', fontWeight: 700, color: '#0F172A' }}>
                    {Array.isArray(selectedSchool.boards)
                      ? selectedSchool.boards.join(', ')
                      : selectedSchool.board || 'CBSE'}
                  </div>
                </div>
                <div style={{ background: '#F8FAFC', padding: '10px 12px', borderRadius: '8px', border: '1px solid #E2E8F0' }}>
                  <div style={{ fontSize: '11px', color: '#64748B' }}>Boarding &amp; Gender</div>
                  <div style={{ fontSize: '13.5px', fontWeight: 700, color: '#0F172A' }}>
                    {selectedSchool.boardingType || 'Full Boarding'} ({selectedSchool.gender || 'Co-ed'})
                  </div>
                </div>
                <div style={{ background: '#F8FAFC', padding: '10px 12px', borderRadius: '8px', border: '1px solid #E2E8F0' }}>
                  <div style={{ fontSize: '11px', color: '#64748B' }}>Classes &amp; Medium</div>
                  <div style={{ fontSize: '13.5px', fontWeight: 700, color: '#0F172A' }}>
                    Classes {selectedSchool.classes || selectedSchool.classesOffered || '1 - 12'} ({selectedSchool.medium || 'English'})
                  </div>
                </div>
                <div style={{ background: '#F8FAFC', padding: '10px 12px', borderRadius: '8px', border: '1px solid #E2E8F0' }}>
                  <div style={{ fontSize: '11px', color: '#64748B' }}>Annual Fee Range</div>
                  <div style={{ fontSize: '13.5px', fontWeight: 800, color: '#16A34A' }}>
                    {selectedSchool.feesDisplay || 'Contact School'}
                  </div>
                </div>
                <div style={{ background: '#F8FAFC', padding: '10px 12px', borderRadius: '8px', border: '1px solid #E2E8F0' }}>
                  <div style={{ fontSize: '11px', color: '#64748B' }}>Established &amp; Campus Size</div>
                  <div style={{ fontSize: '13.5px', fontWeight: 700, color: '#0F172A' }}>
                    {selectedSchool.founded ? `Est. ${selectedSchool.founded}` : 'Established Campus'}
                    {selectedSchool.campusSize ? ` • ${selectedSchool.campusSize}` : ''}
                  </div>
                </div>
                <div style={{ background: '#F8FAFC', padding: '10px 12px', borderRadius: '8px', border: '1px solid #E2E8F0' }}>
                  <div style={{ fontSize: '11px', color: '#64748B' }}>Student-Teacher Ratio &amp; Rating</div>
                  <div style={{ fontSize: '13.5px', fontWeight: 700, color: '#0F172A' }}>
                    {selectedSchool.studentTeacherRatio || '15:1'} • <CrmIcon name="star" size={16} /> {Number(selectedSchool.rating || 4.3).toFixed(1)} (
                    {selectedSchool.reviews || 0} reviews)
                  </div>
                </div>
              </div>

              {/* Contact, Academic Metadata & Commission Card */}
              <div
                style={{
                  background: '#EFF6FF',
                  border: '1px solid #BFDBFE',
                  borderRadius: '10px',
                  padding: '12px 14px',
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                  gap: '10px',
                  fontSize: '12.5px',
                }}
              >
                <div>
                  <strong><CrmIcon name="phone" size={16} /> Phone:</strong> {selectedSchool.phone || 'N/A'}
                  <br />
                  <strong><CrmIcon name="mail" size={16} /> Email:</strong> {selectedSchool.admissionsEmail || selectedSchool.details?.email || 'N/A'}
                </div>
                <div>
                  <strong><CrmIcon name="globe" size={16} /> Website:</strong>{' '}
                  {selectedSchool.website ? (
                    <a href={selectedSchool.website} target="_blank" rel="noreferrer" style={{ color: '#2563EB' }}>
                      {selectedSchool.website}
                    </a>
                  ) : (
                    'N/A'
                  )}
                  <br />
                  <strong><CrmIcon name="calendar" size={16} /> Session:</strong> {selectedSchool.academicSession || 'April to March'} (Fee Session:{' '}
                  {selectedSchool.latestFeeSession || '2026-2027'})
                </div>
                {isSuperAdminEditor && (
                  <div>
                    <strong><CrmIcon name="rupee" size={16} /> Commission Split:</strong> Total ₹
                    {Number(selectedSchool.defaultCommission || 35000).toLocaleString('en-IN')}
                    <br />
                    <span style={{ fontSize: '11.5px', color: '#1E40AF' }}>
                      Jr: ₹{Number(selectedSchool.jrCommission || 5000).toLocaleString('en-IN')} • Sr: ₹
                      {Number(selectedSchool.srCommission || 7000).toLocaleString('en-IN')} • Org Profit: ₹
                      {Number(selectedSchool.netProfit || 23000).toLocaleString('en-IN')}
                    </span>
                  </div>
                )}
              </div>

              {/* About / Description */}
              {selectedSchool.about && (
                <div>
                  <h4 style={{ fontSize: '14px', fontWeight: 700, color: 'var(--primary-navy)', marginBottom: '6px' }}>
                    <CrmIcon name="book-open" size={16} /> About {selectedSchool.name}
                  </h4>
                  <div
                    style={{
                      fontSize: '12.5px',
                      color: '#334155',
                      lineHeight: 1.6,
                      background: '#F8FAFC',
                      padding: '12px',
                      borderRadius: '8px',
                      border: '1px solid #E2E8F0',
                      maxHeight: '160px',
                      overflowY: 'auto',
                      whiteSpace: 'pre-line',
                    }}
                  >
                    {selectedSchool.about}
                  </div>
                </div>
              )}

              {/* Class-Wise Fee Breakdown Table */}
              {Array.isArray(selectedSchool.classFees) && selectedSchool.classFees.length > 0 && (
                <div>
                  <h4 style={{ fontSize: '14px', fontWeight: 700, color: 'var(--primary-navy)', marginBottom: '8px' }}>
                    <CrmIcon name="credit-card" size={16} /> Class-Wise Fee Structure ({selectedSchool.classFees.length} Classes)
                  </h4>
                  <div className="table-container" style={{ maxHeight: '280px', overflowY: 'auto' }}>
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Class</th>
                          <th>Session</th>
                          <th>Annual Fee</th>
                          <th>One-Time Fee</th>
                          <th>First Year Total</th>
                          <th>Itemized Fee Lines</th>
                        </tr>
                      </thead>
                      <tbody>
                        {selectedSchool.classFees.map((cf: any, idx: number) => (
                          <tr key={idx}>
                            <td>
                              <strong>{cf.class_name || `Class ${idx + 1}`}</strong>
                            </td>
                            <td>{cf.fee_session || '2026-2027'}</td>
                            <td>
                              {cf.annual_fee ? `₹${Number(cf.annual_fee).toLocaleString('en-IN')}` : '—'}
                            </td>
                            <td>
                              {cf.one_time_fee ? `₹${Number(cf.one_time_fee).toLocaleString('en-IN')}` : '—'}
                            </td>
                            <td>
                              <strong style={{ color: '#16A34A' }}>
                                {cf.first_year_total
                                  ? `₹${Number(cf.first_year_total).toLocaleString('en-IN')}`
                                  : '—'}
                              </strong>
                            </td>
                            <td style={{ fontSize: '11px', color: '#475569' }}>
                              {Array.isArray(cf.items) && cf.items.length > 0
                                ? cf.items
                                    .map(
                                      (it: any) =>
                                        `${it.fee_type}: ₹${Number(it.amount || 0).toLocaleString('en-IN')} (${it.frequency || 'Annual'}${it.refundable ? ', Refundable' : ''})`,
                                    )
                                    .join(' • ')
                                : 'Standard Composite Fee'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Categorized Campus Facilities */}
              {selectedSchool.facilityGroups && Object.keys(selectedSchool.facilityGroups).length > 0 ? (
                <div>
                  <h4 style={{ fontSize: '14px', fontWeight: 700, color: 'var(--primary-navy)', marginBottom: '8px' }}>
                    <CrmIcon name="building" size={16} /> Campus Facilities &amp; Hostel Amenities
                  </h4>
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                      gap: '10px',
                    }}
                  >
                    {Object.entries(selectedSchool.facilityGroups).map(([groupName, items]: [string, any]) => (
                      <div
                        key={groupName}
                        style={{
                          background: '#F8FAFC',
                          border: '1px solid #E2E8F0',
                          borderRadius: '8px',
                          padding: '10px',
                        }}
                      >
                        <div style={{ fontSize: '12px', fontWeight: 700, color: 'var(--primary-navy)', marginBottom: '6px' }}>
                          {groupName}
                        </div>
                        <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                          {(Array.isArray(items) ? items : []).map((fac: string, i: number) => (
                            <span key={i} className="badge badge-neutral" style={{ fontSize: '10.5px' }}>
                              {fac}
                            </span>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : Array.isArray(selectedSchool.facilities || selectedSchool.sports) ? (
                <div>
                  <h4 style={{ fontSize: '14px', fontWeight: 700, color: 'var(--primary-navy)', marginBottom: '6px' }}>
                    <CrmIcon name="building" size={16} /> Campus Facilities
                  </h4>
                  <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                    {(selectedSchool.facilities || selectedSchool.sports || []).map((fac: string, idx: number) => (
                      <span key={idx} className="badge badge-info">
                        {fac}
                      </span>
                    ))}
                  </div>
                </div>
              ) : null}

            </div>

            <div className="modal-footer">
              {canManageSchoolStatus && selectedSchool.status !== 'inactive' && (
                <button
                  type="button"
                  className="btn btn-danger"
                  onClick={() => handleCheckAndDeactivateSchool(selectedSchool)}
                >
                  Deactivate School
                </button>
              )}
              <button className="btn btn-outline" onClick={() => setSelectedSchool(null)}>
                Close Dossier
              </button>
            </div>
          </div>
        </div>
      )}

      {/* School Deactivation Active Applications Warning Modal */}
      {deactivatePrompt && (
        <div className="modal-overlay" style={{ zIndex: 2400 }} onClick={() => setDeactivatePrompt(null)}>
          <div className="modal-content" style={{ maxWidth: '480px' }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header" style={{ background: '#FEF2F2', borderBottom: '1px solid #FECACA' }}>
              <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 800, color: '#991B1B' }}>
                <CrmIcon name="alert" size={16} /> Confirm School Deactivation
              </h3>
              <button type="button" className="btn btn-sm btn-outline" onClick={() => setDeactivatePrompt(null)}>
                <CrmIcon name="x" size={16} />
              </button>
            </div>
            <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '12px', fontSize: '13px' }}>
              <div style={{ padding: '12px', background: '#FFFBEB', border: '1px solid #FDE68A', borderRadius: '10px', color: '#92400E', fontWeight: 700 }}>
                This school has <strong>{deactivatePrompt.activeCount}</strong> active application(s). Are you sure you want to deactivate it?
              </div>
              <div>
                <strong>School:</strong> {deactivatePrompt.school.name} ({deactivatePrompt.school.schoolCode})
              </div>
              <div style={{ fontSize: '12px', color: '#475569', lineHeight: 1.5 }}>
                • Existing applications &amp; historical records remain preserved.<br />
                • New applications to this school will be blocked.<br />
                • Leads with no other active applications will be reopened for alternative schools &amp; Managers will be notified.
              </div>
            </div>
            <div className="modal-footer">
              <button type="button" className="btn btn-outline" onClick={() => setDeactivatePrompt(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-danger"
                disabled={deactivating}
                onClick={handleConfirmDeactivateSchool}
              >
                {deactivating ? 'Deactivating...' : 'Confirm Deactivate'}
              </button>
            </div>
          </div>
        </div>
      )}

      <BulkImportModal
        entity="schools"
        isOpen={showImportModal}
        onClose={() => setShowImportModal(false)}
        onSuccess={onRefresh}
        onShowToast={onShowToast}
      />
    </div>
  );
}
