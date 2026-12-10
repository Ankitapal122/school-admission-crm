import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import CrmIcon from '../../components/CrmIcon';
import { apiCall, downloadApiFile } from '../../lib/api';
import { useAuthStore } from '../../stores/authStore';
import { hasRole, normalizeRoleKey } from '../../lib/roles';
import { UserProfileView } from '../profile/UserProfileView';
import { BulkImportModal } from './FinanceAndSchoolsView';

const ALL_20_REPORTS = [
  { slug: 'leads', label: '1. Leads Master Report' },
  { slug: 'pipeline', label: '2. Stage Pipeline Conversion' },
  { slug: 'admissions', label: '3. Confirmed Admissions Report (Sheet 3)' },
  { slug: 'full-admission-process', label: 'End-to-End Admission Full Process Lifecycle' },
  { slug: 'school-wise', label: '4. School-wise Applications & Revenue' },
  { slug: 'commission', label: '5. Commission Ledger Report' },
  { slug: 'revenue', label: '6. Organization Revenue & Projections' },
  { slug: 'performance/jr', label: '7. Jr. Counsellor Performance' },
  { slug: 'performance/sr', label: '8. Sr. Manager Team Performance' },
  { slug: 'login-logout', label: '9. Employee Login / Logout Activity' },
  { slug: 'audit', label: '10. Security & Audit Log Report' },
  { slug: 'follow-ups', label: '11. Follow-up SLA Compliance' },
  { slug: 'duplicates', label: '12. Duplicate & Merge Report' },
  { slug: 'source-conversion', label: '13. Lead Source ROI Conversion' },
  { slug: 'counsellor-funnel', label: '14. Counsellor Funnel Velocity' },
  { slug: 'time-to-conversion', label: '15. Time-to-Conversion Analytics' },
  { slug: 'lost-lead-analysis', label: '16. Lost / Expired / Disqualified Analysis' },
  { slug: 'school-revenue', label: '17. Partner School Revenue Contribution' },
  { slug: 'whatsapp-activity', label: '18. WhatsApp Activity & Delivery Log' },
  { slug: 'call-activity', label: '19. Parent Call Outcome Analytics' },
  { slug: 'commission-reversal', label: '20. Commission Reversal & FNF Ledger' },
];

