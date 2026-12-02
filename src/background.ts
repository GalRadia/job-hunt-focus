import { get, set, addJobFromTab, markSeen, updatePosition } from './storage.js';
import { buildRules, RULE_ID } from './rules.js';
import { minutesLeft } from './dom.js';
import { htmlToLines, isClosed, isPublicWebUrl, newSignal, originPattern, MAX_HTML, NEEDS_ACCESS } from './jobs.js';
import { emailUpdate, gmailQuery } from './mail.js';
import type { Phase, Timer } from './types.js';

const IDLE: Timer = { phase: 'idle', endsAt: 0 };

// ---------- focus timer + blocking ----------

async function applyBlocking(on: boolean) {
  const s = await get('settings');
  const addRules = on ? buildRules(s.mode, s.mode === 'blocklist' ? s.blocklist : s.allowlist) : [];
  try {
    await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: [RULE_ID], addRules });
  } catch (e) {
    // Never fail silently: the user would think they're protected while nothing is blocked.
    console.error('Blocking rule rejected', e);
    notify("Blocking couldn't start", 'Check the site lists in Settings for typos, then start the session again.');
  }
}

async function updateBadge() {
  const t = await get('timer');
  await chrome.action.setBadgeText({ text: t.phase === 'idle' ? '' : String(minutesLeft(t.endsAt)) });
  await chrome.action.setBadgeBackgroundColor({ color: t.phase === 'focus' ? '#1f6f50' : '#b7862b' });
}

async function setTimer(t: Timer) {
  await set('timer', t);
  // Only the timer's own alarms: clearAll() would also kill the posting-watch alarm.
  await Promise.all([chrome.alarms.clear('phase-end'), chrome.alarms.clear('tick')]);
  if (t.phase !== 'idle') {
    await chrome.alarms.create('phase-end', { when: t.endsAt });
    await chrome.alarms.create('tick', { periodInMinutes: 1 });
  }
  await applyBlocking(t.phase === 'focus');
  await updateBadge();
}

async function startPhase(phase: Exclude<Phase, 'idle'>) {
  const s = await get('settings');
  const min = phase === 'focus' ? s.focusMin : s.breakMin;
  await setTimer({ phase, endsAt: Date.now() + min * 60000 });
}

function notify(title: string, message: string, id?: string) {
  const opts: chrome.notifications.NotificationCreateOptions = { type: 'basic', iconUrl: 'icons/icon-128.png', title, message };
  if (id) chrome.notifications.create(id, opts);
  else chrome.notifications.create(opts);
}

// ---------- posting watch ----------

async function ensureWatchAlarm() {
  const { watchEveryMin } = await get('settings');
  const a = await chrome.alarms.get('watch-check');
  if (a?.periodInMinutes !== watchEveryMin) await chrome.alarms.create('watch-check', { periodInMinutes: watchEveryMin, delayInMinutes: 1 });
}

let checking = false;

/** Reads at most MAX_HTML bytes, so a huge (or endless) response can't exhaust the worker's memory. */
async function readCapped(res: Response): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.length;
    if (size >= MAX_HTML) { await reader.cancel(); break; }
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) { all.set(c, at); at += c.length; }
  return new TextDecoder().decode(all.subarray(0, MAX_HTML));
}

/** Checks up to 30 watched postings (oldest first). Saves after each one: progress survives a service-worker
 *  restart, edits made meanwhile aren't overwritten, and the storage calls keep the worker alive. */
async function checkPostings(): Promise<number> {
  if (checking) return 0;
  checking = true;
  try {
    const watched = (await get('positions')).filter((p) => p.watch && p.url && (p.status === 'saved' || p.status === 'applied'));
    // Site access is granted per site from the tracker. Postings without it are flagged, not fetched,
    // and don't take a slot from the ones that can be checked.
    const noAccess = new Set<string>();
    for (const p of watched) {
      const origin = originPattern(p.url);
      if (origin && !(await chrome.permissions.contains({ origins: [origin] }))) noAccess.add(p.id);
    }
    if (noAccess.size) {
      const positions = await get('positions');
      for (const p of positions) if (noAccess.has(p.id)) p.checkError = NEEDS_ACCESS;
      await set('positions', positions);
    }
    const due = watched
      .filter((p) => !noAccess.has(p.id))
      .sort((a, b) => (a.lastChecked ?? 0) - (b.lastChecked ?? 0))
      .slice(0, 30);
    for (const [i, d] of due.entries()) {
      if (i) await new Promise((r) => setTimeout(r, 1000)); // be polite to job boards
      let closed = false;
      let error: string | undefined;
      if (!isPublicWebUrl(d.url)) {
        error = 'Only public job sites are checked'; // never probe localhost, the LAN or IP addresses
      } else {
        try {
          const res = await fetch(d.url!, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(15000) });
          const type = res.headers.get('content-type') ?? '';
          // A public page that redirected to a local/private address: don't read what came back.
          const readable = res.ok && isPublicWebUrl(res.url) && /text\/html|application\/xhtml|text\/plain/i.test(type);
          closed = isClosed(res.status, readable ? htmlToLines(await readCapped(res)) : []);
          if (!readable) await res.body?.cancel();
          if (!closed && !res.ok) error = `The page returned HTTP ${res.status}`;
        } catch {
          error = "Couldn't load the page";
        }
      }
      const positions = await get('positions');
      const p = positions.find((x) => x.id === d.id);
      if (!p) continue; // deleted meanwhile
      p.lastChecked = Date.now();
      p.checkError = error;
      if (closed && (p.status === 'saved' || p.status === 'applied')) {
        p.status = 'closed';
        p.updatedAt = Date.now();
        p.signals = [newSignal('page', 'Posting closed', true), ...p.signals].slice(0, 10);
        notify('Posting closed', `${p.title}${p.company ? ` at ${p.company}` : ''}`, `pos:${p.id}`);
      }
      await set('positions', positions);
    }
    return due.length;
  } finally {
    checking = false;
  }
}

