export type Mode = 'blocklist' | 'allowlist';
export type Phase = 'idle' | 'focus' | 'break';

export type Status = 'saved' | 'applied' | 'interview' | 'offer' | 'rejected' | 'closed';
export const STATUSES: Status[] = ['saved', 'applied', 'interview', 'offer', 'rejected', 'closed'];
export const STATUS_LABEL: Record<Status, string> = {
  saved: 'Saved', applied: 'Applied', interview: 'Interview', offer: 'Offer', rejected: 'Rejected', closed: 'Closed',
};

export interface Signal {
  at: number;
  source: 'page' | 'email' | 'import' | 'manual';
  text: string;
  unseen: boolean;
  /** a status this update points to (from an email); the tracker offers to apply it */
  suggest?: Status;
}

export interface Contact { name?: string; email?: string }

export interface Position {
  id: string;
  company: string;
  title: string;
  url?: string;
  status: Status;
  /** kept as written in the imported sheet */
  appliedOn?: string;
  notes?: string;
  /** "What would I do better next time?" — written when a position is Rejected */
  reflection?: string;
  /** bumped only by status changes, so editing text doesn't reorder the table */
  updatedAt: number;
  /** check the posting page in the background */
  watch: boolean;
  lastChecked?: number;
  checkError?: string;
  /** newest first, max 10 */
  signals: Signal[];
  /** epoch ms; reminders fire the morning of and an hour before */
  interviewAt?: number;
  /** recruiter or hiring manager; the email also helps match replies to this position */
  contact?: Contact;
}

export interface Todo { id: string; text: string; url?: string; done: boolean; doneAt?: number; positionId?: string }
export interface Session { id: string; name: string; urls: string[]; savedAt: number }
export interface Timer { phase: Phase; endsAt: number }
export interface Settings {
  mode: Mode;
  blocklist: string[];
  allowlist: string[];
  focusMin: number;
  breakMin: number;
  dailyGoal: number;
  watchEveryMin: number;
  /** the Gmail address to scan when the browser is signed in to several ('' = the first) */
  gmailAccount: string;
  /** how many days back a Gmail scan searches */
  mailLookbackDays: number;
  /** an Applied position with no news for this many days gets a follow-up nudge */
  followUpDays: number;
}

/** [min, max] for each numeric setting: the options form and backup restore both clamp to these. */
export const LIMITS = {
  focusMin: [1, 240],
  breakMin: [1, 120],
  dailyGoal: [1, 50],
  watchEveryMin: [30, 1440],
  mailLookbackDays: [7, 180],
  followUpDays: [2, 60],
} as const satisfies Partial<Record<keyof Settings, readonly [number, number]>>;

/** Gmail result rows remembered as checked: more than one scan reads (500). */
export const MAX_SEEN = 1000;

export function clamp(n: number, [min, max]: readonly [number, number]): number {
  return Math.min(max, Math.max(min, Math.round(n) || min));
}

export interface Store {
  settings: Settings;
  timer: Timer;
  todos: Todo[];
  sessions: Session[];
  positions: Position[];
  /** completed todos + positions moved to Applied, per local day, key YYYY-MM-DD */
  history: Record<string, number>;
  /** Gmail scan state: keys (thread + date) of result rows already looked at, newest first (max MAX_SEEN) */
  mail: { lastCheck: number; seenIds: string[] };
}

export const DEFAULTS: Store = {
  settings: {
    mode: 'blocklist',
    blocklist: ['youtube.com', 'facebook.com', 'instagram.com', 'tiktok.com', 'x.com', 'reddit.com', 'netflix.com'],
    allowlist: [
      'linkedin.com', 'indeed.com', 'glassdoor.com', 'github.com',
      'mail.google.com', 'docs.google.com', 'drive.google.com', 'calendar.google.com',
    ],
    focusMin: 25,
    breakMin: 5,
    dailyGoal: 5,
    watchEveryMin: 180,
    gmailAccount: '',
    mailLookbackDays: 30,
    followUpDays: 7,
  },
  timer: { phase: 'idle', endsAt: 0 },
  todos: [],
  sessions: [],
  positions: [],
  history: {},
  mail: { lastCheck: 0, seenIds: [] },
};
