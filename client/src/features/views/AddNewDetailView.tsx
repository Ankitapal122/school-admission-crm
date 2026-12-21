import React, { useState } from 'react';
import CrmIcon from '../../components/CrmIcon';
import { apiCall } from '../../lib/api';
import { ALL_INDIA_STATES, INDIA_STATE_CITIES } from '../../lib/indiaLocations';
import {
  DEFAULT_LEAD_FORM_OPTIONS,
  MasterOptionKey,
  formatFeeWithRupee,
  saveLeadFormOptionsToServer,
  useLeadFormOptions,
} from '../../lib/formOptionsStore';

export type AddNewDetailSection = 'add-school' | MasterOptionKey;

const SECTION_META: Record<
  MasterOptionKey,
  {
    title: string;
    subtitle: string;
    placeholder: string;
    itemLabel: string;
  }
> = {
  academicYears: {
    title: 'Academic Year',
    subtitle: 'Add, edit, or remove Academic Year options shown in the Lead Form for Admin, Managers & Counsellors.',
    placeholder: 'e.g. 2029-30 or 2030-31',
    itemLabel: 'Academic Year',
  },
  classes: {
    title: 'Class / Grade',
    subtitle: 'Manage all Class / Grade options available in the Lead Form across all dashboards.',
    placeholder: 'e.g. Playgroup, Pre-Nursery, IBDP-1',
    itemLabel: 'Class / Grade',
  },
  boards: {
    title: 'Board',
    subtitle: 'Manage Education Boards (CBSE, ICSE, IB, IGCSE, State Board, + custom boards) for Lead Form & Schools.',
    placeholder: 'e.g. NIOS, Cambridge, ISC, Maharashtra State Board',
    itemLabel: 'Board',
  },
  feeRanges: {
    title: 'Annual Fees / Budget Ranges',
    subtitle: 'Manage all Fee Ranges (₹1L – ₹2L up to ₹20L – ₹21L & custom ranges) visible in the Lead Form.',
    placeholder: 'e.g. ₹21L – ₹25L or Above ₹25L',
    itemLabel: 'Fee Range',
  },
  schoolTypes: {
    title: 'School Type',
    subtitle: 'Manage School Type options (Boarding, Day-Boarding, Day School, Weekly Boarding, etc.).',
    placeholder: 'e.g. Weekly Boarding, International Boarding',
    itemLabel: 'School Type',
  },
  leadSources: {
    title: 'Lead Source',
    subtitle: 'Manage Lead Source options available when submitting a new lead.',
    placeholder: 'e.g. Instagram, Facebook, Google Ads, School Fair',
    itemLabel: 'Lead Source',
  },
  contactTimes: {
    title: 'Preferred Contact Time',
    subtitle: 'Manage Preferred Contact Time options in the Lead Form.',
    placeholder: 'e.g. Late Evening (7-9 PM), Weekends Only',
    itemLabel: 'Contact Time',
  },
  genderPrefs: {
    title: 'School Gender Preference',
    subtitle: 'Manage School Gender Preference options in the Lead Form.',
    placeholder: 'e.g. Co-Ed (Both Boys & Girls), Boys Only, Girls Only',
    itemLabel: 'Gender Preference',
  },
};

