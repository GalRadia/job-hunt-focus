import { STATUS_LABEL, type Position, type Status } from './types.js';

// Emails are untrusted text. Everything here is capped first, and every pattern is a plain alternation of
// literal phrases (no nested quantifiers), so matching stays linear even on hostile input.
const MAX_TEXT = 20_000;

export type MailStatus = 'rejected' | 'interview' | 'offer' | 'applied';

// Order matters: rejections often say "thank you for applying" and mention the interview, and offers mention
// next steps, so the strongest meaning is checked first.
const RULES: [MailStatus, RegExp][] = [
  ['rejected', new RegExp([
    'decided (?:not to|to (?:move|go) forward with other|to pursue other|to proceed with other)',
    'not (?:be )?moving forward with your', 'move forward with other candidates', 'other candidates whose',
    'regret to inform', 'not been selected', 'were not selected', 'will not be proceeding', 'not to proceed with your',
    'unfortunately,? (?:we|after|the position|this position)', 'position has been filled',
    'לצערנו', 'לא נמשיך', 'החלטנו שלא', 'החלטנו להתקדם עם מועמד', 'לא נוכל להתקדם', 'בהצלחה בהמשך',
  ].join('|'), 'i')],
  ['offer', new RegExp([
    '(?:pleased|happy|excited|delighted|thrilled) to (?:offer|extend)', 'offer letter', 'job offer', 'employment offer',
    'הצעת עבודה', 'הצעת שכר', 'שמחים להציע',
  ].join('|'), 'i')],
  ['interview', new RegExp([
    'schedule (?:a|an|your|the) (?:call|interview|chat|meeting|time)', 'invite you to (?:an? )?(?:interview|call|chat|meeting)',
    // not "next interview": tips newsletters say "prepare for your next interview"
    '(?:phone|video|technical|onsite|on-site|final|hr) (?:interview|screen|round)', 'next round', 'interview (?:invitation|invite|request)',
    'book a time', 'calendly\\.com', 'home assignment', 'take-home',
    'לתאם ראיון', 'לתאם שיחה', 'מזמינים אותך לראיון', 'להזמין אותך לראיון', 'שיחת היכרות', 'מטלת בית',
  ].join('|'), 'i')],
  ['applied', new RegExp([
    '(?:thank you|thanks) for (?:applying|your application|submitting)', 'application (?:has been |was )?(?:received|submitted)',
    'we(?:\'ve| have) received your application', 'received your resume',
    'קיבלנו את קורות החיים', 'קיבלנו את המועמדות', 'תודה על הגשת המועמדות', 'תודה על פנייתך',
  ].join('|'), 'i')],
];

/** What an email from an employer means for the application, or null when it isn't clear. */
export function classifyEmail(subject: string, text: string): { status: MailStatus; phrase: string } | null {
  const all = `${subject}\n${text}`.slice(0, MAX_TEXT);
  for (const [status, re] of RULES) {
    const m = re.exec(all);
    if (m) return { status, phrase: m[0] };
  }
  return null;
}

/** "Dana <Dana@Acme.com>" -> "dana@acme.com"; '' when there's no valid address. */
export function cleanEmail(s: string | undefined): string {
  const t = (s ?? '').slice(0, 320);
  const m = /<([^<>\s]{1,254})>/.exec(t);
  const addr = (m ? m[1] : t).trim().toLowerCase();
  // A plain address only (no "?", "&" or quotes), so it's safe as a mailto: link.
  return /^[a-z0-9._%+-]{1,64}@[a-z0-9-]{1,63}(\.[a-z0-9-]{1,63})+$/.test(addr) && addr.length <= 254 ? addr : '';
}

// Job boards, applicant-tracking systems and mail providers send for many companies, so their domain says
// nothing about which application an email is about.
const SHARED = new Set([
  'gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com', 'yahoo.com', 'icloud.com', 'walla.co.il',
  'linkedin.com', 'indeed.com', 'glassdoor.com', 'alljobs.co.il', 'drushim.co.il', 'wellfound.com',
  'greenhouse.io', 'greenhouse-mail.io', 'lever.co', 'hire.lever.co', 'workday.com', 'myworkday.com', 'myworkdayjobs.com',
  'smartrecruiters.com', 'ashbyhq.com', 'comeet.co', 'comeet.com', 'breezy.hr', 'recruitee.com', 'bamboohr.com',
  'jobvite.com', 'icims.com', 'teamtailor.com', 'workable.com', 'personio.de', 'hibob.com', 'successfactors.com',
  'taleo.net', 'zohorecruit.com', 'jazzhr.com', 'gem.com', 'calendly.com',
]);

