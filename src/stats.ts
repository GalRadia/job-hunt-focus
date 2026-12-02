import type { Position } from './types.js';

const DAY = 86_400_000;
const REPLY = /^Moved to (Interview|Offer|Rejected)$/;

/** When the application was sent: the Applied date (YYYY-MM-DD at the start), else the move to Applied. */
export function appliedAt(p: Position): number | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(p.appliedOn ?? '');
  if (m) return new Date(+m[1], +m[2] - 1, +m[3]).getTime();
  return p.signals.findLast((s) => s.text === 'Moved to Applied')?.at;
}

/** The employer's first answer: the earliest move to Interview, Offer or Rejected, or an email update. */
function firstReplyAt(p: Position): number | undefined {
  return p.signals.findLast((s) => REPLY.test(s.text) || s.source === 'email')?.at;
}

export interface Stats {
  /** applications per 7-day window, oldest first; the last one ends today */
  weeks: { start: number; count: number }[];
  /** how many positions got at least this far */
  reached: { saved: number; applied: number; interview: number; offer: number };
  /** share of sent applications that got any answer (0..1), null before the first one */
  responseRate: number | null;
  /** median days from applying to the first answer, null when unknown */
  medianDays: number | null;
}

export function stats(positions: Position[], now: number, weeks = 8): Stats {
  const today = new Date(now);
  const end = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1).getTime(); // tomorrow 00:00
  const windows = Array.from({ length: weeks }, (_, i) => ({ start: end - (weeks - i) * 7 * DAY, count: 0 }));

  const movedTo = (p: Position, s: string) => p.signals.some((x) => x.text === `Moved to ${s}`);
  const interviewed = (p: Position) => p.status === 'interview' || p.status === 'offer' || movedTo(p, 'Interview') || movedTo(p, 'Offer');
  const sent = positions.filter((p) => appliedAt(p) !== undefined || ['applied', 'interview', 'offer'].includes(p.status));
  const answered = sent.filter((p) => ['interview', 'offer', 'rejected'].includes(p.status));
  const days: number[] = [];

  for (const p of sent) {
    const at = appliedAt(p);
    if (at === undefined) continue;
    const w = windows.find((x) => at >= x.start && at < x.start + 7 * DAY);
    if (w) w.count++;
    const reply = firstReplyAt(p);
    if (reply !== undefined && reply >= at) days.push((reply - at) / DAY);
  }
  days.sort((a, b) => a - b);
  const mid = days.length >> 1;

  return {
    weeks: windows,
    reached: {
      saved: positions.length,
      applied: sent.length,
      interview: positions.filter(interviewed).length,
      offer: positions.filter((p) => p.status === 'offer' || movedTo(p, 'Offer')).length,
    },
    responseRate: sent.length ? answered.length / sent.length : null,
    medianDays: days.length ? Math.round(days.length % 2 ? days[mid] : (days[mid - 1] + days[mid]) / 2) : null,
  };
}