// ---------- Gmail replies ----------

let mailing = false;
const DAY = 86_400_000;

/** Looks for recent replies from the companies you applied to and adds a suggested update to the matching
 *  position. Reads only sender, subject and Gmail's short snippet; stores only the one-line update. */
async function checkMail(): Promise<number> {
  const { mailOn } = await get('settings');
  if (!mailOn || mailing || !chrome.identity) return 0; // builds without the Gmail setup have no identity API
  mailing = true;
  try {
    const mail = await get('mail');
    const days = mail.lastCheck ? Math.min(14, Math.ceil((Date.now() - mail.lastCheck) / DAY) + 1) : 14;
    const q = gmailQuery(await get('positions'), days);
    if (!q) return 0;
    let token: string | undefined;
    try {
      token = (await chrome.identity.getAuthToken({ interactive: false })).token;
    } catch {
      return 0; // not connected, or access was withdrawn: Settings shows how to reconnect
    }
    if (!token) return 0;
    const api = (path: string) => fetch(`https://gmail.googleapis.com/gmail/v1/users/me/${path}`, {
      headers: { Authorization: `Bearer ${token}` }, credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(15000),
    });
    const res = await api(`messages?maxResults=25&q=${encodeURIComponent(q)}`);
    if (res.status === 401) await chrome.identity.removeCachedAuthToken({ token }); // expired: next run gets a fresh one
    if (!res.ok) return 0;
    const listed: unknown = (await res.json())?.messages;
    const ids = (Array.isArray(listed) ? listed : []).map((m) => m?.id).filter((id): id is string => typeof id === 'string' && /^[\w-]{1,64}$/.test(id));
    const fresh = ids.filter((id) => !mail.seenIds.includes(id));
    let found = 0;
    for (const id of fresh) {
      const r = await api(`messages/${id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject`);
      if (!r.ok) continue;
      const m = await r.json();
      const headers: unknown[] = Array.isArray(m?.payload?.headers) ? m.payload.headers : [];
      const header = (name: string) => {
        const h = headers.find((x) => typeof x === 'object' && x !== null && String((x as { name?: unknown }).name).toLowerCase() === name);
        return String((h as { value?: unknown } | undefined)?.value ?? '').slice(0, 1000);
      };
      const snippet = htmlToLines(String(m?.snippet ?? '').slice(0, 2000)).join(' '); // snippets come HTML-escaped
      const u = emailUpdate({ from: header('from'), subject: header('subject'), text: snippet }, await get('positions'));
      if (!u) continue;
      await updatePosition(u.position.id, {}, { ...newSignal('email', u.text, true), suggest: u.suggest });
      notify(`Update from ${u.position.company || u.position.title}`, u.text, `pos:${u.position.id}`);
      found++;
    }
    await set('mail', { lastCheck: Date.now(), seenIds: [...fresh, ...mail.seenIds].slice(0, 300) });
    return found;
  } finally {
    mailing = false;
  }
}

// ---------- interview reminders ----------

const HOUR = 3_600_000;

/** One alarm the morning of each upcoming interview (8:00) and one an hour before. Re-synced whenever positions change. */
async function ensureInterviewAlarms() {
  const now = Date.now();
  const want = new Map<string, number>();
  for (const p of await get('positions')) {
    if (!p.interviewAt || p.status === 'rejected' || p.status === 'closed') continue;
    const d = new Date(p.interviewAt);
    const morning = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 8).getTime();
    if (morning > now && morning < p.interviewAt - HOUR) want.set(`interview-day:${p.id}`, morning);
    if (p.interviewAt - HOUR > now) want.set(`interview-soon:${p.id}`, p.interviewAt - HOUR);
  }
  for (const a of await chrome.alarms.getAll()) {
    if (a.name.startsWith('interview-') && want.get(a.name) !== a.scheduledTime) await chrome.alarms.clear(a.name);
  }
  for (const [name, when] of want) {
    if ((await chrome.alarms.get(name))?.scheduledTime !== when) await chrome.alarms.create(name, { when });
  }
}

