import React, { useEffect, useMemo, useState } from 'react';
import CrmIcon from '../../components/CrmIcon';
import CallRecordingsDrawer, { buildAudioStreamUrl, isDirectAudioUrl } from '../../components/CallRecordingsDrawer';
import { apiCall } from '../../lib/api';
import { useAuthStore } from '../../stores/authStore';
import { hasRole } from '../../lib/roles';

interface TodaysCallViewProps {
  onNavigateTab?: (tab: string) => void;
  onShowToast?: (msg: string, type?: 'success' | 'danger' | 'warning') => void;
}

export default function TodaysCallView({ onNavigateTab, onShowToast }: TodaysCallViewProps) {
  const { user, previewRole, previewUser } = useAuthStore();
  const effectiveRole = previewRole || user?.role;
  const effectiveUserId = previewUser?.id || user?.id;
  const effectiveUserName = previewUser?.fullName || user?.fullName;
  const isAdmin = hasRole(effectiveRole, 'SUPER_ADMIN');
  const isManagerView = hasRole(effectiveRole, 'SENIOR_MANAGER', 'MANAGER') && !isAdmin;
  const isCounsellor = hasRole(effectiveRole, 'COUNSELLOR', 'JR_COUNSELLOR') && !isAdmin && !isManagerView;

  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<'today' | 'yesterday' | 'all' | 'whatsapp'>('today');
  const [searchTerm, setSearchTerm] = useState('');
  const [dateFilter, setDateFilter] = useState<'all' | 'today' | 'yesterday' | '7days'>('all');
  const [outcomeFilter, setOutcomeFilter] = useState<string>('ALL');
  const [selectedManagerId, setSelectedManagerId] = useState<string>('ALL');
  const [waConnected, setWaConnected] = useState<boolean>(false);
  const [recordingDrawerLead, setRecordingDrawerLead] = useState<any | null>(null);
  const [attachTargetCall, setAttachTargetCall] = useState<any | null>(null);
  const [attachMode, setAttachMode] = useState<'link' | 'file'>('link');
  const [attachLink, setAttachLink] = useState('');
  const [attachFile, setAttachFile] = useState<File | null>(null);
  const [savingAttach, setSavingAttach] = useState(false);

  const [report, setReport] = useState<{
    summary: {
      todayCallsCount: number;
      yesterdayCallsCount: number;
      todayTalkTimeSec: number;
      yesterdayTalkTimeSec: number;
      avgTodayDurationSec: number;
      waSentTodayCount: number;
      uniqueParentsReached: number;
    };
    calls: any[];
    whatsappLogs: any[];
    managers: any[];
  }>({
    summary: {
      todayCallsCount: 0,
      yesterdayCallsCount: 0,
      todayTalkTimeSec: 0,
      yesterdayTalkTimeSec: 0,
      avgTodayDurationSec: 0,
      waSentTodayCount: 0,
      uniqueParentsReached: 0,
    },
    calls: [],
    whatsappLogs: [],
    managers: [],
  });

  const loadReport = async (mgrId: string = selectedManagerId) => {
    setLoading(true);
    try {
      const qs = (isAdmin || isManagerView) && mgrId && mgrId !== 'ALL'
        ? `?manager_id=${encodeURIComponent(mgrId)}`
        : !isAdmin && !isManagerView && previewUser?.id
          ? `?manager_id=${encodeURIComponent(previewUser.id)}`
          : '';
      const [repRes, waRes] = await Promise.all([
        apiCall(`/calls/todays-call-report${qs}`, 'GET', null, { skipCache: true }),
        apiCall('/whatsapp/bot/status').catch(() => null),
      ]);
      const data = repRes?.data || repRes || {};
      const rawCalls = Array.isArray(data.calls) ? data.calls : [];
      // Strictly isolate Counsellor (own only); Manager sees own + team Counsellors; Admin sees all
      const scopedCalls = isAdmin || isManagerView
        ? rawCalls
        : rawCalls.filter((c: any) => {
            const callerIsCounsellor = String(c.callerRole || '').toLowerCase().includes('counsellor');
            if (!callerIsCounsellor) return false;
            if (previewUser?.id) return c.callerId === previewUser.id;
            if (!previewRole && effectiveUserId) return c.callerId === effectiveUserId;
            return true;
          });
      setReport({
        summary: data.summary || {
          todayCallsCount: 0,
          yesterdayCallsCount: 0,
          todayTalkTimeSec: 0,
          yesterdayTalkTimeSec: 0,
          avgTodayDurationSec: 0,
          waSentTodayCount: 0,
          uniqueParentsReached: 0,
        },
        calls: scopedCalls,
        whatsappLogs: Array.isArray(data.whatsappLogs) ? data.whatsappLogs : [],
        managers: Array.isArray(data.managers) ? data.managers : [],
      });
      const waData = waRes?.data || waRes || {};
      setWaConnected(Boolean(waData.connected || waData.isConnected || waData.status === 'connected'));
    } catch (err: any) {
      if (onShowToast) onShowToast(err?.message || "Failed to load Today's Call logs.", 'danger');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadReport(selectedManagerId);
  }, [selectedManagerId, effectiveRole, effectiveUserId]);

  const handleSaveAttachRecording = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!attachTargetCall) return;
    setSavingAttach(true);
    try {
      if (attachMode === 'link') {
        const clean = attachLink.trim();
        if (!/^https?:\/\/.+/i.test(clean)) {
          if (onShowToast) onShowToast('Please paste a valid recording URL (https://...)', 'warning');
          setSavingAttach(false);
          return;
        }
        await apiCall('/calls/add-link', 'POST', {
          leadId: attachTargetCall.leadId,
          callLogId: attachTargetCall.id,
          recordingUrl: clean,
          durationSeconds: attachTargetCall.durationSeconds || 0,
        });
      } else {
        if (!attachFile) {
          if (onShowToast) onShowToast('Please select an audio recording file.', 'warning');
          setSavingAttach(false);
          return;
        }
        const fd = new FormData();
        fd.append('file', attachFile);
        fd.append('leadId', attachTargetCall.leadId);
        fd.append('callLogId', attachTargetCall.id);
        fd.append('durationSeconds', String(attachTargetCall.durationSeconds || 0));
        await apiCall('/calls/upload-crm', 'POST', fd);
      }
      if (onShowToast) onShowToast('Call recording attached successfully!', 'success');
      setAttachTargetCall(null);
      setAttachLink('');
      setAttachFile(null);
      await loadReport(selectedManagerId);
    } catch (err: any) {
      if (onShowToast) onShowToast(err?.message || 'Failed to save recording.', 'danger');
    } finally {
      setSavingAttach(false);
    }
  };

  const formatDuration = (totalSec: number) => {
    const s = Math.max(0, Math.round(totalSec || 0));
    const hrs = Math.floor(s / 3600);
    const mins = Math.floor((s % 3600) / 60);
    const secs = s % 60;
    if (hrs > 0) return `${hrs}h ${mins}m`;
    if (mins > 0) return `${mins}m ${String(secs).padStart(2, '0')}s`;
    return `${secs}s`;
  };

  const formatCallTime = (iso: string) => {
    if (!iso) return '—';
    const d = new Date(iso);
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const startOfYesterday = startOfToday - 86400000;
    const timeStr = d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true });
    if (d.getTime() >= startOfToday) return `Today, ${timeStr}`;
    if (d.getTime() >= startOfYesterday) return `Yesterday, ${timeStr}`;
    return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }) + `, ${timeStr}`;
  };

  const formatOutcomeLabel = (outcome: string) => {
    const map: Record<string, string> = {
      interested: 'Connected - Interested',
      callback_later: 'Callback / Follow-up',
      busy: 'Parent Busy / Follow-up',
      not_interested: 'Not Interested',
      not_picked: 'Not Picked / Missed',
      switched_off: 'Switched Off',
      wrong_number: 'Wrong Number',
    };
    return map[String(outcome || '').toLowerCase()] || outcome || 'Connected';
  };

  const todayCount = useMemo(
    () => report.calls.filter((c) => c.bucket === 'today').length,
    [report.calls]
  );
  const yesterdayCount = useMemo(
    () => report.calls.filter((c) => c.bucket === 'yesterday').length,
    [report.calls]
  );

  const filteredCalls = useMemo(() => {
    const sevenDaysAgo = Date.now() - 7 * 86400000;
    return report.calls.filter((c) => {
      if (activeTab === 'today' && c.bucket !== 'today') return false;
      if (activeTab === 'yesterday' && c.bucket !== 'yesterday') return false;
      if (dateFilter === 'today' && c.bucket !== 'today') return false;
      if (dateFilter === 'yesterday' && c.bucket !== 'yesterday') return false;
      if (dateFilter === '7days' && new Date(c.calledAt).getTime() < sevenDaysAgo) return false;
      if (outcomeFilter !== 'ALL' && String(c.outcome || '').toLowerCase() !== outcomeFilter) return false;
      if (searchTerm.trim()) {
        const q = searchTerm.toLowerCase();
        const hay = `${c.leadNumber} ${c.studentName} ${c.parentName} ${c.mobile} ${c.notes} ${c.callerName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [report.calls, activeTab, dateFilter, outcomeFilter, searchTerm]);

  const filteredWaLogs = useMemo(() => {
    if (!searchTerm.trim()) return report.whatsappLogs;
    const q = searchTerm.toLowerCase();
    return report.whatsappLogs.filter((w) =>
      `${w.leadNumber} ${w.studentName} ${w.parentName} ${w.mobile} ${w.message} ${w.senderName}`.toLowerCase().includes(q)
    );
  }, [report.whatsappLogs, searchTerm]);

  const openLeadInCRM = (row: any) => {
    try {
      sessionStorage.setItem(
        'crm_open_lead_ref',
        JSON.stringify({ id: row.leadId, leadNumber: row.leadNumber, studentName: row.studentName })
      );
    } catch {}
    if (onNavigateTab) {
      onNavigateTab('leads');
    } else {
      window.dispatchEvent(new CustomEvent('crm-navigate-tab', { detail: 'leads' }));
    }
  };

  const diffFromYesterday = report.summary.todayCallsCount - report.summary.yesterdayCallsCount;
  const activeManagerName =
    isAdmin && selectedManagerId !== 'ALL'
      ? report.managers.find((m) => m.id === selectedManagerId)?.fullName || 'Selected Manager'
      : isAdmin
        ? 'All Managers & Counsellors'
        : effectiveUserName || (isCounsellor ? 'Counsellor' : 'Manager');

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
      {/* Page Header */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          gap: '12px',
          flexWrap: 'wrap',
        }}
      >
        <div>
          <h2 style={{ margin: 0, fontSize: '20px', fontWeight: 800, color: '#0F172A' }}>
            Today&apos;s Calls — Parent Call Logs &amp; CRM WhatsApp Tracking
          </h2>
          <p style={{ margin: '4px 0 0', fontSize: '12.5px', color: '#64748B' }}>
            Real-time call &amp; recording tracking. CRM Mobile &amp; WhatsApp connected. {isCounsellor ? 'Counsellor' : 'Manager'}:{' '}
            <strong style={{ color: '#1E293B' }}>{activeManagerName}</strong>
          </p>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              padding: '6px 14px',
              borderRadius: '999px',
              fontSize: '12px',
              fontWeight: 700,
              background: waConnected ? '#DCFCE7' : '#FEF3C7',
              color: waConnected ? '#15803D' : '#B45309',
              border: `1px solid ${waConnected ? '#86EFAC' : '#FDE68A'}`,
            }}
          >
            <span
              style={{
                width: '8px',
                height: '8px',
                borderRadius: '999px',
                background: waConnected ? '#16A34A' : '#D97706',
                display: 'inline-block',
              }}
            />
            {waConnected ? 'CRM Connected (WhatsApp & Mobile Active)' : 'CRM Mobile Active (Connect WhatsApp QR)'}
          </span>
          <button type="button" className="btn btn-sm btn-outline" onClick={() => loadReport(selectedManagerId)}>
            Refresh
          </button>
        </div>
      </div>

      {/* 5 KPI Summary Cards */}
      <div
        className="todays-call-kpi-grid"
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(185px, 1fr))',
          gap: '12px',
        }}
      >
        <div className="card" style={{ padding: '14px 16px', margin: 0 }}>
          <div style={{ fontSize: '12px', fontWeight: 600, color: '#64748B' }}>Today&apos;s Calls</div>
          <div style={{ fontSize: '20px', fontWeight: 800, color: '#0F172A', marginTop: '4px' }}>
            {report.summary.todayCallsCount} Calls Made
          </div>
          <div
            style={{
              fontSize: '11.5px',
              fontWeight: 700,
              marginTop: '4px',
              color: diffFromYesterday >= 0 ? '#16A34A' : '#DC2626',
            }}
          >
            {diffFromYesterday >= 0 ? `+${diffFromYesterday}` : diffFromYesterday} from yesterday
          </div>
        </div>

        <div className="card" style={{ padding: '14px 16px', margin: 0 }}>
          <div style={{ fontSize: '12px', fontWeight: 600, color: '#64748B' }}>Yesterday&apos;s Calls</div>
          <div style={{ fontSize: '20px', fontWeight: 800, color: '#0F172A', marginTop: '4px' }}>
            {report.summary.yesterdayCallsCount} Calls Made
          </div>
          <div style={{ fontSize: '11.5px', color: '#64748B', marginTop: '4px' }}>
            Total Talk Time: {formatDuration(report.summary.yesterdayTalkTimeSec)}
          </div>
        </div>

        <div className="card" style={{ padding: '14px 16px', margin: 0 }}>
          <div style={{ fontSize: '12px', fontWeight: 600, color: '#64748B' }}>Today&apos;s Talk Time</div>
          <div style={{ fontSize: '20px', fontWeight: 800, color: '#0F172A', marginTop: '4px' }}>
            {formatDuration(report.summary.todayTalkTimeSec)}
          </div>
          <div style={{ fontSize: '11.5px', color: '#64748B', marginTop: '4px' }}>
            Avg. Duration: {formatDuration(report.summary.avgTodayDurationSec)}
          </div>
        </div>

        <div className="card" style={{ padding: '14px 16px', margin: 0 }}>
          <div style={{ fontSize: '12px', fontWeight: 600, color: '#64748B' }}>WhatsApp Messages</div>
          <div style={{ fontSize: '20px', fontWeight: 800, color: '#0F172A', marginTop: '4px' }}>
            {report.summary.waSentTodayCount} Sent
          </div>
          <div style={{ fontSize: '11.5px', color: '#16A34A', fontWeight: 600, marginTop: '4px' }}>
            Connected with Parents
          </div>
        </div>

        <div className="card" style={{ padding: '14px 16px', margin: 0 }}>
          <div style={{ fontSize: '12px', fontWeight: 600, color: '#64748B' }}>Total Parents Reached</div>
          <div style={{ fontSize: '20px', fontWeight: 800, color: '#0F172A', marginTop: '4px' }}>
            {report.summary.uniqueParentsReached} Unique Parents
          </div>
          <div style={{ fontSize: '11.5px', color: '#64748B', marginTop: '4px' }}>
            Today &amp; Yesterday
          </div>
        </div>
      </div>

      {/* Main Card with Tabs, Filters & Table */}
      <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
        {/* Tabs Bar */}
        <div
          style={{
            display: 'flex',
            gap: '20px',
            padding: '0 20px',
            borderBottom: '1px solid #E2E8F0',
            overflowX: 'auto',
          }}
        >
          {(
            [
              { key: 'today', label: `Today's Calls (${todayCount})` },
              { key: 'yesterday', label: `Yesterday's Calls (${yesterdayCount})` },
              { key: 'all', label: `All Call History (${report.calls.length})` },
              { key: 'whatsapp', label: `WhatsApp Delivery Log (${report.whatsappLogs.length})` },
            ] as const
          ).map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => setActiveTab(t.key)}
              style={{
                background: 'none',
                border: 'none',
                borderBottom: activeTab === t.key ? '2.5px solid #2563EB' : '2.5px solid transparent',
                padding: '13px 2px',
                fontSize: '13px',
                fontWeight: activeTab === t.key ? 700 : 600,
                color: activeTab === t.key ? '#2563EB' : '#475569',
                cursor: 'pointer',
                whiteSpace: 'nowrap',
              }}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* Filters Row */}
        <div
          className="todays-call-filters"
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '10px',
            padding: '14px 20px',
            flexWrap: 'wrap',
            borderBottom: '1px solid #F1F5F9',
          }}
        >
          <input
            type="text"
            className="form-control todays-call-search"
            style={{ maxWidth: '300px', fontSize: '13px' }}
            placeholder="Search student, parent, mobile number..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
          />
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
            {activeTab !== 'whatsapp' && (
              <>
                <select
                  className="form-control"
                  style={{ width: 'auto', fontSize: '12.5px' }}
                  value={dateFilter}
                  onChange={(e) => setDateFilter(e.target.value as any)}
                >
                  <option value="all">Date: All</option>
                  <option value="today">Date: Today</option>
                  <option value="yesterday">Date: Yesterday</option>
                  <option value="7days">Date: Last 7 Days</option>
                </select>
                <select
                  className="form-control"
                  style={{ width: 'auto', fontSize: '12.5px' }}
                  value={outcomeFilter}
                  onChange={(e) => setOutcomeFilter(e.target.value)}
                >
                  <option value="ALL">Call Status: All</option>
                  <option value="interested">Interested</option>
                  <option value="callback_later">Callback / Follow-up</option>
                  <option value="busy">Parent Busy</option>
                  <option value="not_interested">Not Interested</option>
                  <option value="not_picked">Not Picked</option>
                </select>
              </>
            )}
            {isAdmin || isManagerView ? (
              <select
                className="form-control"
                style={{ width: 'auto', fontSize: '12.5px', fontWeight: 600 }}
                value={selectedManagerId}
                onChange={(e) => setSelectedManagerId(e.target.value)}
              >
                <option value="ALL">
                  {isAdmin ? 'Staff: All Managers & Counsellors' : 'Team: My & Counsellor Calls'}
                </option>
                {report.managers.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.fullName} ({String(m.role || '').toLowerCase().includes('counsellor') ? 'Counsellor' : 'Manager'})
                  </option>
                ))}
              </select>
            ) : (
              <span
                style={{
                  fontSize: '12.5px',
                  fontWeight: 600,
                  color: '#334155',
                  padding: '6px 12px',
                  borderRadius: '8px',
                  border: '1px solid #CBD5E1',
                  background: '#F8FAFC',
                }}
              >
                {isCounsellor ? 'Counsellor' : 'Manager'}: {effectiveUserName || (isCounsellor ? 'Counsellor' : 'Manager')}
              </span>
            )}
          </div>
        </div>

        {/* Table Content */}
        {loading ? (
          <div style={{ padding: '40px', textAlign: 'center', color: '#64748B', fontSize: '13.5px' }}>
            Loading call records...
          </div>
        ) : activeTab === 'whatsapp' ? (
          <div className="table-container">
            <table className="data-table">
              <thead>
                <tr>
                  <th>LEAD ID</th>
                  <th>STUDENT &amp; PARENT</th>
                  <th>MOBILE NUMBER</th>
                  <th>MANAGER</th>
                  <th>SENT AT</th>
                  <th>MESSAGE PREVIEW</th>
                  <th>STATUS</th>
                </tr>
              </thead>
              <tbody>
                {filteredWaLogs.length === 0 ? (
                  <tr>
                    <td colSpan={7} style={{ textAlign: 'center', padding: '32px', color: '#64748B' }}>
                      No WhatsApp delivery logs found yet.
                    </td>
                  </tr>
                ) : (
                  filteredWaLogs.map((w) => (
                    <tr key={w.id}>
                      <td style={{ fontWeight: 700, color: '#0F172A' }}>{w.leadNumber}</td>
                      <td>
                        <div style={{ fontWeight: 700, color: '#0F172A' }}>{w.studentName}</div>
                        <div style={{ fontSize: '11.5px', color: '#64748B' }}>{w.parentName}</div>
                      </td>
                      <td style={{ fontFamily: 'monospace', fontSize: '12.5px' }}>{w.mobile}</td>
                      <td style={{ fontSize: '12.5px', fontWeight: 600 }}>{w.senderName}</td>
                      <td style={{ fontSize: '12.5px', color: '#334155' }}>{formatCallTime(w.sentAt)}</td>
                      <td style={{ maxWidth: '280px', fontSize: '12px', color: '#475569' }}>
                        {String(w.message || '').slice(0, 95)}
                        {String(w.message || '').length > 95 ? '...' : ''}
                      </td>
                      <td>
                        <span style={{ color: '#16A34A', fontWeight: 700, fontSize: '12px' }}>
                          ✓ Message Sent
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="table-container">
            <table className="data-table">
              <thead>
                <tr>
                  <th>LEAD ID</th>
                  <th>STUDENT &amp; PARENT</th>
                  <th>MOBILE NUMBER</th>
                  <th>CALL TYPE / CRM STATUS</th>
                  <th>TALK TIME</th>
                  <th>DATE &amp; TIME</th>
                  <th>CALL OUTCOME</th>
                  {(isAdmin || isManagerView) && <th>SPOKEN BY (STAFF)</th>}
                  <th>RECORDING</th>
                  <th>ACTION</th>
                </tr>
              </thead>
              <tbody>
                {filteredCalls.length === 0 ? (
                  <tr>
                    <td colSpan={isAdmin || isManagerView ? 10 : 9} style={{ textAlign: 'center', padding: '36px', color: '#64748B' }}>
                      {isCounsellor
                        ? 'No calls recorded for your account yet. Only your own parent calls & recordings appear here.'
                        : 'No calls recorded in this view yet. When a manager or counsellor calls a parent from CRM, every call will appear here automatically!'}
                    </td>
                  </tr>
                ) : (
                  filteredCalls.map((c) => (
                    <tr key={c.id}>
                      <td style={{ fontWeight: 700, color: '#0F172A', whiteSpace: 'nowrap' }}>
                        {c.leadNumber}
                        {(isAdmin || isManagerView) && (
                          <div style={{ fontSize: '10.5px', color: '#2563EB', fontWeight: 600, marginTop: '2px' }}>
                            {c.callerName}
                          </div>
                        )}
                      </td>
                      <td>
                        <div style={{ fontWeight: 700, color: '#0F172A', fontSize: '13px' }}>{c.studentName}</div>
                        <div style={{ fontSize: '11.5px', color: '#64748B' }}>{c.parentName}</div>
                      </td>
                      <td style={{ fontFamily: 'monospace', fontSize: '12.5px', whiteSpace: 'nowrap' }}>{c.mobile}</td>
                      <td>
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', color: '#16A34A', fontWeight: 700, fontSize: '12.5px' }}>
                          <CrmIcon name="phone" size={13} color="#16A34A" />
                          <span>Connected</span>
                        </div>
                        <div style={{ fontSize: '11px', color: '#64748B' }}>(CRM Mobile)</div>
                      </td>
                      <td style={{ fontWeight: 700, color: '#0F172A', whiteSpace: 'nowrap' }}>
                        {formatDuration(c.durationSeconds)}
                      </td>
                      <td style={{ fontSize: '12.5px', color: '#334155', whiteSpace: 'nowrap' }}>
                        {formatCallTime(c.calledAt)}
                      </td>
                      <td style={{ maxWidth: '210px' }}>
                        <div style={{ fontWeight: 700, color: '#0F172A', fontSize: '12.5px' }}>
                          {formatOutcomeLabel(c.outcome)}
                        </div>
                        {c.notes && (
                          <div style={{ fontSize: '11.5px', color: '#64748B', marginTop: '2px' }}>
                            {String(c.notes).slice(0, 75)}
                            {String(c.notes).length > 75 ? '...' : ''}
                          </div>
                        )}
                      </td>
                      {(isAdmin || isManagerView) && (() => {
                        const isCallerCouns = String(c.callerRole || '').toLowerCase().includes('counsellor');
                        return (
                          <td style={{ whiteSpace: 'nowrap' }}>
                            <div style={{ fontWeight: 700, color: '#0F172A', fontSize: '12.5px' }}>
                              {c.callerName || 'Staff'}
                            </div>
                            <span
                              style={{
                                display: 'inline-block',
                                marginTop: '3px',
                                fontSize: '10px',
                                fontWeight: 700,
                                padding: '2px 7px',
                                borderRadius: '999px',
                                background: isCallerCouns ? '#F3E8FF' : '#DBEAFE',
                                color: isCallerCouns ? '#7C3AED' : '#1D4ED8',
                              }}
                            >
                              {isCallerCouns ? 'Counsellor' : 'Manager'}
                            </span>
                          </td>
                        );
                      })()}
                      <td style={{ minWidth: '175px' }}>
                        {c.recordingLink ? (
                          isDirectAudioUrl(c.recordingLink) ? (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
                              <audio
                                controls
                                preload="none"
                                src={buildAudioStreamUrl(c.recordingLink)}
                                style={{ width: '185px', height: '32px' }}
                              />
                              <span style={{ fontSize: '10.5px', color: '#64748B', fontWeight: 600 }}>
                                {isAdmin || isManagerView ? `By ${c.callerName}` : 'Synced Audio'}
                                {c.recordingSizeKb ? ` • ${c.recordingSizeKb} KB` : ''}
                              </span>
                            </div>
                          ) : (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', alignItems: 'flex-start' }}>
                              <a
                                href={c.recordingLink}
                                target="_blank"
                                rel="noopener noreferrer"
                                style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '5px',
                                  padding: '5px 11px',
                                  borderRadius: '8px',
                                  background: '#2563EB',
                                  color: '#FFFFFF',
                                  fontSize: '11.5px',
                                  fontWeight: 700,
                                  textDecoration: 'none',
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                ▶ Open Recording
                              </a>
                              <span style={{ fontSize: '10.5px', color: '#64748B', fontWeight: 600 }}>
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                          <CrmIcon name="globe" size={12} /> Linked Audio {isAdmin || isManagerView ? `• ${c.callerName}` : ''}
                        </span>
                              </span>
                            </div>
                          )
                        ) : (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', alignItems: 'flex-start' }}>
                            <span
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '6px',
                                padding: '5px 12px',
                                borderRadius: '8px',
                                background: '#F1F5F9',
                                color: '#64748B',
                                fontSize: '12px',
                                fontWeight: 600,
                                whiteSpace: 'nowrap',
                              }}
                            >
                              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                <line x1="1" y1="1" x2="23" y2="23" />
                                <path d="M9 9v3a3 3 0 0 0 5.12 2.12M15 9.34V4a3 3 0 0 0-5.94-.6" />
                                <path d="M17 16.95A7 7 0 0 1 5 12v-2m14 0v2a7 7 0 0 1-.11 1.23" />
                                <line x1="12" y1="19" x2="12" y2="23" />
                                <line x1="8" y1="23" x2="16" y2="23" />
                              </svg>
                              Not Recorded
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                setAttachTargetCall(c);
                                setAttachMode('link');
                                setAttachLink('');
                                setAttachFile(null);
                              }}
                              style={{
                                background: 'none',
                                border: 'none',
                                padding: 0,
                                color: '#2563EB',
                                fontSize: '11px',
                                fontWeight: 700,
                                cursor: 'pointer',
                              }}
                            >
                              + Add Recording Link
                            </button>
                          </div>
                        )}
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '5px', alignItems: 'flex-start' }}>
                          <button
                            type="button"
                            className="btn btn-sm btn-outline"
                            style={{ fontSize: '11.5px', padding: '4px 10px' }}
                            onClick={() => openLeadInCRM(c)}
                          >
                            View Details
                          </button>
                          {c.recordingLink && (
                            <button
                              type="button"
                              className="btn btn-sm btn-outline"
                              style={{ fontSize: '11.5px', padding: '4px 10px', color: '#1D4ED8', borderColor: '#BFDBFE', background: '#EFF6FF' }}
                              onClick={() =>
                                setRecordingDrawerLead({
                                  leadId: c.leadId,
                                  leadNumber: c.leadNumber,
                                  studentName: c.studentName,
                                  parentName: c.parentName,
                                  phoneNumber: c.mobile,
                                })
                              }
                            >
                              ▶ Listen
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Call Recordings Slide-Over Drawer */}
      <CallRecordingsDrawer
        leadId={recordingDrawerLead?.leadId || null}
        leadNumber={recordingDrawerLead?.leadNumber}
        studentName={recordingDrawerLead?.studentName}
        parentName={recordingDrawerLead?.parentName}
        phoneNumber={recordingDrawerLead?.phoneNumber}
        onClose={() => setRecordingDrawerLead(null)}
        onSaved={() => loadReport(selectedManagerId)}
      />

      {/* Attach Recording Link / Audio Modal right inside Today's Call */}
      {attachTargetCall && (
        <div className="modal-overlay" style={{ zIndex: 2550 }} onClick={() => setAttachTargetCall(null)}>
          <div className="modal-content" style={{ maxWidth: '450px' }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div>
                <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 800, color: '#0F172A' }}>
                  Attach Call Recording — {attachTargetCall.studentName}
                </h3>
                <div style={{ fontSize: '12px', color: '#64748B' }}>
                  {attachTargetCall.leadNumber} • {attachTargetCall.parentName} ({attachTargetCall.mobile})
                </div>
              </div>
              <button type="button" className="btn btn-sm btn-outline" onClick={() => setAttachTargetCall(null)}>
                <CrmIcon name="x" size={16} />
              </button>
            </div>
            <form onSubmit={handleSaveAttachRecording}>
              <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <button
                    type="button"
                    onClick={() => setAttachMode('link')}
                    className={`btn btn-sm ${attachMode === 'link' ? 'btn-primary' : 'btn-outline'}`}
                    style={{ flex: 1 }}
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '5px' }}>
                      <CrmIcon name="globe" size={13} /> Paste Recording Link
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setAttachMode('file')}
                    className={`btn btn-sm ${attachMode === 'file' ? 'btn-primary' : 'btn-outline'}`}
                    style={{ flex: 1 }}
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '5px' }}>
                      <CrmIcon name="upload" size={13} /> Upload Audio File
                    </span>
                  </button>
                </div>

                {attachMode === 'link' ? (
                  <div className="form-group" style={{ margin: 0 }}>
                    <label className="form-label">3rd-Party Call Recorder / Google Drive Link *</label>
                    <input
                      type="url"
                      required
                      className="form-control"
                      placeholder="https://drive.google.com/... or audio URL"
                      value={attachLink}
                      onChange={(e) => setAttachLink(e.target.value)}
                    />
                  </div>
                ) : (
                  <div className="form-group" style={{ margin: 0 }}>
                    <label className="form-label">Select Audio File from Phone / PC *</label>
                    <input
                      type="file"
                      accept="audio/*,.mp3,.m4a,.wav,.aac,.ogg,.amr"
                      className="form-control"
                      style={{ padding: '6px' }}
                      onChange={(e) => setAttachFile(e.target.files?.[0] || null)}
                    />
                  </div>
                )}
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-sm btn-outline" onClick={() => setAttachTargetCall(null)}>
                  Cancel
                </button>
                <button type="submit" disabled={savingAttach} className="btn btn-sm btn-primary">
                  {savingAttach ? 'Saving...' : attachMode === 'link' ? 'Save Link' : 'Upload Recording'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
