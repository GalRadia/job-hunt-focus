// End-to-end tests: load the real unpacked extension into Chrome for Testing and exercise it.
// Every hostname resolves to a local test server (--host-resolver-rules), so nothing touches the internet.
// Setup once: npm run e2e:setup    Run: npm run test:e2e
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { execFileSync } from 'node:child_process';
import { readdirSync, existsSync, mkdtempSync, rmSync, cpSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const root = fileURLToPath(new URL('..', import.meta.url));
const extPath = join(root, 'extension');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function findChrome() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const base = join(root, '.cache', 'browsers', 'chrome');
  const dirs = (p) => readdirSync(p, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  for (const ver of existsSync(base) ? dirs(base) : []) {
    for (const dir of dirs(join(base, ver))) {
      for (const exe of ['chrome.exe', 'chrome', 'Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing']) {
        const p = join(base, ver, dir, exe);
        if (existsSync(p)) return p;
      }
    }
  }
  throw new Error('Chrome for Testing not found. Run: npm run e2e:setup (or set CHROME_PATH)');
}

// ---------- fake internet ----------
const hits = [];
let port;
const server = createServer((req, res) => {
  const host = (req.headers.host ?? '').replace(/:\d+$/, '');
  hits.push(`${host}${req.url}`);
  const html = (body, status = 200) => { res.writeHead(status, { 'content-type': 'text/html; charset=utf-8' }); res.end(body); };
  if (host === 'jobs.acme-e2e.com') {
    if (req.url === '/open') return html('<h1>Senior Engineer</h1><p>Apply now</p>');
    if (req.url === '/closed') return html('<h1>Senior Engineer</h1><p>No longer accepting applications</p>');
    if (req.url === '/gone') return html('Not found', 404);
    if (req.url === '/hostile') return html('<script'.repeat(300000)); // ~2 MB of unclosed tags (old regex: minutes)
    if (req.url === '/redirect-local') { res.writeHead(302, { location: `http://127.0.0.1:${port}/secret` }); return res.end(); }
  }
  if (req.url === '/secret') return html('<p>No longer accepting applications</p>'); // would mark "closed" if it were read
  if (host === 'attacker.example') return html(`<iframe id="f" src="${req.url.slice('/frame?src='.length) ? decodeURIComponent(req.url.slice('/frame?src='.length)) : ''}"></iframe>`);
  html(`<title>${host}</title><h1>Real site: ${host}</h1>`);
});

// ---------- fake Gmail ----------
// mail.google.com is HSTS-preloaded, so it's served over HTTPS with a throwaway self-signed certificate (needs openssl;
// the Gmail test is skipped without it). The page mimics Gmail's search results: rows render a moment after load,
// "#search/.../p2" is the next page, and a page past the end says no messages matched.
// Like Gmail: the date tooltip is localized (so it isn't parsed) and the message id carries the arrival time.
const day = (d) => new Date(2026, 10, d, 10).getTime();
const GMAIL_PAGES = [[
  { id: 'k1', senders: [['Kobre & Kim Recruiting', 'no-reply@kobrekim-e2e.com']], subject: 'Thank you for your application',
    snippet: 'Dear Gal, Thank you for your interest in the AI Engineer position at Kobre & Kim. Your application is currently being reviewed by the hiring team.', date: day(25) },
  { id: 'm5', senders: [['LinkedIn', 'jobs-noreply@linkedin.com']], subject: 'Gal, your application was sent to Contoso', snippet: 'Your application was sent to Contoso', date: day(24) },
  { id: 'm4', senders: [['Medium Daily', 'noreply@medium.com']], subject: 'Prepare for your next interview', snippet: '10 tips that will help', date: day(23) },
  { id: 'm3', senders: [['Dana', 'dana@acme-e2e.com'], ['אני', 'gal@example.com']], subject: 'Next steps', snippet: "We'd love to schedule a call with you this week", date: day(22) },
], [
  { id: 'm2', senders: [['Northwind Labs', 'no-reply@greenhouse.io']], subject: 'Your application to Northwind Labs', snippet: 'Unfortunately, we have decided to move forward with other candidates.', date: day(21) },
  { id: 'm1', senders: [['Northwind Careers via Greenhouse', 'no-reply@greenhouse.io']], subject: 'Thank you for applying to Data Analyst at Northwind Labs', snippet: 'We have received your application', date: day(20) },
]];
const gmailHtml = `<!doctype html><title>תוצאות חיפוש - gal@example.com - Gmail</title><div role="main"><table><tbody id="rows"></tbody></table></div><script>
const pages = ${JSON.stringify(GMAIL_PAGES)};
const tbody = document.getElementById('rows');
function render() {
  const n = Number((location.hash.match(/\\/p(\\d+)$/) || [0, 1])[1]);
  tbody.replaceChildren();
  setTimeout(() => {
    const rows = pages[n - 1];
    if (!rows) { tbody.innerHTML = '<tr><td class="TC">No messages matched your search.</td></tr>'; return; }
    for (const r of rows) {
      const tr = document.createElement('tr');
      tr.className = 'zA';
      tr.innerHTML = '<td>' + r.senders.map(([name, email]) => '<span class="yP" email="' + email + '" name="' + name + '">' + name + '</span>').join(', ') + '</td>'
        + '<td><span class="bog"><span data-thread-id="#thread-f:' + r.id + '" data-legacy-last-message-id="' + (BigInt(r.date) << 20n).toString(16) + '">' + r.subject + '</span></span><span class="y2"> - ' + r.snippet + '</span></td>'
        + '<td class="xW"><span title="יום ו׳, 20 בנוב׳ 2026, 10:00">20 בנוב׳</span></td>';
      tbody.append(tr);
    }
  }, 300);
}
addEventListener('hashchange', render);
render();
</script>`;
let gmailPort = 0;
const gmailPaths = [];
function startFakeGmail() {
  const dir = mkdtempSync(join(tmpdir(), 'jhf-cert-'));
  try {
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', join(dir, 'key.pem'), '-out', join(dir, 'cert.pem'),
      '-days', '1', '-subj', '/CN=mail.google.com', '-addext', 'subjectAltName=DNS:mail.google.com'], { stdio: 'ignore' });
  } catch {
    return Promise.resolve();
  }
  const gmail = createHttpsServer({ key: readFileSync(join(dir, 'key.pem')), cert: readFileSync(join(dir, 'cert.pem')) }, (req, res) => {
    gmailPaths.push(req.url);
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(gmailHtml);
  });
  rmSync(dir, { recursive: true, force: true });
  return new Promise((r) => gmail.listen(0, '127.0.0.1', () => { gmailPort = gmail.address().port; gmail.unref(); r(); }));
}