/** "mail.jobs.acme.co.uk" -> "acme.co.uk"; good enough to compare an email sender with a careers site. */
export function baseDomain(host: string): string {
  const parts = host.toLowerCase().replace(/\.$/, '').split('.');
  const n = parts.length >= 3 && parts[parts.length - 1].length === 2 && /^(co|com|org|net|ac|gov)$/.test(parts[parts.length - 2]) ? 3 : 2;
  return parts.slice(-n).join('.');
}

const company = (domain: string) => (domain && !SHARED.has(domain) ? domain : '');
const emailDomain = (addr: string) => company(baseDomain(addr.split('@')[1] ?? ''));
function urlDomain(url: string | undefined): string {
  try {
    return url ? company(baseDomain(new URL(url).hostname)) : '';
  } catch {
    return '';
  }
}

/** A company name standing alone in the text: "Go" must not match "Google". */
function mentions(text: string, name: string): boolean {
  const n = name.trim().toLowerCase();
  if (n.length < 3) return false;
  for (let i = text.indexOf(n); i !== -1; i = text.indexOf(n, i + 1)) {
    const before = text[i - 1] ?? ' ';
    const after = text[i + n.length] ?? ' ';
    if (!/[\p{L}\p{N}]/u.test(before) && !/[\p{L}\p{N}]/u.test(after)) return true;
  }
  return false;
}

const ACTIVE: Status[] = ['saved', 'applied', 'interview', 'offer'];

/** The application an email is about: the contact's address, then the sender's company domain, then the
 *  company name. Several roles at one company: the one whose title is mentioned, else the latest. */
export function matchPosition(email: { from: string; subject: string; text: string }, positions: Position[]): Position | undefined {
  const active = positions.filter((p) => ACTIVE.includes(p.status));
  const from = cleanEmail(email.from);
  const pick = (list: Position[], text: string) =>
    list.find((p) => mentions(text, p.title)) ?? [...list].sort((a, b) => b.updatedAt - a.updatedAt)[0];
  const text = `${email.subject}\n${email.text}`.slice(0, MAX_TEXT).toLowerCase();

  if (from) {
    const byContact = active.filter((p) => cleanEmail(p.contact?.email) === from);
    if (byContact.length) return pick(byContact, text);
    const domain = emailDomain(from);
    const byDomain = domain ? active.filter((p) => urlDomain(p.url) === domain || emailDomain(cleanEmail(p.contact?.email)) === domain) : [];
    if (byDomain.length) return pick(byDomain, text);
  }
  const byName = active.filter((p) => mentions(text, p.company));
  return byName.length ? pick(byName, text) : undefined;
}

const RANK: Partial<Record<Status, number>> = { saved: 0, applied: 1, interview: 2, offer: 3 };

/** Only suggest moving forward (or to Rejected): a late "thanks for applying" must not undo an interview. */
export function worthSuggesting(current: Status, suggest: Status): boolean {
  if (current === suggest || current === 'rejected' || current === 'closed') return false;
  if (suggest === 'rejected') return true;
  return (RANK[suggest] ?? -1) > (RANK[current] ?? 99);
}

export const MEANING: Record<MailStatus, string> = {
  rejected: 'a rejection', interview: 'an interview invitation', offer: 'an offer', applied: 'an application confirmation',
};

/** An email turned into a suggested update for one position. Only this short line is ever stored, never the mail. */
export function emailUpdate(email: { from: string; subject: string; text: string }, positions: Position[]):
  { position: Position; suggest: MailStatus; text: string } | null {
  const c = classifyEmail(email.subject, email.text);
  const position = c && matchPosition(email, positions);
  if (!c || !position || !worthSuggesting(position.status, c.status)) return null;
  const sender = baseDomain(cleanEmail(email.from).split('@')[1] ?? '');
  return { position, suggest: c.status, text: `Email${sender ? ` from ${sender}` : ''} looks like ${MEANING[c.status]}. Move to ${STATUS_LABEL[c.status]}?` };
}

/** Gmail search for recent mail from the companies you're talking to: their domains and names. */
export function gmailQuery(positions: Position[], days: number): string {
  const terms = new Set<string>();
  for (const p of positions.filter((x) => ACTIVE.includes(x.status))) {
    const domain = emailDomain(cleanEmail(p.contact?.email)) || urlDomain(p.url);
    if (domain) terms.add(`from:${domain}`);
    const name = p.company.replace(/["(){}\\]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
    if (name.length >= 3) terms.add(`"${name}"`);
  }
  const list = [...terms].slice(0, 40);
  return list.length ? `newer_than:${Math.max(1, Math.round(days))}d (${list.join(' OR ')})` : '';
}