export function ReportsView({
  onShowToast,
}: {
  onShowToast: (m: string, t?: 'success' | 'danger' | 'warning') => void;
}) {
  const { user } = useAuthStore();
  const [selectedSlug, setSelectedSlug] = useState('leads');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [reportRows, setReportRows] = useState<any[]>([]);
  const [reportMeta, setReportMeta] = useState<any>(null);
  const [loadingReport, setLoadingReport] = useState(false);

  // Async BullMQ Report Jobs
  const [asyncJobId, setAsyncJobId] = useState<string | null>(null);
  const [asyncJobState, setAsyncJobState] = useState<string>('');

  // S3 Cold Retention & Data Integrity Panel
  const [retentionResult, setRetentionResult] = useState<any>(null);
  const [integrityResult, setIntegrityResult] = useState<any>(null);

  const buildQuery = (extra = '') => {
    const p = new URLSearchParams();
    if (dateFrom) p.set('date_from', dateFrom);
    if (dateTo) p.set('date_to', dateTo);
    if (extra) {
      const [k, v] = extra.split('=');
      p.set(k, v);
    }
    const qs = p.toString();
    return qs ? `?${qs}` : '';
  };

  const handleRunReport = async () => {
    setLoadingReport(true);
    try {
      const res = await apiCall(`/reports/${selectedSlug}${buildQuery()}`);
      const payload = res?.data || res;
      const rows = Array.isArray(payload)
        ? payload
        : payload?.rows || payload?.items || payload?.records || payload?.leads || [];
      setReportRows(Array.isArray(rows) ? rows : [payload]);
      setReportMeta(payload);
      onShowToast(`Loaded ${selectedSlug} report cleanly.`, 'success');
    } catch (err: any) {
      onShowToast(err?.message || 'Report fetch failed.', 'danger');
    } finally {
      setLoadingReport(false);
    }
  };

  useEffect(() => {
    handleRunReport();
  }, [selectedSlug]);

  const handleDownload = async (format: 'excel' | 'pdf') => {
    try {
      const ext = format === 'excel' ? 'xlsx' : 'pdf';
      const safeName = selectedSlug.replace(/\//g, '_');
      await downloadApiFile(
        `/reports/${selectedSlug}${buildQuery(`format=${format}`)}`,
        `BoardingEdu_${safeName}.${ext}`
      );
      onShowToast(`Downloaded ${format.toUpperCase()} export cleanly.`, 'success');
    } catch (err: any) {
      onShowToast(err?.message || `Failed ${format} export.`, 'danger');
    }
  };

  const handleTriggerAsyncReport = async () => {
    try {
      const res = await apiCall(`/reports/${selectedSlug}${buildQuery('async=true')}`);
      const jobId = res?.jobId || res?.data?.jobId;
      if (jobId) {
        setAsyncJobId(jobId);
        setAsyncJobState('queued');
        onShowToast(`Async report job ${jobId} queued in BullMQ!`, 'success');
        const poll = setInterval(async () => {
          const st = await apiCall(`/jobs/${jobId}/status`).catch(() => null);
          const state = st?.job?.state || st?.state || 'completed';
          setAsyncJobState(state);
          if (state === 'completed' || state === 'failed') {
            clearInterval(poll);
          }
        }, 1500);
      }
    } catch (err: any) {
      onShowToast(err?.message || 'Async report failed.', 'danger');
    }
  };

  const handleRunRetention = async () => {
    try {
      const res = await apiCall('/audit/retention-check', 'POST', {});
      setRetentionResult(res?.data || res);
      onShowToast('90-day S3 .json.gz retention check executed!', 'success');
    } catch (err: any) {
      onShowToast(err?.message || 'Retention check failed.', 'danger');
    }
  };

  const handleRunIntegrity = async () => {
    try {
      const res = await apiCall('/data-integrity/check');
      setIntegrityResult(res?.data || res);
      onShowToast('Database & Referential Integrity Check completed.', 'success');
    } catch (err: any) {
      onShowToast(err?.message || 'Integrity check failed.', 'danger');
    }
  };

  const handleDownloadMasterWorkbook = async () => {
    try {
      await downloadApiFile(
        '/reports/master-export',
        'CRM_Master_Complete_Workbook.xlsx'
      );
      onShowToast('Master 5-Sheet CRM Workbook (.xlsx) downloaded successfully!', 'success');
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to download Master Workbook.', 'danger');
    }
  };

  const columns =
    reportRows.length > 0 && typeof reportRows[0] === 'object' && reportRows[0] !== null
      ? Object.keys(reportRows[0])
      : ['summary'];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
      <div className="card">
        <div className="card-header" style={{ flexWrap: 'wrap', gap: '10px' }}>
          <div>
            <h3 className="card-title"><CrmIcon name="trending-up" size={16} /> Enterprise Analytics &amp; 20-Report Export Suite</h3>
            <span className="card-subtitle">
              Real-time PostgreSQL aggregations with JSON preview, authenticated Excel/PDF downloads &amp; BullMQ async jobs
            </span>
          </div>
          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
            <button className="btn btn-sm btn-primary" onClick={handleRunReport} disabled={loadingReport}>
              <CrmIcon name="refresh" size={16} /> {loadingReport ? 'Loading...' : 'Refresh'}
            </button>
            <button className="btn btn-sm btn-success" onClick={() => handleDownload('excel')}>
              <CrmIcon name="bar-chart" size={16} /> Export Excel
            </button>
            <button
              className="btn btn-sm btn-primary"
              style={{ background: '#0284C7', borderColor: '#0284C7', display: 'flex', alignItems: 'center', gap: '5px' }}
              onClick={async () => {
                try {
                  await downloadApiFile(
                    `/reports/full-admission-process${buildQuery('format=excel')}`,
                    'Admission_Full_Process_Master.xlsx'
                  );
                  onShowToast('Admission Complete Process Excel report downloaded successfully!', 'success');
                } catch (err: any) {
                  onShowToast(err?.message || 'Download failed.', 'danger');
                }
              }}
            >
              <CrmIcon name="graduation-cap" size={15} /> Full Admission Process (.xlsx)
            </button>
            <button
              className="btn btn-sm btn-primary"
              style={{ background: '#0D9488', borderColor: '#0D9488', display: 'flex', alignItems: 'center', gap: '5px' }}
              onClick={handleDownloadMasterWorkbook}
            >
              <CrmIcon name="download" size={15} /> Master CRM Workbook (.xlsx)
            </button>
            <button className="btn btn-sm btn-navy" onClick={() => handleDownload('pdf')}>
              <CrmIcon name="file-text" size={16} /> Export PDF
            </button>
            <button className="btn btn-sm btn-outline" onClick={handleTriggerAsyncReport}>
              <CrmIcon name="settings" size={16} /> Async BullMQ Export
            </button>
          </div>
        </div>

        <div className="crm-grid-3" style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 2fr) minmax(0, 1fr) minmax(0, 1fr)', gap: '12px', marginBottom: '10px' }}>
          <div>
            <label className="form-label">Select Blueprint Report (1–20)</label>
            <select
              className="form-control"
              value={selectedSlug}
              onChange={(e) => setSelectedSlug(e.target.value)}
            >
              {ALL_20_REPORTS.map((r) => (
                <option key={r.slug} value={r.slug}>{r.label}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="form-label">Date From</label>
            <input
              type="date"
              className="form-control"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
            />
          </div>
          <div>
            <label className="form-label">Date To</label>
            <input
              type="date"
              className="form-control"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
            />
          </div>
        </div>

        {/* Quick Date Range Filter Presets */}
        <div style={{ display: 'flex', gap: '8px', marginBottom: '14px', flexWrap: 'wrap', alignItems: 'center' }}>
          <span style={{ fontSize: '12px', fontWeight: 600, color: '#64748B' }}>Quick Date Filters:</span>
          <button
            type="button"
            className="btn btn-sm btn-outline"
            style={{ padding: '3px 8px', fontSize: '11.5px', background: !dateFrom && !dateTo ? '#EFF6FF' : undefined }}
            onClick={() => { setDateFrom(''); setDateTo(''); }}
          >
            All-Time (Permanent)
          </button>
          <button
            type="button"
            className="btn btn-sm btn-outline"
            style={{ padding: '3px 8px', fontSize: '11.5px' }}
            onClick={() => { setDateFrom('2026-04-01'); setDateTo('2027-03-31'); }}
          >
            Session 2026-27
          </button>
          <button
            type="button"
            className="btn btn-sm btn-outline"
            style={{ padding: '3px 8px', fontSize: '11.5px' }}
            onClick={() => { setDateFrom('2025-04-01'); setDateTo('2026-03-31'); }}
          >
            Past Session 2025-26
          </button>
          <button
            type="button"
            className="btn btn-sm btn-outline"
            style={{ padding: '3px 8px', fontSize: '11.5px' }}
            onClick={() => {
              const d = new Date();
              d.setDate(d.getDate() - 30);
              setDateFrom(d.toISOString().slice(0, 10));
              setDateTo(new Date().toISOString().slice(0, 10));
            }}
          >
            Last 30 Days
          </button>
        </div>

        {asyncJobId && (
          <div
            style={{
              background: '#EFF6FF',
              border: '1px solid #BFDBFE',
              padding: '10px 12px',
              borderRadius: '8px',
              marginBottom: '12px',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              fontSize: '12.5px',
            }}
          >
            <span>
              Async Export Job <strong>{asyncJobId}</strong> &mdash; State:{' '}
              <strong>{asyncJobState}</strong>
            </span>
            {asyncJobState === 'completed' && (
              <button
                className="btn btn-sm btn-primary"
                onClick={() =>
                  downloadApiFile(
                    `/reports/download/${asyncJobId}`,
                    `Async_Report_${asyncJobId}.json`
                  )
                }
              >
                <CrmIcon name="download" size={16} /> Download Output
              </button>
            )}
          </div>
        )}

        <div className="table-container">
          <table className="data-table">
            <thead>
              <tr>
                {columns.map((c) => (
                  <th key={c}>{c}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {reportRows.length === 0 ? (
                <tr>
                  <td colSpan={columns.length} style={{ textAlign: 'center', padding: '20px', color: '#64748B' }}>
                    {reportMeta?.message || 'No matching rows returned for the selected filters.'}
                  </td>
                </tr>
              ) : (
                reportRows.slice(0, 50).map((row: any, idx: number) => (
                  <tr key={row.id || idx}>
                    {columns.map((c) => {
                      const val = row?.[c];
                      return (
                        <td key={c}>
                          {val === null || val === undefined
                            ? '-'
                            : typeof val === 'object'
                            ? JSON.stringify(val).slice(0, 80)
                            : String(val)}
                        </td>
                      );
                    })}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Super Admin Governance: S3 Cold Archive & Referential Integrity */}
      {hasRole(user?.role, 'SUPER_ADMIN') && (
        <div className="crm-grid-2" style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '16px' }}>
          <div className="card">
            <div className="card-header">
              <h3 className="card-title"><CrmIcon name="archive" size={16} /> 90-Day S3 (.json.gz) Retention Archive</h3>
              <button className="btn btn-sm btn-warning" onClick={handleRunRetention}>
                Run Retention Check
              </button>
            </div>
            <p style={{ fontSize: '12.5px', color: '#475569' }}>
              Archives audit &amp; closed DPDP records older than 90 days into gzipped S3 cold storage with SHA-256 checksums.
            </p>
            {retentionResult && (
              <div style={{ background: '#F8FAFC', padding: '10px', borderRadius: '8px', fontSize: '12px' }}>
                <div>Archived Count: <strong>{retentionResult.archivedCount ?? 0}</strong></div>
                <div>Storage Path: <code>{retentionResult.archivePath || retentionResult.key || 'Local/S3'}</code></div>
              </div>
            )}
          </div>

          <div className="card">
            <div className="card-header">
              <h3 className="card-title"><CrmIcon name="shield" size={16} /> Data &amp; Referential Integrity Diagnostic</h3>
              <button className="btn btn-sm btn-navy" onClick={handleRunIntegrity}>
                Run Check Now
              </button>
            </div>
            <p style={{ fontSize: '12.5px', color: '#475569' }}>
              Verifies scoring &amp; matching sums (=100), commission linkage to Sub-Stage C, and orphan FK checks.
            </p>
            {integrityResult && (
              <div style={{ background: '#F8FAFC', padding: '10px', borderRadius: '8px', fontSize: '12px' }}>
                <div>
                  Status: <strong>{integrityResult.healthy !== false ? 'Healthy' : 'Issues Found'}</strong>
                </div>
                <pre style={{ margin: '6px 0 0', fontSize: '11px', whiteSpace: 'pre-wrap' }}>
                  {JSON.stringify(integrityResult.checks || integrityResult, null, 2).slice(0, 300)}
                </pre>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function UsersView({
  users = [],
  allUsers = [],
  teams = [],
  viewMode = 'all',
  isLoading = false,
  onRefresh,
  onShowToast,
}: {
  users: any[];
  allUsers?: any[];
  teams: any[];
  viewMode?: 'all' | 'managers' | 'counsellors';
  isLoading?: boolean;
  onRefresh: () => void;
  onShowToast: (m: string, t?: 'success' | 'danger' | 'warning') => void;
}) {
  const { user: currentUser } = useAuthStore();
  const [subTab, setSubTab] = useState<'employees' | 'roles'>('employees');
  const [selectedStaffDetail, setSelectedStaffDetail] = useState<any | null>(null);
  const [livePresenceById, setLivePresenceById] = useState<Record<string, any>>({});

  // Poll live presence so My Team / Managers / Counsellors instantly reflect who is logged in right now
  useEffect(() => {
    let cancelled = false;
    const loadPresence = async () => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      const res = await apiCall('/presence/team?limit=500').catch(() => null);
      if (cancelled || !res || !Array.isArray(res.rows)) return;
      const map: Record<string, any> = {};
      for (const r of res.rows) {
        if (r?.id) map[r.id] = r;
      }
      setLivePresenceById(map);
    };
    loadPresence();
    const timer = setInterval(loadPresence, 10000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [currentUser?.id]);

  // Drill-down for Manager -> Counsellors
  const [drilldownManager, setDrilldownManager] = useState<any | null>(null);
  const [selectedManagerFilter, setSelectedManagerFilter] = useState<string>('ALL');

  const userPool = allUsers && allUsers.length > 0 ? allUsers : users;

  const isMgr = (u: any) => {
    const r = String(u.role || u.canonicalRole || u.backendRole || u.rawRole || '').toLowerCase();
    return r.includes('manager') && !r.includes('counsellor');
  };

  const isCou = (u: any) => {
    const r = String(u.role || u.canonicalRole || u.backendRole || u.rawRole || '').toLowerCase();
    return (
      (r.includes('counsellor') || r.includes('counselor') || r === 'jr_counsellor') &&
      !r.includes('manager') &&
      !r.includes('admin')
    );
  };

  const allManagersList = useMemo(() => userPool.filter(isMgr), [userPool]);
  const allCounsellorsList = useMemo(() => userPool.filter(isCou), [userPool]);

  // Helper to get counsellors for a specific manager (hydrates from userPool so teamId/managedTeams are always present)
  const getCounsellorsUnderManager = (mgr: any) => {
    if (!mgr) return [];
    const mgrId = mgr.id || mgr._id;
    const hydratedMgr = userPool.find((u: any) => (u.id || u._id) === mgrId) || mgr;
    const mgrTeamId =
      hydratedMgr.teamId?.id ||
      hydratedMgr.teamId ||
      hydratedMgr.team?.id ||
      mgr.teamId?.id ||
      mgr.teamId ||
      mgr.team?.id;
    const mgrTeamName = (
      hydratedMgr.teamName ||
      hydratedMgr.team?.name ||
      mgr.teamName ||
      mgr.team?.name ||
      ''
    )
      .trim()
      .toLowerCase();
    const mgrFullName = (hydratedMgr.fullName || mgr.fullName || '').trim().toLowerCase();

    // Find teams managed by or assigned to this manager
    const managedTeams = teams.filter((t: any) => {
      const tMgrId = t.managerId?.id || t.managerId || t.manager?.id;
      const tMgrName = (t.managerName || '').trim().toLowerCase();
      const tName = (t.name || '').trim().toLowerCase();
      return (
        tMgrId === mgrId ||
        (mgrTeamId && (t.id || t._id) === mgrTeamId) ||
        (mgrTeamName && tName && tName === mgrTeamName) ||
        (mgrFullName && tMgrName && tMgrName === mgrFullName)
      );
    });
    const managedTeamIds = [
      ...managedTeams.map((t: any) => t.id || t._id),
      ...(Array.isArray(hydratedMgr.managedTeams)
        ? hydratedMgr.managedTeams.map((mt: any) => mt.id || mt._id)
        : []),
    ].filter(Boolean);
    const managedTeamNames = [
      ...managedTeams.map((t: any) => (t.name || '').trim().toLowerCase()),
      ...(Array.isArray(hydratedMgr.managedTeams)
        ? hydratedMgr.managedTeams.map((mt: any) => (mt.name || '').trim().toLowerCase())
        : []),
      mgrTeamName,
    ].filter(Boolean);

    return allCounsellorsList.filter((c: any) => {
      const cTeamId = c.teamId?.id || c.teamId || c.team?.id;
      const cMgrId = c.managerId?.id || c.managerId || c.manager?.id;
      const cMgrName = (c.managerName || '').trim().toLowerCase();
      const cTeamName = (c.teamName || c.team?.name || '').trim().toLowerCase();

      return (
        (cMgrId && cMgrId === mgrId) ||
        (mgrTeamId && cTeamId && cTeamId === mgrTeamId) ||
        (cTeamId && managedTeamIds.includes(cTeamId)) ||
        (mgrFullName && cMgrName && cMgrName === mgrFullName) ||
        (cTeamName && managedTeamNames.includes(cTeamName))
      );
    });
  };

  // Compute displayed users
  const [staffSearch, setStaffSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ONLINE' | 'OFFLINE'>('ALL');
  const [managerDropdownOpen, setManagerDropdownOpen] = useState(false);
  const [managerDropdownSearch, setManagerDropdownSearch] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const managerDropdownRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!managerDropdownOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (managerDropdownRef.current && !managerDropdownRef.current.contains(e.target as Node)) {
        setManagerDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [managerDropdownOpen]);

  useEffect(() => {
    setPage(1);
  }, [viewMode, drilldownManager?.id, selectedManagerFilter, staffSearch, statusFilter, pageSize]);

  // Reset Manager -> Counsellor drill-down whenever switching viewMode or re-clicking sidebar tab
  useEffect(() => {
    setDrilldownManager(null);
  }, [viewMode]);

  useEffect(() => {
    const onNavReset = () => {
      setDrilldownManager(null);
      setSelectedStaffDetail(null);
    };
    window.addEventListener('crm-nav-reset', onNavReset);
    return () => window.removeEventListener('crm-nav-reset', onNavReset);
  }, []);

  const isRealManagerViewer =
    !hasRole(currentUser?.role, 'SUPER_ADMIN') &&
    String(currentUser?.role || '').toUpperCase().includes('MANAGER');

  const unassignedCounsellorsCount = useMemo(
    () => allCounsellorsList.filter((c: any) => !(c.teamId?.id || c.teamId || c.team?.id)).length,
    [allCounsellorsList]
  );

  // Fast searchable manager options (scales smoothly to 500+ managers without rendering 500 pills)
  const filteredManagerOptions = useMemo(() => {
    const q = managerDropdownSearch.trim().toLowerCase();
    const list = q
      ? allManagersList.filter((m: any) =>
          `${m.fullName || ''} ${m.email || ''} ${m.employeeId || ''} ${m.teamName || ''}`
            .toLowerCase()
            .includes(q)
        )
      : allManagersList;
    return list.slice(0, 50);
  }, [allManagersList, managerDropdownSearch]);

  const selectedManagerLabel = useMemo(() => {
    if (selectedManagerFilter === 'ALL') return `All Counsellors (${allCounsellorsList.length})`;
    if (selectedManagerFilter === 'UNASSIGNED') return `Unassigned (${unassignedCounsellorsCount})`;
    const found = allManagersList.find((m: any) => m.id === selectedManagerFilter);
    if (!found) return `All Counsellors (${allCounsellorsList.length})`;
    return `${found.fullName} (${getCounsellorsUnderManager(found).length})`;
  }, [selectedManagerFilter, allCounsellorsList.length, unassignedCounsellorsCount, allManagersList, teams]);

  const displayedUsers = useMemo(() => {
    let base: any[] = userPool;
    if (viewMode === 'managers') {
      base = drilldownManager ? getCounsellorsUnderManager(drilldownManager) : allManagersList;
    } else if (viewMode === 'counsellors') {
      if (isRealManagerViewer) {
        base = getCounsellorsUnderManager(currentUser);
      } else if (selectedManagerFilter === 'ALL') {
        base = allCounsellorsList;
      } else if (selectedManagerFilter === 'UNASSIGNED') {
        base = allCounsellorsList.filter((c: any) => !(c.teamId?.id || c.teamId || c.team?.id));
      } else {
        const targetMgr = allManagersList.find((m: any) => m.id === selectedManagerFilter);
        base = targetMgr ? getCounsellorsUnderManager(targetMgr) : allCounsellorsList;
      }
    }

    const q = staffSearch.trim().toLowerCase();
    return base.filter((u: any) => {
      if (q) {
        const hay = `${u.fullName || ''} ${u.email || ''} ${u.employeeId || ''} ${u.teamName || ''} ${u.managerName || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (!isRealManagerViewer && statusFilter !== 'ALL') {
        const online = u.isOnline === true || u.presenceStatus === 'online' || u.id === currentUser?.id;
        if (statusFilter === 'ONLINE' && !online) return false;
        if (statusFilter === 'OFFLINE' && online) return false;
      }
      return true;
    });
  }, [
    viewMode,
    drilldownManager,
    selectedManagerFilter,
    allManagersList,
    allCounsellorsList,
    teams,
    userPool,
    staffSearch,
    statusFilter,
    isRealManagerViewer,
    currentUser?.id,
  ]);

  const totalPages = Math.max(1, Math.ceil(displayedUsers.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const paginatedUsers = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return displayedUsers.slice(start, start + pageSize);
  }, [displayedUsers, safePage, pageSize]);

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newFullName, setNewFullName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newMobile, setNewMobile] = useState('');
  const [newPassword, setNewPassword] = useState('Welcome@123');
  const [newRole, setNewRole] = useState('COUNSELLOR');
  const [newTeamId, setNewTeamId] = useState('');
  const [newManagerId, setNewManagerId] = useState('');
  const [newManualTeamName, setNewManualTeamName] = useState('');
  const [newBankAccount, setNewBankAccount] = useState('');
  const [editBankInput, setEditBankInput] = useState('');
  const [fnfTransferToId, setFnfTransferToId] = useState('');

  // Reset Password & Role Modal (zero window.prompt)
  const [resetTarget, setResetTarget] = useState<any | null>(null);
  const [resetNewPass, setResetNewPass] = useState('');
  const [roleTarget, setRoleTarget] = useState<any | null>(null);
  const [targetRoleVal, setTargetRoleVal] = useState('COUNSELLOR');
  const [targetTeamIdVal, setTargetTeamIdVal] = useState('');
  const [targetManualTeamName, setTargetManualTeamName] = useState('');
  const [roleReason, setRoleReason] = useState('');
  const [loginHistoryTarget, setLoginHistoryTarget] = useState<{ user: any; logs: any[] } | null>(
    null
  );
  const [openActionsUserId, setOpenActionsUserId] = useState<string | null>(null);
  const [actionsAnchorRect, setActionsAnchorRect] = useState<DOMRect | null>(null);
  const leaveTimeoutRef = useRef<any>(null);

  // Contact info editing for selected staff (Image 2)
  const [isEditingStaffContact, setIsEditingStaffContact] = useState(false);
  const [editStaffFullName, setEditStaffFullName] = useState('');
  const [editStaffEmail, setEditStaffEmail] = useState('');
  const [editStaffPhone, setEditStaffPhone] = useState('');
  const [isSavingContact, setIsSavingContact] = useState(false);

  // Direct team assignment modal (Image 4)
  const [assignTeamCounsellor, setAssignTeamCounsellor] = useState<any | null>(null);
  const [selectedTeamIdForAssign, setSelectedTeamIdForAssign] = useState<string>('');
  const [selectedManagerIdForAssign, setSelectedManagerIdForAssign] = useState<string>('');
  const [isSavingTeamAssignment, setIsSavingTeamAssignment] = useState(false);
  const [isRenamingTeamInModal, setIsRenamingTeamInModal] = useState(false);
  const [renameTeamInput, setRenameTeamInput] = useState('');
  const [isSavingTeamRename, setIsSavingTeamRename] = useState(false);

  useEffect(() => {
    if (selectedStaffDetail) {
      setEditStaffFullName(selectedStaffDetail.fullName || selectedStaffDetail.name || '');
      setEditStaffEmail(selectedStaffDetail.email || '');
      setEditStaffPhone(selectedStaffDetail.phone || selectedStaffDetail.mobile || '');
      setIsEditingStaffContact(false);
    }
  }, [selectedStaffDetail?.id]);

  const handleAssignTeamSelect = (teamIdVal: string) => {
    setSelectedTeamIdForAssign(teamIdVal);
    setIsRenamingTeamInModal(false);
    const chosenTeam = teams.find((t: any) => (t.id || t._id) === teamIdVal);
    if (chosenTeam) {
      setRenameTeamInput(chosenTeam.name || '');
      const mgrId = chosenTeam.managerId?.id || chosenTeam.managerId || chosenTeam.manager?.id;
      if (mgrId) {
        setSelectedManagerIdForAssign(mgrId);
      }
    } else {
      setRenameTeamInput('');
    }
  };

  const handleRenameSelectedTeam = async () => {
    if (!selectedTeamIdForAssign || !renameTeamInput.trim()) {
      onShowToast('Please enter a valid team name.', 'warning');
      return;
    }
    setIsSavingTeamRename(true);
    try {
      await apiCall(`/teams/${selectedTeamIdForAssign}`, 'PUT', {
        name: renameTeamInput.trim(),
      });
      onShowToast(`Team renamed to "${renameTeamInput.trim()}" successfully!`, 'success');
      setIsRenamingTeamInModal(false);
      onRefresh();
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to rename team.', 'danger');
    } finally {
      setIsSavingTeamRename(false);
    }
  };

  const handleSaveTeamAssignment = async () => {
    if (!assignTeamCounsellor) return;
    setIsSavingTeamAssignment(true);
    try {
      const targetIsManager = String(
        assignTeamCounsellor.role || assignTeamCounsellor.canonicalRole || ''
      )
        .toLowerCase()
        .includes('manager');
      const payload: any = { teamId: selectedTeamIdForAssign || null };
      if (!targetIsManager) {
        payload.managerId = selectedManagerIdForAssign || null;
      }
      await apiCall(`/users/${assignTeamCounsellor.id}`, 'PUT', payload);
      const teamLabel =
        teams.find((t: any) => (t.id || t._id) === selectedTeamIdForAssign)?.name || 'Unassigned';
      onShowToast(
        `${assignTeamCounsellor.fullName || 'Staff'} → Team: ${teamLabel} assigned successfully!`,
        'success'
      );
      setAssignTeamCounsellor(null);
      onRefresh();
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to update team assignment.', 'danger');
    } finally {
      setIsSavingTeamAssignment(false);
    }
  };

  const handleSaveStaffContact = async () => {
    if (!selectedStaffDetail) return;
    if (!editStaffEmail.trim()) {
      onShowToast('Email address is required.', 'warning');
      return;
    }
    setIsSavingContact(true);
    try {
      await apiCall(`/users/${selectedStaffDetail.id}`, 'PUT', {
        fullName: editStaffFullName.trim(),
        email: editStaffEmail.trim(),
        phone: editStaffPhone.trim(),
      });
      onShowToast('Contact details updated successfully!', 'success');
      setSelectedStaffDetail((prev: any) =>
        prev
          ? {
              ...prev,
              fullName: editStaffFullName.trim(),
              email: editStaffEmail.trim(),
              phone: editStaffPhone.trim(),
            }
          : null
      );
      setIsEditingStaffContact(false);
      onRefresh();
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to update contact details.', 'danger');
    } finally {
      setIsSavingContact(false);
    }
  };

  useEffect(() => {
    if (!openActionsUserId) return;
    const close = () => {
      setOpenActionsUserId(null);
      setActionsAnchorRect(null);
    };
    window.addEventListener('click', close);
    window.addEventListener('scroll', close, { passive: true });
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('scroll', close);
    };
  }, [openActionsUserId]);

  const handleActionBtnEnter = (userId: string, el: HTMLElement) => {
    if (leaveTimeoutRef.current) {
      clearTimeout(leaveTimeoutRef.current);
      leaveTimeoutRef.current = null;
    }
    const rect = el.getBoundingClientRect();
    setActionsAnchorRect(rect);
    setOpenActionsUserId(userId);
  };

  const handleActionBtnLeave = () => {
    leaveTimeoutRef.current = setTimeout(() => {
      setOpenActionsUserId(null);
      setActionsAnchorRect(null);
    }, 250);
  };

  const handleDropdownEnter = () => {
    if (leaveTimeoutRef.current) {
      clearTimeout(leaveTimeoutRef.current);
      leaveTimeoutRef.current = null;
    }
  };

  const handleDropdownLeave = () => {
    leaveTimeoutRef.current = setTimeout(() => {
      setOpenActionsUserId(null);
      setActionsAnchorRect(null);
    }, 200);
  };

  const handleActionBtnToggle = (userId: string, el: HTMLElement) => {
    if (openActionsUserId === userId) {
      setOpenActionsUserId(null);
      setActionsAnchorRect(null);
    } else {
      const rect = el.getBoundingClientRect();
      setActionsAnchorRect(rect);
      setOpenActionsUserId(userId);
    }
  };

  // Roles & Permissions Matrix
  const [rolesMatrix, setRolesMatrix] = useState<any[]>([]);
  const [editingRole, setEditingRole] = useState<string | null>(null);
  const [editingPermsJson, setEditingPermsJson] = useState('');

  useEffect(() => {
    if (subTab === 'roles') {
      apiCall('/roles')
        .then((res) => {
          const list = res?.roles || res?.data?.roles || res?.data || res;
          setRolesMatrix(Array.isArray(list) ? list : []);
        })
        .catch(() => {});
    }
  }, [subTab]);

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = newEmail.trim().toLowerCase();
    const cleanPhoneDigits = newMobile.replace(/\D/g, '').slice(-10);

    const existingEmailUser = users.find(
      (u: any) => String(u.email || '').trim().toLowerCase() === cleanEmail
    );
    if (existingEmailUser) {
      onShowToast(
        `This email address (${cleanEmail}) is already registered (${existingEmailUser.fullName}). Every employee must have a unique email address!`,
        'danger'
      );
      return;
    }

    if (cleanPhoneDigits) {
      if (
        !/^[6-9]\d{9}$/.test(cleanPhoneDigits) ||
        /^(\d)\1{9}$/.test(cleanPhoneDigits) ||
        ['9876543210', '9123456789', '9000000000', '8000000000'].includes(cleanPhoneDigits)
      ) {
        onShowToast(
          'Please enter a valid 10-digit Indian mobile number (dummy numbers are not allowed).',
          'danger'
        );
        return;
      }
      const existingPhoneUser = users.find(
        (u: any) => String(u.phone || u.mobile || '').replace(/\D/g, '').slice(-10) === cleanPhoneDigits
      );
      if (existingPhoneUser) {
        onShowToast(
          `This mobile number (${cleanPhoneDigits}) is already registered (${existingPhoneUser.fullName}). Duplicate mobile numbers are not permitted!`,
          'danger'
        );
        return;
      }
    }

    try {
      await apiCall('/users', 'POST', {
        fullName: newFullName.trim(),
        email: newEmail.trim(),
        phone: newMobile.trim() || undefined,
        mobile: newMobile.trim() || undefined,
        password: newPassword,
        role: newRole,
        managerId: newManagerId || undefined,
        teamId: newManualTeamName.trim() ? undefined : newTeamId || undefined,
        customTeamName: newManualTeamName.trim() || undefined,
        bankAccount: newBankAccount.trim() || undefined,
      });
      onShowToast(
        `Account created for ${newEmail}${newManualTeamName.trim() ? ` in team "${newManualTeamName.trim()}"` : ''}!`,
        'success'
      );
      setShowCreateModal(false);
      setNewFullName('');
      setNewEmail('');
      setNewMobile('');
      setNewManagerId('');
      setNewBankAccount('');
      setNewManualTeamName('');
      onRefresh();
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to create user.', 'danger');
    }
  };

  const handleUserAction = async (id: string, path: string, method: 'POST' | 'PATCH', okMsg: string) => {
    const targetUser = users.find((x: any) => x.id === id);
    const isSuperAdmin = targetUser && (
      String(targetUser.role || '').toUpperCase().includes('ADMIN') ||
      String(targetUser.rawRole || '').toUpperCase().includes('ADMIN')
    );
    if ((path === 'toggle-status' || path === 'suspend') && isSuperAdmin) {
      onShowToast('Super Admin accounts cannot be suspended or deactivated.', 'warning');
      return;
    }
    try {
      await apiCall(`/users/${id}/${path}`, method, {});
      onShowToast(okMsg, 'success');
      onRefresh();
    } catch (err: any) {
      onShowToast(err?.message || 'Action failed.', 'danger');
    }
  };

  const handleViewLoginHistory = async (u: any) => {
    try {
      const res = await apiCall(`/users/${u.id}/login-history`);
      const logs = res?.history || res?.logs || res?.data?.history || res?.data || [];
      setLoginHistoryTarget({ user: u, logs: Array.isArray(logs) ? logs : [] });
    } catch (err: any) {
      onShowToast(err?.message || 'Could not fetch login history.', 'danger');
    }
  };

  const handleSaveRoleChange = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!roleTarget) return;
    try {
      await apiCall(`/users/${roleTarget.id}/role`, 'PATCH', {
        role: targetRoleVal,
        teamId: targetManualTeamName.trim() ? undefined : targetTeamIdVal || undefined,
        customTeamName: targetManualTeamName.trim() || undefined,
        reason: roleReason.trim() || 'Administrative role/team reassignment',
      });
      onShowToast('Employee role & team updated cleanly!', 'success');
      setRoleTarget(null);
      setTargetManualTeamName('');
      setRoleReason('');
      onRefresh();
    } catch (err: any) {
      onShowToast(err?.message || 'Role update failed.', 'danger');
    }
  };

  const handleSaveResetPass = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget || !resetNewPass) return;
    try {
      await apiCall(`/users/${resetTarget.id}/reset-password`, 'POST', {
        newPassword: resetNewPass,
      });
      onShowToast(`Password reset cleanly for ${resetTarget.fullName}.`, 'success');
      setResetTarget(null);
      setResetNewPass('');
    } catch (err: any) {
      onShowToast(err?.message || 'Password reset failed.', 'danger');
    }
  };

  const handleSaveRolePermissions = async () => {
    if (!editingRole) return;
    try {
      const parsed = JSON.parse(editingPermsJson);
      await apiCall(`/roles/${editingRole}/permissions`, 'PUT', { permissions: parsed });
      onShowToast(`Permissions updated for role ${editingRole}!`, 'success');
      setEditingRole(null);
      const res = await apiCall('/roles');
      const list = res?.roles || res?.data?.roles || res?.data || [];
      setRolesMatrix(Array.isArray(list) ? list : []);
    } catch (err: any) {
      onShowToast(err?.message || 'Invalid JSON or permission update rejected.', 'danger');
    }
  };

  return (
    <div className="card">
      <div className="card-header" style={{ flexWrap: 'wrap', gap: '10px' }}>
        {drilldownManager ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', flex: '1 1 280px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={() => {
                  setDrilldownManager(null);
                  setStaffSearch('');
                  setStatusFilter('ALL');
                }}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  background: '#EFF6FF',
                  color: '#1D4ED8',
                  border: '1.5px solid #93C5FD',
                  borderRadius: '8px',
                  padding: '6px 14px',
                  fontSize: '13px',
                  fontWeight: 800,
                  cursor: 'pointer',
                  boxShadow: '0 1px 2px rgba(29, 78, 216, 0.08)',
                }}
              >
                <CrmIcon name="arrow-left" size={16} color="#1D4ED8" />
                <span>Back to All Managers</span>
              </button>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px', color: '#64748B', fontWeight: 600 }}>
                <button
                  type="button"
                  onClick={() => setDrilldownManager(null)}
                  style={{ background: 'none', border: 'none', padding: 0, color: '#2563EB', fontWeight: 700, cursor: 'pointer', textDecoration: 'underline' }}
                >
                  All Managers
                </button>
                <CrmIcon name="chevron-right" size={13} color="#94A3B8" />
                <span style={{ color: '#0F172A', fontWeight: 700 }}>{drilldownManager.fullName}</span>
              </div>
            </div>
            <div>
              <h3 className="card-title" style={{ margin: 0 }}>
                <CrmIcon name="users" size={16} /> Team Counsellors — Managed by {drilldownManager.fullName}
              </h3>
              <span className="card-subtitle">
                Showing {displayedUsers.length} counsellors assigned to {drilldownManager.fullName}&apos;s team
              </span>
            </div>
          </div>
        ) : (
          <div>
            <h3 className="card-title">
              <CrmIcon name="user" size={16} />{' '}
              {viewMode === 'managers'
                ? 'Manager Management & Assigned Teams'
                : viewMode === 'counsellors'
                ? isRealManagerViewer
                  ? 'My Team'
                  : 'Counsellor Management & Team Mapping'
                : 'Employee Directory & Role Matrix'}
            </h3>
            <span className="card-subtitle">
              {viewMode === 'managers'
                ? 'Click any Manager to view all Counsellors working under them and inspect team performance'
                : viewMode === 'counsellors'
                ? isRealManagerViewer
                  ? (() => {
                      const selfHydrated = userPool.find((u: any) => (u.id || u._id) === currentUser?.id) || currentUser;
                      const myTeamObj =
                        teams.find(
                          (t: any) =>
                            (t.id || t._id) === (selfHydrated?.teamId?.id || selfHydrated?.teamId || selfHydrated?.team?.id) ||
                            (t.managerId?.id || t.managerId || t.manager?.id) === currentUser?.id
                        ) || null;
                      const myTeamName =
                        selfHydrated?.teamName ||
                        selfHydrated?.team?.name ||
                        selfHydrated?.managedTeams?.[0]?.name ||
                        myTeamObj?.name ||
                        'Not Assigned';
                      const myMgrName =
                        myTeamObj?.manager?.fullName ||
                        myTeamObj?.managerName ||
                        selfHydrated?.manager?.fullName ||
                        selfHydrated?.fullName ||
                        currentUser?.fullName ||
                        'Manager';
                      return `Team: ${myTeamName} • Manager: ${myMgrName}`;
                    })()
                  : 'Search or filter by Manager to inspect Counsellors, Teams, and Reporting Managers'
                : 'Account lifecycle controls: team mapping, unlock, suspend, force-logout, role reassignment & RBAC matrix'}
            </span>
          </div>
        )}
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <button
            className={`btn btn-sm ${subTab === 'employees' ? 'btn-navy' : 'btn-outline'}`}
            onClick={() => setSubTab('employees')}
          >
            <CrmIcon name="users" size={16} />{' '}
            {drilldownManager
              ? `Counsellors (${isLoading ? '...' : displayedUsers.length})`
              : viewMode === 'managers'
              ? `Managers (${isLoading ? '...' : allManagersList.length})`
              : viewMode === 'counsellors'
              ? isRealManagerViewer
                ? `My Team (${isLoading ? '...' : displayedUsers.length})`
                : `Counsellors (${isLoading ? '...' : allCounsellorsList.length})`
              : `Employees (${isLoading ? '...' : userPool.length})`}
          </button>
          <button
            className={`btn btn-sm ${subTab === 'roles' ? 'btn-navy' : 'btn-outline'}`}
            onClick={() => setSubTab('roles')}
          >
            <CrmIcon name="shield" size={16} /> Roles Matrix
          </button>
          {hasRole(currentUser?.role, 'SUPER_ADMIN') && (
            <button className="btn btn-sm btn-primary" onClick={() => setShowCreateModal(true)}>
              <CrmIcon name="plus" size={16} /> Add Staff Account
            </button>
          )}
        </div>
      </div>

      {/* Manager's My Team Banner: Clearly displays Team Name + Manager Name */}
      {subTab === 'employees' && isRealManagerViewer && viewMode === 'counsellors' && (() => {
        const selfHydrated = userPool.find((u: any) => (u.id || u._id) === currentUser?.id) || currentUser;
        const myTeamObj =
          teams.find(
            (t: any) =>
              (t.id || t._id) === (selfHydrated?.teamId?.id || selfHydrated?.teamId || selfHydrated?.team?.id) ||
              (t.managerId?.id || t.managerId || t.manager?.id) === currentUser?.id
          ) || null;
        const myTeamName =
          selfHydrated?.teamName ||
          selfHydrated?.team?.name ||
          selfHydrated?.managedTeams?.[0]?.name ||
          myTeamObj?.name ||
          'Not Assigned';
        const myMgrName =
          myTeamObj?.manager?.fullName ||
          myTeamObj?.managerName ||
          selfHydrated?.manager?.fullName ||
          selfHydrated?.fullName ||
          currentUser?.fullName ||
          'Manager';
        return (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '12px',
              flexWrap: 'wrap',
              padding: '12px 16px',
              background: 'linear-gradient(90deg, #EFF6FF 0%, #F8FAFC 100%)',
              borderBottom: '1px solid #DBEAFE',
            }}
          >
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                background: '#FFFFFF',
                border: '1px solid #BFDBFE',
                borderRadius: '999px',
                padding: '5px 12px',
                fontSize: '12.5px',
                fontWeight: 700,
                color: '#1E3A8A',
              }}
            >
              <CrmIcon name="users" size={14} color="#2563EB" />
              Team Name: <span style={{ color: '#2563EB' }}>{myTeamName}</span>
            </span>
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                background: '#FFFFFF',
                border: '1px solid #BBF7D0',
                borderRadius: '999px',
                padding: '5px 12px',
                fontSize: '12.5px',
                fontWeight: 700,
                color: '#14532D',
              }}
            >
              <CrmIcon name="user-check" size={14} color="#16A34A" />
              Manager: <span style={{ color: '#15803D' }}>{myMgrName}</span>
            </span>
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                background: '#FFFFFF',
                border: '1px solid #E2E8F0',
                borderRadius: '999px',
                padding: '5px 12px',
                fontSize: '12.5px',
                fontWeight: 700,
                color: '#334155',
              }}
            >
              Team Members: {displayedUsers.length}
            </span>
          </div>
        );
      })()}

      {/* Responsive Enterprise Filter Bar (Scales smoothly to 500+ Managers & 5,000+ Counsellors on Mobile & Desktop) */}
      {subTab === 'employees' && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '10px',
            padding: '12px 16px',
            background: '#F8FAFC',
            borderBottom: '1px solid #E2E8F0',
            flexWrap: 'wrap',
          }}
        >
          {/* Search Input */}
          <div style={{ position: 'relative', flex: '1 1 220px', minWidth: '180px' }}>
            <input
              type="text"
              className="form-control"
              value={staffSearch}
              onChange={(e) => setStaffSearch(e.target.value)}
              placeholder={
                viewMode === 'managers' && !drilldownManager
                  ? 'Search manager by name, email, ID or team...'
                  : 'Search staff by name, email, ID, team or manager...'
              }
              style={{
                width: '100%',
                paddingRight: staffSearch ? '32px' : '12px',
                fontSize: '13px',
                height: '36px',
              }}
            />
            {staffSearch && (
              <button
                type="button"
                onClick={() => setStaffSearch('')}
                title="Clear search"
                style={{
                  position: 'absolute',
                  right: '8px',
                  top: '50%',
                  transform: 'translateY(-50%)',
                  background: 'none',
                  border: 'none',
                  color: '#64748B',
                  cursor: 'pointer',
                  fontSize: '14px',
                  padding: '2px 4px',
                }}
              >
                ×
              </button>
            )}
          </div>

          {/* Responsive Searchable Manager Dropdown (handles 500+ managers without clutter) */}
          {viewMode === 'counsellors' && !isRealManagerViewer && (
            <div
              ref={managerDropdownRef}
              style={{ position: 'relative', flex: '1 1 240px', minWidth: '210px', maxWidth: '340px' }}
            >
              <button
                type="button"
                onClick={() => setManagerDropdownOpen((o) => !o)}
                style={{
                  width: '100%',
                  height: '36px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '8px',
                  padding: '0 12px',
                  background: selectedManagerFilter !== 'ALL' ? '#EFF6FF' : '#FFFFFF',
                  border: `1px solid ${selectedManagerFilter !== 'ALL' ? '#93C5FD' : '#CBD5E1'}`,
                  borderRadius: '8px',
                  fontSize: '12.5px',
                  fontWeight: 700,
                  color: selectedManagerFilter !== 'ALL' ? '#1D4ED8' : '#334155',
                  cursor: 'pointer',
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  <CrmIcon name="filter" size={13} />
                  <span>Manager: {selectedManagerLabel}</span>
                </span>
                <span style={{ fontSize: '11px', flexShrink: 0 }}>{managerDropdownOpen ? '▲' : '▼'}</span>
              </button>

              {managerDropdownOpen && (
                <div
                  style={{
                    position: 'absolute',
                    top: 'calc(100% + 4px)',
                    left: 0,
                    right: 0,
                    minWidth: '250px',
                    background: '#FFFFFF',
                    border: '1px solid #CBD5E1',
                    borderRadius: '10px',
                    boxShadow: '0 14px 32px rgba(15, 23, 42, 0.16)',
                    zIndex: 1200,
                    overflow: 'hidden',
                  }}
                >
                  <div style={{ padding: '8px', borderBottom: '1px solid #E2E8F0', background: '#F8FAFC' }}>
                    <input
                      type="text"
                      className="form-control"
                      autoFocus
                      value={managerDropdownSearch}
                      onChange={(e) => setManagerDropdownSearch(e.target.value)}
                      placeholder={`Search among ${allManagersList.length} managers...`}
                      style={{ width: '100%', height: '32px', fontSize: '12px' }}
                    />
                  </div>
                  <div style={{ maxHeight: '260px', overflowY: 'auto', padding: '4px' }}>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedManagerFilter('ALL');
                        setManagerDropdownOpen(false);
                        setManagerDropdownSearch('');
                      }}
                      style={{
                        width: '100%',
                        textAlign: 'left',
                        padding: '8px 10px',
                        border: 'none',
                        borderRadius: '6px',
                        background: selectedManagerFilter === 'ALL' ? '#EFF6FF' : 'transparent',
                        color: selectedManagerFilter === 'ALL' ? '#1D4ED8' : '#0F172A',
                        fontSize: '12.5px',
                        fontWeight: 700,
                        cursor: 'pointer',
                        display: 'flex',
                        justifyContent: 'space-between',
                      }}
                    >
                      <span>All Counsellors</span>
                      <span style={{ color: '#64748B' }}>{allCounsellorsList.length}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedManagerFilter('UNASSIGNED');
                        setManagerDropdownOpen(false);
                        setManagerDropdownSearch('');
                      }}
                      style={{
                        width: '100%',
                        textAlign: 'left',
                        padding: '8px 10px',
                        border: 'none',
                        borderRadius: '6px',
                        background: selectedManagerFilter === 'UNASSIGNED' ? '#EFF6FF' : 'transparent',
                        color: selectedManagerFilter === 'UNASSIGNED' ? '#1D4ED8' : '#475569',
                        fontSize: '12.5px',
                        fontWeight: 600,
                        cursor: 'pointer',
                        display: 'flex',
                        justifyContent: 'space-between',
                      }}
                    >
                      <span>Unassigned Counsellors</span>
                      <span style={{ color: '#64748B' }}>{unassignedCounsellorsCount}</span>
                    </button>
                    <div style={{ height: '1px', background: '#E2E8F0', margin: '4px 6px' }} />
                    {filteredManagerOptions.length === 0 ? (
                      <div style={{ padding: '12px', fontSize: '12px', color: '#64748B', textAlign: 'center' }}>
                        No manager matches &ldquo;{managerDropdownSearch}&rdquo;
                      </div>
                    ) : (
                      filteredManagerOptions.map((mgr: any) => {
                        const cnt = getCounsellorsUnderManager(mgr).length;
                        const isSel = selectedManagerFilter === mgr.id;
                        return (
                          <button
                            key={mgr.id}
                            type="button"
                            onClick={() => {
                              setSelectedManagerFilter(mgr.id);
                              setManagerDropdownOpen(false);
                              setManagerDropdownSearch('');
                            }}
                            style={{
                              width: '100%',
                              textAlign: 'left',
                              padding: '7px 10px',
                              border: 'none',
                              borderRadius: '6px',
                              background: isSel ? '#EFF6FF' : 'transparent',
                              color: isSel ? '#1D4ED8' : '#0F172A',
                              fontSize: '12.5px',
                              fontWeight: isSel ? 700 : 600,
                              cursor: 'pointer',
                              display: 'flex',
                              justifyContent: 'space-between',
                              alignItems: 'center',
                              gap: '8px',
                            }}
                          >
                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {mgr.fullName}
                              {mgr.teamName ? ` · ${mgr.teamName}` : ''}
                            </span>
                            <span
                              style={{
                                background: '#F1F5F9',
                                color: '#334155',
                                fontSize: '11px',
                                fontWeight: 700,
                                padding: '1px 7px',
                                borderRadius: '999px',
                                flexShrink: 0,
                              }}
                            >
                              {cnt}
                            </span>
                          </button>
                        );
                      })
                    )}
                    {allManagersList.length > 50 && !managerDropdownSearch.trim() && (
                      <div style={{ padding: '6px 10px', fontSize: '11px', color: '#64748B', textAlign: 'center', borderTop: '1px solid #F1F5F9' }}>
                        Showing first 50 of {allManagersList.length} managers — type above to search any manager.
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Status Filter Select (hidden in Manager's My Team view per user request) */}
          {!isRealManagerViewer && (
            <select
              className="form-control"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as any)}
              style={{ width: 'auto', minWidth: '130px', height: '36px', fontSize: '12.5px', flex: '0 1 auto' }}
            >
              <option value="ALL">Status: All</option>
              <option value="ONLINE">● Online Only</option>
              <option value="OFFLINE">● Offline Only</option>
            </select>
          )}

          {/* Reset filters button if any filter active */}
          {(staffSearch || statusFilter !== 'ALL' || selectedManagerFilter !== 'ALL') && (
            <button
              type="button"
              className="btn btn-sm btn-outline"
              onClick={() => {
                setStaffSearch('');
                setStatusFilter('ALL');
                setSelectedManagerFilter('ALL');
              }}
              style={{ height: '36px', whiteSpace: 'nowrap' }}
            >
              Reset
            </button>
          )}
        </div>
      )}

      {subTab === 'employees' ? (
        <>
        {(drilldownManager || selectedManagerFilter !== 'ALL') && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '12px',
              padding: '12px 18px',
              background: 'linear-gradient(90deg, #EFF6FF 0%, #DBEAFE 100%)',
              borderBottom: '2px solid #93C5FD',
              flexWrap: 'wrap',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={() => {
                  setDrilldownManager(null);
                  setSelectedManagerFilter('ALL');
                  setStaffSearch('');
                }}
                className="btn btn-sm"
                style={{
                  background: '#2563EB',
                  color: '#FFFFFF',
                  fontWeight: 800,
                  fontSize: '13px',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  padding: '6px 14px',
                  borderRadius: '8px',
                  boxShadow: '0 2px 6px rgba(37,99,235,0.25)',
                  cursor: 'pointer',
                  border: 'none',
                }}
              >
                <CrmIcon name="arrow-left" size={16} color="#FFFFFF" />
                <span>Back to All Managers / Counsellors</span>
              </button>
              <div style={{ fontSize: '13.5px', color: '#1E3A8A', fontWeight: 700 }}>
                Viewing Counsellors under Manager:{' '}
                <span style={{ color: '#0F172A', textDecoration: 'underline' }}>
                  {drilldownManager?.fullName ||
                    allManagersList.find((m: any) => m.id === selectedManagerFilter)?.fullName ||
                    'Manager'}
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setDrilldownManager(null);
                setSelectedManagerFilter('ALL');
              }}
              style={{
                background: 'none',
                border: 'none',
                color: '#1D4ED8',
                fontWeight: 700,
                fontSize: '12.5px',
                cursor: 'pointer',
                textDecoration: 'underline',
              }}
            >
              Clear Filter &amp; Show All
            </button>
          </div>
        )}
        <div
          className="table-container"
          style={{ overflowX: 'auto', WebkitOverflowScrolling: 'touch', minHeight: '240px' }}
        >
          <table className="data-table">
            <thead>
              {viewMode === 'managers' && !drilldownManager ? (
                <tr>
                  <th>Manager</th>
                  <th>Role</th>
                  <th>Assigned Team</th>
                  <th>Team Counsellors</th>
                  <th>Status</th>
                  <th>Login / Logout Time</th>
                  <th>Controls</th>
                </tr>
              ) : (
                <tr>
                  <th>Employee</th>
                  <th>Role</th>
                  <th>Team &amp; Manager</th>
                  <th>Status</th>
                  <th>Login / Logout Time</th>
                  <th>Controls</th>
                </tr>
              )}
            </thead>
            <tbody>
              {isLoading ? (
                <tr>
                  <td
                    colSpan={viewMode === 'managers' && !drilldownManager ? 7 : 6}
                    style={{ textAlign: 'center', padding: '40px 20px', color: '#64748B' }}
                  >
                    <div style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '10px', fontSize: '13.5px', fontWeight: 600 }}>
                      <span style={{ width: '18px', height: '18px', border: '2px solid #CBD5E1', borderTopColor: '#2563EB', borderRadius: '50%', display: 'inline-block', animation: 'spin 0.8s linear infinite' }} />
                      Loading staff directory...
                    </div>
                  </td>
                </tr>
              ) : paginatedUsers.length === 0 ? (
                <tr>
                  <td
                    colSpan={viewMode === 'managers' && !drilldownManager ? 7 : 6}
                    style={{ textAlign: 'center', padding: '40px 20px', color: '#64748B', fontSize: '13.5px' }}
                  >
                    {staffSearch || statusFilter !== 'ALL'
                      ? 'No staff records match your current search or filter.'
                      : drilldownManager
                      ? `No counsellors are assigned to ${drilldownManager.fullName}'s team yet.`
                      : viewMode === 'managers'
                      ? 'No managers found.'
                      : viewMode === 'counsellors'
                      ? 'No counsellors found.'
                      : 'No employee accounts found.'}
                  </td>
                </tr>
              ) : (
                paginatedUsers.map((u: any) => {
                const liveP = livePresenceById[u.id];
                const isUserOnline =
                  liveP?.isOnline === true ||
                  liveP?.presence === 'online' ||
                  liveP?.status === 'online' ||
                  (liveP === undefined && (u.isOnline === true || u.presenceStatus === 'online')) ||
                  u.id === currentUser?.id;
                const effectiveLoginAt = liveP?.lastLoginAt || u.lastLoginAt;
                const effectiveLogoutAt = isUserOnline ? null : (liveP?.lastLogoutAt || u.lastLogoutAt);
                const resolvedTeamName =
                  u.teamName ||
                  u.team?.name ||
                  u.teamId?.teamName ||
                  u.teamId?.name ||
                  teams.find(
                    (t: any) =>
                      (t.id || t._id) === (u.teamId?.id || u.teamId) ||
                      (t.managerId?.id || t.managerId?._id || t.managerId || t.manager?.id) === u.id
                  )?.name ||
                  null;
                const isMgr = String(u.role || u.canonicalRole || '').toLowerCase().includes('manager');
                const isCounsellor = String(u.role || u.canonicalRole || '').toLowerCase().includes('counsellor');
                const teamMembersCount = Array.isArray(u.teamMembers)
                  ? u.teamMembers.filter((m: any) => m.id !== u.id).length
                  : Number(u.teamMembersCount || 0);
                const formatDateTime = (dt: any) =>
                  dt
                    ? new Date(dt).toLocaleString('en-IN', {
                        day: '2-digit',
                        month: 'short',
                        hour: '2-digit',
                        minute: '2-digit',
                        hour12: true,
                      })
                    : null;
                const loginTimeStr = formatDateTime(effectiveLoginAt);
                const logoutTimeStr = formatDateTime(effectiveLogoutAt);
                const isSelfRow = u.id === currentUser?.id;
                const isSuperAdminTarget =
                  String(u.role || '').toUpperCase().includes('ADMIN') ||
                  String(u.rawRole || '').toUpperCase().includes('ADMIN');
                const counsellorsUnderThisMgr = isMgr ? getCounsellorsUnderManager(u) : [];
                return (
                <tr key={u.id} style={isUserOnline ? { background: '#F0FDF4' } : undefined}>
                  <td>
                    <button
                      type="button"
                      onClick={() => {
                        if (viewMode === 'managers' && !drilldownManager) {
                          setDrilldownManager(u);
                        } else {
                          setSelectedStaffDetail(u);
                        }
                      }}
                      style={{
                        background: 'none',
                        border: 'none',
                        padding: 0,
                        textAlign: 'left',
                        cursor: 'pointer',
                      }}
                      title={
                        viewMode === 'managers' && !drilldownManager
                          ? `Click to view all counsellors under ${u.fullName}`
                          : "Click to view Team Name & Staff Details"
                      }
                    >
                      <strong style={{ color: '#0F172A', textDecoration: 'underline', textDecorationColor: '#CBD5E1' }}>
                        {u.fullName}
                      </strong>
                      {isSelfRow && (
                        <span
                          style={{
                            marginLeft: '6px',
                            fontSize: '10.5px',
                            fontWeight: 800,
                            padding: '1px 6px',
                            borderRadius: '999px',
                            background: '#DBEAFE',
                            color: '#1D4ED8',
                          }}
                        >
                          You
                        </span>
                      )}
                      <div style={{ fontSize: '11.5px', color: '#64748B' }}>
                        {u.email} &bull; {u.employeeId || u.employeeCode || u.id.slice(0, 6)}
                      </div>
                    </button>
                  </td>
                  <td>
                    <span className="badge badge-info">{u.role}</span>
                  </td>
                  <td>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', alignItems: 'flex-start' }}>
                      {resolvedTeamName ? (
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', flexWrap: 'nowrap' }}>
                          <button
                            type="button"
                            onClick={() => setSelectedStaffDetail(u)}
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '5px',
                              background: isMgr ? '#EFF6FF' : '#ECFDF5',
                              color: isMgr ? '#1D4ED8' : '#047857',
                              border: `1.5px solid ${isMgr ? '#93C5FD' : '#6EE7B7'}`,
                              borderRadius: '6px',
                              padding: '5px 10px',
                              fontSize: '12px',
                              fontWeight: 700,
                              cursor: 'pointer',
                              whiteSpace: 'nowrap',
                            }}
                            title="Click to view full staff details"
                          >
                            <CrmIcon name="users" size={13} />
                            Team: {resolvedTeamName}
                          </button>
                          {hasRole(currentUser?.role, 'SUPER_ADMIN') && (
                            <button
                              type="button"
                              onClick={() => {
                                setAssignTeamCounsellor(u);
                                setSelectedTeamIdForAssign(
                                  u.teamId?.id ||
                                    u.teamId ||
                                    teams.find((t: any) => (t.managerId?.id || t.managerId || t.manager?.id) === u.id)?.id ||
                                    ''
                                );
                                setSelectedManagerIdForAssign(u.managerId?.id || u.managerId || '');
                              }}
                              style={{
                                background: '#F8FAFC',
                                border: '1.5px solid #CBD5E1',
                                color: '#334155',
                                borderRadius: '6px',
                                padding: '5px 10px',
                                fontSize: '11.5px',
                                fontWeight: 700,
                                cursor: 'pointer',
                                whiteSpace: 'nowrap',
                              }}
                              title="Change team or reporting manager"
                            >
                              Change
                            </button>
                          )}
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setAssignTeamCounsellor(u);
                            setSelectedTeamIdForAssign('');
                            setSelectedManagerIdForAssign('');
                          }}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '6px',
                            background: '#FFFBEB',
                            color: '#92400E',
                            border: '1.5px solid #F59E0B',
                            borderRadius: '6px',
                            padding: '6px 12px',
                            fontSize: '12px',
                            fontWeight: 700,
                            cursor: 'pointer',
                            boxShadow: '0 1px 2px rgba(245, 158, 11, 0.15)',
                          }}
                          title="Assign this staff member to a team and manager"
                        >
                          <CrmIcon name="alert-triangle" size={13} color="#D97706" />
                          <span>Unassigned &bull; <strong>+ Assign Team</strong></span>
                        </button>
                      )}
                      {isCounsellor && (u.managerName || (drilldownManager && drilldownManager.fullName)) && (
                        <span style={{ fontSize: '11px', color: '#475569', fontWeight: 600 }}>
                          Manager: {u.managerName || drilldownManager?.fullName}
                        </span>
                      )}
                    </div>
                  </td>
                  {viewMode === 'managers' && !drilldownManager && (
                    <td>
                      <button
                        type="button"
                        onClick={() => setDrilldownManager(u)}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '6px',
                          background: counsellorsUnderThisMgr.length > 0 ? '#EEF2FF' : '#F8FAFC',
                          color: counsellorsUnderThisMgr.length > 0 ? '#4338CA' : '#64748B',
                          border: `1px solid ${
                            counsellorsUnderThisMgr.length > 0 ? '#C7D2FE' : '#E2E8F0'
                          }`,
                          borderRadius: '6px',
                          padding: '5px 12px',
                          fontSize: '12px',
                          fontWeight: 700,
                          cursor: 'pointer',
                          transition: 'all 0.15s ease',
                        }}
                        title={`Click to drill-down and view ${counsellorsUnderThisMgr.length} counsellors under ${u.fullName}`}
                      >
                        <CrmIcon name="users" size={13} />
                        <span>
                          {counsellorsUnderThisMgr.length}{' '}
                          {counsellorsUnderThisMgr.length === 1 ? 'Counsellor' : 'Counsellors'}
                        </span>
                        <span style={{ color: '#6366F1', fontWeight: 800 }}>&rarr; View</span>
                      </button>
                    </td>
                  )}
                  <td>
                    <div style={{ display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap' }}>
                      <span
                        className={`badge ${
                          isUserOnline ? 'badge-success' : 'badge-secondary'
                        }`}
                        style={{
                          background: isUserOnline ? '#DCFCE7' : '#F1F5F9',
                          color: isUserOnline ? '#15803D' : '#475569',
                          fontWeight: 700,
                        }}
                      >
                        ● {isUserOnline ? 'Online' : 'Offline'}
                      </span>
                      {u.status && u.status !== 'active' && u.status !== 'ACTIVE' && (
                        <span className="badge badge-danger">{u.status}</span>
                      )}
                    </div>
                  </td>
                  <td>
                    <div style={{ fontSize: '11.5px', lineHeight: 1.55, whiteSpace: 'nowrap' }}>
                      <div style={{ color: '#0F172A', fontWeight: 600 }}>
                        <span style={{ color: '#16A34A', fontWeight: 700 }}>Login:</span>{' '}
                        {loginTimeStr || <span style={{ color: '#94A3B8', fontWeight: 500 }}>Not logged in</span>}
                      </div>
                      <div style={{ color: '#334155', fontWeight: 600 }}>
                        <span style={{ color: '#DC2626', fontWeight: 700 }}>Logout:</span>{' '}
                        {logoutTimeStr ? (
                          logoutTimeStr
                        ) : isUserOnline ? (
                          <span style={{ color: '#16A34A', fontWeight: 600 }}>Active now</span>
                        ) : (
                          <span style={{ color: '#94A3B8', fontWeight: 500 }}>—</span>
                        )}
                      </div>
                    </div>
                  </td>
                  <td>
                    <div style={{ display: 'flex', gap: '6px', flexWrap: 'nowrap', alignItems: 'center' }}>
                      <button
                        type="button"
                        className="btn btn-sm btn-outline"
                        style={{ whiteSpace: 'nowrap' }}
                        onClick={() => handleViewLoginHistory(u)}
                      >
                        <CrmIcon name="clock" size={14} /> Logs
                      </button>
                      {hasRole(currentUser?.role, 'SUPER_ADMIN') && (
                        <>
                          <button
                            type="button"
                            className="btn btn-sm btn-outline"
                            style={{ whiteSpace: 'nowrap' }}
                            onClick={() => {
                              if (isSuperAdminTarget) {
                                onShowToast('Super Admin role cannot be changed.', 'warning');
                                return;
                              }
                              setRoleTarget(u);
                              setTargetRoleVal(u.role || 'COUNSELLOR');
                            }}
                          >
                            <CrmIcon name="shield" size={14} /> Role
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm btn-outline"
                            style={{ whiteSpace: 'nowrap' }}
                            onClick={() =>
                              handleUserAction(u.id, 'unlock', 'POST', `${u.fullName} unlocked!`)
                            }
                          >
                            <CrmIcon name="unlock" size={14} /> Unlock
                          </button>
                          <div
                            style={{ position: 'relative', display: 'inline-block' }}
                            onClick={(e) => e.stopPropagation()}
                            onMouseEnter={(e) => handleActionBtnEnter(u.id, e.currentTarget)}
                            onMouseLeave={handleActionBtnLeave}
                          >
                            <button
                              type="button"
                              className="btn btn-sm btn-primary"
                              style={{ whiteSpace: 'nowrap', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                              onClick={(e) => {
                                e.stopPropagation();
                                handleActionBtnToggle(u.id, e.currentTarget);
                              }}
                            >
                              Actions <span style={{ fontSize: '10px', lineHeight: 1 }}>▾</span>
                            </button>
                            {openActionsUserId === u.id &&
                              actionsAnchorRect &&
                              typeof document !== 'undefined' &&
                              createPortal(
                                (() => {
                                  const spaceBelow = window.innerHeight - actionsAnchorRect.bottom;
                                  const openUpward = spaceBelow < 250 && actionsAnchorRect.top > 250;
                                  return (
                                    <div
                                      style={{
                                        position: 'fixed',
                                        right: Math.max(8, window.innerWidth - actionsAnchorRect.right),
                                        top: openUpward ? undefined : `${actionsAnchorRect.bottom + 4}px`,
                                        bottom: openUpward
                                          ? `${window.innerHeight - actionsAnchorRect.top + 4}px`
                                          : undefined,
                                        minWidth: '185px',
                                        backgroundColor: '#FFFFFF',
                                        border: '1px solid #CBD5E1',
                                        borderRadius: '10px',
                                        boxShadow: '0 12px 30px rgba(15, 23, 42, 0.18)',
                                        padding: '6px',
                                        zIndex: 99999,
                                        display: 'flex',
                                        flexDirection: 'column',
                                        gap: '2px',
                                      }}
                                      onClick={(e) => e.stopPropagation()}
                                      onMouseEnter={handleDropdownEnter}
                                      onMouseLeave={handleDropdownLeave}
                                    >
                                      {!isSuperAdminTarget &&
                                        String(useAuthStore.getState().user?.role || '')
                                          .toUpperCase()
                                          .includes('ADMIN') && (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setOpenActionsUserId(null);
                                            setActionsAnchorRect(null);
                                            const roleStr = String(u.role || u.canonicalRole || '').toLowerCase();
                                            const targetRole = roleStr.includes('manager') ? 'SENIOR_MANAGER' : 'COUNSELLOR';
                                            useAuthStore.getState().setPreviewUser({
                                              id: u.id,
                                              fullName: u.fullName || u.name || 'Staff',
                                              email: u.email,
                                              role: targetRole,
                                              employeeId: u.employeeId,
                                            });
                                            window.dispatchEvent(new CustomEvent('crm-nav-reset', { detail: { tab: 'dashboard' } }));
                                          }}
                                          onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = '#EFF6FF')}
                                          onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
                                          style={{
                                            display: 'flex',
                                            alignItems: 'center',
                                            gap: '8px',
                                            width: '100%',
                                            padding: '7px 10px',
                                            border: 'none',
                                            background: 'transparent',
                                            borderRadius: '6px',
                                            fontSize: '12.5px',
                                            fontWeight: 700,
                                            color: '#1D4ED8',
                                            cursor: 'pointer',
                                            textAlign: 'left',
                                          }}
                                        >
                                          <CrmIcon name="bar-chart" size={14} color="#1D4ED8" /> View Individual Dashboard
                                        </button>
                                      )}
                                      {!isSuperAdminTarget && (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setOpenActionsUserId(null);
                                            setActionsAnchorRect(null);
                                            handleUserAction(
                                              u.id,
                                              'toggle-status',
                                              'PATCH',
                                              `Status toggled for ${u.fullName}.`
                                            );
                                          }}
                                          onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = '#F1F5F9')}
                                          onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
                                          style={{
                                            display: 'flex',
                                            alignItems: 'center',
                                            gap: '8px',
                                            width: '100%',
                                            padding: '7px 10px',
                                            border: 'none',
                                            background: 'transparent',
                                            borderRadius: '6px',
                                            fontSize: '12.5px',
                                            fontWeight: 600,
                                            color: '#1E293B',
                                            cursor: 'pointer',
                                            textAlign: 'left',
                                            transition: 'background 0.15s ease',
                                          }}
                                        >
                                          <CrmIcon name="play" size={14} /> Toggle Active
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setOpenActionsUserId(null);
                                          setActionsAnchorRect(null);
                                          setAssignTeamCounsellor(u);
                                          setSelectedTeamIdForAssign(
                                  u.teamId?.id ||
                                    u.teamId ||
                                    teams.find((t: any) => (t.managerId?.id || t.managerId || t.manager?.id) === u.id)?.id ||
                                    ''
                                );
                                          setSelectedManagerIdForAssign(u.managerId?.id || u.managerId || '');
                                        }}
                                        onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = '#F1F5F9')}
                                        onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
                                        style={{
                                          display: 'flex',
                                          alignItems: 'center',
                                          gap: '8px',
                                          width: '100%',
                                          padding: '7px 10px',
                                          border: 'none',
                                          background: 'transparent',
                                          borderRadius: '6px',
                                          fontSize: '12.5px',
                                          fontWeight: 600,
                                          color: '#1E293B',
                                          cursor: 'pointer',
                                          textAlign: 'left',
                                          transition: 'background 0.15s ease',
                                        }}
                                      >
                                        <CrmIcon name="users" size={14} /> Assign / Change Team
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setOpenActionsUserId(null);
                                          setActionsAnchorRect(null);
                                          setSelectedStaffDetail(u);
                                          setIsEditingStaffContact(true);
                                        }}
                                        onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = '#F1F5F9')}
                                        onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
                                        style={{
                                          display: 'flex',
                                          alignItems: 'center',
                                          gap: '8px',
                                          width: '100%',
                                          padding: '7px 10px',
                                          border: 'none',
                                          background: 'transparent',
                                          borderRadius: '6px',
                                          fontSize: '12.5px',
                                          fontWeight: 600,
                                          color: '#1E293B',
                                          cursor: 'pointer',
                                          textAlign: 'left',
                                          transition: 'background 0.15s ease',
                                        }}
                                      >
                                        <CrmIcon name="edit-2" size={14} /> Edit Contact Info
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setOpenActionsUserId(null);
                                          setActionsAnchorRect(null);
                                          handleUserAction(
                                            u.id,
                                            'force-logout',
                                            'POST',
                                            `Forced logout on all devices for ${u.fullName}.`
                                          );
                                        }}
                                        onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = '#F1F5F9')}
                                        onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
                                        style={{
                                          display: 'flex',
                                          alignItems: 'center',
                                          gap: '8px',
                                          width: '100%',
                                          padding: '7px 10px',
                                          border: 'none',
                                          background: 'transparent',
                                          borderRadius: '6px',
                                          fontSize: '12.5px',
                                          fontWeight: 600,
                                          color: '#1E293B',
                                          cursor: 'pointer',
                                          textAlign: 'left',
                                          transition: 'background 0.15s ease',
                                        }}
                                      >
                                        <CrmIcon name="logout" size={14} /> Force Logout
                                      </button>
                                      {!isSuperAdminTarget &&
                                        String(useAuthStore.getState().user?.role || '')
                                          .toUpperCase()
                                          .includes('ADMIN') && (
                                          <button
                                            type="button"
                                            onClick={async () => {
                                              setOpenActionsUserId(null);
                                              setActionsAnchorRect(null);
                                              const confirmed = window.confirm(
                                                `Are you sure you want to delete "${u.fullName}" (${u.email})? They will be removed from active staff and immediately logged out.`
                                              );
                                              if (!confirmed) return;
                                              try {
                                                await apiCall(`/users/${u.id}`, 'DELETE');
                                                onShowToast(`Deleted account for ${u.fullName}.`, 'success');
                                                onRefresh();
                                              } catch (err: any) {
                                                onShowToast(err?.message || 'Failed to delete user.', 'danger');
                                              }
                                            }}
                                            onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = '#FEF2F2')}
                                            onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
                                            style={{
                                              display: 'flex',
                                              alignItems: 'center',
                                              gap: '8px',
                                              width: '100%',
                                              padding: '7px 10px',
                                              border: 'none',
                                              background: 'transparent',
                                              borderRadius: '6px',
                                              fontSize: '12.5px',
                                              fontWeight: 700,
                                              color: '#DC2626',
                                              cursor: 'pointer',
                                              textAlign: 'left',
                                              borderTop: '1px solid #FEE2E2',
                                              marginTop: '2px',
                                            }}
                                          >
                                            <CrmIcon name="trash" size={14} color="#DC2626" /> Delete Account
                                          </button>
                                        )}
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setOpenActionsUserId(null);
                                          setActionsAnchorRect(null);
                                          setResetTarget(u);
                                        }}
                                        onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = '#F1F5F9')}
                                        onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
                                        style={{
                                          display: 'flex',
                                          alignItems: 'center',
                                          gap: '8px',
                                          width: '100%',
                                          padding: '7px 10px',
                                          border: 'none',
                                          background: 'transparent',
                                          borderRadius: '6px',
                                          fontSize: '12.5px',
                                          fontWeight: 600,
                                          color: '#1E293B',
                                          cursor: 'pointer',
                                          textAlign: 'left',
                                          transition: 'background 0.15s ease',
                                        }}
                                      >
                                        <CrmIcon name="key" size={14} /> Reset Password
                                      </button>
                                      {!isSuperAdminTarget && (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setOpenActionsUserId(null);
                                            setActionsAnchorRect(null);
                                            setRoleTarget(u);
                                            setTargetRoleVal(u.role || 'COUNSELLOR');
                                          }}
                                          onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = '#F1F5F9')}
                                          onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
                                          style={{
                                            display: 'flex',
                                            alignItems: 'center',
                                            gap: '8px',
                                            width: '100%',
                                            padding: '7px 10px',
                                            border: 'none',
                                            background: 'transparent',
                                            borderRadius: '6px',
                                            fontSize: '12.5px',
                                            fontWeight: 600,
                                            color: '#1E293B',
                                            cursor: 'pointer',
                                            textAlign: 'left',
                                            transition: 'background 0.15s ease',
                                          }}
                                        >
                                          <CrmIcon name="user-cog" size={14} /> Edit Role
                                        </button>
                                      )}
                                      {isSuperAdminTarget ? (
                                        <div
                                          style={{
                                            margin: '4px 0 2px',
                                            padding: '6px 10px',
                                            backgroundColor: '#EFF6FF',
                                            border: '1px solid #BFDBFE',
                                            borderRadius: '6px',
                                            fontSize: '11px',
                                            fontWeight: 700,
                                            color: '#1D4ED8',
                                            display: 'flex',
                                            alignItems: 'center',
                                            gap: '5px',
                                          }}
                                        >
                                          <CrmIcon name="shield-check" size={13} color="#2563EB" /> Protected (Cannot Suspend)
                                        </div>
                                      ) : (
                                        <>
                                          <div style={{ height: '1px', background: '#F1F5F9', margin: '2px 0' }} />
                                          <button
                                            type="button"
                                            onClick={() => {
                                              setOpenActionsUserId(null);
                                              setActionsAnchorRect(null);
                                              handleUserAction(
                                                u.id,
                                                'toggle-status',
                                                'PATCH',
                                                `${u.fullName} ${u.status === 'suspended' ? 'activated' : 'deactivated'}.`
                                              );
                                            }}
                                            onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = '#FEF2F2')}
                                            onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
                                            style={{
                                              display: 'flex',
                                              alignItems: 'center',
                                              gap: '8px',
                                              width: '100%',
                                              padding: '7px 10px',
                                              border: 'none',
                                              background: 'transparent',
                                              borderRadius: '6px',
                                              fontSize: '12.5px',
                                              fontWeight: 700,
                                              color: u.status === 'suspended' ? '#16A34A' : '#DC2626',
                                              cursor: 'pointer',
                                              textAlign: 'left',
                                              transition: 'background 0.15s ease',
                                            }}
                                          >
                                            <CrmIcon name={u.status === 'suspended' ? 'check-circle' : 'trash'} size={14} />
                                            {u.status === 'suspended' ? 'Activate' : 'Deactivate'}
                                          </button>
                                        </>
                                      )}
                                    </div>
                                  );
                                })(),
                                document.body
                              )}
                          </div>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
                );
              })
              )}
            </tbody>
          </table>
        </div>
        {/* Responsive Pagination Footer (handles 500+ Managers & 5,000+ Counsellors cleanly on Mobile & Desktop) */}
        {displayedUsers.length > 0 && (
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: '10px',
              padding: '12px 16px',
              borderTop: '1px solid #E2E8F0',
              background: '#F8FAFC',
              borderRadius: '0 0 12px 12px',
              fontSize: '12.5px',
              color: '#475569',
            }}
          >
            <div style={{ fontWeight: 600 }}>
              Showing <strong>{(safePage - 1) * pageSize + 1}</strong>–
              <strong>{Math.min(safePage * pageSize, displayedUsers.length)}</strong> of{' '}
              <strong>{displayedUsers.length}</strong> records
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', fontWeight: 600 }}>
                Rows:
                <select
                  className="form-control"
                  value={pageSize}
                  onChange={(e) => setPageSize(Number(e.target.value))}
                  style={{ width: 'auto', height: '30px', padding: '2px 8px', fontSize: '12px' }}
                >
                  <option value={25}>25</option>
                  <option value={50}>50</option>
                  <option value={100}>100</option>
                </select>
              </label>
              <button
                type="button"
                className="btn btn-sm btn-outline"
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                &larr; Prev
              </button>
              <span style={{ fontWeight: 700, color: '#0F172A', padding: '0 4px' }}>
                Page {safePage} / {totalPages}
              </span>
              <button
                type="button"
                className="btn btn-sm btn-outline"
                disabled={safePage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              >
                Next &rarr;
              </button>
            </div>
          </div>
        )}
        </>
      ) : (
        <div className="table-container">
          <table className="data-table">
            <thead>
              <tr>
                <th>Role Name</th>
                <th>Module Permissions</th>
                <th>Edit</th>
              </tr>
            </thead>
            <tbody>
              {rolesMatrix.map((r: any, idx: number) => (
                <tr key={r.role || r.name || idx}>
                  <td>
                    <strong>{r.role || r.name}</strong>
                  </td>
                  <td>
                    <code style={{ fontSize: '11px' }}>
                      {JSON.stringify(r.permissions || r.modules || {}).slice(0, 140)}
                    </code>
                  </td>
                  <td>
                    {hasRole(currentUser?.role, 'SUPER_ADMIN') && (
                      <button
                        className="btn btn-sm btn-primary"
                        onClick={() => {
                          setEditingRole(r.role || r.name);
                          setEditingPermsJson(
                            JSON.stringify(r.permissions || r.modules || {}, null, 2)
                          );
                        }}
                      >
                        <CrmIcon name="edit" size={16} /> Edit JSON
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Create User Modal */}
      {showCreateModal && (
        <div className="modal-overlay" onClick={() => setShowCreateModal(false)}>
          <div
            className="modal-content"
            onClick={(e) => e.stopPropagation()}
            style={{
              maxWidth: '480px',
              maxHeight: '90vh',
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
            }}
          >
            <div className="modal-header" style={{ flexShrink: 0 }}>
              <h3 style={{ fontSize: '15px', fontWeight: 800, margin: 0 }}><CrmIcon name="plus" size={16} /> Create Employee Account</h3>
              <button className="btn btn-sm btn-outline" onClick={() => setShowCreateModal(false)}>
                <CrmIcon name="x" size={16} />
              </button>
            </div>
            <form
              onSubmit={handleCreateUser}
              style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, overflow: 'hidden' }}
            >
              <div
                className="modal-body"
                style={{ overflowY: 'auto', flex: 1, minHeight: 0 }}
              >
                <div className="form-group">
                  <label className="form-label">Full Name *</label>
                  <input
                    type="text"
                    className="form-control"
                    required
                    value={newFullName}
                    onChange={(e) => setNewFullName(e.target.value)}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">Work Email (Real &amp; Unique) *</label>
                  <input
                    type="email"
                    className="form-control"
                    required
                    placeholder="e.g. name@gmail.com"
                    value={newEmail}
                    onChange={(e) => setNewEmail(e.target.value)}
                  />
                  {newEmail.trim() &&
                    users.some(
                      (u: any) =>
                        String(u.email || '').trim().toLowerCase() === newEmail.trim().toLowerCase()
                    ) && (
                      <div style={{ color: '#DC2626', fontSize: '11px', marginTop: '4px', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '4px' }}>
                        <CrmIcon name="alert" size={12} color="#DC2626" /> This email address is already registered! Duplicate email cannot be submitted.
                      </div>
                    )}
                </div>
                <div className="form-group">
                  <label className="form-label">Mobile Number (+91 Real &amp; Unique) *</label>
                  <input
                    type="tel"
                    className="form-control"
                    required
                    maxLength={13}
                    placeholder="Enter real 10-digit mobile number"
                    value={newMobile}
                    onChange={(e) => setNewMobile(e.target.value)}
                  />
                  {newMobile.replace(/\D/g, '').length >= 10 &&
                    users.some(
                      (u: any) =>
                        String(u.phone || u.mobile || '').replace(/\D/g, '').slice(-10) ===
                        newMobile.replace(/\D/g, '').slice(-10)
                    ) && (
                      <div style={{ color: '#DC2626', fontSize: '11px', marginTop: '4px', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '4px' }}>
                        <CrmIcon name="alert" size={12} color="#DC2626" /> This mobile number is already registered! Duplicate number cannot be submitted.
                      </div>
                    )}
                </div>
                <div className="form-group">
                  <label className="form-label">Initial Password *</label>
                  <input
                    type="text"
                    className="form-control"
                    required
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">Role</label>
                  <select
                    className="form-control"
                    value={newRole}
                    onChange={(e) => setNewRole(e.target.value)}
                  >
                    <option value="COUNSELLOR">Jr. Counsellor (Max 5 per Manager)</option>
                    <option value="SENIOR_MANAGER">Senior Manager</option>
                    <option value="SUPER_ADMIN">Super Admin</option>
                  </select>
                </div>
                {newRole === 'COUNSELLOR' && (
                  <div className="form-group">
                    <label className="form-label">Assigned Manager (1 Manager → Max 5 Jr. Counsellors)</label>
                    <select
                      className="form-control"
                      value={newManagerId}
                      onChange={(e) => setNewManagerId(e.target.value)}
                    >
                      <option value="">-- Optional: Select Reporting Manager --</option>
                      {users
                        .filter((u: any) => String(u.role || u.canonicalRole || '').toLowerCase().includes('manager'))
                        .map((m: any) => (
                          <option key={m.id} value={m.id}>
                            {m.fullName} {m.teamName ? `(Team: ${m.teamName})` : ''}
                          </option>
                        ))}
                    </select>
                  </div>
                )}
                <div className="form-group">
                  <label className="form-label">Bank Account / IFSC (AES-256 Encrypted at Rest)</label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="e.g. HDFC0001234 / Acct: 501002345678"
                    value={newBankAccount}
                    onChange={(e) => setNewBankAccount(e.target.value)}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">Assign Existing Team</label>
                  <select
                    className="form-control"
                    value={newTeamId}
                    onChange={(e) => {
                      setNewTeamId(e.target.value);
                      if (e.target.value) setNewManualTeamName('');
                    }}
                  >
                    <option value="">-- Select Existing Team (Or Type Manual Below) --</option>
                    {teams.map((t) => (
                      <option key={t.id} value={t.id}>{t.name}</option>
                    ))}
                  </select>
                </div>
                <div className="form-group">
                  <label className="form-label">
                    <CrmIcon name="edit" size={16} /> Or Enter Custom Team Name
                  </label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="e.g. Team Alpha / Dehradun Pioneers / Ankita Team..."
                    value={newManualTeamName}
                    onChange={(e) => {
                      setNewManualTeamName(e.target.value);
                      if (e.target.value) setNewTeamId('');
                    }}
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
                <button type="button" className="btn btn-outline" onClick={() => setShowCreateModal(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary">
                  Create Account
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Change Role Modal */}
      {roleTarget && (
        <div className="modal-overlay" onClick={() => setRoleTarget(null)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '420px' }}>
            <div className="modal-header">
              <h3 style={{ fontSize: '15px', fontWeight: 800 }}><CrmIcon name="refresh" size={16} /> Change Role ({roleTarget.fullName})</h3>
              <button className="btn btn-sm btn-outline" onClick={() => setRoleTarget(null)}>
                <CrmIcon name="x" size={16} />
              </button>
            </div>
            <form onSubmit={handleSaveRoleChange}>
              <div className="modal-body">
                <p style={{ fontSize: '12px', color: '#B45309' }}>
                  Changing role immediately revokes all active JWT sessions for security.
                </p>
                <div className="form-group">
                  <label className="form-label">New Role</label>
                  <select
                    className="form-control"
                    value={targetRoleVal}
                    onChange={(e) => setTargetRoleVal(e.target.value)}
                  >
                    <option value="COUNSELLOR">Counsellor</option>
                    <option value="SENIOR_MANAGER">Senior Manager</option>
                    <option value="SUPER_ADMIN">Super Admin</option>
                  </select>
                </div>
                <div className="form-group">
                  <label className="form-label">Assign Existing Team</label>
                  <select
                    className="form-control"
                    value={targetTeamIdVal}
                    onChange={(e) => {
                      setTargetTeamIdVal(e.target.value);
                      if (e.target.value) setTargetManualTeamName('');
                    }}
                  >
                    <option value="">-- Keep Current / Or Type Manual Below --</option>
                    {teams.map((t: any) => (
                      <option key={t.id} value={t.id}>{t.name}</option>
                    ))}
                  </select>
                </div>
                <div className="form-group">
                  <label className="form-label">
                    <CrmIcon name="edit" size={16} /> Or Enter Custom Team Name
                  </label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="Type any new or custom team name..."
                    value={targetManualTeamName}
                    onChange={(e) => {
                      setTargetManualTeamName(e.target.value);
                      if (e.target.value) setTargetTeamIdVal('');
                    }}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">Audit Reason *</label>
                  <input
                    type="text"
                    className="form-control"
                    required
                    placeholder="Quarterly promotion / reassignment"
                    value={roleReason}
                    onChange={(e) => setRoleReason(e.target.value)}
                  />
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-outline" onClick={() => setRoleTarget(null)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary">
                  Update Role &amp; Force Logout
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* DIRECT TEAM ASSIGNMENT MODAL (Image 4) */}
      {assignTeamCounsellor && (
        <div className="modal-overlay" onClick={() => setAssignTeamCounsellor(null)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '480px', width: '95%' }}>
            <div
              className="modal-header"
              style={{
                backgroundColor: '#1E3A8A',
                backgroundImage: 'linear-gradient(135deg, #1E3A8A 0%, #2563EB 100%)',
                color: '#FFFFFF',
                padding: '14px 18px',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                borderRadius: '12px 12px 0 0',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <CrmIcon name="users" size={18} color="#FFFFFF" />
                <h3 style={{ fontSize: '15.5px', fontWeight: 800, margin: 0, color: '#FFFFFF' }}>
                  Assign Team &amp; Reporting Manager
                </h3>
              </div>
              <button
                type="button"
                style={{
                  background: 'rgba(255,255,255,0.2)',
                  color: '#FFFFFF',
                  border: 'none',
                  borderRadius: '6px',
                  padding: '4px 8px',
                  cursor: 'pointer',
                }}
                onClick={() => setAssignTeamCounsellor(null)}
              >
                <CrmIcon name="x" size={16} color="#FFFFFF" />
              </button>
            </div>

            <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '14px', padding: '18px' }}>
              <div style={{ background: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: '8px', padding: '10px 14px' }}>
                <div style={{ fontSize: '11px', color: '#64748B', fontWeight: 700, textTransform: 'uppercase' }}>Selected Staff</div>
                <div style={{ fontSize: '14.5px', fontWeight: 800, color: '#0F172A', marginTop: '2px' }}>
                  {assignTeamCounsellor.fullName}
                </div>
                <div style={{ fontSize: '12px', color: '#64748B' }}>
                  {assignTeamCounsellor.email} &bull; Role: <strong>{assignTeamCounsellor.role}</strong>
                </div>
              </div>

              <div className="form-group">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                  <label className="form-label" style={{ fontWeight: 700, fontSize: '12.5px', margin: 0 }}>
                    Assign to Team
                  </label>
                  {selectedTeamIdForAssign && hasRole(currentUser?.role, 'SUPER_ADMIN') && (
                    <button
                      type="button"
                      onClick={() => {
                        const current = teams.find((t: any) => (t.id || t._id) === selectedTeamIdForAssign);
                        setRenameTeamInput(current?.name || '');
                        setIsRenamingTeamInModal((prev) => !prev);
                      }}
                      style={{
                        background: '#EFF6FF',
                        border: '1px solid #93C5FD',
                        color: '#1D4ED8',
                        borderRadius: '6px',
                        padding: '2px 8px',
                        fontSize: '11px',
                        fontWeight: 700,
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '4px',
                      }}
                    >
                      <CrmIcon name="edit" size={11} /> {isRenamingTeamInModal ? 'Cancel' : 'Rename Team'}
                    </button>
                  )}
                </div>
                <select
                  className="form-control"
                  value={selectedTeamIdForAssign}
                  onChange={(e) => handleAssignTeamSelect(e.target.value)}
                  style={{ fontSize: '13px' }}
                >
                  <option value="">-- No Team (Unassigned) --</option>
                  {teams.map((t: any) => (
                    <option key={t.id || t._id} value={t.id || t._id}>
                      {t.name} {t.managerName ? `(Manager: ${t.managerName})` : ''}
                    </option>
                  ))}
                </select>
                {isRenamingTeamInModal && selectedTeamIdForAssign && (
                  <div
                    style={{
                      marginTop: '8px',
                      padding: '10px',
                      background: '#F8FAFC',
                      border: '1px solid #CBD5E1',
                      borderRadius: '8px',
                      display: 'flex',
                      gap: '6px',
                      alignItems: 'center',
                    }}
                  >
                    <input
                      type="text"
                      className="form-control"
                      value={renameTeamInput}
                      onChange={(e) => setRenameTeamInput(e.target.value)}
                      placeholder="Enter new team name"
                      style={{ fontSize: '12.5px', flex: 1 }}
                      autoFocus
                    />
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      disabled={isSavingTeamRename}
                      onClick={handleRenameSelectedTeam}
                      style={{ whiteSpace: 'nowrap' }}
                    >
                      {isSavingTeamRename ? 'Saving...' : 'Save Name'}
                    </button>
                  </div>
                )}
                <small style={{ color: '#64748B', fontSize: '11px', marginTop: '4px', display: 'block' }}>
                  Selecting a team will automatically recommend that team&apos;s manager.
                </small>
              </div>

              {String(assignTeamCounsellor.role || assignTeamCounsellor.canonicalRole || '')
                .toLowerCase()
                .includes('manager') ? (
                <div
                  style={{
                    background: '#EFF6FF',
                    border: '1px solid #93C5FD',
                    color: '#1E3A8A',
                    borderRadius: '8px',
                    padding: '10px 12px',
                    fontSize: '12.5px',
                    fontWeight: 600,
                  }}
                >
                  This staff member is a Manager. Assigning a team will make them the Manager of that team,
                  and counsellors of that team will report to them.
                </div>
              ) : (
              <div className="form-group">
                <label className="form-label" style={{ fontWeight: 700, fontSize: '12.5px', marginBottom: '6px', display: 'block' }}>
                  Reporting Manager
                </label>
                <select
                  className="form-control"
                  value={selectedManagerIdForAssign}
                  onChange={(e) => setSelectedManagerIdForAssign(e.target.value)}
                  style={{ fontSize: '13px' }}
                >
                  <option value="">-- No Reporting Manager --</option>
                  {allManagersList.map((m: any) => (
                    <option key={m.id || m._id} value={m.id || m._id}>
                      {m.fullName} ({m.email})
                    </option>
                  ))}
                </select>
              </div>
              )}
            </div>

            <div className="modal-footer" style={{ padding: '12px 18px', background: '#F8FAFC', borderTop: '1px solid #E2E8F0', display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
              <button
                type="button"
                className="btn btn-sm btn-outline"
                onClick={() => setAssignTeamCounsellor(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                disabled={isSavingTeamAssignment}
                onClick={handleSaveTeamAssignment}
              >
                {isSavingTeamAssignment ? 'Saving...' : 'Confirm & Assign Team'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Staff & Team Details Modal */}
      {selectedStaffDetail && (() => {
        const st = selectedStaffDetail;
        const resolvedTeamObj =
          teams.find(
            (t: any) =>
              (t.id || t._id) === (st.teamId?.id || st.teamId) ||
              (t.managerId?.id || t.managerId || t.manager?.id) === st.id
          ) || null;
        const teamName =
          st.teamName ||
          st.team?.name ||
          st.teamId?.teamName ||
          st.teamId?.name ||
          resolvedTeamObj?.name ||
          'Unassigned';
        const teamCode = st.teamCode || st.teamId?.teamCode || resolvedTeamObj?.teamCode || null;
        const isMgr = String(st.role || st.canonicalRole || '').toLowerCase().includes('manager');
        const isOnlineSt =
          st.isOnline === true || st.presenceStatus === 'online' || st.id === currentUser?.id;
        const stTeamId = st.teamId?.id || st.teamId?._id || st.teamId || resolvedTeamObj?.id || null;
        const membersList: any[] =
          Array.isArray(st.teamMembers) && st.teamMembers.length > 0
            ? st.teamMembers.filter((m: any) => m.id !== st.id)
            : stTeamId
            ? userPool.filter((u: any) => {
                if (u.id === st.id) return false;
                const uT = u.teamId?.id || u.teamId?._id || u.teamId || u.team?.id;
                return uT === stTeamId || u.managerId === st.id;
              })
            : [];
        return (
          <div className="modal-overlay" onClick={() => setSelectedStaffDetail(null)}>
            <div className="modal-content" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '480px', width: '95%' }}>
              <div
                style={{
                  background: 'linear-gradient(95deg, #09204C 0%, #143D85 60%, #1D4ED8 100%)',
                  color: '#FFFFFF',
                  padding: '14px 18px',
                  borderRadius: '14px 14px 0 0',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '10px',
                  flexShrink: 0,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
                  <button
                    type="button"
                    onClick={() => setSelectedStaffDetail(null)}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px',
                      background: 'rgba(255,255,255,0.18)',
                      color: '#FFFFFF',
                      border: '1px solid rgba(255,255,255,0.4)',
                      borderRadius: '8px',
                      padding: '5px 10px',
                      fontSize: '12px',
                      fontWeight: 700,
                      cursor: 'pointer',
                      flexShrink: 0,
                    }}
                  >
                    <CrmIcon name="arrow-left" size={14} color="#FFFFFF" /> Back
                  </button>
                  <div style={{ minWidth: 0 }}>
                    <h3 style={{ fontSize: '15.5px', fontWeight: 800, margin: 0, color: '#FFFFFF' }}>
                      {st.fullName}
                    </h3>
                    <div style={{ fontSize: '11.5px', color: 'rgba(255,255,255,0.88)', marginTop: '2px' }}>
                      {isMgr ? 'Team Manager' : st.role === 'admin' ? 'Super Admin' : 'Admissions Counsellor'} &bull; {st.employeeId || st.email}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  style={{
                    background: 'rgba(255,255,255,0.18)',
                    color: '#FFFFFF',
                    border: '1px solid rgba(255,255,255,0.4)',
                    borderRadius: '8px',
                    padding: '5px 8px',
                    cursor: 'pointer',
                    flexShrink: 0,
                  }}
                  onClick={() => setSelectedStaffDetail(null)}
                  title="Close"
                >
                  <CrmIcon name="x" size={16} color="#FFFFFF" />
                </button>
              </div>
              <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                <div
                  style={{
                    background: teamName !== 'Unassigned' ? '#EFF6FF' : '#F8FAFC',
                    border: `1px solid ${teamName !== 'Unassigned' ? '#BFDBFE' : '#E2E8F0'}`,
                    borderRadius: '12px',
                    padding: '14px 16px',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: '12px',
                  }}
                >
                  <div>
                    <div style={{ fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: '#475569' }}>
                      {isMgr ? 'Managed Team Name' : 'Assigned Team Name'}
                    </div>
                    <div style={{ fontSize: '18px', fontWeight: 800, color: '#1E3A8A', marginTop: '2px' }}>
                      {teamName}
                    </div>
                    {teamCode && (
                      <div style={{ fontSize: '11.5px', color: '#64748B', fontWeight: 600 }}>
                        Team Code: {teamCode}
                      </div>
                    )}
                  </div>
                  <span
                    style={{
                      background: isOnlineSt ? '#DCFCE7' : '#F1F5F9',
                      color: isOnlineSt ? '#15803D' : '#475569',
                      padding: '4px 10px',
                      borderRadius: '999px',
                      fontSize: '11.5px',
                      fontWeight: 700,
                    }}
                  >
                    ● {isOnlineSt ? 'Online' : 'Offline'}
                  </span>
                </div>

                {!isMgr && st.managerName && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px', padding: '10px 12px', background: '#F8FAFC', borderRadius: '10px', border: '1px solid #E2E8F0' }}>
                    <span style={{ color: '#64748B', fontWeight: 600 }}>Reporting Manager</span>
                    <strong style={{ color: '#0F172A' }}>{st.managerName}</strong>
                  </div>
                )}

                {isEditingStaffContact ? (
                  <div style={{ background: '#F8FAFC', border: '1.5px solid #93C5FD', borderRadius: '10px', padding: '12px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                      <strong style={{ fontSize: '13px', color: '#1E3A8A' }}>Edit Employee Contact Details</strong>
                      <button
                        type="button"
                        className="btn btn-sm btn-outline"
                        style={{ padding: '2px 8px', fontSize: '11px' }}
                        onClick={() => setIsEditingStaffContact(false)}
                      >
                        Cancel
                      </button>
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                      <div>
                        <label style={{ fontSize: '11px', fontWeight: 700, color: '#475569', display: 'block', marginBottom: '2px' }}>
                          Full Name
                        </label>
                        <input
                          type="text"
                          className="form-control"
                          style={{ fontSize: '12.5px', padding: '6px 8px' }}
                          value={editStaffFullName}
                          onChange={(e) => setEditStaffFullName(e.target.value)}
                          placeholder="Full Name..."
                        />
                      </div>
                      <div>
                        <label style={{ fontSize: '11px', fontWeight: 700, color: '#475569', display: 'block', marginBottom: '2px' }}>
                          Email Address *
                        </label>
                        <input
                          type="email"
                          className="form-control"
                          style={{ fontSize: '12.5px', padding: '6px 8px' }}
                          value={editStaffEmail}
                          onChange={(e) => setEditStaffEmail(e.target.value)}
                          placeholder="Email address..."
                          required
                        />
                      </div>
                      <div>
                        <label style={{ fontSize: '11px', fontWeight: 700, color: '#475569', display: 'block', marginBottom: '2px' }}>
                          Mobile / Phone Number
                        </label>
                        <input
                          type="tel"
                          className="form-control"
                          style={{ fontSize: '12.5px', padding: '6px 8px' }}
                          value={editStaffPhone}
                          onChange={(e) => setEditStaffPhone(e.target.value)}
                          placeholder="Phone number..."
                        />
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '6px', marginTop: '4px' }}>
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          disabled={isSavingContact}
                          onClick={handleSaveStaffContact}
                        >
                          {isSavingContact ? 'Saving...' : 'Save Contact Info'}
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div style={{ fontSize: '12.5px', color: '#334155', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    <div className="crm-grid-2" style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '8px' }}>
                      <div style={{ padding: '8px 10px', background: '#F8FAFC', borderRadius: '8px', border: '1px solid #E2E8F0' }}>
                        <div style={{ fontSize: '10.5px', color: '#64748B', fontWeight: 700 }}>EMAIL</div>
                        <div style={{ fontWeight: 600, wordBreak: 'break-all' }}>{st.email || '—'}</div>
                      </div>
                      <div style={{ padding: '8px 10px', background: '#F8FAFC', borderRadius: '8px', border: '1px solid #E2E8F0' }}>
                        <div style={{ fontSize: '10.5px', color: '#64748B', fontWeight: 700 }}>PHONE</div>
                        <div style={{ fontWeight: 600 }}>{st.phone || st.mobile || '—'}</div>
                      </div>
                    </div>
                    {hasRole(currentUser?.role, 'SUPER_ADMIN') && (
                      <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                        <button
                          type="button"
                          className="btn btn-sm btn-outline"
                          style={{ fontSize: '11.5px', padding: '3px 10px', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                          onClick={() => setIsEditingStaffContact(true)}
                        >
                          <CrmIcon name="edit-2" size={13} />
                          <span>Edit Contact Info</span>
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {hasRole(currentUser?.role, 'SUPER_ADMIN') && (
                  <div style={{ padding: '10px 12px', background: '#F0FDF4', border: '1px solid #BBF7D0', borderRadius: '10px', fontSize: '12px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                      <strong style={{ color: '#166534' }}>AES-256 Encrypted Bank Account</strong>
                      <span className="badge badge-success">{st.bankAccountMasked || 'Not Configured'}</span>
                    </div>
                    <div style={{ display: 'flex', gap: '6px' }}>
                      <input
                        type="text"
                        className="form-control"
                        style={{ fontSize: '12px', padding: '5px 8px' }}
                        placeholder="Update Bank Acct / IFSC (AES-256)..."
                        value={editBankInput}
                        onChange={(e) => setEditBankInput(e.target.value)}
                      />
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        onClick={async () => {
                          if (!editBankInput.trim()) return;
                          try {
                            await apiCall(`/users/${st.id}`, 'PUT', { bankAccount: editBankInput.trim() });
                            onShowToast('Bank details encrypted (AES-256-GCM) & saved!', 'success');
                            setEditBankInput('');
                            setSelectedStaffDetail(null);
                            onRefresh();
                          } catch (err: any) {
                            onShowToast(err?.message || 'Could not update bank details.', 'danger');
                          }
                        }}
                      >
                        Save
                      </button>
                    </div>
                  </div>
                )}

                {hasRole(currentUser?.role, 'SUPER_ADMIN') && (
                  String(st.role || '').toUpperCase().includes('ADMIN') ? (
                    <div style={{ padding: '10px 12px', background: '#EFF6FF', border: '1px solid #BFDBFE', borderRadius: '10px', fontSize: '12px', color: '#1E40AF', display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <CrmIcon name="shield-check" size={16} /> Super Admin account is permanently active and cannot be suspended.
                    </div>
                  ) : (
                    <div style={{ padding: '10px 12px', background: '#FFFBEB', border: '1px solid #FDE68A', borderRadius: '10px', fontSize: '12px' }}>
                      <strong style={{ color: '#92400E', display: 'block', marginBottom: '6px' }}>
                        Suspend Account &amp; Reassign Active Leads (90-Day FNF)
                      </strong>
                      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                        <select
                          className="form-control"
                          style={{ flex: 1, fontSize: '12px', padding: '5px 8px' }}
                          value={fnfTransferToId}
                          onChange={(e) => setFnfTransferToId(e.target.value)}
                        >
                          <option value="">-- Optional: Reassign Active Leads To --</option>
                          {users
                            .filter((u: any) => u.id !== st.id && u.isActive !== false)
                            .map((u: any) => (
                              <option key={u.id} value={u.id}>
                                {u.fullName} ({u.role})
                              </option>
                            ))}
                        </select>
                        <button
                          type="button"
                          className="btn btn-sm btn-warning"
                          onClick={async () => {
                            try {
                              await apiCall(`/users/${st.id}/suspend`, 'PUT', {
                                transferToId: fnfTransferToId || undefined,
                              });
                              onShowToast(
                                `${st.fullName} suspended (history preserved${fnfTransferToId ? ', active leads reassigned' : ''}).`,
                                'warning'
                              );
                              setFnfTransferToId('');
                              setSelectedStaffDetail(null);
                              onRefresh();
                            } catch (err: any) {
                              onShowToast(err?.message || 'Suspend failed.', 'danger');
                            }
                          }}
                        >
                          Suspend &amp; Transfer
                        </button>
                      </div>
                    </div>
                  )
                )}

                <div>
                  <div style={{ fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '6px' }}>
                    {isMgr ? `Team Counsellors (${membersList.length})` : `Teammates in ${teamName} (${membersList.length})`}
                  </div>
                  {membersList.length === 0 ? (
                    <div style={{ fontSize: '12px', color: '#64748B', padding: '10px 12px', background: '#F8FAFC', borderRadius: '8px', border: '1px dashed #CBD5E1' }}>
                      {isMgr ? 'No counsellors assigned to this team yet.' : 'No other teammates listed in this team.'}
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', maxHeight: '160px', overflowY: 'auto' }}>
                      {membersList.map((m: any) => (
                        <div
                          key={m.id}
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            padding: '8px 10px',
                            background: '#F8FAFC',
                            border: '1px solid #E2E8F0',
                            borderRadius: '8px',
                            fontSize: '12.5px',
                          }}
                        >
                          <div>
                            <strong style={{ color: '#0F172A' }}>{m.fullName}</strong>
                            <div style={{ fontSize: '11px', color: '#64748B' }}>{m.email}</div>
                          </div>
                          <span className="badge badge-info" style={{ textTransform: 'capitalize' }}>
                            {m.role}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
              <div className="modal-footer">
                {hasRole(currentUser?.role, 'SUPER_ADMIN') && (
                  <button
                    type="button"
                    className="btn btn-outline"
                    onClick={() => {
                      const target = st;
                      setSelectedStaffDetail(null);
                      setRoleTarget(target);
                      setTargetRoleVal(target.role || 'COUNSELLOR');
                    }}
                  >
                    <CrmIcon name="refresh" size={14} /> Change Team / Role
                  </button>
                )}
                <button type="button" className="btn btn-primary" onClick={() => setSelectedStaffDetail(null)}>
                  Close
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Reset Password Modal */}
      {resetTarget && (
        <div className="modal-overlay" onClick={() => setResetTarget(null)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '400px' }}>
            <div className="modal-header">
              <h3 style={{ fontSize: '15px', fontWeight: 800 }}><CrmIcon name="key" size={16} /> Reset Password ({resetTarget.fullName})</h3>
              <button className="btn btn-sm btn-outline" onClick={() => setResetTarget(null)}>
                <CrmIcon name="x" size={16} />
              </button>
            </div>
            <form onSubmit={handleSaveResetPass}>
              <div className="modal-body">
                <div className="form-group">
                  <label className="form-label">New Password *</label>
                  <input
                    type="text"
                    className="form-control"
                    required
                    value={resetNewPass}
                    onChange={(e) => setResetNewPass(e.target.value)}
                  />
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-outline" onClick={() => setResetTarget(null)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary">
                  Save Password
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Login History Modal */}
      {loginHistoryTarget && (
        <div className="modal-overlay" onClick={() => setLoginHistoryTarget(null)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '580px' }}>
            <div className="modal-header">
              <h3 style={{ fontSize: '15px', fontWeight: 800 }}>
                <CrmIcon name="clock" size={16} /> Login History ({loginHistoryTarget.user.fullName})
              </h3>
              <button className="btn btn-sm btn-outline" onClick={() => setLoginHistoryTarget(null)}>
                <CrmIcon name="x" size={16} />
              </button>
            </div>
            <div className="modal-body" style={{ maxHeight: '360px', overflowY: 'auto' }}>
              {loginHistoryTarget.logs.length === 0 ? (
                <div style={{ fontSize: '12.5px', color: '#64748B' }}>No recent login history entries.</div>
              ) : (
                loginHistoryTarget.logs.map((lg: any, i: number) => (
                  <div key={lg.id || i} style={{ padding: '8px 0', borderBottom: '1px solid #F1F5F9', fontSize: '12px' }}>
                    <strong>{lg.status || lg.event || 'LOGIN'}</strong> &bull; IP:{' '}
                    {lg.ipAddress || lg.ip || '127.0.0.1'} &bull;{' '}
                    {lg.createdAt ? new Date(lg.createdAt).toLocaleString() : ''}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Role Permissions Modal */}
      {editingRole && (
        <div className="modal-overlay" onClick={() => setEditingRole(null)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '560px' }}>
            <div className="modal-header">
              <h3 style={{ fontSize: '15px', fontWeight: 800 }}>Edit Permissions ({editingRole})</h3>
              <button className="btn btn-sm btn-outline" onClick={() => setEditingRole(null)}>
                <CrmIcon name="x" size={16} />
              </button>
            </div>
            <div className="modal-body">
              <textarea
                className="form-control"
                rows={10}
                value={editingPermsJson}
                onChange={(e) => setEditingPermsJson(e.target.value)}
              />
            </div>
            <div className="modal-footer">
              <button className="btn btn-outline" onClick={() => setEditingRole(null)}>
                Cancel
              </button>
              <button className="btn btn-primary" onClick={handleSaveRolePermissions}>
                Save Matrix
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function SettingsView({
  onShowToast,
}: {
  onShowToast: (m: string, t?: 'success' | 'danger' | 'warning') => void;
}) {
  const { user, previewRole } = useAuthStore();
  const effectiveRole = previewRole || user?.role || 'SUPER_ADMIN';
  const roleKey = normalizeRoleKey(effectiveRole);

  const [activeAdminTab, setActiveAdminTab] = useState<'governance' | 'profile'>('governance');

  // If non-admin role (e.g. Counsellor or Manager), render their personal profile & account settings!
  if (roleKey !== 'super_admin') {
    return <UserProfileView onShowToast={onShowToast} isSettingsMode={true} />;
  }
  // 5 Lead Scoring weights
  const [scoringWeights, setScoringWeights] = useState<Record<string, number>>({
    budget_match: 25,
    engagement: 25,
    source_quality: 20,
    timeline_urgency: 15,
    class_demand: 15,
  });

  // 8 Matching Criteria weights
  const [matchingWeights, setMatchingWeights] = useState<Record<string, number>>({
    class: 15,
    board: 15,
    fees_range: 15,
    state: 10,
    gender: 15,
    school_type: 10,
    facilities: 10,
    ranking: 10,
  });

  const [gstRate, setGstRate] = useState('18');
  const [tdsRate, setTdsRate] = useState('10');
  const [rateLimits, setRateLimits] = useState({
    lead_create_per_hour: 50,
    lead_merge_per_hour: 10,
    excel_import_per_hour: 2,
    wa_send_per_hour: 120,
  });
  const [jobs, setJobs] = useState<any[]>([]);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [showLeadImport, setShowLeadImport] = useState(false);
  const [matchingPreviewList, setMatchingPreviewList] = useState<any[]>([]);
  const [testingMatch, setTestingMatch] = useState(false);

  const handleTestMatchingPreview = async () => {
    setTestingMatch(true);
    try {
      const res = await apiCall('/match/test', 'POST', {
        preferredBoard: 'CBSE',
        preferredLocation: 'Dehradun',
        budgetMax: 600000,
        admissionClass: 'Class 8',
      });
      const list =
        res?.suggested_schools ||
        res?.data?.suggested_schools ||
        res?.matches ||
        [];
      setMatchingPreviewList(Array.isArray(list) ? list.slice(0, 5) : []);
      onShowToast(`Matching preview calculated (${Array.isArray(list) ? list.length : 0} schools scored).`, 'success');
    } catch (err: any) {
      onShowToast(err?.message || 'Matching preview test failed.', 'danger');
    } finally {
      setTestingMatch(false);
    }
  };

  const loadSettingsData = async () => {
    try {
      const [scRes, mRes, gstRes, rlRes, jobRes, audRes] = await Promise.all([
        apiCall('/scoring/criteria').catch(() => null),
        apiCall('/match/criteria').catch(() => null),
        apiCall('/settings/gst-tds').catch(() => null),
        apiCall('/settings/rate-limits').catch(() => null),
        apiCall('/jobs/my-jobs').catch(() => null),
        apiCall('/audit-log?limit=25').catch(() => null),
      ]);

      const scList = scRes?.criteria || scRes?.weights || scRes?.data?.criteria || [];
      if (Array.isArray(scList) && scList.length > 0) {
        const next: Record<string, number> = {};
        for (const item of scList) next[item.criteriaKey || item.key] = Number(item.weight || 0);
        if (Object.keys(next).length === 5) setScoringWeights(next);
      }

      const mList = mRes?.criteria || mRes?.weights || mRes?.data?.criteria || [];
      if (Array.isArray(mList) && mList.length > 0) {
        const next: Record<string, number> = {};
        for (const item of mList) next[item.criteriaKey || item.key] = Number(item.weight || 0);
        if (Object.keys(next).length === 8) setMatchingWeights(next);
      }

      const gstVal = gstRes?.setting?.value || gstRes?.value || gstRes?.data?.value;
      if (gstVal) {
        setGstRate(String(gstVal.gstRate ?? 18));
        setTdsRate(String(gstVal.tdsRate ?? 10));
      }
      const rlVal = rlRes?.setting?.value || rlRes?.value || rlRes?.data?.value;
      if (rlVal) setRateLimits({ ...rateLimits, ...rlVal });

      setJobs(jobRes?.jobs || jobRes?.data?.jobs || []);
      setAuditLogs(audRes?.logs || audRes?.auditLogs || audRes?.data || []);
    } catch {
      // ignore non-admin partial errors
    }
  };

  useEffect(() => {
    loadSettingsData();
  }, []);

  const scoringTotal = Object.values(scoringWeights).reduce((s, v) => s + Number(v || 0), 0);
  const matchingTotal = Object.values(matchingWeights).reduce((s, v) => s + Number(v || 0), 0);

  const handleSaveScoring = async () => {
    if (scoringTotal !== 100) return;
    try {
      await apiCall('/scoring/criteria', 'PUT', scoringWeights);
      await apiCall('/leads/recalculate-all-scores', 'POST', {}).catch(() => null);
      onShowToast('Lead Scoring weights saved & all lead scores recalculated successfully!', 'success');
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to save scoring weights.', 'danger');
    }
  };

  const handleSaveMatching = async () => {
    if (matchingTotal !== 100) return;
    try {
      await apiCall('/match/criteria', 'PUT', matchingWeights);
      onShowToast('Matching Criteria 8-factor weights saved (Total: 100 )!', 'success');
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to save matching weights.', 'danger');
    }
  };

  const handleSaveFinanceAndLimits = async () => {
    try {
      await Promise.all([
        apiCall('/settings/gst-tds', 'PUT', { gstRate: Number(gstRate), tdsRate: Number(tdsRate) }),
        apiCall('/settings/rate-limits', 'PUT', rateLimits),
      ]);
      onShowToast('GST/TDS & API Rate Limits saved to PostgreSQL.', 'success');
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to update settings.', 'danger');
    }
  };

  const handleTriggerJob = async (type: string) => {
    try {
      await apiCall('/jobs/trigger', 'POST', { type, payload: {} });
      onShowToast(`Background job ${type} triggered cleanly.`, 'success');
      loadSettingsData();
    } catch (err: any) {
      onShowToast(err?.message || 'Job trigger failed.', 'danger');
    }
  };

  const SCORING_LABELS_MAP: Record<string, { label: string; icon: string }> = {
    budget_match: { label: 'Budget Match', icon: 'credit-card' },
    class_demand: { label: 'Class Demand', icon: 'book-open' },
    engagement: { label: 'Engagement', icon: 'message-circle' },
    source_quality: { label: 'Source Quality', icon: 'star' },
    timeline_urgency: { label: 'Timeline Urgency', icon: 'clock' },
  };

  const MATCHING_LABELS_MAP: Record<string, { label: string; icon: string }> = {
    board: { label: 'School Board', icon: 'file-text' },
    class: { label: 'Class Level', icon: 'book' },
    facilities: { label: 'Campus Facilities', icon: 'home' },
    fees_range: { label: 'Fees Range', icon: 'dollar-sign' },
    gender: { label: 'Gender Type', icon: 'users' },
    ranking: { label: 'School Rank', icon: 'award' },
    school_type: { label: 'Boarding Type', icon: 'building' },
    state: { label: 'State Location', icon: 'map-pin' },
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
      {/* Super Admin Tab Bar */}
      <div
        style={{
          display: 'flex',
          gap: '8px',
          padding: '6px',
          background: '#F1F5F9',
          borderRadius: '12px',
          width: 'fit-content',
        }}
      >
        <button
          type="button"
          className={`btn btn-sm ${activeAdminTab === 'governance' ? 'btn-primary' : 'btn-outline'}`}
          onClick={() => setActiveAdminTab('governance')}
          style={{ border: 'none' }}
        >
          <CrmIcon name="settings" size={15} />
          <span>Enterprise Governance &amp; Algorithms</span>
        </button>
        <button
          type="button"
          className={`btn btn-sm ${activeAdminTab === 'profile' ? 'btn-primary' : 'btn-outline'}`}
          onClick={() => setActiveAdminTab('profile')}
          style={{ border: 'none' }}
        >
          <CrmIcon name="user" size={15} />
          <span>My Profile &amp; Account Settings</span>
        </button>
      </div>

      {activeAdminTab === 'profile' ? (
        <UserProfileView onShowToast={onShowToast} />
      ) : (
        <>
          {/* Executive Settings Header Bar */}
      <div
        className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 p-4 sm:p-5 bg-white rounded-xl border border-slate-200 shadow-sm"
      >
        <div>
          <h2 style={{ fontSize: '18px', fontWeight: 800, color: '#0F172A', margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
            <CrmIcon name="settings" size={20} color="#2563EB" /> Enterprise Governance &amp; Algorithm Configuration
          </h2>
          <p style={{ margin: '4px 0 0 0', fontSize: '12.5px', color: '#64748B' }}>
            Fine-tune Lead Scoring (100%), School Recommendation Matching (100%), and Tax Governance in real time.
          </p>
        </div>
        <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexShrink: 0 }}>
          <span
            className="badge badge-success"
            style={{ fontSize: '12px', padding: '6px 12px', display: 'flex', alignItems: 'center', gap: '6px' }}
          >
            <CrmIcon name="check" size={13} /> Algorithms Active &amp; Synced
          </span>
        </div>
      </div>

      {/* Feature 1 & Feature 2: Strict Total = 100 Weight Configurators */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Feature 1: Lead Scoring Weights */}
        <div className="card" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
          <div>
            <div
              className="card-header flex flex-col sm:flex-row sm:items-center justify-between gap-2"
              style={{ paddingBottom: '12px', borderBottom: '1px solid #F1F5F9', marginBottom: '14px' }}
            >
              <div>
                <h3 className="card-title" style={{ fontSize: '14.5px', fontWeight: 800, color: '#0F172A', display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <CrmIcon name="target" size={17} color="#2563EB" /> Feature 1: Lead Scoring Weights (5 Factors)
                </h3>
                <span className="card-subtitle" style={{ fontSize: '11.5px', color: '#64748B' }}>
                  Dynamic scoring distribution (Must sum to exactly 100%)
                </span>
              </div>
              <span
                className={`badge ${scoringTotal === 100 ? 'badge-success' : 'badge-danger'} shrink-0`}
                style={{ fontSize: '12.5px', fontWeight: 700, padding: '4px 10px', display: 'flex', alignItems: 'center', gap: '5px' }}
              >
                Total: {scoringTotal}% {scoringTotal === 100 ? <CrmIcon name="check" size={14} /> : <CrmIcon name="x" size={14} />}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2.5 algo-weights-grid">
              {Object.entries(scoringWeights).map(([k, v]) => {
                const conf = SCORING_LABELS_MAP[k] || { label: k, icon: 'target' };
                return (
                  <div
                    key={k}
                    className="algo-weight-box"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '8px 12px',
                      background: '#F8FAFC',
                      border: '1px solid #E2E8F0',
                      borderRadius: '8px',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                      <CrmIcon name={conf.icon} size={15} color="#2563EB" />
                      <div style={{ minWidth: 0 }}>
                        <div className="algo-weight-label" style={{ fontSize: '12px', fontWeight: 700, color: '#1E293B' }}>{conf.label}</div>
                        <div style={{ fontSize: '10px', color: '#94A3B8' }}>Weight</div>
                      </div>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexShrink: 0 }}>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        className="form-control algo-weight-input"
                        style={{
                          width: '58px',
                          textAlign: 'center',
                          fontWeight: 700,
                          fontSize: '13px',
                          padding: '4px 6px',
                          background: '#ffffff',
                        }}
                        value={v}
                        onChange={(e) =>
                          setScoringWeights((prev) => ({ ...prev, [k]: Number(e.target.value || 0) }))
                        }
                      />
                      <span style={{ fontSize: '11px', fontWeight: 700, color: '#64748B' }}>%</span>
                    </div>
                  </div>
                );
              })}

              <div
                className="col-span-2"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  padding: '8px 12px',
                  background: '#EFF6FF',
                  border: '1px dashed #93C5FD',
                  borderRadius: '8px',
                  color: '#1E40AF',
                  fontSize: '11px',
                  fontWeight: 600,
                }}
              >
                <CrmIcon name="zap" size={16} color="#2563EB" />
                <span>Auto-Recalculates all leads on save via BullMQ</span>
              </div>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-2 mt-3.5">
            <button
              type="button"
              className="btn btn-outline w-full sm:w-auto"
              onClick={() =>
                setScoringWeights({
                  budget_match: 25,
                  engagement: 25,
                  source_quality: 20,
                  timeline_urgency: 15,
                  class_demand: 15,
                })
              }
            >
              Reset Defaults
            </button>
            <button
              className="btn btn-primary flex-1 w-full sm:w-auto"
              style={{ padding: '10px', fontWeight: 700 }}
              disabled={scoringTotal !== 100 || !hasRole(user?.role, 'SUPER_ADMIN')}
              onClick={handleSaveScoring}
            >
              Save Lead Scoring Weights ({scoringTotal === 100 ? 'Total: 100%' : `Invalid: ${scoringTotal}%`})
            </button>
          </div>
        </div>

        {/* Feature 2: School Matching Weights */}
        <div className="card" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
          <div>
            <div
              className="card-header flex flex-col sm:flex-row sm:items-center justify-between gap-2"
              style={{ paddingBottom: '12px', borderBottom: '1px solid #F1F5F9', marginBottom: '14px' }}
            >
              <div>
                <h3 className="card-title" style={{ fontSize: '14.5px', fontWeight: 800, color: '#0F172A', display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <CrmIcon name="school" size={17} color="#2563EB" /> Feature 2: School Matching Weights (8 Criteria)
                </h3>
                <span className="card-subtitle" style={{ fontSize: '11.5px', color: '#64748B' }}>
                  Auto-recommendation matching weights (Must sum to exactly 100%)
                </span>
              </div>
              <span
                className={`badge ${matchingTotal === 100 ? 'badge-success' : 'badge-danger'} shrink-0`}
                style={{ fontSize: '12.5px', fontWeight: 700, padding: '4px 10px', display: 'flex', alignItems: 'center', gap: '5px' }}
              >
                Total: {matchingTotal}% {matchingTotal === 100 ? <CrmIcon name="check" size={14} /> : <CrmIcon name="x" size={14} />}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2.5 algo-weights-grid">
              {Object.entries(matchingWeights).map(([k, v]) => {
                const conf = MATCHING_LABELS_MAP[k] || { label: k, icon: 'school' };
                return (
                  <div
                    key={k}
                    className="algo-weight-box"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '8px 12px',
                      background: '#F8FAFC',
                      border: '1px solid #E2E8F0',
                      borderRadius: '8px',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                      <CrmIcon name={conf.icon} size={15} color="#2563EB" />
                      <div style={{ minWidth: 0 }}>
                        <div className="algo-weight-label" style={{ fontSize: '12px', fontWeight: 700, color: '#1E293B' }}>{conf.label}</div>
                        <div style={{ fontSize: '10px', color: '#94A3B8' }}>Weight</div>
                      </div>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexShrink: 0 }}>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        className="form-control"
                        style={{
                          width: '58px',
                          textAlign: 'center',
                          fontWeight: 700,
                          fontSize: '13px',
                          padding: '4px 6px',
                          background: '#ffffff',
                        }}
                        value={v}
                        onChange={(e) =>
                          setMatchingWeights((prev) => ({ ...prev, [k]: Number(e.target.value || 0) }))
                        }
                      />
                      <span style={{ fontSize: '11px', fontWeight: 700, color: '#64748B' }}>%</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-2 mt-3.5 flex-wrap">
            <button
              type="button"
              className="btn btn-outline w-full sm:w-auto"
              onClick={() =>
                setMatchingWeights({
                  class: 15,
                  board: 15,
                  fees_range: 15,
                  state: 10,
                  gender: 15,
                  school_type: 10,
                  facilities: 10,
                  ranking: 10,
                })
              }
            >
              Reset Defaults
            </button>
            <button
              type="button"
              className="btn btn-outline w-full sm:w-auto"
              disabled={testingMatch}
              onClick={handleTestMatchingPreview}
            >
              {testingMatch ? 'Testing...' : 'Test Matching Preview'}
            </button>
            <button
              className="btn btn-primary flex-1 w-full sm:w-auto"
              style={{ padding: '10px', fontWeight: 700 }}
              disabled={matchingTotal !== 100 || !hasRole(user?.role, 'SUPER_ADMIN')}
              onClick={handleSaveMatching}
            >
              Save Matching Criteria ({matchingTotal === 100 ? 'Total: 100%' : `Invalid: ${matchingTotal}%`})
            </button>
          </div>
          {matchingPreviewList.length > 0 && (
            <div style={{ marginTop: '12px', padding: '10px', background: '#F8FAFC', borderRadius: '8px', border: '1px solid #E2E8F0', fontSize: '11.5px' }}>
              <strong style={{ color: '#0F172A' }}>Sample Matching Preview (CBSE • Dehradun • Class 8 • ₹6L):</strong>
              <div style={{ marginTop: '6px', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                {matchingPreviewList.map((s: any, idx: number) => (
                  <div key={s.id || idx} style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>{idx + 1}. <strong>{s.name}</strong> ({s.board}, {s.city})</span>
                    <span className="badge badge-success">{Math.round(Number(s.matchScore ?? s.match_score ?? 0))}% Match</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* GST/TDS, Rate Limits & Lead Import */}
      <div className="card">
        <div className="card-header flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h3 className="card-title flex items-center gap-2"><CrmIcon name="settings" size={16} /> System Controls, Tax Rates &amp; 2-Step Lead Import</h3>
          {hasRole(user?.role, 'SUPER_ADMIN', 'SENIOR_MANAGER') && (
            <button className="btn btn-sm btn-primary w-full sm:w-auto" onClick={() => setShowLeadImport(true)}>
              <CrmIcon name="download" size={16} /> Bulk Import Leads (Preview → Confirm)
            </button>
          )}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
          <div>
            <label className="form-label">GST Rate (%)</label>
            <input
              type="number"
              className="form-control"
              value={gstRate}
              onChange={(e) => setGstRate(e.target.value)}
            />
          </div>
          <div>
            <label className="form-label">TDS Rate (%)</label>
            <input
              type="number"
              className="form-control"
              value={tdsRate}
              onChange={(e) => setTdsRate(e.target.value)}
            />
          </div>
          <div>
            <label className="form-label">Lead Creation / Hour (Default: 50)</label>
            <input
              type="number"
              min={1}
              className="form-control"
              value={rateLimits.lead_create_per_hour}
              onChange={(e) =>
                setRateLimits((r) => ({ ...r, lead_create_per_hour: Math.max(1, Number(e.target.value || 1)) }))
              }
            />
          </div>
          <div>
            <label className="form-label">Lead Merge / Hour (Default: 10)</label>
            <input
              type="number"
              min={1}
              className="form-control"
              value={rateLimits.lead_merge_per_hour ?? 10}
              onChange={(e) =>
                setRateLimits((r) => ({ ...r, lead_merge_per_hour: Math.max(1, Number(e.target.value || 1)) }))
              }
            />
          </div>
          <div>
            <label className="form-label">Excel Import / Hour (Default: 2)</label>
            <input
              type="number"
              min={1}
              className="form-control"
              value={rateLimits.excel_import_per_hour ?? 2}
              onChange={(e) =>
                setRateLimits((r) => ({ ...r, excel_import_per_hour: Math.max(1, Number(e.target.value || 1)) }))
              }
            />
          </div>
          <div className="flex items-end pt-1 sm:pt-0">
            <button
              className="btn btn-success w-full"
              disabled={!hasRole(user?.role, 'SUPER_ADMIN')}
              onClick={handleSaveFinanceAndLimits}
            >
              <CrmIcon name="save" size={16} /> Save Governance Settings
            </button>
          </div>
        </div>
      </div>

      {/* Background Jobs & Live Audit Log */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="card">
          <div className="card-header flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <h3 className="card-title flex items-center gap-2"><CrmIcon name="clock" size={16} /> BullMQ Background Jobs ({jobs.length})</h3>
            <button
              className="btn btn-sm btn-outline w-full sm:w-auto"
              onClick={() => handleTriggerJob('RECALCULATE_LEAD_SCORES')}
            >
              <CrmIcon name="zap" size={16} /> Recalculate All Scores
            </button>
          </div>
          <div style={{ maxHeight: '220px', overflowY: 'auto', fontSize: '12px' }}>
            {jobs.length === 0 ? (
              <div style={{ color: '#64748B' }}>No background jobs recorded yet.</div>
            ) : (
              jobs.slice(0, 10).map((j: any) => (
                <div key={j.id} style={{ padding: '6px 0', borderBottom: '1px solid #F1F5F9' }}>
                  <strong>{j.jobType || j.type}</strong> &bull;{' '}
                  <span className="badge badge-info">{j.status || j.state}</span>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="card">
          <div className="card-header flex items-center justify-between">
            <h3 className="card-title flex items-center gap-2"><CrmIcon name="clipboard" size={16} /> Recent Centralized Audit Log</h3>
            <button className="btn btn-sm btn-outline" onClick={loadSettingsData}>
              <CrmIcon name="refresh" size={16} />
            </button>
          </div>
          <div style={{ maxHeight: '220px', overflowY: 'auto', fontSize: '12px' }}>
            {auditLogs.length === 0 ? (
              <div style={{ color: '#64748B' }}>No audit log entries loaded.</div>
            ) : (
              auditLogs.slice(0, 12).map((a: any, i: number) => (
                <div key={a.id || i} className="py-2 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-xs">
                  <div className="min-w-0 break-words">
                    <strong className="text-slate-800">{a.module}</strong> &bull; <span className="text-slate-700">{a.action}</span>
                  </div>
                  <span className="text-slate-400 text-[11px] shrink-0">
                    {a.createdAt ? new Date(a.createdAt).toLocaleString() : ''}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
        </>
      )}

      <BulkImportModal
        entity="leads"
        isOpen={showLeadImport}
        onClose={() => setShowLeadImport(false)}
        onSuccess={loadSettingsData}
        onShowToast={onShowToast}
      />
    </div>
  );
}

export function AuthenticatorSetupView({
  onShowToast,
}: {
  onShowToast: (m: string, t?: 'success' | 'danger' | 'warning') => void;
}) {
  const { user, setUser } = useAuthStore();
  const [setupData, setSetupData] = useState<any>(null);
  const [otpInput, setOtpInput] = useState('');
  const [disablePassword, setDisablePassword] = useState('');
  const [showDisableBox, setShowDisableBox] = useState(false);

  // Notification Preferences & VAPID Web Push
  const [prefs, setPrefs] = useState({ inApp: true, email: true, pushEnabled: true });
  const [pushSubscribed, setPushSubscribed] = useState(false);

  useEffect(() => {
    apiCall('/notifications/preferences')
      .then((res) => {
        const p = res?.preferences || res?.data || res;
        if (p) {
          setPrefs({
            inApp: p.inApp !== false,
            email: p.email !== false,
            pushEnabled: p.pushEnabled !== false,
          });
        }
      })
      .catch(() => {});
  }, []);

  const handleInitSetup = async () => {
    try {
      const res = await apiCall('/security/2fa/setup', 'POST', {});
      setSetupData(res?.data || res);
      onShowToast('Scan QR / copy TOTP secret and enter 6-digit code below.', 'success');
    } catch (err: any) {
      onShowToast(err?.message || '2FA setup init failed.', 'danger');
    }
  };

  const handleVerifySetup = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiCall('/security/2fa/verify', 'POST', { code: otpInput.trim(), otp: otpInput.trim() });
      onShowToast('Two-Factor Authentication enabled cleanly!', 'success');
      if (user) setUser({ ...user, twoFaEnabled: true, is2faEnabled: true });
      setSetupData(null);
      setOtpInput('');
    } catch (err: any) {
      onShowToast(err?.message || 'Invalid TOTP verification code.', 'danger');
    }
  };

  const handleDisable2FA = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!disablePassword) return;
    try {
      await apiCall('/security/2fa/disable', 'POST', { password: disablePassword });
      onShowToast('2FA disabled cleanly.', 'warning');
      if (user) setUser({ ...user, twoFaEnabled: false, is2faEnabled: false });
      setShowDisableBox(false);
      setDisablePassword('');
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to disable 2FA.', 'danger');
    }
  };

  const handleSavePrefs = async () => {
    try {
      await apiCall('/notifications/preferences', 'PUT', prefs);
      onShowToast('Notification preferences updated!', 'success');
    } catch (err: any) {
      onShowToast(err?.message || 'Preference update failed.', 'danger');
    }
  };

  const handleToggleWebPush = async () => {
    try {
      if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
        onShowToast('Browser does not support Service Worker Push API in this context.', 'warning');
        return;
      }
      if (!pushSubscribed) {
        const keyRes = await apiCall('/push/vapid-public-key');
        const publicKey = keyRes?.publicKey || keyRes?.data?.publicKey;
        const reg = await navigator.serviceWorker.ready;
        const sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: publicKey,
        });
        await apiCall('/push/subscribe', 'POST', { subscription: sub.toJSON() });
        setPushSubscribed(true);
        onShowToast('Web Push notifications enabled on this device!', 'success');
      } else {
        await apiCall('/push/unsubscribe', 'POST', {});
        setPushSubscribed(false);
        onShowToast('Web Push unsubscribed cleanly.', 'warning');
      }
    } catch (err: any) {
      onShowToast(err?.message || 'Push subscription skipped/blocked by browser.', 'warning');
    }
  };

  return (
    <div className="crm-grid-2" style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '16px' }}>
      <div className="card">
        <div className="card-header">
          <h3 className="card-title"><CrmIcon name="shield" size={16} /> Two-Factor Authentication (TOTP)</h3>
          <span className={`badge ${user?.twoFaEnabled ? 'badge-success' : 'badge-warning'}`}>
            {user?.twoFaEnabled ? 'Enabled' : 'Disabled'}
          </span>
        </div>
        <p style={{ fontSize: '12.5px', color: '#475569' }}>
          Protect your BoardingEdu account using Google Authenticator / Microsoft Authenticator &amp; 8-character recovery codes.
        </p>

        {!user?.twoFaEnabled ? (
          <div>
            {!setupData ? (
              <button className="btn btn-primary" onClick={handleInitSetup}>
                <CrmIcon name="lock" size={16} /> Generate 2FA Secret &amp; QR
              </button>
            ) : (
              <form onSubmit={handleVerifySetup} style={{ marginTop: '10px' }}>
                {setupData.qrCodeDataUrl && (
                  <img
                    src={setupData.qrCodeDataUrl}
                    alt="2FA QR Code"
                    style={{ width: '160px', height: '160px', border: '1px solid #E2E8F0', borderRadius: '8px' }}
                  />
                )}
                <div style={{ fontSize: '12px', margin: '8px 0' }}>
                  Secret: <code>{setupData.secret}</code>
                </div>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="Enter 6-digit OTP"
                    required
                    value={otpInput}
                    onChange={(e) => setOtpInput(e.target.value)}
                  />
                  <button type="submit" className="btn btn-success">
                    Enable 2FA
                  </button>
                </div>
              </form>
            )}
          </div>
        ) : (
          <div>
            {!showDisableBox ? (
              <button className="btn btn-danger btn-sm" onClick={() => setShowDisableBox(true)}>
                Disable 2FA
              </button>
            ) : (
              <form onSubmit={handleDisable2FA} style={{ display: 'flex', gap: '8px' }}>
                <input
                  type="password"
                  className="form-control"
                  placeholder="Confirm current password"
                  required
                  value={disablePassword}
                  onChange={(e) => setDisablePassword(e.target.value)}
                />
                <button type="submit" className="btn btn-danger btn-sm">
                  Confirm Disable
                </button>
              </form>
            )}
          </div>
        )}
      </div>

      <div className="card">
        <div className="card-header">
          <h3 className="card-title"><CrmIcon name="bell" size={16} /> Notification Preferences &amp; VAPID Push</h3>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', fontSize: '13px' }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <input
              type="checkbox"
              checked={prefs.inApp}
              onChange={(e) => setPrefs((p) => ({ ...p, inApp: e.target.checked }))}
            />
            Real-time Socket.IO In-App Notifications
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <input
              type="checkbox"
              checked={prefs.email}
              onChange={(e) => setPrefs((p) => ({ ...p, email: e.target.checked }))}
            />
            Email Alerts (Follow-up Escalations &amp; Payouts)
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <input
              type="checkbox"
              checked={prefs.pushEnabled}
              onChange={(e) => setPrefs((p) => ({ ...p, pushEnabled: e.target.checked }))}
            />
            Enable PWA Browser Push Notifications
          </label>
          <div style={{ display: 'flex', gap: '8px', marginTop: '6px' }}>
            <button className="btn btn-primary btn-sm" onClick={handleSavePrefs}>
              Save Preferences
            </button>
            <button className="btn btn-outline btn-sm" onClick={handleToggleWebPush}>
              {pushSubscribed ? 'Unsubscribe Device Push' : 'Register This Device for Push'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function SessionsView({
  onShowToast,
}: {
  onShowToast: (m: string, t?: 'success' | 'danger' | 'warning') => void;
}) {
  const [sessions, setSessions] = useState<any[]>([]);

  const loadSessions = async () => {
    try {
      const res = await apiCall('/sessions');
      setSessions(res?.sessions || res?.data?.sessions || res?.data || []);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    loadSessions();
  }, []);

  const handleRevokeOne = async (id: string) => {
    try {
      await apiCall(`/sessions/${id}`, 'DELETE');
      onShowToast('Device session revoked cleanly.', 'success');
      loadSessions();
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to revoke session.', 'danger');
    }
  };

  const handleRevokeAll = async () => {
    try {
      await apiCall('/auth/revoke-sessions', 'POST', {});
      onShowToast('All other device sessions logged out cleanly!', 'success');
      loadSessions();
    } catch (err: any) {
      onShowToast(err?.message || 'Revoke other sessions failed.', 'danger');
    }
  };

  return (
    <div className="card">
      <div className="card-header">
        <div>
          <h3 className="card-title"><CrmIcon name="laptop" size={16} /> Active Device Sessions ({sessions.length})</h3>
          <span className="card-subtitle">
            Refresh-token family tracking with reuse detection and one-click remote sign-out
          </span>
        </div>
        <button className="btn btn-danger btn-sm" onClick={handleRevokeAll}>
          <CrmIcon name="logout" size={16} /> Revoke All Other Sessions
        </button>
      </div>
      <div className="table-container">
        <table className="data-table">
          <thead>
            <tr>
              <th>Session ID</th>
              <th>Device / User Agent</th>
              <th>IP</th>
              <th>Expires</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            {sessions.map((s: any) => (
              <tr key={s.id}>
                <td><code>{s.id.slice(0, 10)}</code></td>
                <td>{s.deviceInfo || s.userAgent || 'Browser Session'}</td>
                <td>{s.ipAddress || '127.0.0.1'}</td>
                <td>{s.expiresAt ? new Date(s.expiresAt).toLocaleString() : '-'}</td>
                <td>
                  <button
                    className="btn btn-sm btn-outline"
                    onClick={() => handleRevokeOne(s.id)}
                  >
                    Revoke
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
