import { STATUS_LABEL, type Position, type Status } from './types.js';

// Emails are untrusted text. Everything here is capped first, and every pattern is a plain alternation of
// literal phrases (no nested quantifiers), so matching stays linear even on hostile input.
const MAX_TEXT = 20_000;

/** The optional site access the Gmail scan asks for. */
export const GMAIL_ORIGIN = 'https://mail.google.com/*';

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
  // How rejections open; Gmail's preview often ends before the rejection itself. After offers, which can say the same.
  ['rejected', new RegExp([
    'after carefully (?:considering|reviewing) your', 'after careful (?:consideration|review)',
    'although your (?:background|experience|skills|qualifications|profile|application)', 'and although your',
    'while your (?:background|experience|skills|qualifications|profile) (?:is|are|was|were)',
    'unfortunately,? the [^.\\n]{0,60}?(?:position|role|opportunity|opening)', 'למרבה הצער',
  ].join('|'), 'i')],
  ['interview', new RegExp([
    'invited to (?:take|complete) (?:the|an?|our)',
    'schedule (?:a|an|your|the) (?:call|interview|chat|meeting|time)', 'invite you to (?:an? )?(?:interview|call|chat|meeting)',
    // not "next interview": tips newsletters say "prepare for your next interview"
    '(?:phone|video|technical|onsite|on-site|final|hr) (?:interview|screen|round)', 'next round', 'interview (?:invitation|invite|request)',
    'book a time', 'calendly\\.com', 'home assignment', 'take-home',
    'לתאם ראיון', 'לתאם שיחה', 'מזמינים אותך לראיון', 'להזמין אותך לראיון', 'שיחת היכרות', 'מטלת בית',
  ].join('|'), 'i')],
  ['applied', new RegExp([
    '(?:thank you|thanks) for (?:applying|your application|submitting)', 'application (?:has been |was )?(?:received|submitted)',
    'we(?:\'ve| have)? received your (?:application|resume|cv)', 'received your resume', 'your application was sent to',
    'your application is (?:currently )?(?:being reviewed|under review)', '(?:we are|we\'re) (?:currently )?reviewing your application',
    'thank you for taking the time to apply',
    'קיבלנו את קורות החיים', 'קיבלנו את המועמדות', 'תודה על הגשת (?:ה)?מועמדות', 'קורות החיים שלך נקלטו', 'תודה על פנייתך',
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
const PERSONAL = new Set(['gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com', 'yahoo.com', 'icloud.com', 'walla.co.il']);
const SHARED = new Set([
  ...PERSONAL,
  'linkedin.com', 'indeed.com', 'glassdoor.com', 'alljobs.co.il', 'drushim.co.il', 'wellfound.com',
  'greenhouse.io', 'greenhouse-mail.io', 'lever.co', 'hire.lever.co', 'workday.com', 'myworkday.com', 'myworkdayjobs.com',
  'smartrecruiters.com', 'ashbyhq.com', 'comeet.co', 'comeet.com', 'comeet-notifications.com', 'breezy.hr', 'recruitee.com', 'bamboohr.com',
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

/** An email that moves one tracked position forward (or to Rejected). Only this short line is ever stored, never the mail. */
export function emailUpdate(email: { from: string; subject: string; text: string }, positions: Position[]):
  { position: Position; status: MailStatus; text: string } | null {
  const c = classifyEmail(email.subject, email.text);
  const position = c && matchPosition(email, positions);
  if (!c || !position || !worthSuggesting(position.status, c.status)) return null;
  const sender = baseDomain(cleanEmail(email.from).split('@')[1] ?? '');
  return { position, status: c.status, text: `Email${sender ? ` from ${sender}` : ''} looks like ${MEANING[c.status]}. Moved to ${STATUS_LABEL[c.status]}.` };
}

const cut = (s: string) => s.split(/\s[-–—|]\s|[:!,.()[\]]/)[0].trim().slice(0, 100);
// "...in the AI Engineer position at Kobre & Kim". Both parts are bounded and stop at a sentence end, so it stays cheap.
const ROLE_AT = /\b(?:in|for|to)\s+([^.\n]{2,80}?)\s+(?:position|role|job|opening|vacancy)\s+(?:at|with)\s+([^.\n!?;]{2,60})/i;
// "...applying for a position at Ceva", "...apply for the Software Engineer here at Genesys"
const APPLY_AT = /\bappl(?:y|ying|ied|ication)\s+(?:to|for)\s+(?:(?:the|a|an)\s+)?([^.\n]{2,80}?)\s+(?:(?:position|role|job|opening)\s+)?(?:here\s+)?(?:at|with)\s+([^.\n!?;]{2,60})/i;
// "...received your application for Technical Solution Engineer, ..."
const APPLICATION_FOR = /\bapplication (?:process )?for (?:(?:the|a|an)\s+)?([^,.\n]{2,80})/i;
// Sender names and address parts that name a mailbox, not a company.
const GENERIC = /^(?:no-?reply|do-?not-?reply|notifications?|info|e?mail(?:er)?|support|admin|hello|hire|hiring|jobs?|careers?|talent|apply|recruit(?:ing|ment|er)?|hr|team|people|opportunities|eu|us|www|app)$|reply|notif/i;
const squash = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const pretty = (s: string) => s.split(/[-_]+/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
/** "the Senior Engineer position ..." -> "Senior Engineer"; '' when nothing but an article or "position" is left. */
function tidy(s: string): string {
  const t = s.trim().replace(/\s*(?:\.\.\.|…)$/, '').replace(/^(?:the|a|an)\s+/i, '').replace(/^the(?=[A-Z])/, '')
    .replace(/\s+(?:role|position|job|opening)\s*$/i, '').trim().slice(0, 100);
  return /^(?:the|a|an|our|this|position|role|job|opening)?$/i.test(t) ? '' : t;
}
/** "Team8 Cyber Stealth Startup - AI Engineer" without "Team8"; "AI Developer@Acme" without "@Acme". */
function withoutCompany(title: string, company: string): string {
  const i = company ? title.toLowerCase().indexOf(company.toLowerCase()) : -1;
  return i === -1 ? title : `${title.slice(0, i)} ${title.slice(i + company.length)}`.replace(/^[\s@|:,!–—-]+|[\s@|:,!–—-]+$/g, '');
}

/** The company behind a sender. On the company's own domain the name must look like the domain ("Kobre & Kim" at
 *  kobrekim.com), not a person ("Maja Wypych" at acme.com). An ATS sends for many companies: the company is in the
 *  subdomain (acme.comeet-notifications.com) or the address (acme@myworkday.com), else the name, unless that's the ATS. */
function senderCompany(from: string): string {
  const addr = cleanEmail(from);
  const host = addr.split('@')[1] ?? '';
  const domain = baseDomain(host);
  if (!domain || PERSONAL.has(domain)) return '';
  // "Acme Careers via Greenhouse <no-reply@greenhouse.io>" -> "Acme"
  const name = from.includes('<') ? cut(from.split('<')[0].replace(/["']/g, ' ').replace(/\s+(?:via\s+\S+|careers?|recruiting|recruitment|talent|acquisition|hiring|jobs|hr|people|team)(?=\s|$)/gi, '')) : '';
  const n = squash(name);
  const named = !!n && !GENERIC.test(n);
  const label = domain.split('.')[0];
  if (!SHARED.has(domain)) return named && (n.includes(squash(label)) || squash(label).includes(n)) ? name : pretty(label);
  const hint = [host.slice(0, -domain.length).split('.')[0], addr.split('@')[0].split('+')[0]].find((h) => h && !GENERIC.test(h)) ?? '';
  if (named && hint && (n.includes(squash(hint)) || squash(hint).includes(n))) return name;
  if (hint) return pretty(hint);
  return named && !(n.startsWith(squash(label)) || squash(label).startsWith(n)) ? name : '';
}

/** An email about an application that isn't tracked yet (a confirmation, or a rejection or invitation that came
 *  first): company and title from the subject, then the body, else the sender. Text is untrusted, so it's capped
 *  before the lazy patterns run. */
export function jobFromEmail(email: { from: string; subject: string; text: string }, positions: Position[]):
  { company: string; title: string; status: MailStatus; text: string } | null {
  const c = classifyEmail(email.subject, email.text);
  if (!c || matchPosition(email, positions)) return null;
  const subject = email.subject.slice(0, 200).replace(/^(?:(?:re|fwd?):\s*)+/i, '').trim();
  const body = email.text.slice(0, 2000);
  let company = '';
  let title = '';
  const at = /^(.*?)\s+at\s+(.+)$/i.exec(subject); // "Thank you for applying to Senior Engineer at Acme"
  if (at) {
    company = cut(at[2]);
    const parts = at[1].split(/\b(?:applying|application|applied)(?:\s+(?:to|for))?\b|:/i);
    const last = parts.pop()!;
    // "Senior Engineer at Acme", but not "Thanks for your interest in joining us at Acme"
    if (parts.length || !/\b(?:thanks?|interest|joining|update|you|your|us|we)\b/i.test(last)) title = tidy(last);
  } else {
    // LinkedIn: "Gal, your application was sent to Acme"; "Application Update from Acme"
    company = cut(/(?:sent to|(?:update|invitation|message|news) from)\s+(.+)$/i.exec(subject)?.[1] ?? '');
  }
  if (!company || !title) {
    const role = ROLE_AT.exec(body);
    const m = role ?? APPLY_AT.exec(body);
    if (m) {
      // "your interest in the AI Engineer" -> "AI Engineer": ROLE_AT's match starts at the first "for" ("Thank you for...")
      if (!title) title = tidy(role ? m[1].replace(/^.*\b(?:in|for|to)\s+/i, '') : m[1]);
      if (!company) company = cut(m[2]);
    }
  }
  if (!company) company = senderCompany((email.from ?? '').slice(0, 320));
  if (!company) return null;
  if (!title) title = tidy(APPLICATION_FOR.exec(body)?.[1].split(/\s+(?:at|with)\s+/i)[0] ?? '');
  if (!title) title = tidy(withoutCompany(/\bappl(?:ying|ied|ication)\s+(?:to|for)\s+(.+)$/i.exec(subject)?.[1] ?? '', company));
  if (!title) title = tidy(/\byour\s+(.{2,80}?)\s+application\b/i.exec(subject)?.[1] ?? ''); // "Your Junior Engineer application is here"
  // Rejected and closed positions aren't matched above; don't add the same job again.
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  if (positions.some((p) => same(p.company, company) && (!title || p.title === 'Untitled job' || same(p.title, title)))) return null;
  const domain = baseDomain(cleanEmail(email.from).split('@')[1] ?? '');
  return { company, title: title || 'Untitled job', status: c.status, text: `Added from an email${domain ? ` from ${domain}` : ''} that looks like ${MEANING[c.status]}.` };
}

// What the scan searches for: the kinds of email classifyEmail understands, as Gmail phrases. No company names, so
// the search doesn't depend on (or reveal) what's in the tracker; matching to a position happens afterwards, locally.
const SEARCH = [
  // confirmations
  'thank you for applying', 'thanks for applying', 'thank you for your application', 'application received', 'received your application',
  'your application was sent', 'application is being reviewed', 'application is currently being reviewed', 'application is under review',
  'reviewing your application', 'thank you for your interest in the', 'taking the time to apply', 'הגשת מועמדות', 'קיבלנו את המועמדות',
  // interviews
  'schedule a call', 'schedule an interview', 'invite you to an interview', 'interview invitation', 'phone interview', 'phone screen',
  'technical interview', 'next round', 'home assignment', 'take-home', 'לתאם ראיון', 'לתאם שיחה', 'מזמינים אותך לראיון', 'שיחת היכרות', 'מטלת בית',
  // rejections
  'regret to inform', 'move forward with other candidates', 'decided not to move forward', 'not moving forward with your',
  'decided to pursue other candidates', 'not been selected', 'will not be proceeding', 'position has been filled', 'לצערנו', 'החלטנו שלא',
  // offers
  'offer letter', 'job offer', 'pleased to offer', 'happy to offer', 'excited to offer', 'הצעת עבודה',
];

/** Gmail search for the last `days` days: application confirmations, interview invitations, rejections and offers. */
export function gmailQuery(days: number): string {
  return `newer_than:${Math.max(1, Math.round(days))}d (${SEARCH.map((p) => `"${p}"`).join(' OR ')})`;
}
