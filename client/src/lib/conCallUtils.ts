export type ConCallMode = 'NORMAL_CALL' | 'WHATSAPP_CALL' | 'VIDEO_CALL' | 'SMS';

export type ConCallOutcome =
  | 'INTERESTED_VISIT'
  | 'PROCEED_ADMISSION'
  | 'FOLLOW_UP'
  | 'SUGGEST_ANOTHER_SCHOOL'
  | 'NOT_INTERESTED'
  | 'CALL_INCOMPLETE';

export type InlineVisitMode = 'ONLINE_ZOOM' | 'OFFLINE_CAMPUS';
export type InlineVisitStatus = 'SCHEDULED' | 'COMPLETED' | 'NO_SHOW' | 'RESCHEDULED';
export type InlineVisitParentRating = 'LIKED' | 'AVERAGE' | 'NOT_INTERESTED';
export type InlineVisitSchoolResponse = 'SELECTED' | 'SEAT_AVAILABLE' | 'REJECTED' | 'WAITING';
export type InlineVisitFinalDecision =
  | 'ADMISSION_CONFIRMED'
  | 'NEED_SECOND_VISIT'
  | 'TRY_ANOTHER_SCHOOL';

export interface InlineVisitData {
  mode?: InlineVisitMode;
  scheduledAt?: string;
  status?: InlineVisitStatus;
  parentRating?: InlineVisitParentRating;
  parentNote?: string;
  schoolResponse?: InlineVisitSchoolResponse;
  schoolNote?: string;
  finalDecision?: InlineVisitFinalDecision;
  alternativeSchoolId?: string;
  alternativeSchoolName?: string;
  updatedAt?: string;
}

export interface ConCallFeedbackData {
  conCallMode?: ConCallMode;
  parentFeedback?: string;
  schoolFeedback?: string;
  parentConcerns?: string[];
  schoolRemarks?: string[];
  outcome?: ConCallOutcome;
  alternativeSchoolId?: string;
  alternativeSchoolName?: string;
  callDurationSec?: number;
  notes?: string;
  completedAt?: string;
  visit?: InlineVisitData;
}

export const PARENT_CONCERN_TAGS = [
  'Fee / Budget High',
  'Distance / Location',
  'Hostel / Food Quality',
  'Board Mismatch',
  'Infrastructure / Facilities',
  'Parent Disliked School',
  'None / Liked School',
] as const;

export const SCHOOL_REMARK_TAGS = [
  'Seat Available',
  'Seat Full / No Vacancy',
  'Academic / Age Criteria Issue',
  'Fee Discount Denied',
  'Document Pending',
  'All Clear',
] as const;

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
  { label: string; icon: string; color: string; bg: string; border: string }
> = {
  INTERESTED_VISIT: {
    label: 'Interested — Next: Campus / Virtual Visit',
    icon: 'calendar',
    color: '#1D4ED8',
    bg: '#EFF6FF',
    border: '#BFDBFE',
  },
  PROCEED_ADMISSION: {
    label: 'Liked School — Book Online / Offline Visit First',
    icon: 'check-circle',
    color: '#166534',
    bg: '#F0FDF4',
    border: '#BBF7D0',
  },
  FOLLOW_UP: {
    label: 'Needs Follow-up',
    icon: 'clock',
    color: '#B45309',
    bg: '#FFFBEB',
    border: '#FDE68A',
  },
  SUGGEST_ANOTHER_SCHOOL: {
    label: 'Suggest Another School (Parent Disliked / Switch)',
    icon: 'check-circle',
    color: '#1D4ED8',
    bg: '#EFF6FF',
    border: '#2563EB',
  },
  NOT_INTERESTED: {
    label: 'Not Interested (Lead Closed)',
    icon: 'x',
    color: '#991B1B',
    bg: '#FEF2F2',
    border: '#FECACA',
  },
  CALL_INCOMPLETE: {
    label: 'Call Incomplete / Redial Needed',
    icon: 'phone',
    color: '#475569',
    bg: '#F8FAFC',
    border: '#CBD5E1',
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
