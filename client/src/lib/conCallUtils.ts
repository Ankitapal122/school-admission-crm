export type ConCallMode = 'NORMAL_CALL' | 'WHATSAPP_CALL' | 'VIDEO_CALL' | 'SMS';

export type ConCallOutcome =
  | 'INTERESTED_VISIT'
  | 'PROCEED_ADMISSION'
  | 'FOLLOW_UP'
  | 'NOT_INTERESTED';

export interface ConCallFeedbackData {
  conCallMode?: ConCallMode;
  parentFeedback?: string;
  schoolFeedback?: string;
  outcome?: ConCallOutcome;
  notes?: string;
  completedAt?: string;
}

export const CONCALL_PREFIX = 'CONCALL_JSON:';

export const CONCALL_MODE_META: Record<
  ConCallMode,
  { label: string; shortLabel: string; icon: string; color: string; bg: string }
> = {
  NORMAL_CALL: {
    label: 'Normal Phone Call',
    shortLabel: 'Normal Call',
    icon: 'phone',
    color: '#0F766E',
    bg: '#CCFBF1',
  },
  WHATSAPP_CALL: {
    label: 'WhatsApp Con Call',
    shortLabel: 'WhatsApp Call',
    icon: 'whatsapp',
    color: '#15803D',
    bg: '#DCFCE7',
  },
  VIDEO_CALL: {
    label: 'Video Call (Meet / Zoom)',
    shortLabel: 'Video Call',
    icon: 'video',
    color: '#1D4ED8',
    bg: '#DBEAFE',
  },
  SMS: {
    label: 'SMS Invite & Call',
    shortLabel: 'SMS',
    icon: 'message-square',
    color: '#7C3AED',
    bg: '#F3E8FF',
  },
};

export const CONCALL_OUTCOME_META: Record<
  ConCallOutcome,
  { label: string; color: string; bg: string; border: string }
> = {
  INTERESTED_VISIT: {
    label: 'Interested — Next: Campus / Virtual Visit',
    color: '#1D4ED8',
    bg: '#EFF6FF',
    border: '#BFDBFE',
  },
  PROCEED_ADMISSION: {
    label: 'Proceed to Admission',
    color: '#166534',
    bg: '#F0FDF4',
    border: '#BBF7D0',
  },
  FOLLOW_UP: {
    label: 'Needs Follow-up',
    color: '#B45309',
    bg: '#FFFBEB',
    border: '#FDE68A',
  },
  NOT_INTERESTED: {
    label: 'Not Interested',
    color: '#991B1B',
    bg: '#FEF2F2',
    border: '#FECACA',
  },
};

export function parseConCallPayload(raw?: string | null): ConCallFeedbackData {
  if (!raw) return {};
  const str = String(raw).trim();
  try {
    if (str.startsWith(CONCALL_PREFIX)) {
      const parsed = JSON.parse(str.slice(CONCALL_PREFIX.length));
      if (parsed && typeof parsed === 'object') return parsed;
    } else if (str.startsWith('{') && str.endsWith('}')) {
      const parsed = JSON.parse(str);
      if (parsed && typeof parsed === 'object') return parsed;
    }
  } catch {
    // Fallback to plain text
  }
  return { notes: str, parentFeedback: str };
}

export function serializeConCallPayload(data: ConCallFeedbackData): string {
  return `${CONCALL_PREFIX}${JSON.stringify(data)}`;
}

export function cleanIndianPhone(raw?: string | null): string {
  return String(raw || '').replace(/\D/g, '').slice(-10);
}
