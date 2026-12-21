import React, { useEffect, useState } from 'react';
import CrmIcon from './CrmIcon';
import { apiCall } from '../lib/api';
import { useAuthStore } from '../stores/authStore';
import { hasRole } from '../lib/roles';

export interface CallRecordingItem {
  id: string;
  leadId: string;
  managerId: string;
  managerName: string;
  managerRole?: string;
  phoneNumber: string;
  audioUrl: string;
  durationSeconds: number;
  fileSizeKb: number;
  recordedAt: string;
}

export function isDirectAudioUrl(url?: string | null): boolean {
  if (!url) return false;
  const trimmed = String(url).trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('/api/calls/stream/') || trimmed.startsWith('blob:')) return true;
  return /\.(mp3|m4a|wav|aac|ogg|opus|webm|amr)(\?.*)?$/i.test(trimmed);
}

export function buildAudioStreamUrl(audioUrl?: string | null): string {
  if (!audioUrl) return '';
  if (/^https?:\/\//i.test(audioUrl)) return audioUrl;
  const token =
    useAuthStore.getState().accessToken ||
    localStorage.getItem('access_token') ||
    localStorage.getItem('crm_token') ||
    '';
  const sep = audioUrl.includes('?') ? '&' : '?';
  return token ? `${audioUrl}${sep}token=${encodeURIComponent(token)}` : audioUrl;
}

export function formatRecordingDuration(totalSec?: number | null): string {
  const s = Math.max(0, Math.round(Number(totalSec) || 0));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  if (mins > 0) return `${mins}m ${String(secs).padStart(2, '0')}s`;
  return `${secs}s`;
}

interface CallRecordingsDrawerProps {
  leadId: string | null;
  leadNumber?: string;
  studentName?: string;
  parentName?: string;
  phoneNumber?: string;
  onClose: () => void;
  onSaved?: () => void;
}

export default function CallRecordingsDrawer({
  leadId,
  leadNumber,
  studentName,
  parentName,
  phoneNumber,
  onClose,
  onSaved,
}: CallRecordingsDrawerProps) {
  const { user, previewRole, previewUser } = useAuthStore();
  const effectiveRole = previewRole || user?.role;
  const effectiveUserId = previewUser?.id || user?.id;
  const isAdmin = hasRole(effectiveRole, 'SUPER_ADMIN');
  const isManager = hasRole(effectiveRole, 'SENIOR_MANAGER', 'MANAGER') && !isAdmin;
  const [loading, setLoading] = useState(false);
  const [recordings, setRecordings] = useState<CallRecordingItem[]>([]);
  const [showAddBox, setShowAddBox] = useState(false);
  const [addMode, setAddMode] = useState<'link' | 'file'>('link');
  const [linkInput, setLinkInput] = useState('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [savingAdd, setSavingAdd] = useState(false);
  const [addError, setAddError] = useState('');

  const loadRecordings = () => {
    if (!leadId) return;
    setLoading(true);
    apiCall(`/calls/recordings/lead/${encodeURIComponent(leadId)}`, 'GET', null, { skipCache: true })
      .then((res) => {
        const data = res?.data || res || {};
        const list: CallRecordingItem[] = Array.isArray(data.recordings) ? data.recordings : [];
        // Admin sees all; Manager sees self + team Counsellors; Counsellor sees strictly ONLY own
        const scoped = isAdmin || isManager
          ? list
          : effectiveUserId
            ? list.filter((r) => r.managerId === effectiveUserId)
            : [];
        setRecordings(scoped);
      })
      .catch(() => {
        setRecordings([]);
      })
      .finally(() => {
        setLoading(false);
      });
  };

  useEffect(() => {
    if (!leadId) return;
    setShowAddBox(false);
    setLinkInput('');
    setSelectedFile(null);
    setAddError('');
    loadRecordings();
  }, [leadId, effectiveRole, effectiveUserId]);

  const handleAttachRecording = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!leadId) return;
    setAddError('');
    setSavingAdd(true);
    try {
      if (addMode === 'link') {
        const clean = linkInput.trim();
        if (!/^https?:\/\/.+/i.test(clean)) {
          setAddError('Please paste a valid recording link starting with http:// or https://');
          setSavingAdd(false);
          return;
        }
        await apiCall('/calls/add-link', 'POST', {
          leadId,
          recordingUrl: clean,
        });
      } else {
        if (!selectedFile) {
          setAddError('Please select an audio recording file from your phone or computer.');
          setSavingAdd(false);
          return;
        }
        const fd = new FormData();
        fd.append('file', selectedFile);
        fd.append('leadId', leadId);
        await apiCall('/calls/upload-crm', 'POST', fd);
      }
      setLinkInput('');
      setSelectedFile(null);
      setShowAddBox(false);
      loadRecordings();
      if (onSaved) onSaved();
    } catch (err: any) {
      setAddError(err?.message || 'Failed to save call recording.');
    } finally {
      setSavingAdd(false);
    }
  };

  if (!leadId) return null;

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 2500,
        background: 'rgba(15, 23, 42, 0.45)',
        backdropFilter: 'blur(2px)',
        display: 'flex',
        justifyContent: 'flex-end',
      }}
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: '500px',
          height: '100vh',
          background: '#FFFFFF',
          boxShadow: '-12px 0 36px rgba(15, 23, 42, 0.18)',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
        {/* Header */}
        <div
          style={{
            padding: '16px 20px',
            borderBottom: '1px solid #E2E8F0',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-start',
            gap: '12px',
            background: '#F8FAFC',
          }}
        >
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 800, color: '#0F172A' }}>
                Call Recordings
              </h3>
              <span
                style={{
                  fontSize: '11px',
                  fontWeight: 700,
                  padding: '2px 9px',
                  borderRadius: '999px',
                  background: '#DBEAFE',
                  color: '#1D4ED8',
                }}
              >
                {recordings.length} {recordings.length === 1 ? 'Call' : 'Calls'}
              </span>
              <button
                type="button"
                onClick={() => setShowAddBox((v) => !v)}
                style={{
                  fontSize: '11px',
                  fontWeight: 700,
                  padding: '3px 10px',
                  borderRadius: '999px',
                  border: '1px solid #2563EB',
                  background: showAddBox ? '#2563EB' : '#FFFFFF',
                  color: showAddBox ? '#FFFFFF' : '#2563EB',
                  cursor: 'pointer',
                }}
              >
                {showAddBox ? '× Close' : '+ Add Link / Audio'}
              </button>
            </div>
            <div style={{ fontSize: '12px', color: '#475569', marginTop: '4px', fontWeight: 600 }}>
              {studentName || 'Student'} {leadNumber ? `(${leadNumber})` : ''}
              {parentName ? ` • ${parentName}` : ''}
            </div>
            <div style={{ fontSize: '11.5px', color: '#64748B', fontFamily: 'monospace', marginTop: '2px' }}>
              {phoneNumber ? `${phoneNumber} • ` : ''}
              {isAdmin
                ? 'Admin View (All Managers & Counsellors)'
                : isManager
                  ? 'Manager View (My & Team Counsellor Calls)'
                  : 'My Call Recordings'}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            style={{
              width: '30px',
              height: '30px',
              borderRadius: '8px',
              border: '1px solid #CBD5E1',
              background: '#FFFFFF',
              color: '#475569',
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            <CrmIcon name="x" size={15} />
          </button>
        </div>

        {/* Body */}
        <div style={{ flex: 1, overflowY: 'auto', padding: '16px 20px' }}>
          {showAddBox && (
            <form
              onSubmit={handleAttachRecording}
              style={{
                marginBottom: '14px',
                padding: '12px 14px',
                borderRadius: '12px',
                border: '1px solid #BFDBFE',
                background: '#EFF6FF',
                display: 'flex',
                flexDirection: 'column',
                gap: '10px',
              }}
            >
              <div style={{ display: 'flex', gap: '6px' }}>
                <button
                  type="button"
                  onClick={() => {
                    setAddMode('link');
                    setAddError('');
                  }}
                  style={{
                    flex: 1,
                    padding: '5px 10px',
                    borderRadius: '8px',
                    fontSize: '12px',
                    fontWeight: 700,
                    cursor: 'pointer',
                    border: addMode === 'link' ? '1.5px solid #2563EB' : '1px solid #CBD5E1',
                    background: addMode === 'link' ? '#FFFFFF' : '#F8FAFC',
                    color: addMode === 'link' ? '#1D4ED8' : '#475569',
                  }}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '5px' }}>
                    <CrmIcon name="globe" size={13} /> Paste Recording Link
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAddMode('file');
                    setAddError('');
                  }}
                  style={{
                    flex: 1,
                    padding: '5px 10px',
                    borderRadius: '8px',
                    fontSize: '12px',
                    fontWeight: 700,
                    cursor: 'pointer',
                    border: addMode === 'file' ? '1.5px solid #2563EB' : '1px solid #CBD5E1',
                    background: addMode === 'file' ? '#FFFFFF' : '#F8FAFC',
                    color: addMode === 'file' ? '#1D4ED8' : '#475569',
                  }}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '5px' }}>
                    <CrmIcon name="upload" size={13} /> Upload Audio File
                  </span>
                </button>
              </div>

              {addMode === 'link' ? (
                <input
                  type="url"
                  className="form-control"
                  style={{ fontSize: '12.5px', background: '#FFFFFF' }}
                  placeholder="Paste Google Drive / Call Recorder link (https://...)"
                  value={linkInput}
                  onChange={(e) => setLinkInput(e.target.value)}
                  required
                />
              ) : (
                <input
                  type="file"
                  accept="audio/*,.mp3,.m4a,.wav,.aac,.ogg,.amr"
                  className="form-control"
                  style={{ fontSize: '12px', background: '#FFFFFF', padding: '6px' }}
                  onChange={(e) => setSelectedFile(e.target.files?.[0] || null)}
                />
              )}

              {addError && (
                <div style={{ fontSize: '11.5px', color: '#B91C1C', fontWeight: 700 }}>{addError}</div>
              )}

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                <button
                  type="button"
                  className="btn btn-sm btn-outline"
                  onClick={() => setShowAddBox(false)}
                >
                  Cancel
                </button>
                <button type="submit" disabled={savingAdd} className="btn btn-sm btn-primary">
                  {savingAdd ? 'Saving...' : addMode === 'link' ? 'Save Recording Link' : 'Upload & Compress'}
                </button>
              </div>
            </form>
          )}

          {loading ? (
            <div style={{ padding: '40px 16px', textAlign: 'center', color: '#64748B', fontSize: '13px' }}>
              Loading call recordings...
            </div>
          ) : recordings.length === 0 ? (
            <div
              style={{
                padding: '32px 20px',
                textAlign: 'center',
                borderRadius: '12px',
                border: '1px dashed #CBD5E1',
                background: '#F8FAFC',
              }}
            >
              <div style={{ fontSize: '13.5px', fontWeight: 700, color: '#334155' }}>
                Not Recorded
              </div>
              <div style={{ fontSize: '12px', color: '#64748B', marginTop: '6px', lineHeight: 1.5 }}>
                No call recordings saved for this parent yet. Click <strong>+ Add Link / Audio</strong> above to paste a 3rd-party recording link or upload a call audio file.
              </div>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              {recordings.map((rec, idx) => {
                const isDirect = isDirectAudioUrl(rec.audioUrl);
                const isCallerCouns = String(rec.managerRole || '').toLowerCase().includes('counsellor');
                return (
                  <div
                    key={rec.id}
                    style={{
                      border: '1px solid #E2E8F0',
                      borderRadius: '12px',
                      padding: '12px 14px',
                      background: '#FFFFFF',
                      boxShadow: '0 1px 2px rgba(15,23,42,0.04)',
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: '8px',
                        marginBottom: '8px',
                        flexWrap: 'wrap',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '7px' }}>
                        <span
                          style={{
                            fontSize: '10.5px',
                            fontWeight: 800,
                            padding: '2px 7px',
                            borderRadius: '6px',
                            background: '#EFF6FF',
                            color: '#1D4ED8',
                          }}
                        >
                          #{recordings.length - idx}
                        </span>
                        <span style={{ fontSize: '12.5px', fontWeight: 700, color: '#0F172A' }}>
                          {rec.managerName}
                        </span>
                        <span
                          style={{
                            fontSize: '10px',
                            fontWeight: 700,
                            padding: '1px 7px',
                            borderRadius: '999px',
                            background: isCallerCouns ? '#F3E8FF' : '#DBEAFE',
                            color: isCallerCouns ? '#7C3AED' : '#1D4ED8',
                          }}
                        >
                          {isCallerCouns ? 'Counsellor' : 'Manager'}
                        </span>
                      </div>
                      <span style={{ fontSize: '11px', color: '#64748B', fontWeight: 600 }}>
                        {rec.recordedAt
                          ? new Date(rec.recordedAt).toLocaleString('en-IN', {
                              day: '2-digit',
                              month: 'short',
                              year: 'numeric',
                              hour: '2-digit',
                              minute: '2-digit',
                              hour12: true,
                            })
                          : '—'}
                      </span>
                    </div>

                    <div
                      style={{
                        display: 'flex',
                        gap: '10px',
                        fontSize: '11.5px',
                        color: '#475569',
                        marginBottom: '10px',
                        flexWrap: 'wrap',
                      }}
                    >
                      <span>
                        Duration: <strong style={{ color: '#0F172A' }}>{formatRecordingDuration(rec.durationSeconds)}</strong>
                      </span>
                      {rec.fileSizeKb > 0 && (
                        <>
                          <span>•</span>
                          <span>
                            Size: <strong style={{ color: '#0F172A' }}>{rec.fileSizeKb} KB</strong>
                          </span>
                        </>
                      )}
                      <span>•</span>
                      <span style={{ fontFamily: 'monospace' }}>+91 {rec.phoneNumber}</span>
                    </div>

                    {isDirect ? (
                      <audio
                        controls
                        preload="none"
                        src={buildAudioStreamUrl(rec.audioUrl)}
                        style={{ width: '100%', height: '36px', borderRadius: '8px' }}
                      />
                    ) : (
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: '8px',
                          padding: '8px 10px',
                          borderRadius: '8px',
                          background: '#F8FAFC',
                          border: '1px solid #CBD5E1',
                          flexWrap: 'wrap',
                        }}
                      >
                        <span style={{ fontSize: '11.5px', color: '#475569', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '250px' }}>
                          <CrmIcon name="globe" size={11} /> {rec.audioUrl}
                        </span>
                        <a
                          href={rec.audioUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          style={{
                            padding: '5px 12px',
                            borderRadius: '7px',
                            background: '#2563EB',
                            color: '#FFFFFF',
                            fontSize: '11.5px',
                            fontWeight: 700,
                            textDecoration: 'none',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          ▶ Open Recording
                        </a>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
