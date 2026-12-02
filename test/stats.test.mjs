import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stats, appliedAt } from '../extension/js/stats.js';
import { needsFollowUp } from '../extension/js/jobs.js';

const DAY = 86_400_000;
const now = new Date(2026, 11, 2, 12).getTime(); // Dec 2, 2026, noon local
const sig = (text, at, source = 'manual') => ({ at, source, text, unseen: false });
const pos = (status, extra = {}) => ({ id: Math.random().toString(36), company: 'A', title: 'B', status, watch: false, signals: [], updatedAt: 0, ...extra });

test('stats: weekly applications, how far they got, response rate and median reply time', () => {
  const s = stats([
    pos('saved'),
    pos('applied', { appliedOn: '2026-12-01' }),
    pos('applied', { signals: [sig('Moved to Applied', now - 2 * DAY)] }),
    pos('interview', { appliedOn: '2026-11-20', signals: [sig('Moved to Interview', new Date(2026, 10, 24).getTime())] }),
    pos('rejected', { appliedOn: '2026-11-10', signals: [sig('Moved to Rejected', new Date(2026, 10, 20).getTime())] }),
    pos('offer', { appliedOn: '2026-10-01', signals: [sig('Moved to Offer', new Date(2026, 9, 20).getTime()), sig('Moved to Interview', new Date(2026, 9, 7).getTime())] }),
    pos('applied', { appliedOn: 'last week' }), // free text from a sheet: counted as sent, but has no date
  ], now);
  assert.equal(s.weeks.length, 8);
  assert.equal(s.weeks.at(-1).count, 2, 'Dec 1 and two days ago fall in the last 7 days');
  assert.equal(s.weeks.reduce((a, w) => a + w.count, 0), 4, 'Oct 1 is older than 8 weeks; "last week" has no date');
  assert.deepEqual(s.reached, { saved: 7, applied: 6, interview: 2, offer: 1 });
  assert.equal(s.responseRate, 3 / 6);
  assert.equal(s.medianDays, 6, 'first replies after 4, 10 and 6 days');
});

test('stats with no applications', () => {
  const s = stats([pos('saved')], now);
  assert.equal(s.responseRate, null);
  assert.equal(s.medianDays, null);
});

test('appliedAt prefers the Applied date', () => {
  assert.equal(appliedAt(pos('applied', { appliedOn: '2026-11-05' })), new Date(2026, 10, 5).getTime());
  assert.equal(appliedAt(pos('applied', { signals: [sig('Moved to Applied', 42)] })), 42);
  assert.equal(appliedAt(pos('saved')), undefined);
});

test('needsFollowUp: quiet applications only, and not while a follow-up is open', () => {
  const p = pos('applied', { updatedAt: now - 8 * DAY });
  assert.equal(needsFollowUp(p, [], now, 7), true);
  assert.equal(needsFollowUp(p, [], now, 10), false);
  assert.equal(needsFollowUp({ ...p, status: 'interview' }, [], now, 7), false);
  assert.equal(needsFollowUp({ ...p, signals: [sig('Email', now - DAY)] }, [], now, 7), false, 'recent news');
  assert.equal(needsFollowUp(p, [{ id: 't', text: 'Follow up with A', done: false }], now, 7), false, 'follow-up todo open');
  assert.equal(needsFollowUp(p, [{ id: 't', text: 'Follow up with A', done: true, doneAt: now - DAY }], now, 7), false, 'followed up yesterday');
});
