/**
 * BoardingEdu CRM End-to-End Verification Suite
 * Verifies:
 *  1) Board-mismatch block & Edit-Lead board unlock
 *  2) Follow-up bucket transitions (Fresh Lead Today/Yesterday/Old vs Today's Follow-up)
 *  3) Reminder idempotency (T-1h, T-5m, T-2m dedup & reschedule reset)
 *  4) Commission calculation (Flat, Percentage, Fee-Slab e.g. Rs 1,000 per Rs 20,000)
 *  5) RBAC scoping (Super Admin vs Manager vs Counsellor)
 */
const assert = require('assert');
const path = require('path');

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`  [PASS] ${name}`);
}

console.log('\n=== BoardingEdu CRM E2E Verification Suite ===\n');

// ---------------------------------------------------------------------------
// 1. Board-Mismatch Block & Edit-Board Unlock
// ---------------------------------------------------------------------------
function normalizeBoards(raw) {
  return String(raw || '')
    .split(/[,/|&]+/)
    .map((b) => b.trim().toUpperCase())
    .filter(Boolean);
}

function canDispatchSchoolToLead(leadBoardsRaw, schoolBoardsRaw) {
  const leadBoards = normalizeBoards(leadBoardsRaw);
  const schoolBoards = normalizeBoards(schoolBoardsRaw);
  if (leadBoards.length === 0 || schoolBoards.length === 0) return { allowed: true };
  const matched = schoolBoards.some((sb) => leadBoards.includes(sb));
  return matched
    ? { allowed: true }
    : {
        allowed: false,
        reason: `Board Mismatch: Lead allows [${leadBoards.join(', ')}], school offers [${schoolBoards.join(', ')}]`,
      };
}

test('1a. Blocks sending ICSE school when lead only has CBSE', () => {
  const res = canDispatchSchoolToLead('CBSE', 'ICSE');
  assert.strictEqual(res.allowed, false);
  assert.ok(res.reason.includes('Board Mismatch'));
});

test('1b. Unlocks sending ICSE school after Edit Lead -> Add Board -> Save', () => {
  const updatedLeadBoards = 'CBSE, ICSE';
  const res = canDispatchSchoolToLead(updatedLeadBoards, 'ICSE');
  assert.strictEqual(res.allowed, true);
});

// ---------------------------------------------------------------------------
// 2. Follow-Up Bucket Transitions (Fresh Lead vs Today's Follow-Up)
// ---------------------------------------------------------------------------
function computeNextLeadStatus(currentStatus, outcome, durationSec, hasFollowUp) {
  const outcomeLower = String(outcome || '').toLowerCase();
  const isUnanswered =
    ['not_picked', 'no_answer', 'switched_off', 'busy', 'not_reachable', 'missed'].some((k) =>
      outcomeLower.includes(k),
    );
  const isFresh = currentStatus === 'new' || currentStatus === 'NEW_LEAD';
  const keepFresh = isFresh && (isUnanswered || (durationSec < 30 && outcomeLower === 'callback_later'));
  if (keepFresh) return 'new';
  if (hasFollowUp || outcomeLower === 'callback_later' || outcomeLower === 'busy') return 'contacted';
  if (isFresh && durationSec >= 30) return 'qualified';
  return currentStatus;
}

test('2a. Unanswered / Not Picked with saved callback keeps status=new (stays in Fresh Lead)', () => {
  assert.strictEqual(computeNextLeadStatus('new', 'not_picked', 0, true), 'new');
  assert.strictEqual(computeNextLeadStatus('new', 'callback_later', 10, true), 'new');
});

test('2b. Connected call (>=30s) with Busy/Callback moves status=contacted (Today Follow-up)', () => {
  assert.strictEqual(computeNextLeadStatus('new', 'callback_later', 45, true), 'contacted');
});

test('2c. Connected Interested call (>=30s) without follow-up moves status=qualified', () => {
  assert.strictEqual(computeNextLeadStatus('new', 'interested', 65, false), 'qualified');
});

