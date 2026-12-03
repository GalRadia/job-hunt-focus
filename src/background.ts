import { get, set, addJobFromTab, addPosition, markSeen, updatePosition } from './storage.js';
import { buildRules, RULE_ID } from './rules.js';
import { minutesLeft } from './dom.js';
import { htmlToLines, isClosed, isPublicWebUrl, newPosition, newSignal, originPattern, MAX_HTML, NEEDS_ACCESS } from './jobs.js';
import { emailUpdate, gmailQuery, jobFromEmail, GMAIL_ORIGIN } from './mail.js';
import { readGmailRows, type GmailRead } from './gmailpage.js';
import { dayKey } from './streak.js';
import { MAX_SEEN, type Phase, type Timer } from './types.js';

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

// ---------- Gmail scan ----------

let scanning = false;
export type ScanResult = number | { error: 'busy' | 'no-access' | 'not-signed-in' | 'unreadable' };

/** Opens a Gmail search for the last `mailLookbackDays` days in a background tab (the account signed in to Gmail in
 *  this browser, or `settings.gmailAccount`), reads the result rows, and closes the tab. A reply moves the matching
 *  position forward (or to Rejected); a confirmation of an untracked application adds it. Only sender, subject,
 *  preview and date are read; only the one-line update, the company and title, and the row keys are stored.
 *  No Google sign-in is involved: it's the user's own Gmail page, with the optional mail.google.com access. */
async function scanGmail(): Promise<ScanResult> {
  if (scanning) return { error: 'busy' };
  if (!(await chrome.permissions.contains({ origins: [GMAIL_ORIGIN] }))) return { error: 'no-access' };
  scanning = true;
  let tabId: number | undefined;
  try {
    const [mail, { mailLookbackDays, gmailAccount }] = await Promise.all([get('mail'), get('settings')]);
    const q = gmailQuery(mailLookbackDays);
    // authuser picks a signed-in account by address; Gmail redirects to that account's /mail/u/N/ and keeps the #search
    const who = gmailAccount ? `?authuser=${encodeURIComponent(gmailAccount)}` : 'u/0/';
    const tab = await chrome.tabs.create({ url: `https://mail.google.com/mail/${who}#search/${encodeURIComponent(q)}`, active: false });
    tabId = tab.id!;
    await waitForLoad(tabId);
    let read: GmailRead;
    try {
      const [res] = await chrome.scripting.executeScript({ target: { tabId }, func: readGmailRows, args: [5] });
      read = (res?.result as GmailRead | undefined) ?? { error: 'unreadable' };
    } catch {
      read = { error: 'not-signed-in' }; // redirected to Google's sign-in page, which the extension can't read
    }
    if ('error' in read) return read;
    const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
    const rows = (Array.isArray(read.rows) ? read.rows : []).slice(0, 500).map((r) => ({
      key: str(r?.key, 200), from: str(r?.from, 400), subject: str(r?.subject, 400), text: str(r?.snippet, 1000),
      time: typeof r?.time === 'number' && r.time > 0 && r.time <= Date.now() + 86_400_000 ? r.time : Date.now(),
    }));
    const fresh = rows.filter((r) => r.key && !mail.seenIds.includes(r.key));
    const notes: [title: string, text: string, id: string][] = [];
    for (const row of [...fresh].reverse()) { // oldest first: a confirmation adds the position a later rejection moves
      const positions = await get('positions');
      const u = emailUpdate(row, positions);
      if (u) {
        await updatePosition(u.position.id, { status: u.status }, newSignal('email', u.text, true));
        notes.push([`Update from ${u.position.company || u.position.title}`, u.text, `pos:${u.position.id}`]);
        continue;
      }
      const job = jobFromEmail(row, positions);
      if (!job) continue;
      const p = newPosition({
        company: job.company, title: job.title, status: job.status, watch: false, // no posting url to watch
        // a confirmation's date is the application's; a first-seen rejection or invitation doesn't say when you applied
        appliedOn: job.status === 'applied' ? dayKey(new Date(row.time)) : undefined, signals: [newSignal('email', job.text, true)],
      });
      await addPosition(p);
      notes.push([`Now tracking ${p.company}`, job.text, `pos:${p.id}`]);
    }
    await set('mail', { lastCheck: Date.now(), seenIds: [...fresh.map((r) => r.key), ...mail.seenIds].slice(0, MAX_SEEN) });
    // A first look back over a month can find many: one summary instead of a pile of notifications.
    if (notes.length > 3) notify('Updates from Gmail', `${notes.length} applications were added or updated. Open the tracker to see them.`, 'mail-updates');
    else for (const n of notes) notify(...n);
    return notes.length;
  } finally {
    scanning = false;
    if (tabId !== undefined) await chrome.tabs.remove(tabId).catch(() => {});
  }
}

/** Resolves when the tab has finished loading (or after 30 s; the page reader then waits for Gmail itself). */
function waitForLoad(tabId: number): Promise<void> {
  return new Promise((resolve) => {
    const done = () => { chrome.tabs.onUpdated.removeListener(listener); clearTimeout(timer); resolve(); };
    const listener = (id: number, info: chrome.tabs.OnUpdatedInfo) => { if (id === tabId && info.status === 'complete') done(); };
    const timer = setTimeout(done, 30_000);
    chrome.tabs.onUpdated.addListener(listener);
    chrome.tabs.get(tabId).then((t) => t.status === 'complete' && done(), done);
  });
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

/** Every alarm that isn't the timer's: posting checks and interview reminders. */
async function ensureAlarms() {
  await chrome.alarms.clear('mail-check'); // left by 0.4 builds, which checked Gmail through its API
  await Promise.all([ensureWatchAlarm(), ensureInterviewAlarms()]);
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
    : msg?.type === 'scan-gmail' ? scanGmail()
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
  await ensureWatchAlarm();
});

chrome.notifications.onClicked.addListener(async (id) => {
  if (id === 'mail-updates') {
    chrome.notifications.clear(id);
    return void (await chrome.tabs.create({ url: chrome.runtime.getURL('tracker.html') }));
  }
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
