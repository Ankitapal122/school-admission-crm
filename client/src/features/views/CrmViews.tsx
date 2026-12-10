import React, { useEffect, useState } from 'react';
import CrmIcon from '../../components/CrmIcon';
import WhatsAppBotModal from '../../components/WhatsAppBotModal';
import { apiCall } from '../../lib/api';
import { useAuthStore } from '../../stores/authStore';

export { LeadsView, CreateLeadModal } from './LeadsWorkspaceView';
export { CommissionsView, AdmissionsView, SchoolsView, BulkImportModal } from './FinanceAndSchoolsView';
export {
  ReportsView,
  UsersView,
  SettingsView,
  AuthenticatorSetupView,
  SessionsView,
} from './EnterpriseAdminAndReportsView';
export { UserProfileView } from '../profile/UserProfileView';

export function TeamsView({
  teams = [],
  users = [],
  isLoading = false,
  onRefresh,
  onShowToast,
}: {
  teams: any[];
  users?: any[];
  isLoading?: boolean;
  onRefresh: () => void;
  onShowToast: (m: string, t?: 'success' | 'danger' | 'warning') => void;
}) {
  const [showCreate, setShowCreate] = useState(false);
  const [teamName, setTeamName] = useState('');
  const [region, setRegion] = useState('Uttarakhand');
  const [teamSearch, setTeamSearch] = useState('');
  const [teamPage, setTeamPage] = useState(1);
  const [teamPageSize, setTeamPageSize] = useState(25);

  // Manage Team Members Modal State
  const [managingTeam, setManagingTeam] = useState<any | null>(null);
  const [transferTargetTeam, setTransferTargetTeam] = useState<Record<string, string>>({});
  const [selectedExistingUserId, setSelectedExistingUserId] = useState<string>('');
  const [isTransferring, setIsTransferring] = useState(false);

  // Add New Counsellor Modal State
  const [showCreateCounsellor, setShowCreateCounsellor] = useState(false);
  const [newCounsellorName, setNewCounsellorName] = useState('');
  const [newCounsellorEmail, setNewCounsellorEmail] = useState('');
  const [newCounsellorMobile, setNewCounsellorMobile] = useState('');
  const [newCounsellorPassword, setNewCounsellorPassword] = useState('Welcome@123');
  const [newCounsellorTeamId, setNewCounsellorTeamId] = useState('');
  const [isCreatingCounsellor, setIsCreatingCounsellor] = useState(false);

  // Helper to get members belonging to a team
  const getTeamMembers = (team: any) => {
    if (!team) return [];
    const teamId = team.id || team._id;
    const teamCode = team.teamId || team.teamCode;

    // Match by users prop
    const fromUsers = users.filter((u: any) => {
      const uTeamId = u.teamId?.id || u.teamId?._id || u.teamId || u.team?.id || u.team_id;
      const uTeamName = u.teamName || u.team?.name || u.teamId?.name;
      return (
        (teamId && uTeamId === teamId) ||
        (teamCode && uTeamId === teamCode) ||
        (uTeamName && team.name && String(uTeamName).toLowerCase() === String(team.name).toLowerCase())
      );
    });

    if (fromUsers.length > 0) return fromUsers;
    return Array.isArray(team.counsellors) ? team.counsellors : [];
  };

  // Helper to get all counsellors & managers across CRM
  const allCounsellors = users.filter((u: any) => {
    const r = String(u.role || u.rawRole || '').toLowerCase();
    return !r.includes('admin');
  });
  const allManagersList = users.filter((u: any) => {
    const r = String(u.role || u.rawRole || '').toLowerCase();
    return r.includes('manager') || r.includes('sr_counsellor');
  });
  const onlyCounsellorsList = users.filter((u: any) => {
    const r = String(u.role || u.rawRole || '').toLowerCase();
    return !r.includes('admin') && !r.includes('manager') && !r.includes('sr_counsellor');
  });

  const [newTeamManagerId, setNewTeamManagerId] = useState('');
  const [newTeamCounsellorIds, setNewTeamCounsellorIds] = useState<string[]>([]);
  const [createCounsellorSearch, setCreateCounsellorSearch] = useState('');

  const handleCreateTeam = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiCall('/teams', 'POST', {
        name: teamName.trim(),
        region: region.trim(),
        managerId: newTeamManagerId || undefined,
        counsellorIds: newTeamCounsellorIds,
      });
      onShowToast(
        `Team "${teamName.trim()}" created with ${newTeamCounsellorIds.length} counsellor(s)!`,
        'success'
      );
      setShowCreate(false);
      setTeamName('');
      setNewTeamManagerId('');
      setNewTeamCounsellorIds([]);
      setCreateCounsellorSearch('');
      onRefresh();
    } catch (err: any) {
      onShowToast(err?.message || 'Team creation failed.', 'danger');
    }
  };

  const { user: currentUser } = useAuthStore();
  const isSuperAdmin = String(currentUser?.role || '').toUpperCase().includes('ADMIN');
  const [deletingTeamId, setDeletingTeamId] = useState<string | null>(null);
  const [editingTeam, setEditingTeam] = useState<any | null>(null);
  const [editTeamName, setEditTeamName] = useState('');
  const [editTeamRegion, setEditTeamRegion] = useState('');
  const [isSavingTeamEdit, setIsSavingTeamEdit] = useState(false);

  const handleOpenEditTeam = (team: any) => {
    setEditingTeam(team);
    setEditTeamName(team.name || '');
    setEditTeamRegion(team.region || team.description || 'Uttarakhand');
  };

  const handleSaveTeamEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTeam) return;
    if (!editTeamName.trim()) {
      onShowToast('Team name cannot be empty.', 'warning');
      return;
    }
    setIsSavingTeamEdit(true);
    try {
      const id = editingTeam.id || editingTeam._id;
      await apiCall(`/teams/${id}`, 'PUT', {
        name: editTeamName.trim(),
        region: editTeamRegion.trim() || 'Uttarakhand',
      });
      onShowToast(`Team renamed to "${editTeamName.trim()}" successfully!`, 'success');
      setEditingTeam(null);
      onRefresh();
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to rename team.', 'danger');
    } finally {
      setIsSavingTeamEdit(false);
    }
  };

  const handleToggleTeam = async (id: string) => {
    try {
      await apiCall(`/teams/${id}/toggle-status`, 'PATCH', {});
      onShowToast('Team status updated.', 'success');
      onRefresh();
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to toggle team.', 'danger');
    }
  };

  const handleDeleteTeam = async (team: any) => {
    const id = team.id || team._id;
    if (!id) return;
    const confirmed = window.confirm(
      `Permanently delete team "${team.name}"${team.teamId ? ` (${team.teamId})` : ''}?\n\nMembers and leads will remain safe (only unlinked from this team).`
    );
    if (!confirmed) return;
    setDeletingTeamId(id);
    try {
      await apiCall(`/teams/${id}`, 'DELETE');
      onShowToast(`Team "${team.name}" permanently deleted.`, 'success');
      onRefresh();
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to delete team.', 'danger');
    } finally {
      setDeletingTeamId(null);
    }
  };

  // Transfer single member to another team
  const handleTransferMember = async (userId: string, targetTeamId: string) => {
    if (!userId) return;
    setIsTransferring(true);
    try {
      const resolvedTeamId = targetTeamId === 'UNASSIGN' ? null : targetTeamId;
      await apiCall(`/users/${userId}/role`, 'PATCH', {
        teamId: resolvedTeamId,
      });

      const targetTeamName = teams.find((t: any) => (t.id || t._id) === resolvedTeamId)?.name || 'Unassigned';
      onShowToast(
        resolvedTeamId
          ? `Counsellor transferred to ${targetTeamName} successfully!`
          : 'Counsellor removed from team cleanly.',
        'success'
      );
      onRefresh();
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to transfer member.', 'danger');
    } finally {
      setIsTransferring(false);
    }
  };

  // Assign existing counsellor to current team
  const handleAssignExistingCounsellor = async () => {
    if (!selectedExistingUserId || !managingTeam) {
      onShowToast('Please select a counsellor to assign.', 'warning');
      return;
    }
    setIsTransferring(true);
    try {
      await apiCall(`/users/${selectedExistingUserId}/role`, 'PATCH', {
        teamId: managingTeam.id || managingTeam._id,
      });
      onShowToast(`Counsellor assigned to ${managingTeam.name} successfully!`, 'success');
      setSelectedExistingUserId('');
      onRefresh();
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to assign counsellor.', 'danger');
    } finally {
      setIsTransferring(false);
    }
  };

  // Register brand new counsellor
  const handleCreateNewCounsellor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCounsellorName.trim() || !newCounsellorEmail.trim() || !newCounsellorMobile.trim()) {
      onShowToast('Please fill all required fields.', 'warning');
      return;
    }
    setIsCreatingCounsellor(true);
    try {
      const cleanPhone = newCounsellorMobile.replace(/\D/g, '').slice(-10);
      await apiCall('/users', 'POST', {
        fullName: newCounsellorName.trim(),
        email: newCounsellorEmail.trim(),
        mobile: cleanPhone,
        password: newCounsellorPassword.trim() || 'Welcome@123',
        role: 'COUNSELLOR',
        teamId: newCounsellorTeamId || null,
      });

      const assignedTeamName = teams.find((t: any) => (t.id || t._id) === newCounsellorTeamId)?.name;
      onShowToast(
        `New Counsellor ${newCounsellorName.trim()} registered${assignedTeamName ? ` and assigned to Team ${assignedTeamName}` : ''}!`,
        'success'
      );

      // Reset form & close
      setNewCounsellorName('');
      setNewCounsellorEmail('');
      setNewCounsellorMobile('');
      setNewCounsellorPassword('Welcome@123');
      setShowCreateCounsellor(false);
      onRefresh();
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to create new counsellor.', 'danger');
    } finally {
      setIsCreatingCounsellor(false);
    }
  };

  // When managing a team, keep its data synced with the fresh teams list
  const activeManagingTeam = managingTeam
    ? teams.find((t: any) => (t.id || t._id) === (managingTeam.id || managingTeam._id)) || managingTeam
    : null;
  const currentTeamMembers = activeManagingTeam ? getTeamMembers(activeManagingTeam) : [];

  return (
    <div className="card">
      <div className="card-header">
        <div>
          <h3 className="card-title">
            <CrmIcon name="users" size={16} /> Team Structure &amp; Hierarchies ({isLoading ? '...' : teams.length})
          </h3>
          <span className="card-subtitle">Manage Counsellor &amp; Manager regional pods &amp; assign members</span>
        </div>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <button
            className="btn btn-sm btn-outline"
            onClick={() => {
              setNewCounsellorTeamId(teams[0]?.id || '');
              setShowCreateCounsellor(true);
            }}
            style={{ display: 'flex', alignItems: 'center', gap: '6px', fontWeight: 600 }}
          >
            <CrmIcon name="user-plus" size={15} color="#2563EB" />
            <span>+ Add New Counsellor</span>
          </button>
          <button className="btn btn-sm btn-primary" onClick={() => setShowCreate(true)}>
            <CrmIcon name="plus" size={16} /> Create Team
          </button>
        </div>
      </div>

      {/* Responsive Search Bar for 500+ Teams */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '10px',
          padding: '10px 16px',
          background: '#F8FAFC',
          borderBottom: '1px solid #E2E8F0',
          flexWrap: 'wrap',
        }}
      >
        <input
          type="text"
          className="form-control"
          value={teamSearch}
          onChange={(e) => {
            setTeamSearch(e.target.value);
            setTeamPage(1);
          }}
          placeholder="Search team by name, code, region or manager..."
          style={{ flex: '1 1 220px', minWidth: '180px', maxWidth: '380px', height: '35px', fontSize: '13px' }}
        />
        {teamSearch && (
          <button
            type="button"
            className="btn btn-sm btn-outline"
            onClick={() => {
              setTeamSearch('');
              setTeamPage(1);
            }}
          >
            Clear
          </button>
        )}
      </div>

      {(() => {
        const q = teamSearch.trim().toLowerCase();
        const filteredTeams = q
          ? teams.filter((t: any) =>
              `${t.name || ''} ${t.teamId || ''} ${t.teamCode || ''} ${t.region || ''} ${t.description || ''} ${t.managerName || t.manager?.fullName || ''}`
                .toLowerCase()
                .includes(q)
            )
          : teams;
        const totalTeamPages = Math.max(1, Math.ceil(filteredTeams.length / teamPageSize));
        const safeTeamPage = Math.min(teamPage, totalTeamPages);
        const visibleTeams = filteredTeams.slice(
          (safeTeamPage - 1) * teamPageSize,
          safeTeamPage * teamPageSize
        );
        return (
      <>
      <div className="table-container" style={{ overflowX: 'auto', WebkitOverflowScrolling: 'touch' }}>
        <table className="data-table">
          <thead>
            <tr>
              <th>Team Name</th>
              <th>Region</th>
              <th>Members / Counsellors</th>
              <th>Status</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {isLoading ? (
              <tr>
                <td colSpan={5} style={{ textAlign: 'center', color: '#64748B', padding: '30px' }}>
                  <div style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '10px', fontSize: '13.5px', fontWeight: 600 }}>
                    <span style={{ width: '18px', height: '18px', border: '2px solid #CBD5E1', borderTopColor: '#2563EB', borderRadius: '50%', display: 'inline-block', animation: 'spin 0.8s linear infinite' }} />
                    Loading teams &amp; members...
                  </div>
                </td>
              </tr>
            ) : visibleTeams.length === 0 ? (
              <tr>
                <td colSpan={5} style={{ textAlign: 'center', color: '#64748B', padding: '20px' }}>
                  {teamSearch ? 'No teams match your search.' : 'No teams configured yet.'}
                </td>
              </tr>
            ) : (
              visibleTeams.map((t: any) => {
                const members = getTeamMembers(t);
                return (
                  <tr key={t.id || t._id}>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <div
                          style={{
                            width: '28px',
                            height: '28px',
                            borderRadius: '6px',
                            background: '#EFF6FF',
                            color: '#2563EB',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            fontWeight: 700,
                            fontSize: '12px',
                          }}
                        >
                          {t.name ? t.name.slice(0, 2).toUpperCase() : 'TM'}
                        </div>
                        <div>
                          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                            <strong>{t.name}</strong>
                            {isSuperAdmin && (
                              <button
                                type="button"
                                onClick={() => handleOpenEditTeam(t)}
                                title="Edit / Rename team name"
                                aria-label={`Rename ${t.name}`}
                                style={{
                                  background: '#F8FAFC',
                                  border: '1px solid #CBD5E1',
                                  color: '#475569',
                                  borderRadius: '5px',
                                  padding: '2px 5px',
                                  cursor: 'pointer',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                }}
                              >
                                <CrmIcon name="edit" size={11} />
                              </button>
                            )}
                          </div>
                          {t.teamId && (
                            <div style={{ fontSize: '11px', color: '#94A3B8' }}>{t.teamId}</div>
                          )}
                        </div>
                      </div>
                    </td>
                    <td>{t.region || t.description || 'Uttarakhand'}</td>
                    <td>
                      <span
                        style={{
                          background: members.length > 0 ? '#EFF6FF' : '#F1F5F9',
                          color: members.length > 0 ? '#1D4ED8' : '#64748B',
                          padding: '4px 10px',
                          borderRadius: '999px',
                          fontSize: '11.5px',
                          fontWeight: 700,
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '5px',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        <CrmIcon name="users" size={13} />
                        {members.length} {members.length === 1 ? 'Counsellor' : 'Counsellors'}
                      </span>
                    </td>
                    <td>
                      <span className={`badge ${t.isActive !== false ? 'badge-success' : 'badge-warning'}`}>
                        {t.isActive !== false ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                    <td>
                      <div style={{ display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'nowrap' }}>
                        <button
                          className="btn btn-sm btn-primary"
                          onClick={() => setManagingTeam(t)}
                          style={{ fontSize: '12px', padding: '4px 10px', whiteSpace: 'nowrap' }}
                          title="View and transfer members of this team"
                        >
                          <CrmIcon name="users" size={14} /> Manage Members
                        </button>
                        {isSuperAdmin && (
                          <button
                            className="btn btn-sm btn-danger"
                            disabled={deletingTeamId === (t.id || t._id)}
                            onClick={() => handleDeleteTeam(t)}
                            style={{ fontSize: '12px', padding: '5px 8px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}
                            title="Permanently delete this team"
                            aria-label="Delete team"
                          >
                            <CrmIcon name="trash" size={14} />
                          </button>
                        )}
                        <button
                          className="btn btn-sm btn-outline"
                          onClick={() => {
                            setNewCounsellorTeamId(t.id || t._id);
                            setShowCreateCounsellor(true);
                          }}
                          style={{ fontSize: '12px', padding: '4px 8px', whiteSpace: 'nowrap' }}
                          title="Add a new counsellor directly to this team"
                        >
                          <CrmIcon name="user-plus" size={14} /> Add
                        </button>
                        <button
                          className="btn btn-sm btn-outline"
                          onClick={() => handleToggleTeam(t.id || t._id)}
                          style={{ fontSize: '12px', padding: '4px 8px', whiteSpace: 'nowrap' }}
                          title="Toggle Active / Inactive"
                        >
                          <CrmIcon name="play" size={13} /> Toggle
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
      {filteredTeams.length > 0 && (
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
            fontSize: '12.5px',
            color: '#475569',
          }}
        >
          <div style={{ fontWeight: 600 }}>
            Showing <strong>{(safeTeamPage - 1) * teamPageSize + 1}</strong>–
            <strong>{Math.min(safeTeamPage * teamPageSize, filteredTeams.length)}</strong> of{' '}
            <strong>{filteredTeams.length}</strong> teams
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <select
              className="form-control"
              value={teamPageSize}
              onChange={(e) => {
                setTeamPageSize(Number(e.target.value));
                setTeamPage(1);
              }}
              style={{ width: 'auto', height: '30px', padding: '2px 8px', fontSize: '12px' }}
            >
              <option value={25}>25 / page</option>
              <option value={50}>50 / page</option>
              <option value={100}>100 / page</option>
            </select>
            <button
              type="button"
              className="btn btn-sm btn-outline"
              disabled={safeTeamPage <= 1}
              onClick={() => setTeamPage((p) => Math.max(1, p - 1))}
            >
              &larr; Prev
            </button>
            <span style={{ fontWeight: 700, color: '#0F172A' }}>
              Page {safeTeamPage} / {totalTeamPages}
            </span>
            <button
              type="button"
              className="btn btn-sm btn-outline"
              disabled={safeTeamPage >= totalTeamPages}
              onClick={() => setTeamPage((p) => Math.min(totalTeamPages, p + 1))}
            >
              Next &rarr;
            </button>
          </div>
        </div>
      )}
      </>
        );
      })()}

      {/* Modal 0: Rename / Edit Team */}
      {editingTeam && (
        <div className="modal-overlay" onClick={() => setEditingTeam(null)}>
          <div className="modal-content" style={{ maxWidth: '420px', width: '95%' }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3 style={{ display: 'inline-flex', alignItems: 'center', gap: '7px', margin: 0 }}>
                <CrmIcon name="edit" size={16} color="#2563EB" /> Rename / Edit Team
              </h3>
              <button type="button" className="btn btn-icon" onClick={() => setEditingTeam(null)}>
                <CrmIcon name="x" size={16} />
              </button>
            </div>
            <form onSubmit={handleSaveTeamEdit}>
              <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                <div className="form-group" style={{ margin: 0 }}>
                  <label className="form-label">Team Name *</label>
                  <input
                    className="form-control"
                    required
                    value={editTeamName}
                    onChange={(e) => setEditTeamName(e.target.value)}
                    placeholder="Enter new team name"
                    autoFocus
                  />
                </div>
                <div className="form-group" style={{ margin: 0 }}>
                  <label className="form-label">Region / Description</label>
                  <input
                    className="form-control"
                    value={editTeamRegion}
                    onChange={(e) => setEditTeamRegion(e.target.value)}
                    placeholder="e.g. Dehradun / Custom Admin Team"
                  />
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-outline" onClick={() => setEditingTeam(null)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={isSavingTeamEdit}>
                  {isSavingTeamEdit ? 'Saving...' : 'Save Team Name'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal 1: Manage Team Members (Transfer / Add Member) */}
      {activeManagingTeam && (
        <div className="modal-overlay" onClick={() => setManagingTeam(null)}>
          <div
            className="modal-content"
            style={{ maxWidth: '640px', width: '95%' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header" style={{ flexWrap: 'wrap', gap: '8px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  onClick={() => setManagingTeam(null)}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '5px',
                    background: '#EFF6FF',
                    color: '#1D4ED8',
                    border: '1.5px solid #93C5FD',
                    borderRadius: '8px',
                    padding: '5px 11px',
                    fontSize: '12.5px',
                    fontWeight: 800,
                    cursor: 'pointer',
                  }}
                >
                  <CrmIcon name="arrow-left" size={15} color="#1D4ED8" />
                  <span>Back</span>
                </button>
                <div>
                  <h3 style={{ fontSize: '16px', fontWeight: 800, margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <CrmIcon name="users" size={18} color="#2563EB" />
                    Manage Team Members — {activeManagingTeam.name}
                  </h3>
                  <span style={{ fontSize: '11.5px', color: '#64748B' }}>
                    Transfer counsellors between teams or assign new members to this team
                  </span>
                </div>
              </div>
              <button className="btn btn-sm btn-outline" onClick={() => setManagingTeam(null)} title="Close">
                <CrmIcon name="x" size={16} />
              </button>
            </div>

            <div className="modal-body" style={{ maxHeight: '70vh', overflowY: 'auto' }}>
              {/* Section 1: Current Team Members */}
              <div style={{ marginBottom: '20px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                  <h4 style={{ margin: 0, fontSize: '13.5px', fontWeight: 700, color: '#1E293B' }}>
                    Current Team Members ({currentTeamMembers.length})
                  </h4>
                  <button
                    className="btn btn-sm btn-outline"
                    onClick={() => {
                      setNewCounsellorTeamId(activeManagingTeam.id || activeManagingTeam._id);
                      setShowCreateCounsellor(true);
                    }}
                    style={{ fontSize: '11.5px', padding: '3px 8px' }}
                  >
                    <CrmIcon name="user-plus" size={13} /> + New Counsellor
                  </button>
                </div>

                {currentTeamMembers.length === 0 ? (
                  <div
                    style={{
                      padding: '24px',
                      textAlign: 'center',
                      background: '#F8FAFC',
                      borderRadius: '10px',
                      border: '1px dashed #CBD5E1',
                      color: '#64748B',
                      fontSize: '12.5px',
                    }}
                  >
                    No counsellors are assigned to <strong>{activeManagingTeam.name}</strong> yet.
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    {currentTeamMembers.map((member: any) => {
                      const memberId = member.id || member._id;
                      const selectedTeam = transferTargetTeam[memberId] || '';
                      return (
                        <div
                          key={memberId}
                          style={{
                            padding: '12px 14px',
                            background: '#F8FAFC',
                            border: '1px solid #E2E8F0',
                            borderRadius: '10px',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            flexWrap: 'wrap',
                            gap: '10px',
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                            <div
                              style={{
                                width: '36px',
                                height: '36px',
                                borderRadius: '50%',
                                background: 'linear-gradient(135deg, #3B82F6, #EC4899)',
                                color: '#FFFFFF',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                fontSize: '12px',
                                fontWeight: 800,
                              }}
                            >
                              {(member.fullName || member.name || 'CO').slice(0, 2).toUpperCase()}
                            </div>
                            <div>
                              <div style={{ fontSize: '13px', fontWeight: 700, color: '#0F172A' }}>
                                {member.fullName || member.name}
                              </div>
                              <div style={{ fontSize: '11px', color: '#64748B' }}>
                                {member.email} {member.phone ? `• ${member.phone}` : ''} • {member.employeeId || 'Counsellor'}
                              </div>
                            </div>
                          </div>

                          {/* Action: Transfer to Another Team */}
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                            <select
                              className="form-control"
                              style={{ fontSize: '12px', padding: '4px 8px', minHeight: '32px', width: 'auto' }}
                              value={selectedTeam}
                              onChange={(e) =>
                                setTransferTargetTeam({ ...transferTargetTeam, [memberId]: e.target.value })
                              }
                            >
                              <option value="">Move to Team...</option>
                              {teams
                                .filter((t: any) => (t.id || t._id) !== (activeManagingTeam.id || activeManagingTeam._id))
                                .map((t: any) => (
                                  <option key={t.id || t._id} value={t.id || t._id}>
                                    Transfer to {t.name}
                                  </option>
                                ))}
                              <option value="UNASSIGN">Remove from Team</option>
                            </select>
                            <button
                              className="btn btn-sm btn-primary"
                              disabled={!selectedTeam || isTransferring}
                              onClick={() => handleTransferMember(memberId, selectedTeam)}
                              style={{ fontSize: '11.5px', padding: '5px 10px' }}
                            >
                              Transfer
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Section 2: Assign Existing Counsellor */}
              <div
                style={{
                  padding: '14px',
                  background: '#EFF6FF',
                  border: '1px solid #BFDBFE',
                  borderRadius: '10px',
                }}
              >
                <h4 style={{ margin: '0 0 6px 0', fontSize: '13px', fontWeight: 700, color: '#1E40AF' }}>
                  Assign Existing Counsellor to {activeManagingTeam.name}
                </h4>
                <p style={{ margin: '0 0 10px 0', fontSize: '11.5px', color: '#3B82F6' }}>
                  Select an unassigned counsellor or a counsellor from another team to move here:
                </p>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  <select
                    className="form-control"
                    style={{ flex: 1, minHeight: '36px', fontSize: '12.5px' }}
                    value={selectedExistingUserId}
                    onChange={(e) => setSelectedExistingUserId(e.target.value)}
                  >
                    <option value="">Choose a Counsellor...</option>
                    {allCounsellors
                      .filter((c: any) => {
                        const cTeamId = c.teamId || c.team?.id;
                        return cTeamId !== (activeManagingTeam.id || activeManagingTeam._id);
                      })
                      .map((c: any) => {
                        const currentTeam = teams.find((t: any) => (t.id || t._id) === (c.teamId || c.team?.id));
                        return (
                          <option key={c.id || c._id} value={c.id || c._id}>
                            {c.fullName || c.name} ({c.email}) {currentTeam ? `[Current: ${currentTeam.name}]` : '[Unassigned]'}
                          </option>
                        );
                      })}
                  </select>
                  <button
                    className="btn btn-primary btn-sm"
                    disabled={!selectedExistingUserId || isTransferring}
                    onClick={handleAssignExistingCounsellor}
                  >
                    <CrmIcon name="check" size={14} /> Assign to Team
                  </button>
                </div>
              </div>
            </div>

            <div className="modal-footer">
              <button type="button" className="btn btn-outline" onClick={() => setManagingTeam(null)}>
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal 2: Add New Counsellor Modal */}
      {showCreateCounsellor && (
        <div className="modal-overlay" onClick={() => setShowCreateCounsellor(false)}>
          <div className="modal-content" style={{ maxWidth: '460px' }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3 style={{ fontSize: '15px', fontWeight: 800, margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
                <CrmIcon name="user-plus" size={17} color="#2563EB" />
                Add New Counsellor
              </h3>
              <button className="btn btn-sm btn-outline" onClick={() => setShowCreateCounsellor(false)}>
                <CrmIcon name="x" size={16} />
              </button>
            </div>

            <form onSubmit={handleCreateNewCounsellor}>
              <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                <div className="form-group">
                  <label className="form-label" style={{ fontSize: '12px', fontWeight: 700 }}>
                    Full Name *
                  </label>
                  <input
                    type="text"
                    className="form-control"
                    required
                    placeholder="e.g. Rahul Sharma"
                    value={newCounsellorName}
                    onChange={(e) => setNewCounsellorName(e.target.value)}
                  />
                </div>

                <div className="form-group">
                  <label className="form-label" style={{ fontSize: '12px', fontWeight: 700 }}>
                    Email Address (Login ID) *
                  </label>
                  <input
                    type="email"
                    className="form-control"
                    required
                    placeholder="e.g. rahul@boardingedu.com"
                    value={newCounsellorEmail}
                    onChange={(e) => setNewCounsellorEmail(e.target.value)}
                  />
                </div>

                <div className="form-group">
                  <label className="form-label" style={{ fontSize: '12px', fontWeight: 700 }}>
                    Mobile Number (10 Digits) *
                  </label>
                  <input
                    type="tel"
                    className="form-control"
                    required
                    placeholder="e.g. 9876543210"
                    maxLength={10}
                    value={newCounsellorMobile}
                    onChange={(e) => setNewCounsellorMobile(e.target.value)}
                  />
                </div>

                <div className="form-group">
                  <label className="form-label" style={{ fontSize: '12px', fontWeight: 700 }}>
                    Default Password *
                  </label>
                  <input
                    type="text"
                    className="form-control"
                    required
                    value={newCounsellorPassword}
                    onChange={(e) => setNewCounsellorPassword(e.target.value)}
                  />
                  <span style={{ fontSize: '11px', color: '#64748B', marginTop: '3px', display: 'block' }}>
                    Counsellor can change this password after their first login.
                  </span>
                </div>

                <div className="form-group">
                  <label className="form-label" style={{ fontSize: '12px', fontWeight: 700 }}>
                    Assign to Team
                  </label>
                  <select
                    className="form-control"
                    value={newCounsellorTeamId}
                    onChange={(e) => setNewCounsellorTeamId(e.target.value)}
                  >
                    <option value="">None (Unassigned)</option>
                    {teams.map((t: any) => (
                      <option key={t.id || t._id} value={t.id || t._id}>
                        Team {t.name} ({t.region || 'Uttarakhand'})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="modal-footer">
                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={() => setShowCreateCounsellor(false)}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={isCreatingCounsellor}
                >
                  <CrmIcon name="check" size={15} />
                  <span>{isCreatingCounsellor ? 'Registering...' : 'Register Counsellor'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal 3: Create Team Modal (Team Name + Region + Manager + Multi-Select Counsellors) */}
      {showCreate && (
        <div className="modal-overlay" onClick={() => setShowCreate(false)}>
          <div className="modal-content" style={{ maxWidth: '540px', maxHeight: '90vh', display: 'flex', flexDirection: 'column', overflow: 'hidden' }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header" style={{ flexShrink: 0 }}>
              <h3 style={{ fontSize: '15px', fontWeight: 800 }}><CrmIcon name="plus" size={16} /> Create Team &amp; Assign Manager / Counsellors</h3>
              <button className="btn btn-sm btn-outline" onClick={() => setShowCreate(false)}>
                <CrmIcon name="x" size={16} />
              </button>
            </div>
            <form onSubmit={handleCreateTeam} style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, overflow: 'hidden' }}>
              <div className="modal-body" style={{ overflowY: 'auto', flex: 1, minHeight: 0 }}>
                <div className="form-group">
                  <label className="form-label">Team Name *</label>
                  <input
                    type="text"
                    className="form-control"
                    required
                    placeholder="e.g. Team North / Team Maharashtra"
                    value={teamName}
                    onChange={(e) => setTeamName(e.target.value)}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">Region</label>
                  <input
                    type="text"
                    className="form-control"
                    value={region}
                    onChange={(e) => setRegion(e.target.value)}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">Assign Team Manager *</label>
                  <select
                    className="form-control"
                    required
                    value={newTeamManagerId}
                    onChange={(e) => setNewTeamManagerId(e.target.value)}
                  >
                    <option value="">-- Select Team Manager --</option>
                    {allManagersList.map((m: any) => (
                      <option key={m.id} value={m.id}>
                        {m.fullName || m.name} ({m.email})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="form-group">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                    <label className="form-label" style={{ margin: 0 }}>
                      Select Counsellors in This Team ({newTeamCounsellorIds.length} Selected)
                    </label>
                    <div style={{ display: 'flex', gap: '6px' }}>
                      <button
                        type="button"
                        className="btn btn-sm btn-outline"
                        style={{ fontSize: '11px', padding: '2px 8px' }}
                        onClick={() => setNewTeamCounsellorIds(onlyCounsellorsList.map((c: any) => c.id))}
                      >
                        Select All ({onlyCounsellorsList.length})
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-outline"
                        style={{ fontSize: '11px', padding: '2px 8px' }}
                        onClick={() => setNewTeamCounsellorIds([])}
                      >
                        Clear
                      </button>
                    </div>
                  </div>
                  <input
                    type="text"
                    className="form-control"
                    style={{ marginBottom: '8px', fontSize: '12px' }}
                    placeholder="Search counsellor by name or email..."
                    value={createCounsellorSearch}
                    onChange={(e) => setCreateCounsellorSearch(e.target.value)}
                  />
                  <div
                    style={{
                      border: '1px solid #CBD5E1',
                      borderRadius: '8px',
                      maxHeight: '180px',
                      overflowY: 'auto',
                      background: '#F8FAFC',
                      padding: '6px',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '4px',
                    }}
                  >
                    {onlyCounsellorsList
                      .filter((c: any) => {
                        const q = createCounsellorSearch.trim().toLowerCase();
                        if (!q) return true;
                        return `${c.fullName || c.name || ''} ${c.email || ''}`.toLowerCase().includes(q);
                      })
                      .map((c: any) => {
                        const checked = newTeamCounsellorIds.includes(c.id);
                        return (
                          <label
                            key={c.id}
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              gap: '8px',
                              padding: '6px 8px',
                              borderRadius: '6px',
                              background: checked ? '#EFF6FF' : '#FFFFFF',
                              border: checked ? '1px solid #93C5FD' : '1px solid #E2E8F0',
                              cursor: 'pointer',
                              fontSize: '12.5px',
                            }}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() =>
                                setNewTeamCounsellorIds((prev) =>
                                  prev.includes(c.id) ? prev.filter((id) => id !== c.id) : [...prev, c.id]
                                )
                              }
                            />
                            <span style={{ fontWeight: 700, color: '#0F172A' }}>{c.fullName || c.name}</span>
                            <span style={{ fontSize: '11px', color: '#64748B' }}>({c.email})</span>
                          </label>
                        );
                      })}
                    {onlyCounsellorsList.length === 0 && (
                      <div style={{ padding: '10px', fontSize: '12px', color: '#64748B', textAlign: 'center' }}>
                        No counsellors found. Click &quot;+ Add New Counsellor&quot; first.
                      </div>
                    )}
                  </div>
                </div>
              </div>
              <div className="modal-footer" style={{ flexShrink: 0 }}>
                <button type="button" className="btn btn-outline" onClick={() => setShowCreate(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary">
                  Save Team ({newTeamCounsellorIds.length} Counsellors)
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

export function FollowUpsView({
  followUps = [],
  leads = [],
  onRefresh,
  onShowToast,
}: {
  followUps: any[];
  leads: any[];
  onRefresh: () => void;
  onShowToast: (m: string, t?: 'success' | 'danger' | 'warning') => void;
}) {
  const [bucket, setBucket] = useState<'all' | 'today' | 'overdue'>('today');
  const [bucketItems, setBucketItems] = useState<any[]>([]);
  const [reschedLead, setReschedLead] = useState<any | null>(null);
  const [newDate, setNewDate] = useState(
    new Date(Date.now() + 86_400_000).toISOString().split('T')[0]
  );
  const [reason, setReason] = useState('');

  useEffect(() => {
    if (bucket === 'today' || bucket === 'overdue') {
      apiCall(`/follow-ups/${bucket}`)
        .then((res) => {
          const list = res?.followUps || res?.leads || res?.items || res?.data || [];
          setBucketItems(Array.isArray(list) ? list : []);
        })
        .catch(() => setBucketItems([]));
    } else {
      setBucketItems(followUps.length > 0 ? followUps : leads);
    }
  }, [bucket, followUps, leads]);

  const handleComplete = async (item: any) => {
    try {
      await apiCall(`/follow-ups/${item.id}/complete`, 'PUT', {
        outcome: 'Completed from CRM calendar',
      });
      onShowToast('Follow-up marked complete!', 'success');
      onRefresh();
    } catch (err: any) {
      onShowToast(err?.message || 'Completion failed.', 'danger');
    }
  };

  const handleReschedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reschedLead || reason.trim().length < 5) {
      onShowToast('Reason (min 5 chars) is mandatory for follow-up reschedule.', 'warning');
      return;
    }
    try {
      await apiCall(`/leads/${reschedLead.leadId || reschedLead.id}/follow-up`, 'PUT', {
        nextFollowUpDate: newDate,
        reason: reason.trim(),
      });
      onShowToast('Follow-up date updated & audited!', 'success');
      setReschedLead(null);
      setReason('');
      onRefresh();
    } catch (err: any) {
      onShowToast(err?.message || 'Reschedule failed.', 'danger');
    }
  };

  return (
    <div className="card">
      <div className="card-header">
        <div>
          <h3 className="card-title"><CrmIcon name="calendar" size={16} /> Follow-up Calendar &amp; Overdue SLA</h3>
          <span className="card-subtitle">Mandatory-reason follow-up rescheduling &amp; completion tracking</span>
        </div>
        <div style={{ display: 'flex', gap: '6px' }}>
          <button
            className={`btn btn-sm ${bucket === 'today' ? 'btn-navy' : 'btn-outline'}`}
            onClick={() => setBucket('today')}
          >
            Today Due
          </button>
          <button
            className={`btn btn-sm ${bucket === 'overdue' ? 'btn-danger' : 'btn-outline'}`}
            onClick={() => setBucket('overdue')}
          >
            Overdue
          </button>
          <button
            className={`btn btn-sm ${bucket === 'all' ? 'btn-primary' : 'btn-outline'}`}
            onClick={() => setBucket('all')}
          >
            All ({followUps.length || leads.length})
          </button>
        </div>
      </div>

      <div className="table-container">
        <table className="data-table">
          <thead>
            <tr>
              <th>Student / Lead</th>
              <th>Parent Mobile</th>
              <th>Next Follow-up</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {bucketItems.length === 0 ? (
              <tr>
                <td colSpan={4} style={{ textAlign: 'center', color: '#64748B', padding: '20px' }}>
                  No follow-ups in "{bucket}" queue.
                </td>
              </tr>
            ) : (
              bucketItems.map((item: any, i: number) => (
                <tr key={item.id || i}>
                  <td>
                    <strong>{item.studentName || item.lead?.studentName || 'Lead'}</strong>
                  </td>
                  <td>{item.fatherPhone || item.mobile || item.lead?.fatherPhone || 'N/A'}</td>
                  <td>
                    {item.nextFollowUpDate || item.scheduledAt
                      ? new Date(item.nextFollowUpDate || item.scheduledAt).toLocaleDateString()
                      : 'Unscheduled'}
                  </td>
                  <td>
                    <div style={{ display: 'flex', gap: '6px' }}>
                      <button
                        className="btn btn-sm btn-outline"
                        onClick={() => setReschedLead(item)}
                      >
                        <CrmIcon name="calendar" size={16} /> Reschedule
                      </button>
                      {item.scheduledAt && (
                        <button
                          className="btn btn-sm btn-success"
                          onClick={() => handleComplete(item)}
                        >
                          <CrmIcon name="check" size={16} /> Complete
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

      {reschedLead && (
        <div className="modal-overlay" onClick={() => setReschedLead(null)}>
          <div className="modal-content" style={{ maxWidth: '420px' }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3 style={{ fontSize: '15px', fontWeight: 800 }}><CrmIcon name="calendar" size={16} /> Reschedule Follow-up</h3>
              <button className="btn btn-sm btn-outline" onClick={() => setReschedLead(null)}>
                <CrmIcon name="x" size={16} />
              </button>
            </div>
            <form onSubmit={handleReschedule}>
              <div className="modal-body">
                <div className="form-group">
                  <label className="form-label">New Date</label>
                  <input
                    type="date"
                    className="form-control"
                    required
                    value={newDate}
                    onChange={(e) => setNewDate(e.target.value)}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">Mandatory Reason (min 5 chars) *</label>
                  <input
                    type="text"
                    className="form-control"
                    required
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  />
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-outline" onClick={() => setReschedLead(null)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary">
                  Save Reschedule
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

export function AIView({
  leads = [],
  onShowToast,
}: {
  leads?: any[];
  onShowToast: (m: string, t?: 'success' | 'danger' | 'warning') => void;
}) {
  const [board, setBoard] = useState('CBSE');
  const [city, setCity] = useState('Dehradun');
  const [budget, setBudget] = useState('800000');
  const [admissionClass, setAdmissionClass] = useState('Class 8');
  const [genderPref, setGenderPref] = useState('co_ed');
  const [schoolType, setSchoolType] = useState('boarding');
  const [matches, setMatches] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [myLeads, setMyLeads] = useState<any[]>(Array.isArray(leads) ? leads : []);
  const [selectedLeadId, setSelectedLeadId] = useState('');
  const [leadDropdownOpen, setLeadDropdownOpen] = useState(false);
  const [leadDropdownSearch, setLeadDropdownSearch] = useState('');
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [showCompareModal, setShowCompareModal] = useState(false);
  const [profileSchool, setProfileSchool] = useState<any | null>(null);

  useEffect(() => {
    if (Array.isArray(leads) && leads.length > 0) {
      setMyLeads(leads);
    }
  }, [leads]);

  useEffect(() => {
    apiCall('/leads?limit=200')
      .then((res) => {
        const list =
          res?.items ||
          res?.data?.items ||
          res?.leads ||
          res?.data?.leads ||
          (Array.isArray(res?.data) ? res.data : Array.isArray(res) ? res : []);
        if (Array.isArray(list) && list.length > 0) {
          setMyLeads(list);
        }
      })
      .catch(() => {});
  }, []);

  const handleSelectLeadPreset = (lid: string) => {
    setSelectedLeadId(lid);
    const l = myLeads.find((x: any) => (x.id || x._id) === lid);
    if (!l) return;
    const bVal = l.preferredBoard || l.board;
    if (bVal) setBoard(bVal);
    const cVal = l.preferredLocation || l.city;
    if (cVal) setCity(cVal);
    const budVal = l.budgetMax || l.maxBudget || l.annualBudget;
    if (budVal && !Number.isNaN(Number(String(budVal).replace(/[^\d]/g, '')))) {
      const numericBud = Number(String(budVal).replace(/[^\d]/g, ''));
      if (numericBud > 0) setBudget(String(numericBud));
    }
    const clsVal = l.applyingForGrade || l.admissionClass || l.classGrade;
    if (clsVal) setAdmissionClass(String(clsVal));
    const genVal = String(l.gender || l.genderPref || '').toLowerCase();
    if (genVal.includes('boy') || genVal === 'male') setGenderPref('boys');
    else if (genVal.includes('girl') || genVal === 'female') setGenderPref('girls');
  };

  const handleRunMatch = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await apiCall('/match/suggest', 'POST', {
        preferredBoard: board,
        preferredLocation: city,
        budgetMax: Number(budget || 800000),
        admissionClass,
        gender: genderPref,
        school_type: schoolType,
        topN: 15,
      });
      const list =
        res?.suggested_schools ||
        res?.data?.suggested_schools ||
        res?.matches ||
        res?.schools ||
        res?.data?.matches ||
        (Array.isArray(res?.data) ? res.data : []);
      setMatches(Array.isArray(list) ? list : []);
      setCompareIds([]);
      onShowToast(`Matched ${Array.isArray(list) ? list.length : 0} partner schools cleanly.`, 'success');
    } catch (err: any) {
      onShowToast(err?.message || 'Match simulator failed.', 'danger');
    } finally {
      setLoading(false);
    }
  };

  const handleShortlistSchool = async (school: any) => {
    if (!selectedLeadId) {
      onShowToast('Please select a Student Lead above first to add this school to their shortlist.', 'warning');
      return;
    }
    try {
      await apiCall(`/leads/${selectedLeadId}/shortlist`, 'POST', {
        school_id: school.id,
        schoolId: school.id,
        notes: `Shortlisted via 8-Criteria Engine (${Math.round(Number(school.matchScore ?? 0))}% match)`,
      });
      onShowToast(`${school.name} added to student shortlist!`, 'success');
    } catch (err: any) {
      onShowToast(err?.message || 'Could not add to shortlist.', 'danger');
    }
  };

  const handleShareWhatsAppSchool = async (school: any) => {
    const selectedLead = myLeads.find((l: any) => l.id === selectedLeadId);
    const parentName = selectedLead?.fatherName || selectedLead?.parentName || 'Parent';
    const studentName = selectedLead?.studentName || 'your child';
    const rawGrade = String(selectedLead?.admissionClass || selectedLead?.applyingForGrade || selectedLead?.classGrade || '6').trim();
    const classNum = rawGrade.replace(/^class\s*/i, '');
    const leadBoard = selectedLead?.board || selectedLead?.preferredBoard || board || 'CBSE';
    const budgetRange =
      selectedLead?.annualBudget ||
      (selectedLead?.budgetMin || selectedLead?.budgetMax
        ? `₹${(Number(selectedLead?.budgetMin || 300000) / 100000).toFixed(0)}L – ₹${(Number(selectedLead?.budgetMax || 600000) / 100000).toFixed(0)}L`
        : `₹${(Number(budget || 500000) / 100000).toFixed(0)}L`);
    const feeMin = Number(school.minFeeAnnual || school.annualFeeMin || 0);
    const feeMax = Number(school.maxFeeAnnual || school.annualFeeMax || 0);
    const feeStr = feeMin && feeMax ? `₹${(feeMin / 100000).toFixed(2)}L - ₹${(feeMax / 100000).toFixed(2)}L` : (school.annualFee || 'On Request');
    const msg = `Hello ${parentName}! Welcome to *BoardingEdu*\n\nThank you for reaching out! We help parents find the best Boarding & Day Schools across India with free admission guidance.\n\nBased on your requirements for *${studentName} (Class ${classNum} – ${leadBoard})* within your budget of *${budgetRange}*, here are the recommended schools & fee structure:\n\n*Recommended Schools & Fee Structure*\n1. ${school.name} – ${feeStr}\n\nPlease reply with any school name if you would like its complete details.\n\nThank you!\n*Team BoardingEdu*`;
    const targetPhone = String(selectedLead?.whatsappNumber || selectedLead?.parentPhone || '').replace(/\D/g, '').slice(-10);
    const fallbackUrl = targetPhone ? `https://wa.me/91${targetPhone}?text=${encodeURIComponent(msg)}` : `https://wa.me/?text=${encodeURIComponent(msg)}`;

    if (selectedLead?.id) {
      try {
        const res = await apiCall('/whatsapp/generate-link', 'POST', {
          lead_id: selectedLead.id,
          leadId: selectedLead.id,
          message: msg,
        });
        const waUrl = res?.whatsappUrl || res?.whatsapp_url || res?.waUrl || res?.url || res?.data?.whatsappUrl || res?.data?.whatsapp_url || res?.data?.waUrl || res?.data?.url || fallbackUrl;
        const opened = window.open(waUrl, '_blank', 'noopener,noreferrer');
        if (!opened || opened.closed || typeof opened.closed === 'undefined') {
          window.location.href = waUrl;
        }
        onShowToast(`WhatsApp recommendation for ${school.name} opened!`, 'success');
        return;
      } catch (err: any) {
        onShowToast(err?.message || 'Opening direct WhatsApp share.', 'warning');
      }
    }
    const opened = window.open(fallbackUrl, '_blank', 'noopener,noreferrer');
    if (!opened || opened.closed || typeof opened.closed === 'undefined') {
      window.location.href = fallbackUrl;
    }
  };

  const handleShareSelectedWhatsApp = async () => {
    if (compareIds.length === 0) {
      onShowToast('Please select at least 1 school to share on WhatsApp.', 'warning');
      return;
    }
    const selectedLead = myLeads.find((l: any) => l.id === selectedLeadId);
    const parentName = selectedLead?.fatherName || selectedLead?.parentName || 'Parent';
    const studentName = selectedLead?.studentName || 'your child';

    const selectedSchools = matches
      .map((m: any, idx: number) => {
        const sId = getSchoolId(m, idx);
        return { ...(m.school || m), id: sId, matchScore: m.matchScore ?? m.score ?? 0 };
      })
      .filter((s: any) => compareIds.includes(s.id))
      .slice(0, 4);

    const rawGrade = String(selectedLead?.admissionClass || selectedLead?.applyingForGrade || selectedLead?.classGrade || '6').trim();
    const classNum = rawGrade.replace(/^class\s*/i, '');
    const leadBoard = selectedLead?.board || selectedLead?.preferredBoard || board || 'CBSE';
    const budgetRange =
      selectedLead?.annualBudget ||
      (selectedLead?.budgetMin || selectedLead?.budgetMax
        ? `₹${(Number(selectedLead?.budgetMin || 300000) / 100000).toFixed(0)}L – ₹${(Number(selectedLead?.budgetMax || 600000) / 100000).toFixed(0)}L`
        : `₹${(Number(budget || 500000) / 100000).toFixed(0)}L`);

    const schoolLines = selectedSchools.map((s: any, idx: number) => {
      const feeMin = Number(s.minFeeAnnual || s.annualFeeMin || 0);
      const feeMax = Number(s.maxFeeAnnual || s.annualFeeMax || 0);
      const feeStr = feeMin && feeMax ? `₹${(feeMin / 100000).toFixed(2)}L - ₹${(feeMax / 100000).toFixed(2)}L` : (s.annualFee || 'On Request');
      return `${idx + 1}. ${s.name} – ${feeStr}`;
    }).join('\n');

    const msg = `Hello ${parentName}! Welcome to *BoardingEdu*\n\nThank you for reaching out! We help parents find the best Boarding & Day Schools across India with free admission guidance.\n\nBased on your requirements for *${studentName} (Class ${classNum} – ${leadBoard})* within your budget of *${budgetRange}*, here are the recommended schools & fee structure:\n\n*Recommended Schools & Fee Structure*\n${schoolLines}\n\nPlease reply with any school name if you would like its complete details.\n\nThank you!\n*Team BoardingEdu*`;

    const targetPhone = String(selectedLead?.whatsappNumber || selectedLead?.parentPhone || '').replace(/\D/g, '').slice(-10);
    const fallbackUrl = targetPhone ? `https://wa.me/91${targetPhone}?text=${encodeURIComponent(msg)}` : `https://wa.me/?text=${encodeURIComponent(msg)}`;

    if (selectedLead?.id) {
      try {
        const res = await apiCall('/whatsapp/generate-link', 'POST', {
          lead_id: selectedLead.id,
          leadId: selectedLead.id,
          message: msg,
        });
        const waUrl = res?.whatsappUrl || res?.whatsapp_url || res?.waUrl || res?.url || res?.data?.whatsappUrl || res?.data?.whatsapp_url || res?.data?.waUrl || res?.data?.url || fallbackUrl;
        const opened = window.open(waUrl, '_blank', 'noopener,noreferrer');
        if (!opened || opened.closed || typeof opened.closed === 'undefined') {
          window.location.href = waUrl;
        }
        onShowToast(`${selectedSchools.length} School recommendations opened on WhatsApp!`, 'success');
        return;
      } catch (err: any) {
        onShowToast(err?.message || 'Opening direct WhatsApp share.', 'warning');
      }
    }
    const opened = window.open(fallbackUrl, '_blank', 'noopener,noreferrer');
    if (!opened || opened.closed || typeof opened.closed === 'undefined') {
      window.location.href = fallbackUrl;
    }
  };

  const getSchoolId = (m: any, idx: number) => {
    const s = m?.school || m || {};
    return String(s.id || s._id || s.school_id || s.schoolId || s.schoolCode || s.name || `school_${idx}`);
  };

  const toggleCompare = (schoolId: string) => {
    setCompareIds((prev) =>
      prev.includes(schoolId) ? prev.filter((id) => id !== schoolId) : [...prev, schoolId]
    );
  };

  const toggleSelectAll = () => {
    const allIds = matches.map((m: any, idx: number) => getSchoolId(m, idx));
    if (allIds.length === 0) return;
    if (compareIds.length === allIds.length) {
      setCompareIds([]);
    } else {
      setCompareIds(allIds);
    }
  };

  const comparedSchools = matches
    .map((m, idx) => {
      const s = m.school || m;
      const sId = getSchoolId(m, idx);
      return { ...s, id: sId, matchScore: m.matchScore ?? m.score ?? 0 };
    })
    .filter((s) => compareIds.includes(s.id));

  return (
    <div className="card">
      <div className="card-header" style={{ flexWrap: 'wrap', gap: '10px' }}>
        <div>
          <h3 className="card-title"><CrmIcon name="sparkles" size={16} /> 8-Criteria School Matching &amp; Suggested Schools</h3>
          <span className="card-subtitle">
            Powered by live PostgreSQL master dataset &amp; matching_criteria_weights (=100) — Shortlist, Compare &amp; Share on WhatsApp
          </span>
        </div>
        {compareIds.length > 0 && (
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '12.5px', fontWeight: 700, color: '#1E3A8A' }}>
              {compareIds.length} Selected
            </span>
            <button
              type="button"
              className="btn btn-sm"
              style={{
                backgroundColor: '#16A34A',
                color: '#FFFFFF',
                border: '1px solid #15803D',
                fontWeight: 700,
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                padding: '6px 12px',
                borderRadius: '8px',
                cursor: 'pointer',
              }}
              onClick={handleShareSelectedWhatsApp}
              title={`Send all ${compareIds.length} selected schools to parent via WhatsApp`}
            >
              <CrmIcon name="send" size={14} color="#FFFFFF" /> Send {compareIds.length} on WhatsApp
            </button>
            {compareIds.length >= 2 && (
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => setShowCompareModal(true)}
              >
                Compare Selected ({compareIds.length})
              </button>
            )}
            <button
              type="button"
              className="btn btn-sm btn-outline"
              onClick={() => setCompareIds([])}
            >
              Deselect All
            </button>
          </div>
        )}
      </div>

      {/* Optional Lead Selector to Auto-Fill & Shortlist (Compact Responsive Dropdown) */}
      <div style={{ marginBottom: '12px', display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
        <label className="form-label" style={{ margin: 0, lineHeight: 1.35, fontSize: '12px' }}>
          Link Student Lead (for Shortlist &amp; WhatsApp):
        </label>
        <div style={{ position: 'relative', width: '100%', maxWidth: '360px' }}>
          {(() => {
            const activeLead = myLeads.find((x: any) => (x.id || x._id) === selectedLeadId);
            const q = leadDropdownSearch.trim().toLowerCase();
            const filteredLeads = q
              ? myLeads.filter((l: any) =>
                  `${l.leadNumber || ''} ${l.studentName || ''} ${l.parentName || ''} ${l.applyingForGrade || l.admissionClass || ''}`
                    .toLowerCase()
                    .includes(q)
                )
              : myLeads;
            return (
              <>
                <button
                  type="button"
                  className="form-control"
                  onClick={() => setLeadDropdownOpen((prev) => !prev)}
                  style={{
                    width: '100%',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '8px',
                    textAlign: 'left',
                    fontSize: '12.5px',
                    padding: '7px 10px',
                    cursor: 'pointer',
                    background: '#FFFFFF',
                  }}
                >
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: activeLead ? '#0F172A' : '#64748B', fontWeight: activeLead ? 600 : 400 }}>
                    {activeLead
                      ? `${activeLead.leadNumber || String(activeLead.id || '').slice(0, 6)} — ${activeLead.studentName} (${activeLead.applyingForGrade || activeLead.admissionClass || 'Class'})`
                      : `Select Assigned Lead (${myLeads.length})`}
                  </span>
                  <CrmIcon name="chevron-down" size={14} color="#64748B" />
                </button>

                {leadDropdownOpen && (
                  <div
                    style={{
                      position: 'absolute',
                      top: 'calc(100% + 4px)',
                      left: 0,
                      right: 0,
                      width: '100%',
                      background: '#FFFFFF',
                      border: '1px solid #CBD5E1',
                      borderRadius: '10px',
                      boxShadow: '0 10px 25px rgba(15, 23, 42, 0.14)',
                      zIndex: 60,
                      overflow: 'hidden',
                    }}
                  >
                    <div style={{ padding: '7px', borderBottom: '1px solid #E2E8F0', background: '#F8FAFC' }}>
                      <input
                        type="text"
                        className="form-control"
                        value={leadDropdownSearch}
                        onChange={(e) => setLeadDropdownSearch(e.target.value)}
                        placeholder="Search student or LD ID..."
                        style={{ fontSize: '12px', padding: '5px 8px', height: '30px' }}
                        autoFocus
                      />
                    </div>
                    <div style={{ maxHeight: '210px', overflowY: 'auto', WebkitOverflowScrolling: 'touch' }}>
                      <button
                        type="button"
                        onClick={() => {
                          handleSelectLeadPreset('');
                          setLeadDropdownOpen(false);
                          setLeadDropdownSearch('');
                        }}
                        style={{
                          width: '100%',
                          textAlign: 'left',
                          padding: '7px 10px',
                          border: 'none',
                          borderBottom: '1px solid #F1F5F9',
                          background: !selectedLeadId ? '#EFF6FF' : '#FFFFFF',
                          color: '#64748B',
                          fontSize: '12px',
                          cursor: 'pointer',
                        }}
                      >
                        -- None (Manual Criteria Only) --
                      </button>
                      {filteredLeads.length === 0 ? (
                        <div style={{ padding: '10px', fontSize: '12px', color: '#64748B', textAlign: 'center' }}>
                          No matching leads found
                        </div>
                      ) : (
                        filteredLeads.map((l: any) => {
                          const lid = l.id || l._id;
                          const isSel = lid === selectedLeadId;
                          return (
                            <button
                              key={lid}
                              type="button"
                              onClick={() => {
                                handleSelectLeadPreset(lid);
                                setLeadDropdownOpen(false);
                                setLeadDropdownSearch('');
                              }}
                              style={{
                                width: '100%',
                                textAlign: 'left',
                                padding: '7px 10px',
                                border: 'none',
                                borderBottom: '1px solid #F1F5F9',
                                background: isSel ? '#EFF6FF' : '#FFFFFF',
                                color: isSel ? '#1D4ED8' : '#0F172A',
                                fontWeight: isSel ? 700 : 500,
                                fontSize: '12px',
                                cursor: 'pointer',
                                display: 'flex',
                                justifyContent: 'space-between',
                                alignItems: 'center',
                                gap: '6px',
                              }}
                            >
                              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                <strong>{l.leadNumber || String(lid || '').slice(0, 6)}</strong> &mdash; {l.studentName}
                              </span>
                              <span style={{ fontSize: '11px', color: '#64748B', whiteSpace: 'nowrap', flexShrink: 0 }}>
                                {l.applyingForGrade || l.admissionClass || 'Class'}
                              </span>
                            </button>
                          );
                        })
                      )}
                    </div>
                  </div>
                )}
              </>
            );
          })()}
        </div>
      </div>

      <form
        onSubmit={handleRunMatch}
        className="ai-match-form"
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))',
          gap: '10px',
          marginBottom: '16px',
        }}
      >
        <div>
          <label className="form-label">Board</label>
          <select className="form-control" value={board} onChange={(e) => setBoard(e.target.value)}>
            <option value="CBSE">CBSE</option>
            <option value="ICSE">ICSE</option>
            <option value="IB">IB</option>
            <option value="IGCSE">IGCSE</option>
          </select>
        </div>
        <div>
          <label className="form-label">Location</label>
          <input
            type="text"
            className="form-control"
            value={city}
            onChange={(e) => setCity(e.target.value)}
          />
        </div>
        <div>
          <label className="form-label">Max Budget (₹)</label>
          <input
            type="number"
            className="form-control"
            value={budget}
            onChange={(e) => setBudget(e.target.value)}
          />
        </div>
        <div>
          <label className="form-label">Class</label>
          <input
            type="text"
            className="form-control"
            value={admissionClass}
            onChange={(e) => setAdmissionClass(e.target.value)}
          />
        </div>
        <div>
          <label className="form-label">Gender Pref</label>
          <select className="form-control" value={genderPref} onChange={(e) => setGenderPref(e.target.value)}>
            <option value="co_ed">Co-Ed</option>
            <option value="boys">Boys</option>
            <option value="girls">Girls</option>
          </select>
        </div>
        <div>
          <label className="form-label">School Type</label>
          <select className="form-control" value={schoolType} onChange={(e) => setSchoolType(e.target.value)}>
            <option value="boarding">Boarding</option>
            <option value="day_boarding">Day Boarding</option>
          </select>
        </div>
        <div className="ai-match-submit" style={{ display: 'flex', alignItems: 'flex-end' }}>
          <button type="submit" className="btn btn-primary" disabled={loading} style={{ width: '100%' }}>
            {loading ? 'Scoring...' : 'Run Match'}
          </button>
        </div>
      </form>

      {matches.length === 0 ? (
        <div
          style={{
            textAlign: 'center',
            color: '#64748B',
            padding: '22px 14px',
            background: '#F8FAFC',
            border: '1px dashed #CBD5E1',
            borderRadius: '10px',
            fontSize: '13px',
            lineHeight: 1.5,
          }}
        >
          Click <strong>Run Match</strong> to score schools from the live PostgreSQL master directory.
        </div>
      ) : (
      <div className="table-container" style={{ overflowX: 'auto', WebkitOverflowScrolling: 'touch' }}>
        <table className="data-table" style={{ minWidth: '640px' }}>
          <thead>
            <tr>
              <th style={{ width: '68px', textAlign: 'center' }}>
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                  <input
                    type="checkbox"
                    checked={matches.length > 0 && compareIds.length === matches.length}
                    ref={(el) => {
                      if (el) {
                        el.indeterminate = compareIds.length > 0 && compareIds.length < matches.length;
                      }
                    }}
                    onChange={toggleSelectAll}
                    title={
                      matches.length > 0 && compareIds.length === matches.length
                        ? 'Deselect All Schools'
                        : 'Select All Schools'
                    }
                    style={{ cursor: 'pointer', width: '15px', height: '15px' }}
                  />
                  <span style={{ fontSize: '11px', fontWeight: 700 }}>CMP</span>
                </div>
              </th>
              <th>School</th>
              <th>Board &amp; City</th>
              <th>Annual Fee</th>
              <th>Match Score</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {matches.map((m: any, idx: number) => {
                const sId = getSchoolId(m, idx);
                const s = { ...(m.school || m), id: sId, matchScore: m.matchScore ?? m.score ?? 0 };
                const isSelected = compareIds.includes(sId);
                return (
                  <tr key={sId} style={isSelected ? { backgroundColor: '#F0F9FF' } : undefined}>
                    <td style={{ textAlign: 'center' }}>
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => toggleCompare(sId)}
                        title={isSelected ? 'Deselect this school' : 'Select this school'}
                        style={{ cursor: 'pointer', width: '15px', height: '15px' }}
                      />
                    </td>
                    <td>
                      <strong style={{ cursor: 'pointer', color: '#1E3A8A' }} onClick={() => setProfileSchool(s)}>
                        {s.name}
                      </strong>
                      <div style={{ fontSize: '11px', color: '#64748B' }}>
                        {s.genderType || 'Co-Ed'} &bull; Classes {s.classesOffered || '1-12'}
                      </div>
                    </td>
                    <td>
                      {s.board} &bull; {s.city}{s.state ? `, ${s.state}` : ''}
                    </td>
                    <td>
                      ₹{Number(s.minFeeAnnual || s.annualFeeMin || 0).toLocaleString('en-IN')} - ₹
                      {Number(s.maxFeeAnnual || s.annualFeeMax || 0).toLocaleString('en-IN')}
                    </td>
                    <td>
                      <span className="badge badge-success">
                        {Math.round(Number(s.matchScore || 0))}% Match
                      </span>
                    </td>
                    <td>
                      <div style={{ display: 'flex', gap: '5px', flexWrap: 'wrap' }}>
                        <button type="button" className="btn btn-sm btn-outline" onClick={() => setProfileSchool(s)}>
                          Profile
                        </button>
                        <button type="button" className="btn btn-sm btn-primary" onClick={() => handleShortlistSchool(s)}>
                          + Shortlist
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-outline"
                          style={{ color: '#15803D', borderColor: '#BBF7D0' }}
                          onClick={() => handleShareWhatsAppSchool(s)}
                        >
                          WhatsApp
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
          </tbody>
        </table>
      </div>
      )}

      {/* School Profile Modal */}
      {profileSchool && (
        <div className="modal-overlay" onClick={() => setProfileSchool(null)}>
          <div className="modal-content" style={{ maxWidth: '520px' }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3 style={{ fontSize: '15px', fontWeight: 800, margin: 0 }}>{profileSchool.name}</h3>
              <button type="button" className="btn btn-sm btn-outline" onClick={() => setProfileSchool(null)}>
                <CrmIcon name="x" size={16} />
              </button>
            </div>
            <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '10px', fontSize: '13px' }}>
              <div><strong>Board:</strong> {profileSchool.board || '—'} &bull; <strong>Location:</strong> {profileSchool.city}, {profileSchool.state}</div>
              <div><strong>Annual Fee Range:</strong> ₹{Number(profileSchool.minFeeAnnual || profileSchool.annualFeeMin || 0).toLocaleString('en-IN')} – ₹{Number(profileSchool.maxFeeAnnual || profileSchool.annualFeeMax || 0).toLocaleString('en-IN')}</div>
              <div><strong>Classes Offered:</strong> {profileSchool.classesOffered || '1-12'} &bull; <strong>Type:</strong> {profileSchool.genderType || 'Co-Ed'}</div>
              <div><strong>Match Score:</strong> <span className="badge badge-success">{Math.round(Number(profileSchool.matchScore || 0))}%</span></div>
              {profileSchool.phone && <div><strong>Contact:</strong> {profileSchool.phone}</div>}
            </div>
            <div className="modal-footer">
              <button type="button" className="btn btn-outline" onClick={() => handleShareWhatsAppSchool(profileSchool)}>
                Share on WhatsApp
              </button>
              <button type="button" className="btn btn-primary" onClick={() => handleShortlistSchool(profileSchool)}>
                Add to Shortlist
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Side-by-Side School Comparison Modal */}
      {showCompareModal && comparedSchools.length >= 2 && (
        <div className="modal-overlay" onClick={() => setShowCompareModal(false)}>
          <div className="modal-content" style={{ maxWidth: '780px' }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3 style={{ fontSize: '15px', fontWeight: 800, margin: 0 }}>
                School Comparison ({comparedSchools.length} Schools)
              </h3>
              <button type="button" className="btn btn-sm btn-outline" onClick={() => setShowCompareModal(false)}>
                <CrmIcon name="x" size={16} />
              </button>
            </div>
            <div className="modal-body">
              <div className="table-container">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Criteria</th>
                      {comparedSchools.map((s) => (
                        <th key={s.id}>{s.name}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td><strong>Match Score</strong></td>
                      {comparedSchools.map((s) => (
                        <td key={s.id}><span className="badge badge-success">{Math.round(Number(s.matchScore || 0))}%</span></td>
                      ))}
                    </tr>
                    <tr>
                      <td><strong>Board</strong></td>
                      {comparedSchools.map((s) => <td key={s.id}>{s.board || '—'}</td>)}
                    </tr>
                    <tr>
                      <td><strong>City / State</strong></td>
                      {comparedSchools.map((s) => <td key={s.id}>{s.city}{s.state ? `, ${s.state}` : ''}</td>)}
                    </tr>
                    <tr>
                      <td><strong>Annual Fee</strong></td>
                      {comparedSchools.map((s) => (
                        <td key={s.id}>₹{Number(s.minFeeAnnual || s.annualFeeMin || 0).toLocaleString('en-IN')} – ₹{Number(s.maxFeeAnnual || s.annualFeeMax || 0).toLocaleString('en-IN')}</td>
                      ))}
                    </tr>
                    <tr>
                      <td><strong>Gender / Type</strong></td>
                      {comparedSchools.map((s) => <td key={s.id}>{s.genderType || 'Co-Ed'}</td>)}
                    </tr>
                    <tr>
                      <td><strong>Classes</strong></td>
                      {comparedSchools.map((s) => <td key={s.id}>{s.classesOffered || '1-12'}</td>)}
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
            <div className="modal-footer">
              <button type="button" className="btn btn-primary" onClick={() => setShowCompareModal(false)}>
                Close Comparison
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

const SMART_TEMPLATE_PRESETS = [
  {
    name: 'Welcome Parent Enquiry',
    body: 'Hello {parentName}! Thank you for contacting BoardingEdu for {studentName}. Our counsellor will shortly share the best boarding school options matching your budget & board preference.',
  },
  {
    name: 'Curated School Shortlist Share',
    body: 'Dear {parentName}, based on your preferences for {studentName}, we have shortlisted top boarding schools including {schoolName}. Please reply to schedule a campus visit or Zoom session.',
  },
  {
    name: 'Campus Tour & School Visit Invitation',
    body: 'Hello {parentName}, your campus visit to {schoolName} for {studentName} is ready to be scheduled. Please confirm your preferred date and time slot.',
  },
  {
    name: 'Online Zoom Virtual Tour Link',
    body: 'Dear {parentName}, join the online Zoom virtual school tour for {schoolName} ({studentName}). Our Senior Manager will walk you through hostel, academics, and fee details.',
  },
  {
    name: 'Parent Follow-up Reminder',
    body: 'Hello {parentName}, checking in regarding {studentName}\'s boarding school admission at {schoolName}. Let us know if you have any questions about entrance test or fee structure.',
  },
  {
    name: 'Fee Installment & Payment Confirmation',
    body: 'Dear {parentName}, thank you! We have received the fee installment for {studentName} at {schoolName}. Your official receipt has been updated in our admission ledger.',
  },
  {
    name: 'Document Checklist for Admission',
    body: 'Dear {parentName}, to complete {studentName}\'s registration at {schoolName}, please share Birth Certificate, Transfer Certificate (TC), previous report card, and 4 passport photos.',
  },
  {
    name: 'Admission Confirmed Congratulations',
    body: 'Congratulations {parentName}! {studentName}\'s admission to {schoolName} has been officially confirmed. Wishing {studentName} a bright future ahead!',
  },
];

const DEFAULT_FIRST_MESSAGE_TEMPLATE = `Thank you for connecting with BoardingEdu! 🎓
Based on your recent admission inquiry, we have recorded your details below:
👤 Parent Name: {{Parent_Name}}
👦 Student Name: {{Student_Name}}
📌 Class: {{Class}}
📚 Curriculum: {{Board}}
📍 Preferred Location: {{Location}}
💰 Annual Fee Budget: {{Budget}}
Please confirm if all the above details are correct by replying with "YES" (or let us know if any changes are needed).
Our academic team is currently shortlisting the best boarding schools matching your preferences. Shortly after your confirmation, our Senior Admission Manager will personally connect with you to share the best school options and guide you through the complete admission process.
Thank you once again for trusting BoardingEdu with {{Student_Name}}’s future! 🙏
Warm regards,
Team BoardingEdu`;

const DEFAULT_AUTO_CHAT_FLOWS = [
  {
    id: 'opt1_brochure',
    name: 'Option 1 — School Brochure & Campus Details',
    trigger: 'Parent replies "1", "brochure", "campus details", "prospectus", or "fee details"',
    body: 'Hello {{Parent_Name}}! Here are the Brochure & Campus Details for {{Student_Name}} (Board, Annual Fee, AC Hostels, Pure Veg & Non-Veg Dining, Sports Complex, 24/7 Medical Care). Reply 2 to book a free Online Zoom Counselling session or 3 to schedule an Offline Campus Visit!',
  },
  {
    id: 'opt2_zoom',
    name: 'Option 2 — Free Online Zoom Counselling Session',
    trigger: 'Parent replies "2", "zoom", "online counselling", "online session", or "video call"',
    body: 'Great choice, {{Parent_Name}}! We would love to schedule your Free Online Zoom Counselling Session for {{Student_Name}} (Class {{Class}} – {{Board}}). Please reply with your preferred Date & Time (e.g., "Tomorrow 4 PM" or "Saturday 11 AM"). Our senior counsellor will share the Zoom link immediately!',
  },
  {
    id: 'opt3_offline',
    name: 'Option 3 — Offline Campus Visit Scheduling',
    trigger: 'Parent replies "3", "offline visit", "campus visit", or "visit school"',
    body: 'Wonderful, {{Parent_Name}}! We will gladly arrange your Offline Campus Visit for {{Student_Name}} at {{School_Name}}. Please reply with your preferred Visit Date & Time (e.g., "This Saturday 11 AM"). Once confirmed, we will send your Campus Gate Pass, full address, and school coordinator contact!',
  },
  {
    id: 'budget_matcher',
    name: 'Budget & City Smart School Matcher',
    trigger: 'Parent mentions budget or city/state (e.g. "8 Lakh in Delhi", "5 to 6 Lakh", "Dehradun")',
    body: 'Here are the top verified boarding schools matching your {{Budget_Range}} budget in {{Preferred_Location}} with Board & Annual Fee details. Reply with the School Number (1–10) or School Name to get full details!',
  },
  {
    id: 'school_shortlist',
    name: 'School Selection & Shortlist Confirmation',
    trigger: 'Parent replies with a School Name or Number (e.g. "Kasiga School", "first school", "2")',
    body: 'Great choice! {{School_Name}} ({{City}}, {{Board}} | Annual Fee: {{School_Fee}}) has been shortlisted for {{Student_Name}}. Would you like to book an ONLINE Zoom Tour or an OFFLINE Campus Visit?',
  },
  {
    id: 'post_visit_fee',
    name: 'Post-Visit Fee & Installment Plan Options',
    trigger: 'After campus/online visit completes — Parent replies "FULL" or "INSTALLMENT"',
    body: 'Thank you for attending the visit of {{School_Name}}! To block {{Student_Name}}\'s Class {{Class}} seat (Annual Fee: {{School_Fee}}), reply FULL for One-Time Payment (5% early-bird discount) or INSTALLMENT for Easy Installments.',
  },
  {
    id: 'admission_confirm',
    name: 'Admission Seat Confirmation & Digital Receipt',
    trigger: 'Parent confirms fee payment — replies "paid", "payment done", or "receipt"',
    body: 'Congratulations, {{Parent_Name}}! We have received your fee payment for {{School_Name}} (Class {{Class}}). Your child\'s seat is officially confirmed with Admission ID & Official Digital Receipt link.',
  },
];

export function WhatsAppView({
  onShowToast,
}: {
  onShowToast: (m: string, t?: 'success' | 'danger' | 'warning') => void;
}) {
  const [templates, setTemplates] = useState<any[]>([]);
  const [showNewTpl, setShowNewTpl] = useState(false);
  const [tplName, setTplName] = useState('');
  const [tplBody, setTplBody] = useState(
    'Hello {parentName}! Sharing {schoolName} boarding details for {studentName}.'
  );
  const [tplSearch, setTplSearch] = useState('');
  const [showSearchDropdown, setShowSearchDropdown] = useState(false);
  const [selectedTemplate, setSelectedTemplate] = useState<any | null>(null);
  const [showPresetDropdown, setShowPresetDropdown] = useState(false);

  // Standard First Message edit state
  const [firstMsgTemplate, setFirstMsgTemplate] = useState<string>(DEFAULT_FIRST_MESSAGE_TEMPLATE);
  const [isEditingFirstMsg, setIsEditingFirstMsg] = useState(false);
  const [firstMsgDraft, setFirstMsgDraft] = useState<string>(DEFAULT_FIRST_MESSAGE_TEMPLATE);
  const [savingFirstMsg, setSavingFirstMsg] = useState(false);

  // Edit Manual Template modal state
  const [editingManualTpl, setEditingManualTpl] = useState<any | null>(null);
  const [editManualName, setEditManualName] = useState('');
  const [editManualBody, setEditManualBody] = useState('');
  const [savingManualEdit, setSavingManualEdit] = useState(false);

  // Section 2 Automated Chat Templates state & editor
  const [autoChatFlows, setAutoChatFlows] = useState<typeof DEFAULT_AUTO_CHAT_FLOWS>(DEFAULT_AUTO_CHAT_FLOWS);
  const [editingAutoIdx, setEditingAutoIdx] = useState<number | null>(null);
  const [editAutoName, setEditAutoName] = useState('');
  const [editAutoTrigger, setEditAutoTrigger] = useState('');
  const [editAutoBody, setEditAutoBody] = useState('');
  const [savingAutoEdit, setSavingAutoEdit] = useState(false);

  const [showBotModal, setShowBotModal] = useState(false);
  const [botStatus, setBotStatus] = useState<any>({ isConnected: false });

  const loadWaData = async () => {
    try {
      const [tRes, bRes, firstRes, autoRes] = await Promise.all([
        apiCall('/whatsapp-templates').catch(() => ({ templates: [] })),
        apiCall('/whatsapp/bot/status?init=false').catch(() => ({ isConnected: false })),
        apiCall('/settings/wa_first_message_template').catch(() => null),
        apiCall('/settings/wa_auto_chat_templates').catch(() => null),
      ]);
      setTemplates(tRes?.templates || tRes?.data?.templates || []);
      setBotStatus(bRes?.data || bRes || { isConnected: false });
      const savedFirst = firstRes?.value || firstRes?.data?.value;
      if (typeof savedFirst === 'string' && savedFirst.trim()) {
        setFirstMsgTemplate(savedFirst);
        setFirstMsgDraft(savedFirst);
      }
      const savedAuto = autoRes?.value || autoRes?.data?.value;
      if (Array.isArray(savedAuto) && savedAuto.length > 0) {
        setAutoChatFlows(savedAuto);
      }
    } catch {
      // ignore
    }
  };

  const handleSaveFirstMsgTemplate = async () => {
    if (!firstMsgDraft.trim()) {
      onShowToast('First message template cannot be empty.', 'warning');
      return;
    }
    setSavingFirstMsg(true);
    try {
      await apiCall('/settings/wa_first_message_template', 'PUT', {
        value: firstMsgDraft.trim(),
        category: 'whatsapp',
        description: 'Standard First Message Template for Lead Submit & School Recommendations',
      });
      setFirstMsgTemplate(firstMsgDraft.trim());
      setIsEditingFirstMsg(false);
      onShowToast('Standard First Message Template saved!', 'success');
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to save First Message template.', 'danger');
    } finally {
      setSavingFirstMsg(false);
    }
  };

  const handleOpenEditManualTpl = (t: any) => {
    setEditingManualTpl(t);
    setEditManualName(t.name || t.title || '');
    setEditManualBody(t.content || t.body || t.templateText || '');
  };

  const handleSaveManualEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingManualTpl) return;
    if (!editManualName.trim() || !editManualBody.trim()) {
      onShowToast('Template name and body are required.', 'warning');
      return;
    }
    setSavingManualEdit(true);
    try {
      const targetId = editingManualTpl.id || editingManualTpl.templateKey;
      await apiCall(`/whatsapp/templates/${targetId}`, 'PUT', {
        name: editManualName.trim(),
        body: editManualBody.trim(),
      });
      onShowToast('Template updated successfully!', 'success');
      setEditingManualTpl(null);
      setSelectedTemplate(null);
      loadWaData();
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to update template.', 'danger');
    } finally {
      setSavingManualEdit(false);
    }
  };

  const handleOpenAddAutoFlow = () => {
    setEditingAutoIdx(-1);
    setEditAutoName('');
    setEditAutoTrigger('');
    setEditAutoBody('Hello {{Parent_Name}}! Thank you for contacting *BoardingEdu*. How can we help you for {{Student_Name}}?');
  };

  const handleOpenEditAutoFlow = (idx: number) => {
    const item = autoChatFlows[idx];
    if (!item) return;
    setEditingAutoIdx(idx);
    setEditAutoName(item.name);
    setEditAutoTrigger(item.trigger);
    setEditAutoBody(item.body);
  };

  const handleDeleteAutoFlow = async (idx: number) => {
    const target = autoChatFlows[idx];
    if (!target) return;
    const updatedList = autoChatFlows.filter((_, i) => i !== idx);
    try {
      await apiCall('/settings/wa_auto_chat_templates', 'PUT', {
        value: updatedList,
        category: 'whatsapp',
        description: 'Automated WhatsApp Bot Smart Reply Templates',
      });
      setAutoChatFlows(updatedList);
      onShowToast(`Deleted "${target.name}" auto-chat template.`, 'success');
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to delete automated chat template.', 'danger');
    }
  };

  const handleSaveAutoEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (editingAutoIdx === null) return;
    if (!editAutoName.trim() || !editAutoBody.trim()) {
      onShowToast('Template name and reply body are required.', 'warning');
      return;
    }
    setSavingAutoEdit(true);
    try {
      const updatedList =
        editingAutoIdx === -1
          ? [
              ...autoChatFlows,
              {
                id: `custom_${Date.now()}`,
                name: editAutoName.trim(),
                trigger: editAutoTrigger.trim() || 'Custom keyword trigger',
                body: editAutoBody.trim(),
              },
            ]
          : autoChatFlows.map((item, idx) =>
              idx === editingAutoIdx
                ? {
                    ...item,
                    name: editAutoName.trim(),
                    trigger: editAutoTrigger.trim() || item.trigger,
                    body: editAutoBody.trim(),
                  }
                : item
            );
      await apiCall('/settings/wa_auto_chat_templates', 'PUT', {
        value: updatedList,
        category: 'whatsapp',
        description: 'Automated WhatsApp Bot Smart Reply Templates',
      });
      setAutoChatFlows(updatedList);
      const wasAdding = editingAutoIdx === -1;
      setEditingAutoIdx(null);
      onShowToast(
        wasAdding ? 'New Automated Chat Template added & activated on WhatsApp Bot!' : 'Automated chat template updated!',
        'success'
      );
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to save automated chat template.', 'danger');
    } finally {
      setSavingAutoEdit(false);
    }
  };

  useEffect(() => {
    loadWaData();
    const interval = setInterval(() => {
      apiCall('/whatsapp/bot/status?init=false')
        .then((res) => setBotStatus(res?.data || res))
        .catch(() => {});
    }, 8000);
    return () => clearInterval(interval);
  }, []);

  // Smart half-name / partial substring matching for existing templates
  const filteredTemplates = templates.filter((t: any) => {
    const q = tplSearch.trim().toLowerCase();
    if (!q) return true;
    const name = String(t.name || t.title || '').toLowerCase();
    const body = String(t.content || t.body || t.templateText || '').toLowerCase();
    return q.split(/\s+/).every((part) => name.includes(part) || body.includes(part));
  });

  // Smart preset + existing template suggestions when typing half name in "Create New Template"
  const newTplSuggestions = (() => {
    const q = tplName.trim().toLowerCase();
    if (!q) return [];
    const combined = [
      ...templates.map((t: any) => ({
        name: String(t.name || t.title || ''),
        body: String(t.content || t.body || t.templateText || ''),
        source: 'Existing',
      })),
      ...SMART_TEMPLATE_PRESETS.map((p) => ({ ...p, source: 'Suggested' })),
    ];
    const seen = new Set<string>();
    return combined
      .filter((item) => {
        const key = item.name.toLowerCase();
        if (!key || seen.has(key)) return false;
        const matches = q.split(/\s+/).every((part) => key.includes(part) || item.body.toLowerCase().includes(part));
        if (matches) seen.add(key);
        return matches;
      })
      .slice(0, 6);
  })();

  const handleSaveTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (tplBody.length > 2000) {
      onShowToast('Template exceeds 2000 character limit.', 'warning');
      return;
    }
    try {
      await apiCall('/whatsapp-templates', 'POST', {
        name: tplName.trim(),
        category: 'admission_followup',
        content: tplBody.trim(),
      });
      onShowToast('WhatsApp template registered cleanly!', 'success');
      setShowNewTpl(false);
      setTplName('');
      loadWaData();
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to save template.', 'danger');
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
      {/* WhatsApp Bot Connection Card */}
      <div
        className="wa-hero-banner"
        style={{
          background: botStatus?.isConnected
            ? 'linear-gradient(135deg, #F0FDF4 0%, #DCFCE7 100%)'
            : 'linear-gradient(135deg, #FEF3C7 0%, #FEF9C3 100%)',
          border: botStatus?.isConnected ? '2px solid #86EFAC' : '2px solid #FDE047',
          borderRadius: '16px',
          padding: '20px 24px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '16px',
          boxShadow: '0 4px 15px rgba(0,0,0,0.05)',
        }}
      >
        <div className="wa-hero-info" style={{ display: 'flex', alignItems: 'center', gap: '16px', flex: '1 1 260px', minWidth: 0 }}>
          <div
            className="wa-hero-icon"
            style={{
              width: '52px',
              height: '52px',
              minWidth: '52px',
              flexShrink: 0,
              borderRadius: '14px',
              backgroundColor: botStatus?.isConnected ? '#16A34A' : '#D97706',
              color: '#FFFFFF',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: '24px',
              boxShadow: '0 4px 10px rgba(0,0,0,0.1)',
            }}
          >
            {botStatus?.isConnected ? <CrmIcon name="check" size={22} /> : <CrmIcon name="message-square" size={22} />}
          </div>
          <div style={{ minWidth: 0 }}>
            <div className="wa-hero-title" style={{ fontSize: '16px', fontWeight: 800, color: '#0F172A', lineHeight: 1.3 }}>
              WhatsApp Bot &amp; Personal Sender: {botStatus?.isConnected ? 'CONNECTED & ACTIVE' : 'CONNECT PHONE (QR / OTP)'}
            </div>
            <div className="wa-hero-desc" style={{ fontSize: '13px', color: '#475569', marginTop: '3px', lineHeight: 1.45 }}>
              {botStatus?.isConnected
                ? `Active Sender: +${botStatus.activeNumber || '7249417658'} • Every manager and counsellor can connect their personal WhatsApp to message parents directly.`
                : 'Connect your WhatsApp account to enable direct parent messaging (QR Code Scan or Mobile Number & OTP Verification).'}
            </div>
          </div>
        </div>

        <button
          type="button"
          className="wa-hero-cta"
          onClick={() => setShowBotModal(true)}
          style={{
            backgroundColor: botStatus?.isConnected ? '#0F172A' : '#16A34A',
            color: '#FFFFFF',
            border: 'none',
            borderRadius: '10px',
            padding: '12px 24px',
            fontSize: '14px',
            fontWeight: 800,
            cursor: 'pointer',
            boxShadow: '0 4px 12px rgba(0,0,0,0.15)',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '8px',
          }}
        >
          <CrmIcon name={botStatus?.isConnected ? 'settings' : 'message-square'} size={16} />
          <span>{botStatus?.isConnected ? 'Manage WhatsApp / Change Number' : 'Connect WhatsApp (QR / OTP)'}</span>
        </button>
      </div>

      <WhatsAppBotModal
        isOpen={showBotModal}
        onClose={() => {
          setShowBotModal(false);
          loadWaData();
        }}
        onShowToast={onShowToast}
      />

      {/* SECTION 1: FIRST MESSAGE & MANUAL WHATSAPP TEMPLATES */}
      <div className="card">
        <div className="card-header" style={{ flexWrap: 'wrap', gap: '10px' }}>
          <div>
            <h3 className="card-title"><CrmIcon name="smartphone" size={16} /> Section 1: First Message &amp; Manual Templates</h3>
            <span className="card-subtitle">
              Standard First Message auto-used on Lead Submit &amp; School Selection (works with both connected WhatsApp Bot &amp; direct wa.me)
            </span>
          </div>
          <button
            type="button"
            className="btn btn-sm btn-primary wa-new-tpl-btn"
            onClick={() => {
              setTplName('');
              setShowNewTpl(true);
            }}
          >
            <CrmIcon name="plus" size={16} /> New Template
          </button>
        </div>

        {/* Standard First Message Format Preview Box */}
        <div
          style={{
            background: 'linear-gradient(135deg, #F0FDF4 0%, #EFF6FF 100%)',
            border: '1.5px solid #86EFAC',
            borderRadius: '12px',
            padding: '14px 16px',
            marginBottom: '16px',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap', marginBottom: '8px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <strong style={{ fontSize: '14px', color: '#0F172A' }}>
                Standard First Message Format (Lead Submit &amp; School Recommendation)
              </strong>
              <span
                style={{
                  fontSize: '10px',
                  fontWeight: 800,
                  background: '#16A34A',
                  color: '#FFFFFF',
                  padding: '2px 8px',
                  borderRadius: '999px',
                }}
              >
                ACTIVE DEFAULT (BOT + WA.ME)
              </span>
            </div>
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              {!isEditingFirstMsg ? (
                <>
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    onClick={() => {
                      setFirstMsgDraft(firstMsgTemplate);
                      setIsEditingFirstMsg(true);
                    }}
                  >
                    Edit Template
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-success"
                    onClick={() => {
                      navigator.clipboard?.writeText(firstMsgTemplate).catch(() => {});
                      onShowToast('Standard First Message Template copied!', 'success');
                    }}
                  >
                    Copy First Message Template
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    className="btn btn-sm btn-success"
                    disabled={savingFirstMsg}
                    onClick={handleSaveFirstMsgTemplate}
                  >
                    {savingFirstMsg ? 'Saving...' : 'Save Template'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-outline"
                    onClick={() => setFirstMsgDraft(DEFAULT_FIRST_MESSAGE_TEMPLATE)}
                  >
                    Reset Default
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-outline"
                    onClick={() => setIsEditingFirstMsg(false)}
                  >
                    Cancel
                  </button>
                </>
              )}
            </div>
          </div>
          {isEditingFirstMsg ? (
            <textarea
              className="form-control"
              rows={13}
              value={firstMsgDraft}
              onChange={(e) => setFirstMsgDraft(e.target.value)}
              style={{
                fontSize: '12.5px',
                lineHeight: 1.55,
                fontFamily: 'inherit',
                background: '#FFFFFF',
              }}
            />
          ) : (
            <div
              style={{
                background: '#FFFFFF',
                border: '1px solid #CBD5E1',
                borderRadius: '8px',
                padding: '12px 14px',
                fontSize: '12.5px',
                color: '#1E293B',
                lineHeight: 1.55,
                whiteSpace: 'pre-wrap',
              }}
            >
              {firstMsgTemplate}
            </div>
          )}
        </div>

        {/* Smart Half-Name Template Search & Live Autocomplete Suggestions */}
        <div style={{ position: 'relative', marginBottom: '14px' }}>
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
            <div style={{ position: 'relative', flex: 1 }}>
              <input
                type="text"
                className="form-control"
                placeholder="Search template by half name (e.g. camp, fol, short, adm, wel)..."
                value={tplSearch}
                onFocus={() => setShowSearchDropdown(true)}
                onBlur={() => setTimeout(() => setShowSearchDropdown(false), 180)}
                onChange={(e) => {
                  setTplSearch(e.target.value);
                  setShowSearchDropdown(true);
                  if (!e.target.value.trim()) setSelectedTemplate(null);
                }}
              />
              {showSearchDropdown && tplSearch.trim().length > 0 && (
                <div
                  style={{
                    position: 'absolute',
                    top: 'calc(100% + 4px)',
                    left: 0,
                    right: 0,
                    background: '#FFFFFF',
                    border: '1.5px solid #93C5FD',
                    borderRadius: '10px',
                    boxShadow: '0 12px 28px rgba(15, 23, 42, 0.14)',
                    zIndex: 50,
                    maxHeight: '260px',
                    overflowY: 'auto',
                  }}
                >
                  {filteredTemplates.length === 0 ? (
                    <div style={{ padding: '12px 14px', fontSize: '12.5px', color: '#64748B', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                      <span>No saved template matching &ldquo;{tplSearch}&rdquo;</span>
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        onMouseDown={(e) => {
                          e.preventDefault();
                          setTplName(tplSearch.trim());
                          setShowSearchDropdown(false);
                          setShowNewTpl(true);
                        }}
                      >
                        + Create &ldquo;{tplSearch.trim()}&rdquo;
                      </button>
                    </div>
                  ) : (
                    filteredTemplates.map((t: any, idx: number) => {
                      const title = t.name || t.title || 'Template';
                      const body = t.content || t.body || t.templateText || '';
                      return (
                        <div
                          key={t.id || idx}
                          onMouseDown={(e) => {
                            e.preventDefault();
                            setTplSearch(title);
                            setSelectedTemplate(t);
                            setShowSearchDropdown(false);
                          }}
                          style={{
                            padding: '10px 14px',
                            borderBottom: '1px solid #F1F5F9',
                            cursor: 'pointer',
                            background: '#FFFFFF',
                          }}
                          onMouseEnter={(e) => (e.currentTarget.style.background = '#EFF6FF')}
                          onMouseLeave={(e) => (e.currentTarget.style.background = '#FFFFFF')}
                        >
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                            <strong style={{ fontSize: '13px', color: '#1E3A8A' }}>{title}</strong>
                            <span style={{ fontSize: '10.5px', fontWeight: 700, color: '#15803D', background: '#DCFCE7', padding: '1px 7px', borderRadius: '999px' }}>
                              Use Suggestion
                            </span>
                          </div>
                          <div style={{ fontSize: '11.5px', color: '#475569', marginTop: '3px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                            {body}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              )}
            </div>
            {tplSearch && (
              <button
                type="button"
                className="btn btn-sm btn-outline"
                onClick={() => {
                  setTplSearch('');
                  setSelectedTemplate(null);
                }}
              >
                Clear
              </button>
            )}
          </div>
        </div>

        {/* Selected Template Quick Copy / Preview Box */}
        {selectedTemplate && (
          <div
            style={{
              background: 'linear-gradient(135deg, #EFF6FF 0%, #F0FDF4 100%)',
              border: '1.5px solid #93C5FD',
              borderRadius: '12px',
              padding: '14px 16px',
              marginBottom: '14px',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap', marginBottom: '6px' }}>
              <strong style={{ fontSize: '14px', color: '#0F172A', display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                <CrmIcon name="sparkles" size={15} color="#2563EB" /> Selected Template: {selectedTemplate.name || selectedTemplate.title}
              </strong>
              <div style={{ display: 'flex', gap: '6px' }}>
                <button
                  type="button"
                  className="btn btn-sm btn-success"
                  onClick={() => {
                    const txt = selectedTemplate.content || selectedTemplate.body || selectedTemplate.templateText || '';
                    navigator.clipboard?.writeText(txt).catch(() => {});
                    onShowToast('Template message copied to clipboard!', 'success');
                  }}
                >
                  Copy Message
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-outline"
                  onClick={() => setSelectedTemplate(null)}
                >
                  Close
                </button>
              </div>
            </div>
            <div style={{ fontSize: '12.5px', color: '#334155', lineHeight: 1.5, background: '#FFFFFF', padding: '10px 12px', borderRadius: '8px', border: '1px solid #E2E8F0' }}>
              {selectedTemplate.content || selectedTemplate.body || selectedTemplate.templateText}
            </div>
          </div>
        )}

        {/* Desktop Table View (100% Same on Desktop) */}
        <div className="table-container wa-tpl-desktop-table">
          <table className="data-table">
            <thead>
              <tr>
                <th>Template Name ({filteredTemplates.length})</th>
                <th>Body Preview</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {filteredTemplates.length === 0 ? (
                <tr>
                  <td colSpan={3} style={{ textAlign: 'center', padding: '20px', color: '#64748B' }}>
                    {tplSearch ? `No templates match "${tplSearch}".` : 'No templates saved yet. Click "+ New Template" to create one.'}
                  </td>
                </tr>
              ) : (
                filteredTemplates.map((t: any, i: number) => (
                  <tr
                    key={t.id || i}
                    style={{ cursor: 'pointer' }}
                    onClick={() => {
                      setSelectedTemplate(t);
                      setTplSearch(t.name || t.title || '');
                    }}
                  >
                    <td>
                      <strong>{t.name || t.title}</strong>
                    </td>
                    <td>{t.content || t.body || t.templateText}</td>
                    <td>
                      <div style={{ display: 'flex', gap: '6px', flexWrap: 'nowrap' }}>
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleOpenEditManualTpl(t);
                          }}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-outline"
                          onClick={(e) => {
                            e.stopPropagation();
                            const txt = t.content || t.body || t.templateText || '';
                            navigator.clipboard?.writeText(txt).catch(() => {});
                            onShowToast(`Copied "${t.name || t.title}"!`, 'success');
                          }}
                        >
                          Copy
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Mobile Attractive Card List (Only Visible on <= 768px) */}
        <div className="wa-tpl-mobile-list">
          <div style={{ fontSize: '11.5px', fontWeight: 800, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.4px', marginBottom: '8px' }}>
            Saved Templates ({filteredTemplates.length})
          </div>
          {filteredTemplates.length === 0 ? (
            <div
              style={{
                textAlign: 'center',
                padding: '18px 12px',
                background: '#F8FAFC',
                border: '1px dashed #CBD5E1',
                borderRadius: '10px',
                fontSize: '12.5px',
                color: '#64748B',
              }}
            >
              {tplSearch ? `No templates match "${tplSearch}".` : 'No templates saved yet. Tap "+ New Template" above.'}
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              {filteredTemplates.map((t: any, i: number) => (
                <div
                  key={t.id || i}
                  onClick={() => {
                    setSelectedTemplate(t);
                    setTplSearch(t.name || t.title || '');
                  }}
                  style={{
                    background: '#F8FAFC',
                    border: '1px solid #E2E8F0',
                    borderRadius: '10px',
                    padding: '12px',
                    cursor: 'pointer',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', marginBottom: '6px' }}>
                    <strong style={{ fontSize: '13px', color: '#0F172A' }}>{t.name || t.title}</strong>
                    <div style={{ display: 'flex', gap: '6px', flexShrink: 0 }}>
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        style={{ padding: '4px 10px', fontSize: '11.5px' }}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleOpenEditManualTpl(t);
                        }}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-outline"
                        style={{ padding: '4px 10px', fontSize: '11.5px' }}
                        onClick={(e) => {
                          e.stopPropagation();
                          const txt = t.content || t.body || t.templateText || '';
                          navigator.clipboard?.writeText(txt).catch(() => {});
                          onShowToast(`Copied "${t.name || t.title}"!`, 'success');
                        }}
                      >
                        Copy
                      </button>
                    </div>
                  </div>
                  <div style={{ fontSize: '12px', color: '#475569', lineHeight: 1.45, display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                    {t.content || t.body || t.templateText}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* SECTION 2: AUTOMATED WHATSAPP BOT CHAT TEMPLATES (PROBABILITY-BASED SMART REPLIES) */}
      <div className="card">
        <div className="card-header" style={{ flexWrap: 'wrap', gap: '10px' }}>
          <div>
            <h3 className="card-title">
              <CrmIcon name="sparkles" size={16} color="#2563EB" /> Section 2: Automated Chat Templates (Probability-Based Smart Replies)
            </h3>
            <span className="card-subtitle">
              Automatic WhatsApp Bot responses triggered by parent replies (Option 1, 2, 3, school names, budget, or payment intent)
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <span
              style={{
                fontSize: '11px',
                fontWeight: 800,
                background: '#EFF6FF',
                color: '#1D4ED8',
                border: '1px solid #BFDBFE',
                padding: '4px 10px',
                borderRadius: '999px',
              }}
            >
              {autoChatFlows.length} SMART AUTO-CHAT FLOWS ACTIVE
            </span>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={handleOpenAddAutoFlow}
            >
              + Add Auto-Chat Template
            </button>
          </div>
        </div>

        <div className="table-container">
          <table className="data-table">
            <thead>
              <tr>
                <th style={{ width: '24%' }}>Auto-Chat Template Name</th>
                <th style={{ width: '24%' }}>Trigger / Parent Probability Match</th>
                <th>Automated Reply Preview</th>
                <th style={{ width: '135px' }}>Action</th>
              </tr>
            </thead>
            <tbody>
              {autoChatFlows.map((flow, idx) => (
                <tr key={flow.id || idx}>
                  <td>
                    <strong style={{ color: '#0F172A' }}>{flow.name}</strong>
                  </td>
                  <td>
                    <span
                      style={{
                        display: 'inline-block',
                        fontSize: '11.5px',
                        background: '#F1F5F9',
                        color: '#334155',
                        border: '1px solid #CBD5E1',
                        padding: '4px 8px',
                        borderRadius: '6px',
                        lineHeight: 1.4,
                      }}
                    >
                      {flow.trigger}
                    </span>
                  </td>
                  <td style={{ fontSize: '12.5px', color: '#334155', lineHeight: 1.5 }}>{flow.body}</td>
                  <td>
                    <div style={{ display: 'flex', gap: '6px', flexWrap: 'nowrap' }}>
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        onClick={() => handleOpenEditAutoFlow(idx)}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-outline"
                        onClick={() => {
                          navigator.clipboard?.writeText(flow.body).catch(() => {});
                          onShowToast(`Copied "${flow.name}"!`, 'success');
                        }}
                      >
                        Copy
                      </button>
                      {String(flow.id || '').startsWith('custom_') && (
                        <button
                          type="button"
                          className="btn btn-sm btn-outline"
                          style={{ color: '#DC2626', borderColor: '#FCA5A5' }}
                          onClick={() => handleDeleteAutoFlow(idx)}
                        >
                          Delete
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Edit Saved Manual Template Modal */}
      {editingManualTpl && (
        <div className="modal-overlay" onClick={() => setEditingManualTpl(null)}>
          <div className="modal-content" style={{ maxWidth: '540px' }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3 style={{ fontSize: '15px', fontWeight: 800 }}>Edit WhatsApp Template</h3>
              <button type="button" className="btn btn-sm btn-outline" onClick={() => setEditingManualTpl(null)}>
                <CrmIcon name="x" size={16} />
              </button>
            </div>
            <form onSubmit={handleSaveManualEdit}>
              <div className="modal-body">
                <div className="form-group">
                  <label className="form-label">Template Name *</label>
                  <input
                    type="text"
                    className="form-control"
                    required
                    value={editManualName}
                    onChange={(e) => setEditManualName(e.target.value)}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">Template Body *</label>
                  <textarea
                    className="form-control"
                    rows={6}
                    required
                    value={editManualBody}
                    onChange={(e) => setEditManualBody(e.target.value)}
                  />
                  <div style={{ fontSize: '11px', color: '#64748B', marginTop: '4px' }}>
                    Placeholders: {'{parent_name}'}, {'{student_name}'}, {'{class_grade}'}, {'{board}'}, {'{school_name}'}, {'{lead_id}'}
                  </div>
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-outline" onClick={() => setEditingManualTpl(null)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={savingManualEdit}>
                  {savingManualEdit ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Automated Chat Template Modal */}
      {editingAutoIdx !== null && (
        <div className="modal-overlay" onClick={() => setEditingAutoIdx(null)}>
          <div className="modal-content" style={{ maxWidth: '560px' }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3 style={{ fontSize: '15px', fontWeight: 800 }}>
                {editingAutoIdx === -1 ? 'Add New Automated Chat Template' : 'Edit Automated Chat Template'}
              </h3>
              <button type="button" className="btn btn-sm btn-outline" onClick={() => setEditingAutoIdx(null)}>
                <CrmIcon name="x" size={16} />
              </button>
            </div>
            <form onSubmit={handleSaveAutoEdit}>
              <div className="modal-body">
                <div className="form-group">
                  <label className="form-label">Auto-Chat Template Name *</label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="e.g. Hostel & Food Details, Scholarship Info"
                    required
                    value={editAutoName}
                    onChange={(e) => setEditAutoName(e.target.value)}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">Trigger Keywords (Parent Message Match) *</label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder='e.g. "hostel", "food", "mess", "scholarship"'
                    required
                    value={editAutoTrigger}
                    onChange={(e) => setEditAutoTrigger(e.target.value)}
                  />
                  <div style={{ fontSize: '11px', color: '#64748B', marginTop: '4px' }}>
                    Write comma-separated or quoted keywords — WhatsApp Bot will automatically reply with this template whenever a parent sends any matching keyword.
                  </div>
                </div>
                <div className="form-group">
                  <label className="form-label">Automated Reply Message *</label>
                  <textarea
                    className="form-control"
                    rows={6}
                    required
                    value={editAutoBody}
                    onChange={(e) => setEditAutoBody(e.target.value)}
                  />
                  <div style={{ fontSize: '11px', color: '#64748B', marginTop: '4px' }}>
                    Placeholders: {'{{Parent_Name}}'}, {'{{Student_Name}}'}, {'{{Class}}'}, {'{{Board}}'}, {'{{Budget_Range}}'}, {'{{School_Name}}'}
                  </div>
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-outline" onClick={() => setEditingAutoIdx(null)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={savingAutoEdit}>
                  {savingAutoEdit ? 'Saving...' : 'Save Auto-Chat Template'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showNewTpl && (
        <div className="modal-overlay" onClick={() => setShowNewTpl(false)}>
          <div className="modal-content" style={{ maxWidth: '500px' }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3 style={{ fontSize: '15px', fontWeight: 800 }}><CrmIcon name="plus" size={16} /> Create WhatsApp Template</h3>
              <button type="button" className="btn btn-sm btn-outline" onClick={() => setShowNewTpl(false)}>
                <CrmIcon name="x" size={16} />
              </button>
            </div>
            <form onSubmit={handleSaveTemplate}>
              <div className="modal-body">
                <div className="form-group" style={{ position: 'relative' }}>
                  <label className="form-label">Template Name * (Type half name for smart suggestions)</label>
                  <input
                    type="text"
                    className="form-control"
                    required
                    placeholder="e.g. camp, fee, zoom, wel, short, doc..."
                    value={tplName}
                    onFocus={() => setShowPresetDropdown(true)}
                    onBlur={() => setTimeout(() => setShowPresetDropdown(false), 180)}
                    onChange={(e) => {
                      setTplName(e.target.value);
                      setShowPresetDropdown(true);
                    }}
                  />
                  {showPresetDropdown && newTplSuggestions.length > 0 && (
                    <div
                      style={{
                        position: 'absolute',
                        top: 'calc(100% + 4px)',
                        left: 0,
                        right: 0,
                        background: '#FFFFFF',
                        border: '1.5px solid #93C5FD',
                        borderRadius: '10px',
                        boxShadow: '0 10px 25px rgba(15, 23, 42, 0.16)',
                        zIndex: 60,
                        maxHeight: '210px',
                        overflowY: 'auto',
                      }}
                    >
                      {newTplSuggestions.map((s, idx) => (
                        <div
                          key={idx}
                          onMouseDown={(e) => {
                            e.preventDefault();
                            setTplName(s.name);
                            setTplBody(s.body);
                            setShowPresetDropdown(false);
                          }}
                          style={{
                            padding: '9px 12px',
                            borderBottom: '1px solid #F1F5F9',
                            cursor: 'pointer',
                            background: '#FFFFFF',
                          }}
                          onMouseEnter={(e) => (e.currentTarget.style.background = '#EFF6FF')}
                          onMouseLeave={(e) => (e.currentTarget.style.background = '#FFFFFF')}
                        >
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                            <strong style={{ fontSize: '12.5px', color: '#1E3A8A' }}>{s.name}</strong>
                            <span style={{ fontSize: '10px', fontWeight: 700, color: '#1D4ED8', background: '#DBEAFE', padding: '1px 6px', borderRadius: '999px' }}>
                              {s.source}
                            </span>
                          </div>
                          <div style={{ fontSize: '11px', color: '#64748B', marginTop: '2px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                            {s.body}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                <div className="form-group">
                  <label className="form-label">Message ({tplBody.length}/2000)</label>
                  <textarea
                    className="form-control"
                    rows={4}
                    maxLength={2000}
                    required
                    value={tplBody}
                    onChange={(e) => setTplBody(e.target.value)}
                  />
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-outline" onClick={() => setShowNewTpl(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary">
                  Save Template
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
