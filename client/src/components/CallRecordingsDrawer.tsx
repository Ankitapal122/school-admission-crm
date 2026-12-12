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
  phoneNumber: string;
  audioUrl: string;
  durationSeconds: number;
  fileSizeKb: number;
  recordedAt: string;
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
}

export default function CallRecordingsDrawer({
  leadId,
  leadNumber,
  studentName,
  parentName,
  phoneNumber,
  onClose,
}: CallRecordingsDrawerProps) {
  const { user, previewRole, previewUser } = useAuthStore();
  const effectiveRole = previewRole || user?.role;
  const effectiveUserId = previewUser?.id || user?.id;
  const isAdmin = hasRole(effectiveRole, 'SUPER_ADMIN');
  const [loading, setLoading] = useState(false);
  const [recordings, setRecordings] = useState<CallRecordingItem[]>([]);

  useEffect(() => {
    if (!leadId) return;
    let active = true;
    setLoading(true);
    apiCall(`/calls/recordings/lead/${encodeURIComponent(leadId)}`)
      .then((res) => {
        if (!active) return;
        const data = res?.data || res || {};
        const list: CallRecordingItem[] = Array.isArray(data.recordings) ? data.recordings : [];
        // In non-Admin view (real login or Admin role-preview), show ONLY that staff member's own recordings
        const scoped = isAdmin
          ? list
          : effectiveUserId
            ? list.filter((r) => r.managerId === effectiveUserId)
            : [];
        setRecordings(scoped);
      })
      .catch(() => {
        if (active) setRecordings([]);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [leadId]);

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
          maxWidth: '490px',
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
            </div>
            <div style={{ fontSize: '12px', color: '#475569', marginTop: '4px', fontWeight: 600 }}>
              {studentName || 'Student'} {leadNumber ? `(${leadNumber})` : ''}
              {parentName ? ` • ${parentName}` : ''}
            </div>
            {phoneNumber && (
              <div style={{ fontSize: '11.5px', color: '#64748B', fontFamily: 'monospace', marginTop: '2px' }}>
                {phoneNumber} • {isAdmin ? 'Admin View (All Managers)' : 'My Call Recordings'}
              </div>
            )}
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
          {loading ? (
            <div style={{ padding: '40px 16px', textAlign: 'center', color: '#64748B', fontSize: '13px' }}>
              Loading call recordings...
            </div>
          ) : recordings.length === 0 ? (
            <div
              style={{
                padding: '36px 20px',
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
                No synced call recordings found for this parent yet. Once a manager calls from a synced Android device, the compressed recording will appear here automatically.
              </div>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              {recordings.map((rec, idx) => (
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
                    <span>•</span>
                    <span>
                      Size: <strong style={{ color: '#0F172A' }}>{rec.fileSizeKb} KB</strong>
                    </span>
                    <span>•</span>
                    <span style={{ fontFamily: 'monospace' }}>+91 {rec.phoneNumber}</span>
                  </div>

                  <audio
                    controls
                    preload="none"
                    src={buildAudioStreamUrl(rec.audioUrl)}
                    style={{ width: '100%', height: '36px', borderRadius: '8px' }}
                  />
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