await startFakeGmail();

let browser, extId, worker;

async function extPage(file) {
  const page = await browser.newPage();
  await page.goto(`chrome-extension://${extId}/${file}`, { waitUntil: 'load' });
  return page;
}
const getStore = (key) => worker.evaluate(async (k) => (await chrome.storage.local.get(k))[k], key);
const setStore = (obj) => worker.evaluate(async (o) => chrome.storage.local.set(o), obj);
const dynamicRules = () => worker.evaluate(() => chrome.declarativeNetRequest.getDynamicRules());
/** The timer is saved before the rule is applied, so poll until `n` rules are in place (max 3 s). */
async function rulesWhen(n) {
  let rules = await dynamicRules();
  for (let i = 0; i < 30 && rules.length !== n; i++) { await wait(100); rules = await dynamicRules(); }
  return rules;
}

async function finalUrl(url) {
  const page = await browser.newPage();
  try { await page.goto(url, { waitUntil: 'load', timeout: 10000 }); } catch { /* a blocked navigation fails, then the extension opens blocked.html */ }
  for (let i = 0; i < 10 && !page.url().startsWith('chrome-extension://'); i++) await wait(100);
  const u = page.url();
  await page.close();
  return u;
}

async function startFocus() {
  const popup = await extPage('popup.html');
  await popup.click('#start');
  for (let i = 0; i < 50 && (await getStore('timer'))?.phase !== 'focus'; i++) await wait(100);
  await popup.close();
}
async function stopFocus() {
  const popup = await extPage('popup.html');
  await popup.click('#stop');
  for (let i = 0; i < 50 && (await getStore('timer'))?.phase !== 'idle'; i++) await wait(100);
  await popup.close();
}

