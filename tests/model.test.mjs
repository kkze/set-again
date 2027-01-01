import assert from 'node:assert/strict';
import test from 'node:test';
import { analyze } from '../public/compare.mjs';
import { example } from '../public/example.mjs';
import { displayWeight, insight, matchedHistory, newest, previous, signed, skipReason, trend } from '../public/model.mjs';

const groups = analyze(example);
const getLift = title => groups.find(group => group.title === title);
const bench = getLift('Bench Press').sessions;

test('the timeline orders only exact matches and explains a repeated final set', () => {
  const history = matchedHistory(bench[0], 0, previous(bench, 0));
  assert.deepEqual(history.map(entry => entry.index), [6, 4, 2, 0]);
  assert.deepEqual(trend(history), [
    'Set 3 held at 7 reps',
    'That count was the same in the last 3 matched sessions. Totals ranged from 21 to 26 reps.',
  ]);
  assert.equal(trend(history.slice(0, 2)), null);
  const pull = getLift('Deadlift').sessions;
  const lifts = matchedHistory(pull[0], 0, previous(pull, 0));
  assert.deepEqual(lifts.map(entry => entry.index), [6, 5, 4, 3, 1, 0]);
  assert.match(trend(lifts)[0], /10 more reps from first to last/);
});

test('starts with the most recent exact pair, bypassing a newer change in weight', () => {
  assert.deepEqual(newest(groups), { lift: 0, date: 0 });
  const history = previous(bench, 0);
  const matches = history.filter(item => item.result);
  assert.deepEqual(matches.map(item => item.index), [2, 4, 6]);
  assert.deepEqual(matches[0].result, { before: 23, after: 26, delta: 3, perSet: [2, 1, 0] });
  assert.equal(matches[1].result.delta, 2);
  assert.equal(insight(matches[0].result)[0], 'Set 1 changed the most');
  assert.equal(previous(bench, 1).some(item => item.result), false);
  assert.equal(newest([{ sessions: bench.slice(1) }]).date, 1);
});

test('explains skipped dates without rounding weights into a match', () => {
  const [now, heavier, , combined, , longer] = bench;
  assert.equal(skipReason(now, heavier, 'kg'), 'Set 3 was 65 kg instead of 60 kg');
  assert.equal(skipReason(now, heavier, 'lb'), 'Set 3 was 143.3 lb instead of 132.3 lb');
  assert.equal(skipReason(now, combined, 'kg'), 'Part of a superset');
  assert.equal(skipReason(now, longer, 'kg'), '4 sets instead of 3');
  assert.equal(displayWeight(60.001, 'lb'), displayWeight(60, 'lb'));
  assert.match(skipReason(now, { ...heavier, weights: [60, 60, 60.001] }, 'lb'), /before rounding/);
  assert.equal(skipReason(now, { ...heavier, date: now.date }, 'kg'), 'Same start time');
  assert.equal(previous(bench, 0)[0].result, null);
});

test('opposite changes remain visible in a tie, a decline and an unchanged log', () => {
  const compareLast = title => previous(getLift(title).sessions, 0)[0].result;
  const legs = compareLast('Leg Press');
  assert.equal(legs.delta, 0);
  assert.deepEqual(legs.perSet, [2, -1, -1]);
  assert.deepEqual(insight(legs), [
    'Same total, different distribution',
    '2 more in set 1 and 2 fewer in 2 sets. Net change across the matched sets is 0.',
  ]);
  const row = compareLast('Cable Row');
  assert.equal(signed(row.delta), '−2');
  assert.match(insight(row)[1], /1 more in set 2 and 3 fewer in 2 sets/);
  assert.match(insight({ delta: 0, perSet: [0, 0] })[0], /Same reps/);
});

test('with no match, prefer an eligible session with context over an isolated or excluded one', () => {
  const lonely = { sessions: [bench[0]] };
  const excluded = { sessions: [bench[3]] };
  const incline = getLift('Incline Press');
  assert.deepEqual(newest([excluded, lonely, incline]), { lift: 2, date: 0 });
  assert.deepEqual(newest([excluded, lonely]), { lift: 1, date: 0 });
  assert.deepEqual(newest([excluded]), { lift: 0, date: 0 });
  assert.deepEqual(newest([incline, { sessions: [bench[3], bench[4], bench[6]] }]), { lift: 1, date: 1 });
  assert.deepEqual(previous(incline.sessions, 2), []);
});
