import React, { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import CrmIcon from '../../components/CrmIcon';
import BudgetDropdown from '../../components/BudgetDropdown';
import { apiCall } from '../../lib/api';
import { DEFAULT_FEE_RANGES, parseCustomBudgetInput } from '../../lib/formOptionsStore';

interface EditLeadModalProps {
  lead: any;
  zIndex?: number;
  inline?: boolean;
  focusBoard?: boolean;
  onClose: () => void;
  onRefresh: () => void;
  onShowToast: (msg: string, type?: 'success' | 'danger' | 'warning') => void;
}

const BOARD_OPTIONS = ['CBSE', 'ICSE', 'IB', 'Cambridge / IGCSE', 'State Board'];
const BUDGET_OPTIONS = DEFAULT_FEE_RANGES;
const BUDGET_MAP: Record<string, number> = {
  '₹50,000 – ₹1L': 100000,
  ...Object.fromEntries(
    Array.from({ length: 40 }, (_, i) => {
      const start = 1 + i * 0.5;
      const end = start + 0.5;
      const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
      return [`₹${fmt(start)}L – ₹${fmt(end)}L`, Math.round(end * 100000)];
    }),
  ),
  'Above ₹21L': 2500000,
};
const CLASS_OPTIONS = [
  'Nursery', 'LKG', 'UKG',
  'Class 1', 'Class 2', 'Class 3', 'Class 4', 'Class 5', 'Class 6',
  'Class 7', 'Class 8', 'Class 9', 'Class 10', 'Class 11', 'Class 12',
];
const SOURCE_OPTIONS = ['Call', 'WhatsApp', 'Website', 'Walk-in', 'Referral', 'Facebook / Instagram', 'Google Ads', 'School Fair', 'Other'];

export default function EditLeadModal({
  lead,
  zIndex = 2100,
  inline = false,
  focusBoard = false,
  onClose,
  onRefresh,
  onShowToast,
}: EditLeadModalProps) {
  const queryClient = useQueryClient();
  const [saving, setSaving] = useState(false);
  const boardSectionRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (focusBoard && boardSectionRef.current) {
      setTimeout(() => {
        boardSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 120);
    }
  }, [focusBoard]);

  // Exact fields from CreateLeadModal (Lead Form) — zero extra fields
  const [studentName, setStudentName] = useState(lead.studentName || '');
  const [academicYear, setAcademicYear] = useState(lead.academicYear || lead.admissionSession || '2026-27');
  const [applyingForGrade, setApplyingForGrade] = useState(() => {
    const raw = String(lead.applyingForGrade || lead.admissionClass || '').trim();
    if (raw && raw.toUpperCase() !== 'TBD') return raw;
    return lead.classGrade ? `Class ${lead.classGrade}` : '';
  });
  const [fatherName, setFatherName] = useState(lead.fatherName || lead.parentName || '');
  const [fatherOccupation, setFatherOccupation] = useState(lead.fatherOccupation || '');
  const [motherName, setMotherName] = useState(lead.motherName || lead.remarksJson?.motherName || '');
  const [motherOccupation, setMotherOccupation] = useState(lead.motherOccupation || '');
  const [guardianMobile, setGuardianMobile] = useState(lead.guardianMobile || '');
  const [parentPhone, setParentPhone] = useState(lead.parentPhone || lead.fatherPhone || lead.mobile || '');
  const [alternateMobile, setAlternateMobile] = useState(lead.alternateMobile || '');
  const [whatsappNumber, setWhatsappNumber] = useState(lead.whatsappNumber || lead.parentPhone || lead.mobile || '');
  const [parentEmail, setParentEmail] = useState(lead.parentEmail || lead.email || lead.remarksJson?.parentEmail || '');
  const [preferredContactTime, setPreferredContactTime] = useState(lead.preferredContactTime || 'morning');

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

  const [preferredBoard, setPreferredBoard] = useState(lead.preferredBoard || lead.board || 'CBSE');
  const [selectedBoards, setSelectedBoards] = useState<string[]>(() => {
    const raw = String(lead.preferredBoard || lead.board || 'CBSE').trim();
    const parts = raw.split(/[,/&]/).map((b) => b.trim()).filter(Boolean);
    return parts.length > 0 ? parts : ['CBSE'];
  });
  const [boardingPreference, setBoardingPreference] = useState(lead.boardingPreference || 'boarding');
  const initialAnnualBudget =
    lead.annualBudget || (lead.budgetMax ? `₹${(lead.budgetMax / 100000).toFixed(1)} Lakhs` : '₹3L – ₹4L');
  const isInitialPresetBudget = BUDGET_OPTIONS.includes(initialAnnualBudget);
  const parseInitialLakhsRange = (rawStr: string, minVal?: any, maxVal?: any): { min: string; max: string } => {
    const clean = String(rawStr || '').replace(/,/g, '');
    const mRange = clean.match(/(\d+(?:\.\d+)?)\s*(?:l|lac|lakh|lakhs)?\s*(?:-|to|–|—)\s*₹?\s*(\d+(?:\.\d+)?)/i);
    if (mRange) {
      const n1 = parseFloat(mRange[1]);
      const n2 = parseFloat(mRange[2]);
      return {
        min: String(n1 >= 1000 ? Number((n1 / 100000).toFixed(2)) : n1),
        max: String(n2 >= 1000 ? Number((n2 / 100000).toFixed(2)) : n2),
      };
    }
    const minNum = Number(minVal);
    const maxNum = Number(maxVal);
    if (Number.isFinite(minNum) && minNum > 0 && Number.isFinite(maxNum) && maxNum > 0 && minNum !== maxNum) {
      return {
        min: String(Number((minNum / 100000).toFixed(2))),
        max: String(Number((maxNum / 100000).toFixed(2))),
      };
    }
    const single = clean.match(/(\d+(?:\.\d+)?)/);
    if (single) {
      const n = parseFloat(single[1]);
      const l = n >= 1000 ? Number((n / 100000).toFixed(2)) : n;
      return { min: '', max: String(l) };
    }
    return { min: '', max: '' };
  };
  const initCustomRange = parseInitialLakhsRange(initialAnnualBudget, lead.budgetMin, lead.budgetMax);
  const [annualBudget, setAnnualBudget] = useState(
    isInitialPresetBudget ? initialAnnualBudget : '__CUSTOM__'
  );
  const [customBudgetLabel, setCustomBudgetLabel] = useState(
    isInitialPresetBudget ? '' : initialAnnualBudget
  );
  const [customBudgetMinLakhs, setCustomBudgetMinLakhs] = useState(
    isInitialPresetBudget ? '' : (lead.budgetMin ? String(lead.budgetMin) : initCustomRange.min)
  );
  const [customBudgetMaxLakhs, setCustomBudgetMaxLakhs] = useState(
    isInitialPresetBudget ? '' : (lead.budgetMax ? String(lead.budgetMax) : initCustomRange.max)
  );
  const [budgetMin, setBudgetMin] = useState(Number(lead.budgetMin || 0));
  const [budgetMax, setBudgetMax] = useState(Number(lead.budgetMax || 500000));
  const [studentGender, setStudentGender] = useState(lead.studentGender || 'male');
  const [schoolGenderPref, setSchoolGenderPref] = useState(lead.remarksJson?.schoolGenderPref || 'co_ed');
  const [previousClassPercentage, setPreviousClassPercentage] = useState(
    lead.previousClassPercentage != null ? String(lead.previousClassPercentage) : ''
  );
  const [leadSource, setLeadSource] = useState(lead.leadSource || lead.source || 'Call');
  const [sourceDetail, setSourceDetail] = useState(lead.sourceDetail || '');
  const [notes, setNotes] = useState(lead.notes || lead.parentRequirements || '');

  useEffect(() => {
    setParentPhone(lead.parentPhone || lead.fatherPhone || lead.mobile || '');
    setAlternateMobile(lead.alternateMobile || '');
    setWhatsappNumber(lead.whatsappNumber || lead.parentPhone || lead.mobile || '');
    setGuardianMobile(lead.guardianMobile || '');
    setParentEmail(lead.parentEmail || lead.email || lead.remarksJson?.parentEmail || '');
  }, [lead.id, lead.version]);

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

  const availableCitiesForSelectedStates = Array.from(
    new Set(selectedStates.flatMap((st) => stateCitiesMap[st] || []))
  ).sort((a, b) => a.localeCompare(b));
  const allStateNames = Object.keys(stateCitiesMap);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!studentName.trim()) {
      onShowToast('Student Name is required.', 'warning');
      return;
    }
    if (!parentPhone.trim()) {
      onShowToast('Primary Mobile is required.', 'warning');
      return;
    }

    setSaving(true);
    try {
      let finalAnnualBudget = annualBudget;
      let finalBudgetMin = Number(budgetMin) || 0;
      let finalBudgetMax = Number(budgetMax) || 500000;
      if (annualBudget === '__CUSTOM__') {
        const parsed = parseCustomBudgetInput(customBudgetMinLakhs, customBudgetMaxLakhs);
        if (!parsed.valid) {
          onShowToast('Please enter Min or Max custom budget (e.g. 2.4 or 240000 to 5).', 'warning');
          setSaving(false);
          return;
        }
        finalAnnualBudget = parsed.label;
        finalBudgetMin = parsed.budgetMin;
        finalBudgetMax = parsed.budgetMax;
      }

      const res = await apiCall(`/leads/${lead.id}`, 'PUT', {
        version: lead.version ?? 1,
        studentName: studentName.trim(),
        academicYear,
        applyingForGrade: applyingForGrade.trim(),
        fatherName: fatherName.trim(),
        fatherOccupation: fatherOccupation.trim(),
        motherName: motherName.trim(),
        motherOccupation: motherOccupation.trim(),
        guardianMobile: guardianMobile.trim(),
        parentPhone: parentPhone.trim(),
        alternateMobile: alternateMobile.trim(),
        whatsappNumber: whatsappNumber.trim() || parentPhone.trim(),
        parentEmail: parentEmail.trim(),
        preferredContactTime,
        city: city.trim(),
        preferredLocation: preferredLocation.trim(),
        preferredBoard,
        boardingPreference,
        annualBudget: finalAnnualBudget,
        budgetMin: finalBudgetMin || undefined,
        budgetMax: finalBudgetMax,
        studentGender,
        previousClassPercentage: previousClassPercentage.trim() || null,
        leadSource,
        sourceDetail: sourceDetail.trim(),
        notes: notes.trim(),
        remarksJson: {
          ...(lead.remarksJson || {}),
          state: selectedStates.join(', ') || lead.remarksJson?.state || '',
          schoolGenderPref,
          motherName: motherName.trim(),
          parentEmail: parentEmail.trim(),
        },
      });

      const updatedLead = res?.lead || res?.data?.lead || res?.data || null;
      if (updatedLead && updatedLead.id) {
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
          if (Array.isArray(old?.leads)) return { ...old, leads: old.leads.map(patchRow) };
          if (Array.isArray(old?.data?.leads)) return { ...old, data: { ...old.data, leads: old.data.leads.map(patchRow) } };
          if (Array.isArray(old)) return old.map(patchRow);
          return old;
        });
      }

      onShowToast(`Lead for ${studentName} updated successfully!`, 'success');
      onRefresh();
      if (!inline) onClose();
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

  const formContent = (
    <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', flex: 1, overflow: inline ? 'visible' : 'hidden' }}>
      <div className={inline ? undefined : 'modal-body'} style={{ padding: inline ? '4px 2px' : '16px 24px', overflowY: inline ? 'visible' : 'auto', flex: 1 }}>
            <div className="crm-horizontal-form-row">
              <label className="crm-horizontal-form-label">Student Name <span style={{ color: '#DC2626' }}>*</span></label>
              <input
                type="text"
                className="form-control"
                required
                value={studentName}
                onChange={(e) => setStudentName(e.target.value)}
                placeholder="Student Name"
              />
            </div>

            <div className="crm-horizontal-form-row">
              <label className="crm-horizontal-form-label">Academic Year <span style={{ color: '#DC2626' }}>*</span></label>
              <select
                className="form-control"
                value={academicYear}
                onChange={(e) => setAcademicYear(e.target.value)}
              >
                <option value="2026-27">2026-27</option>
                <option value="2025-26">2025-26</option>
                <option value="2027-28">2027-28</option>
              </select>
            </div>

            <div className="crm-horizontal-form-row">
              <label className="crm-horizontal-form-label">Class / Grade <span style={{ color: '#DC2626' }}>*</span></label>
              <select
                className="form-control"
                value={CLASS_OPTIONS.includes(applyingForGrade) ? applyingForGrade : ''}
                onChange={(e) => setApplyingForGrade(e.target.value)}
              >
                <option value="">Select Class / Grade</option>
                {CLASS_OPTIONS.map((cls) => (
                  <option key={cls} value={cls}>{cls}</option>
                ))}
              </select>
            </div>

            <div className="crm-horizontal-form-row">
              <label className="crm-horizontal-form-label">Father&apos;s Name</label>
              <input
                type="text"
                className="form-control"
                value={fatherName}
                onChange={(e) => setFatherName(e.target.value)}
                placeholder="Father's Name"
              />
            </div>

            <div className="crm-horizontal-form-row">
              <label className="crm-horizontal-form-label">Father&apos;s Occupation</label>
              <input
                type="text"
                className="form-control"
                value={fatherOccupation}
                onChange={(e) => setFatherOccupation(e.target.value)}
                placeholder="Father's Occupation"
              />
            </div>

            <div className="crm-horizontal-form-row">
              <label className="crm-horizontal-form-label">Mother&apos;s Name</label>
              <input
                type="text"
                className="form-control"
                value={motherName}
                onChange={(e) => setMotherName(e.target.value)}
                placeholder="Mother's Name"
              />
            </div>

            <div className="crm-horizontal-form-row">
              <label className="crm-horizontal-form-label">Mother&apos;s Occupation</label>
              <input
                type="text"
                className="form-control"
                value={motherOccupation}
                onChange={(e) => setMotherOccupation(e.target.value)}
                placeholder="Mother's Occupation"
              />
            </div>

            <div className="crm-horizontal-form-row">
              <label className="crm-horizontal-form-label">Guardian Mobile</label>
              <input
                type="tel"
                className="form-control"
                value={guardianMobile}
                onChange={(e) => setGuardianMobile(e.target.value)}
                placeholder="Guardian Mobile"
              />
            </div>

            <div className="crm-horizontal-form-row">
              <label className="crm-horizontal-form-label">Mobile <span style={{ color: '#DC2626' }}>*</span></label>
              <input
                type="tel"
                className="form-control"
                required
                value={parentPhone}
                onChange={(e) => {
                  const nextVal = e.target.value;
                  if (!whatsappNumber || whatsappNumber === parentPhone) setWhatsappNumber(nextVal);
                  setParentPhone(nextVal);
                }}
                placeholder="+919876543210"
              />
            </div>

            <div className="crm-horizontal-form-row">
              <label className="crm-horizontal-form-label">Mobile Alt</label>
              <input
                type="tel"
                className="form-control"
                value={alternateMobile}
                onChange={(e) => setAlternateMobile(e.target.value)}
                placeholder="Alternate Mobile"
              />
            </div>

            <div className="crm-horizontal-form-row">
              <label className="crm-horizontal-form-label">WhatsApp Number</label>
              <input
                type="tel"
                className="form-control"
                value={whatsappNumber}
                onChange={(e) => setWhatsappNumber(e.target.value)}
                placeholder="WhatsApp Number"
              />
            </div>

            <div className="crm-horizontal-form-row">
              <label className="crm-horizontal-form-label">Email</label>
              <input
                type="email"
                className="form-control"
                value={parentEmail}
                onChange={(e) => setParentEmail(e.target.value)}
                placeholder="parent@example.com"
              />
            </div>

            <div className="crm-horizontal-form-row">
              <label className="crm-horizontal-form-label">Preferred Contact Time</label>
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
                    setPreferredContactTime(val === 'custom' ? '' : val);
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
              <label className="crm-horizontal-form-label">Preferred State(s) &amp; Cities</label>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
                  <button
                    type="button"
                    className="form-control"
                    disabled={loadingLocations}
                    onClick={() => setStateDropdownOpen((prev) => !prev)}
                    style={{
                      flex: '1 1 220px',
                      textAlign: 'left',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '8px',
                      fontSize: '12.5px',
                      background: '#FFFFFF',
                      cursor: 'pointer',
                    }}
                  >
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: '#334155', fontWeight: 600 }}>
                      {loadingLocations ? 'Loading states...' : '+ Add State (Auto-selects all cities)'}
                    </span>
                    <span style={{ flexShrink: 0, color: '#64748B', fontSize: '11px' }}>
                      {stateDropdownOpen ? '▲' : '▼'}
                    </span>
                  </button>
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

                {stateDropdownOpen && (
                  <div style={{ width: '100%', background: '#FFFFFF', border: '1px solid #CBD5E1', borderRadius: '8px', overflow: 'hidden' }}>
                    <div style={{ padding: '7px 8px', borderBottom: '1px solid #E2E8F0', background: '#F8FAFC' }}>
                      <input
                        type="text"
                        className="form-control form-control-sm"
                        placeholder="Search state name (e.g. Maharashtra, Uttar Pradesh)..."
                        value={stateSearch}
                        onChange={(e) => setStateSearch(e.target.value)}
                        autoFocus
                        style={{ width: '100%', fontSize: '12px' }}
                      />
                    </div>
                    <div style={{ maxHeight: '165px', overflowY: 'auto' }}>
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
                              fontSize: '12px',
                              color: '#0F172A',
                              fontWeight: 600,
                            }}
                          >
                            <span>{st}</span>
                            <span style={{ fontSize: '11px', color: '#64748B' }}>
                              {(stateCitiesMap[st] || []).length} cities &nbsp;+ Add
                            </span>
                          </button>
                        ))}
                    </div>
                  </div>
                )}

                {selectedStates.length > 0 && (
                  <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                    {selectedStates.map((st) => (
                      <span
                        key={st}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '6px',
                          padding: '3px 10px',
                          borderRadius: '999px',
                          background: '#0097C7',
                          color: '#FFFFFF',
                          fontSize: '11.5px',
                          fontWeight: 700,
                        }}
                      >
                        <span>{st}</span>
                        <button
                          type="button"
                          onClick={() => handleRemoveState(st)}
                          style={{
                            background: 'rgba(255,255,255,0.25)',
                            color: '#FFFFFF',
                            border: 'none',
                            borderRadius: '50%',
                            width: '16px',
                            height: '16px',
                            fontSize: '11px',
                            cursor: 'pointer',
                            padding: 0,
                          }}
                        >
                          ×
                        </button>
                      </span>
                    ))}
                  </div>
                )}

                {availableCitiesForSelectedStates.length > 0 && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                    {availableCitiesForSelectedStates.length > 12 && (
                      <input
                        type="text"
                        className="form-control form-control-sm"
                        placeholder="Filter cities..."
                        value={citySearch}
                        onChange={(e) => setCitySearch(e.target.value)}
                        style={{ fontSize: '12px' }}
                      />
                    )}
                    <div
                      style={{
                        maxHeight: '130px',
                        overflowY: 'auto',
                        display: 'flex',
                        flexWrap: 'wrap',
                        gap: '6px',
                        padding: '6px',
                        background: '#F8FAFC',
                        border: '1px solid #E2E8F0',
                        borderRadius: '6px',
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
                                border: isChecked ? '1px solid #0284C7' : '1px solid #CBD5E1',
                                background: isChecked ? '#E0F2FE' : '#FFFFFF',
                                color: isChecked ? '#0369A1' : '#475569',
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
            </div>

            <div className="crm-horizontal-form-row">
              <label className="crm-horizontal-form-label">City Resident (Home City)</label>
              <input
                type="text"
                className="form-control"
                value={city}
                onChange={(e) => setCity(e.target.value)}
                placeholder="e.g. Mumbai / Delhi / Lucknow"
              />
            </div>

            <div
              ref={boardSectionRef}
              className="crm-horizontal-form-row"
              style={
                focusBoard
                  ? {
                      backgroundColor: '#FFFBEB',
                      border: '1.5px solid #F59E0B',
                      borderRadius: '10px',
                      padding: '12px',
                      margin: '6px -6px',
                    }
                  : undefined
              }
            >
              <label className="crm-horizontal-form-label">Board <span style={{ color: '#DC2626' }}>*</span></label>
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
                          padding: '5px 12px',
                          borderRadius: '999px',
                          fontSize: '12px',
                          fontWeight: 700,
                          cursor: 'pointer',
                          border: active ? '1.5px solid #0284C7' : '1px solid #CBD5E1',
                          background: active ? '#E0F2FE' : '#FFFFFF',
                          color: active ? '#0369A1' : '#475569',
                        }}
                      >
                        {active ? '✓ ' : '+ '}{brd}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="crm-horizontal-form-row">
              <label className="crm-horizontal-form-label">School Type <span style={{ color: '#DC2626' }}>*</span></label>
              <div style={{ display: 'flex', gap: '16px', flexWrap: 'wrap', paddingTop: '6px', fontSize: '13px' }}>
                {(
                  [
                    ['boarding', 'Boarding School'],
                    ['day_boarding', 'Day Boarding'],
                    ['day_school', 'Day School'],
                  ] as const
                ).map(([val, lbl]) => (
                  <label key={val} style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', cursor: 'pointer', color: '#334155' }}>
                    <input
                      type="radio"
                      name="editBoardingPreference"
                      value={val}
                      checked={boardingPreference === val}
                      onChange={() => setBoardingPreference(val)}
                    />
                    <span>{lbl}</span>
                  </label>
                ))}
              </div>
            </div>

            <div className="crm-horizontal-form-row">
              <label className="crm-horizontal-form-label">Annual Fees / Budget (₹) <span style={{ color: '#DC2626' }}>*</span></label>
              <div>
                <BudgetDropdown
                  options={BUDGET_OPTIONS}
                  value={annualBudget}
                  customValue="__CUSTOM__"
                  customLabel={customBudgetLabel}
                  customMin={customBudgetMinLakhs}
                  customMax={customBudgetMaxLakhs}
                  onChange={(val) => {
                    setAnnualBudget(val);
                    if (val !== '__CUSTOM__' && BUDGET_MAP[val]) {
                      setCustomBudgetLabel('');
                      setCustomBudgetMinLakhs('');
                      setCustomBudgetMaxLakhs('');
                      setBudgetMax(BUDGET_MAP[val]);
                      const mRange = val.match(/(\d+(?:\.\d+)?)\s*L\s*[–-]\s*₹?(\d+(?:\.\d+)?)\s*L/i);
                      setBudgetMin(mRange ? Math.round(parseFloat(mRange[1]) * 100000) : 0);
                    }
                  }}
                  onApplyCustom={({ label, budgetMin: lo, budgetMax: hi }) => {
                    setAnnualBudget('__CUSTOM__');
                    setCustomBudgetLabel(label);
                    setCustomBudgetMinLakhs(String(lo));
                    setCustomBudgetMaxLakhs(String(hi));
                    setBudgetMin(lo);
                    setBudgetMax(hi);
                  }}
                />
              </div>
            </div>

            <div className="crm-horizontal-form-row">
              <label className="crm-horizontal-form-label">Student Gender</label>
              <div style={{ display: 'flex', gap: '16px', flexWrap: 'wrap', paddingTop: '6px', fontSize: '13px' }}>
                {(
                  [
                    ['male', 'Male (Boy)'],
                    ['female', 'Female (Girl)'],
                    ['other', 'Other'],
                  ] as const
                ).map(([val, lbl]) => (
                  <label key={val} style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', cursor: 'pointer', color: '#334155' }}>
                    <input
                      type="radio"
                      name="editStudentGender"
                      value={val}
                      checked={studentGender === val}
                      onChange={() => setStudentGender(val)}
                    />
                    <span>{lbl}</span>
                  </label>
                ))}
              </div>
            </div>

            <div className="crm-horizontal-form-row">
              <label className="crm-horizontal-form-label">School Gender Preference <span style={{ color: '#DC2626' }}>*</span></label>
              <div style={{ display: 'flex', gap: '16px', flexWrap: 'wrap', paddingTop: '6px', fontSize: '13px' }}>
                {(
                  [
                    ['co_ed', 'Co-ed'],
                    ['boys', 'Boys Only'],
                    ['girls', 'Girls Only'],
                  ] as const
                ).map(([val, lbl]) => (
                  <label key={val} style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', cursor: 'pointer', color: '#334155' }}>
                    <input
                      type="radio"
                      name="editSchoolGenderPref"
                      value={val}
                      checked={schoolGenderPref === val}
                      onChange={() => setSchoolGenderPref(val)}
                    />
                    <span>{lbl}</span>
                  </label>
                ))}
              </div>
            </div>

            <div className="crm-horizontal-form-row">
              <label className="crm-horizontal-form-label">Previous Class %</label>
              <input
                type="number"
                min={0}
                max={100}
                step="0.1"
                className="form-control"
                value={previousClassPercentage}
                onChange={(e) => setPreviousClassPercentage(e.target.value)}
                placeholder="e.g. 85"
              />
            </div>

            <div className="crm-horizontal-form-row">
              <label className="crm-horizontal-form-label">Source <span style={{ color: '#DC2626' }}>*</span></label>
              <select
                className="form-control"
                value={leadSource}
                onChange={(e) => setLeadSource(e.target.value)}
              >
                {SOURCE_OPTIONS.map((src) => (
                  <option key={src} value={src}>{src}</option>
                ))}
                {!SOURCE_OPTIONS.includes(leadSource) && (
                  <option value={leadSource}>{leadSource}</option>
                )}
              </select>
            </div>

            <div className="crm-horizontal-form-row">
              <label className="crm-horizontal-form-label">Source Detail</label>
              <input
                type="text"
                className="form-control"
                value={sourceDetail}
                onChange={(e) => setSourceDetail(e.target.value)}
                placeholder="Referral name / Campaign"
              />
            </div>

            <div className="crm-horizontal-form-row">
              <label className="crm-horizontal-form-label">Initial Remark / Note</label>
              <textarea
                className="form-control"
                rows={3}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Initial Remark / Reminder Note"
              />
            </div>
          </div>

          {/* Footer (Matching Reference Image 3: Submit + Back) */}
          <div
            className={inline ? undefined : 'modal-footer'}
            style={{
              padding: inline ? '14px 0 4px' : '12px 24px',
              borderTop: '1px solid #E2E8F0',
              background: inline ? 'transparent' : '#F8FAFC',
              display: 'flex',
              justifyContent: inline ? 'space-between' : 'flex-start',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: '10px',
            }}
          >
            {inline && (
              <span style={{ fontSize: '12px', color: '#475569' }}>
                DPDP Consent: {lead.dpdpConsent || lead.dpdp_consent ? 'Recorded' : 'Pending'} &bull; Optimistic Lock Version: <strong>v{lead.version || 1}</strong>
              </span>
            )}
            <div style={{ display: 'flex', gap: '10px' }}>
              <button
                type="submit"
                disabled={saving}
                style={{
                  background: '#0097C7',
                  color: '#FFFFFF',
                  border: 'none',
                  borderRadius: '4px',
                  padding: '9px 22px',
                  fontSize: '13.5px',
                  fontWeight: 700,
                  cursor: saving ? 'not-allowed' : 'pointer',
                }}
              >
                {saving ? 'Saving...' : inline ? 'Save Profile' : 'Submit'}
              </button>
              {!inline && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={onClose}
                  style={{
                    background: '#FFFFFF',
                    color: '#334155',
                    border: '1px solid #CBD5E1',
                    borderRadius: '4px',
                    padding: '9px 20px',
                    fontSize: '13.5px',
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  Back
                </button>
              )}
            </div>
          </div>
        </form>
  );

  if (inline) {
    return formContent;
  }

  return (
    <div className="modal-overlay" style={{ zIndex }} onClick={onClose}>
      <div
        className="modal-content"
        style={{
          maxWidth: '900px',
          width: '96%',
          maxHeight: '92vh',
          display: 'flex',
          flexDirection: 'column',
          borderRadius: '10px',
          boxShadow: '0 20px 40px rgba(0,0,0,0.2)',
          background: '#FFFFFF',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Clean Header (Matching Reference Images 2 & 3) */}
        <div
          style={{
            backgroundColor: '#123B70',
            color: '#FFFFFF',
            padding: '14px 20px',
            borderTopLeftRadius: '10px',
            borderTopRightRadius: '10px',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
          }}
        >
          <div>
            <h3 style={{ margin: 0, fontSize: '16.5px', fontWeight: 700, color: '#FFFFFF', display: 'flex', alignItems: 'center', gap: '8px' }}>
              <CrmIcon name="edit" size={17} /> Edit Admission Seeker / Lead
            </h3>
            <span style={{ fontSize: '12px', color: '#CBD5E1' }}>
              Lead ID: <strong>{lead.leadNumber || lead.id?.slice(0, 8)}</strong> &bull; Version: v{lead.version ?? 1}
            </span>
          </div>
          <button
            type="button"
            className="btn btn-sm btn-outline"
            style={{ color: '#FFFFFF', borderColor: 'rgba(255,255,255,0.3)', background: 'transparent' }}
            onClick={onClose}
          >
            <CrmIcon name="x" size={16} />
          </button>
        </div>

        {formContent}
      </div>
    </div>
  );
}
