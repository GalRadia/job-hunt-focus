import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyEmail, cleanEmail, baseDomain, matchPosition, emailUpdate, worthSuggesting, gmailQuery, jobFromEmail } from '../extension/js/mail.js';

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

test('emailUpdate: moves only forward, stores a short line, not the mail', () => {
  const list = [pos('p1', 'Acme', 'Engineer', 'interview', { url: 'https://acme.com/1' })];
  const late = { from: 'jobs@acme.com', subject: 'Thanks for applying', text: 'We have received your application.' };
  assert.equal(emailUpdate(late, list), null, 'a late confirmation does not undo the interview');
  const u = emailUpdate({ from: 'jobs@acme.com', subject: 'Offer', text: 'Pleased to offer you the role. Salary: secret.' }, list);
  assert.equal(u.position.id, 'p1');
  assert.equal(u.status, 'offer');
  assert.equal(u.text, 'Email from acme.com looks like an offer. Moved to Offer.');
  assert.ok(!u.text.includes('secret'));
  assert.equal(worthSuggesting('offer', 'rejected'), true);
  assert.equal(worthSuggesting('closed', 'interview'), false);
});

test('gmailQuery: generic phrases for every kind of reply, no company names', () => {
  const q = gmailQuery(30);
  assert.match(q, /^newer_than:30d \("thank you for applying" OR .+\)$/);
  for (const p of ['"regret to inform"', '"schedule a call"', '"offer letter"', '"your application was sent"', '"לצערנו"']) assert.ok(q.includes(p), p);
  assert.equal(gmailQuery(0), gmailQuery(1), 'at least a day');
});

test('jobFromEmail: an untracked confirmation becomes a position', () => {
  const job = (from, subject, text = '', list = []) => jobFromEmail({ from, subject, text }, list);
  assert.deepEqual(
    { ...job('Acme Careers <no-reply@greenhouse.io>', 'Thank you for applying to Senior Engineer at Acme Corp!'), text: undefined },
    { company: 'Acme Corp', title: 'Senior Engineer', status: 'applied', text: undefined });
  assert.equal(job('jobs@acme.com', 'Your application for the Product Manager position at Acme', 'We have received your application.').title, 'Product Manager');
  assert.equal(job('LinkedIn <jobs-noreply@linkedin.com>', 'Gal, your application was sent to Northwind Labs').company, 'Northwind Labs');
  assert.equal(job('LinkedIn <jobs-noreply@linkedin.com>', 'Gal, your application was sent to Northwind Labs').title, 'Untitled job');
  assert.equal(job('Tidewave Talent Acquisition via Greenhouse <no-reply@greenhouse.io>', 'Thank you for your application').company, 'Tidewave');
  assert.equal(job('careers@contoso.com', 'Thanks for applying').company, 'Contoso', 'falls back to the sender domain');
  assert.equal(job('Greenhouse <no-reply@greenhouse.io>', 'Thanks for applying'), null, 'the ATS name is not a company');
  assert.equal(job('Dana Cohen <dana@gmail.com>', 'Thanks for applying'), null, 'a person on a personal mailbox is not a company');
  assert.equal(job('Maja Wypych <maja@acme.com>', 'Thanks for applying').company, 'Acme', 'a person on the company domain: the domain');
  assert.equal(job('No-reply <no-reply@acme.com>', 'Thanks for applying').company, 'Acme', 'a generic name: the domain');
  assert.equal(job('No-reply <no-reply@greenhouse.io>', 'Thanks for applying'), null, 'a generic name on an ATS: nothing');
  assert.equal(job('Kobre & Kim Recruiting Team <no-reply@kobrekim.com>', 'Thanks for applying').company, 'Kobre & Kim', 'a name that fits the domain');
  assert.deepEqual([job('jobs@acme.com', 'Interview invitation', "We'd like to schedule a call")?.company, job('jobs@acme.com', 'Interview invitation', "We'd like to schedule a call")?.status],
    ['Acme', 'interview'], 'an invitation for an untracked application adds it as Interview');
  assert.equal(job('jobs@acme.com', 'Weekly digest', 'Top companies hiring'), null, 'unclassified mail adds nothing');
  assert.equal(job('jobs@acme.com', 'Thanks for applying', '', [pos('p1', 'Acme', 'Eng', 'applied', { url: 'https://acme.com/1' })]), null, 'tracked already');
  assert.ok(!job('jobs@acme.com', 'Thanks for applying', 'Salary: secret').text.includes('secret'));
  const t = Date.now();
  job('x@y.com', 'application received ' + ' at'.repeat(5000), '');
  assert.ok(Date.now() - t < 200, 'hostile subjects stay fast');
});

