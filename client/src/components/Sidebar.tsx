import React from 'react';
import { useAuthStore } from '../stores/authStore';
import { normalizeRoleKey } from '../lib/roles';
import CrmIcon from './CrmIcon';

interface SidebarProps {
  currentTab: string;
  onSelectTab: (tab: string) => void;
  onOpenNewLead?: () => void;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  mobileOpen?: boolean;
  onCloseMobile?: () => void;
  leadsCount?: number;
}

export default function Sidebar({
  currentTab,
  onSelectTab,
  onOpenNewLead,
  collapsed = false,
  onToggleCollapse,
  mobileOpen = false,
  onCloseMobile,
  leadsCount = 0,
}: SidebarProps) {
  const { user, previewRole, setPreviewRole, logout } = useAuthStore();
  const isAdmin = user?.role === 'SUPER_ADMIN' || user?.rawRole === 'SUPER_ADMIN' || user?.rawRole === 'super_admin' || user?.rawRole === 'admin';
  const effectiveRole = previewRole || user?.role || 'SUPER_ADMIN';

  const norm = normalizeRoleKey(effectiveRole);
  const roleName =
    norm === 'super_admin'
      ? 'admin'
      : norm === 'manager'
      ? 'manager'
      : 'counsellor';

  const [staffMgmtOpen, setStaffMgmtOpen] = React.useState<boolean>(() =>
    ['managers', 'counsellors', 'teams'].includes(currentTab)
  );
  React.useEffect(() => {
    if (['managers', 'counsellors', 'teams'].includes(currentTab)) {
      setStaffMgmtOpen(true);
    }
  }, [currentTab]);

  const [addDetailsOpen, setAddDetailsOpen] = React.useState<boolean>(() =>
    currentTab.startsWith('add-new-detail')
  );
  React.useEffect(() => {
    if (currentTab.startsWith('add-new-detail')) {
      setAddDetailsOpen(true);
    }
  }, [currentTab]);

  const [leadMenuOpen, setLeadMenuOpen] = React.useState<boolean>(() =>
    currentTab === 'lead-verification'
  );
  const [todayLeadsMenuOpen, setTodayLeadsMenuOpen] = React.useState<boolean>(false);
  const [activeTodaySubFilter, setActiveTodaySubFilter] = React.useState<string>('');
  React.useEffect(() => {
    const onOpenTodaysWork = (e: Event) => {
      const sub = (e as CustomEvent)?.detail || 'fresher';
      setTodayLeadsMenuOpen(true);
      setActiveTodaySubFilter(String(sub));
      setLeadMenuOpen(false);
    };
    window.addEventListener('crm-open-todays-work', onOpenTodaysWork);
    return () => window.removeEventListener('crm-open-todays-work', onOpenTodaysWork);
  }, []);
  React.useEffect(() => {
    if (currentTab === 'lead-verification' || (currentTab === 'leads' && !activeTodaySubFilter)) {
      setLeadMenuOpen(true);
    } else if (currentTab === 'leads' && activeTodaySubFilter) {
      setLeadMenuOpen(false);
    }
  }, [currentTab, activeTodaySubFilter]);

  const [studentDetailOpen, setStudentDetailOpen] = React.useState<boolean>(() =>
    currentTab.startsWith('student-detail') ||
    currentTab === 'ai' ||
    currentTab === 'whatsapp' ||
    currentTab === 'parent-communication'
  );
  const [pipelineOpen, setPipelineOpen] = React.useState<boolean>(() =>
    currentTab.startsWith('pipeline:')
  );
  React.useEffect(() => {
    if (currentTab.startsWith('pipeline:')) {
      setPipelineOpen(true);
    }
  }, [currentTab]);
  const [schoolMgmtOpen, setSchoolMgmtOpen] = React.useState<boolean>(() =>
    currentTab === 'schools' || currentTab === 'schools-partner' || currentTab === 'schools-all'
  );
  React.useEffect(() => {
    if (currentTab === 'schools' || currentTab === 'schools-partner' || currentTab === 'schools-all') {
      setSchoolMgmtOpen(true);
    }
  }, [currentTab]);
  React.useEffect(() => {
    if (
      currentTab.startsWith('student-detail') ||
      currentTab === 'ai' ||
      currentTab === 'whatsapp' ||
      currentTab === 'parent-communication'
    ) {
      setStudentDetailOpen(true);
    }
  }, [currentTab]);

  const handleNavClick = (tab: string) => {
    onSelectTab(tab);
    window.dispatchEvent(new CustomEvent('crm-nav-reset', { detail: { tab } }));
    if (onCloseMobile) onCloseMobile();
  };

  const initials = (user?.fullName || 'User')
    .split(' ')
    .map((n) => n[0])
    .join('')
    .slice(0, 2);

  return (
    <aside className={`sidebar ${collapsed ? 'collapsed' : ''} ${mobileOpen ? 'mobile-open' : ''}`}>
      <div className="sidebar-header">
        <a
          href="#dashboard"
          onClick={(e) => {
            e.preventDefault();
            handleNavClick('dashboard');
          }}
          className="sidebar-brand"
          title="BoardingEdu CRM"
        >
          <div className="brand-icon" style={{ background: '#FFFFFF', padding: '3px', overflow: 'hidden' }}>
            <img
              src="/boardingedu-logo.png"
              alt="BoardingEdu"
              style={{ width: '100%', height: '100%', objectFit: 'contain' }}
            />
          </div>
          <div>
            <div className="brand-title">BoardingEdu</div>
            <div className="brand-subtitle" style={{ textTransform: 'none', fontSize: '9.5px' }}>
              Connecting Future &amp; Schools
            </div>
          </div>
        </a>
        <button
          className="sidebar-toggle-btn"
          onClick={onToggleCollapse}
          title="Full Screen Dashboard (Hide Sidebar)"
          aria-label="Collapse sidebar to view full dashboard"
        >
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <polyline points="15 18 9 12 15 6" />
          </svg>
        </button>
        <button
          className="sidebar-close-mobile-btn"
          onClick={onCloseMobile}
          aria-label="Close navigation"
          title="Close"
        >
          <CrmIcon name="x" size={18} />
        </button>
      </div>

      <nav className="sidebar-nav">
        <div style={{ padding: '4px 10px 10px 10px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
          <button
            type="button"
            onClick={() => {
              if (onCloseMobile) onCloseMobile();
              sessionStorage.removeItem('pwa_install_dismissed');
              window.dispatchEvent(new CustomEvent('pwa-show-install-prompt'));
            }}
            style={{
              width: '100%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '8px',
              padding: '9px 12px',
              background: 'linear-gradient(135deg, #2563EB 0%, #1D4ED8 100%)',
              color: '#FFFFFF',
              border: 'none',
              borderRadius: '10px',
              fontSize: '12.5px',
              fontWeight: 800,
              cursor: 'pointer',
              boxShadow: '0 4px 12px rgba(37, 99, 235, 0.35)',
            }}
            title="Install BoardingEdu CRM on Phone or Desktop"
          >
            <CrmIcon name="smartphone" size={16} />
            <span>Install App on Phone</span>
          </button>

          <button
            type="button"
            onMouseEnter={() => {
              // Pre-warm ONLY the currently logged-in user's isolated Baileys QR socket on hover
              const tk = localStorage.getItem('crm_token') || sessionStorage.getItem('crm_token') || '';
              if (tk && user?.id) {
                fetch(`/api/whatsapp/bot/status?init=true&userId=${encodeURIComponent(String(user.id))}`, {
                  credentials: 'include',
                  cache: 'no-store',
                  headers: { Authorization: `Bearer ${tk}` },
                }).catch(() => {});
              }
            }}
            onClick={() => {
              if (onCloseMobile) onCloseMobile();
              window.dispatchEvent(new CustomEvent('crm-open-whatsapp-bot'));
            }}
            style={{
              width: '100%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '8px',
              padding: '9px 12px',
              background: 'linear-gradient(135deg, #10B981 0%, #059669 100%)',
              color: '#FFFFFF',
              border: 'none',
              borderRadius: '10px',
              fontSize: '12.5px',
              fontWeight: 800,
              cursor: 'pointer',
              boxShadow: '0 4px 12px rgba(16, 185, 129, 0.35)',
            }}
            title="WhatsApp Auto-Reply Bot: Scan QR Code or Link Phone Number"
          >
            <CrmIcon name="message-square" size={16} />
            <span>WhatsApp Bot (QR)</span>
          </button>
        </div>
        {roleName === 'admin' && (
          <>
            <a
              className={`nav-item ${currentTab === 'dashboard' ? 'active' : ''}`}
              onClick={() => handleNavClick('dashboard')}
            >
              <span className="nav-icon"><CrmIcon name="home" size={17} /></span>
              <span>Dashboard</span>
            </a>
            <a
              className={`nav-item ${['managers', 'counsellors', 'teams'].includes(currentTab) ? 'active' : ''}`}
              onClick={() => setStaffMgmtOpen((prev) => !prev)}
              style={{ justifyContent: 'space-between' }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '10px' }}>
                <span className="nav-icon"><CrmIcon name="users" size={17} /></span>
                <span>Staff Management</span>
              </span>
              <span
                style={{
                  fontSize: '12px',
                  fontWeight: 700,
                  opacity: 0.85,
                  transition: 'transform 0.2s ease',
                  transform: staffMgmtOpen ? 'rotate(90deg)' : 'rotate(0deg)',
                  display: 'inline-block',
                }}
              >
                ›
              </span>
            </a>
            {staffMgmtOpen && !collapsed && (
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '2px',
                  paddingLeft: '26px',
                  marginBottom: '6px',
                  borderLeft: '2px solid rgba(147, 197, 253, 0.28)',
                  marginLeft: '18px',
                }}
              >
                {[
                  ['managers', 'Manager Management'],
                  ['counsellors', 'Counsellor Management'],
                  ['teams', 'Team Management'],
                ].map(([subKey, subLabel]) => (
                  <a
                    key={subKey}
                    className={`nav-item ${currentTab === subKey ? 'active' : ''}`}
                    onClick={() => handleNavClick(subKey)}
                    style={{
                      fontSize: '12.5px',
                      padding: '7px 12px',
                      minHeight: '32px',
                      opacity: currentTab === subKey ? 1 : 0.88,
                      whiteSpace: 'nowrap',
                    }}
                  >
                    <span>{subLabel}</span>
                  </a>
                ))}
              </div>
            )}
            <a
              className={`nav-item ${currentTab.startsWith('add-new-detail') ? 'active' : ''}`}
              onClick={() => setAddDetailsOpen((prev) => !prev)}
              style={{ justifyContent: 'space-between' }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '10px' }}>
                <span className="nav-icon"><CrmIcon name="plus-circle" size={17} /></span>
                <span>Add New Details</span>
              </span>
              <span
                style={{
                  fontSize: '12px',
                  fontWeight: 700,
                  opacity: 0.85,
                  transition: 'transform 0.2s ease',
                  transform: addDetailsOpen ? 'rotate(90deg)' : 'rotate(0deg)',
                  display: 'inline-block',
                }}
              >
                ›
              </span>
            </a>
            {addDetailsOpen && !collapsed && (
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '2px',
                  paddingLeft: '26px',
                  marginBottom: '6px',
                  borderLeft: '2px solid rgba(147, 197, 253, 0.28)',
                  marginLeft: '18px',
                }}
              >
                {[
                  ['add-new-detail:add-school', 'Add School'],
                  ['add-new-detail:academicYears', 'Academic Year'],
                  ['add-new-detail:classes', 'Class / Grade'],
                  ['add-new-detail:boards', 'Board'],
                  ['add-new-detail:feeRanges', 'Annual Fees / Budget'],
                  ['add-new-detail:schoolTypes', 'School Type'],
                  ['add-new-detail:leadSources', 'Lead Source'],
                  ['add-new-detail:contactTimes', 'Preferred Contact Time'],
                  ['add-new-detail:genderPrefs', 'Gender Preference'],
                ].map(([subKey, subLabel]) => (
                  <a
                    key={subKey}
                    className={`nav-item ${currentTab === subKey ? 'active' : ''}`}
                    onClick={() => handleNavClick(subKey)}
                    style={{
                      fontSize: '12.5px',
                      padding: '7px 12px',
                      minHeight: '32px',
                      opacity: currentTab === subKey ? 1 : 0.88,
                    }}
                  >
                    <span>{subLabel}</span>
                  </a>
                ))}
              </div>
            )}
            <a
              className={`nav-item ${currentTab === 'lead-verification' || (currentTab === 'leads' && !activeTodaySubFilter) ? 'active' : ''}`}
              onClick={() => setLeadMenuOpen((prev) => !prev)}
              style={{ justifyContent: 'space-between' }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '10px' }}>
                <span className="nav-icon"><CrmIcon name="file-text" size={17} /></span>
                <span>Lead</span>
              </span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                {leadsCount > 0 && <span className="nav-badge danger">{leadsCount}</span>}
                <span
                  style={{
                    fontSize: '12px',
                    fontWeight: 700,
                    opacity: 0.85,
                    transition: 'transform 0.2s ease',
                    transform: leadMenuOpen ? 'rotate(90deg)' : 'rotate(0deg)',
                    display: 'inline-block',
                  }}
                >
                  ›
                </span>
              </span>
            </a>
            {leadMenuOpen && !collapsed && (
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '2px',
                  paddingLeft: '26px',
                  marginBottom: '6px',
                  borderLeft: '2px solid rgba(147, 197, 253, 0.28)',
                  marginLeft: '18px',
                }}
              >
                <a
                  className={`nav-item ${currentTab === 'leads' && !activeTodaySubFilter ? 'active' : ''}`}
                  onClick={() => {
                    setActiveTodaySubFilter('');
                    try {
                      sessionStorage.setItem('crm_leads_filter', 'all');
                    } catch {}
                    handleNavClick('leads');
                    setTimeout(() => {
                      window.dispatchEvent(new CustomEvent('crm-leads-filter', { detail: 'all' }));
                    }, 40);
                  }}
                  style={{
                    fontSize: '12.5px',
                    padding: '7px 12px',
                    minHeight: '32px',
                    opacity: currentTab === 'leads' && !activeTodaySubFilter ? 1 : 0.88,
                    whiteSpace: 'nowrap',
                    justifyContent: 'space-between',
                  }}
                >
                  <span>Lead Management</span>
                  {leadsCount > 0 && <span className="nav-badge danger">{leadsCount}</span>}
                </a>
                <a
                  className={`nav-item ${currentTab === 'lead-verification' ? 'active' : ''}`}
                  onClick={() => handleNavClick('lead-verification')}
                  style={{
                    fontSize: '12.5px',
                    padding: '7px 12px',
                    minHeight: '32px',
                    opacity: currentTab === 'lead-verification' ? 1 : 0.88,
                    whiteSpace: 'nowrap',
                  }}
                >
                  <span>Lead Verification</span>
                </a>
              </div>
            )}
            <a
              className={`nav-item ${currentTab === 'leads' && activeTodaySubFilter ? 'active' : ''}`}
              onClick={() => {
                setLeadMenuOpen(false);
                setActiveTodaySubFilter('fresher');
                try {
                  sessionStorage.setItem('crm_leads_filter', 'fresher');
                } catch {}
                handleNavClick('leads');
                setTimeout(() => {
                  window.dispatchEvent(new CustomEvent('crm-leads-filter', { detail: 'fresher' }));
                }, 40);
              }}
            >
              <span className="nav-icon"><CrmIcon name="calendar" size={17} /></span>
              <span>Today&apos;s Work</span>
            </a>
            <a
              className={`nav-item ${currentTab === 'todays-call' ? 'active' : ''}`}
              onClick={() => {
                setActiveTodaySubFilter('');
                handleNavClick('todays-call');
              }}
            >
              <span className="nav-icon"><CrmIcon name="phone" size={17} /></span>
              <span>Today&apos;s Call</span>
            </a>
            <a
              className={`nav-item ${currentTab.startsWith('student-detail') || currentTab === 'ai' || currentTab === 'whatsapp' ? 'active' : ''}`}
              onClick={() => setStudentDetailOpen((prev) => !prev)}
              style={{ justifyContent: 'space-between' }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '10px' }}>
                <span className="nav-icon"><CrmIcon name="user-check" size={17} /></span>
                <span>Student Detail</span>
              </span>
              <span
                style={{
                  fontSize: '12px',
                  fontWeight: 700,
                  opacity: 0.85,
                  transition: 'transform 0.2s ease',
                  transform: studentDetailOpen ? 'rotate(90deg)' : 'rotate(0deg)',
                  display: 'inline-block',
                }}
              >
                ›
              </span>
            </a>
            {studentDetailOpen && !collapsed && (
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '2px',
                  paddingLeft: '14px',
                  marginBottom: '6px',
                  borderLeft: '2px solid rgba(147, 197, 253, 0.28)',
                  marginLeft: '16px',
                }}
              >
                <a
                  className={`nav-item ${currentTab === 'student-detail:admission-seeker' ? 'active' : ''}`}
                  onClick={() => handleNavClick('student-detail:admission-seeker')}
                  style={{
                    fontSize: '12.5px',
                    padding: '7px 12px',
                    minHeight: '32px',
                    opacity: currentTab === 'student-detail:admission-seeker' ? 1 : 0.88,
                    whiteSpace: 'nowrap',
                  }}
                >
                  <span>Admission Seeker</span>
                </a>
                <a
                  className={`nav-item ${currentTab === 'ai' ? 'active' : ''}`}
                  onClick={() => handleNavClick('ai')}
                  style={{
                    fontSize: '12.5px',
                    padding: '7px 12px',
                    minHeight: '32px',
                    opacity: currentTab === 'ai' ? 1 : 0.88,
                    whiteSpace: 'nowrap',
                  }}
                >
                  <span>School Recommendations</span>
                </a>
                <a
                  className={`nav-item ${currentTab === 'whatsapp' ? 'active' : ''}`}
                  onClick={() => handleNavClick('whatsapp')}
                  style={{
                    fontSize: '12.5px',
                    padding: '7px 10px',
                    minHeight: '32px',
                    opacity: currentTab === 'whatsapp' ? 1 : 0.88,
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}
                >
                  <span>Communication Template</span>
                </a>
                <a
                  className={`nav-item ${currentTab === 'parent-communication' ? 'active' : ''}`}
                  onClick={() => handleNavClick('parent-communication')}
                  style={{
                    fontSize: '12.5px',
                    padding: '7px 10px',
                    minHeight: '32px',
                    opacity: currentTab === 'parent-communication' ? 1 : 0.88,
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}
                >
                  <span>Parent Communication</span>
                </a>
              </div>
            )}
            <a
              className={`nav-item ${currentTab.startsWith('pipeline:') ? 'active' : ''}`}
              onClick={() => setPipelineOpen((prev) => !prev)}
              style={{ justifyContent: 'space-between' }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '10px' }}>
                <span className="nav-icon"><CrmIcon name="filter" size={17} /></span>
                <span>Admission Pipeline</span>
              </span>
              <span
                style={{
                  fontSize: '12px',
                  fontWeight: 700,
                  opacity: 0.85,
                  transition: 'transform 0.2s ease',
                  transform: pipelineOpen ? 'rotate(90deg)' : 'rotate(0deg)',
                  display: 'inline-block',
                }}
              >
                ›
              </span>
            </a>
            {pipelineOpen && !collapsed && (
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '2px',
                  paddingLeft: '14px',
                  marginBottom: '6px',
                  borderLeft: '2px solid rgba(147, 197, 253, 0.28)',
                  marginLeft: '16px',
                }}
              >
                <a
                  className={`nav-item ${currentTab === 'pipeline:conference-call' ? 'active' : ''}`}
                  onClick={() => handleNavClick('pipeline:conference-call')}
                  style={{
                    fontSize: '12.5px',
                    padding: '7px 12px',
                    minHeight: '32px',
                    opacity: currentTab === 'pipeline:conference-call' ? 1 : 0.88,
                    whiteSpace: 'nowrap',
                  }}
                >
                  <span className="nav-icon"><CrmIcon name="phone" size={14} /></span>
                  <span>Conference Call</span>
                </a>
                <a
                  className={`nav-item ${currentTab === 'pipeline:campus-visiting' ? 'active' : ''}`}
                  onClick={() => handleNavClick('pipeline:campus-visiting')}
                  style={{
                    fontSize: '12.5px',
                    padding: '7px 12px',
                    minHeight: '32px',
                    opacity: currentTab === 'pipeline:campus-visiting' ? 1 : 0.88,
                    whiteSpace: 'nowrap',
                  }}
                >
                  <span className="nav-icon"><CrmIcon name="building" size={14} /></span>
                  <span>Campus Visiting</span>
                </a>
                <a
                  className={`nav-item ${currentTab === 'pipeline:admission' ? 'active' : ''}`}
                  onClick={() => handleNavClick('pipeline:admission')}
                  style={{
                    fontSize: '12.5px',
                    padding: '7px 12px',
                    minHeight: '32px',
                    opacity: currentTab === 'pipeline:admission' ? 1 : 0.88,
                    whiteSpace: 'nowrap',
                  }}
                >
                  <span className="nav-icon"><CrmIcon name="user-check" size={14} /></span>
                  <span>Admission</span>
                </a>
                <a
                  className={`nav-item ${currentTab === 'pipeline:student-record' ? 'active' : ''}`}
                  onClick={() => handleNavClick('pipeline:student-record')}
                  style={{
                    fontSize: '12.5px',
                    padding: '7px 12px',
                    minHeight: '32px',
                    opacity: currentTab === 'pipeline:student-record' ? 1 : 0.88,
                    whiteSpace: 'nowrap',
                  }}
                >
                  <span className="nav-icon"><CrmIcon name="file-text" size={14} /></span>
                  <span>Student Record</span>
                </a>
              </div>
            )}
            <a
              className={`nav-item ${currentTab === 'schools' || currentTab === 'schools-partner' || currentTab === 'schools-all' ? 'active' : ''}`}
              onClick={() => setSchoolMgmtOpen((prev) => !prev)}
              style={{ justifyContent: 'space-between' }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '10px' }}>
                <span className="nav-icon"><CrmIcon name="school" size={17} /></span>
                <span>School Management</span>
              </span>
              <span
                style={{
                  fontSize: '12px',
                  fontWeight: 700,
                  opacity: 0.85,
                  transition: 'transform 0.2s ease',
                  transform: schoolMgmtOpen ? 'rotate(90deg)' : 'rotate(0deg)',
                  display: 'inline-block',
                }}
              >
                ›
              </span>
            </a>
            {schoolMgmtOpen && !collapsed && (
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '2px',
                  paddingLeft: '14px',
                  marginBottom: '6px',
                  borderLeft: '2px solid rgba(147, 197, 253, 0.28)',
                  marginLeft: '16px',
                }}
              >
                <a
                  className={`nav-item ${currentTab === 'schools-partner' ? 'active' : ''}`}
                  onClick={() => handleNavClick('schools-partner')}
                  style={{
                    fontSize: '12.5px',
                    padding: '7px 12px',
                    minHeight: '32px',
                    opacity: currentTab === 'schools-partner' ? 1 : 0.88,
                    whiteSpace: 'nowrap',
                  }}
                >
                  <span className="nav-icon"><CrmIcon name="check-circle" size={14} /></span>
                  <span>Partner Schools</span>
                </a>
                <a
                  className={`nav-item ${currentTab === 'schools-all' || currentTab === 'schools' ? 'active' : ''}`}
                  onClick={() => handleNavClick('schools-all')}
                  style={{
                    fontSize: '12.5px',
                    padding: '7px 12px',
                    minHeight: '32px',
                    opacity: currentTab === 'schools-all' || currentTab === 'schools' ? 1 : 0.88,
                    whiteSpace: 'nowrap',
                  }}
                >
                  <span className="nav-icon"><CrmIcon name="globe" size={14} /></span>
                  <span>All Schools</span>
                </a>
              </div>
            )}
            <a
              className={`nav-item ${currentTab === 'admissions' ? 'active' : ''}`}
              onClick={() => handleNavClick('admissions')}
            >
              <span className="nav-icon"><CrmIcon name="graduation-cap" size={17} /></span>
              <span>Admission Tracking</span>
            </a>
            <a
              className={`nav-item ${currentTab === 'school-visits' ? 'active' : ''}`}
              onClick={() => handleNavClick('school-visits')}
            >
              <span className="nav-icon"><CrmIcon name="calendar" size={17} /></span>
              <span>School Visits &amp; Meetings</span>
            </a>
            <a
              className={`nav-item ${currentTab === 'fee-installments' ? 'active' : ''}`}
              onClick={() => handleNavClick('fee-installments')}
            >
              <span className="nav-icon"><CrmIcon name="credit-card" size={17} /></span>
              <span>Fee &amp; Installment Mgmt</span>
            </a>
            <a
              className={`nav-item ${currentTab === 'commissions' ? 'active' : ''}`}
              onClick={() => handleNavClick('commissions')}
            >
              <span className="nav-icon"><CrmIcon name="rupee" size={17} /></span>
              <span>Commission Management</span>
            </a>
            <a
              className={`nav-item ${currentTab === 'employee-monitoring' ? 'active' : ''}`}
              onClick={() => handleNavClick('employee-monitoring')}
            >
              <span className="nav-icon"><CrmIcon name="activity" size={17} /></span>
              <span>Employee Monitoring</span>
            </a>
            <a
              className={`nav-item ${currentTab === 'reports' ? 'active' : ''}`}
              onClick={() => handleNavClick('reports')}
            >
              <span className="nav-icon"><CrmIcon name="bar-chart" size={17} /></span>
              <span>Reports &amp; Analytics</span>
            </a>
            <a
              className={`nav-item ${currentTab === 'audit-logs' ? 'active' : ''}`}
              onClick={() => handleNavClick('audit-logs')}
            >
              <span className="nav-icon"><CrmIcon name="shield" size={17} /></span>
              <span>Audit Log Viewer</span>
            </a>
            <a
              className={`nav-item ${currentTab === 'notifications' ? 'active' : ''}`}
              onClick={() => handleNavClick('notifications')}
            >
              <span className="nav-icon"><CrmIcon name="bell" size={17} /></span>
              <span>Notifications</span>
            </a>
            <a
              className={`nav-item ${currentTab === 'activity-logs' ? 'active' : ''}`}
              onClick={() => handleNavClick('activity-logs')}
            >
              <span className="nav-icon"><CrmIcon name="clipboard" size={17} /></span>
              <span>Activity Logs</span>
            </a>
            <a
              className={`nav-item ${currentTab === 'roles-permissions' ? 'active' : ''}`}
              onClick={() => handleNavClick('roles-permissions')}
            >
              <span className="nav-icon"><CrmIcon name="shield" size={17} /></span>
              <span>Roles &amp; Permissions</span>
            </a>
            <a
              className={`nav-item ${currentTab === 'settings' ? 'active' : ''}`}
              onClick={() => handleNavClick('settings')}
            >
              <span className="nav-icon"><CrmIcon name="settings" size={17} /></span>
              <span>Settings</span>
            </a>
            <a
              className={`nav-item ${currentTab === 'privacy-compliance' ? 'active' : ''}`}
              onClick={() => handleNavClick('privacy-compliance')}
            >
              <span className="nav-icon"><CrmIcon name="lock" size={17} /></span>
              <span>Privacy &amp; Compliance</span>
            </a>
            <a
              className="nav-item"
              style={{ color: '#10B981', fontWeight: 700 }}
              onClick={() => {
                if (onCloseMobile) onCloseMobile();
                sessionStorage.removeItem('pwa_install_dismissed');
                window.dispatchEvent(new CustomEvent('pwa-show-install-prompt'));
              }}
            >
              <span className="nav-icon"><CrmIcon name="smartphone" size={17} /></span>
              <span>Install Mobile App</span>
            </a>
          </>
        )}

        {roleName === 'manager' && (
          <>
            <a
              className={`nav-item ${currentTab === 'dashboard' ? 'active' : ''}`}
              onClick={() => handleNavClick('dashboard')}
            >
              <span className="nav-icon"><CrmIcon name="home" size={17} /></span>
              <span>Dashboard</span>
            </a>
            <a
              className={`nav-item ${currentTab === 'counsellors' || currentTab === 'managers' || currentTab === 'teams' ? 'active' : ''}`}
              onClick={() => {
                const isAdmin = String(user?.role || '').toUpperCase().includes('ADMIN');
                handleNavClick(isAdmin ? 'managers' : 'counsellors');
              }}
            >
              <span className="nav-icon"><CrmIcon name="users" size={17} /></span>
              <span>My Team</span>
            </a>
            <a
              className={`nav-item ${currentTab === 'leads' && activeTodaySubFilter ? 'active' : ''}`}
              onClick={() => {
                setLeadMenuOpen(false);
                setActiveTodaySubFilter('fresher');
                try {
                  sessionStorage.setItem('crm_leads_filter', 'fresher');
                } catch {}
                handleNavClick('leads');
                setTimeout(() => {
                  window.dispatchEvent(new CustomEvent('crm-leads-filter', { detail: 'fresher' }));
                }, 40);
              }}
            >
              <span className="nav-icon"><CrmIcon name="calendar" size={17} /></span>
              <span>Today&apos;s Work</span>
            </a>
            <a
              className={`nav-item ${currentTab === 'todays-call' ? 'active' : ''}`}
              onClick={() => {
                setActiveTodaySubFilter('');
                handleNavClick('todays-call');
              }}
            >
              <span className="nav-icon"><CrmIcon name="phone" size={17} /></span>
              <span>Today&apos;s Call</span>
            </a>
            <a
              className={`nav-item ${currentTab === 'leads' && !activeTodaySubFilter ? 'active' : ''}`}
              onClick={() => {
                setActiveTodaySubFilter('');
                try {
                  sessionStorage.setItem('crm_leads_filter', 'all');
                } catch {}
                handleNavClick('leads');
                setTimeout(() => {
                  window.dispatchEvent(new CustomEvent('crm-leads-filter', { detail: 'all' }));
                }, 40);
              }}
            >
              <span className="nav-icon"><CrmIcon name="file-text" size={17} /></span>
              <span>Leads</span>
            </a>
            <a
              className={`nav-item ${currentTab === 'lead-verification' ? 'active' : ''}`}
              onClick={() => handleNavClick('lead-verification')}
            >
              <span className="nav-icon"><CrmIcon name="check-square" size={17} /></span>
              <span>Lead Verification</span>
              {leadsCount > 0 && <span className="nav-badge danger">{leadsCount}</span>}
            </a>
            <a
              className={`nav-item ${currentTab.startsWith('student-detail') || currentTab === 'ai' || currentTab === 'whatsapp' ? 'active' : ''}`}
              onClick={() => setStudentDetailOpen((prev) => !prev)}
              style={{ justifyContent: 'space-between' }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '10px' }}>
                <span className="nav-icon"><CrmIcon name="user-check" size={17} /></span>
                <span>Student Detail</span>
              </span>
              <span
                style={{
                  fontSize: '12px',
                  fontWeight: 700,
                  opacity: 0.85,
                  transition: 'transform 0.2s ease',
                  transform: studentDetailOpen ? 'rotate(90deg)' : 'rotate(0deg)',
                  display: 'inline-block',
                }}
              >
                ›
              </span>
            </a>
            {studentDetailOpen && !collapsed && (
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '2px',
                  paddingLeft: '14px',
                  marginBottom: '6px',
                  borderLeft: '2px solid rgba(147, 197, 253, 0.28)',
                  marginLeft: '16px',
                }}
              >
                <a
                  className={`nav-item ${currentTab === 'student-detail:admission-seeker' ? 'active' : ''}`}
                  onClick={() => handleNavClick('student-detail:admission-seeker')}
                  style={{
                    fontSize: '12.5px',
                    padding: '7px 12px',
                    minHeight: '32px',
                    opacity: currentTab === 'student-detail:admission-seeker' ? 1 : 0.88,
                    whiteSpace: 'nowrap',
                  }}
                >
                  <span>Admission Seeker</span>
                </a>
                <a
                  className={`nav-item ${currentTab === 'ai' ? 'active' : ''}`}
                  onClick={() => handleNavClick('ai')}
                  style={{
                    fontSize: '12.5px',
                    padding: '7px 12px',
                    minHeight: '32px',
                    opacity: currentTab === 'ai' ? 1 : 0.88,
                    whiteSpace: 'nowrap',
                  }}
                >
                  <span>School Recommendations</span>
                </a>
                <a
                  className={`nav-item ${currentTab === 'whatsapp' ? 'active' : ''}`}
                  onClick={() => handleNavClick('whatsapp')}
                  style={{
                    fontSize: '12.5px',
                    padding: '7px 10px',
                    minHeight: '32px',
                    opacity: currentTab === 'whatsapp' ? 1 : 0.88,
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}
                >
                  <span>Communication Template</span>
                </a>
                <a
                  className={`nav-item ${currentTab === 'parent-communication' ? 'active' : ''}`}
                  onClick={() => handleNavClick('parent-communication')}
                  style={{
                    fontSize: '12.5px',
                    padding: '7px 10px',
                    minHeight: '32px',
                    opacity: currentTab === 'parent-communication' ? 1 : 0.88,
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}
                >
                  <span>Parent Communication</span>
                </a>
              </div>
            )}
            <a
              className={`nav-item ${currentTab.startsWith('pipeline:') ? 'active' : ''}`}
              onClick={() => setPipelineOpen((prev) => !prev)}
              style={{ justifyContent: 'space-between' }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '10px' }}>
                <span className="nav-icon"><CrmIcon name="filter" size={17} /></span>
                <span>Admission Pipeline</span>
              </span>
              <span
                style={{
                  fontSize: '12px',
                  fontWeight: 700,
                  opacity: 0.85,
                  transition: 'transform 0.2s ease',
                  transform: pipelineOpen ? 'rotate(90deg)' : 'rotate(0deg)',
                  display: 'inline-block',
                }}
              >
                ›
              </span>
            </a>
            {pipelineOpen && !collapsed && (
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '2px',
                  paddingLeft: '14px',
                  marginBottom: '6px',
                  borderLeft: '2px solid rgba(147, 197, 253, 0.28)',
                  marginLeft: '16px',
                }}
              >
                <a
                  className={`nav-item ${currentTab === 'pipeline:conference-call' ? 'active' : ''}`}
                  onClick={() => handleNavClick('pipeline:conference-call')}
                  style={{
                    fontSize: '12.5px',
                    padding: '7px 12px',
                    minHeight: '32px',
                    opacity: currentTab === 'pipeline:conference-call' ? 1 : 0.88,
                    whiteSpace: 'nowrap',
                  }}
                >
                  <span className="nav-icon"><CrmIcon name="phone" size={14} /></span>
                  <span>Conference Call</span>
                </a>
                <a
                  className={`nav-item ${currentTab === 'pipeline:campus-visiting' ? 'active' : ''}`}
                  onClick={() => handleNavClick('pipeline:campus-visiting')}
                  style={{
                    fontSize: '12.5px',
                    padding: '7px 12px',
                    minHeight: '32px',
                    opacity: currentTab === 'pipeline:campus-visiting' ? 1 : 0.88,
                    whiteSpace: 'nowrap',
                  }}
                >
                  <span className="nav-icon"><CrmIcon name="building" size={14} /></span>
                  <span>Campus Visiting</span>
                </a>
                <a
                  className={`nav-item ${currentTab === 'pipeline:admission' ? 'active' : ''}`}
                  onClick={() => handleNavClick('pipeline:admission')}
                  style={{
                    fontSize: '12.5px',
                    padding: '7px 12px',
                    minHeight: '32px',
                    opacity: currentTab === 'pipeline:admission' ? 1 : 0.88,
                    whiteSpace: 'nowrap',
                  }}
                >
                  <span className="nav-icon"><CrmIcon name="user-check" size={14} /></span>
                  <span>Admission</span>
                </a>
                <a
                  className={`nav-item ${currentTab === 'pipeline:student-record' ? 'active' : ''}`}
                  onClick={() => handleNavClick('pipeline:student-record')}
                  style={{
                    fontSize: '12.5px',
                    padding: '7px 12px',
                    minHeight: '32px',
                    opacity: currentTab === 'pipeline:student-record' ? 1 : 0.88,
                    whiteSpace: 'nowrap',
                  }}
                >
                  <span className="nav-icon"><CrmIcon name="file-text" size={14} /></span>
                  <span>Student Record</span>
                </a>
              </div>
            )}
            <a
              className={`nav-item ${currentTab === 'schools' || currentTab === 'schools-partner' || currentTab === 'schools-all' ? 'active' : ''}`}
              onClick={() => handleNavClick('schools')}
            >
              <span className="nav-icon"><CrmIcon name="school" size={17} /></span>
              <span>School Management</span>
            </a>
            <a
              className={`nav-item ${currentTab === 'admissions' ? 'active' : ''}`}
              onClick={() => handleNavClick('admissions')}
            >
              <span className="nav-icon"><CrmIcon name="graduation-cap" size={17} /></span>
              <span>Admission Tracking</span>
            </a>
            <a
              className={`nav-item ${currentTab === 'school-visits' ? 'active' : ''}`}
              onClick={() => handleNavClick('school-visits')}
            >
              <span className="nav-icon"><CrmIcon name="calendar" size={17} /></span>
              <span>School Visits &amp; Meetings</span>
            </a>
            <a
              className={`nav-item ${currentTab === 'fee-installments' ? 'active' : ''}`}
              onClick={() => handleNavClick('fee-installments')}
            >
              <span className="nav-icon"><CrmIcon name="credit-card" size={17} /></span>
              <span>Fee &amp; Installment Mgmt</span>
            </a>
            <a
              className={`nav-item ${currentTab === 'commissions' ? 'active' : ''}`}
              onClick={() => handleNavClick('commissions')}
            >
              <span className="nav-icon"><CrmIcon name="rupee" size={17} /></span>
              <span>Commission</span>
            </a>
            <a
              className={`nav-item ${currentTab === 'reports' ? 'active' : ''}`}
              onClick={() => handleNavClick('reports')}
            >
              <span className="nav-icon"><CrmIcon name="bar-chart" size={17} /></span>
              <span>Reports &amp; Analytics</span>
            </a>
            <a
              className={`nav-item ${currentTab === 'notifications' ? 'active' : ''}`}
              onClick={() => handleNavClick('notifications')}
            >
              <span className="nav-icon"><CrmIcon name="bell" size={17} /></span>
              <span>Notifications</span>
            </a>
            <a
              className={`nav-item ${currentTab === 'settings' ? 'active' : ''}`}
              onClick={() => handleNavClick('settings')}
            >
              <span className="nav-icon"><CrmIcon name="settings" size={17} /></span>
              <span>Settings</span>
            </a>
            <a
              className={`nav-item ${currentTab === 'privacy-compliance' ? 'active' : ''}`}
              onClick={() => handleNavClick('privacy-compliance')}
            >
              <span className="nav-icon"><CrmIcon name="lock" size={17} /></span>
              <span>Privacy &amp; Compliance</span>
            </a>
            <a
              className="nav-item"
              style={{ color: '#10B981', fontWeight: 700 }}
              onClick={() => {
                if (onCloseMobile) onCloseMobile();
                sessionStorage.removeItem('pwa_install_dismissed');
                window.dispatchEvent(new CustomEvent('pwa-show-install-prompt'));
              }}
            >
              <span className="nav-icon"><CrmIcon name="smartphone" size={17} /></span>
              <span>Install Mobile App</span>
            </a>
          </>
        )}

        {roleName === 'counsellor' && (
          <>
            {/* Counsellor Top Profile Card matching reference image */}
            <div
              onClick={() => handleNavClick('profile')}
              title="Click to view & edit your profile"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '10px',
                padding: '10px 12px 14px',
                marginBottom: '6px',
                borderBottom: '1px solid rgba(255,255,255,0.1)',
                cursor: 'pointer',
                borderRadius: '10px',
                background: currentTab === 'profile' ? 'rgba(59, 130, 246, 0.25)' : 'transparent',
                transition: 'all 0.2s ease',
              }}
              onMouseEnter={(e) => {
                if (currentTab !== 'profile') (e.currentTarget as HTMLElement).style.background = 'rgba(255,255,255,0.08)';
              }}
              onMouseLeave={(e) => {
                if (currentTab !== 'profile') (e.currentTarget as HTMLElement).style.background = 'transparent';
              }}
            >
              <div style={{ position: 'relative' }}>
                <div
                  style={{
                    width: '40px',
                    height: '40px',
                    borderRadius: '50%',
                    background: 'linear-gradient(135deg, #3B82F6, #EC4899)',
                    color: '#FFFFFF',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: '13px',
                    fontWeight: 800,
                    border: '2px solid rgba(255,255,255,0.45)',
                  }}
                >
                  {user?.fullName && !user.fullName.includes('Admin')
                    ? initials.toUpperCase()
                    : 'CO'}
                </div>
                <span
                  style={{
                    position: 'absolute',
                    bottom: '0px',
                    right: '0px',
                    width: '10px',
                    height: '10px',
                    borderRadius: '50%',
                    background: '#22C55E',
                    border: '2px solid #0B1F44',
                  }}
                />
              </div>
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: '13px', fontWeight: 700, color: '#FFFFFF' }}>
                  {user?.fullName && !user.fullName.includes('Admin')
                    ? user.fullName
                    : 'Counsellor'}
                </div>
                <div style={{ fontSize: '11px', color: '#94A3B8', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '4px' }}>
                  <span>Counsellor</span> <CrmIcon name="chevron-down" size={12} />
                </div>
              </div>
            </div>

            <a
              className={`nav-item ${currentTab === 'dashboard' ? 'active' : ''}`}
              onClick={() => handleNavClick('dashboard')}
            >
              <span className="nav-icon"><CrmIcon name="home" size={17} /></span>
              <span>Dashboard</span>
            </a>
            <a
              className={`nav-item ${currentTab === 'leads' ? 'active' : ''}`}
              onClick={() => handleNavClick('leads')}
            >
              <span className="nav-icon"><CrmIcon name="user-check" size={17} /></span>
              <span>My Leads</span>
            </a>
            <a
              className={`nav-item ${currentTab === 'create-lead' ? 'active' : ''}`}
              onClick={() => {
                if (onOpenNewLead) onOpenNewLead();
                if (onCloseMobile) onCloseMobile();
              }}
            >
              <span className="nav-icon"><CrmIcon name="plus-circle" size={17} /></span>
              <span>Add Lead</span>
            </a>
            <a
              className={`nav-item ${currentTab === 'admissions' ? 'active' : ''}`}
              onClick={() => handleNavClick('admissions')}
            >
              <span className="nav-icon"><CrmIcon name="graduation-cap" size={17} /></span>
              <span>Admissions</span>
            </a>
            <a
              className={`nav-item ${currentTab === 'fee-installments' ? 'active' : ''}`}
              onClick={() => handleNavClick('fee-installments')}
            >
              <span className="nav-icon"><CrmIcon name="credit-card" size={17} /></span>
              <span>Fee &amp; Installments</span>
            </a>
            <a
              className={`nav-item ${currentTab === 'commissions' ? 'active' : ''}`}
              onClick={() => handleNavClick('commissions')}
            >
              <span className="nav-icon"><CrmIcon name="rupee" size={17} /></span>
              <span>My Commission</span>
            </a>
            <a
              className={`nav-item ${currentTab === 'todays-call' ? 'active' : ''}`}
              onClick={() => handleNavClick('todays-call')}
            >
              <span className="nav-icon"><CrmIcon name="phone" size={17} /></span>
              <span>Today&apos;s Call</span>
            </a>
            <a
              className={`nav-item ${currentTab === 'whatsapp' ? 'active' : ''}`}
              onClick={() => handleNavClick('whatsapp')}
            >
              <span className="nav-icon"><CrmIcon name="phone-call" size={17} /></span>
              <span>Calls &amp; Messages</span>
            </a>
            <a
              className={`nav-item ${currentTab === 'parent-communication' ? 'active' : ''}`}
              onClick={() => handleNavClick('parent-communication')}
            >
              <span className="nav-icon"><CrmIcon name="message-square" size={17} /></span>
              <span>Parent Communication</span>
            </a>
            <a
              className={`nav-item ${currentTab === 'schools' || currentTab === 'schools-partner' || currentTab === 'schools-all' ? 'active' : ''}`}
              onClick={() => handleNavClick('schools')}
            >
              <span className="nav-icon"><CrmIcon name="school" size={17} /></span>
              <span>School Management</span>
            </a>
            <a
              className={`nav-item ${currentTab === 'school-visits' ? 'active' : ''}`}
              onClick={() => handleNavClick('school-visits')}
            >
              <span className="nav-icon"><CrmIcon name="calendar" size={17} /></span>
              <span>Visit Schedule</span>
            </a>
            <a
              className={`nav-item ${currentTab === 'followups' ? 'active' : ''}`}
              onClick={() => handleNavClick('followups')}
            >
              <span className="nav-icon"><CrmIcon name="calendar-clock" size={17} /></span>
              <span>Reschedule Visit</span>
            </a>
            <a
              className={`nav-item ${currentTab === 'ai' ? 'active' : ''}`}
              onClick={() => handleNavClick('ai')}
            >
              <span className="nav-icon"><CrmIcon name="school" size={17} /></span>
              <span>Suggested Schools</span>
            </a>
            <a
              className={`nav-item ${currentTab === 'profile' ? 'active' : ''}`}
              onClick={() => handleNavClick('profile')}
            >
              <span className="nav-icon"><CrmIcon name="user" size={17} /></span>
              <span>Profile</span>
            </a>
            <a
              className={`nav-item ${currentTab === 'settings' ? 'active' : ''}`}
              onClick={() => handleNavClick('settings')}
            >
              <span className="nav-icon"><CrmIcon name="settings" size={17} /></span>
              <span>Settings</span>
            </a>
            <a
              className={`nav-item ${currentTab === 'privacy-compliance' ? 'active' : ''}`}
              onClick={() => handleNavClick('privacy-compliance')}
            >
              <span className="nav-icon"><CrmIcon name="lock" size={17} /></span>
              <span>Privacy &amp; Compliance</span>
            </a>
            <a
              className="nav-item"
              style={{ color: '#10B981', fontWeight: 700 }}
              onClick={() => {
                if (onCloseMobile) onCloseMobile();
                sessionStorage.removeItem('pwa_install_dismissed');
                window.dispatchEvent(new CustomEvent('pwa-show-install-prompt'));
              }}
            >
              <span className="nav-icon"><CrmIcon name="smartphone" size={17} /></span>
              <span>Install Mobile App</span>
            </a>
            <a
              className="nav-item"
              onClick={() => logout(true)}
            >
              <span className="nav-icon"><CrmIcon name="logout" size={17} /></span>
              <span>Logout</span>
            </a>

            {/* Need Help? Contact Manager Card */}
            <a
              href="https://wa.me/919876543210?text=Hello%20Manager%2C%20I%20need%20help%20with%20a%20student%20lead."
              target="_blank"
              rel="noopener noreferrer"
              style={{
                marginTop: '14px',
                background: 'rgba(255,255,255,0.08)',
                border: '1px solid rgba(255,255,255,0.14)',
                borderRadius: '12px',
                padding: '10px 12px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                textDecoration: 'none',
                color: '#FFFFFF',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <CrmIcon name="headphones" size={18} color="#93C5FD" />
                <div>
                  <div style={{ fontSize: '12px', fontWeight: 700 }}>Need Help?</div>
                  <div style={{ fontSize: '10.5px', color: '#94A3B8' }}>Contact Manager</div>
                </div>
              </div>
              <CrmIcon name="chevron-right" size={14} color="#94A3B8" />
            </a>
          </>
        )}
      </nav>

      <div className="sidebar-footer">
        <div
          className="user-mini-profile"
          onClick={() => handleNavClick('profile')}
          title="Click to view & edit your profile"
          style={{ cursor: 'pointer', borderRadius: '8px', padding: '4px 6px', transition: 'background 0.2s' }}
          onMouseEnter={(e) => {
            (e.currentTarget as HTMLElement).style.background = 'rgba(255, 255, 255, 0.08)';
          }}
          onMouseLeave={(e) => {
            (e.currentTarget as HTMLElement).style.background = 'transparent';
          }}
        >
          <div className="avatar">{roleName === 'admin' ? 'SA' : initials}</div>
          <div>
            <div className="user-meta-name">
              {roleName === 'admin' ? 'Super Admin' : user?.fullName || 'User'}
            </div>
            <div className="user-meta-role">
              {roleName.toUpperCase()}
              {user?.managerName && roleName !== 'admin' && (
                <span style={{ display: 'block', fontSize: '10.5px', color: '#93C5FD', fontWeight: 600, textTransform: 'none', marginTop: '1px' }}>
                  Mgr: {user.managerName}
                </span>
              )}
            </div>
          </div>
        </div>
        <button
          className="btn btn-outline btn-sm"
          onClick={() => logout(true)}
          title="Logout"
          style={{ color: '#CBD5E1', borderColor: 'rgba(255,255,255,0.2)' }}
        >
          <CrmIcon name="logout" size={15} />
        </button>
      </div>
    </aside>
  );
}
