import { compare } from './compare.mjs';

export const sum = values => values.reduce((amount, n) => amount + n, 0);
export const signed = n => n > 0 ? '+' + n : n < 0 ? '−' + Math.abs(n) : '0';
export const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function previous(sessions, index) {
  const anchor = sessions[index];
  return sessions.slice(index + 1).map((session, i) => ({
    session, index: index + 1 + i, result: compare(anchor, session),
  }));
}

// Equal setups can be separated by skipped workouts. Columns are visits, not time intervals.
export function matchedHistory(anchor, index, entries) {
  const history = [];
  for (let i = entries.length - 1; i >= 0; --i) {
    if (entries[i].result) history.push(entries[i]);
  }
  history.push({ session: anchor, index });
  return history;
}

export function trend(history) {
  if (history.length < 3) return null;
  const latest = history.at(-1).session;
  const totals = history.map(({ session }) => sum(session.reps));
  const min = Math.min(...totals);
  const max = Math.max(...totals);
  const context = min === max ? `${plural(min, 'rep')} each time.` :
    `Totals ranged from ${min} to ${max} reps.`;

  let longest = 1, set = 0;
  for (const [i, value] of latest.reps.entries()) {
    let count = 1;
    for (let j = history.length - 2; j >= 0 && history[j].session.reps[i] === value; j--) count++;
    if (count > longest) {
      longest = count;
      set = i;
    }
  }
  if (longest >= 3) {
    const period = longest === history.length ? `all ${longest}` : `the last ${longest}`;
    return [`Set ${set + 1} held at ${plural(latest.reps[set], 'rep')}`,
      `That count was the same in ${period} matched sessions. ${context}`];
  }
  const since = totals.at(-1) - totals[0];
  const diff = since === 0 ? 'The first and last totals match' :
    `${Math.abs(since)} ${since > 0 ? 'more' : 'fewer'} ${Math.abs(since) === 1 ? 'rep' : 'reps'} from first to last`;
  return [diff, `${context} The chart includes ${history.length} sessions with this setup.`];
}

// Start with the newest possible comparison, even when it is a different exercise.
export function newest(groups) {
  let best = null;
  let fallback = null;
  for (const [lift, { sessions }] of groups.entries()) {
    for (const [date, session] of sessions.entries()) {
      const time = Date.parse(session.date);
      if (best && time <= best.time) break;
      if (!session.key) continue;
      // If no exact match exists, prefer a useful log with differences to inspect.
      const history = date + 1 < sessions.length;
      if (!fallback || (history && !fallback.history) || (history === fallback.history && time > fallback.time)) {
        fallback = { lift, date, time, history };
      }
      if (sessions.slice(date + 1).some(earlier => compare(session, earlier))) {
        best = { lift, date, time };
        break;
      }
    }
  }
  const { lift, date } = best || fallback || { lift: 0, date: 0 };
  return { lift, date };
}

export function displayWeight(kg, unit) {
  const value = unit === 'kg' ? kg : kg / 0.45359237;
  const rounded = Number(value.toFixed(unit === 'kg' ? 3 : 1));
  return `${rounded || value} ${unit}`;
}

export function skipReason(anchor, candidate, unit) {
  if (candidate.reason) return candidate.reason;
  if (Date.parse(anchor.date) === Date.parse(candidate.date)) return 'Same start time';
  const weights = candidate.weights;
  if (anchor.reason) return `${plural(weights.length, 'set')} · ${plural(sum(candidate.reps), 'rep')}`;
  if (weights.length !== anchor.weights.length) return `${plural(weights.length, 'set')} instead of ${anchor.weights.length}`;
  const mismatch = weights.findIndex((w, i) => w !== anchor.weights[i]);
  if (mismatch === -1) return 'Can’t match these logs';
  const other = displayWeight(weights[mismatch], unit);
  const selected = displayWeight(anchor.weights[mismatch], unit);
  if (other === selected) return `Set ${mismatch + 1} differs before rounding`;
  return `Set ${mismatch + 1} was ${other} instead of ${selected}`;
}

function describe(n) {
  return `${Math.abs(n)} ${n > 0 ? 'more' : 'fewer'}`;
}

export function insight(result) {
  const changes = result.perSet.map((n, i) => ({ n, set: i + 1 })).filter(item => item.n);
  if (!changes.length) return ['Same reps in every set', 'Both logs match set for set, including the order.'];
  const gain = changes.filter(item => item.n > 0);
  const loss = changes.filter(item => item.n < 0);
  if (gain.length && loss.length) {
    const positive = sum(gain.map(item => item.n));
    const negative = sum(loss.map(item => item.n));
    const title = result.delta === 0 ? 'Same total, different distribution' : 'The sets moved in both directions';
    const line = (howMany, which) => `${describe(howMany)} in ${which.length === 1 ? 'set ' + which[0].set : plural(which.length, 'set')}`;
    return [title, `${line(positive, gain)} and ${line(negative, loss)}. Net change across the matched sets is ${signed(result.delta)}.`];
  }
  const largest = Math.max(...changes.map(({ n }) => Math.abs(n)));
  const top = changes.filter(({ n }) => Math.abs(n) === largest);
  const steady = result.perSet.length - changes.length;
  const headline = top.length === 1 ? `Set ${top[0].set} changed the most` :
    `${plural(top.length, 'set')} tied for the biggest change`;
  const detail = changes.length <= 3
    ? changes.map(({ n, set }) => `${describe(n)} in set ${set}`).join(', ')
    : `${plural(changes.length, 'set')} with ${result.delta > 0 ? 'more' : 'fewer'} reps`;
  return [headline, detail + (steady ? `. ${plural(steady, 'set')} stayed the same.` : '.')];
}