test('jobFromEmail: company and title from the body when the subject has neither', () => {
  const kobre = 'Dear Gal, Thank you for your interest in the AI Engineer position at Kobre & Kim. Your application is currently being reviewed by the hiring team and we will be in touch soon if we think there is a good fit.';
  assert.equal(classifyEmail('Application update', kobre)?.status, 'applied', '"your application is being reviewed" is a confirmation');
  for (const [from, subject] of [
    ['Kobre & Kim Recruiting Team <no-reply@kobrekim.com>', 'Thank you for your application'],
    ['Kobre & Kim <noreply@myworkday.com>', 'Kobre & Kim | AI Engineer'],
    ['Recruiting <no-reply@greenhouse.io>', 'Application update'],
  ]) {
    const j = jobFromEmail({ from, subject, text: kobre }, []);
    assert.deepEqual([j?.company, j?.title], ['Kobre & Kim', 'AI Engineer'], subject);
  }
  const acme = (text) => jobFromEmail({ from: 'jobs@acme.com', subject: 'Application received', text }, []);
  assert.deepEqual([acme('Thanks for applying to the Senior Data Scientist role with Acme Corp. Bye').company, acme('Thanks for applying to the Senior Data Scientist role with Acme Corp. Bye').title], ['Acme Corp', 'Senior Data Scientist']);
  assert.equal(acme('Thanks for applying for a role at Acme.').title, 'Untitled job', 'an article alone is not a title');
  const t = Date.now();
  jobFromEmail({ from: 'x@y.com', subject: 'Application received', text: ' for x'.repeat(2000) }, []);
  jobFromEmail({ from: 'x@y.com', subject: 'Application received', text: ' apply for x'.repeat(1000) + ' application for ' + 'x'.repeat(2000) }, []);
  assert.ok(Date.now() - t < 200, 'hostile bodies stay fast');
});

