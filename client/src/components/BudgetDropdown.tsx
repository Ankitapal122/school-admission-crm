import React, { useEffect, useRef, useState } from 'react';
import { formatFeeWithRupee, parseCustomBudgetInput } from '../lib/formOptionsStore';

export interface CustomBudgetApplied {
  label: string;
  budgetMin: number;
  budgetMax: number;
}

interface BudgetDropdownProps {
  options: string[];
  value: string;
  customValue: string;
  customLabel?: string;
  customMin?: number | string;
  customMax?: number | string;
  placeholder?: string;
  allowEmpty?: boolean;
  emptyLabel?: string;
  formatOptions?: boolean;
  onChange: (val: string) => void;
  onApplyCustom: (custom: CustomBudgetApplied) => void;
}

export default function BudgetDropdown({
  options,
  value,
  customValue,
  customLabel = '',
  customMin = '',
  customMax = '',
  placeholder = '-- Select Annual Fee Budget --',
  allowEmpty = false,
  emptyLabel = '-- Select Annual Fee Budget --',
  formatOptions = false,
  onChange,
  onApplyCustom,
}: BudgetDropdownProps) {
  const [open, setOpen] = useState(false);
  const [customMode, setCustomMode] = useState(false);
  const [search, setSearch] = useState('');
  const [draftMin, setDraftMin] = useState('');
  const [draftMax, setDraftMax] = useState('');
  const [customError, setCustomError] = useState('');
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
        setCustomMode(false);
        setSearch('');
        setCustomError('');
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [open]);

  const isCustomApplied = value === customValue && Boolean(customLabel);

  const displayLabel = isCustomApplied
    ? customLabel
    : value === customValue
      ? '+ Custom Budget'
      : value
        ? formatOptions
          ? formatFeeWithRupee(value)
          : value
        : placeholder;

  const q = search.trim().toLowerCase();
  const filtered = options.filter((opt) => {
    if (!q) return true;
    const lbl = formatOptions ? formatFeeWithRupee(opt) : opt;
    return lbl.toLowerCase().includes(q) || opt.toLowerCase().includes(q);
  });

  const openCustomEntry = () => {
    setDraftMin(customMin ? String(customMin) : '');
    setDraftMax(customMax ? String(customMax) : '');
    setCustomError('');
    setCustomMode(true);
  };

  const handleApply = () => {
    const parsed = parseCustomBudgetInput(draftMin, draftMax);
    if (!parsed.valid) {
      setCustomError('Enter Min or Max budget (e.g. 340000 and 500000, or 3.4 and 5).');
      return;
    }
    onApplyCustom({
      label: parsed.label,
      budgetMin: parsed.budgetMin,
      budgetMax: parsed.budgetMax,
    });
    setCustomError('');
    setCustomMode(false);
    setOpen(false);
    setSearch('');
  };

  const appliedMinNum = Number(customMin || 0);
  const appliedMaxNum = Number(customMax || 0);

  return (
    <div ref={wrapRef} style={{ position: 'relative', width: '100%' }}>
      {/* Trigger Button (Step 3 Saved State shows green border + green check icon) */}
      <button
        type="button"
        className="form-control"
        onClick={() => {
          setOpen((prev) => !prev);
          setCustomMode(false);
          setCustomError('');
        }}
        style={{
          width: '100%',
          textAlign: 'left',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '8px',
          background: '#FFFFFF',
          cursor: 'pointer',
          color: value ? '#0F172A' : '#64748B',
          fontWeight: isCustomApplied ? 600 : 400,
          borderColor: isCustomApplied ? '#22C55E' : undefined,
          boxShadow: isCustomApplied ? '0 0 0 2px rgba(34, 197, 94, 0.16)' : undefined,
        }}
      >
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {displayLabel}
        </span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
          {isCustomApplied && (
            <span
              title="Custom budget applied"
              style={{
                width: '18px',
                height: '18px',
                borderRadius: '999px',
                background: '#22C55E',
                color: '#FFFFFF',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: '11px',
                fontWeight: 800,
                lineHeight: 1,
              }}
            >
              ✓
            </span>
          )}
          <span style={{ fontSize: '11px', color: '#64748B' }}>{open ? '▲' : '▼'}</span>
        </span>
      </button>

      {/* Step 3 Saved State Badge (below dropdown when custom range is applied) */}
      {isCustomApplied && !open && (appliedMinNum > 0 || appliedMaxNum > 0) && (
        <div
          style={{
            marginTop: '6px',
            display: 'inline-block',
            padding: '3px 9px',
            borderRadius: '5px',
            background: '#F1F5F9',
            border: '1px solid #E2E8F0',
            fontSize: '11.5px',
            fontWeight: 600,
            color: '#475569',
          }}
        >
          minBudget: {appliedMinNum.toLocaleString('en-IN')} | maxBudget: {appliedMaxNum.toLocaleString('en-IN')}
        </div>
      )}

      {/* Contained Dropdown Panel (Never overflows outside modal form) */}
      {open && (
        <div
          style={{
            marginTop: '5px',
            background: '#FFFFFF',
            border: '1px solid #CBD5E1',
            borderRadius: '8px',
            boxShadow: '0 8px 22px rgba(15, 23, 42, 0.12)',
            overflow: 'hidden',
            width: '100%',
            boxSizing: 'border-box',
          }}
        >
          {customMode ? (
            /* STEP 2: ENTER RANGE (Min (₹) / Max (₹) + Apply / Cancel) */
            <div style={{ padding: '12px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                    Min (₹)
                  </label>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    className="form-control"
                    style={{ fontSize: '13px', padding: '7px 10px' }}
                    placeholder="340000"
                    value={draftMin}
                    onChange={(e) => {
                      setDraftMin(e.target.value);
                      if (customError) setCustomError('');
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleApply();
                      }
                    }}
                    autoFocus
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                    Max (₹)
                  </label>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    className="form-control"
                    style={{ fontSize: '13px', padding: '7px 10px' }}
                    placeholder="500000"
                    value={draftMax}
                    onChange={(e) => {
                      setDraftMax(e.target.value);
                      if (customError) setCustomError('');
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleApply();
                      }
                    }}
                  />
                </div>
              </div>

              {customError && (
                <div style={{ fontSize: '11.5px', color: '#DC2626', fontWeight: 600 }}>
                  {customError}
                </div>
              )}

              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <button
                  type="button"
                  onClick={handleApply}
                  style={{
                    background: '#1D4ED8',
                    color: '#FFFFFF',
                    border: 'none',
                    borderRadius: '6px',
                    padding: '7px 16px',
                    fontSize: '12.5px',
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  Apply
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCustomMode(false);
                    setCustomError('');
                  }}
                  style={{
                    background: 'transparent',
                    color: '#475569',
                    border: 'none',
                    padding: '7px 10px',
                    fontSize: '12.5px',
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            /* STEP 1: SEARCH + + CUSTOM BUDGET + SERIAL FEE RANGES */
            <>
              <div style={{ padding: '6px 8px', borderBottom: '1px solid #E2E8F0', background: '#F8FAFC' }}>
                <input
                  type="text"
                  className="form-control"
                  style={{ fontSize: '12px', padding: '5px 8px' }}
                  placeholder="Search fee range..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  autoFocus
                />
              </div>

              {/* Pinned + Custom Budget button (always visible even when scrolling fee ranges) */}
              <button
                type="button"
                onClick={openCustomEntry}
                style={{
                  width: '100%',
                  textAlign: 'left',
                  padding: '8px 12px',
                  border: 'none',
                  borderBottom: '1px solid #CBD5E1',
                  background: value === customValue ? '#EFF6FF' : '#F8FAFC',
                  color: '#0369A1',
                  fontSize: '12.5px',
                  fontWeight: 700,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                }}
              >
                <span>+ Custom Budget</span>
                <span style={{ fontSize: '10.5px', fontWeight: 600, color: '#64748B' }}>Enter custom ₹ range</span>
              </button>

              <div style={{ maxHeight: '175px', overflowY: 'auto' }}>

                {allowEmpty && (
                  <button
                    type="button"
                    onClick={() => {
                      onChange('');
                      setOpen(false);
                      setSearch('');
                    }}
                    style={{
                      width: '100%',
                      textAlign: 'left',
                      padding: '7px 12px',
                      border: 'none',
                      borderBottom: '1px solid #F1F5F9',
                      background: !value ? '#EFF6FF' : '#FFFFFF',
                      color: '#64748B',
                      fontSize: '12.5px',
                      cursor: 'pointer',
                    }}
                  >
                    {emptyLabel}
                  </button>
                )}

                {filtered.map((opt) => {
                  const lbl = formatOptions ? formatFeeWithRupee(opt) : opt;
                  const isSelected = value === opt;
                  return (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => {
                        onChange(opt);
                        setOpen(false);
                        setSearch('');
                      }}
                      style={{
                        width: '100%',
                        textAlign: 'left',
                        padding: '7px 12px',
                        border: 'none',
                        borderBottom: '1px solid #F8FAFC',
                        background: isSelected ? '#DBEAFE' : '#FFFFFF',
                        color: isSelected ? '#1D4ED8' : '#1E293B',
                        fontSize: '12.5px',
                        fontWeight: isSelected ? 700 : 500,
                        cursor: 'pointer',
                      }}
                    >
                      {lbl}
                    </button>
                  );
                })}

                {filtered.length === 0 && (
                  <div style={{ padding: '10px 12px', fontSize: '12px', color: '#64748B', textAlign: 'center' }}>
                    No matching range — click &quot;+ Custom Budget&quot; above.
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
