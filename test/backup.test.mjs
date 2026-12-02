import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toBackup, parseBackup } from '../extension/js/backup.js';
import { DEFAULTS } from '../extension/js/types.js';

const sample = {
  settings: { ...DEFAULTS.settings, dailyGoal: 7, blocklist: ['videos.example'] },
  todos: [{ id: 't1', text: 'Learn Python', done: true, doneAt: 1700000000000, positionId: 'p1' }],
  sessions: [{ id: 's1', name: 'Morning', urls: ['https://jobs.example/1'], savedAt: 1 }],
  positions: [{
    id: 'p1', company: 'Acme', title: 'Engineer', url: 'https://jobs.acme.example/1', status: 'applied', appliedOn: '2026-11-01',
    notes: 'Call Monday', updatedAt: 5, watch: true, lastChecked: 4, signals: [{ at: 3, source: 'email', text: 'Email from acme.example looks like an offer', unseen: true, suggest: 'offer' }],
    interviewAt: 1800000000000, contact: { name: 'Dana', email: 'dana@acme.example' },
  }],
  history: { '2026-11-01': 3 },
  mail: { lastCheck: 9, seenIds: ['m1', 'm2'] },
};

test('backup round trip keeps everything', () => {
  const r = parseBackup(toBackup(sample));
  assert.deepEqual(r.data, sample);
  assert.deepEqual(r.counts, { positions: 1, todos: 1, sessions: 1, days: 1 });
});

test('not a backup, or from a newer version', () => {
  for (const bad of ['', 'not json', '[]', '{"app":"other","version":1,"data":{}}', '{"app":"job-hunt-focus","version":1}']) {
    assert.match(parseBackup(bad).error, /isn't a Job Hunt Focus backup/, bad);
  }
  assert.match(parseBackup('{"app":"job-hunt-focus","version":2,"data":{}}').error, /newer version/);
});

test('hostile backup: bad URLs, wrong types, huge values and prototype keys are dropped or capped', () => {
  const file = JSON.stringify({
    app: 'job-hunt-focus', version: 1,
    data: {
      settings: { mode: 'evil', dailyGoal: 1e9, focusMin: 'x', blocklist: ['bad domain.com', 'ok.example', 42], extra: 1 },
      todos: [{ id: 't', text: 'x', url: 'javascript:alert(1)' }, { id: 't', text: 'duplicate id' }, { text: 'no id' }, 'junk'],
      sessions: [{ id: 's', name: 'x', urls: ['javascript:alert(1)', 'data:text/html,hi'] }],
      positions: [
        { id: 'p', company: 'A'.repeat(5000), title: 'T', url: 'javascript:alert(1)', status: 'hacked', watch: 'yes', signals: [{ at: 1, source: 'evil', text: 'hi', suggest: 'hacked' }, null],
          interviewAt: 'soon', contact: { email: 'javascript:alert(1)//@x', name: 42 } },
        { id: 'q', company: '', title: '' },
      ],
      history: { '2026-01-01': 2, PROTO: 5, 'bad key': 1, '2026-01-02': -4, '2026-01-03': 'x' },
    },
  }).replace('"PROTO"', '"__proto__"'); // a literal __proto__ key would set the prototype instead
  const { data } = parseBackup(file);
  assert.equal(data.settings.mode, 'blocklist');
  assert.equal(data.settings.dailyGoal, 50, 'clamped to the options-page max');
  assert.equal(data.settings.focusMin, DEFAULTS.settings.focusMin);
  assert.deepEqual(data.settings.blocklist, ['ok.example']);
  assert.equal('extra' in data.settings, false);
  assert.deepEqual(data.todos, [{ id: 't', text: 'x', done: false }], 'bad url dropped, duplicate id and junk skipped');
  assert.deepEqual(data.sessions, [], 'a session with no safe links is dropped');
  const [p] = data.positions;
  assert.equal(data.positions.length, 1, 'a position needs a company or title');
  assert.equal(p.company.length, 300);
  assert.equal(p.url, undefined);
  assert.equal(p.status, 'saved');
  assert.equal(p.watch, false);
  assert.deepEqual(p.signals, [{ at: 1, source: 'manual', text: 'hi', unseen: false }]);
  assert.equal(p.interviewAt, undefined);
  assert.equal(p.contact, undefined, 'an invalid contact email is dropped, so it never becomes a mailto: link');
  assert.deepEqual(data.mail, { lastCheck: 0, seenIds: [] });
  assert.deepEqual(data.history, { '2026-01-01': 2, '2026-01-02': 0 });
  assert.equal(Object.getPrototypeOf(data.history), Object.prototype);
  assert.equal({}.polluted, undefined);
});
