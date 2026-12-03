import { get, set } from './storage.js';
import { cleanDomain } from './rules.js';
import { $, el } from './dom.js';
import { LIMITS, clamp } from './types.js';
import { cleanEmail } from './mail.js';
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
  $<HTMLInputElement>('gmailAccount').value = s.gmailAccount;
  $<HTMLInputElement>('mailLookbackDays').value = String(s.mailLookbackDays);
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
    mailLookbackDays: num('mailLookbackDays'),
  });
  await load(); // show the cleaned-up domains
  $('saved').hidden = false;
  setTimeout(() => ($('saved').hidden = true), 1500);
};

// ---------- Gmail ----------

// Below the Save button, so these save on their own.
$<HTMLInputElement>('mailLookbackDays').onchange = async () => {
  await set('settings', { ...(await get('settings')), mailLookbackDays: num('mailLookbackDays') });
};
$<HTMLInputElement>('gmailAccount').onchange = async () => {
  const gmailAccount = cleanEmail($<HTMLInputElement>('gmailAccount').value);
  $<HTMLInputElement>('gmailAccount').value = gmailAccount;
  await set('settings', { ...(await get('settings')), gmailAccount });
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
