import React, { useMemo, useState } from 'react';
import CrmIcon from '../../components/CrmIcon';
import { apiCall } from '../../lib/api';
import { formatFeeWithRupee, useLeadFormOptions } from '../../lib/formOptionsStore';
import { ALL_INDIA_STATES, CITY_TO_STATE_MAP } from '../../lib/indiaLocations';
import EditLeadModal from '../leads/EditLeadModal';

function parseLeadBudgetMax(lead: any): number {
  const bMax = Number(lead?.budgetMax || 0);
  if (bMax > 0) return bMax;
  const raw = String(lead?.annualBudget || lead?.budget_range || '').replace(/,/g, '');
  const rangeM = raw.match(/(\d+(?:\.\d+)?)\s*(?:l|lac|lakh|lakhs)?\s*(?:to|-|–|—)\s*(\d+(?:\.\d+)?)\s*(?:l|lac|lakh|lakhs)?/i);
  if (rangeM) {
    const v2 = parseFloat(rangeM[2]);
    return v2 < 1000 ? Math.round(v2 * 100000) : Math.round(v2);
  }
  const singleL = raw.match(/(\d+(?:\.\d+)?)\s*(l|lac|lakh|lakhs)/i);
  if (singleL) return Math.round(parseFloat(singleL[1]) * 100000);
  const pure = raw.match(/\d{4,8}/);
  if (pure) return parseInt(pure[0], 10);
  return 0;
}

function parseLeadLocation(lead: any) {
  const rawPref = String(lead?.preferredLocation || lead?.city_preferred || '').trim();
  const rawState = String(lead?.state || lead?.remarksJson?.state || '').trim();

  let citiesPart = rawPref;
  let parenState = '';
  const m = rawPref.match(/^(.+?)\s*\(([^)]+)\)\s*$/);
  if (m) {
    citiesPart = m[1].trim();
    parenState = m[2].trim();
  }

  // Prefer explicit state inside preferredLocation parentheses (e.g. "Patna, Gaya (Bihar)")
  // so old deleted states in remarksJson.state NEVER come back!
  const stateSource = parenState || rawState;
  const states = Array.from(
    new Set(
      stateSource
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    )
  );
  const lowerStates = new Set(states.map((s) => s.toLowerCase()));
  const cities = Array.from(
    new Set(
      citiesPart
        .split(',')
        .map((c) => c.trim())
        .filter((c) => Boolean(c) && !lowerStates.has(c.toLowerCase()))
    )
  );
  const cityOnlyMode = cities.length > 0 && cities.length <= 3;
  return {
    cities,
    states,
    cityOnlyMode,
    displayLocation: rawPref || rawState || 'Not Specified',
  };
}

function matchesSchoolLoc(school: any, loc: ReturnType<typeof parseLeadLocation>): boolean {
  if (loc.cities.length === 0 && loc.states.length === 0) return true;
  const sCity = String(school?.city || '').toLowerCase().trim();
  const sState = String(school?.state || '').toLowerCase().trim();

  const aliases: Record<string, string[]> = {
    mumbai: ['mumbai', 'navi mumbai', 'thane'],
    bangalore: ['bangalore', 'bengaluru'],
    bengaluru: ['bangalore', 'bengaluru'],
    gurgaon: ['gurgaon', 'gurugram'],
    gurugram: ['gurgaon', 'gurugram'],
    delhi: ['delhi', 'new delhi'],
    'new delhi': ['delhi', 'new delhi'],
    mysore: ['mysore', 'mysuru'],
    mysuru: ['mysore', 'mysuru'],
    ooty: ['ooty', 'udhagamandalam'],
    allahabad: ['allahabad', 'prayagraj'],
    prayagraj: ['allahabad', 'prayagraj'],
  };

  const escapeRe = (str: string) => str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const cityOk = (c: string) => {
    const tc = c.toLowerCase().trim();
    if (!tc) return false;
    const vars = aliases[tc] || [tc];
    return vars.some((v) => sCity === v || new RegExp(`\\b${escapeRe(v)}\\b`, 'i').test(sCity));
  };

  const stateOk = (st: string) => {
    const ts = st.toLowerCase().trim();
    if (!ts) return false;
    if (ts === 'delhi' || ts === 'delhi ncr') {
      return (
        sState.includes('delhi') ||
        ['delhi', 'new delhi', 'noida', 'greater noida', 'gurgaon', 'gurugram', 'faridabad', 'ghaziabad', 'sonipat'].some((c) =>
          new RegExp(`\\b${escapeRe(c)}\\b`, 'i').test(sCity)
        )
      );
    }
    return sState === ts || new RegExp(`\\b${escapeRe(ts)}\\b`, 'i').test(sState);
  };

  // Strict same-state guard: NEVER show schools from another state (e.g. Andhra Pradesh when Bihar is selected!)
  if (loc.states.length > 0 && !loc.states.some(stateOk)) {
    return false;
  }

  if (loc.cityOnlyMode) return loc.cities.some(cityOk);
  return loc.states.length > 0 ? loc.states.some(stateOk) : loc.cities.some(cityOk);
}