/** Starts Chrome for Testing with the unpacked extension in `dir`; returns the temp profile path. */
async function launch(dir) {
  const profile = mkdtempSync(join(tmpdir(), 'jhf-e2e-'));
  browser = await puppeteer.launch({
    acceptInsecureCerts: true, // the fake Gmail's self-signed certificate
    executablePath: findChrome(),
    headless: true,
    userDataDir: profile,
    ignoreDefaultArgs: ['--disable-extensions'],
    args: [
      `--disable-extensions-except=${dir}`,
      `--load-extension=${dir}`,
      `--host-resolver-rules=${gmailPort ? `MAP mail.google.com 127.0.0.1:${gmailPort}, ` : ''}MAP * 127.0.0.1:${port}`,
      '--disable-features=HttpsUpgrades,HttpsFirstBalancedModeAutoEnable',
      '--no-first-run',
    ],
  });
  const target = await browser.waitForTarget((t) => t.type() === 'service_worker' && t.url().endsWith('/js/background.js'), { timeout: 15000 });
  extId = new URL(target.url()).host;
  worker = await target.worker();
  return profile;
}

describe('Job Hunt Focus in a real Chrome', { timeout: 180000 }, () => {
  let profile;

  before(async () => {
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    port = server.address().port;
    profile = await launch(extPath);
  });

  after(async () => {
    await browser?.close();
    rmSync(profile, { recursive: true, force: true });
  });

  test('loads: Chrome accepts the manifest, including the strict CSP', async () => {
    assert.match(extId, /^[a-p]{32}$/);
    const csp = await worker.evaluate(() => chrome.runtime.getManifest().content_security_policy.extension_pages);
    assert.match(csp, /frame-ancestors 'none'/);
    assert.match(csp, /object-src 'none'/);
  });

  test('every page renders without script errors', async () => {
    for (const file of ['popup.html', 'tracker.html', 'options.html', 'blocked.html']) {
      const page = await browser.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
      await page.goto(`chrome-extension://${extId}/${file}`, { waitUntil: 'load' });
      await wait(400);
      assert.deepEqual(errors, [], `${file}: ${errors.join(' | ')}`);
      await page.close();
    }
  });

  // Test domains are made up: real sites like youtube.com are HSTS-preloaded, so Chrome would force HTTPS
  // against the plain-HTTP test server.
  const settingsWith = async (patch) => setStore({ settings: { ...((await getStore('settings')) ?? {}), ...patch } });

  test('blocklist: blocked only during a focus session', async () => {
    await settingsWith({ mode: 'blocklist', blocklist: ['videos-e2e.com', 'social-e2e.com'] });
    assert.match(await finalUrl('http://videos-e2e.com/'), /^http:\/\/videos-e2e\.com/, 'open before the session');
    await startFocus();
    assert.equal((await rulesWhen(1)).length, 1);
    assert.match(await finalUrl('http://videos-e2e.com/watch?v=1'), new RegExp(`^chrome-extension://${extId}/blocked\\.html`));
    assert.match(await finalUrl('http://www.social-e2e.com/'), /blocked\.html/, 'subdomains are blocked too');
    assert.match(await finalUrl('http://jobs-e2e.com/'), /^http:\/\/jobs-e2e\.com/, 'other sites stay open');
    await stopFocus();
    assert.equal((await rulesWhen(0)).length, 0);
    assert.match(await finalUrl('http://videos-e2e.com/'), /^http:\/\/videos-e2e\.com/, 'open again after the session');
  });

  test('allowlist mode: only job sites load', async () => {
    await settingsWith({ mode: 'allowlist', allowlist: ['jobs-e2e.com'] });
    await startFocus();
    assert.match(await finalUrl('http://careers.jobs-e2e.com/'), /^http:\/\/careers\.jobs-e2e\.com/);
    assert.match(await finalUrl('http://news.example.com/'), /blocked\.html/);
    await stopFocus();
    await settingsWith({ mode: 'blocklist' });
  });

  test('a malformed block-list entry does not disable blocking', async () => {
    await settingsWith({ blocklist: ['bad domain.com', 'exa_mple.com', 'videos-e2e.com'] });
    await startFocus();
    const [rule] = await rulesWhen(1);
    assert.deepEqual(rule.condition.requestDomains, ['videos-e2e.com']);
    assert.match(await finalUrl('http://videos-e2e.com/'), /blocked\.html/);
    await stopFocus();
  });

  test('web pages cannot reach the extension or frame its data', async () => {
    const page = await browser.newPage();
    await page.goto(`http://attacker.example/frame?src=${encodeURIComponent(`chrome-extension://${extId}/blocked.html`)}`, { waitUntil: 'load' });
    await wait(800);
    assert.equal(await page.evaluate(() => typeof globalThis.chrome?.runtime?.sendMessage), 'undefined', 'no messaging channel from web pages');
    const framed = page.frames().find((f) => f.url().includes('blocked.html'));
    let leaked = '';
    try { leaked = framed ? await framed.evaluate(() => document.getElementById('goal-count')?.textContent ?? '') : ''; } catch { /* blocked by CSP: fine */ }
    assert.equal(leaked, '', 'the framed blocked page must not render the user\'s goal or todos');
    await page.close();
  });

  test('CSV import, status change counts toward the goal, notes persist', async () => {
    const page = await extPage('tracker.html');
    const input = await page.$('#import-file');
    await input.uploadFile(join(root, 'docs', 'sample-positions.csv'));
    await page.waitForSelector('#import-banner:not([hidden])');
    assert.match(await page.$eval('#import-text', (e) => e.textContent), /6 new/);
    await page.click('#import-confirm');
    await page.waitForFunction(() => document.querySelectorAll('#rows tr:not(.details)').length === 6);

    const before = Object.values((await getStore('history')) ?? {}).reduce((a, b) => a + b, 0);
    const orbit = (await getStore('positions')).find((p) => p.company === 'Orbit Analytics');
    assert.equal(orbit.status, 'saved');
    // Inputs get their value as a property (not an attribute), so find the row in the page.
    const inRow = (sel) => page.evaluateHandle((s) => [...document.querySelectorAll('#rows tr:not(.details)')]
      .find((tr) => tr.querySelector('input.cell-input').value === 'Orbit Analytics').querySelector(s), sel);
    await (await inRow('select')).select('applied');
    await wait(400);
    const afterCount = Object.values(await getStore('history')).reduce((a, b) => a + b, 0);
    assert.equal(afterCount, before + 1, 'moving to Applied counts toward the daily goal');

    await (await inRow('.chev')).click();
    await page.type(`#notes-${orbit.id}`, 'Recruiter call on Monday');
    await wait(800); // debounce
    await page.reload({ waitUntil: 'load' });
    assert.equal((await getStore('positions')).find((p) => p.id === orbit.id).notes, 'Recruiter call on Monday');
    await page.close();
  });

  test('without site access, watched postings are flagged, not fetched, and the tracker offers access', async () => {
    await setStore({ positions: [{ id: 'open', company: 'Acme', title: 'open', status: 'applied', watch: true, signals: [], updatedAt: Date.now(), url: 'http://jobs.acme-e2e.com/open' }] });
    hits.length = 0;
    const page = await extPage('tracker.html');
    await page.click('#check-now');
    await page.waitForFunction(() => document.getElementById('check-now').textContent.startsWith('Checked'), { timeout: 20000 });
    assert.equal((await getStore('positions'))[0].checkError, 'Allow access to check this posting');
    assert.ok(!hits.includes('jobs.acme-e2e.com/open'), 'no access, no request');
    await page.waitForSelector('#access-banner:not([hidden])');
    assert.match(await page.$eval('#access-text', (e) => e.textContent), /1 job site/);
    await page.close();
  });

  test('web pages cannot load the blocked page (not web-accessible, so the extension cannot be detected)', async () => {
    const page = await browser.newPage();
    await page.goto('http://attacker.example/', { waitUntil: 'load' });
    const loaded = await page.evaluate((u) => fetch(u).then(() => true, () => false), `chrome-extension://${extId}/blocked.html`);
    assert.equal(loaded, false);
    await page.close();
  });

  test('restore a backup from the options page', async () => {
    const { toBackup } = await import('../extension/js/backup.js');
    const { DEFAULTS } = await import('../extension/js/types.js');
    const file = join(tmpdir(), `jhf-backup-${Date.now()}.json`);
    const todos = [{ id: 'b1', text: 'From the backup', done: false }];
    writeFileSync(file, toBackup({ settings: { ...DEFAULTS.settings, dailyGoal: 9 }, todos, sessions: [], positions: [], history: { '2026-01-01': 2 } }));
    const page = await extPage('options.html');
    await (await page.$('#backup-file')).uploadFile(file);
    await page.waitForSelector('#restore-banner:not([hidden])');
    assert.match(await page.$eval('#restore-text', (e) => e.textContent), /0 positions, 1 todo, 0 sessions and 1 day of history/);
    await page.click('#restore-confirm');
    await page.waitForFunction(() => document.getElementById('restore-text').textContent.startsWith('Restored'));
    assert.equal((await getStore('settings')).dailyGoal, 9);
    assert.deepEqual(await getStore('todos'), todos);
    assert.equal(await page.$eval('#dailyGoal', (e) => e.value), '9', 'the form shows the restored settings');
    await page.close();
    rmSync(file, { force: true });
  });

  test('paste an email: classified, matched to its position, applied as a status change', async () => {
    await setStore({ positions: [
      { id: 'acme', company: 'Acme', title: 'Frontend Engineer', status: 'applied', watch: false, signals: [], updatedAt: 1, url: 'https://careers.acme-e2e.com/1' },
      { id: 'other', company: 'Northwind', title: 'Designer', status: 'applied', watch: false, signals: [], updatedAt: 2 },
    ] });
    const page = await extPage('tracker.html');
    await page.click('#mail-toggle');
    await page.type('#mail-from', 'Dana <dana@acme-e2e.com>');
    await page.type('#mail-text', 'Hi! We would like to schedule a call with you about the Frontend Engineer role.');
    await page.click('#mail-form button.primary');
    await page.waitForSelector('#mail-result select');
    assert.match(await page.$eval('#mail-result', (e) => e.textContent), /interview invitation/);
    assert.equal(await page.$eval('#mail-result select', (e) => e.value), 'acme', 'matched by the sender domain');
    await page.click('#mail-result button');
    await page.waitForFunction(() => document.getElementById('mail-result').textContent.startsWith('Done'));
    const acme = (await getStore('positions')).find((p) => p.id === 'acme');
    assert.equal(acme.status, 'interview');
    assert.equal(acme.signals[0].source, 'email');
    assert.ok(!JSON.stringify(acme).includes('schedule a call'), 'the email text is not stored');
    await page.close();
  });

  test('interview reminders are scheduled and follow the date', async () => {
    const at = Date.now() + 3 * 3600_000;
    await setStore({ positions: [{ id: 'iv', company: 'Acme', title: 'Engineer', status: 'interview', watch: false, signals: [], updatedAt: 1, interviewAt: at }] });
    const alarms = async () => (await worker.evaluate(() => chrome.alarms.getAll())).filter((a) => a.name.startsWith('interview-'));
    let found = [];
    for (let i = 0; i < 30 && !found.length; i++) { await wait(100); found = await alarms(); }
    assert.deepEqual(found.map((a) => [a.name, a.scheduledTime]), [['interview-soon:iv', at - 3600_000]]);
    await setStore({ positions: [] });
    for (let i = 0; i < 30 && found.length; i++) { await wait(100); found = await alarms(); }
    assert.deepEqual(found, [], 'removed with the position');
  });

  test('the background worker is still responsive afterwards', async () => {
    assert.equal(await worker.evaluate(() => 1 + 1), 2);
  });
});

// Site access is granted per site through a Chrome prompt that a test can't click, so this suite runs a copy
// of the extension that has access to every site, as if the user had allowed all of them.
describe('posting checks with site access granted', { timeout: 120000 }, () => {
  let profile, dir;

  before(async () => {
    dir = mkdtempSync(join(tmpdir(), 'jhf-ext-'));
    cpSync(extPath, dir, { recursive: true });
    const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
    manifest.host_permissions = ['<all_urls>'];
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest));
    profile = await launch(dir);
  });

  after(async () => {
    await browser?.close();
    for (const d of [profile, dir]) rmSync(d, { recursive: true, force: true });
  });

  test('closed detection, and the security guards hold', async () => {
    const base = { company: 'Acme', status: 'applied', watch: true, signals: [], updatedAt: Date.now() };
    const mk = (id, url) => ({ ...base, id, title: id, url });
    await setStore({
      positions: [
        mk('open', 'http://jobs.acme-e2e.com/open'),
        mk('closed', 'http://jobs.acme-e2e.com/closed'),
        mk('gone', 'http://jobs.acme-e2e.com/gone'),
        mk('hostile', 'http://jobs.acme-e2e.com/hostile'),
        mk('lan', `http://127.0.0.1:${port}/secret`),
        mk('local-name', 'http://router.local/secret'),
        mk('redirect', 'http://jobs.acme-e2e.com/redirect-local'),
      ],
    });
    hits.length = 0;
    const page = await extPage('tracker.html');
    const t0 = Date.now();
    await page.click('#check-now'); // also proves the background accepts messages from the tracker tab
    await page.waitForFunction(() => document.getElementById('check-now').textContent.startsWith('Checked'), { timeout: 60000 });
    const took = Date.now() - t0;
    assert.equal(await page.$eval('#access-banner', (e) => e.hidden), true, 'no access banner when every site is allowed');
    await page.close();

    const byId = Object.fromEntries((await getStore('positions')).map((p) => [p.id, p]));
    assert.equal(byId.open.status, 'applied');
    assert.equal(byId.open.checkError, undefined);
    assert.equal(byId.closed.status, 'closed', 'closing phrase detected');
    assert.equal(byId.gone.status, 'closed', 'HTTP 404 means the posting is gone');
    assert.equal(byId.hostile.status, 'applied', 'hostile markup parsed without hanging');
    assert.ok(took < 30000, `checks took ${took} ms`);
    assert.equal(byId.lan.checkError, 'Only public job sites are checked');
    assert.equal(byId['local-name'].checkError, 'Only public job sites are checked');
    // /secret on 127.0.0.1 may be reached once, only by following the public redirect (fetch follows redirects
    // before the extension sees them; that response is then not read). A direct fetch of the IP URL would be a 2nd hit.
    const secretHits = hits.filter((h) => h === '127.0.0.1/secret').length;
    assert.ok(hits.includes('jobs.acme-e2e.com/redirect-local'));
    assert.ok(secretHits <= 1, `IP-literal URL fetched directly (${secretHits} hits)`);
    assert.ok(!hits.includes('router.local/secret'), 'local hostname never fetched');
    assert.equal(byId.redirect.status, 'applied', 'a redirect to a private address is not read');
    assert.ok(byId.closed.signals[0].unseen, 'closing creates an unseen update');
  });

  test('Scan Gmail: reads the results page, moves tracked positions, adds untracked ones, skips noise', { skip: !gmailPort && 'needs openssl' }, async () => {
    await setStore({
      positions: [{ id: 'acme', company: 'Acme', title: 'Frontend Engineer', status: 'applied', watch: false, signals: [], updatedAt: 1, url: 'https://careers.acme-e2e.com/1' }],
      mail: { lastCheck: 0, seenIds: [] },
      settings: { ...(await getStore('settings')), mailLookbackDays: 30, gmailAccount: '' },
    });
    const page = await extPage('tracker.html');
    const scan = async () => {
      await page.evaluate(() => (document.getElementById('scan-status').textContent = ''));
      await page.click('#scan-gmail');
      await page.waitForFunction(() => document.getElementById('scan-status').textContent, { timeout: 60000 });
      return page.$eval('#scan-status', (e) => e.textContent);
    };
    assert.equal(await scan(), 'Gmail: 5 applications added or updated.', 'the newsletter means nothing');

    const positions = await getStore('positions');
    const by = (company) => positions.find((p) => p.company === company);
    assert.equal(by('Acme').status, 'interview', 'a reply moved the tracked position; your own address in the thread is not the sender');
    assert.equal(by('Kobre & Kim').title, 'AI Engineer', 'company and title from the preview');
    const nw = by('Northwind Labs');
    assert.equal(nw.title, 'Data Analyst', 'from page 2');
    assert.equal(nw.appliedOn, '2026-11-20', 'applied on the date in the message id');
    assert.equal(nw.status, 'rejected', 'the later rejection moved the new position (oldest first)');
    assert.equal(by('Contoso').status, 'applied');
    assert.equal(positions.length, 4);
    assert.ok(!JSON.stringify(positions).includes('move forward with other'), 'the email text is not stored');
    assert.ok(gmailPaths.some((p) => p.startsWith('/mail/u/0/')), 'opened Gmail');
    assert.equal((await browser.pages()).filter((p) => p.url().includes('mail.google.com')).length, 0, 'the Gmail tab was closed');

    assert.equal(await scan(), 'Gmail: nothing new.', 'a second scan skips rows already seen');
    assert.equal((await getStore('positions')).length, 4, 'no duplicates');
    await page.close();
  });
});

after(() => server.close());