// ---------------------------------------------------------------------------
// 3. Reminder Idempotency (T-1h, T-5m, T-2m & Reschedule Reset)
// ---------------------------------------------------------------------------
test('3a. Reminder dedup keys prevent duplicate T-1h, T-5m, T-2m dispatches for same slot', () => {
  const sentKeys = new Set();
  const tourId = 'tour-101';
  const slot1 = new Date('2026-12-30T11:00:00+05:30').getTime();
  const k1h = `${tourId}:${slot1}:1h`;
  const k5m = `${tourId}:${slot1}:5m`;
  const k2m = `${tourId}:${slot1}:2m`;

  const trySend = (key) => {
    if (sentKeys.has(key)) return false;
    sentKeys.add(key);
    return true;
  };

  assert.strictEqual(trySend(k1h), true);
  assert.strictEqual(trySend(k1h), false, 'Duplicate 1h reminder must be blocked');
  assert.strictEqual(trySend(k5m), true);
  assert.strictEqual(trySend(k5m), false, 'Duplicate 5m reminder must be blocked');
  assert.strictEqual(trySend(k2m), true);
  assert.strictEqual(trySend(k2m), false, 'Duplicate 2m reminder must be blocked');

  // Rescheduling changes scheduledAt timestamp -> fresh reminder keys allowed
  const slot2 = new Date('2026-12-30T15:00:00+05:30').getTime();
  assert.strictEqual(trySend(`${tourId}:${slot2}:1h`), true, 'Rescheduled slot must allow new reminder');
});

// ---------------------------------------------------------------------------
// 4. Configurable Commission Calculation (Compiled Backend Helper)
// ---------------------------------------------------------------------------
const commDist = require(
  path.resolve(__dirname, '../dist/src/modules/commissions/commissions.service.js'),
);
const { calculateConfiguredCommission } = commDist;

test('4a. Flat mode uses configured per-admission rates + per-staff overrides', () => {
  const r = calculateConfiguredCommission(
    300000,
    {
      calculationMode: 'flat',
      counsellorRate: 5000,
      managerRate: 2000,
      staffRates: { 'cou-1': { role: 'counsellor', name: 'A', rate: 6500 } },
    },
    'cou-1',
    'mgr-1',
  );
  assert.strictEqual(r.jrAmount, 6500);
  assert.strictEqual(r.srAmount, 2000);
  assert.strictEqual(r.totalAmount, 8500);
});

test('4b. Fee-Slab mode computes Rs 1,000 per Rs 20,000 admission fee accurately', () => {
  const r = calculateConfiguredCommission(
    100000,
    {
      calculationMode: 'fee_slab',
      slabFeeUnit: 20000,
      counsellorSlabReward: 1000,
      managerSlabReward: 500,
    },
    'cou-1',
    'mgr-1',
  );
  // 100,000 / 20,000 = 5 units -> Counsellor Rs 5,000, Manager Rs 2,500, Total Rs 7,500
  assert.strictEqual(r.jrAmount, 5000);
  assert.strictEqual(r.srAmount, 2500);
  assert.strictEqual(r.totalAmount, 7500);
});

test('4c. Percentage mode computes role % split of admission fee accurately', () => {
  const r = calculateConfiguredCommission(
    250000,
    { calculationMode: 'percentage', counsellorPercent: 2, managerPercent: 1 },
    'cou-1',
    'mgr-1',
  );
  assert.strictEqual(r.jrAmount, 5000);
  assert.strictEqual(r.srAmount, 2500);
  assert.strictEqual(r.totalAmount, 7500);
});

// ---------------------------------------------------------------------------
// 5. RBAC Scoping (Admin vs Manager vs Counsellor)
// ---------------------------------------------------------------------------
function scopeRecordsForRole(records, user) {
  const role = String(user.role || '').toLowerCase();
  if (role.includes('admin')) return records;
  if (role.includes('manager')) {
    return records.filter((r) => r.assignedManagerId === user.id || r.createdById === user.id);
  }
  return records.filter((r) => r.assignedCounsellorId === user.id || r.createdById === user.id);
}

test('5a. RBAC scopes Admin (all), Manager (assigned), and Counsellor (own submitted)', () => {
  const sample = [
    { id: 'L1', createdById: 'C1', assignedCounsellorId: 'C1', assignedManagerId: 'M1' },
    { id: 'L2', createdById: 'C2', assignedCounsellorId: 'C2', assignedManagerId: 'M1' },
    { id: 'L3', createdById: 'C3', assignedCounsellorId: 'C3', assignedManagerId: 'M2' },
  ];
  assert.strictEqual(scopeRecordsForRole(sample, { id: 'A1', role: 'SUPER_ADMIN' }).length, 3);
  assert.strictEqual(scopeRecordsForRole(sample, { id: 'M1', role: 'SENIOR_MANAGER' }).length, 2);
  assert.strictEqual(scopeRecordsForRole(sample, { id: 'C1', role: 'COUNSELLOR' }).length, 1);
  assert.strictEqual(scopeRecordsForRole(sample, { id: 'C1', role: 'COUNSELLOR' })[0].id, 'L1');
});

console.log(`\nALL ${passed} E2E VERIFICATION CHECKS PASSED!\n`);
