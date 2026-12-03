// Reads a Gmail search results page (https://mail.google.com/mail/...#search/...). Injected into that tab with
// chrome.scripting.executeScript, so it must be self-contained: no imports, no outer variables, plain data out.
// Gmail's markup has no public contract. These selectors have been stable for years (sender spans carry an `email`
// attribute, subject `.bog`, snippet `.y2`, date `td.xW span[title]`), but when Gmail changes them the scan reports
// that it couldn't read the page, rather than silently finding nothing.

export interface GmailRow {
  /** thread id plus the latest message's id, so a new reply in a known thread counts as new */
  key: string;
  from: string;
  subject: string;
  snippet: string;
  /** when the latest message arrived (epoch ms), from its id; 0 when unknown */
  time: number;
}

export type GmailRead = { rows: GmailRow[] } | { error: 'not-signed-in' | 'unreadable' };

export async function readGmailRows(maxPages: number): Promise<GmailRead> {
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const text = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const visibleRows = () => [...document.querySelectorAll<HTMLTableRowElement>('div[role="main"] tr.zA')].filter((r) => r.offsetParent !== null);
  const noResults = () => [...document.querySelectorAll('div[role="main"] td.TC')].some((td) => (td as HTMLElement).offsetParent !== null);
  const firstKey = () => visibleRows()[0]?.querySelector('[data-thread-id], [data-legacy-thread-id]')?.getAttribute('data-thread-id') ?? '';
  /** Waits until results (or "no messages matched") are shown and, after a page change, differ from `previous`. */
  async function settle(previous: string, ms: number): Promise<boolean> {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(300)) {
      if (noResults()) return true;
      if (visibleRows().length && firstKey() !== previous) return true;
    }
    return false;
  }

  if (location.hostname !== 'mail.google.com' || !location.pathname.startsWith('/mail')) return { error: 'not-signed-in' };
  if (!(await settle('', 25_000))) return { error: 'unreadable' };
  const me = /[^\s<>()]+@[^\s<>()]+/.exec(document.title)?.[0].toLowerCase() ?? ''; // "Search results - you@gmail.com - Gmail"
  const base = location.hash.replace(/\/p\d+$/, '');
  const rows: GmailRow[] = [];
  for (let page = 1; page <= maxPages; page++) {
    if (page > 1) {
      const before = firstKey();
      location.hash = `${base}/p${page}`;
      if (!(await settle(before, 10_000)) || noResults()) break;
    }
    for (const r of visibleRows()) {
      const senders = [...r.querySelectorAll('[email]')];
      // The last sender who isn't you: your own replies carry your address (labelled "me", "אני", ...).
      const sender = [...senders].reverse().find((s) => s.getAttribute('email')?.toLowerCase() !== me && text(s).toLowerCase() !== 'me') ?? senders[0];
      const email = sender?.getAttribute('email') ?? '';
      const name = sender?.getAttribute('name') ?? text(sender);
      const thread = r.querySelector('[data-thread-id], [data-legacy-thread-id]');
      const id = thread?.getAttribute('data-thread-id') ?? thread?.getAttribute('data-legacy-thread-id') ?? '';
      // Gmail message ids are hex with the arrival time (ms) in the bits above the low 20; the date tooltip is localized.
      const last = r.querySelector('[data-legacy-last-message-id]')?.getAttribute('data-legacy-last-message-id') ?? '';
      const time = /^[0-9a-f]{12,16}$/i.test(last) ? Number(BigInt(`0x${last}`) >> 20n) : 0;
      const date = r.querySelector('td.xW span[title], td.xW [title]')?.getAttribute('title') ?? '';
      const subject = text(r.querySelector('.bog')).slice(0, 400);
      rows.push({
        key: (id ? `${id}|${last || date}` : `${email}|${subject}|${date}`).slice(0, 200),
        from: (email ? `${name} <${email}>` : name).slice(0, 400),
        subject,
        snippet: text(r.querySelector('.y2')).replace(/^[-–—]\s*/, '').slice(0, 1000),
        time,
      });
    }
    if (rows.length >= 500) break;
  }
  if (!rows.length && !noResults()) return { error: 'unreadable' };
  return { rows: rows.filter((r) => r.subject || r.snippet).slice(0, 500) };
}
