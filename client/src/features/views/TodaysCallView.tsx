import React, { useEffect, useMemo, useState } from 'react';
import CrmIcon from '../../components/CrmIcon';
import { apiCall } from '../../lib/api';
import { useAuthStore } from '../../stores/authStore';
import { hasRole } from '../../lib/roles';

interface TodaysCallViewProps {
  onNavigateTab?: (tab: string) => void;
  onShowToast?: (msg: string, type?: 'success' | 'danger' | 'warning') => void;
}

export default function TodaysCallView({ onNavigateTab, onShowToast }: TodaysCallViewProps) {
  const { user } = useAuthStore();
  const isAdmin = hasRole(user?.role, 'SUPER_ADMIN');

  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<'today' | 'yesterday' | 'all' | 'whatsapp'>('today');
  const [searchTerm, setSearchTerm] = useState('');
  const [dateFilter, setDateFilter] = useState<'all' | 'today' | 'yesterday' | '7days'>('all');
  const [outcomeFilter, setOutcomeFilter] = useState<string>('ALL');
  const [selectedManagerId, setSelectedManagerId] = useState<string>('ALL');
  const [waConnected, setWaConnected] = useState<boolean>(false);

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
      const qs = isAdmin && mgrId && mgrId !== 'ALL' ? `?manager_id=${encodeURIComponent(mgrId)}` : '';
      const [repRes, waRes] = await Promise.all([
        apiCall(`/calls/todays-call-report${qs}`),
        apiCall('/whatsapp/bot/status').catch(() => null),
      ]);
      const data = repRes?.data || repRes || {};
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
        calls: Array.isArray(data.calls) ? data.calls : [],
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
  }, [selectedManagerId]);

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
        ? 'All Managers'
        : user?.fullName || 'Manager';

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
            Real-time call tracking for managers. CRM Mobile &amp; WhatsApp connected. Manager:{' '}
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
            className="form-control"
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
            {isAdmin ? (
              <select
                className="form-control"
                style={{ width: 'auto', fontSize: '12.5px', fontWeight: 600 }}
                value={selectedManagerId}
                onChange={(e) => setSelectedManagerId(e.target.value)}
              >
                <option value="ALL">Manager: All Managers</option>
                {report.managers.map((m) => (
                  <option key={m.id} value={m.id}>
                    Manager: {m.fullName}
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
                Manager: {user?.fullName || 'Manager'}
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
                  <th>WHATSAPP STATUS</th>
                  <th>CALL OUTCOME</th>
                  <th>ACTION</th>
                </tr>
              </thead>
              <tbody>
                {filteredCalls.length === 0 ? (
                  <tr>
                    <td colSpan={9} style={{ textAlign: 'center', padding: '36px', color: '#64748B' }}>
                      No calls recorded in this view yet. When a manager calls a parent from CRM, every call will appear here automatically!
                    </td>
                  </tr>
                ) : (
                  filteredCalls.map((c) => (
                    <tr key={c.id}>
                      <td style={{ fontWeight: 700, color: '#0F172A', whiteSpace: 'nowrap' }}>
                        {c.leadNumber}
                        {isAdmin && (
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
                      <td>
                        {c.whatsappSent ? (
                          <div>
                            <span style={{ color: '#16A34A', fontWeight: 700, fontSize: '12px' }}>
                              ● Message Sent
                            </span>
                            <div style={{ fontSize: '11px', color: '#64748B' }}>(WhatsApp)</div>
                          </div>
                        ) : (
                          <span style={{ color: '#94A3B8', fontSize: '12px', fontWeight: 600 }}>Not Sent Yet</span>
                        )}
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
                      <td style={{ whiteSpace: 'nowrap' }}>
                        <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                          {c.recordingLink && (
                            <a
                              href={c.recordingLink}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="btn btn-sm btn-outline"
                              style={{ fontSize: '11.5px', padding: '4px 9px', textDecoration: 'none' }}
                            >
                              ▶ Play Call
                            </a>
                          )}
                          <button
                            type="button"
                            className="btn btn-sm btn-outline"
                            style={{ fontSize: '11.5px', padding: '4px 10px' }}
                            onClick={() => openLeadInCRM(c)}
                          >
                            View Details
                          </button>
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
    </div>
  );
}
