import { get, set } from './storage.js';
import { cleanDomain } from './rules.js';
import { $, el } from './dom.js';
import { LIMITS, clamp } from './types.js';
import { toBackup, parseBackup, BACKUP_KEYS, MAX_BACKUP_BYTES, type BackupData } from './backup.js';

const lines = (id: string) => [...new Set($<HTMLTextAreaElement>(id).value.split('\n').map(cleanDomain).filter(Boolean))];
const num = (id: keyof typeof LIMITS) => clamp(Number($<HTMLInputElement>(id).value), LIMITS[id]);

async function load(): Promise<void> {
  const s = await get('settings');
  $<HTMLTextAreaElement>('blocklist').value = s.blocklist.join('\n');
  $<HTMLTextAreaElement>('allowlist').value = s.allowlist.join('\n');
  $<HTMLInputElement>('focusMin').value = String(s.focusMin);
  $<HTMLInputElement>('breakMin').value = String(s.breakMin);
  $<HTMLInputElement>('dailyGoal').value = String(s.dailyGoal);
  $<HTMLInputElement>('watchEveryMin').value = String(s.watchEveryMin);
  $<HTMLInputElement>('followUpDays').value = String(s.followUpDays);
  $<HTMLInputElement>('mailEveryMin').value = String(s.mailEveryMin);
  await renderGmail();
}

$<HTMLFormElement>('form').onsubmit = async (e) => {
  e.preventDefault();
  const s = await get('settings');
  await set('settings', {
    ...s,
    blocklist: lines('blocklist'),
    allowlist: lines('allowlist'),
    focusMin: num('focusMin'),
    breakMin: num('breakMin'),
    dailyGoal: num('dailyGoal'),
    watchEveryMin: num('watchEveryMin'),
    followUpDays: num('followUpDays'),
    mailEveryMin: num('mailEveryMin'),
  });
  await load(); // show the cleaned-up domains
  $('saved').hidden = false;
  setTimeout(() => ($('saved').hidden = true), 1500);
};

// ---------- Gmail ----------

// Shown only in builds with the Gmail setup: the identity permission and a real OAuth client ID (README, "Gmail setup").
const clientId = chrome.runtime.getManifest().oauth2?.client_id ?? '';
$('gmail').hidden = !chrome.identity || !clientId || clientId.startsWith('REPLACE_WITH');

const gmailStatus = (text: string) => ($('gmail-status').textContent = text);

// Below the Save button, so it saves on its own.
$<HTMLInputElement>('mailEveryMin').onchange = async () => {
  await set('settings', { ...(await get('settings')), mailEveryMin: num('mailEveryMin') });
};

async function renderGmail() {
  const [{ mailOn }, mail] = await Promise.all([get('settings'), get('mail')]);
  $('gmail-connect').hidden = mailOn;
  $('gmail-disconnect').hidden = !mailOn;
  if (!$('gmail-status').textContent) {
    gmailStatus(mailOn ? (mail.lastCheck ? `Connected. Last checked ${new Date(mail.lastCheck).toLocaleString()}.` : 'Connected.') : '');
  }
}

$('gmail-connect').onclick = async () => {
  gmailStatus('Connecting…');
  try {
    if (!(await chrome.identity.getAuthToken({ interactive: true })).token) throw new Error('no token');
  } catch {
    return void gmailStatus("Couldn't connect. Sign in to Chrome with your Google account and allow access, then try again.");
  }
  await set('settings', { ...(await get('settings')), mailOn: true });
  gmailStatus('Connected. Checking your recent mail…');
  const n = await chrome.runtime.sendMessage({ type: 'check-mail' });
  gmailStatus(typeof n !== 'number' ? 'Connected.' : n ? `Connected. Found ${n} update${n === 1 ? '' : 's'}; see the tracker.` : 'Connected. No new replies right now.');
  await renderGmail();
};

$('gmail-disconnect').onclick = async () => {
  await set('settings', { ...(await get('settings')), mailOn: false });
  try {
    const { token } = await chrome.identity.getAuthToken({ interactive: false });
    if (token) {
      await chrome.identity.removeCachedAuthToken({ token });
      // Withdraw the access at Google too. no-cors: the request is sent; its answer isn't needed.
      await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(token)}`, { method: 'POST', mode: 'no-cors' });
    }
  } catch { /* already disconnected */ }
  gmailStatus('Disconnected.');
  await renderGmail();
};

// ---------- backup ----------

let pendingRestore: BackupData | null = null;

$('backup-export').onclick = async () => {
  const data = Object.fromEntries(await Promise.all(BACKUP_KEYS.map(async (k) => [k, await get(k)]))) as BackupData;
  const a = el('a', {
    href: URL.createObjectURL(new Blob([toBackup(data)], { type: 'application/json' })),
    download: `job-hunt-focus-backup-${new Date().toISOString().slice(0, 10)}.json`,
  });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};

$('backup-restore').onclick = () => $<HTMLInputElement>('backup-file').click();

function showRestore(text: string, canConfirm: boolean) {
  $('restore-text').textContent = text;
  $('restore-confirm').hidden = !canConfirm;
  $('restore-banner').hidden = false;
}

$<HTMLInputElement>('backup-file').onchange = async (e) => {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = ''; // allow picking the same file again
  pendingRestore = null;
  if (!file) return;
  if (file.size > MAX_BACKUP_BYTES) return showRestore(`${file.name} is larger than 5 MB, so it isn't a Job Hunt Focus backup.`, false);
  const r = parseBackup(await file.text());
  if ('error' in r) return showRestore(r.error, false);
  pendingRestore = r.data;
  const c = r.counts;
  const n = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;
  showRestore(`${file.name}: ${n(c.positions, 'position')}, ${n(c.todos, 'todo')}, ${n(c.sessions, 'session')} and ${n(c.days, 'day')} of history. ` +
    'Restoring replaces everything in Job Hunt Focus now.', true);
};

$('restore-cancel').onclick = () => { pendingRestore = null; $('restore-banner').hidden = true; };
$('restore-confirm').onclick = async () => {
  if (!pendingRestore) return;
  try {
    await chrome.storage.local.set(pendingRestore); // one write: all or nothing
  } catch {
    return showRestore('Not enough storage space for this backup. Nothing was changed.', false);
  }
  pendingRestore = null;
  showRestore('Restored. Open the tracker to allow posting checks for your watched sites again.', false);
  await load();
};

load();
