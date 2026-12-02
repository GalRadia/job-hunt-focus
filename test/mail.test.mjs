import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyEmail, cleanEmail, baseDomain, matchPosition, emailUpdate, worthSuggesting, gmailQuery } from '../extension/js/mail.js';

const pos = (id, company, title, status, extra = {}) => ({ id, company, title, status, watch: false, signals: [], updatedAt: Number(id.replace(/\D/g, '')) || 0, ...extra });

test('classifyEmail: real-world phrasing in English and Hebrew', () => {
  const cases = [
    ['Your application', 'Thank you for applying. Unfortunately, we have decided to move forward with other candidates.', 'rejected'],
    ['Update', 'After careful consideration we regret to inform you that you have not been selected.', 'rejected'],
    ['תודה על פנייתך', 'לצערנו החלטנו להתקדם עם מועמדים אחרים. בהצלחה בהמשך!', 'rejected'],
    ['Next steps', "We'd love to schedule a call with you this week. Book a time here: calendly.com/acme", 'interview'],
    ['Interview invitation - Frontend Engineer', 'We would like to invite you to an interview.', 'interview'],
    ['המשך תהליך', 'נשמח לתאם שיחה טלפונית בימים הקרובים', 'interview'],
    ['Offer', 'We are delighted to offer you the position. Your offer letter is attached.', 'offer'],
    ['הצעת עבודה', 'שמחים להציע לך את התפקיד', 'offer'],
    ['Application received', "Thanks for your application! We've received your application and will review it.", 'applied'],
    ['קיבלנו את המועמדות שלך', 'תודה על הגשת המועמדות', 'applied'],
  ];
  for (const [subject, text, want] of cases) assert.equal(classifyEmail(subject, text)?.status, want, `${subject}: ${text}`);
});

test('classifyEmail: newsletters and job alerts mean nothing', () => {
  for (const [subject, text] of [
    ['10 new jobs for you', 'Acme is hiring a Frontend Engineer. Apply now. Unsubscribe.'],
    ['Interview tips', '5 questions to prepare for your next interview'],
    ['Weekly digest', 'Top companies hiring this week'],
  ]) assert.equal(classifyEmail(subject, text), null, subject);
});

test('classifyEmail stays fast on hostile input', () => {
  const t0 = Date.now();
  classifyEmail('x', 'schedule a '.repeat(200000) + 'unfortunately,'.repeat(100000));
  assert.ok(Date.now() - t0 < 500, `${Date.now() - t0} ms`);
});

test('cleanEmail and baseDomain', () => {
  assert.equal(cleanEmail('Dana Levi <Dana.Levi@Acme.com>'), 'dana.levi@acme.com');
  assert.equal(cleanEmail('jobs@careers.acme.co.il'), 'jobs@careers.acme.co.il');
  for (const bad of ['', 'no email', 'a@b', '<script>@x.com', 'javascript:alert(1)//@x.com']) assert.equal(cleanEmail(bad), '', bad);
  assert.equal(baseDomain('mail.jobs.acme.co.uk'), 'acme.co.uk');
  assert.equal(baseDomain('careers.acme.com'), 'acme.com');
});

test('matchPosition: contact, then company domain, then name; shared senders are ignored', () => {
  const list = [
    pos('p1', 'Acme', 'Frontend Engineer', 'applied', { url: 'https://careers.acme.com/1' }),
    pos('p2', 'Acme', 'Backend Engineer', 'applied', { url: 'https://careers.acme.com/2' }),
    pos('p3', 'Go', 'Developer', 'applied'),
    pos('p4', 'Northwind', 'Designer', 'applied', { contact: { email: 'dana@gmail.com' } }),
    pos('p5', 'Tidewave', 'Engineer', 'rejected', { url: 'https://tidewave.com/1' }),
  ];
  assert.equal(matchPosition({ from: 'Dana <dana@gmail.com>', subject: 'hi', text: '' }, list)?.id, 'p4', 'contact address');
  assert.equal(matchPosition({ from: 'jobs@mail.acme.com', subject: 'Your Frontend Engineer application', text: '' }, list)?.id, 'p1', 'domain, then title');
  assert.equal(matchPosition({ from: 'jobs@mail.acme.com', subject: 'Hello', text: '' }, list)?.id, 'p2', 'domain, then latest');
  assert.equal(matchPosition({ from: 'no-reply@greenhouse.io', subject: 'Update from Northwind', text: '' }, list)?.id, 'p4', 'ATS sender: by name');
  assert.equal(matchPosition({ from: 'x@google.com', subject: 'Google careers', text: '' }, list), undefined, '"Go" does not match "Google"');
  assert.equal(matchPosition({ from: 'x@tidewave.com', subject: 'Tidewave', text: '' }, list), undefined, 'closed and rejected positions are skipped');
});

test('emailUpdate: suggests only forward moves, stores a short line, not the mail', () => {
  const list = [pos('p1', 'Acme', 'Engineer', 'interview', { url: 'https://acme.com/1' })];
  const late = { from: 'jobs@acme.com', subject: 'Thanks for applying', text: 'We have received your application.' };
  assert.equal(emailUpdate(late, list), null, 'a late confirmation does not undo the interview');
  const u = emailUpdate({ from: 'jobs@acme.com', subject: 'Offer', text: 'Pleased to offer you the role. Salary: secret.' }, list);
  assert.equal(u.position.id, 'p1');
  assert.equal(u.suggest, 'offer');
  assert.equal(u.text, 'Email from acme.com looks like an offer. Move to Offer?');
  assert.ok(!u.text.includes('secret'));
  assert.equal(worthSuggesting('offer', 'rejected'), true);
  assert.equal(worthSuggesting('closed', 'interview'), false);
});

test("gmailQuery: domains and quoted names, operators can't be injected", () => {
  const q = gmailQuery([
    pos('p1', 'Acme', 'Eng', 'applied', { url: 'https://careers.acme.com/1' }),
    pos('p2', 'Evil" OR from:(x', 'Eng', 'interview', { url: 'https://boards.greenhouse.io/evil/1' }),
    pos('p3', 'Done', 'Eng', 'rejected', { url: 'https://done.com' }),
  ], 3);
  assert.equal(q, 'newer_than:3d (from:acme.com OR "Acme" OR "Evil OR from: x")');
  assert.equal(gmailQuery([], 3), '');
});
