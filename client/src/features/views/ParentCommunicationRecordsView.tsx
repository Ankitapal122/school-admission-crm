import React, { useEffect, useMemo, useRef, useState } from 'react';
import { apiCall, getApiBase } from '../../lib/api';
import { useAuthStore } from '../../stores/authStore';
import CrmIcon from '../../components/CrmIcon';

interface Props {
  onShowToast: (msg: string, type?: 'success' | 'danger' | 'warning') => void;
}

const formatChatTime = (dt: any) => {
  if (!dt) return '';
  try {
    return new Date(dt).toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });
  } catch {
    return '';
  }
};

const formatRoleLabel = (role?: string) => {
  const r = String(role || '').toUpperCase();
  if (r === 'SUPER_ADMIN' || r === 'ADMIN') return 'Admin';
  if (r === 'SENIOR_MANAGER' || r === 'MANAGER' || r === 'SR_COUNSELLOR') return 'Manager';
  if (r === 'COUNSELLOR' || r === 'JR_COUNSELLOR') return 'Counsellor';
  return role || 'Staff';
};

export const ParentCommunicationRecordsView: React.FC<Props> = ({ onShowToast }) => {
  const { user, previewRole } = useAuthStore();
  const isAdminOnly = (previewRole || user?.role) === 'SUPER_ADMIN';
  const [logs, setLogs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [staffSearch, setStaffSearch] = useState('');
  const [selectedStaffId, setSelectedStaffId] = useState<string>('ALL');
  const [selectedYear, setSelectedYear] = useState<string>('ALL');
  const [staffMenuOpen, setStaffMenuOpen] = useState(false);
  const [yearMenuOpen, setYearMenuOpen] = useState(false);
  const staffDropdownRef = useRef<HTMLDivElement | null>(null);
  const yearDropdownRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (staffDropdownRef.current && !staffDropdownRef.current.contains(e.target as Node)) {
        setStaffMenuOpen(false);
      }
      if (yearDropdownRef.current && !yearDropdownRef.current.contains(e.target as Node)) {
        setYearMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);
  const [directionFilter, setDirectionFilter] = useState<'all' | 'inbound' | 'outbound'>('all');
  const [selectedThreadKey, setSelectedThreadKey] = useState<string>('');
  const [lifetimeMessages, setLifetimeMessages] = useState<any[] | null>(null);
  const [loadingLifetime, setLoadingLifetime] = useState(false);
  const [exportingExcel, setExportingExcel] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<
    | { kind: 'thread'; thread: any }
    | { kind: 'message'; msg: any; thread: any }
    | null
  >(null);
  const [deletingChat, setDeletingChat] = useState(false);

  const loadLogs = async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await apiCall('/whatsapp/log', 'GET', null, { skipCache: true });
      const list = Array.isArray(res) ? res : (res?.logs || res?.items || res?.data || []);
      setLogs(list);
    } catch (err: any) {
      if (!silent) onShowToast(err?.message || 'Failed to load parent communication records.', 'danger');
    } finally {
      if (!silent) setLoading(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeletingChat(true);
    try {
      if (deleteTarget.kind === 'thread') {
        const th = deleteTarget.thread;
        const msgIds = (th.messages || []).map((m: any) => m.id).filter(Boolean);
        const res = await apiCall('/whatsapp/chat-records/thread', 'DELETE', {
          leadId: th.leadId || undefined,
          phone: th.phone || undefined,
          logIds: msgIds,
        });
        const count = res?.deletedCount ?? res?.data?.deletedCount ?? msgIds.length;
        const deletedSet = new Set(msgIds);
        setLogs((prev) => prev.filter((lg: any) => !deletedSet.has(lg.id)));
        if (activeThread?.key === th.key) {
          setLifetimeMessages(null);
          setSelectedThreadKey('');
        }
        onShowToast(`Parent chat deleted (${count} message${count === 1 ? '' : 's'} removed).`, 'success');
      } else {
        const { msg } = deleteTarget;
        if (msg?.id) {
          await apiCall(`/whatsapp/log/${msg.id}`, 'DELETE');
          setLogs((prev) => prev.filter((lg: any) => lg.id !== msg.id));
          setLifetimeMessages((prev) => (prev ? prev.filter((m: any) => m.id !== msg.id) : prev));
        }
        onShowToast('Message deleted from Parent Communication.', 'success');
      }
      setDeleteTarget(null);
      await loadLogs(true);
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to delete chat record.', 'danger');
    } finally {
      setDeletingChat(false);
    }
  };

  useEffect(() => {
    loadLogs(false);
    const timer = setInterval(() => loadLogs(true), 12000);
    return () => clearInterval(timer);
  }, []);

  // Build unique list of all Staff (Admin / Manager / Counsellor) who have chats — scales cleanly to 500+ managers
  const staffDirectory = useMemo(() => {
    const map = new Map<string, { id: string; name: string; role: string; count: number }>();
    for (const lg of logs) {
      const candidates = [
        lg.sender,
        lg.lead?.assignedManager,
        lg.lead?.assignedCounsellor,
      ].filter((u: any) => u?.id && u?.fullName);

      const seenInLog = new Set<string>();
      for (const u of candidates) {
        if (seenInLog.has(u.id)) continue;
        seenInLog.add(u.id);
        if (!map.has(u.id)) {
          map.set(u.id, {
            id: u.id,
            name: u.fullName,
            role: formatRoleLabel(u.role),
            count: 0,
          });
        }
        map.get(u.id)!.count += 1;
      }
    }
    return Array.from(map.values()).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }, [logs]);

  const filteredStaffOptions = useMemo(() => {
    const q = staffSearch.trim().toLowerCase();
    if (!q) return staffDirectory;
    return staffDirectory.filter(
      (s) => s.name.toLowerCase().includes(q) || s.role.toLowerCase().includes(q),
    );
  }, [staffDirectory, staffSearch]);

  // Normalize logs
  const normalizedLogs = useMemo(() => {
    return logs.map((lg: any, idx: number) => {
      const phone = String(lg.recipientMobile || lg.lead?.parentPhone || '').trim();
      const studentName = lg.lead?.studentName || '';
      const parentName = lg.lead?.parentName || '';
      const leadNumber = lg.lead?.leadNumber || '';
      const body = String(lg.messageBody || lg.message || lg.notes || '').trim();
      const direction = String(lg.direction || 'outbound').toLowerCase() === 'inbound' ? 'inbound' : 'outbound';
      const sentAt = lg.sentAt || lg.createdAt || null;
      const senderName = lg.sender?.fullName || 'Super Admin';
      const senderRole = formatRoleLabel(lg.sender?.role);
      const staffIds = [
        lg.sentBy,
        lg.sender?.id,
        lg.lead?.assignedManager?.id,
        lg.lead?.assignedCounsellor?.id,
      ].filter(Boolean);
      const threadKey = lg.leadId || lg.lead?.id || phone.replace(/\D/g, '').slice(-10) || `row-${idx}`;
      return {
        ...lg,
        _phone: phone,
        _studentName: studentName,
        _parentName: parentName,
        _leadNumber: leadNumber,
        _body: body,
        _direction: direction,
        _sentAt: sentAt,
        _senderName: senderName,
        _senderRole: senderRole,
        _staffIds: staffIds,
        _threadKey: threadKey,
      };
    });
  }, [logs]);

  // Available years across all chats (so Admin can view Full Lifetime or filter by any year)
  const availableYears = useMemo(() => {
    const yrs = new Set<string>();
    for (const lg of normalizedLogs) {
      if (lg._sentAt) {
        const y = new Date(lg._sentAt).getFullYear();
        if (!isNaN(y)) yrs.add(String(y));
      }
    }
    return Array.from(yrs).sort((a, b) => Number(b) - Number(a));
  }, [normalizedLogs]);

  // Filter logs by selected staff, year, direction, and search
  const filteredLogs = useMemo(() => {
    return normalizedLogs.filter((lg: any) => {
      if (selectedStaffId !== 'ALL' && !lg._staffIds.includes(selectedStaffId)) return false;
      if (selectedYear !== 'ALL' && lg._sentAt) {
        const y = String(new Date(lg._sentAt).getFullYear());
        if (y !== selectedYear) return false;
      }
      if (directionFilter !== 'all' && lg._direction !== directionFilter) return false;
      const q = searchQuery.trim().toLowerCase();
      if (!q) return true;
      const hay = `${lg._studentName} ${lg._parentName} ${lg._leadNumber} ${lg._phone} ${lg._body} ${lg._senderName} ${lg._senderRole}`.toLowerCase();
      return hay.includes(q);
    });
  }, [normalizedLogs, selectedStaffId, selectedYear, directionFilter, searchQuery]);

  // Group into parent conversation threads
  const threads = useMemo(() => {
    const map = new Map<string, any>();
    for (const lg of filteredLogs) {
      const key = lg._threadKey;
      if (!map.has(key)) {
        map.set(key, {
          key,
          leadId: lg.leadId || lg.lead?.id || '',
          lead: lg.lead || null,
          leadNumber: lg._leadNumber,
          studentName: lg._studentName,
          parentName: lg._parentName,
          phone: lg._phone,
          messages: [],
          staffHandlers: new Set<string>(),
          inboundCount: 0,
          outboundCount: 0,
          lastSentAt: lg._sentAt,
          lastBody: lg._body,
        });
      }
      const th = map.get(key)!;
      th.messages.push(lg);
      if (lg._direction === 'inbound') th.inboundCount += 1;
      else th.outboundCount += 1;
      if (lg._senderName) th.staffHandlers.add(`${lg._senderName} (${lg._senderRole})`);
      if (lg.lead?.assignedManager?.fullName) {
        th.staffHandlers.add(`${lg.lead.assignedManager.fullName} (Manager)`);
      }
      if (lg.lead?.assignedCounsellor?.fullName) {
        th.staffHandlers.add(`${lg.lead.assignedCounsellor.fullName} (Counsellor)`);
      }
      if (!th.lead && lg.lead) th.lead = lg.lead;
      if (!th.studentName && lg._studentName) th.studentName = lg._studentName;
      if (!th.parentName && lg._parentName) th.parentName = lg._parentName;
      if (!th.leadNumber && lg._leadNumber) th.leadNumber = lg._leadNumber;
      if (!th.phone && lg._phone) th.phone = lg._phone;
    }

    const list = Array.from(map.values());
    list.forEach((th) => {
      th.messages.sort((a: any, b: any) => new Date(a._sentAt || 0).getTime() - new Date(b._sentAt || 0).getTime());
      const latest = th.messages[th.messages.length - 1];
      th.lastSentAt = latest?._sentAt || th.lastSentAt;
      th.lastBody = latest?._body || th.lastBody;
      th.handlersList = Array.from(th.staffHandlers);
    });
    list.sort((a, b) => new Date(b.lastSentAt || 0).getTime() - new Date(a.lastSentAt || 0).getTime());
    return list;
  }, [filteredLogs]);

  const activeThreadBase = useMemo(
    () => threads.find((t) => t.key === selectedThreadKey) || threads[0] || null,
    [threads, selectedThreadKey],
  );

  // Fetch 100% unlimited lifetime chat history for the active parent/lead (Day 1 to Future — Full Year+)
  useEffect(() => {
    const leadId = activeThreadBase?.leadId;
    if (!leadId) {
      setLifetimeMessages(null);
      return;
    }
    let cancelled = false;
    setLoadingLifetime(true);
    apiCall(`/whatsapp/chat-records/${leadId}`)
      .then((res) => {
        if (cancelled) return;
        const raw = Array.isArray(res) ? res : (res?.logs || res?.data || []);
        const normalized = raw.map((lg: any, idx: number) => {
          const phone = String(lg.recipientMobile || lg.lead?.parentPhone || '').trim();
          const direction = String(lg.direction || 'outbound').toLowerCase() === 'inbound' ? 'inbound' : 'outbound';
          return {
            ...lg,
            _phone: phone,
            _studentName: lg.lead?.studentName || activeThreadBase.studentName || '',
            _parentName: lg.lead?.parentName || activeThreadBase.parentName || '',
            _leadNumber: lg.lead?.leadNumber || activeThreadBase.leadNumber || '',
            _body: String(lg.messageBody || lg.message || lg.notes || '').trim(),
            _direction: direction,
            _sentAt: lg.sentAt || lg.createdAt || null,
            _senderName: lg.sender?.fullName || 'Super Admin',
            _senderRole: formatRoleLabel(lg.sender?.role),
            _threadKey: activeThreadBase.key || `lt-${idx}`,
          };
        });
        setLifetimeMessages(normalized);
      })
      .catch(() => {
        if (!cancelled) setLifetimeMessages(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingLifetime(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeThreadBase?.leadId, logs.length]);

  const activeThread = useMemo(() => {
    if (!activeThreadBase) return null;
    if (!lifetimeMessages || lifetimeMessages.length === 0) return activeThreadBase;
    const filteredLifetime = lifetimeMessages.filter((m: any) => {
      if (selectedYear !== 'ALL' && m._sentAt) {
        if (String(new Date(m._sentAt).getFullYear()) !== selectedYear) return false;
      }
      if (directionFilter !== 'all' && m._direction !== directionFilter) return false;
      return true;
    });
    return {
      ...activeThreadBase,
      messages: filteredLifetime,
      lastSentAt: filteredLifetime[filteredLifetime.length - 1]?._sentAt || activeThreadBase.lastSentAt,
    };
  }, [activeThreadBase, lifetimeMessages, selectedYear, directionFilter]);

  const formatDateDivider = (dt: any) => {
    if (!dt) return '';
    try {
      return new Date(dt).toLocaleDateString('en-IN', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      });
    } catch {
      return '';
    }
  };

  // Build Full Text Record (.txt) string for active conversation
  const activeFullText = useMemo(() => {
    if (!activeThread) return '';
    return activeThread.messages
      .map((m: any) => {
        const ts = formatChatTime(m._sentAt);
        const speaker =
          m._direction === 'inbound'
            ? `Parent (${activeThread.parentName || 'Parent'})`
            : `CRM (${m._senderName} - ${m._senderRole})`;
        return `[${ts}] ${speaker}: ${m._body || '(No text)'}`;
      })
      .join('\n\n');
  }, [activeThread]);

  // Auto-extract Important Key Points for Excel Record Table (Right Panel B)
  const extractedKeyPoints = useMemo(() => {
    if (!activeThread) return [];
    const lead = activeThread.lead || {};
    const allText = activeThread.messages.map((m: any) => String(m._body || '')).join('\n');
    const parentReplies = activeThread.messages
      .filter((m: any) => m._direction === 'inbound')
      .map((m: any) => String(m._body || '').trim())
      .filter(Boolean);

    const grade = lead.applyingForGrade || lead.classGrade || '';
    const board = lead.preferredBoard || '';
    const classBoard =
      [grade ? `Class ${String(grade).replace(/^class\s*/i, '')}` : '', board ? `(${board})` : '']
        .filter(Boolean)
        .join(' ') || 'Not specified';

    const budgetMatch = allText.match(
      /(?:₹\s*\d[\d.,]*\s*(?:L|Lakh|Lakhs)?(?:\s*[-–to]+\s*₹?\s*\d[\d.,]*\s*(?:L|Lakh|Lakhs)?)?|\d+(?:\.\d+)?\s*(?:-|to)\s*\d+(?:\.\d+)?\s*(?:lakh|lakhs|L))/i,
    );
    const budgetRange = lead.annualBudget || (budgetMatch ? budgetMatch[0] : 'Not specified');

    const shortlisted = (lead.shortlists || []).map((s: any) => s.school?.name).filter(Boolean);
    const preferredSchools =
      shortlisted.length > 0
        ? shortlisted.join(', ')
        : lead.preferredLocation || lead.city || 'Not shortlisted yet';

    const keyReq =
      parentReplies.length > 0
        ? parentReplies.slice(-2).join(' | ').slice(0, 140)
        : lead.parentRequirements || lead.notes || 'Boarding school admission guidance';

    const visitMention = parentReplies.find((r: string) => /visit|saturday|sunday|tomorrow|call|meet/i.test(r));
    const nextFollowUp = lead.nextFollowUpDate
      ? new Date(lead.nextFollowUpDate).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
      : visitMention
      ? visitMention.slice(0, 60)
      : 'Pending Schedule';

    return [
      { field: 'Handled By (Staff)', value: activeThread.handlersList.join(', ') || 'Super Admin' },
      { field: 'Student Name', value: activeThread.studentName || 'N/A' },
      { field: 'Class/Board', value: classBoard },
      { field: 'Budget Range', value: budgetRange },
      { field: 'Preferred Schools', value: preferredSchools },
      { field: 'Key Requirements', value: keyReq },
      { field: 'Next Follow-up', value: nextFollowUp },
      { field: 'Last Interaction', value: formatChatTime(activeThread.lastSentAt) || 'N/A' },
    ];
  }, [activeThread]);

  const handleDownloadTxt = (allFiltered = false) => {
    let content = '';
    let filename = 'Parent_Communication_Full_Record.txt';

    if (!allFiltered && activeThread) {
      content =
        `BOARDINGEDU CRM - FULL WHATSAPP CHAT RECORD\n` +
        `==================================================\n` +
        `Lead ID       : ${activeThread.leadNumber || 'N/A'}\n` +
        `Parent Name   : ${activeThread.parentName || 'Parent'}\n` +
        `Student Name  : ${activeThread.studentName || 'N/A'}\n` +
        `Phone         : ${activeThread.phone || 'N/A'}\n` +
        `Handled By    : ${activeThread.handlersList.join(', ') || 'Admin'}\n` +
        `Total Messages: ${activeThread.messages.length}\n` +
        `==================================================\n\n` +
        activeFullText;
      const safeName = (activeThread.parentName || 'Parent').replace(/[^a-z0-9]/gi, '_');
      filename = `Chat_${activeThread.leadNumber || 'Record'}_${safeName}.txt`;
    } else {
      content = threads
        .map((th) => {
          const msgs = th.messages
            .map((m: any) => {
              const ts = formatChatTime(m._sentAt);
              const speaker =
                m._direction === 'inbound'
                  ? `Parent (${th.parentName || 'Parent'})`
                  : `CRM (${m._senderName} - ${m._senderRole})`;
              return `[${ts}] ${speaker}: ${m._body || '(No text)'}`;
            })
            .join('\n');
          return `=== ${th.leadNumber || 'Lead'} | ${th.parentName || 'Parent'} (${th.studentName || 'Student'}) | ${th.phone} | Staff: ${th.handlersList.join(', ')} ===\n${msgs}`;
        })
        .join('\n\n--------------------------------------------------\n\n');
    }

    if (!content.trim()) {
      onShowToast('No chat text available to download.', 'warning');
      return;
    }
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    onShowToast(`Downloaded ${filename}!`, 'success');
  };

  const handleDownloadExcel = async (singleLeadOnly = false) => {
    setExportingExcel(true);
    try {
      const params = new URLSearchParams();
      if (singleLeadOnly && activeThread?.leadId) {
        params.set('lead_id', activeThread.leadId);
      } else if (selectedStaffId !== 'ALL') {
        params.set('staff_id', selectedStaffId);
      }
      const token =
        useAuthStore.getState().accessToken ||
        localStorage.getItem('crm_token') ||
        localStorage.getItem('access_token');
      const resp = await fetch(`${getApiBase()}/whatsapp/chat-records/export-excel?${params.toString()}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!resp.ok) throw new Error('Excel export failed');
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const filename =
        singleLeadOnly && activeThread?.leadNumber
          ? `KeyPoints_${activeThread.leadNumber}.xlsx`
          : 'Parent_Communication_Key_Points.xlsx';
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      onShowToast(`Excel report (${filename}) downloaded!`, 'success');
    } catch (err: any) {
      onShowToast(err?.message || 'Could not export Excel file.', 'danger');
    } finally {
      setExportingExcel(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
      <div className="card" style={{ padding: '20px' }}>
        {/* Header Bar matching Reference Design */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-start',
            gap: '14px',
            flexWrap: 'wrap',
            marginBottom: '16px',
            paddingBottom: '14px',
            borderBottom: '1px solid #E2E8F0',
          }}
        >
          <div>
            <h2
              style={{
                fontSize: '18px',
                fontWeight: 800,
                color: '#0F172A',
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                margin: 0,
              }}
            >
              <CrmIcon name="message-square" size={19} color="#2563EB" />
              Parent WhatsApp Chat History &amp; Logs ({filteredLogs.length})
              <span
                style={{
                  fontSize: '10.5px',
                  fontWeight: 800,
                  background: '#FEF3C7',
                  color: '#92400E',
                  border: '1px solid #FDE68A',
                  padding: '2px 8px',
                  borderRadius: '999px',
                }}
              >
                ADMIN &amp; MANAGER
              </span>
            </h2>
            <p style={{ fontSize: '12.5px', color: '#64748B', margin: '4px 0 0 0' }}>
              Full record of all Admin, Manager &amp; Counsellor WhatsApp chats and parent replies — with Full Text (.txt) &amp; Key Points Excel (.xlsx) export
            </p>
          </div>

          <div className="comm-header-actions">
            <button
              type="button"
              className="btn btn-sm btn-outline"
              style={{ borderColor: '#93C5FD', color: '#1D4ED8', fontWeight: 700 }}
              onClick={() => handleDownloadTxt(true)}
            >
              <CrmIcon name="download" size={14} color="#1D4ED8" />
              <span>Download Full Text Record (.txt)</span>
            </button>
            <button
              type="button"
              className="btn btn-sm"
              disabled={exportingExcel}
              style={{
                background: '#15803D',
                color: '#FFFFFF',
                border: 'none',
                fontWeight: 700,
              }}
              onClick={() => handleDownloadExcel(false)}
            >
              <CrmIcon name="file-spreadsheet" size={14} color="#FFFFFF" />
              <span>{exportingExcel ? 'Exporting...' : 'Export Important Points to Excel (.xlsx)'}</span>
            </button>
            <button
              type="button"
              className="btn btn-sm btn-outline"
              onClick={() => {
                loadLogs(false);
                onShowToast('Parent communication records refreshed!', 'success');
              }}
            >
              <CrmIcon name="refresh" size={14} />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {/* Staff / Manager Filter + Search Bar (Scales cleanly to 500+ Managers/Counsellors) */}
        <div
          className="comm-toolbar-wrap"
          style={{
            display: 'flex',
            gap: '10px',
            flexWrap: 'wrap',
            alignItems: 'center',
            marginBottom: '16px',
            background: '#F8FAFC',
            padding: '12px',
            borderRadius: '10px',
            border: '1px solid #E2E8F0',
          }}
        >
          <input
            type="text"
            className="form-control"
            style={{ flex: '1 1 220px', minWidth: '180px' }}
            placeholder="Search parent, student, Lead ID, phone, or chat text..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />

          <div className="comm-filter-group" style={{ display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap', flex: '1 1 260px', minWidth: '220px' }}>
            <input
              type="text"
              className="form-control"
              style={{ width: '130px', fontSize: '12px' }}
              placeholder="Find manager..."
              value={staffSearch}
              onChange={(e) => setStaffSearch(e.target.value)}
            />
            <div ref={staffDropdownRef} style={{ position: 'relative', flex: '1 1 180px', minWidth: 0 }}>
              <button
                type="button"
                className="form-control"
                onClick={() => {
                  setStaffMenuOpen((v) => !v);
                  setYearMenuOpen(false);
                }}
                style={{
                  width: '100%',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '6px',
                  fontSize: '12.5px',
                  fontWeight: 600,
                  textAlign: 'left',
                  cursor: 'pointer',
                  background: '#FFFFFF',
                  color: '#0F172A',
                }}
              >
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {selectedStaffId === 'ALL'
                    ? `All Staff / Managers (${staffDirectory.length})`
                    : (() => {
                        const found = staffDirectory.find((s) => s.id === selectedStaffId);
                        return found ? `${found.name} (${found.role}) — ${found.count} msgs` : 'Selected Staff';
                      })()}
                </span>
                <CrmIcon name="chevron-down" size={14} color="#475569" />
              </button>
              {staffMenuOpen && (
                <div
                  style={{
                    position: 'absolute',
                    left: 0,
                    right: 0,
                    top: 'calc(100% + 4px)',
                    background: '#FFFFFF',
                    border: '1px solid #CBD5E1',
                    borderRadius: '10px',
                    boxShadow: '0 10px 24px rgba(15, 23, 42, 0.14)',
                    maxHeight: '240px',
                    overflowY: 'auto',
                    zIndex: 80,
                    padding: '4px',
                  }}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedStaffId('ALL');
                      setStaffMenuOpen(false);
                    }}
                    style={{
                      width: '100%',
                      textAlign: 'left',
                      padding: '8px 10px',
                      border: 'none',
                      borderRadius: '7px',
                      background: selectedStaffId === 'ALL' ? '#EFF6FF' : 'transparent',
                      color: selectedStaffId === 'ALL' ? '#1D4ED8' : '#0F172A',
                      fontWeight: selectedStaffId === 'ALL' ? 700 : 500,
                      fontSize: '12.5px',
                      cursor: 'pointer',
                      whiteSpace: 'normal',
                      wordBreak: 'break-word',
                    }}
                  >
                    All Staff / Managers ({staffDirectory.length})
                  </button>
                  {filteredStaffOptions.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => {
                        setSelectedStaffId(s.id);
                        setStaffMenuOpen(false);
                      }}
                      style={{
                        width: '100%',
                        textAlign: 'left',
                        padding: '8px 10px',
                        border: 'none',
                        borderRadius: '7px',
                        background: selectedStaffId === s.id ? '#EFF6FF' : 'transparent',
                        color: selectedStaffId === s.id ? '#1D4ED8' : '#0F172A',
                        fontWeight: selectedStaffId === s.id ? 700 : 500,
                        fontSize: '12.5px',
                        cursor: 'pointer',
                        whiteSpace: 'normal',
                        wordBreak: 'break-word',
                      }}
                    >
                      {s.name} ({s.role}) — {s.count} msgs
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div ref={yearDropdownRef} style={{ position: 'relative', flex: '0 1 165px', minWidth: '140px' }}>
              <button
                type="button"
                className="form-control"
                onClick={() => {
                  setYearMenuOpen((v) => !v);
                  setStaffMenuOpen(false);
                }}
                style={{
                  width: '100%',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '6px',
                  fontSize: '12.5px',
                  fontWeight: 600,
                  textAlign: 'left',
                  cursor: 'pointer',
                  background: '#FFFFFF',
                  color: '#0F172A',
                }}
              >
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {selectedYear === 'ALL' ? 'All Years (Lifetime)' : `Year ${selectedYear}`}
                </span>
                <CrmIcon name="chevron-down" size={14} color="#475569" />
              </button>
              {yearMenuOpen && (
                <div
                  style={{
                    position: 'absolute',
                    left: 0,
                    right: 0,
                    top: 'calc(100% + 4px)',
                    background: '#FFFFFF',
                    border: '1px solid #CBD5E1',
                    borderRadius: '10px',
                    boxShadow: '0 10px 24px rgba(15, 23, 42, 0.14)',
                    maxHeight: '220px',
                    overflowY: 'auto',
                    zIndex: 80,
                    padding: '4px',
                  }}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedYear('ALL');
                      setYearMenuOpen(false);
                    }}
                    style={{
                      width: '100%',
                      textAlign: 'left',
                      padding: '8px 10px',
                      border: 'none',
                      borderRadius: '7px',
                      background: selectedYear === 'ALL' ? '#EFF6FF' : 'transparent',
                      color: selectedYear === 'ALL' ? '#1D4ED8' : '#0F172A',
                      fontWeight: selectedYear === 'ALL' ? 700 : 500,
                      fontSize: '12.5px',
                      cursor: 'pointer',
                    }}
                  >
                    All Years (Lifetime)
                  </button>
                  {availableYears.map((yr) => (
                    <button
                      key={yr}
                      type="button"
                      onClick={() => {
                        setSelectedYear(yr);
                        setYearMenuOpen(false);
                      }}
                      style={{
                        width: '100%',
                        textAlign: 'left',
                        padding: '8px 10px',
                        border: 'none',
                        borderRadius: '7px',
                        background: selectedYear === yr ? '#EFF6FF' : 'transparent',
                        color: selectedYear === yr ? '#1D4ED8' : '#0F172A',
                        fontWeight: selectedYear === yr ? 700 : 500,
                        fontSize: '12.5px',
                        cursor: 'pointer',
                      }}
                    >
                      Year {yr}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
            {(
              [
                { id: 'all', label: `All (${normalizedLogs.length})` },
                { id: 'inbound', label: `Parent Replies (${normalizedLogs.filter((x) => x._direction === 'inbound').length})` },
                { id: 'outbound', label: `Sent (${normalizedLogs.filter((x) => x._direction === 'outbound').length})` },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                className={`btn btn-sm ${directionFilter === f.id ? 'btn-primary' : 'btn-outline'}`}
                onClick={() => setDirectionFilter(f.id)}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        {/* Main 3-Column Layout */}
        {loading ? (
          <div style={{ textAlign: 'center', padding: '40px', color: '#64748B' }}>
            Loading all parent communication records...
          </div>
        ) : threads.length === 0 ? (
          <div
            style={{
              textAlign: 'center',
              padding: '36px 16px',
              background: '#F8FAFC',
              borderRadius: '12px',
              border: '1px dashed #CBD5E1',
              color: '#64748B',
              fontSize: '13px',
            }}
          >
            No parent WhatsApp conversations found for the selected filter.
          </div>
        ) : (
          <div
            className="comm-3col-grid"
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 280px), 1fr))',
              gap: '14px',
              alignItems: 'stretch',
            }}
          >
            {/* COLUMN 1: PARENT CONVERSATIONS LIST */}
            <div
              style={{
                border: '1px solid #E2E8F0',
                borderRadius: '12px',
                background: '#FFFFFF',
                display: 'flex',
                flexDirection: 'column',
                maxHeight: '600px',
                overflow: 'hidden',
              }}
            >
              <div
                style={{
                  padding: '11px 14px',
                  borderBottom: '1px solid #E2E8F0',
                  background: '#F8FAFC',
                  fontSize: '11.5px',
                  fontWeight: 800,
                  color: '#475569',
                  textTransform: 'uppercase',
                  letterSpacing: '0.4px',
                }}
              >
                PARENT CONVERSATIONS ({threads.length})
              </div>
              <div style={{ overflowY: 'auto', flex: 1 }}>
                {threads.map((th) => {
                  const isSelected = activeThread?.key === th.key;
                  return (
                    <div
                      key={th.key}
                      onClick={() => setSelectedThreadKey(th.key)}
                      style={{
                        padding: '12px 14px',
                        borderBottom: '1px solid #F1F5F9',
                        cursor: 'pointer',
                        background: isSelected ? '#EFF6FF' : '#FFFFFF',
                        borderLeft: isSelected ? '4px solid #2563EB' : '4px solid transparent',
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                        <strong style={{ fontSize: '13.5px', color: '#0F172A' }}>
                          {th.parentName || 'Parent'}
                          {th.studentName ? ` (${th.studentName})` : ''}
                        </strong>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
                          <span
                            style={{
                              fontSize: '11px',
                              fontWeight: 700,
                              background: '#E2E8F0',
                              color: '#334155',
                              padding: '2px 8px',
                              borderRadius: '999px',
                            }}
                          >
                            {th.messages.length} msgs
                          </span>
                          {isAdminOnly && (
                            <button
                              type="button"
                              title="Delete Parent Chat"
                              onClick={(e) => {
                                e.stopPropagation();
                                setDeleteTarget({ kind: 'thread', thread: th });
                              }}
                              style={{
                                width: '26px',
                                height: '26px',
                                borderRadius: '7px',
                                border: '1px solid #FECACA',
                                background: '#FEF2F2',
                                color: '#DC2626',
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                cursor: 'pointer',
                              }}
                            >
                              <CrmIcon name="trash" size={13} color="#DC2626" />
                            </button>
                          )}
                        </div>
                      </div>

                      <div style={{ fontSize: '11.5px', color: '#64748B', marginTop: '3px', display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                        {th.leadNumber && <span style={{ color: '#2563EB', fontWeight: 700 }}>{th.leadNumber}</span>}
                        {th.phone && <span>{th.phone}</span>}
                      </div>

                      {th.handlersList.length > 0 && (
                        <div style={{ marginTop: '4px', display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                          {th.handlersList.slice(0, 2).map((h: string, idx: number) => (
                            <span
                              key={idx}
                              style={{
                                fontSize: '10px',
                                fontWeight: 700,
                                background: '#F1F5F9',
                                color: '#334155',
                                border: '1px solid #CBD5E1',
                                padding: '1px 6px',
                                borderRadius: '6px',
                              }}
                            >
                              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                <CrmIcon name="user" size={12} /> {h}
                              </span>
                            </span>
                          ))}
                        </div>
                      )}

                      <div
                        style={{
                          fontSize: '12px',
                          color: '#475569',
                          marginTop: '6px',
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                        }}
                      >
                        {th.lastBody || '(No message text)'}
                      </div>
                      <div style={{ fontSize: '10.5px', color: '#94A3B8', marginTop: '4px', display: 'flex', justifyContent: 'space-between' }}>
                        <span>{formatChatTime(th.lastSentAt)}</span>
                        {th.inboundCount > 0 && (
                          <span style={{ color: '#15803D', fontWeight: 700 }}>{th.inboundCount} Parent Reply</span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* COLUMN 2: FULL WHATSAPP CHAT TRANSCRIPT */}
            {activeThread && (
              <div
                style={{
                  border: '1px solid #E2E8F0',
                  borderRadius: '12px',
                  background: '#F0F2F5',
                  display: 'flex',
                  flexDirection: 'column',
                  maxHeight: '600px',
                  overflow: 'hidden',
                }}
              >
                <div
                  style={{
                    padding: '12px 16px',
                    background: '#0F172A',
                    color: '#FFFFFF',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: '10px',
                    flexWrap: 'wrap',
                  }}
                >
                  <div>
                    <div style={{ fontSize: '14px', fontWeight: 800 }}>
                      {activeThread.parentName || 'Parent'}
                      {activeThread.studentName ? ` • Student: ${activeThread.studentName}` : ''}
                    </div>
                    <div style={{ fontSize: '11.5px', color: '#CBD5E1', marginTop: '2px' }}>
                      {activeThread.leadNumber ? `${activeThread.leadNumber} • ` : ''}
                      {activeThread.phone || 'Phone N/A'} • {activeThread.messages.length} total message(s)
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    {activeThread.phone && (
                      <a
                        href={`https://wa.me/${activeThread.phone.replace(/\D/g, '')}`}
                        target="_blank"
                        rel="noreferrer"
                        className="btn btn-sm btn-success"
                        style={{ textDecoration: 'none', fontWeight: 700 }}
                      >
                        Open WhatsApp
                      </a>
                    )}
                    {isAdminOnly && (
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        onClick={() => setDeleteTarget({ kind: 'thread', thread: activeThread })}
                        style={{
                          fontWeight: 700,
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '5px',
                          background: '#DC2626',
                          color: '#FFFFFF',
                          border: 'none',
                        }}
                      >
                        <CrmIcon name="trash" size={13} color="#FFFFFF" /> Delete Chat
                      </button>
                    )}
                  </div>
                </div>

                <div
                  style={{
                    padding: '14px',
                    overflowY: 'auto',
                    flex: 1,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '10px',
                  }}
                >
                  {loadingLifetime && (
                    <div style={{ textAlign: 'center', fontSize: '11.5px', color: '#64748B', padding: '4px 0' }}>
                      Syncing full lifetime history...
                    </div>
                  )}
                  {activeThread.messages.map((msg: any, mIdx: number) => {
                    const isInbound = msg._direction === 'inbound';
                    const currDay = formatDateDivider(msg._sentAt);
                    const prevDay = mIdx > 0 ? formatDateDivider(activeThread.messages[mIdx - 1]?._sentAt) : '';
                    const showDateDivider = currDay && currDay !== prevDay;
                    return (
                      <React.Fragment key={msg.id || mIdx}>
                        {showDateDivider && (
                          <div style={{ textAlign: 'center', margin: '4px 0' }}>
                            <span
                              style={{
                                display: 'inline-block',
                                fontSize: '10.5px',
                                fontWeight: 700,
                                color: '#475569',
                                background: '#E2E8F0',
                                padding: '2px 10px',
                                borderRadius: '999px',
                              }}
                            >
                              {currDay}
                            </span>
                          </div>
                        )}
                        <div
                          style={{
                            display: 'flex',
                            justifyContent: isInbound ? 'flex-start' : 'flex-end',
                          }}
                        >
                          <div
                            style={{
                              maxWidth: '90%',
                              background: isInbound ? '#FFFFFF' : '#DCFCE7',
                              border: isInbound ? '1px solid #CBD5E1' : '1px solid #86EFAC',
                              borderRadius: isInbound ? '12px 12px 12px 3px' : '12px 12px 3px 12px',
                              padding: '10px 13px',
                              boxShadow: '0 1px 2px rgba(15, 23, 42, 0.06)',
                            }}
                          >
                            <div
                              style={{
                                display: 'flex',
                                justifyContent: 'space-between',
                                alignItems: 'center',
                                gap: '10px',
                                marginBottom: '5px',
                                fontSize: '11px',
                                fontWeight: 700,
                                color: isInbound ? '#1D4ED8' : '#15803D',
                              }}
                            >
                              <span>
                                {isInbound
                                  ? `${activeThread.parentName || 'Parent'}`
                                  : `${msg._senderRole} / ${msg._senderName}`}
                              </span>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                <span
                                  style={{
                                    fontSize: '9.5px',
                                    padding: '1px 6px',
                                    borderRadius: '999px',
                                    background: isInbound ? '#DBEAFE' : '#BBF7D0',
                                    color: isInbound ? '#1E40AF' : '#166534',
                                    textTransform: 'uppercase',
                                  }}
                                >
                                  {isInbound ? 'PARENT' : (msg.status || 'SENT')}
                                </span>
                                {isAdminOnly && msg.id && (
                                  <button
                                    type="button"
                                    title="Delete this message"
                                    onClick={() => setDeleteTarget({ kind: 'message', msg, thread: activeThread })}
                                    style={{
                                      border: 'none',
                                      background: 'transparent',
                                      cursor: 'pointer',
                                      padding: '2px',
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      opacity: 0.72,
                                    }}
                                  >
                                    <CrmIcon name="trash" size={11.5} color="#DC2626" />
                                  </button>
                                )}
                              </div>
                            </div>
                            <div
                              style={{
                                fontSize: '12.5px',
                                color: '#0F172A',
                                lineHeight: 1.5,
                                whiteSpace: 'pre-wrap',
                                wordBreak: 'break-word',
                              }}
                            >
                              {msg._body || '(Message content not recorded)'}
                            </div>
                            <div style={{ fontSize: '10.5px', color: '#64748B', marginTop: '5px', textAlign: 'right' }}>
                              {formatChatTime(msg._sentAt)}
                            </div>
                          </div>
                        </div>
                      </React.Fragment>
                    );
                  })}
                </div>
              </div>
            )}

            {/* COLUMN 3: CRM RECORDS & SAVED OUTPUTS (.txt Full Record + .xlsx Key Points) */}
            {activeThread && (
              <div
                style={{
                  border: '1px solid #E2E8F0',
                  borderRadius: '12px',
                  background: '#FFFFFF',
                  display: 'flex',
                  flexDirection: 'column',
                  maxHeight: '600px',
                  overflowY: 'auto',
                  padding: '14px',
                  gap: '14px',
                }}
              >
                <div style={{ fontSize: '14px', fontWeight: 800, color: '#0F172A' }}>
                  CRM Records &amp; Saved Outputs
                </div>

                {/* A. Full Text Record (.txt) */}
                <div>
                  <div style={{ fontSize: '12px', fontWeight: 800, color: '#1E293B', marginBottom: '6px' }}>
                    A. Full Text Record (.txt) - All Chat Log
                  </div>
                  <div
                    style={{
                      background: '#F8FAFC',
                      border: '1px solid #CBD5E1',
                      borderRadius: '8px',
                      padding: '10px',
                      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
                      fontSize: '11px',
                      color: '#334155',
                      lineHeight: 1.5,
                      maxHeight: '145px',
                      overflowY: 'auto',
                      whiteSpace: 'pre-wrap',
                      wordBreak: 'break-word',
                    }}
                  >
                    {activeFullText || 'No messages yet.'}
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm btn-outline"
                    style={{ marginTop: '8px', fontSize: '11.5px', fontWeight: 700 }}
                    onClick={() => handleDownloadTxt(false)}
                  >
                    ⬇ Download Full Chat Text
                  </button>
                </div>

                {/* B. Excel Record - Important Points Saved */}
                <div>
                  <div style={{ fontSize: '12px', fontWeight: 800, color: '#1E293B', marginBottom: '6px' }}>
                    B. Excel Record - Important Points Saved (Only Key Data)
                  </div>
                  <div
                    style={{
                      border: '1px solid #86EFAC',
                      borderRadius: '10px',
                      overflow: 'hidden',
                    }}
                  >
                    <div
                      style={{
                        background: '#DCFCE7',
                        padding: '10px 12px',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: '8px',
                        flexWrap: 'wrap',
                      }}
                    >
                      <div>
                        <div style={{ fontSize: '12px', fontWeight: 800, color: '#166534' }}>
                          ✓ Saved in Excel Export Log
                        </div>
                        <div style={{ fontSize: '10.5px', color: '#15803D' }}>
                          Auto-extracted key points for Excel database
                        </div>
                      </div>
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={exportingExcel}
                        style={{
                          background: '#15803D',
                          color: '#FFFFFF',
                          border: 'none',
                          fontSize: '11px',
                          fontWeight: 700,
                          padding: '5px 10px',
                        }}
                        onClick={() => handleDownloadExcel(true)}
                      >
                        ⬇ Download Excel Report (.xlsx)
                      </button>
                    </div>

                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '11.5px' }}>
                      <thead>
                        <tr style={{ background: '#F8FAFC', borderBottom: '1px solid #E2E8F0' }}>
                          <th style={{ textAlign: 'left', padding: '7px 10px', color: '#475569', fontWeight: 700, width: '38%' }}>
                            Field Name
                          </th>
                          <th style={{ textAlign: 'left', padding: '7px 10px', color: '#475569', fontWeight: 700 }}>
                            Important Extracted Point
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {extractedKeyPoints.map((row, idx) => (
                          <tr key={idx} style={{ borderBottom: '1px solid #F1F5F9' }}>
                            <td style={{ padding: '7px 10px', color: '#475569', fontWeight: 600 }}>
                              {row.field}
                            </td>
                            <td style={{ padding: '7px 10px', color: '#0F172A', fontWeight: 500, wordBreak: 'break-word' }}>
                              {row.value}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Delete Confirmation Modal (Admin Only) */}
      {isAdminOnly && deleteTarget && (
        <div
          className="modal-overlay"
          style={{
            zIndex: 2300,
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 23, 42, 0.55)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px',
          }}
          onClick={() => !deletingChat && setDeleteTarget(null)}
        >
          <div
            className="modal-content"
            style={{
              maxWidth: '430px',
              width: '100%',
              background: '#FFFFFF',
              borderRadius: '14px',
              border: '1px solid #E2E8F0',
              boxShadow: '0 20px 40px rgba(15, 23, 42, 0.25)',
              overflow: 'hidden',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header" style={{ padding: '14px 18px', borderBottom: '1px solid #F1F5F9', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h4 style={{ margin: 0, fontSize: '15px', fontWeight: 800, color: '#991B1B', display: 'flex', alignItems: 'center', gap: '8px' }}>
                <CrmIcon name="trash" size={16} color="#DC2626" />
                <span>{deleteTarget.kind === 'thread' ? 'Delete Parent Chat?' : 'Delete Message?'}</span>
              </h4>
              <button
                type="button"
                disabled={deletingChat}
                onClick={() => setDeleteTarget(null)}
                style={{ border: 'none', background: 'transparent', fontSize: '18px', cursor: 'pointer', color: '#64748B' }}
              >
                ×
              </button>
            </div>
            <div className="modal-body" style={{ padding: '16px 18px', fontSize: '13px', color: '#334155', lineHeight: 1.55 }}>
              {deleteTarget.kind === 'thread' ? (
                <>
                  Are you sure you want to permanently delete the entire chat history for{' '}
                  <strong>{deleteTarget.thread.parentName || 'Parent'}</strong>
                  {deleteTarget.thread.phone ? ` (${deleteTarget.thread.phone})` : ''} (
                  <strong>
                    {deleteTarget.thread.messages?.length || 0}{' '}
                    {(deleteTarget.thread.messages?.length || 0) === 1 ? 'message' : 'messages'}
                  </strong>
                  )?
                </>
              ) : (
                <>
                  Are you sure you want to permanently delete this message?
                  <div
                    style={{
                      marginTop: '10px',
                      padding: '8px 10px',
                      borderRadius: '8px',
                      background: '#F8FAFC',
                      border: '1px solid #E2E8F0',
                      fontSize: '12px',
                      color: '#0F172A',
                      maxHeight: '90px',
                      overflowY: 'auto',
                    }}
                  >
                    {deleteTarget.msg._body || '(Message content)'}
                  </div>
                </>
              )}
              <div style={{ marginTop: '8px', fontSize: '11.5px', color: '#DC2626', fontWeight: 600 }}>
                Note: This action cannot be undone. Deleted chats cannot be recovered.
              </div>
            </div>
            <div className="modal-footer" style={{ padding: '12px 18px', borderTop: '1px solid #F1F5F9', display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
              <button
                type="button"
                className="btn btn-sm btn-outline"
                disabled={deletingChat}
                onClick={() => setDeleteTarget(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-sm btn-danger"
                disabled={deletingChat}
                onClick={handleConfirmDelete}
                style={{ background: '#DC2626', color: '#FFFFFF', border: 'none', fontWeight: 700 }}
              >
                {deletingChat ? 'Deleting...' : 'Delete Permanently'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
