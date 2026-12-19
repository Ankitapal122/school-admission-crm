import React, { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import CrmIcon from '../../components/CrmIcon';
import { apiCall } from '../../lib/api';

interface EditLeadModalProps {
  lead: any;
  zIndex?: number;
  onClose: () => void;
  onRefresh: () => void;
  onShowToast: (msg: string, type?: 'success' | 'danger' | 'warning') => void;
}

const BOARD_OPTIONS = ['CBSE', 'ICSE', 'IB', 'Cambridge / IGCSE', 'State Board'];

export default function EditLeadModal({
  lead,
  zIndex = 2100,
  onClose,
  onRefresh,
  onShowToast,
}: EditLeadModalProps) {
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState<'student' | 'family' | 'academic'>('student');
  const [saving, setSaving] = useState(false);

  // Student Fields
  const [studentName, setStudentName] = useState(lead.studentName || '');
  const [studentGender, setStudentGender] = useState(lead.studentGender || 'male');
  const [studentDob, setStudentDob] = useState(
    lead.studentDob ? String(lead.studentDob).slice(0, 10) : ''
  );
  const [academicYear, setAcademicYear] = useState(lead.academicYear || '2026-27');
  const [currentGrade, setCurrentGrade] = useState(lead.currentGrade || 'Class 5');
  const [applyingForGrade, setApplyingForGrade] = useState(() => {
    const raw = String(lead.applyingForGrade || '').trim();
    if (raw && raw.toUpperCase() !== 'TBD') return raw;
    return lead.classGrade ? `Class ${lead.classGrade}` : '';
  });
  const [preferredBoard, setPreferredBoard] = useState(lead.preferredBoard || 'CBSE');
  const [selectedBoards, setSelectedBoards] = useState<string[]>(() => {
    const raw = String(lead.preferredBoard || 'CBSE').trim();
    const parts = raw.split(/[,/&]/).map((b) => b.trim()).filter(Boolean);
    return parts.length > 0 ? parts : ['CBSE'];
  });
  const handleToggleBoard = (boardName: string) => {
    const exists = selectedBoards.some((b) => b.toLowerCase() === boardName.toLowerCase());
    const next = exists
      ? selectedBoards.length > 1
        ? selectedBoards.filter((b) => b.toLowerCase() !== boardName.toLowerCase())
        : selectedBoards
      : [...selectedBoards, boardName];
    setSelectedBoards(next);
    setPreferredBoard(next.join(', '));
  };
  const [boardingPreference, setBoardingPreference] = useState(
    lead.boardingPreference || 'boarding'
  );

  // Family & Contacts
  const [fatherName, setFatherName] = useState(lead.fatherName || lead.parentName || '');
  const [fatherOccupation, setFatherOccupation] = useState(lead.fatherOccupation || '');
  const [motherName, setMotherName] = useState(lead.motherName || '');
  const [motherOccupation, setMotherOccupation] = useState(lead.motherOccupation || '');
  const [guardianName, setGuardianName] = useState(lead.guardianName || '');
  const [guardianMobile, setGuardianMobile] = useState(lead.guardianMobile || '');
  const [parentPhone, setParentPhone] = useState(lead.parentPhone || lead.fatherPhone || lead.mobile || '');
  const [alternateMobile, setAlternateMobile] = useState(lead.alternateMobile || '');
  const [whatsappNumber, setWhatsappNumber] = useState(lead.whatsappNumber || lead.parentPhone || lead.mobile || '');
  const [parentEmail, setParentEmail] = useState(lead.parentEmail || '');

  useEffect(() => {
    setParentPhone(lead.parentPhone || lead.fatherPhone || lead.mobile || '');
    setAlternateMobile(lead.alternateMobile || '');
    setWhatsappNumber(lead.whatsappNumber || lead.parentPhone || lead.mobile || '');
    setGuardianMobile(lead.guardianMobile || '');
    setParentEmail(lead.parentEmail || '');
  }, [lead.id, lead.version]);
  const [preferredContactTime, setPreferredContactTime] = useState(
    lead.preferredContactTime || 'evening'
  );

  // Location, Budget & Requirements
  const [city, setCity] = useState(lead.city || '');
  const [preferredLocation, setPreferredLocation] = useState(lead.preferredLocation || '');
  const [stateCitiesMap, setStateCitiesMap] = useState<Record<string, string[]>>({});
  const [loadingLocations, setLoadingLocations] = useState(false);
  const [selectedStates, setSelectedStates] = useState<string[]>(() => {
    const raw = String(lead.preferredLocation || '').trim();
    const paren = raw.match(/\(([^)]+)\)\s*$/);
    if (paren) {
      return paren[1].split(/[,&]/).map((s) => s.trim()).filter(Boolean);
    }
    const fallbackSt = String(lead.state || lead.remarksJson?.state || '').trim();
    return fallbackSt ? fallbackSt.split(/[,&]/).map((s) => s.trim()).filter(Boolean) : [];
  });
  const [selectedCities, setSelectedCities] = useState<string[]>(() => {
    const raw = String(lead.preferredLocation || '').trim();
    if (!raw) return [];
    const paren = raw.match(/\(([^)]+)\)\s*$/);
    const citiesStr = paren ? raw.slice(0, paren.index).trim() : raw;
    return citiesStr.split(',').map((c) => c.trim()).filter(Boolean);
  });
  const [citySearch, setCitySearch] = useState('');
  const [stateDropdownOpen, setStateDropdownOpen] = useState(false);
  const [stateSearch, setStateSearch] = useState('');

  useEffect(() => {
    let active = true;
    setLoadingLocations(true);
    apiCall('/schools?limit=2000')
      .then((res) => {
        if (!active) return;
        const list: any[] = res?.schools || res?.data?.schools || res?.data || (Array.isArray(res) ? res : []);
        const map: Record<string, Set<string>> = {};
        for (const sc of list) {
          const st = String(sc?.state || '').trim();
          const ct = String(sc?.city || '').trim();
          if (!st) continue;
          if (!map[st]) map[st] = new Set<string>();
          if (ct) map[st].add(ct);
        }
        const sorted: Record<string, string[]> = {};
        Object.keys(map)
          .sort((a, b) => a.localeCompare(b))
          .forEach((st) => {
            sorted[st] = Array.from(map[st]).sort((a, b) => a.localeCompare(b));
          });
        setStateCitiesMap(sorted);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingLocations(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const syncPreferredLocation = (nextStates: string[], nextCities: string[]) => {
    const cleanStates = Array.from(new Set(nextStates.map((s) => s.trim()).filter(Boolean)));
    const cleanCities = Array.from(new Set(nextCities.map((c) => c.trim()).filter(Boolean)));
    if (cleanCities.length > 0 && cleanStates.length > 0) {
      setPreferredLocation(`${cleanCities.join(', ')} (${cleanStates.join(', ')})`);
    } else if (cleanStates.length > 0) {
      setPreferredLocation(cleanStates.join(', '));
    } else {
      setPreferredLocation(cleanCities.join(', '));
    }
  };

  const handleAddState = (stateToAdd: string) => {
    if (!stateToAdd) return;
    if (selectedStates.some((s) => s.toLowerCase() === stateToAdd.toLowerCase())) return;
    const nextStates = [...selectedStates, stateToAdd];
    const citiesOfNewState = stateCitiesMap[stateToAdd] || [];
    const nextCities = Array.from(new Set([...selectedCities, ...citiesOfNewState]));
    setSelectedStates(nextStates);
    setSelectedCities(nextCities);
    syncPreferredLocation(nextStates, nextCities);
  };

  const handleRemoveState = (stateToRemove: string) => {
    const nextStates = selectedStates.filter((s) => s !== stateToRemove);
    const removedStateCities = new Set((stateCitiesMap[stateToRemove] || []).map((c) => c.toLowerCase()));
    const keptStateCities = new Set(
      nextStates.flatMap((st) => (stateCitiesMap[st] || []).map((c) => c.toLowerCase()))
    );
    const nextCities = selectedCities.filter(
      (c) => !removedStateCities.has(c.toLowerCase()) || keptStateCities.has(c.toLowerCase())
    );
    setSelectedStates(nextStates);
    setSelectedCities(nextCities);
    syncPreferredLocation(nextStates, nextCities);
  };

  const handleToggleCity = (cityName: string) => {
    const exists = selectedCities.some((c) => c.toLowerCase() === cityName.toLowerCase());
    const nextCities = exists
      ? selectedCities.filter((c) => c.toLowerCase() !== cityName.toLowerCase())
      : [...selectedCities, cityName];
    setSelectedCities(nextCities);
    syncPreferredLocation(selectedStates, nextCities);
  };

  const availableCitiesForSelectedStates = Array.from(
    new Set(selectedStates.flatMap((st) => stateCitiesMap[st] || []))
  ).sort((a, b) => a.localeCompare(b));
  const allStateNames = Object.keys(stateCitiesMap);
  const [annualBudget, setAnnualBudget] = useState(
    lead.annualBudget || (lead.budgetMax ? `₹${(lead.budgetMax / 100000).toFixed(1)} Lakhs` : '₹4.0 - 6.0 Lakhs')
  );
  const [budgetMax, setBudgetMax] = useState(String(lead.budgetMax || 500000));
  const [parentRequirements, setParentRequirements] = useState(lead.parentRequirements || '');
  const [priority, setPriority] = useState(lead.priority || 'MEDIUM');
  const [notes, setNotes] = useState(lead.notes || '');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!studentName.trim()) {
      onShowToast('Student Name is required.', 'warning');
      return;
    }
    if (!parentPhone.trim()) {
      onShowToast('Primary Parent Mobile is required.', 'warning');
      return;
    }

    setSaving(true);
    try {
      const res = await apiCall(`/leads/${lead.id}`, 'PUT', {
        version: lead.version ?? 1,
        studentName: studentName.trim(),
        studentGender,
        studentDob: studentDob || null,
        academicYear,
        currentGrade,
        applyingForGrade,
        preferredBoard,
        boardingPreference,
        fatherName: fatherName.trim(),
        fatherOccupation: fatherOccupation.trim(),
        motherName: motherName.trim(),
        motherOccupation: motherOccupation.trim(),
        guardianName: guardianName.trim(),
        guardianMobile: guardianMobile.trim(),
        parentPhone: parentPhone.trim(),
        alternateMobile: alternateMobile.trim(),
        whatsappNumber: whatsappNumber.trim() || parentPhone.trim(),
        parentEmail: parentEmail.trim(),
        preferredContactTime,
        city: city.trim(),
        preferredLocation: preferredLocation.trim(),
        annualBudget,
        budgetMax: Number(budgetMax) || 500000,
        parentRequirements: parentRequirements.trim(),
        priority,
        notes: notes.trim(),
      });

      const updatedLead = res?.lead || res?.data?.lead || res?.data || null;
      if (updatedLead && updatedLead.id) {
        // Immediately patch React Query cache so table & modals show the updated phone number with 0ms lag
        queryClient.setQueryData(['leads'], (old: any) => {
          if (!old) return old;
          const patchRow = (row: any) =>
            row?.id === updatedLead.id
              ? {
                  ...row,
                  ...updatedLead,
                  fatherPhone: updatedLead.parentPhone || row.fatherPhone,
                  mobile: updatedLead.parentPhone || row.mobile,
                }
              : row;
          if (Array.isArray(old?.leads)) {
            return { ...old, leads: old.leads.map(patchRow) };
          }
          if (Array.isArray(old?.data?.leads)) {
            return { ...old, data: { ...old.data, leads: old.data.leads.map(patchRow) } };
          }
          if (Array.isArray(old)) {
            return old.map(patchRow);
          }
          return old;
        });
      }

      onShowToast(`Lead for ${studentName} updated successfully!`, 'success');
      onRefresh();
      onClose();
    } catch (err: any) {
      if (err?.message?.includes('register') || err?.message?.includes('Duplicate') || err?.message?.includes('phone number')) {
        onShowToast(err.message, 'danger');
      } else if (err?.status === 409 || err?.statusCode === 409) {
        onShowToast(
          err?.message || 'Optimistic Locking Conflict: This record was modified by another user. Please refresh and retry.',
          'danger'
        );
      } else {
        onShowToast(err?.message || 'Failed to update lead.', 'danger');
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-overlay" style={{ zIndex }} onClick={onClose}>
      <div
        className="modal-content"
        style={{
          maxWidth: '880px',
          width: '96%',
          maxHeight: '92vh',
          display: 'flex',
          flexDirection: 'column',
          borderRadius: '12px',
          boxShadow: '0 20px 40px rgba(0,0,0,0.2)',
          background: '#FFFFFF',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          style={{
            backgroundColor: '#123B70',
            color: '#FFFFFF',
            padding: '16px 20px',
            borderTopLeftRadius: '12px',
            borderTopRightRadius: '12px',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
          }}
        >
          <div>
            <h3 style={{ margin: 0, fontSize: '17px', fontWeight: 700, color: '#FFFFFF', display: 'flex', alignItems: 'center', gap: '8px' }}>
              <CrmIcon name="edit" size={18} /> Edit Student &amp; Parent Lead
            </h3>
            <span style={{ fontSize: '12px', color: '#CBD5E1' }}>
              Lead ID: <strong>{lead.leadNumber || lead.id?.slice(0, 8)}</strong> &bull; Version: v{lead.version ?? 1}
            </span>
          </div>
          <button
            className="btn btn-sm btn-outline"
            style={{ color: '#FFFFFF', borderColor: 'rgba(255,255,255,0.3)', background: 'transparent' }}
            onClick={onClose}
          >
            <CrmIcon name="x" size={16} />
          </button>
        </div>

        {/* Tab Bar */}
        <div
          style={{
            display: 'flex',
            borderBottom: '1px solid #E2E8F0',
            background: '#F8FAFC',
            padding: '0 16px',
            gap: '8px',
          }}
        >
          <button
            type="button"
            className={`btn btn-sm ${activeTab === 'student' ? 'btn-primary' : 'btn-outline'}`}
            style={{ borderRadius: '6px 6px 0 0', margin: '8px 0 0 0' }}
            onClick={() => setActiveTab('student')}
          >
            <CrmIcon name="user" size={14} /> Student &amp; Academic
          </button>
          <button
            type="button"
            className={`btn btn-sm ${activeTab === 'family' ? 'btn-primary' : 'btn-outline'}`}
            style={{ borderRadius: '6px 6px 0 0', margin: '8px 0 0 0' }}
            onClick={() => setActiveTab('family')}
          >
            <CrmIcon name="phone" size={14} /> Family &amp; Contacts
          </button>
          <button
            type="button"
            className={`btn btn-sm ${activeTab === 'academic' ? 'btn-primary' : 'btn-outline'}`}
            style={{ borderRadius: '6px 6px 0 0', margin: '8px 0 0 0' }}
            onClick={() => setActiveTab('academic')}
          >
            <CrmIcon name="map-pin" size={14} /> City, Budget &amp; Notes
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', flex: 1, overflow: 'hidden' }}>
          <div
            className="modal-body"
            style={{
              padding: '20px',
              overflowY: 'auto',
              flex: 1,
              display: 'flex',
              flexDirection: 'column',
              gap: '16px',
            }}
          >
            {activeTab === 'student' && (
              <div style={{ display: 'flex', flexDirection: 'column' }}>
                <div className="crm-horizontal-form-row">
                  <label className="crm-horizontal-form-label">Student Full Name <span style={{ color: '#DC2626' }}>*</span></label>
                  <input
                    type="text"
                    className="form-control"
                    required
                    value={studentName}
                    onChange={(e) => setStudentName(e.target.value)}
                    placeholder="e.g. Aryan Kumar"
                  />
                </div>
                <div className="crm-horizontal-form-row">
                  <label className="crm-horizontal-form-label">Gender</label>
                  <select
                    className="form-control"
                    value={studentGender}
                    onChange={(e) => setStudentGender(e.target.value)}
                  >
                    <option value="male">Male (Boy)</option>
                    <option value="female">Female (Girl)</option>
                    <option value="other">Other</option>
                  </select>
                </div>
                <div className="crm-horizontal-form-row">
                  <label className="crm-horizontal-form-label">Date of Birth (DOB)</label>
                  <input
                    type="date"
                    className="form-control"
                    value={studentDob}
                    onChange={(e) => setStudentDob(e.target.value)}
                  />
                </div>
                <div className="crm-horizontal-form-row">
                  <label className="crm-horizontal-form-label">Academic Session / Year</label>
                  <select
                    className="form-control"
                    value={academicYear}
                    onChange={(e) => setAcademicYear(e.target.value)}
                  >
                    <option value="2026-27">2026-27 (Upcoming)</option>
                    <option value="2025-26">2025-26 (Current)</option>
                    <option value="2027-28">2027-28</option>
                  </select>
                </div>
                <div className="crm-horizontal-form-row">
                  <label className="crm-horizontal-form-label">Current Grade / Class</label>
                  <input
                    type="text"
                    className="form-control"
                    value={currentGrade}
                    onChange={(e) => setCurrentGrade(e.target.value)}
                    placeholder="e.g. Class 5"
                  />
                </div>
                <div className="crm-horizontal-form-row">
                  <label className="crm-horizontal-form-label">Applying For Grade / Class</label>
                  <input
                    type="text"
                    className="form-control"
                    value={applyingForGrade}
                    onChange={(e) => setApplyingForGrade(e.target.value)}
                    placeholder="e.g. Class 6"
                  />
                </div>
                <div className="crm-horizontal-form-row">
                  <label className="crm-horizontal-form-label">Preferred Boards</label>
                  <div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                      {BOARD_OPTIONS.map((brd) => {
                        const active = selectedBoards.some((b) => b.toLowerCase() === brd.toLowerCase());
                        return (
                          <button
                            key={brd}
                            type="button"
                            onClick={() => handleToggleBoard(brd)}
                            style={{
                              padding: '6px 12px',
                              borderRadius: '999px',
                              fontSize: '12px',
                              fontWeight: 700,
                              cursor: 'pointer',
                              border: active ? '1.5px solid #1D4ED8' : '1px solid #CBD5E1',
                              background: active ? '#EFF6FF' : '#FFFFFF',
                              color: active ? '#1D4ED8' : '#475569',
                            }}
                          >
                            {active ? '✓ ' : '+ '}{brd}
                          </button>
                        );
                      })}
                    </div>
                    <div style={{ fontSize: '11px', color: '#64748B', marginTop: '4px' }}>
                      Selected: <strong>{preferredBoard}</strong>
                    </div>
                  </div>
                </div>
                <div className="crm-horizontal-form-row">
                  <label className="crm-horizontal-form-label">School Type Preference</label>
                  <select
                    className="form-control"
                    value={boardingPreference}
                    onChange={(e) => setBoardingPreference(e.target.value)}
                  >
                    <option value="boarding">Full Boarding (Residential)</option>
                    <option value="day_boarding">Day Boarding</option>
                    <option value="day_school">Day School</option>
                  </select>
                </div>
              </div>
            )}

            {activeTab === 'family' && (
              <div style={{ display: 'flex', flexDirection: 'column' }}>
                <div className="crm-horizontal-form-row">
                  <label className="crm-horizontal-form-label">Father&apos;s Name</label>
                  <input
                    type="text"
                    className="form-control"
                    value={fatherName}
                    onChange={(e) => setFatherName(e.target.value)}
                    placeholder="e.g. Suresh Kumar"
                  />
                </div>
                <div className="crm-horizontal-form-row">
                  <label className="crm-horizontal-form-label">Father&apos;s Occupation</label>
                  <input
                    type="text"
                    className="form-control"
                    value={fatherOccupation}
                    onChange={(e) => setFatherOccupation(e.target.value)}
                    placeholder="e.g. Business / Doctor / Govt"
                  />
                </div>
                <div className="crm-horizontal-form-row">
                  <label className="crm-horizontal-form-label">Mother&apos;s Name</label>
                  <input
                    type="text"
                    className="form-control"
                    value={motherName}
                    onChange={(e) => setMotherName(e.target.value)}
                    placeholder="e.g. Sunita Devi"
                  />
                </div>
                <div className="crm-horizontal-form-row">
                  <label className="crm-horizontal-form-label">Mother&apos;s Occupation</label>
                  <input
                    type="text"
                    className="form-control"
                    value={motherOccupation}
                    onChange={(e) => setMotherOccupation(e.target.value)}
                    placeholder="e.g. Housewife / Teacher / Professional"
                  />
                </div>
                <div className="crm-horizontal-form-row">
                  <label className="crm-horizontal-form-label">Guardian Name (Optional)</label>
                  <input
                    type="text"
                    className="form-control"
                    value={guardianName}
                    onChange={(e) => setGuardianName(e.target.value)}
                    placeholder="e.g. Rajesh (Uncle)"
                  />
                </div>
                <div className="crm-horizontal-form-row">
                  <label className="crm-horizontal-form-label">Guardian Mobile (Optional)</label>
                  <input
                    type="tel"
                    className="form-control"
                    value={guardianMobile}
                    onChange={(e) => setGuardianMobile(e.target.value)}
                    placeholder="+919876543255"
                  />
                </div>
                <div className="crm-horizontal-form-row">
                  <label className="crm-horizontal-form-label">Primary Mobile <span style={{ color: '#DC2626' }}>*</span></label>
                  <input
                    type="tel"
                    className="form-control"
                    required
                    value={parentPhone}
                    onChange={(e) => {
                      const nextVal = e.target.value;
                      if (!whatsappNumber || whatsappNumber === parentPhone) {
                        setWhatsappNumber(nextVal);
                      }
                      if (guardianMobile && guardianMobile === parentPhone) {
                        setGuardianMobile(nextVal);
                      }
                      setParentPhone(nextVal);
                    }}
                    placeholder="+919876543210"
                  />
                </div>
                <div className="crm-horizontal-form-row">
                  <label className="crm-horizontal-form-label">Alternate Mobile</label>
                  <input
                    type="tel"
                    className="form-control"
                    value={alternateMobile}
                    onChange={(e) => setAlternateMobile(e.target.value)}
                    placeholder="+919876543211"
                  />
                </div>
                <div className="crm-horizontal-form-row">
                  <label className="crm-horizontal-form-label">WhatsApp Number</label>
                  <input
                    type="tel"
                    className="form-control"
                    value={whatsappNumber}
                    onChange={(e) => setWhatsappNumber(e.target.value)}
                    placeholder="+919876543210"
                  />
                </div>
                <div className="crm-horizontal-form-row">
                  <label className="crm-horizontal-form-label">Parent Email Address</label>
                  <input
                    type="email"
                    className="form-control"
                    value={parentEmail}
                    onChange={(e) => setParentEmail(e.target.value)}
                    placeholder="parent@example.com"
                  />
                </div>
              </div>
            )}

            {activeTab === 'academic' && (
              <div style={{ display: 'flex', flexDirection: 'column' }}>
                <div className="crm-horizontal-form-row">
                  <label className="crm-horizontal-form-label">Resident City</label>
                  <input
                    type="text"
                    className="form-control"
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    placeholder="e.g. Delhi / Mumbai / Lucknow"
                  />
                </div>
                <div className="crm-horizontal-form-row">
                  <label className="crm-horizontal-form-label">Preferred School City / Location</label>
                  <input
                    type="text"
                    className="form-control"
                    value={preferredLocation}
                    onChange={(e) => setPreferredLocation(e.target.value)}
                    placeholder="e.g. Dehradun, Mussoorie (Uttarakhand)"
                  />
                </div>

                {/* Multi-State & Multi-City Selector */}
                <div
                  style={{
                    gridColumn: '1 / -1',
                    background: '#F8FAFC',
                    border: '1px solid #CBD5E1',
                    borderRadius: '10px',
                    padding: '12px 14px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '10px',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <label className="form-label" style={{ margin: 0, fontWeight: 700, fontSize: '12px', color: '#0F172A' }}>
                      Add Multiple Preferred States &amp; Cities (Auto-selects all cities of each added state)
                    </label>
                    {selectedStates.length > 0 && (
                      <span style={{ fontSize: '11px', fontWeight: 700, color: '#1D4ED8', background: '#DBEAFE', padding: '2px 8px', borderRadius: '999px' }}>
                        {selectedStates.length} {selectedStates.length === 1 ? 'State' : 'States'} &bull; {selectedCities.length} Cities Selected
                      </span>
                    )}
                  </div>

                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
                    <div style={{ flex: '1 1 220px', minWidth: '180px', position: 'relative' }}>
                      <button
                        type="button"
                        className="form-control"
                        disabled={loadingLocations}
                        onClick={() => setStateDropdownOpen((prev) => !prev)}
                        style={{
                          width: '100%',
                          textAlign: 'left',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: '8px',
                          fontSize: '12.5px',
                          background: '#FFFFFF',
                          cursor: 'pointer',
                          boxSizing: 'border-box',
                        }}
                      >
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: '#334155', fontWeight: 600 }}>
                          {loadingLocations ? 'Loading states...' : '+ Add State (e.g. Maharashtra, Uttar Pradesh...)'}
                        </span>
                        <span style={{ flexShrink: 0, color: '#64748B', fontSize: '11px' }}>
                          {stateDropdownOpen ? '▲' : '▼'}
                        </span>
                      </button>
                    </div>
                    {availableCitiesForSelectedStates.length > 0 && (
                      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="btn btn-sm btn-outline"
                          style={{ fontSize: '11.5px', background: '#FFFFFF' }}
                          onClick={() => {
                            setSelectedCities(availableCitiesForSelectedStates);
                            syncPreferredLocation(selectedStates, availableCitiesForSelectedStates);
                          }}
                        >
                          Select All Cities ({availableCitiesForSelectedStates.length})
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-outline"
                          style={{ fontSize: '11.5px', background: '#FFFFFF', color: '#DC2626', borderColor: '#FECACA' }}
                          onClick={() => {
                            setSelectedCities([]);
                            syncPreferredLocation(selectedStates, []);
                          }}
                        >
                          Clear Cities
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Contained State Picker Dropdown (stays strictly inside the modal) */}
                  {stateDropdownOpen && (
                    <div
                      style={{
                        width: '100%',
                        boxSizing: 'border-box',
                        background: '#FFFFFF',
                        border: '1px solid #CBD5E1',
                        borderRadius: '8px',
                        boxShadow: '0 6px 18px rgba(15, 23, 42, 0.08)',
                        overflow: 'hidden',
                      }}
                    >
                      <div style={{ padding: '7px 8px', borderBottom: '1px solid #E2E8F0', background: '#F8FAFC' }}>
                        <input
                          type="text"
                          className="form-control form-control-sm"
                          placeholder="Search state name (e.g. Maharashtra, Uttar Pradesh)..."
                          value={stateSearch}
                          onChange={(e) => setStateSearch(e.target.value)}
                          autoFocus
                          style={{ width: '100%', boxSizing: 'border-box', fontSize: '12px' }}
                        />
                      </div>
                      <div style={{ maxHeight: '175px', overflowY: 'auto', WebkitOverflowScrolling: 'touch' }}>
                        {allStateNames
                          .filter(
                            (st) =>
                              !selectedStates.some((s) => s.toLowerCase() === st.toLowerCase()) &&
                              (!stateSearch.trim() || st.toLowerCase().includes(stateSearch.trim().toLowerCase()))
                          )
                          .map((st) => (
                            <button
                              key={st}
                              type="button"
                              onClick={() => {
                                handleAddState(st);
                                setStateSearch('');
                                setStateDropdownOpen(false);
                              }}
                              style={{
                                width: '100%',
                                textAlign: 'left',
                                padding: '7px 10px',
                                border: 'none',
                                borderBottom: '1px solid #F1F5F9',
                                background: '#FFFFFF',
                                cursor: 'pointer',
                                display: 'flex',
                                justifyContent: 'space-between',
                                alignItems: 'center',
                                fontSize: '12px',
                                color: '#0F172A',
                                fontWeight: 600,
                              }}
                            >
                              <span>{st}</span>
                              <span style={{ fontSize: '11px', color: '#64748B', fontWeight: 500 }}>
                                {(stateCitiesMap[st] || []).length} cities &nbsp;+ Add
                              </span>
                            </button>
                          ))}
                      </div>
                    </div>
                  )}

                  {/* Selected State Chips */}
                  {selectedStates.length > 0 && (
                    <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                      {selectedStates.map((st) => (
                        <span
                          key={st}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '6px',
                            padding: '4px 10px',
                            borderRadius: '999px',
                            background: '#1D4ED8',
                            color: '#FFFFFF',
                            fontSize: '11.5px',
                            fontWeight: 700,
                          }}
                        >
                          <span>{st}</span>
                          <button
                            type="button"
                            onClick={() => handleRemoveState(st)}
                            title={`Remove ${st}`}
                            style={{
                              background: 'rgba(255,255,255,0.22)',
                              color: '#FFFFFF',
                              border: 'none',
                              borderRadius: '50%',
                              width: '16px',
                              height: '16px',
                              fontSize: '11px',
                              fontWeight: 800,
                              cursor: 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              padding: 0,
                              lineHeight: 1,
                            }}
                          >
                            ×
                          </button>
                        </span>
                      ))}
                    </div>
                  )}

                  {/* Multi-City Checkboxes for Selected States */}
                  {availableCitiesForSelectedStates.length > 0 && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                      {availableCitiesForSelectedStates.length > 12 && (
                        <input
                          type="text"
                          className="form-control form-control-sm"
                          placeholder="Filter cities..."
                          value={citySearch}
                          onChange={(e) => setCitySearch(e.target.value)}
                          style={{ fontSize: '12px', background: '#FFFFFF' }}
                        />
                      )}
                      <div
                        style={{
                          maxHeight: '140px',
                          overflowY: 'auto',
                          display: 'flex',
                          flexWrap: 'wrap',
                          gap: '6px',
                          padding: '6px',
                          background: '#FFFFFF',
                          border: '1px solid #E2E8F0',
                          borderRadius: '8px',
                        }}
                      >
                        {availableCitiesForSelectedStates
                          .filter((ct) => !citySearch.trim() || ct.toLowerCase().includes(citySearch.trim().toLowerCase()))
                          .map((ct) => {
                            const isChecked = selectedCities.some((c) => c.toLowerCase() === ct.toLowerCase());
                            return (
                              <button
                                key={ct}
                                type="button"
                                onClick={() => handleToggleCity(ct)}
                                style={{
                                  padding: '3px 9px',
                                  borderRadius: '999px',
                                  fontSize: '11px',
                                  fontWeight: 700,
                                  cursor: 'pointer',
                                  border: isChecked ? '1px solid #2563EB' : '1px solid #CBD5E1',
                                  background: isChecked ? '#EFF6FF' : '#F8FAFC',
                                  color: isChecked ? '#1D4ED8' : '#475569',
                                }}
                              >
                                {isChecked ? '✓ ' : '+ '}{ct}
                              </button>
                            );
                          })}
                      </div>
                    </div>
                  )}
                </div>
                <div className="crm-horizontal-form-row">
                  <label className="crm-horizontal-form-label">Annual Fees / Budget (₹) <span style={{ color: '#DC2626' }}>*</span></label>
                  <select
                    className="form-control"
                    value={annualBudget}
                    onChange={(e) => {
                      const val = e.target.value;
                      setAnnualBudget(val);
                      const presetMap: Record<string, number> = {
                        'Under ₹1L': 100000,
                        '₹1L – ₹2L': 200000,
                        '₹2L – ₹3L': 300000,
                        '₹3L – ₹4L': 400000,
                        '₹4L – ₹5L': 500000,
                        '₹5L – ₹6L': 600000,
                        '₹6L – ₹7L': 700000,
                        '₹7L – ₹8L': 800000,
                        '₹8L – ₹10L': 1000000,
                        '₹10L – ₹12L': 1200000,
                        '₹12L – ₹15L': 1500000,
                        '₹15L – ₹20L': 2000000,
                        'Above ₹20L': 2500000,
                      };
                      if (presetMap[val]) {
                        setBudgetMax(String(presetMap[val]));
                      }
                    }}
                  >
                    {[
                      'Under ₹1L',
                      '₹1L – ₹2L',
                      '₹2L – ₹3L',
                      '₹3L – ₹4L',
                      '₹4L – ₹5L',
                      '₹5L – ₹6L',
                      '₹6L – ₹7L',
                      '₹7L – ₹8L',
                      '₹8L – ₹10L',
                      '₹10L – ₹12L',
                      '₹12L – ₹15L',
                      '₹15L – ₹20L',
                      'Above ₹20L',
                    ].map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                    {![
                      'Under ₹1L',
                      '₹1L – ₹2L',
                      '₹2L – ₹3L',
                      '₹3L – ₹4L',
                      '₹4L – ₹5L',
                      '₹5L – ₹6L',
                      '₹6L – ₹7L',
                      '₹7L – ₹8L',
                      '₹8L – ₹10L',
                      '₹10L – ₹12L',
                      '₹12L – ₹15L',
                      '₹15L – ₹20L',
                      'Above ₹20L',
                    ].includes(annualBudget) && (
                      <option value={annualBudget}>{annualBudget}</option>
                    )}
                  </select>
                </div>
                <div className="crm-horizontal-form-row">
                  <label className="crm-horizontal-form-label">Max Budget Cap (₹)</label>
                  <input
                    type="number"
                    className="form-control"
                    value={budgetMax}
                    onChange={(e) => setBudgetMax(e.target.value)}
                    placeholder="1200000"
                  />
                </div>
                <div className="crm-horizontal-form-row">
                  <label className="crm-horizontal-form-label">Lead Priority</label>
                  <select
                    className="form-control"
                    value={priority}
                    onChange={(e) => setPriority(e.target.value)}
                  >
                    <option value="LOW">Low</option>
                    <option value="MEDIUM">Medium</option>
                    <option value="HIGH">High</option>
                    <option value="URGENT">Urgent (Hot Lead)</option>
                  </select>
                </div>
                <div className="crm-horizontal-form-row">
                  <label className="crm-horizontal-form-label">Preferred Calling Time</label>
                  <div>
                    <select
                      className="form-control"
                      value={
                        ['morning', 'afternoon', 'evening', 'anytime'].includes(preferredContactTime)
                          ? preferredContactTime
                          : 'custom'
                      }
                      onChange={(e) => {
                        const val = e.target.value;
                        if (val === 'custom') {
                          setPreferredContactTime('');
                        } else {
                          setPreferredContactTime(val);
                        }
                      }}
                    >
                      <option value="morning">Morning (9 AM - 12 PM)</option>
                      <option value="afternoon">Afternoon (12 PM - 4 PM)</option>
                      <option value="evening">Evening (4 PM - 8 PM)</option>
                      <option value="anytime">Anytime</option>
                      <option value="custom">Custom Date &amp; Time (Manual)</option>
                    </select>
                    {!['morning', 'afternoon', 'evening', 'anytime'].includes(preferredContactTime) && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', marginTop: '8px' }}>
                        <input
                          type="datetime-local"
                          className="form-control"
                          onChange={(e) => {
                            if (e.target.value) {
                              const formatted = new Date(e.target.value).toLocaleString('en-IN', {
                                day: '2-digit',
                                month: 'short',
                                year: 'numeric',
                                hour: '2-digit',
                                minute: '2-digit',
                                hour12: true,
                              });
                              setPreferredContactTime(formatted);
                            }
                          }}
                        />
                        <input
                          type="text"
                          className="form-control"
                          placeholder="Or type date & time manually (e.g. 25 Nov, 4:30 PM)"
                          value={preferredContactTime}
                          onChange={(e) => setPreferredContactTime(e.target.value)}
                        />
                      </div>
                    )}
                  </div>
                </div>
                <div className="crm-horizontal-form-row">
                  <label className="crm-horizontal-form-label">Parent Requirements &amp; Special Needs</label>
                  <textarea
                    className="form-control"
                    rows={3}
                    value={parentRequirements}
                    onChange={(e) => setParentRequirements(e.target.value)}
                    placeholder="Parent wants single-occupancy hostel, swimming facility, vegetarian food..."
                  />
                </div>
                <div className="crm-horizontal-form-row">
                  <label className="crm-horizontal-form-label">Reminder / Internal Notes</label>
                  <textarea
                    className="form-control"
                    rows={2}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Add follow-up reminder or internal notes..."
                  />
                </div>
              </div>
            )}
          </div>

          {/* Footer */}
          <div
            className="modal-footer"
            style={{
              padding: '14px 20px',
              borderTop: '1px solid #E2E8F0',
              background: '#F8FAFC',
              display: 'flex',
              justifyContent: 'flex-end',
              gap: '10px',
            }}
          >
            <button type="button" className="btn btn-outline" onClick={onClose} disabled={saving}>
              Cancel
            </button>
            <button
              type="submit"
              className="btn btn-primary"
              style={{ background: '#123B70', borderColor: '#123B70', display: 'flex', alignItems: 'center', gap: '6px' }}
              disabled={saving}
            >
              <CrmIcon name="check" size={16} /> {saving ? 'Saving...' : 'Save Changes'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
