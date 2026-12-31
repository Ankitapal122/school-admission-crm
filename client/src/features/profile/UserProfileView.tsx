import React, { useEffect, useState } from 'react';
import CrmIcon from '../../components/CrmIcon';
import { apiCall } from '../../lib/api';
import { useAuthStore } from '../../stores/authStore';

interface UserProfileData {
  id: string;
  fullName: string;
  email: string;
  phone: string;
  employeeId: string;
  canonicalRole: string;
  backendRole?: string;
  status?: string;
  team?: {
    id: string;
    name: string;
    teamCode?: string;
  } | null;
  manager?: {
    id: string;
    fullName: string;
    email?: string;
  } | null;
  managerName?: string;
  managerEmail?: string;
  managerPhone?: string;
  upiId?: string;
  isTwoFactorEnabled?: boolean;
  lastLoginAt?: string;
  passwordUpdatedAt?: string;
}

export function UserProfileView({
  onShowToast,
  isSettingsMode = false,
}: {
  onShowToast: (m: string, t?: 'success' | 'danger' | 'warning') => void;
  isSettingsMode?: boolean;
}) {
  const { user, setUser } = useAuthStore();
  const [profile, setProfile] = useState<UserProfileData | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  // Edit Profile State
  const [isEditing, setIsEditing] = useState(false);
  const [editFullName, setEditFullName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editUpiId, setEditUpiId] = useState('');
  const [editBankAccount, setEditBankAccount] = useState('');
  const [isSavingProfile, setIsSavingProfile] = useState(false);

  // Change Password State
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrentPass, setShowCurrentPass] = useState(false);
  const [showNewPass, setShowNewPass] = useState(false);
  const [isChangingPass, setIsChangingPass] = useState(false);

  // Load profile from /users/me
  const fetchProfile = async () => {
    setIsLoading(true);
    try {
      const res = await apiCall('/users/me');
      const data = res?.user || res?.data?.user || res?.data || res;
      if (data) {
        setProfile(data);
        setEditFullName(data.fullName || user?.fullName || '');
        setEditEmail(data.email || user?.email || '');
        setEditPhone(String(data.phone || user?.phone || '').replace(/\D/g, '').slice(-10));
        setEditUpiId(data.upiId || '');

        // Sync back with authStore
        setUser({
          ...user,
          ...data,
          role: user?.role || data.canonicalRole || 'COUNSELLOR',
        });
      }
    } catch {
      // Fallback to authStore user if network fails
      if (user) {
        setProfile({
          id: user.id,
          fullName: user.fullName,
          email: user.email,
          phone: user.phone || '',
          employeeId: user.employeeId,
          canonicalRole: user.role,
          backendRole: user.rawRole,
          status: user.status || 'active',
          team: user.teamName ? { id: user.teamId || '', name: user.teamName } : null,
          lastLoginAt: user.lastLoginAt,
        });
        setEditFullName(user.fullName || '');
        setEditEmail(user.email || '');
        setEditPhone(String(user.phone || '').replace(/\D/g, '').slice(-10));
      }
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchProfile();
  }, []);

  // Save profile updates (Name, Email, Phone, UPI) + optional Password update in one click
  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editFullName.trim()) {
      onShowToast('Full Name cannot be empty.', 'warning');
      return;
    }
    if (editPhone.trim() && !/^\d{10}$/.test(editPhone.replace(/\D/g, '').slice(-10))) {
      onShowToast('Please enter a valid 10-digit mobile number.', 'warning');
      return;
    }

    const wantsPasswordChange = Boolean(newPassword.trim() || confirmPassword.trim());
    if (wantsPasswordChange) {
      if (!currentPassword) {
        onShowToast('Please enter your Current Password to set a new password.', 'warning');
        return;
      }
      if (newPassword.length < 8) {
        onShowToast('New password must be at least 8 characters long.', 'warning');
        return;
      }
      if (newPassword !== confirmPassword) {
        onShowToast('New password and confirm password do not match.', 'danger');
        return;
      }
    }

    setIsSavingProfile(true);
    try {
      const cleanPhone = editPhone.trim() ? editPhone.replace(/\D/g, '').slice(-10) : '';
      const cleanEmail = editEmail.trim().toLowerCase();
      const payload: any = {
        fullName: editFullName.trim(),
        phone: cleanPhone,
        upiId: editUpiId.trim(),
      };
      if (cleanEmail) payload.email = cleanEmail;
      if (editBankAccount.trim()) payload.bankAccount = editBankAccount.trim();
      const res = await apiCall('/users/me', 'PUT', payload);
      const updated = res?.user || res?.data?.user || res?.data || res;

      if (wantsPasswordChange) {
        await apiCall('/users/me/password', 'PUT', {
          currentPassword,
          newPassword,
        });
      }

      setProfile((prev) =>
        prev
          ? {
              ...prev,
              ...updated,
              fullName: editFullName.trim(),
              email: cleanEmail || prev.email,
              phone: cleanPhone,
              upiId: editUpiId.trim(),
            }
          : updated
      );

      if (user) {
        setUser({
          ...user,
          fullName: editFullName.trim(),
          email: cleanEmail || user.email,
          phone: cleanPhone,
        });
      }

      setEditBankAccount('');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setIsEditing(false);
      onShowToast(
        wantsPasswordChange ? 'Profile & Password updated successfully!' : 'Profile updated successfully!',
        'success'
      );
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to update profile.', 'danger');
    } finally {
      setIsSavingProfile(false);
    }
  };

  // Change Password
  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentPassword) {
      onShowToast('Please enter your current password.', 'warning');
      return;
    }
    if (!newPassword) {
      onShowToast('Please enter a new password.', 'warning');
      return;
    }
    if (newPassword.length < 8) {
      onShowToast('New password must be at least 8 characters long.', 'warning');
      return;
    }
    if (newPassword !== confirmPassword) {
      onShowToast('New password and confirm password do not match.', 'danger');
      return;
    }

    setIsChangingPass(true);
    try {
      await apiCall('/users/me/password', 'PUT', {
        currentPassword,
        newPassword,
      });
      onShowToast('Password changed successfully! Please use your new password next time.', 'success');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to change password.', 'danger');
    } finally {
      setIsChangingPass(false);
    }
  };

  const getInitials = (name?: string) => {
    if (!name) return 'CO';
    const parts = name.trim().split(/\s+/);
    if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
    return name.slice(0, 2).toUpperCase();
  };

  const displayName = profile?.fullName || user?.fullName || 'User Profile';
  const displayEmail = profile?.email || user?.email || '—';
  const displayPhone = profile?.phone || user?.phone || 'Not added yet';
  const displayEmpId = profile?.employeeId || user?.employeeId || 'EMP-COU-004';
  const formatRoleLabel = (r?: string) => {
    const clean = String(r || '').toLowerCase().replace(/_/g, ' ');
    if (clean.includes('super') || clean.includes('admin')) return 'Super Admin';
    if (clean.includes('manager')) return 'Senior Manager';
    if (clean.includes('counsellor')) return 'Counsellor (Admissions)';
    return 'Counsellor';
  };
  const displayRole = formatRoleLabel(profile?.canonicalRole || profile?.backendRole || user?.role);
  const displayTeam = profile?.team?.name || user?.teamName || 'General Counselling Team';
  const displayStatus = profile?.status || user?.status || 'Active';

  return (
    <div style={{ maxWidth: '960px', margin: '0 auto', paddingBottom: '40px' }}>
      {/* Top Banner / Hero Profile Card */}
      <div
        className="card"
        style={{
          background: 'linear-gradient(135deg, #0F172A 0%, #1E293B 50%, #1E3A8A 100%)',
          border: '1px solid rgba(255, 255, 255, 0.12)',
          color: '#FFFFFF',
          padding: '24px',
          borderRadius: '16px',
          boxShadow: '0 10px 25px -5px rgba(0, 0, 0, 0.25)',
          marginBottom: '20px',
        }}
      >
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '16px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '18px' }}>
            {/* Avatar */}
            <div style={{ position: 'relative' }}>
              <div
                style={{
                  width: '64px',
                  height: '64px',
                  borderRadius: '50%',
                  background: 'linear-gradient(135deg, #3B82F6 0%, #EC4899 100%)',
                  color: '#FFFFFF',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: '22px',
                  fontWeight: 800,
                  boxShadow: '0 4px 12px rgba(59, 130, 246, 0.4)',
                  border: '3px solid rgba(255, 255, 255, 0.5)',
                }}
              >
                {getInitials(displayName)}
              </div>
              <span
                style={{
                  position: 'absolute',
                  bottom: '2px',
                  right: '2px',
                  width: '14px',
                  height: '14px',
                  borderRadius: '50%',
                  background: '#22C55E',
                  border: '2px solid #0F172A',
                }}
                title="Account Status: Active"
              />
            </div>

            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                <h2 style={{ margin: 0, fontSize: '22px', fontWeight: 800, color: '#FFFFFF' }}>
                  {displayName}
                </h2>
                <span
                  style={{
                    background: 'rgba(34, 197, 94, 0.2)',
                    color: '#4ADE80',
                    border: '1px solid rgba(34, 197, 94, 0.4)',
                    padding: '3px 10px',
                    borderRadius: '999px',
                    fontSize: '11px',
                    fontWeight: 700,
                    textTransform: 'uppercase',
                  }}
                >
                  <span style={{ display: 'inline-block', width: 7, height: 7, borderRadius: '50%', background: '#22C55E', marginRight: 5 }} /> {displayStatus}
                </span>
                <span
                  style={{
                    background: 'rgba(59, 130, 246, 0.2)',
                    color: '#93C5FD',
                    border: '1px solid rgba(59, 130, 246, 0.3)',
                    padding: '3px 10px',
                    borderRadius: '999px',
                    fontSize: '11px',
                    fontWeight: 700,
                  }}
                >
                  {displayEmpId}
                </span>
              </div>
              <div
                style={{
                  fontSize: '13px',
                  color: '#94A3B8',
                  marginTop: '4px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '12px',
                  flexWrap: 'wrap',
                }}
              >
                <span>
                  <strong style={{ color: '#E2E8F0' }}>Designation:</strong> {displayRole}
                </span>
                <span>•</span>
                <span>
                  <strong style={{ color: '#E2E8F0' }}>Team:</strong> {displayTeam}
                </span>
                <span>•</span>
                <span>
                  <strong style={{ color: '#E2E8F0' }}>Reporting Manager:</strong>{' '}
                  <span style={{ color: profile?.managerName || user?.managerName ? '#86EFAC' : '#94A3B8', fontWeight: 700 }}>
                    {profile?.managerName || user?.managerName || 'Unassigned'}
                  </span>
                </span>
              </div>
            </div>
          </div>

          <button
            className="btn btn-primary btn-sm"
            onClick={() => setIsEditing(!isEditing)}
            style={{
              padding: '8px 16px',
              fontSize: '13px',
              borderRadius: '8px',
              fontWeight: 600,
              background: isEditing ? '#2563EB' : undefined,
            }}
          >
            <CrmIcon name="edit" size={15} />
            <span>{isEditing ? 'Edit Profile  |  Editing Profile & Security' : 'Edit Profile'}</span>
          </button>
        </div>
      </div>

      {/* Single Clean Centered Card (Exact Image 2 — Personal Details + Password & Security inside Edit Profile) */}
      <style>{`
        .up-form-row { display: grid; grid-template-columns: 185px minmax(0, 1fr); gap: 12px; align-items: center; }
        @media (max-width: 600px) { .up-form-row { grid-template-columns: 1fr; gap: 5px; } }
      `}</style>
      <div style={{ width: '100%' }}>
        <div className="card" style={{ padding: '24px 26px', borderRadius: '14px', border: '1px solid #E2E8F0' }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              marginBottom: '18px',
              borderBottom: '1px solid #E2E8F0',
              paddingBottom: '12px',
            }}
          >
            <h3 style={{ margin: 0, fontSize: '17px', fontWeight: 800, color: '#0F172A' }}>
              {isEditing ? 'Edit Profile' : 'Personal Details'}
            </h3>
            {isEditing && (
              <span style={{ fontSize: '11.5px', color: '#2563EB', fontWeight: 700, background: '#EFF6FF', padding: '3px 10px', borderRadius: '999px' }}>
                Profile &amp; Security
              </span>
            )}
          </div>

          {isEditing ? (
            <form onSubmit={handleSaveProfile} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div style={{ fontSize: '14px', fontWeight: 800, color: '#1E293B', marginBottom: '2px' }}>
                Personal Details
              </div>

              <div className="up-form-row">
                <label style={{ fontSize: '13px', fontWeight: 600, color: '#64748B', margin: 0 }}>Full Name</label>
                <input
                  type="text"
                  className="form-control"
                  value={editFullName}
                  onChange={(e) => setEditFullName(e.target.value)}
                  placeholder="Enter full name"
                  required
                />
              </div>

              <div className="up-form-row">
                <label style={{ fontSize: '13px', fontWeight: 600, color: '#64748B', margin: 0 }}>Email Address</label>
                <div style={{ position: 'relative' }}>
                  <input
                    type="email"
                    className="form-control"
                    style={{ paddingRight: '74px' }}
                    value={editEmail}
                    onChange={(e) => setEditEmail(e.target.value)}
                    placeholder="Enter email address"
                    required
                  />
                  <span
                    style={{
                      position: 'absolute',
                      right: '8px',
                      top: '50%',
                      transform: 'translateY(-50%)',
                      color: '#16A34A',
                      fontSize: '11px',
                      background: '#DCFCE7',
                      padding: '2px 7px',
                      borderRadius: '5px',
                      fontWeight: 700,
                      pointerEvents: 'none',
                    }}
                  >
                    Verified
                  </span>
                </div>
              </div>

              <div className="up-form-row">
                <label style={{ fontSize: '13px', fontWeight: 600, color: '#64748B', margin: 0 }}>Mobile Number</label>
                <input
                  type="tel"
                  className="form-control"
                  value={editPhone}
                  onChange={(e) => setEditPhone(e.target.value)}
                  placeholder="e.g. 9876543210"
                  maxLength={14}
                />
              </div>

              <div className="up-form-row">
                <span style={{ fontSize: '13px', fontWeight: 600, color: '#64748B' }}>Employee ID</span>
                <span style={{ fontSize: '13.5px', fontWeight: 800, color: '#0F172A' }}>{displayEmpId}</span>
              </div>

              <div className="up-form-row">
                <span style={{ fontSize: '13px', fontWeight: 600, color: '#64748B' }}>Official Role</span>
                <span style={{ fontSize: '13.5px', fontWeight: 700, color: '#0F172A' }}>{displayRole}</span>
              </div>

              <div className="up-form-row">
                <span style={{ fontSize: '13px', fontWeight: 600, color: '#64748B' }}>Assigned Team</span>
                <span style={{ fontSize: '13.5px', fontWeight: 700, color: '#0F172A' }}>{displayTeam}</span>
              </div>

              <div className="up-form-row">
                <span style={{ fontSize: '13px', fontWeight: 600, color: '#64748B' }}>Reporting Manager</span>
                <span style={{ fontSize: '13.5px', fontWeight: 700, color: '#0F172A' }}>
                  {profile?.managerName || user?.managerName || 'Unassigned'}
                  {(profile?.managerEmail || user?.managerEmail) && (
                    <span style={{ color: '#64748B', fontSize: '12px', fontWeight: 500 }}>
                      {' '}({profile?.managerEmail || user?.managerEmail})
                    </span>
                  )}
                </span>
              </div>

              <div className="up-form-row">
                <label style={{ fontSize: '13px', fontWeight: 600, color: '#64748B', margin: 0 }}>UPI ID (Payouts)</label>
                <input
                  type="text"
                  className="form-control"
                  value={editUpiId}
                  onChange={(e) => setEditUpiId(e.target.value)}
                  placeholder="Not registered (e.g. name@okhdfcbank)"
                />
              </div>

              {/* Password & Security Section inside Edit Profile (Exact Image 2) */}
              <div style={{ borderTop: '1px solid #E2E8F0', marginTop: '8px', paddingTop: '16px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
                <div style={{ fontSize: '14px', fontWeight: 800, color: '#1E293B' }}>
                  Password &amp; Security
                </div>

                <div className="up-form-row">
                  <label style={{ fontSize: '13px', fontWeight: 600, color: '#64748B', margin: 0 }}>Current Password</label>
                  <div style={{ position: 'relative' }}>
                    <input
                      type={showCurrentPass ? 'text' : 'password'}
                      className="form-control"
                      value={currentPassword}
                      onChange={(e) => setCurrentPassword(e.target.value)}
                      placeholder="Enter current password (required only if changing password)"
                    />
                    <button
                      type="button"
                      onClick={() => setShowCurrentPass(!showCurrentPass)}
                      style={{ position: 'absolute', right: '10px', top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', color: '#64748B' }}
                    >
                      <CrmIcon name={showCurrentPass ? 'eye-off' : 'eye'} size={15} />
                    </button>
                  </div>
                </div>

                <div className="up-form-row">
                  <label style={{ fontSize: '13px', fontWeight: 600, color: '#64748B', margin: 0 }}>New Password</label>
                  <div style={{ position: 'relative' }}>
                    <input
                      type={showNewPass ? 'text' : 'password'}
                      className="form-control"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="Min 8 characters with Uppercase, Lowercase & Number"
                    />
                    <button
                      type="button"
                      onClick={() => setShowNewPass(!showNewPass)}
                      style={{ position: 'absolute', right: '10px', top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', color: '#64748B' }}
                    >
                      <CrmIcon name={showNewPass ? 'eye-off' : 'eye'} size={15} />
                    </button>
                  </div>
                </div>

                <div className="up-form-row">
                  <label style={{ fontSize: '13px', fontWeight: 600, color: '#64748B', margin: 0 }}>Confirm New Password</label>
                  <input
                    type="password"
                    className="form-control"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Confirm new password"
                  />
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '10px', paddingTop: '14px', borderTop: '1px solid #F1F5F9' }}>
                <button
                  type="submit"
                  className="btn btn-primary btn-sm"
                  disabled={isSavingProfile}
                  style={{ padding: '8px 20px', fontWeight: 700, borderRadius: '8px' }}
                >
                  <span>{isSavingProfile ? 'Saving...' : 'Save Changes'}</span>
                </button>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  onClick={() => {
                    setIsEditing(false);
                    setCurrentPassword('');
                    setNewPassword('');
                    setConfirmPassword('');
                  }}
                  style={{ padding: '8px 18px', fontWeight: 600, borderRadius: '8px' }}
                >
                  Cancel
                </button>
              </div>
            </form>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 12px', background: '#F8FAFC', borderRadius: '8px' }}>
                <span style={{ fontSize: '12.5px', color: '#64748B', fontWeight: 600 }}>Full Name</span>
                <span style={{ fontSize: '13.5px', color: '#0F172A', fontWeight: 700 }}>{displayName}</span>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 12px', background: '#F8FAFC', borderRadius: '8px' }}>
                <span style={{ fontSize: '12.5px', color: '#64748B', fontWeight: 600 }}>Email Address</span>
                <span style={{ fontSize: '13px', color: '#0F172A', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '6px' }}>
                  {displayEmail}
                  <span style={{ color: '#16A34A', fontSize: '11px', background: '#DCFCE7', padding: '1px 6px', borderRadius: '4px', fontWeight: 700 }}>
                    Verified
                  </span>
                </span>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 12px', background: '#F8FAFC', borderRadius: '8px' }}>
                <span style={{ fontSize: '12.5px', color: '#64748B', fontWeight: 600 }}>Mobile Number</span>
                <span style={{ fontSize: '13.5px', color: '#0F172A', fontWeight: 700 }}>
                  {displayPhone ? `+91 ${String(displayPhone).replace(/\D/g, '').slice(-10)}` : '—'}
                </span>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 12px', background: '#F8FAFC', borderRadius: '8px' }}>
                <span style={{ fontSize: '12.5px', color: '#64748B', fontWeight: 600 }}>Employee ID</span>
                <span style={{ fontSize: '13.5px', color: '#2563EB', fontWeight: 800 }}>{displayEmpId}</span>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 12px', background: '#F8FAFC', borderRadius: '8px' }}>
                <span style={{ fontSize: '12.5px', color: '#64748B', fontWeight: 600 }}>Official Role</span>
                <span style={{ fontSize: '13px', color: '#0F172A', fontWeight: 700 }}>{displayRole}</span>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 12px', background: '#F8FAFC', borderRadius: '8px' }}>
                <span style={{ fontSize: '12.5px', color: '#64748B', fontWeight: 600 }}>Assigned Team</span>
                <span style={{ fontSize: '13px', color: '#0F172A', fontWeight: 700 }}>{displayTeam}</span>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 12px', background: '#F8FAFC', borderRadius: '8px' }}>
                <span style={{ fontSize: '12.5px', color: '#64748B', fontWeight: 600 }}>Reporting Manager</span>
                <span style={{ fontSize: '13px', color: '#0F172A', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '6px' }}>
                  {profile?.managerName || user?.managerName || 'Unassigned'}
                  {(profile?.managerEmail || user?.managerEmail) && (
                    <span style={{ color: '#64748B', fontSize: '11.5px', fontWeight: 500 }}>
                      ({profile?.managerEmail || user?.managerEmail})
                    </span>
                  )}
                </span>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 12px', background: '#F8FAFC', borderRadius: '8px' }}>
                <span style={{ fontSize: '12.5px', color: '#64748B', fontWeight: 600 }}>UPI ID (Payouts)</span>
                <span style={{ fontSize: '13px', color: '#0F172A', fontWeight: 700 }}>
                  {profile?.upiId || 'Not registered'}
                </span>
              </div>

              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => setIsEditing(true)}
                style={{ marginTop: '8px', width: '100%', padding: '9px 14px', fontWeight: 700, borderRadius: '8px' }}
              >
                <CrmIcon name="edit" size={14} />
                <span>Edit Profile &amp; Password</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