test('jobFromEmail: the formats applicant-tracking systems actually send', () => {
  const job = (from, subject, text) => { const j = jobFromEmail({ from, subject, text }, []); return j && [j.company, j.title, j.status]; };
  const cases = [
    // Comeet: the company is the subdomain; a recruiter's name is not the company
    ['Dana Levi <notifications@tidewave.comeet-notifications.com>', 'Thank you', 'Thank you for submitting your CV.', ['Tidewave', 'Untitled job', 'applied']],
    ['Northwind <no-reply@northwind.comeet-notifications.com>', 'We Got It: Thanks for applying for Junior Full-Stack Developer', "Thanks for your interest in joining Northwind! We've received your application", ['Northwind', 'Junior Full-Stack Developer', 'applied']],
    ['Contoso <no-reply@contoso.comeet-notifications.com>', "We've got it, Gal! Your Junior Software Engineer application is here", 'Thank you for applying for a position at Contoso.', ['Contoso', 'Junior Software Engineer', 'applied']],
    ['Fabrikam <no-reply@fabrikam.comeet-notifications.com>', 'Thanks for applying for Data Engineer – Storage & Search', 'First of all thank you.', ['Fabrikam', 'Data Engineer – Storage & Search', 'applied']],
    ['44 ventures <no-reply@44ventures.comeet-notifications.com>', 'We Got It: Thanks for applying for Junior Developer – Automation@Litware', 'Thank you for applying for a position at Litware. We received your information', ['Litware', 'Junior Developer – Automation', 'applied']],
    // iCIMS / Workday: the company is in the address
    ['Maja Wypych <adatum+email+1x2y@talent.icims.com>', 'Thank you for your interest in Adatum', 'Thank you for applying. Hi Gal,', ['Adatum', 'Untitled job', 'applied']],
    ['wingtip <wingtip@myworkday.com>', 'Thank you for applying to Wingtip!', 'Thank you for your interest in the QA Engineer position at Wingtip Toys. Your application is currently being reviewed', ['Wingtip Toys', 'QA Engineer', 'applied']],
    // Lever: "Company | Your Name", role in the preview
    ['Proseware <no-reply@hire.lever.co>', 'Proseware | Gal Radia', 'Thank you for your interest in Proseware! We wanted to let you know we received your application for Technical Solution Engineer, ...', ['Proseware', 'Technical Solution Engineer', 'applied']],
    ['Proseware <no-reply@hire.lever.co>', 'Application Update from Proseware', 'Thank you for your interest in the Solution Engineer position at Proseware. After carefully considering your application, ...', ['Proseware', 'Solution Engineer', 'rejected']],
    // the preview ends before the rejection itself
    ['Woodgrove <no-reply@careers.woodgrove.com>', 'Thank you for applying for the Software Engineer position at Woodgrove', 'Thank you for submitting your resume. While your experience is certainly impressive, ...', ['Woodgrove', 'Software Engineer', 'rejected']],
    ['Litware <careers@litware.com>', 'Litware - Thank you for your interest', 'Thank you for taking the time to apply for the Software Engineer here at Litware. We have reviewed your background, and although your ...', ['Litware', 'Software Engineer', 'rejected']],
    ['HR Team <hr@relecloud.com>', 'Relecloud - Backend Engineer', 'Thank you for taking the time to apply for Backend Engineer at Relecloud. We appreciate your interest.', ['Relecloud', 'Backend Engineer', 'applied']],
    ['Coho <no-reply@coho.comeet-notifications.com>', 'Thanks for your recent interest in joining us at Coho Winery', 'Unfortunately, the Junior Data Engineer opportunity for which you ...', ['Coho Winery', 'Untitled job', 'rejected']],
    ['Earnwise <no-reply@earnwise.comeet-notifications.com>', 'We Got It ! Thanks for applying to theFull-Stack Developer Position at Earnwise', "We've received your application", ['Earnwise', 'Full-Stack Developer', 'applied']],
    ['Tests <info@tests-e2e.com>', 'Test Invitation from Fourth Coffee', 'You have been invited to take the Associate Engineer test.', ['Fourth Coffee', 'Untitled job', 'interview']],
    ['mail <mail@staffwell.co.il>', 'תודה על הגשת מועמדות!', 'קורות החיים שלך נקלטו בהצלחה במערכת שלנו.', ['Staffwell', 'Untitled job', 'applied']],
    // not employers
    ['Google <no-reply@accounts.google.com>', 'Security alert', 'New sign-in on Windows', null],
    ['Gal <gal@gmail.com>', 'AI Engineer - Gal Radia', "Hi, I'm applying for the AI Engineer position. My CV is attached.", null],
  ];
  for (const [from, subject, text, want] of cases) assert.deepEqual(job(from, subject, text), want, subject);
});

test('jobFromEmail: a rejected job is not added again', () => {
  const list = [pos('p1', 'Litware', 'Software Engineer', 'rejected')];
  assert.equal(jobFromEmail({ from: 'careers@litware.com', subject: 'Update', text: 'Unfortunately, we have decided to move forward with other candidates.' }, list), null);
  assert.equal(jobFromEmail({ from: 'careers@litware.com', subject: 'Thanks for applying for Data Analyst at Litware', text: '' }, list)?.title, 'Data Analyst', 'another role there is new');
});

