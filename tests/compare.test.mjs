import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze, compare } from '../public/compare.mjs';

const older = '2026-03-11T08:00:00Z';
const newer = '2026-03-13T08:00:00Z';
const set = (index, weight_kg = 40, reps = 8, type = 'normal') =>
  ({ index, type, weight_kg, reps, duration_seconds: null, distance_meters: null });
const block = (sets = [set(0)], extra = {}) => ({
  exercise_template_id: 'a', title: 'Press', superset_id: null, sets, ...extra,
});
const workout = (id, start_time, ...exercises) => ({ id, start_time, exercises });

test('matches by template and ordered working weights, independent of warmups and title changes', () => {
  const old = block([set(1, 35, 9), set(0, 40, 8)]);
  const latest = block([set(3, 35, 8), set(0, 15, 10, 'warmup'), set(2, 40, 11)], { title: 'New press' });
  const inputs = [workout('1', older, old), workout('2', newer, latest)];
  const snapshot = structuredClone(inputs);
  const [{ id, title, sessions }] = analyze(inputs);
  assert.equal(id, 'a');
  assert.equal(title, 'New press');
  const [current, prior] = sessions;
  assert.equal(typeof current.key, 'string');
  assert.equal(current.key, prior.key);
  assert.deepEqual(current, { date: newer, weights: [40, 35], reps: [11, 8], reason: null, key: prior.key });
  assert.deepEqual(compare(current, prior), { before: 17, after: 19, delta: 2, perSet: [3, -1] });
  assert.deepEqual(inputs, snapshot);
});

test('orders by actual instant, deduplicates workouts, and keeps same-name templates separate', () => {
  const recent = workout('b', '2026-03-11T07:30:00-03:00', block(undefined, { exercise_template_id: 'b' }));
  const first = workout('a', older, block());
  const groups = analyze([first, recent, first, recent]);
  assert.deepEqual(groups.map(group => [group.id, group.sessions.length]), [['b', 1], ['a', 1]]);
  assert.equal(compare(groups[0].sessions[0], groups[1].sessions[0]), null);
});

test('count, order, and unrounded weight must all match', () => {
  const [group] = analyze([
    workout('1', older, block([set(0, 40), set(1, 35)])),
    workout('2', newer, block([set(0, 40)])),
    workout('3', newer, block([set(0, 35), set(1, 40)])),
    workout('4', newer, block([set(0, 40.0000001), set(1, 35)])),
  ]);
  const prior = group.sessions.at(-1);
  for (const current of group.sessions.slice(0, -1)) {
    assert.notEqual(current.key, prior.key);
    assert.equal(compare(current, prior), null);
  }
});

test('does not invent a direction for equal instants or backdated comparisons', () => {
  const [{ sessions: [later, one, two] }] = analyze([
    workout('1', older, block()), workout('2', '2026-03-11T09:00:00+01:00', block()),
    workout('3', newer, block()),
  ]);
  assert.equal(compare(one, two), null);
  assert.equal(compare(one, later), null);
  assert.equal(compare(later, null), null);
  assert.deepEqual(compare(later, one), { before: 8, after: 8, delta: 0, perSet: [0] });
});

test('exclusions show one reason per workout without partial numbers or misleading comparisons', () => {
  const repeated = block([], { superset_id: 0 });
  const cases = [
    [[repeated, block(), block()], /more than once/],
    [[repeated], /superset/],
    [[block(undefined, { superset_id: undefined })], /Missing superset/],
    [[block([])], /No normal/],
    [[block([set(0, 10, 5, 'warmup')])], /No normal/],
    [[block([set(0), set(1, 25, 6, 'failure')])], /failure/],
    [[block([set(0), set(1, 25, 6, 'dropset')])], /drop/],
    [[block([set(0), null])], /Unknown/],
    [[block([{ ...set(0), duration_seconds: 30 }])], /Time/],
    [[block([{ ...set(0), distance_meters: 5 }])], /distance/],
    [[block([set(0), set(0)])], /Ambiguous/],
    ...[undefined, '0', -1, 0.5].map(index => [[block([set(index)])], /order/]),
    ...[null, '40', NaN, Infinity, -1, 0].map(kg => [[block([set(0), set(1, kg)])], /weight/]),
    ...[null, '8', 0, -1, 1.5, Infinity].map(reps => [[block([set(0, 40, reps)])], /reps/]),
  ];
  for (const [blocks, expected] of cases) {
    const [{ sessions }] = analyze([workout('1', older, block()), workout('2', newer, ...blocks)]);
    assert.equal(sessions.length, 2);
    const [current, prior] = sessions;
    assert.match(current.reason, expected);
    assert.equal(current.key, null);
    assert.deepEqual(current.weights, []);
    assert.deepEqual(current.reps, []);
    assert.equal(compare(current, prior), null);
  }
});

test('drops malformed identities and invalid or timezone-free dates without losing good records', () => {
  assert.deepEqual(analyze(null), []);
  const invalid = [null, '', 'not a date', '2026-02-29T08:00:00Z', '2026-03-13T24:00:00Z',
    '2026-03-13T08:00:00', '2026-03-13', 0];
  const groups = analyze([
    null, {}, workout('', older, block()), workout(1, older, block()),
    workout('bad', older, null, block([], { exercise_template_id: ' ' })),
    ...invalid.map((date, i) => workout(String(i), date, block())),
    workout('0', older, block()), workout('latest', newer, block(undefined, { title: '' })),
  ]);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].title, 'Press');
  assert.deepEqual(groups[0].sessions.map(s => s.date), [newer, older]);
});
