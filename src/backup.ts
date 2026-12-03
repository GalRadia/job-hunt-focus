import { DEFAULTS, LIMITS, MAX_SEEN, STATUSES, clamp, type Store, type Settings, type Position, type Todo, type Session, type Signal } from './types.js';
import { safeUrl } from './jobs.js';
import { cleanEmail } from './mail.js';
import { cleanDomain } from './rules.js';

/** Everything worth keeping. The timer is runtime state and isn't backed up. */
export type BackupData = Omit<Store, 'timer'>;
export const BACKUP_KEYS = ['settings', 'todos', 'sessions', 'positions', 'history', 'mail'] as const satisfies readonly (keyof BackupData)[];
export const MAX_BACKUP_BYTES = 5_000_000;
const APP = 'job-hunt-focus';

export function toBackup(data: BackupData, now = new Date()): string {
  return JSON.stringify({ app: APP, version: 1, exportedAt: now.toISOString(), data }, null, 2);
}

// A backup file is untrusted input: it may be hand-edited or not ours at all. Every value is rebuilt from
// checked fields (unknown keys, including __proto__, are dropped), URLs pass safeUrl, and sizes are capped.
const obj = (v: unknown): Record<string, unknown> | undefined =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : undefined);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const list = (v: unknown, max: number): unknown[] => (Array.isArray(v) ? v.slice(0, max) : []);
const SOURCES: Signal['source'][] = ['page', 'email', 'import', 'manual'];

function settings(v: unknown): Settings {
  const o = obj(v) ?? {};
  const s = structuredClone(DEFAULTS.settings);
  if (o.mode === 'blocklist' || o.mode === 'allowlist') s.mode = o.mode;
  if (typeof o.gmailAccount === 'string') s.gmailAccount = cleanEmail(o.gmailAccount.slice(0, 320));
  for (const k of ['blocklist', 'allowlist'] as const) {
    if (Array.isArray(o[k])) s[k] = [...new Set(list(o[k], 500).map((d) => cleanDomain(str(d, 300) ?? '')).filter(Boolean))];
  }
  for (const k of Object.keys(LIMITS) as (keyof typeof LIMITS)[]) {
    const n = num(o[k]);
    if (n !== undefined) s[k] = clamp(n, LIMITS[k]);
  }
  return s;
}

function signal(v: unknown): Signal | undefined {
  const o = obj(v);
  const text = str(o?.text, 300);
  if (!o || !text) return undefined;
  const s: Signal = { at: num(o.at) ?? 0, source: SOURCES.includes(o.source as Signal['source']) ? (o.source as Signal['source']) : 'manual', text, unseen: o.unseen === true };
  if (STATUSES.includes(o.suggest as Position['status'])) s.suggest = o.suggest as Position['status'];
  return s;
}

function position(v: unknown): Position | undefined {
  const o = obj(v);
  const id = str(o?.id, 100);
  const company = str(o?.company, 300) ?? '';
  const title = str(o?.title, 300) ?? '';
  if (!o || !id || !(company || title)) return undefined;
  const p: Position = {
    id, company, title,
    status: STATUSES.includes(o.status as Position['status']) ? (o.status as Position['status']) : 'saved',
    updatedAt: num(o.updatedAt) ?? 0,
    watch: o.watch === true,
    signals: list(o.signals, 10).map(signal).filter((s): s is Signal => !!s),
  };
  const url = safeUrl(str(o.url, 2048));
  if (url) p.url = url;
  for (const [k, max] of [['appliedOn', 50], ['notes', 10000], ['reflection', 10000], ['checkError', 200]] as const) {
    const t = str(o[k], max);
    if (t) p[k] = t;
  }
  const checked = num(o.lastChecked);
  if (checked !== undefined) p.lastChecked = checked;
  const interviewAt = num(o.interviewAt);
  if (interviewAt !== undefined) p.interviewAt = interviewAt;
  const c = obj(o.contact);
  const name = str(c?.name, 200);
  const email = cleanEmail(str(c?.email, 320));
  if (name || email) p.contact = { ...(name ? { name } : {}), ...(email ? { email } : {}) };
  return p;
}

function todo(v: unknown): Todo | undefined {
  const o = obj(v);
  const id = str(o?.id, 100);
  const text = str(o?.text, 1000);
  if (!o || !id || !text) return undefined;
  const t: Todo = { id, text, done: o.done === true };
  const url = safeUrl(str(o.url, 2048));
  if (url) t.url = url;
  const doneAt = num(o.doneAt);
  if (t.done && doneAt !== undefined) t.doneAt = doneAt;
  const positionId = str(o.positionId, 100);
  if (positionId) t.positionId = positionId;
  return t;
}

function session(v: unknown): Session | undefined {
  const o = obj(v);
  const id = str(o?.id, 100);
  const urls = list(o?.urls, 200).map((u) => safeUrl(str(u, 2048))).filter((u): u is string => !!u);
  if (!o || !id || !urls.length) return undefined;
  return { id, name: str(o.name, 200) || 'Session', urls, savedAt: num(o.savedAt) ?? 0 };
}

function history(v: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, n] of Object.entries(obj(v) ?? {}).slice(0, 5000)) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(k) && typeof n === 'number' && Number.isFinite(n)) out[k] = Math.min(10000, Math.max(0, Math.round(n)));
  }
  return out;
}

/** Keeps the first item for each id: two rows sharing an id would edit each other. */
function uniqueById<T extends { id: string }>(items: (T | undefined)[]): T[] {
  const seen = new Set<string>();
  return items.filter((x): x is T => !!x && !seen.has(x.id) && !!seen.add(x.id));
}

export type ParsedBackup =
  | { data: BackupData; counts: { positions: number; todos: number; sessions: number; days: number } }
  | { error: string };

export function parseBackup(text: string): ParsedBackup {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { error: "This file isn't a Job Hunt Focus backup." };
  }
  const o = obj(raw);
  if (o?.app !== APP || !obj(o.data)) return { error: "This file isn't a Job Hunt Focus backup." };
  if (o.version !== 1) return { error: 'This backup was made by a newer version. Update the extension, then try again.' };
  const d = obj(o.data)!;
  const data: BackupData = {
    settings: settings(d.settings),
    todos: uniqueById(list(d.todos, 5000).map(todo)),
    sessions: uniqueById(list(d.sessions, 500).map(session)),
    positions: uniqueById(list(d.positions, 5000).map(position)),
    history: history(d.history),
    mail: {
      lastCheck: num(obj(d.mail)?.lastCheck) ?? 0,
      seenIds: list(obj(d.mail)?.seenIds, MAX_SEEN).map((x) => str(x, 200)).filter((x): x is string => !!x),
    },
  };
  return {
    data,
    counts: { positions: data.positions.length, todos: data.todos.length, sessions: data.sessions.length, days: Object.keys(data.history).length },
  };
}