export default function StudentDetailView({
  leads = [],
  schools = [],
  onRefresh,
  onShowToast,
  onOpenNewLead,
}: {
  leads: any[];
  schools: any[];
  onRefresh: () => void;
  onShowToast: (msg: string, type?: 'success' | 'danger' | 'warning') => void;
  onOpenNewLead?: () => void;
}) {
  const masterOpts = useLeadFormOptions();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'valid' | 'invalid'>('all');
  const [selectedLead, setSelectedLead] = useState<any | null>(null);
  const [modalMode, setModalMode] = useState<'view' | 'edit'>('view');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [deletingSelected, setDeletingSelected] = useState(false);

  // Edit & Reminder state (accessible to BOTH Admin & Manager!)
  const [editForm, setEditForm] = useState({
    studentName: '',
    fatherName: '',
    motherName: '',
    mobile: '',
    email: '',
    admissionClass: '',
    board: 'CBSE',
    annualBudget: '',
    preferredLocation: '',
    state: '',
  });
  const [reminderNote, setReminderNote] = useState('');
  const [reminderDate, setReminderDate] = useState(() => {
    const tomorrow = new Date(Date.now() + 86400000);
    return tomorrow.toISOString().slice(0, 16);
  });
  const [saving, setSaving] = useState(false);

  // Two-way Searchable State <-> City Multi-Select Picker state (same as Create Lead Form!)
  const [editSelectedStates, setEditSelectedStates] = useState<string[]>([]);
  const [editStateSearch, setEditStateSearch] = useState('');
  const [editStateDropdownOpen, setEditStateDropdownOpen] = useState(false);
  const editStateRef = React.useRef<HTMLDivElement | null>(null);

  const [editSelectedCities, setEditSelectedCities] = useState<string[]>([]);
  const [editCitySearch, setEditCitySearch] = useState('');
  const [editCityDropdownOpen, setEditCityDropdownOpen] = useState(false);
  const editCityRef = React.useRef<HTMLDivElement | null>(null);

  // Build State -> Cities map EXCLUSIVELY from real CRM schools (only cities that actually have schools in School Management!)
  const { mergedStateCities, mergedCityToState, allStateOptions, allCityOptions } = useMemo(() => {
    const sMap: Record<string, string[]> = {};
    const c2s: Record<string, string> = {};
    const canonicalByLower = new Map<string, string>();
    for (const st of ALL_INDIA_STATES) canonicalByLower.set(st.toLowerCase(), st);
    canonicalByLower.set('new delhi', 'Delhi');
    canonicalByLower.set('delhi ncr', 'Delhi');
    canonicalByLower.set('ncr', 'Delhi');
    canonicalByLower.set('orissa', 'Odisha');
    canonicalByLower.set('uttaranchal', 'Uttarakhand');
    canonicalByLower.set('pondicherry', 'Puducherry');
    canonicalByLower.set('jammu & kashmir', 'Jammu and Kashmir');

    for (const sc of schools || []) {
      const rawCity = String(sc?.city || '').trim();
      const rawState = String(sc?.state || '').trim();
      const canon =
        (rawCity ? CITY_TO_STATE_MAP[rawCity.toLowerCase()] : '') ||
        canonicalByLower.get(rawState.toLowerCase()) ||
        '';
      if (!canon) continue;
      if (!sMap[canon]) sMap[canon] = [];
      if (rawCity) {
        if (!sMap[canon].some((c) => c.toLowerCase() === rawCity.toLowerCase())) {
          sMap[canon].push(rawCity);
        }
        if (!c2s[rawCity.toLowerCase()]) c2s[rawCity.toLowerCase()] = canon;
      }
    }

    for (const st of Object.keys(sMap)) {
      sMap[st].sort((a, b) => a.localeCompare(b));
    }

    // ONLY show states that actually have at least 1 school in CRM (hide states with 0 schools like Andaman & Nicobar)
    const statesList = Object.keys(sMap).sort((a, b) => a.localeCompare(b));
    const cityOpts: Array<{ city: string; state: string }> = [];
    const seen = new Set<string>();
    for (const st of statesList) {
      for (const ct of sMap[st] || []) {
        const k = ct.toLowerCase();
        if (!seen.has(k)) {
          seen.add(k);
          cityOpts.push({ city: ct, state: c2s[k] || st });
        }
      }
    }
    cityOpts.sort((a, b) => a.city.localeCompare(b.city));
    return {
      mergedStateCities: sMap,
      mergedCityToState: c2s,
      allStateOptions: statesList,
      allCityOptions: cityOpts,
    };
  }, [schools]);

  React.useEffect(() => {
    if (!editStateDropdownOpen && !editCityDropdownOpen) return;
    const onDown = (ev: MouseEvent) => {
      if (editStateRef.current && !editStateRef.current.contains(ev.target as Node)) {
        setEditStateDropdownOpen(false);
      }
      if (editCityRef.current && !editCityRef.current.contains(ev.target as Node)) {
        setEditCityDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [editStateDropdownOpen, editCityDropdownOpen]);

  const toggleEditState = (st: string) => {
    const clean = st.trim();
    if (!clean) return;
    const stateCities = mergedStateCities[clean] || [];
    const exists = editSelectedStates.includes(clean);
    if (exists) {
      setEditSelectedStates((prev) => prev.filter((item) => item !== clean));
      if (stateCities.length > 0) {
        const lowerSet = new Set(stateCities.map((c) => c.toLowerCase()));
        setEditSelectedCities((prev) => prev.filter((c) => !lowerSet.has(c.toLowerCase())));
      }
    } else {
      setEditSelectedStates((prev) => [...prev, clean]);
      if (stateCities.length > 0) {
        setEditSelectedCities((prev) => {
          const next = [...prev];
          for (const ct of stateCities) {
            if (!next.some((existing) => existing.toLowerCase() === ct.toLowerCase())) {
              next.push(ct);
            }
          }
          return next;
        });
      }
    }
    setEditStateSearch('');
  };

  const toggleEditCity = (cityName: string, explicitState?: string) => {
    const cleanCity = cityName.trim();
    if (!cleanCity) return;
    const exists = editSelectedCities.some((c) => c.toLowerCase() === cleanCity.toLowerCase());
    if (exists) {
      setEditSelectedCities((prev) => prev.filter((c) => c.toLowerCase() !== cleanCity.toLowerCase()));
    } else {
      setEditSelectedCities((prev) => [...prev, cleanCity]);
      const matchedState = explicitState || mergedCityToState[cleanCity.toLowerCase()];
      if (matchedState) {
        setEditSelectedStates((prev) => (prev.includes(matchedState) ? prev : [...prev, matchedState]));
      }
    }
    setEditCitySearch('');
  };

  const filteredEditStates = allStateOptions.filter((st) =>
    st.toLowerCase().includes(editStateSearch.trim().toLowerCase())
  );

  const filteredEditCities = allCityOptions
    .filter((item) => {
      const q = editCitySearch.trim().toLowerCase();
      if (!q) {
        return editSelectedStates.length > 0 ? editSelectedStates.includes(item.state) : true;
      }
      return item.city.toLowerCase().includes(q) || item.state.toLowerCase().includes(q);
    })
    .slice(0, 80);

  // Pre-evaluate every lead's location + budget match & score
  const evaluatedLeads = useMemo(() => {
    return (leads || []).map((lead) => {
      const loc = parseLeadLocation(lead);
      const maxBudget = parseLeadBudgetMax(lead);
      const locSchools = (schools || []).filter((s) => matchesSchoolLoc(s, loc));
      const budgetMatchedSchools =
        maxBudget > 0
          ? locSchools.filter((s) => {
              const minF = Number(s.minFeeAnnual || s.maxFeeAnnual || 0);
              return minF === 0 || minF <= maxBudget * 1.15;
            })
          : locSchools;

      let invalidReason: string | null = lead.scoreBreakdown?.invalid_reason || null;
      if (!invalidReason && (loc.cities.length > 0 || loc.states.length > 0)) {
        if (locSchools.length === 0) {
          invalidReason = `No schools available in ${loc.displayLocation}.`;
        } else if (maxBudget > 0 && budgetMatchedSchools.length === 0) {
          invalidReason = `No schools available in ${loc.displayLocation} within ${lead.annualBudget || `₹${(maxBudget / 100000).toFixed(1)}L`} budget.`;
        }
      }

      const rawScore = Number(lead.score ?? 0);
      const effectiveScore = invalidReason ? 0 : rawScore;

      // Find alternative cities across India that DO have schools in this parent's budget
      const altCityMap = new Map<string, { city: string; state: string; schools: any[] }>();
      if (invalidReason && maxBudget > 0) {
        for (const s of schools || []) {
          const minF = Number(s.minFeeAnnual || s.maxFeeAnnual || 0);
          if (minF > 0 && minF <= maxBudget * 1.15 && s.city) {
            const key = `${String(s.city).toLowerCase()}__${String(s.state || '').toLowerCase()}`;
            if (!altCityMap.has(key)) {
              altCityMap.set(key, { city: s.city, state: s.state || 'India', schools: [] });
            }
            altCityMap.get(key)!.schools.push(s);
          }
        }
      }
      const alternativeCities = Array.from(altCityMap.values())
        .sort((a, b) => b.schools.length - a.schools.length)
        .slice(0, 12);

      return {
        lead,
        loc,
        maxBudget,
        locSchools,
        budgetMatchedSchools,
        invalidReason,
        effectiveScore,
        alternativeCities,
      };
    });
  }, [leads, schools]);

  const filteredLeads = useMemo(() => {
    const q = search.trim().toLowerCase();
    return evaluatedLeads.filter((item) => {
      if (statusFilter === 'valid' && item.effectiveScore === 0) return false;
      if (statusFilter === 'invalid' && item.effectiveScore > 0) return false;
      if (!q) return true;
      const l = item.lead;
      return (
        String(l.studentName || '').toLowerCase().includes(q) ||
        String(l.leadNumber || '').toLowerCase().includes(q) ||
        String(l.fatherName || l.parentName || '').toLowerCase().includes(q) ||
        String(l.parentPhone || l.mobile || '').toLowerCase().includes(q) ||
        String(l.parentEmail || l.email || '').toLowerCase().includes(q) ||
        item.loc.displayLocation.toLowerCase().includes(q)
      );
    });
  }, [evaluatedLeads, search, statusFilter]);

  const openModal = (item: (typeof evaluatedLeads)[number], mode: 'view' | 'edit') => {
    const l = item.lead;
    setSelectedLead(item);
    setModalMode(mode);
    setEditForm({
      studentName: String(l.studentName || ''),
      fatherName: String(l.fatherName || l.parentName || ''),
      motherName: String(l.motherName || ''),
      mobile: String(l.parentPhone || l.fatherPhone || l.mobile || ''),
      email: String(l.parentEmail || l.email || ''),
      admissionClass: String(l.classGrade || l.admissionClass || l.applyingForGrade || ''),
      board: String(l.preferredBoard || l.board || 'CBSE'),
      annualBudget: String(l.annualBudget || l.budget_range || ''),
      preferredLocation: String(l.preferredLocation || ''),
      state: String(l.state || l.remarksJson?.state || item.loc.states[0] || ''),
    });
    setEditSelectedStates(item.loc.states);
    setEditSelectedCities(item.loc.cities);
    setEditStateSearch('');
    setEditCitySearch('');
    setEditStateDropdownOpen(false);
    setEditCityDropdownOpen(false);
    setReminderNote('');
  };

  const handleSaveEditAndReminder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedLead) return;
    const l = selectedLead.lead;
    setSaving(true);
    try {
      const formattedBudget = editForm.annualBudget.trim()
        ? formatFeeWithRupee(editForm.annualBudget)
        : l.annualBudget;

      const joinedStates = editSelectedStates.join(', ');
      const joinedCities = editSelectedCities.join(', ');
      const computedPreferredLoc = joinedCities
        ? joinedStates
          ? `${joinedCities} (${joinedStates})`
          : joinedCities
        : joinedStates || editForm.preferredLocation.trim() || undefined;

      // Fetch fresh lead version first so optimistic locking NEVER fails even if lead was edited elsewhere
      let latestVersion = Number(l.version ?? 1);
      try {
        const freshRes = await apiCall(`/leads/${l.id}`, 'GET');
        const freshLead = freshRes?.lead || freshRes?.data?.lead || freshRes?.data;
        if (freshLead?.version !== undefined) {
          latestVersion = Number(freshLead.version);
        }
      } catch {
        // use cached version
      }

      await apiCall(`/leads/${l.id}`, 'PUT', {
        version: latestVersion,
        studentName: editForm.studentName.trim() || l.studentName,
        fatherName: editForm.fatherName.trim() || undefined,
        motherName: editForm.motherName.trim() || undefined,
        email: editForm.email.trim() || undefined,
        admissionClass: editForm.admissionClass || undefined,
        board: editForm.board || undefined,
        annualBudget: formattedBudget,
        preferredLocation: computedPreferredLoc,
        state: joinedStates || editForm.state.trim() || undefined,
        ...(reminderNote.trim() ? { notes: reminderNote.trim() } : {}),
      });

      // Save explicit Reminder + Remark so it appears in Reminders / Follow-ups & Lead History!
      if (reminderNote.trim()) {
        await Promise.allSettled([
          apiCall(`/leads/${l.id}/remarks`, 'POST', {
            note: `Reminder / Alternative School Note: ${reminderNote.trim()}`,
          }),
          apiCall('/follow-ups', 'POST', {
            leadId: l.id,
            scheduledAt: reminderDate ? new Date(reminderDate).toISOString() : new Date(Date.now() + 86400000).toISOString(),
            notes: reminderNote.trim(),
            callOutcome: 'callback_requested',
          }),
        ]);
      }

      // Recalculate lead score after edit
      await apiCall(`/leads/${l.id}/score/recalculate`, 'POST', {}).catch(() => {});

      onShowToast(
        reminderNote.trim()
          ? `Student "${editForm.studentName}" updated & Reminder saved!`
          : `Student "${editForm.studentName}" details updated!`,
        'success'
      );
      setSelectedLead(null);
      setReminderNote('');
      onRefresh();
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to update student detail.', 'danger');
    } finally {
      setSaving(false);
    }
  };

  const [fullEditLead, setFullEditLead] = useState<any | null>(null);
  const validCount = evaluatedLeads.filter((i) => i.effectiveScore > 0).length;
  const invalidCount = evaluatedLeads.length - validCount;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
      {/* Top Header */}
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
            <CrmIcon name="users" size={20} color="#93C5FD" />
            Student Detail — Admission Seeker ({evaluatedLeads.length})
          </h2>
          <p style={{ margin: '4px 0 0', fontSize: '12.5px', color: '#DBEAFE' }}>
            Har submitted student lead ka complete profile, strict location+budget score, alternative city matches, aur Admin/Manager reminder notes.
          </p>
        </div>

        {/* Status Filter Pills */}
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setStatusFilter('all')}
            style={{
              background: statusFilter === 'all' ? '#FFFFFF' : 'rgba(255,255,255,0.16)',
              color: statusFilter === 'all' ? '#1E3A8A' : '#FFFFFF',
              border: 'none',
              fontWeight: 700,
            }}
          >
            All ({evaluatedLeads.length})
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setStatusFilter('valid')}
            style={{
              background: statusFilter === 'valid' ? '#22C55E' : 'rgba(34, 197, 94, 0.25)',
              color: '#FFFFFF',
              border: 'none',
              fontWeight: 700,
            }}
          >
            Valid ({validCount})
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setStatusFilter('invalid')}
            style={{
              background: statusFilter === 'invalid' ? '#F59E0B' : 'rgba(245, 158, 11, 0.25)',
              color: '#FFFFFF',
              border: 'none',
              fontWeight: 700,
            }}
          >
            Score 0 / No Match ({invalidCount})
          </button>
        </div>
      </div>

      {/* Action Bar (+ Add New, Select All, Delete) + Search Bar (Matching Reference Image 2) */}
      <div
        style={{
          display: 'flex',
          gap: '10px',
          alignItems: 'center',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          background: '#FFFFFF',
          border: '1px solid #E2E8F0',
          borderRadius: '8px',
          padding: '10px 14px',
        }}
      >
        <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={() => onOpenNewLead && onOpenNewLead()}
            style={{
              background: '#FFFFFF',
              color: '#334155',
              border: '1px solid #CBD5E1',
              borderRadius: '4px',
              padding: '7px 14px',
              fontSize: '13px',
              fontWeight: 600,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
            }}
          >
            <CrmIcon name="plus" size={14} color="#334155" /> Add New
          </button>

          <label
            style={{
              background: '#FFFFFF',
              color: '#334155',
              border: '1px solid #CBD5E1',
              borderRadius: '4px',
              padding: '7px 14px',
              fontSize: '13px',
              fontWeight: 600,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '7px',
              margin: 0,
              userSelect: 'none',
            }}
          >
            <input
              type="checkbox"
              checked={
                filteredLeads.length > 0 &&
                filteredLeads.every((item) => selectedIds.includes(item.lead.id))
              }
              onChange={(e) => {
                if (e.target.checked) {
                  setSelectedIds(filteredLeads.map((item) => item.lead.id));
                } else {
                  setSelectedIds([]);
                }
              }}
              style={{ width: '15px', height: '15px', accentColor: '#0284C7', cursor: 'pointer' }}
            />
            <span>Select All</span>
          </label>

          <button
            type="button"
            disabled={deletingSelected}
            onClick={async () => {
              if (selectedIds.length === 0) {
                onShowToast('Please select at least 1 admission seeker to delete.', 'warning');
                return;
              }
              const ok = window.confirm(
                `Permanently delete ${selectedIds.length} selected admission seeker(s)? This cannot be undone.`
              );
              if (!ok) return;
              setDeletingSelected(true);
              let deletedCount = 0;
              for (const id of selectedIds) {
                try {
                  await apiCall(`/leads/${id}?permanent=true`, 'DELETE', {
                    reason: 'Deleted from Admission Seeker list',
                  });
                  deletedCount += 1;
                } catch {}
              }
              setDeletingSelected(false);
              setSelectedIds([]);
              if (deletedCount > 0) {
                onShowToast(`Deleted ${deletedCount} admission seeker(s) successfully.`, 'success');
                onRefresh();
              } else {
                onShowToast('Could not delete selected admission seeker(s).', 'danger');
              }
            }}
            style={{
              background: '#DC4C3E',
              color: '#FFFFFF',
              border: 'none',
              borderRadius: '4px',
              padding: '7px 14px',
              fontSize: '13px',
              fontWeight: 600,
              cursor: deletingSelected ? 'not-allowed' : 'pointer',
              opacity: deletingSelected ? 0.7 : 1,
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
            }}
          >
            <CrmIcon name="trash" size={14} color="#FFFFFF" />
            <span>
              {deletingSelected
                ? 'Deleting...'
                : selectedIds.length > 0
                  ? `Delete (${selectedIds.length})`
                  : 'Delete'}
            </span>
          </button>
        </div>

        <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap', flex: '1 1 280px', justifyContent: 'flex-end' }}>
          <input
            type="text"
            className="form-control"
            placeholder="Search student name, Lead ID, parent name, mobile, city, state..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{ flex: '1 1 220px', maxWidth: '360px' }}
          />
          <span style={{ fontSize: '12.5px', color: '#64748B', fontWeight: 600, whiteSpace: 'nowrap' }}>
            Showing {filteredLeads.length} of {evaluatedLeads.length} admission seekers
          </span>
        </div>
      </div>

      {/* Admission Seeker Cards List (Matching Reference Screenshot!) */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
        {filteredLeads.map((item) => {
          const l = item.lead;
          const isInvalid = item.effectiveScore === 0;
          const regDate = l.createdAt
            ? new Date(l.createdAt).toLocaleString('en-IN', {
                day: 'numeric',
                month: 'short',
                year: 'numeric',
                hour: '2-digit',
                minute: '2-digit',
              })
            : 'N/A';

          const boardingLabelMap: Record<string, string> = {
            boarding: 'Boarding School',
            day_boarding: 'Day Boarding',
            day_school: 'Day School',
          };
          const categoryLabel =
            boardingLabelMap[String(l.boardingPreference || '').toLowerCase()] || 'Boarding School';
          const compactCityDisplay =
            item.loc.cities.length > 3
              ? `${item.loc.cities.slice(0, 3).join(', ')} (+${item.loc.cities.length - 3} more)`
              : item.loc.cities.join(', ') || l.city || item.loc.displayLocation || 'N/A';

          return (
            <div
              key={l.id}
              style={{
                background: '#F7F8FA',
                borderRadius: '6px',
                border: isInvalid ? '1.5px solid #FECACA' : '1px solid #E2E8F0',
                overflow: 'hidden',
                boxShadow: '0 1px 4px rgba(15, 23, 42, 0.04)',
              }}
            >
              {/* Top Header Row (Matching Reference Image 1) */}
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'stretch',
                  flexWrap: 'wrap',
                  borderBottom: '1px solid #E2E8F0',
                  background: '#F7F8FA',
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '12px',
                    padding: '12px 18px',
                    flexWrap: 'wrap',
                    flex: '1 1 260px',
                  }}
                >
                  <input
                    type="checkbox"
                    aria-label={`Select ${l.studentName || 'student'}`}
                    checked={selectedIds.includes(l.id)}
                    onChange={(e) => {
                      if (e.target.checked) {
                        setSelectedIds((prev) => (prev.includes(l.id) ? prev : [...prev, l.id]));
                      } else {
                        setSelectedIds((prev) => prev.filter((id) => id !== l.id));
                      }
                    }}
                    style={{ width: '16px', height: '16px', accentColor: '#0284C7', cursor: 'pointer', flexShrink: 0 }}
                  />
                  <h3 style={{ margin: 0, fontSize: '18px', fontWeight: 600, color: '#475569' }}>
                    {l.studentName || 'Unnamed Student'}
                  </h3>
                  <span style={{ fontSize: '11.5px', fontWeight: 700, color: '#0369A1', background: '#E0F2FE', padding: '2px 8px', borderRadius: '4px' }}>
                    {l.leadNumber || 'LEAD'}
                  </span>
                </div>
              </div>

              {/* Body: Left Avatar Silhouette + Right 2-Column Aligned Key-Value Grid */}
              <div
                style={{
                  display: 'flex',
                  gap: '20px',
                  padding: '16px 18px',
                  alignItems: 'flex-start',
                  flexWrap: 'wrap',
                }}
              >
                {/* Left Square Profile Avatar Box (Exact Reference Image 1 style) */}
                <div
                  style={{
                    width: '122px',
                    height: '122px',
                    background: '#FFFFFF',
                    border: '1px solid #E2E8F0',
                    padding: '6px',
                    flexShrink: 0,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    boxSizing: 'border-box',
                  }}
                >
                  <div
                    style={{
                      width: '100%',
                      height: '100%',
                      background: '#CBD5E1',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      overflow: 'hidden',
                    }}
                  >
                    <svg viewBox="0 0 100 100" width="94" height="94" aria-hidden="true">
                      <circle cx="50" cy="36" r="19" fill="#FFFFFF" />
                      <path d="M16 96 C16 68, 84 68, 84 96 Z" fill="#FFFFFF" />
                    </svg>
                  </div>
                </div>

                {/* Right 2-Column Details + Bottom-Right Action Buttons */}
                <div style={{ flex: '1 1 420px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: '12px' }}>
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))',
                      gap: '8px 28px',
                      fontSize: '13px',
                      color: '#475569',
                    }}
                  >
                    {/* Column 1 */}
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '7px' }}>
                      <div style={{ display: 'grid', gridTemplateColumns: '115px 12px 1fr' }}>
                        <span style={{ color: '#64748B' }}>Student Name</span>
                        <span>:</span>
                        <span style={{ color: '#0F172A', fontWeight: 600 }}>{l.studentName || 'N/A'}</span>
                      </div>
                      <div style={{ display: 'grid', gridTemplateColumns: '115px 12px 1fr' }}>
                        <span style={{ color: '#64748B' }}>Father Name</span>
                        <span>:</span>
                        <span style={{ color: '#334155', fontWeight: 500 }}>{l.fatherName || l.parentName || 'N/A'}</span>
                      </div>
                      <div style={{ display: 'grid', gridTemplateColumns: '115px 12px 1fr' }}>
                        <span style={{ color: '#64748B' }}>Email</span>
                        <span>:</span>
                        <span style={{ color: '#334155', wordBreak: 'break-word' }}>{l.parentEmail || l.email || 'N/A'}</span>
                      </div>
                      <div style={{ display: 'grid', gridTemplateColumns: '115px 12px 1fr' }}>
                        <span style={{ color: '#64748B' }}>Annual Budget</span>
                        <span>:</span>
                        <span style={{ color: '#0F2D59', fontWeight: 700 }}>{l.annualBudget || l.budget_range || 'N/A'}</span>
                      </div>
                      <div style={{ display: 'grid', gridTemplateColumns: '115px 12px 1fr' }}>
                        <span style={{ color: '#64748B' }}>City Name</span>
                        <span>:</span>
                        <span style={{ color: '#334155' }}>{compactCityDisplay}</span>
                      </div>
                      <div style={{ display: 'grid', gridTemplateColumns: '115px 12px 1fr' }}>
                        <span style={{ color: '#64748B' }}>Registered On</span>
                        <span>:</span>
                        <span style={{ color: '#334155' }}>{regDate}</span>
                      </div>
                    </div>

                    {/* Column 2 */}
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '7px' }}>
                      <div style={{ display: 'grid', gridTemplateColumns: '115px 12px 1fr' }}>
                        <span style={{ color: '#64748B' }}>Category</span>
                        <span>:</span>
                        <span style={{ color: '#334155', fontWeight: 500 }}>{categoryLabel}</span>
                      </div>
                      <div style={{ display: 'grid', gridTemplateColumns: '115px 12px 1fr' }}>
                        <span style={{ color: '#64748B' }}>Mobile</span>
                        <span>:</span>
                        <span style={{ color: '#334155', fontWeight: 500 }}>{l.parentPhone || l.fatherPhone || l.mobile || 'N/A'}</span>
                      </div>
                      <div style={{ display: 'grid', gridTemplateColumns: '115px 12px 1fr' }}>
                        <span style={{ color: '#64748B' }}>State Name</span>
                        <span>:</span>
                        <span style={{ color: '#334155' }}>{item.loc.states.join(', ') || l.remarksJson?.state || 'N/A'}</span>
                      </div>
                      <div style={{ display: 'grid', gridTemplateColumns: '115px 12px 1fr' }}>
                        <span style={{ color: '#64748B' }}>Class / Board</span>
                        <span>:</span>
                        <span style={{ color: '#334155' }}>
                          {(l.applyingForGrade && String(l.applyingForGrade).toUpperCase() !== 'TBD' ? l.applyingForGrade : null) ||
                            l.admissionClass ||
                            (l.classGrade ? `Class ${l.classGrade}` : 'N/A')}{' '}
                          • {l.preferredBoard || l.board || 'CBSE'}
                        </span>
                      </div>
                      <div style={{ display: 'grid', gridTemplateColumns: '115px 12px 1fr' }}>
                        <span style={{ color: '#64748B' }}>Schools Matched</span>
                        <span>:</span>
                        <span style={{ color: isInvalid ? '#DC2626' : '#15803D', fontWeight: 700 }}>
                          {item.budgetMatchedSchools.length} Schools
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Invalid Reason + Alternative City Hint */}
                  {isInvalid && item.invalidReason && (
                    <div
                      style={{
                        padding: '8px 12px',
                        borderRadius: '6px',
                        background: '#FEF2F2',
                        border: '1px solid #FECACA',
                        fontSize: '12px',
                        color: '#991B1B',
                      }}
                    >
                      <strong style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                        <CrmIcon name="alert" size={13} color="#DC2626" /> {item.invalidReason}
                      </strong>
                      {item.alternativeCities.length > 0 && (
                        <div style={{ marginTop: '3px', color: '#1E3A8A', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '5px', flexWrap: 'wrap' }}>
                          <CrmIcon name="lightbulb" size={13} color="#1D4ED8" /> Matching cities in budget:{' '}
                          {item.alternativeCities
                            .slice(0, 5)
                            .map((ac) => `${ac.city} (${ac.schools.length})`)
                            .join(', ')}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Action Buttons Row */}
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'flex-end',
                      alignItems: 'center',
                      gap: '10px',
                      flexWrap: 'wrap',
                      marginTop: '4px',
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => openModal(item, 'view')}
                      style={{
                        background: '#0097C7',
                        color: '#FFFFFF',
                        border: 'none',
                        borderRadius: '4px',
                        padding: '8px 20px',
                        fontSize: '13px',
                        fontWeight: 600,
                        cursor: 'pointer',
                      }}
                    >
                      View Profile
                    </button>
                    <button
                      type="button"
                      onClick={() => setFullEditLead(l)}
                      style={{
                        background: '#46B8DA',
                        color: '#FFFFFF',
                        border: 'none',
                        borderRadius: '4px',
                        padding: '8px 20px',
                        fontSize: '13px',
                        fontWeight: 600,
                        cursor: 'pointer',
                      }}
                    >
                      Edit Admission Seeker
                    </button>
                  </div>
                </div>
              </div>
            </div>
          );
        })}

        {filteredLeads.length === 0 && (
          <div style={{ background: '#FFFFFF', borderRadius: '12px', padding: '32px', textAlign: 'center', color: '#64748B', border: '1px solid #E2E8F0' }}>
            No admission seekers found matching your filter.
          </div>
        )}
      </div>

      {/* View Details / Edit & Reminder Modal */}
      {selectedLead && (
        <div className="modal-overlay" style={{ zIndex: 2200 }} onClick={() => setSelectedLead(null)}>
          <div
            className="modal-content"
            onClick={(e) => e.stopPropagation()}
            style={{ maxWidth: '880px', width: '96vw' }}
          >
            <div className="modal-header">
              <div>
                <h3 style={{ margin: 0, fontSize: '16.5px', fontWeight: 800, color: 'var(--primary-navy)' }}>
                  {selectedLead.lead.studentName} ({selectedLead.lead.leadNumber}) —{' '}
                  {modalMode === 'view' ? 'Student Details & School Match' : 'Edit & Add Reminder'}
                </h3>
                <div style={{ fontSize: '12px', color: '#64748B', marginTop: '2px' }}>
                  Score:{' '}
                  <strong style={{ color: selectedLead.effectiveScore === 0 ? '#DC2626' : '#16A34A' }}>
                    {selectedLead.effectiveScore} pts
                  </strong>{' '}
                  • Budget: <strong>{selectedLead.lead.annualBudget || 'N/A'}</strong> • State:{' '}
                  <strong>{selectedLead.loc.states.join(', ') || selectedLead.lead.remarksJson?.state || 'N/A'}</strong>
                </div>
              </div>
              <div style={{ display: 'flex', gap: '6px' }}>
                <button
                  type="button"
                  className={`btn btn-sm ${modalMode === 'view' ? 'btn-primary' : 'btn-outline'}`}
                  onClick={() => setModalMode('view')}
                >
                  View Details
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-outline"
                  onClick={() => {
                    const target = selectedLead.lead;
                    setSelectedLead(null);
                    setFullEditLead(target);
                  }}
                >
                  Edit Lead Form
                </button>
                <button type="button" className="btn btn-sm btn-outline" onClick={() => setSelectedLead(null)}>
                  <CrmIcon name="x" size={16} />
                </button>
              </div>
            </div>

            <div className="modal-body" style={{ maxHeight: '72vh', overflowY: 'auto' }}>
              {modalMode === 'view' ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                  {/* Score Banner */}
                  <div
                    style={{
                      padding: '14px 16px',
                      borderRadius: '10px',
                      background: selectedLead.effectiveScore === 0 ? '#FEF2F2' : '#ECFDF5',
                      border: selectedLead.effectiveScore === 0 ? '1.5px solid #FCA5A5' : '1px solid #86EFAC',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      flexWrap: 'wrap',
                      gap: '10px',
                    }}
                  >
                    <div>
                      <div style={{ fontSize: '14px', fontWeight: 800, color: selectedLead.effectiveScore === 0 ? '#991B1B' : '#166534' }}>
                        Lead Score: {selectedLead.effectiveScore} / 100{' '}
                        {selectedLead.effectiveScore === 0 ? '(INVALID — NO MATCHING SCHOOLS)' : '(VALID LEAD)'}
                      </div>
                      {selectedLead.invalidReason && (
                        <div style={{ fontSize: '12.5px', color: '#991B1B', marginTop: '3px' }}>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                            <CrmIcon name="alert" size={13} color="#DC2626" /> {selectedLead.invalidReason}
                          </span>
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      onClick={() => {
                        const target = selectedLead.lead;
                        setSelectedLead(null);
                        setFullEditLead(target);
                      }}
                    >
                      Edit Full Lead Form →
                    </button>
                  </div>

                  {/* Full Profile Sectioned View (Matching Reference Image 2) */}
                  {(() => {
                    const l = selectedLead.lead;
                    const regDt = l.createdAt
                      ? new Date(l.createdAt).toLocaleString('en-IN', {
                          day: '2-digit',
                          month: 'long',
                          year: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                          hour12: true,
                        })
                      : 'N/A';
                    const renderKv = (label: string, val: React.ReactNode) => (
                      <div className="crm-profile-kv-item" key={label}>
                        <span className="crm-profile-kv-label">{label}</span>
                        <span className="crm-profile-kv-colon">:</span>
                        <span className="crm-profile-kv-value">{val || 'N/A'}</span>
                      </div>
                    );
                    const boardingMap: Record<string, string> = {
                      boarding: 'Boarding School',
                      day_boarding: 'Day Boarding',
                      day_school: 'Day School',
                    };
                    const genderMap: Record<string, string> = {
                      male: 'Male (Boy)',
                      female: 'Female (Girl)',
                      other: 'Other',
                    };
                    const schoolGenderMap: Record<string, string> = {
                      co_ed: 'Co-ed',
                      boys: 'Boys Only',
                      girls: 'Girls Only',
                    };
                    return (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                        {/* Section 1: Student & Academic Information (Exact Lead Form Fields Only) */}
                        <div className="crm-profile-section">
                          <div className="crm-profile-section-header">
                            <span>{l.studentName || 'Student Profile'} — Basic &amp; Academic Information</span>
                            <span style={{ fontSize: '12px', opacity: 0.9 }}>{l.leadNumber || 'LEAD'}</span>
                          </div>
                          <div className="crm-profile-kv-grid">
                            {renderKv('Student Name', l.studentName || 'N/A')}
                            {renderKv('Academic Year', l.academicYear || l.admissionSession || '2026-27')}
                            {renderKv('Class / Grade', (l.applyingForGrade && String(l.applyingForGrade).toUpperCase() !== 'TBD' ? l.applyingForGrade : null) || l.admissionClass || (l.classGrade ? `Class ${l.classGrade}` : 'N/A'))}
                            {renderKv('Board', l.preferredBoard || l.board || 'CBSE')}
                            {renderKv('School Type', boardingMap[String(l.boardingPreference || '').toLowerCase()] || l.boardingPreference || 'Boarding School')}
                            {renderKv('Annual Fees / Budget', <strong style={{ color: '#0F2D59' }}>{l.annualBudget || 'N/A'}</strong>)}
                            {renderKv('Student Gender', genderMap[String(l.studentGender || '').toLowerCase()] || l.studentGender || 'N/A')}
                            {renderKv('School Gender Pref', schoolGenderMap[String(l.remarksJson?.schoolGenderPref || '').toLowerCase()] || l.remarksJson?.schoolGenderPref || 'Co-ed')}
                            {renderKv('Previous Class %', l.previousClassPercentage ? `${l.previousClassPercentage}%` : 'N/A')}
                            {renderKv('Registered On', regDt)}
                          </div>
                        </div>

                        {/* Section 2: Parent & Contact Information (Exact Lead Form Fields Only) */}
                        <div className="crm-profile-section">
                          <div className="crm-profile-section-header">
                            <span>Parent &amp; Contact Information</span>
                          </div>
                          <div className="crm-profile-kv-grid">
                            {renderKv("Father's Name", l.fatherName || l.parentName || 'N/A')}
                            {renderKv("Father's Occupation", l.fatherOccupation || 'N/A')}
                            {renderKv("Mother's Name", l.motherName || l.remarksJson?.motherName || 'N/A')}
                            {renderKv("Mother's Occupation", l.motherOccupation || 'N/A')}
                            {renderKv('Mobile', l.parentPhone || l.fatherPhone || l.mobile || 'N/A')}
                            {renderKv('Mobile Alt', l.alternateMobile || 'N/A')}
                            {renderKv('WhatsApp Number', l.whatsappNumber || l.parentPhone || l.mobile || 'N/A')}
                            {renderKv('Guardian Mobile', l.guardianMobile || 'N/A')}
                            {renderKv('Email', l.parentEmail || l.email || l.remarksJson?.parentEmail || 'N/A')}
                            {renderKv('Preferred Contact Time', l.preferredContactTime || 'Anytime')}
                          </div>
                        </div>

                        {/* Section 3: Location, Source & Remark (Exact Lead Form Fields Only) */}
                        <div className="crm-profile-section">
                          <div className="crm-profile-section-header">
                            <span>Location, Source &amp; Remark</span>
                          </div>
                          <div className="crm-profile-kv-grid">
                            {renderKv('Preferred State(s)', selectedLead.loc.states.join(', ') || l.remarksJson?.state || 'N/A')}
                            {renderKv('City Resident', l.city || 'N/A')}
                            {renderKv('Preferred Cities', selectedLead.loc.cities.join(', ') || selectedLead.loc.displayLocation || 'N/A')}
                            {renderKv('Source', l.leadSource || l.source || 'Call')}
                            {renderKv('Source Detail', l.sourceDetail || 'N/A')}
                            {renderKv('Initial Remark / Note', l.notes || l.parentRequirements || 'N/A')}
                          </div>
                        </div>
                      </div>
                    );
                  })()}
                </div>
              ) : (
                <form id="student-detail-edit-form" onSubmit={handleSaveEditAndReminder}>
                  <div className="add-detail-grid">
                    <div className="form-group">
                      <label className="form-label">Student Name *</label>
                      <input
                        className="form-control"
                        required
                        value={editForm.studentName}
                        onChange={(e) => setEditForm((p) => ({ ...p, studentName: e.target.value }))}
                      />
                    </div>
                    <div className="form-group">
                      <label className="form-label">Father Name</label>
                      <input
                        className="form-control"
                        value={editForm.fatherName}
                        onChange={(e) => setEditForm((p) => ({ ...p, fatherName: e.target.value }))}
                      />
                    </div>
                    <div className="form-group">
                      <label className="form-label">Mother Name</label>
                      <input
                        className="form-control"
                        value={editForm.motherName}
                        onChange={(e) => setEditForm((p) => ({ ...p, motherName: e.target.value }))}
                      />
                    </div>
                    <div className="form-group">
                      <label className="form-label">Annual Budget (Auto ₹ Format)</label>
                      <input
                        className="form-control"
                        placeholder="e.g. 2L to 3L or 4L"
                        value={editForm.annualBudget}
                        onChange={(e) => setEditForm((p) => ({ ...p, annualBudget: e.target.value }))}
                      />
                    </div>
                    {/* Two-Way Searchable Preferred State <-> City Multi-Select Picker (Side-by-Side!) */}
                    <div className="lead-state-city-grid">
                      {/* Searchable State Picker */}
                      <div className="form-group" ref={editStateRef} style={{ position: 'relative', marginBottom: 0 }}>
                        <label className="form-label" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                          <span>Preferred Admission State(s)</span>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
                            <span style={{ fontSize: '11px', fontWeight: 700, color: '#2563EB', background: '#EFF6FF', padding: '2px 8px', borderRadius: '999px' }}>
                              {editSelectedStates.length} {editSelectedStates.length === 1 ? 'state' : 'states'}
                            </span>
                            {editSelectedStates.length > 0 && (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditSelectedStates([]);
                                  setEditSelectedCities([]);
                                }}
                                style={{ border: 'none', background: 'transparent', color: '#DC2626', fontSize: '11px', fontWeight: 700, cursor: 'pointer', padding: 0 }}
                              >
                                Clear
                              </button>
                            )}
                          </span>
                        </label>
                        <div
                          onClick={() => setEditStateDropdownOpen(true)}
                          style={{
                            minHeight: '42px',
                            padding: '6px 10px',
                            border: editStateDropdownOpen ? '1.5px solid #2563EB' : '1px solid #CBD5E1',
                            borderRadius: '8px',
                            background: '#FFFFFF',
                            display: 'flex',
                            flexWrap: 'wrap',
                            alignItems: 'center',
                            gap: '6px',
                            cursor: 'text',
                          }}
                        >
                          {editSelectedStates.map((st) => (
                            <span
                              key={st}
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '6px',
                                padding: '4px 9px',
                                borderRadius: '6px',
                                background: '#F1F5F9',
                                border: '1px solid #CBD5E1',
                                color: '#1E293B',
                                fontSize: '12.5px',
                                fontWeight: 600,
                              }}
                            >
                              <button
                                type="button"
                                onClick={(ev) => {
                                  ev.stopPropagation();
                                  toggleEditState(st);
                                }}
                                style={{ border: 'none', background: 'transparent', color: '#64748B', cursor: 'pointer', padding: 0, lineHeight: 1, fontSize: '14px', fontWeight: 700 }}
                              >
                                ×
                              </button>
                              <span>{st}</span>
                            </span>
                          ))}
                          <input
                            type="text"
                            value={editStateSearch}
                            onFocus={() => setEditStateDropdownOpen(true)}
                            onChange={(e) => {
                              setEditStateSearch(e.target.value);
                              setEditStateDropdownOpen(true);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' && editStateSearch.trim()) {
                                e.preventDefault();
                                const top = filteredEditStates[0];
                                if (top && !editSelectedStates.includes(top)) {
                                  toggleEditState(top);
                                }
                                setEditStateSearch('');
                              } else if (e.key === 'Backspace' && !editStateSearch && editSelectedStates.length > 0) {
                                toggleEditState(editSelectedStates[editSelectedStates.length - 1]);
                              }
                            }}
                            placeholder={editSelectedStates.length === 0 ? 'Type state name (e.g. Utt, Mah...)' : 'Search & add state...'}
                            style={{ flex: 1, minWidth: '140px', border: 'none', outline: 'none', fontSize: '13px', padding: '4px 2px', background: 'transparent' }}
                          />
                        </div>
                        {editStateDropdownOpen && (
                          <div
                            style={{
                              position: 'absolute',
                              top: '100%',
                              left: 0,
                              right: 0,
                              marginTop: '4px',
                              background: '#FFFFFF',
                              border: '1px solid #CBD5E1',
                              borderRadius: '10px',
                              boxShadow: '0 10px 25px rgba(15, 23, 42, 0.14)',
                              maxHeight: '210px',
                              overflowY: 'auto',
                              zIndex: 80,
                            }}
                          >
                            {filteredEditStates.length === 0 ? (
                              <div style={{ padding: '10px 12px', fontSize: '12.5px', color: '#64748B' }}>No matching state found</div>
                            ) : (
                              filteredEditStates.map((st) => {
                                const isPicked = editSelectedStates.includes(st);
                                return (
                                  <div
                                    key={st}
                                    onMouseDown={(ev) => {
                                      ev.preventDefault();
                                      toggleEditState(st);
                                    }}
                                    style={{
                                      padding: '8px 12px',
                                      fontSize: '13px',
                                      cursor: 'pointer',
                                      display: 'flex',
                                      alignItems: 'center',
                                      justifyContent: 'space-between',
                                      background: isPicked ? '#EFF6FF' : '#FFFFFF',
                                      color: isPicked ? '#1D4ED8' : '#1E293B',
                                      fontWeight: isPicked ? 700 : 500,
                                      borderBottom: '1px solid #F1F5F9',
                                    }}
                                  >
                                    <span>{st}</span>
                                    {isPicked && <span style={{ fontSize: '12px', fontWeight: 700 }}>✓ Selected</span>}
                                  </div>
                                );
                              })
                            )}
                          </div>
                        )}
                      </div>

                      {/* Searchable City Picker */}
                      <div className="form-group" ref={editCityRef} style={{ position: 'relative', marginBottom: 0 }}>
                        <label className="form-label" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                          <span>Preferred Admission City(s)</span>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
                            <span style={{ fontSize: '11px', fontWeight: 700, color: '#059669', background: '#ECFDF5', padding: '2px 8px', borderRadius: '999px' }}>
                              {editSelectedCities.length} {editSelectedCities.length === 1 ? 'city' : 'cities'}
                            </span>
                            {editSelectedCities.length > 0 && (
                              <button
                                type="button"
                                onClick={() => setEditSelectedCities([])}
                                style={{ border: 'none', background: 'transparent', color: '#DC2626', fontSize: '11px', fontWeight: 700, cursor: 'pointer', padding: 0 }}
                              >
                                Clear
                              </button>
                            )}
                          </span>
                        </label>
                        <div
                          onClick={() => setEditCityDropdownOpen(true)}
                          style={{
                            minHeight: '42px',
                            maxHeight: '128px',
                            overflowY: 'auto',
                            padding: '6px 10px',
                            border: editCityDropdownOpen ? '1.5px solid #2563EB' : '1px solid #CBD5E1',
                            borderRadius: '8px',
                            background: '#FFFFFF',
                            display: 'flex',
                            flexWrap: 'wrap',
                            alignItems: 'center',
                            gap: '6px',
                            cursor: 'text',
                          }}
                        >
                          {editSelectedCities.map((ct) => (
                            <span
                              key={ct}
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '6px',
                                padding: '4px 9px',
                                borderRadius: '6px',
                                background: '#F1F5F9',
                                border: '1px solid #CBD5E1',
                                color: '#1E293B',
                                fontSize: '12.5px',
                                fontWeight: 600,
                              }}
                            >
                              <button
                                type="button"
                                onClick={(ev) => {
                                  ev.stopPropagation();
                                  toggleEditCity(ct);
                                }}
                                style={{ border: 'none', background: 'transparent', color: '#64748B', cursor: 'pointer', padding: 0, lineHeight: 1, fontSize: '14px', fontWeight: 700 }}
                              >
                                ×
                              </button>
                              <span>{ct}</span>
                            </span>
                          ))}
                          <input
                            type="text"
                            value={editCitySearch}
                            onFocus={() => setEditCityDropdownOpen(true)}
                            onChange={(e) => {
                              setEditCitySearch(e.target.value);
                              setEditCityDropdownOpen(true);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' && editCitySearch.trim()) {
                                e.preventDefault();
                                const top = filteredEditCities[0];
                                if (top) toggleEditCity(top.city, top.state);
                                else toggleEditCity(editCitySearch.trim());
                                setEditCitySearch('');
                              } else if (e.key === 'Backspace' && !editCitySearch && editSelectedCities.length > 0) {
                                toggleEditCity(editSelectedCities[editSelectedCities.length - 1]);
                              }
                            }}
                            placeholder={editSelectedCities.length === 0 ? 'Type any Indian city (e.g. Surat, Mumbai...)' : 'Search & add city...'}
                            style={{ flex: 1, minWidth: '140px', border: 'none', outline: 'none', fontSize: '13px', padding: '4px 2px', background: 'transparent' }}
                          />
                        </div>
                        {editCityDropdownOpen && (
                          <div
                            style={{
                              position: 'absolute',
                              top: '100%',
                              left: 0,
                              right: 0,
                              marginTop: '4px',
                              background: '#FFFFFF',
                              border: '1px solid #CBD5E1',
                              borderRadius: '10px',
                              boxShadow: '0 10px 25px rgba(15, 23, 42, 0.14)',
                              maxHeight: '210px',
                              overflowY: 'auto',
                              zIndex: 80,
                            }}
                          >
                            {filteredEditCities.length === 0 ? (
                              <div style={{ padding: '10px 12px', fontSize: '12.5px', color: '#64748B' }}>No matching city found</div>
                            ) : (
                              filteredEditCities.map((item) => {
                                const isPicked = editSelectedCities.some((c) => c.toLowerCase() === item.city.toLowerCase());
                                return (
                                  <div
                                    key={`${item.city}-${item.state}`}
                                    onMouseDown={(ev) => {
                                      ev.preventDefault();
                                      toggleEditCity(item.city, item.state);
                                    }}
                                    style={{
                                      padding: '8px 12px',
                                      fontSize: '13px',
                                      cursor: 'pointer',
                                      display: 'flex',
                                      alignItems: 'center',
                                      justifyContent: 'space-between',
                                      background: isPicked ? '#ECFDF5' : '#FFFFFF',
                                      color: isPicked ? '#047857' : '#1E293B',
                                      fontWeight: isPicked ? 700 : 500,
                                      borderBottom: '1px solid #F1F5F9',
                                    }}
                                  >
                                    <span>
                                      {item.city}{' '}
                                      <span style={{ fontSize: '11.5px', color: '#64748B', fontWeight: 500 }}>({item.state})</span>
                                    </span>
                                    {isPicked && <span style={{ fontSize: '12px', fontWeight: 700 }}>✓ Selected</span>}
                                  </div>
                                );
                              })
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="form-group">
                      <label className="form-label">Class / Grade</label>
                      <select
                        className="form-control"
                        value={editForm.admissionClass}
                        onChange={(e) => setEditForm((p) => ({ ...p, admissionClass: e.target.value }))}
                      >
                        <option value="">Select</option>
                        {masterOpts.classes.map((c) => (
                          <option key={c} value={c}>{c}</option>
                        ))}
                      </select>
                    </div>
                    <div className="form-group">
                      <label className="form-label">Board</label>
                      <select
                        className="form-control"
                        value={editForm.board}
                        onChange={(e) => setEditForm((p) => ({ ...p, board: e.target.value }))}
                      >
                        {masterOpts.boards.map((b) => (
                          <option key={b} value={b}>{b}</option>
                        ))}
                      </select>
                    </div>

                    {/* Reminder / Alternative City Note Box */}
                    <div
                      style={{
                        gridColumn: '1 / -1',
                        padding: '14px',
                        borderRadius: '10px',
                        background: '#FFFBEB',
                        border: '1.5px solid #FCD34D',
                      }}
                    >
                      <div style={{ fontSize: '13px', fontWeight: 800, color: '#92400E', marginBottom: '8px' }}>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                          <CrmIcon name="bell" size={13} color="#92400E" /> Add Reminder / Alternative City School Note (Saves to Reminders &amp; Lead History)
                        </span>
                      </div>
                      <div className="add-detail-grid">
                        <div className="form-group" style={{ gridColumn: '1 / -1', marginBottom: '8px' }}>
                          <label className="form-label">Reminder Note (e.g. Surat mein 2 Lakh budget ka school available hai)</label>
                          <textarea
                            className="form-control"
                            rows={3}
                            placeholder="Write reminder note for parent follow-up (e.g. Mumbai mein 2L school nahi hai, Surat mein school hai — call tomorrow)..."
                            value={reminderNote}
                            onChange={(e) => setReminderNote(e.target.value)}
                          />
                        </div>
                        <div className="form-group" style={{ marginBottom: 0 }}>
                          <label className="form-label">Reminder Date &amp; Time</label>
                          <input
                            type="datetime-local"
                            className="form-control"
                            value={reminderDate}
                            onChange={(e) => setReminderDate(e.target.value)}
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                </form>
              )}
            </div>

            <div className="modal-footer" style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
              <button type="button" className="btn btn-outline" onClick={() => setSelectedLead(null)}>
                Close
              </button>
              {modalMode === 'edit' && (
                <button
                  type="submit"
                  form="student-detail-edit-form"
                  className="btn btn-primary"
                  disabled={saving}
                >
                  {saving ? 'Saving...' : 'Save Changes & Reminder'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
      {fullEditLead && (
        <EditLeadModal
          lead={fullEditLead}
          zIndex={2300}
          onClose={() => setFullEditLead(null)}
          onRefresh={onRefresh}
          onShowToast={onShowToast}
        />
      )}
    </div>
  );
}