async function remindInterview(alarm: string) {
  const [kind, id] = alarm.split(':');
  const p = (await get('positions')).find((x) => x.id === id);
  if (!p?.interviewAt) return;
  const time = new Date(p.interviewAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  notify(kind === 'interview-day' ? `Interview today at ${time}` : `Interview in an hour, at ${time}`,
    `${p.title}${p.company ? ` at ${p.company}` : ''}`, `pos:${p.id}`);
}

async function ensureMailAlarm() {
  const { mailOn, mailEveryMin } = await get('settings');
  if (!mailOn) return void (await chrome.alarms.clear('mail-check'));
  const a = await chrome.alarms.get('mail-check');
  if (a?.periodInMinutes !== mailEveryMin) await chrome.alarms.create('mail-check', { periodInMinutes: mailEveryMin, delayInMinutes: 1 });
}

/** Every alarm that isn't the timer's: posting checks, Gmail checks, interview reminders. */
async function ensureAlarms() {
  await Promise.all([ensureWatchAlarm(), ensureMailAlarm(), ensureInterviewAlarms()]);
}

async function saveTab(tab: chrome.tabs.Tab) {
  const result = await addJobFromTab(tab);
  if (result === 'not-a-page') return notify("This page can't be saved", 'Open a job posting on a website, then try again.');
  notify(result === 'added' ? 'Saved to your tracker' : 'Already in your tracker', tab.title || tab.url || '');
}

// ---------- events ----------

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === 'tick') return updateBadge();
  if (alarm.name === 'watch-check') return void checkPostings();
  if (alarm.name === 'mail-check') return void checkMail();
  if (alarm.name.startsWith('interview-')) return remindInterview(alarm.name);
  if (alarm.name !== 'phase-end') return;
  const t = await get('timer');
  if (t.phase === 'focus') {
    notify('Focus session done', 'Nice work. Take a short break.');
    await startPhase('break');
  } else {
    notify('Break over', 'Ready for another focus session?');
    await setTimer(IDLE);
  }
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  // Only our own pages may drive the timer (there are no content scripts; this is defense in depth).
  if (sender.id !== chrome.runtime.id || !sender.url?.startsWith(chrome.runtime.getURL(''))) return false;
  const job =
    msg?.type === 'start' ? startPhase('focus')
    : msg?.type === 'stop' ? setTimer(IDLE)
    : msg?.type === 'check-postings' ? checkPostings()
    : msg?.type === 'check-mail' ? checkMail()
    : null;
  if (!job) return false;
  job.then((r) => sendResponse(r ?? true), (e) => sendResponse({ error: String(e) }));
  return true; // keep the channel open for the async response
});

// The block rule leaves Chrome's error page; swap it for ours. Only in a focus session, so pages blocked by
// other extensions (ad blockers raise the same error) aren't taken over.
chrome.webNavigation.onErrorOccurred.addListener(async (d) => {
  if (d.frameId !== 0 || d.error !== 'net::ERR_BLOCKED_BY_CLIENT') return;
  if ((await get('timer')).phase !== 'focus') return;
  await chrome.tabs.update(d.tabId, { url: chrome.runtime.getURL('blocked.html') });
});

// Edited lists/mode should take effect mid-session; new intervals re-schedule the checks; interview dates move reminders.
chrome.storage.onChanged.addListener(async (changes) => {
  if (changes.positions) await ensureInterviewAlarms();
  if (!changes.settings) return;
  await applyBlocking((await get('timer')).phase === 'focus');
  await Promise.all([ensureWatchAlarm(), ensureMailAlarm()]);
});

chrome.notifications.onClicked.addListener(async (id) => {
  if (!id.startsWith('pos:')) return;
  chrome.notifications.clear(id);
  await chrome.tabs.create({ url: chrome.runtime.getURL('tracker.html') });
  await markSeen(id.slice(4));
});

chrome.runtime.onInstalled.addListener(async () => {
  await chrome.contextMenus.removeAll(); // onInstalled also fires on update/reload
  chrome.contextMenus.create({ id: 'save-job', title: 'Save job to tracker', contexts: ['page'] });
  await ensureAlarms();
});
chrome.runtime.onStartup.addListener(ensureAlarms);

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId === 'save-job' && tab) await saveTab(tab);
});

// Keyboard shortcuts (rebind at chrome://extensions/shortcuts)
chrome.commands.onCommand.addListener(async (command, tab) => {
  if (command === 'toggle-focus') return void ((await get('timer')).phase === 'idle' ? await startPhase('focus') : await setTimer(IDLE));
  if (command !== 'save-job') return;
  const t = tab ?? (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
  if (t) await saveTab(t);
});