export default function AddNewDetailView({
  section = 'add-school',
  onRefresh,
  onShowToast,
  onNavigateSchools,
}: {
  section?: AddNewDetailSection;
  onRefresh: () => void;
  onShowToast: (msg: string, type?: 'success' | 'danger' | 'warning') => void;
  onNavigateSchools: () => void;
}) {
  const formOptions = useLeadFormOptions();

  // Option 1: Manual Extra School Form
  const [schoolForm, setSchoolForm] = useState({
    name: '',
    feesDisplay: '',
    state: 'Uttarakhand',
    city: '',
    address: '',
    phone: '',
    contactPersonName: '',
    email: '',
    board: 'CBSE',
    category: 'boarding',
    genderType: 'co_ed',
    classesOffered: '1 - 12',
    website: '',
    hostelQuality: 'Premium',
    defaultCommission: '35000',
    facilities: 'Hostel, Mess, Sports Complex, Medical Care, Smart Classrooms',
    description: '',
  });
  const [savingSchool, setSavingSchool] = useState(false);
  const [lastCreatedSchool, setLastCreatedSchool] = useState<any>(null);

  // Generic Master Option Manager state
  const [newItemText, setNewItemText] = useState('');
  const [searchFilter, setSearchFilter] = useState('');
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [editingValue, setEditingValue] = useState('');
  const [savingOptions, setSavingOptions] = useState(false);

  const stateCities = INDIA_STATE_CITIES[schoolForm.state] || [];

  const parseFeeAmount = (raw: string, fallback: number): number => {
    const clean = String(raw || '').replace(/,/g, '').trim();
    if (!clean) return fallback;
    const lakhMatch = clean.match(/(\d+(?:\.\d+)?)\s*(?:l|lac|lakh|lakhs)/i);
    if (lakhMatch) return Math.round(parseFloat(lakhMatch[1]) * 100000);
    const numMatch = clean.match(/\d+(?:\.\d+)?/);
    if (numMatch) {
      const val = parseFloat(numMatch[0]);
      return val < 1000 ? Math.round(val * 100000) : Math.round(val);
    }
    return fallback;
  };

  const handleCreateSchool = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!schoolForm.name.trim()) {
      onShowToast('Please enter School Name.', 'danger');
      return;
    }
    if (!schoolForm.city.trim()) {
      onShowToast('Please enter School City / Location.', 'danger');
      return;
    }

    let minFee = 350000;
    let maxFee = 550000;
    if (schoolForm.feesDisplay.trim()) {
      const rangeMatch = schoolForm.feesDisplay
        .replace(/,/g, '')
        .match(/(\d+(?:\.\d+)?)\s*(?:l|lac|lakh|lakhs)?\s*(?:-|to|–|—)\s*(\d+(?:\.\d+)?)\s*(?:l|lac|lakh|lakhs)?/i);
      if (rangeMatch) {
        const v1 = parseFloat(rangeMatch[1]);
        const v2 = parseFloat(rangeMatch[2]);
        minFee = v1 < 1000 ? Math.round(v1 * 100000) : Math.round(v1);
        maxFee = v2 < 1000 ? Math.round(v2 * 100000) : Math.round(v2);
      } else {
        minFee = parseFeeAmount(schoolForm.feesDisplay, 350000);
        maxFee = minFee;
      }
    }

    const facilitiesArr = schoolForm.facilities
      .split(',')
      .map((f) => f.trim())
      .filter(Boolean);

    setSavingSchool(true);
    const formattedFeesDisplay = schoolForm.feesDisplay.trim()
      ? formatFeeWithRupee(schoolForm.feesDisplay)
      : `₹${(minFee / 100000).toFixed(2)}L – ₹${(maxFee / 100000).toFixed(2)}L`;
    try {
      const res = await apiCall('/schools', 'POST', {
        name: schoolForm.name.trim(),
        feesDisplay: formattedFeesDisplay,
        minFeeAnnual: minFee,
        maxFeeAnnual: maxFee,
        state: schoolForm.state,
        city: schoolForm.city.trim(),
        address: schoolForm.address.trim() || `${schoolForm.city.trim()}, ${schoolForm.state}`,
        phone: schoolForm.phone.trim() || undefined,
        contactPersonName: schoolForm.contactPersonName.trim() || undefined,
        email: schoolForm.email.trim() || undefined,
        admissionsEmail: schoolForm.email.trim() || undefined,
        board: schoolForm.board || 'CBSE',
        category: schoolForm.category,
        genderType: schoolForm.genderType,
        classesOffered: schoolForm.classesOffered.trim() || '1 - 12',
        website: schoolForm.website.trim() || undefined,
        hostelQuality: schoolForm.hostelQuality,
        defaultCommission: Number(schoolForm.defaultCommission) || 35000,
        facilities: facilitiesArr.length > 0 ? facilitiesArr : ['Hostel', 'Sports'],
        description: schoolForm.description.trim() || undefined,
      });

      const created = res?.school || res?.data?.school || res?.data || { name: schoolForm.name.trim() };
      setLastCreatedSchool(created);
      onShowToast(`School "${schoolForm.name.trim()}" added! Visible in School Management for all users.`, 'success');
      setSchoolForm((prev) => ({
        ...prev,
        name: '',
        feesDisplay: '',
        city: '',
        address: '',
        phone: '',
        contactPersonName: '',
        email: '',
        website: '',
        description: '',
      }));
      onRefresh();
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to add school.', 'danger');
    } finally {
      setSavingSchool(false);
    }
  };

  const persistListChange = async (key: MasterOptionKey, nextList: string[], successMessage: string) => {
    setSavingOptions(true);
    try {
      await saveLeadFormOptionsToServer({
        ...formOptions,
        [key]: nextList,
      });
      onShowToast(successMessage, 'success');
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to save changes to database.', 'danger');
    } finally {
      setSavingOptions(false);
    }
  };

  if (section === 'add-school') {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
        <div
          style={{
            background: 'linear-gradient(135deg, #0F2D59 0%, #1E40AF 100%)',
            color: '#FFFFFF',
            borderRadius: '14px',
            padding: '18px 22px',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '12px',
          }}
        >
          <div>
            <h2 style={{ margin: 0, fontSize: '19px', fontWeight: 800, display: 'flex', alignItems: 'center', gap: '8px' }}>
              <CrmIcon name="school" size={20} color="#93C5FD" />
              Add New Details — Add Extra School
            </h2>
            <p style={{ margin: '4px 0 0', fontSize: '12.5px', color: '#DBEAFE' }}>
              Add any extra school manually. It saves directly to PostgreSQL and immediately appears in School Management for Admin, Managers &amp; Counsellors.
            </p>
          </div>
          <button
            type="button"
            className="btn btn-sm"
            style={{ background: '#FFFFFF', color: '#1E3A8A', fontWeight: 700, border: 'none' }}
            onClick={onNavigateSchools}
          >
            Open School Management →
          </button>
        </div>

        <div
          style={{
            background: '#FFFFFF',
            borderRadius: '14px',
            border: '1px solid #E2E8F0',
            padding: '22px',
            boxShadow: '0 2px 10px rgba(15, 23, 42, 0.04)',
          }}
        >
          {lastCreatedSchool && (
            <div
              style={{
                background: '#ECFDF5',
                border: '1px solid #6EE7B7',
                borderRadius: '10px',
                padding: '12px 14px',
                marginBottom: '16px',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: '10px',
              }}
            >
              <div style={{ fontSize: '13px', color: '#065F46', fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                <CrmIcon name="check-circle" size={15} color="#059669" />
                <span><strong>{lastCreatedSchool.name}</strong> saved to database and live in School Management!</span>
              </div>
              <button type="button" className="btn btn-sm btn-primary" onClick={onNavigateSchools}>
                View in School Management →
              </button>
            </div>
          )}

          <form onSubmit={handleCreateSchool}>
            <div className="add-detail-grid">
              <div className="form-group">
                <label className="form-label">School Name *</label>
                <input
                  className="form-control"
                  required
                  placeholder="e.g. St. Xavier's International Boarding School"
                  value={schoolForm.name}
                  onChange={(e) => setSchoolForm((p) => ({ ...p, name: e.target.value }))}
                />
              </div>

              <div className="form-group">
                <label className="form-label">Annual School Fees *</label>
                <input
                  className="form-control"
                  required
                  placeholder="e.g. ₹4.50L - ₹6.00L or 5 Lakh"
                  value={schoolForm.feesDisplay}
                  onChange={(e) => setSchoolForm((p) => ({ ...p, feesDisplay: e.target.value }))}
                />
              </div>

              <div className="form-group">
                <label className="form-label">Board *</label>
                <select
                  className="form-control"
                  value={schoolForm.board}
                  onChange={(e) => setSchoolForm((p) => ({ ...p, board: e.target.value }))}
                >
                  {formOptions.boards.map((b) => (
                    <option key={b} value={b}>{b}</option>
                  ))}
                </select>
              </div>

              <div className="form-group">
                <label className="form-label">State *</label>
                <select
                  className="form-control"
                  value={schoolForm.state}
                  onChange={(e) => setSchoolForm((p) => ({ ...p, state: e.target.value }))}
                >
                  {ALL_INDIA_STATES.map((st) => (
                    <option key={st} value={st}>{st}</option>
                  ))}
                </select>
              </div>

              <div className="form-group">
                <label className="form-label">City *</label>
                <input
                  className="form-control"
                  required
                  list="admin-school-city-suggestions"
                  placeholder="e.g. Dehradun, Mumbai, Jaipur"
                  value={schoolForm.city}
                  onChange={(e) => setSchoolForm((p) => ({ ...p, city: e.target.value }))}
                />
                <datalist id="admin-school-city-suggestions">
                  {stateCities.map((ct) => (
                    <option key={ct} value={ct} />
                  ))}
                </datalist>
              </div>

              <div className="form-group">
                <label className="form-label">Contact Number / Phone *</label>
                <input
                  className="form-control"
                  required
                  inputMode="tel"
                  placeholder="e.g. +91 9876543210"
                  value={schoolForm.phone}
                  onChange={(e) => setSchoolForm((p) => ({ ...p, phone: e.target.value }))}
                />
              </div>

              <div className="form-group">
                <label className="form-label">School Email ID</label>
                <input
                  type="email"
                  className="form-control"
                  placeholder="e.g. admissions@schoolname.edu.in"
                  value={schoolForm.email}
                  onChange={(e) => setSchoolForm((p) => ({ ...p, email: e.target.value }))}
                />
              </div>

              <div className="form-group">
                <label className="form-label">Contact Person Name</label>
                <input
                  className="form-control"
                  placeholder="e.g. Admission Coordinator / Principal"
                  value={schoolForm.contactPersonName}
                  onChange={(e) => setSchoolForm((p) => ({ ...p, contactPersonName: e.target.value }))}
                />
              </div>

              <div className="form-group">
                <label className="form-label">School Type</label>
                <select
                  className="form-control"
                  value={schoolForm.category}
                  onChange={(e) => setSchoolForm((p) => ({ ...p, category: e.target.value }))}
                >
                  {formOptions.schoolTypes.map((st) => (
                    <option key={st} value={st.toLowerCase().replace(/[\s-]+/g, '_')}>{st}</option>
                  ))}
                </select>
              </div>

              <div className="form-group">
                <label className="form-label">Gender Type</label>
                <select
                  className="form-control"
                  value={schoolForm.genderType}
                  onChange={(e) => setSchoolForm((p) => ({ ...p, genderType: e.target.value }))}
                >
                  <option value="co_ed">Co-Ed</option>
                  <option value="boys">Boys Only</option>
                  <option value="girls">Girls Only</option>
                </select>
              </div>

              <div className="form-group">
                <label className="form-label">Classes Offered</label>
                <input
                  className="form-control"
                  placeholder="e.g. 1 - 12 or Nursery - 12"
                  value={schoolForm.classesOffered}
                  onChange={(e) => setSchoolForm((p) => ({ ...p, classesOffered: e.target.value }))}
                />
              </div>

              <div className="form-group">
                <label className="form-label">Website URL</label>
                <input
                  className="form-control"
                  placeholder="e.g. https://www.schoolname.edu.in"
                  value={schoolForm.website}
                  onChange={(e) => setSchoolForm((p) => ({ ...p, website: e.target.value }))}
                />
              </div>

              <div className="form-group">
                <label className="form-label">Company Commission (₹)</label>
                <input
                  type="number"
                  className="form-control"
                  placeholder="35000"
                  value={schoolForm.defaultCommission}
                  onChange={(e) => setSchoolForm((p) => ({ ...p, defaultCommission: e.target.value }))}
                />
              </div>

              <div className="form-group" style={{ gridColumn: '1 / -1' }}>
                <label className="form-label">Full Location / Campus Address</label>
                <input
                  className="form-control"
                  placeholder="Complete street address, landmark, pin code..."
                  value={schoolForm.address}
                  onChange={(e) => setSchoolForm((p) => ({ ...p, address: e.target.value }))}
                />
              </div>

              <div className="form-group" style={{ gridColumn: '1 / -1' }}>
                <label className="form-label">Campus &amp; Hostel Facilities (comma separated)</label>
                <input
                  className="form-control"
                  placeholder="e.g. AC Hostel, Swimming Pool, Smart Classrooms, 24/7 Medical"
                  value={schoolForm.facilities}
                  onChange={(e) => setSchoolForm((p) => ({ ...p, facilities: e.target.value }))}
                />
              </div>

              <div className="form-group" style={{ gridColumn: '1 / -1' }}>
                <label className="form-label">Additional School Details / Description</label>
                <textarea
                  className="form-control"
                  rows={3}
                  placeholder="Admission process, scholarships, hostel, mess, etc."
                  value={schoolForm.description}
                  onChange={(e) => setSchoolForm((p) => ({ ...p, description: e.target.value }))}
                />
              </div>
            </div>

            <div style={{ marginTop: '18px', display: 'flex', justifyContent: 'flex-end' }}>
              <button type="submit" className="btn btn-primary" disabled={savingSchool} style={{ padding: '10px 22px', fontWeight: 700 }}>
                {savingSchool ? 'Saving School...' : '+ Save School to School Management'}
              </button>
            </div>
          </form>
        </div>
      </div>
    );
  }

  // MASTER OPTION MANAGER (Academic Year, Classes, Boards, Fee Ranges, School Types, Lead Sources, Contact Times, Gender Prefs)
  const meta = SECTION_META[section];
  const currentItems = formOptions[section] || [];
  const filteredItems = currentItems
    .map((val, idx) => ({ val, idx }))
    .filter((item) => item.val.toLowerCase().includes(searchFilter.trim().toLowerCase()));

  const handleAddItem = async (e: React.FormEvent) => {
    e.preventDefault();
    const rawClean = newItemText.trim();
    if (!rawClean) {
      onShowToast(`Please enter a ${meta.itemLabel}.`, 'warning');
      return;
    }
    const clean = section === 'feeRanges' ? formatFeeWithRupee(rawClean) : rawClean;
    if (currentItems.some((item) => item.toLowerCase() === clean.toLowerCase())) {
      onShowToast(`"${clean}" already exists.`, 'warning');
      return;
    }
    setNewItemText('');
    await persistListChange(
      section,
      [...currentItems, clean],
      `Added "${clean}" — now live for Admin, Managers & Counsellors!`,
    );
  };

  const handleSaveEdit = async (idx: number) => {
    const rawClean = editingValue.trim();
    if (!rawClean) return;
    const clean = section === 'feeRanges' ? formatFeeWithRupee(rawClean) : rawClean;
    const next = [...currentItems];
    next[idx] = clean;
    setEditingIndex(null);
    setEditingValue('');
    await persistListChange(
      section,
      next,
      `Updated to "${clean}" — synced to Manager & Counsellor dashboards!`,
    );
  };

  const handleDeleteItem = async (idx: number) => {
    if (currentItems.length <= 1) {
      onShowToast(`At least one ${meta.itemLabel} must remain.`, 'warning');
      return;
    }
    const removed = currentItems[idx];
    const next = currentItems.filter((_, i) => i !== idx);
    await persistListChange(
      section,
      next,
      `Removed "${removed}" — synced across all dashboards!`,
    );
  };

  const handleResetDefaults = async () => {
    await persistListChange(
      section,
      [...DEFAULT_LEAD_FORM_OPTIONS[section]],
      `Reset ${meta.title} to default options for all users.`,
    );
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
      <div
        style={{
          background: 'linear-gradient(135deg, #0F2D59 0%, #1E40AF 100%)',
          color: '#FFFFFF',
          borderRadius: '14px',
          padding: '18px 22px',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '12px',
        }}
      >
        <div>
          <h2 style={{ margin: 0, fontSize: '19px', fontWeight: 800 }}>
            Manage {meta.title} — ALL ({currentItems.length})
          </h2>
          <p style={{ margin: '4px 0 0', fontSize: '12.5px', color: '#DBEAFE' }}>
            {meta.subtitle}
          </p>
        </div>
        <button
          type="button"
          className="btn btn-sm"
          style={{ background: 'rgba(255,255,255,0.16)', color: '#FFFFFF', border: '1px solid rgba(255,255,255,0.3)' }}
          onClick={handleResetDefaults}
          disabled={savingOptions}
        >
          Reset Defaults
        </button>
      </div>

      <div
        style={{
          background: '#FFFFFF',
          borderRadius: '14px',
          border: '1px solid #E2E8F0',
          padding: '20px',
          boxShadow: '0 2px 10px rgba(15, 23, 42, 0.04)',
        }}
      >
        {/* Add New Form + Search Bar */}
        <div className="add-detail-toolbar">
          <form onSubmit={handleAddItem} className="add-detail-toolbar-form">
            <input
              type="text"
              className="form-control"
              placeholder={`Add new ${meta.itemLabel} (${meta.placeholder})`}
              value={newItemText}
              onChange={(e) => setNewItemText(e.target.value)}
            />
            <button type="submit" className="btn btn-primary" disabled={savingOptions} style={{ whiteSpace: 'nowrap', fontWeight: 700 }}>
              + Add New
            </button>
          </form>

          <input
            type="text"
            className="form-control add-detail-search"
            placeholder={`Search ${meta.title}...`}
            value={searchFilter}
            onChange={(e) => setSearchFilter(e.target.value)}
          />
        </div>

        {/* Clean VidyaVista-style Table */}
        <div className="add-detail-table-wrap">
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13.5px' }}>
            <thead>
              <tr style={{ background: '#F8FAFC', borderBottom: '1px solid #E2E8F0', color: '#475569', textAlign: 'left' }}>
                <th style={{ padding: '10px 14px', width: '60px' }}>#</th>
                <th style={{ padding: '10px 14px' }}>{meta.itemLabel} Name</th>
                <th style={{ padding: '10px 14px', width: '120px' }}>Status</th>
                <th style={{ padding: '10px 14px', width: '190px', textAlign: 'right' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredItems.map(({ val, idx }) => (
                <tr key={`${val}-${idx}`} style={{ borderBottom: '1px solid #F1F5F9' }}>
                  <td style={{ padding: '10px 14px', color: '#64748B', fontWeight: 600 }}>{idx + 1}</td>
                  <td style={{ padding: '10px 14px', fontWeight: 600, color: '#0F172A' }}>
                    {editingIndex === idx ? (
                      <div style={{ display: 'flex', gap: '6px' }}>
                        <input
                          type="text"
                          className="form-control"
                          value={editingValue}
                          onChange={(e) => setEditingValue(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') handleSaveEdit(idx);
                            if (e.key === 'Escape') setEditingIndex(null);
                          }}
                          autoFocus
                        />
                        <button type="button" className="btn btn-sm btn-primary" onClick={() => handleSaveEdit(idx)}>
                          Save
                        </button>
                        <button type="button" className="btn btn-sm btn-outline" onClick={() => setEditingIndex(null)}>
                          Cancel
                        </button>
                      </div>
                    ) : (
                      val
                    )}
                  </td>
                  <td style={{ padding: '10px 14px' }}>
                    <span style={{ background: '#DCFCE7', color: '#166534', fontSize: '11.5px', fontWeight: 700, padding: '3px 9px', borderRadius: '999px' }}>
                      Active
                    </span>
                  </td>
                  <td style={{ padding: '10px 14px', textAlign: 'right' }}>
                    <div style={{ display: 'inline-flex', gap: '6px' }}>
                      <button
                        type="button"
                        className="btn btn-sm btn-outline"
                        disabled={savingOptions}
                        onClick={() => {
                          setEditingIndex(idx);
                          setEditingValue(val);
                        }}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={savingOptions}
                        style={{ background: '#FEE2E2', color: '#B91C1C', border: '1px solid #FECACA', fontWeight: 700 }}
                        onClick={() => handleDeleteItem(idx)}
                      >
                        Delete
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {filteredItems.length === 0 && (
                <tr>
                  <td colSpan={4} style={{ padding: '20px', textAlign: 'center', color: '#64748B' }}>
                    No matching {meta.title} found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <div style={{ marginTop: '12px', fontSize: '12px', color: '#047857', fontWeight: 600 }}>
          ✓ Live Global Sync: Har change PostgreSQL database mein save hota hai aur Admin, Manager &amp; Counsellor sabke Lead Form mein turant dikhta hai!
        </div>
      </div>
    </div>
  );
}
