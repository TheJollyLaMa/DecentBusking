import { PINNER_POLICY } from './pinner-rewards.mjs';

const CHECK_GAP_MS = 3600000;
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
export const QUALIFICATION_EXPLAINER = [
  'Qualified means your approved node has, this New York week, passed enough independent checks to share the weekly pot.',
  `It needs all three: at least ${PINNER_POLICY.minimumChecks} checks (about one an hour), ${PINNER_POLICY.minimumAvailabilityBps / 100}% of them passing, and a passing check in the last 24 hours.`,
  'A pass rate is not judged until there are enough checks, so one early pass is progress, not a 100% score.',
];

// Weekly standing of one pinner, in plain words. `now` and `closeAt` are epoch ms.
export function pinnerQualification(pinner, { policy = PINNER_POLICY, now = Date.now(), closeAt = NaN } = {}) {
  const passed = pinner.successfulChecks || 0;
  const total = passed + (pinner.failedChecks || 0);
  const needChecks = policy.minimumChecks;
  const needPercent = policy.minimumAvailabilityBps / 100;
  const passPercent = total ? Math.floor(passed * 10000 / total) / 100 : 0;
  const checksLeft = Math.max(0, needChecks - total);
  const age = now - Date.parse(pinner.lastVerifiedAt);
  const freshPass = Number.isFinite(age) && age >= 0 && age <= policy.staleAfterMs;
  const base = { total, passed, needChecks, needPercent, passPercent, checksLeft, freshPass,
    meter: { value: Math.min(total, needChecks), max: needChecks } };
  if (pinner.status && pinner.status !== 'active') {
    return { ...base, state: 'paused', headline: `Node ${pinner.status}`, detail: 'Only approved, active nodes collect checks and share the pot.' };
  }
  if (pinner.qualified) {
    return { ...base, state: 'qualified', headline: `Qualified · ${plural(total, 'check')} · ${passPercent}% passing`,
      detail: 'You are in this week’s pot split.' };
  }
  if (checksLeft) {
    const next = Date.parse(pinner.nextCheckAt);
    const eta = (Number.isFinite(next) ? Math.max(next, now) : now) + (checksLeft - 1) * CHECK_GAP_MS;
    const late = Number.isFinite(closeAt) && eta > closeAt;
    const failed = total - passed;
    const allowed = needChecks - Math.ceil(needChecks * policy.minimumAvailabilityBps / 10000);
    // A pass rate over a handful of checks is noise, so collecting nodes see counts, not a percentage.
    return { ...base, state: 'collecting', reachableThisWeek: !late,
      headline: `${total} of ${needChecks} checks this week`,
      detail: `${plural(checksLeft, 'more check')} to go, about one an hour${failed ? `; ${failed} failed so far` : ''}. ` +
        `At ${needChecks} checks, up to ${allowed} may fail (${needPercent}% must pass).` +
        (late ? ' This week closes before then; the next full week is the first that can pay.' : '') };
  }
  if (passPercent < needPercent) {
    return { ...base, state: 'low', headline: `${passPercent}% passing · needs ${needPercent}%`,
      detail: 'Keep the node online and reachable. New passing checks raise the percentage.' };
  }
  return { ...base, state: 'stale', headline: 'Needs a passing check in the last 24 hours',
    detail: 'Your pass rate is fine, but the latest passing check is older than 24 hours.' };
}
