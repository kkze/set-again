import { analyze } from './compare.mjs';
import { example } from './example.mjs';
import { displayWeight, insight, matchedHistory, newest, plural, previous, signed, skipReason, sum, trend } from './model.mjs';

const el = id => document.getElementById(id);
function node(tag, className, text) {
  const item = document.createElement(tag);
  if (className) item.className = className;
  if (text != null) item.textContent = text;
  return item;
}

const dateFormat = options => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', ...options });
const when = dateFormat({ year: 'numeric' });
const shortDate = dateFormat({});
const withTime = dateFormat({ year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
const axes = 'http://www.w3.org/2000/svg';
const pageSize = 5;
const signClass = n => n < 0 ? ' negative' : n === 0 ? ' flat' : '';
let groups, live = false, enabled = false, unit = 'kg', lift = 0, date = 0, baseline, expanded;
let shownDates, dateLabels, showHistory = false;

function dateFor(session, compact = false) {
  const point = new Date(session.date);
  if (shownDates.has(when.format(point))) return withTime.format(point) + ' UTC';
  if (compact && point.getUTCFullYear() === new Date(groups[lift].sessions[date].date).getUTCFullYear()) {
    return shortDate.format(point);
  }
  return when.format(point);
}

function sessionPicker() {
  const sessions = groups[lift].sessions;
  const days = new Set();
  shownDates = new Set();
  for (const record of sessions) {
    const day = when.format(new Date(record.date));
    if (days.has(day)) shownDates.add(day);
    days.add(day);
  }
  dateLabels = sessions.map(item => dateFor(item));
  el('session').replaceChildren(...dateLabels.map((label, i) => new Option(label, i)));
  el('session').value = String(date);
  el('liftName').textContent = el('exercise').selectedOptions[0].text;
}

function renderLog(workouts, real = false, truncated = false) {
  const logs = analyze(workouts);
  if (!logs.length) throw new Error('empty');
  live = real;
  groups = logs;
  ({ lift, date } = newest(groups));
  el('source').textContent = live ? 'Your log' : 'Sample log';
  el('source').classList.toggle('live', live);
  el('sourceDetail').textContent = live
    ? `${plural(workouts.length, 'workout')}${truncated ? ' · Recent pages only' : ''}`
    : 'Fictional workouts';
  el('clear').hidden = !live;
  el('connect').hidden = live || !enabled;
  const counts = new Map();
  for (const { title } of groups) counts.set(title, (counts.get(title) || 0) + 1);
  const options = groups.map(({ title }, index) => {
    const duplicate = counts.get(title) > 1;
    return new Option(duplicate ? `${title} (${index + 1})` : title, index);
  });
  el('exercise').replaceChildren(...options);
  el('exercise').value = String(lift);
  el('workspace').hidden = false;
  sessionPicker();
  selectSession();
  el('loading').hidden = true;
}

function selectSession() {
  showHistory = false;
  baseline = previous(groups[lift].sessions, date).find(entry => entry.result)?.index;
  expanded = false;
  render();
}

function repStrip(n, max, current) {
  const strip = node('div', current ? 'rep-strip current' : 'rep-strip');
  const svg = document.createElementNS(axes, 'svg');
  svg.setAttribute('viewBox', '0 0 500 16');
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('aria-hidden', 'true');
  // A dense log uses one continuous bar so rendering cost is bounded.
  const slots = max <= 30 ? max : 1;
  const step = 500 / slots;
  for (let i = 0; i < (slots === 1 ? 1 : n); i++) {
    const rect = document.createElementNS(axes, 'rect');
    rect.setAttribute('x', String(i * step));
    rect.setAttribute('width', String(slots === 1 ? 500 * n / max : step - 4));
    rect.setAttribute('height', '16');
    rect.setAttribute('rx', '3');
    svg.append(rect);
  }
  strip.append(node('span', 'sr', current ? 'Selected ' : 'Earlier '), svg, node('span', 'rep-count', n));
  return strip;
}

function setChart(anchor, match) {
  const chart = el('chart');
  chart.replaceChildren();
  if (!anchor.key) return;
  const max = Math.max(...anchor.reps, ...(match?.session.reps || []));
  const key = node('div', 'plot-key');
  const legend = node('div', 'key-line');
  if (match) legend.append(node('span', 'legend-text', 'Earlier'));
  legend.append(node('span', 'legend-text current', 'Selected'));
  key.append(node('h2', null, 'Reps by set'), legend);
  const plot = node('div', 'plot');
  plot.setAttribute('role', 'list');
  anchor.weights.forEach((kg, i) => {
    const row = node('div', 'set-row');
    row.setAttribute('role', 'listitem');
    const label = node('div', 'set-info', `Set ${i + 1}`);
    label.append(node('span', null, displayWeight(kg, unit)));
    const strips = node('div', 'rep-strips');
    if (match) strips.append(repStrip(match.session.reps[i], max, false));
    strips.append(repStrip(anchor.reps[i], max, true));
    row.append(label, strips);
    if (match) {
      const delta = match.result.perSet[i];
      const label = node('span', 'change' + signClass(delta), signed(delta));
      label.setAttribute('aria-label', `Change ${signed(delta)} reps`);
      row.append(label);
    }
    plot.append(row);
  });
  chart.append(key, plot);
}

function historyGrid(history) {
  const chart = el('chart');
  const rail = node('div', 'rail');
  const table = node('table', 'matrix');
  const key = node('div', 'plot-key');
  const legend = node('div', 'tone-key', 'Fewer');
  for (let i = 0; i <= 4; i++) legend.append(node('i', 'tone-' + i));
  legend.append('More');
  key.append(node('h2', null, 'Reps by set'), legend);
  const head = table.createTHead().insertRow();
  const foot = table.createTFoot().insertRow();
  const body = table.createTBody();
  const label = (row, scope, text) => {
    const cell = node('th', null, text);
    cell.scope = scope;
    row.append(cell);
    return cell;
  };
  label(head, 'col', 'Session');
  label(foot, 'row', 'Total');
  const latest = history.at(-1).session;
  let low = Infinity, high = 0;
  for (const { session } of history) {
    for (const n of session.reps) {
      low = Math.min(low, n);
      high = Math.max(high, n);
    }
  }
  const rows = latest.weights.map((kg, i) => {
    const row = body.insertRow();
    label(row, 'row', 'Set ' + (i + 1)).append(node('small', null, displayWeight(kg, unit)));
    return row;
  });
  for (const { session, index } of history) {
    const col = label(head, 'col');
    const name = dateFor(session, true);
    if (index === date) {
      col.className = 'latest';
      col.append(name, node('span', 'sr', ' selected'));
    } else {
      const pick = node('button', null, name);
      pick.setAttribute('aria-label', `Compare with ${dateLabels[index]}`);
      pick.dataset.index = index;
      col.append(pick);
      if (index === history[0].index) col.className = 'prior';
    }
    rows.forEach((row, i) => {
      const reps = session.reps[i];
      const tone = low === high ? 2 : Math.round(4 * (reps - low) / (high - low));
      row.insertCell().append(node('span', 'tone-' + tone, reps));
    });
    const total = foot.insertCell();
    total.className = col.className;
    total.textContent = sum(session.reps);
  }
  table.setAttribute('aria-label', 'Matching workouts in chronological order, repetitions per set');
  rail.append(table);
  const note = node('p', 'matrix-note', 'Choose an earlier date above to compare it with ' + dateFor(latest, true) + '.');
  chart.replaceChildren(key, rail, note);
  rail.scrollLeft = rail.scrollWidth;
  if (rail.scrollWidth > rail.clientWidth) note.prepend('Scroll sideways to see all matches. ');
}

function totalBox(item, count, current) {
  const box = node('div');
  box.append(node('span', current ? 'key-label current' : 'key-label', current ? 'Selected' : showHistory ? 'First' : 'Earlier'),
    node('p', 'rep-total', count), node('p', 'key-date', dateFor(item, true)));
  return box;
}

function summary(anchor, match) {
  const summary = el('summary');
  summary.replaceChildren();
  if (!match) {
    const block = node('div', 'unpaired');
    block.append(node('span', 'small-label', dateLabels[date]),
      node('h2', null, anchor.reason || 'No earlier match'),
      node('p', null, anchor.reason ? 'This session can’t be paired under the same-set rules.' :
        `${plural(sum(anchor.reps), 'rep')} across ${plural(anchor.weights.length, 'normal set')}. There’s no earlier session with this exact sequence here.`));
    const nearest = newest([groups[lift]]).date;
    if (nearest !== date && previous(groups[lift].sessions, nearest).some(p => p.result)) {
      const back = node('button', 'text-button', 'Show the latest matched pair →');
      back.addEventListener('click', () => {
        date = nearest;
        el('session').value = String(date);
        selectSession();
        el('session').focus({ preventScroll: true });
      });
      block.append(back);
    }
    summary.append(block);
    return;
  }
  const { before, after, delta } = match.result;
  const main = node('div');
  const score = node('div', 'score-block');
  score.append(node('strong', 'score' + signClass(delta), signed(delta)),
    node('span', 'direction', Math.abs(delta) === 1 ? 'rep' : 'reps'));
  main.append(node('div', 'small-label', showHistory ? 'First to selected' : 'Change in total reps'), score);
  const allSame = anchor.weights.every(kg => kg === anchor.weights[0]);
  const pattern = allSame ? `${plural(anchor.weights.length, 'set')} × ${displayWeight(anchor.weights[0], unit)}` :
    `${plural(anchor.weights.length, 'set')} · Same sequence`;
  main.append(node('p', 'score-caption', pattern));
  const counts = node('div', 'score-sums');
  counts.append(totalBox(match.session, before, false), el('details').querySelector('svg').cloneNode(true),
    totalBox(anchor, after, true));
  summary.append(main, counts);
}

function explainMatch(anchor, match, timeline) {
  const panel = el('insight');
  const [headline, detail] = timeline ? trend(timeline) : match ? insight(match.result) :
    ['Try another session', anchor.reason ? 'Choose a different date or exercise. Excluded sets are never silently dropped to force a match.' :
      'An earlier workout could have a different weight, order or number of sets. Check the log to see why.'];
  const body = node('div');
  body.append(node('strong', null, headline), node('p', null, detail));
  const badge = node('span', 'insight-badge', match ? '≋' : 'i');
  badge.setAttribute('aria-hidden', 'true');
  panel.replaceChildren(badge, body);
}

function historyRows(anchor, entries, active) {
  const list = el('historyList');
  list.replaceChildren();
  const usable = entries.filter(p => p.result).length;
  el('priorCount').textContent = entries.length;
  el('historyNote').textContent = anchor.reason ? 'Earlier logs for this exercise' :
    usable ? `${usable} of ${entries.length} match${usable === 1 ? 'es' : ''} the selected weights and order.${usable > 1 ? ' Choose a date to compare.' : ''}` :
    'No matching pair for this date.';
  if (!entries.length) list.append(node('p', 'empty', 'This is the earliest entry in the loaded log for this exercise.'));
  const collapsed = showHistory ? pageSize : Math.max(pageSize, entries.findIndex(e => e.index === active) + 1);
  const count = expanded ? entries.length : collapsed;
  for (const entry of entries.slice(0, count)) {
    const { session, result, index } = entry;
    const selected = active === index;
    const item = node(result ? 'button' : 'div', result ? 'item' : 'item skip');
    const line = node('span', 'item-line');
    const time = node('time', null, dateFor(session, true));
    time.dateTime = session.date;
    line.append(time);
    let description = '';
    if (result) {
      line.append(node('span', 'item-total', plural(result.before, 'rep')));
      description = selected ? (showHistory ? 'First matching session' : 'Comparing now') : 'Same sets and weights';
      item.setAttribute('aria-pressed', String(selected));
      item.dataset.index = index;
    } else description = skipReason(anchor, session, unit);
    const copy = node('span', 'item-text');
    copy.append(line, node('span', 'item-desc', description));
    item.append(node('span', 'dot'), copy);
    list.append(item);
  }
  const more = el('more');
  more.hidden = collapsed >= entries.length;
  more.setAttribute('aria-expanded', String(expanded));
  more.textContent = expanded ? 'Show fewer sessions' : `Show ${entries.length - count} more`;
}

function render() {
  const { sessions } = groups[lift];
  const anchor = sessions[date];
  const entries = previous(sessions, date);
  const history = matchedHistory(anchor, date, entries);
  const active = showHistory ? history[0].index : baseline;
  const match = entries.find(item => item.index === active && item.result);
  el('views').hidden = history.length < 3;
  el('two').setAttribute('aria-pressed', String(!showHistory));
  el('all').setAttribute('aria-pressed', String(showHistory));
  el('all').textContent = `All ${history.length} matches`;
  summary(anchor, match);
  if (showHistory) historyGrid(history);
  else setChart(anchor, match);
  explainMatch(anchor, match, showHistory ? history : null);
  historyRows(anchor, entries, active);
  el('kg').setAttribute('aria-pressed', String(unit === 'kg'));
  el('lb').setAttribute('aria-pressed', String(unit === 'lb'));
}

el('exercise').addEventListener('change', event => {
  lift = Number(event.target.value);
  date = newest([groups[lift]]).date;
  sessionPicker();
  selectSession();
});
el('session').addEventListener('change', event => {
  date = Number(event.target.value);
  selectSession();
});
for (const name of ['kg', 'lb']) {
  el(name).addEventListener('click', () => {
    unit = name;
    render();
  });
}
for (const name of ['two', 'all']) {
  el(name).addEventListener('click', () => {
    showHistory = name === 'all';
    render();
  });
}
function chooseEarlier(event) {
  const button = event.target.closest('button[data-index]');
  if (!button) return;
  baseline = Number(button.dataset.index);
  showHistory = false;
  render();
  const pick = el('historyList').querySelector('[aria-pressed=true]');
  const fromGrid = event.currentTarget === el('chart');
  (fromGrid ? el('two') : pick).focus({ preventScroll: true });
  if (fromGrid || window.matchMedia('(max-width: 850px)').matches) {
    el('summary').scrollIntoView({ block: 'nearest' });
  }
}
el('historyList').addEventListener('click', chooseEarlier);
el('chart').addEventListener('click', chooseEarlier);
el('more').addEventListener('click', () => {
  expanded = !expanded;
  render();
});
for (const id of ['details', 'help']) {
  el(id).addEventListener('click', () => el('about').showModal());
}

export function showSample() {
  renderLog(example);
}

const problems = {
  empty: 'There are no exercises to display in these workouts.',
  denied: 'Hevy did not grant read access.',
  expired: 'The sign-in expired or this browser did not keep the sign-in cookie. Start a new connection here.',
  limit: 'Hevy’s request limit was reached. Wait a little before trying again.',
  invalid: 'This sign-in link is incomplete. Start a new connection from this page.',
  disabled: 'Connections are unavailable on this preview.',
  upstream: 'The workout log could not be loaded in full. No partial log is displayed.',
};

function alertUser(error) {
  const notice = el('notice');
  notice.textContent = (problems[error.message] || problems.upstream) + ' Showing fictional sample data.';
  const close = node('button', null, 'Dismiss');
  close.addEventListener('click', () => { notice.hidden = true; });
  notice.append(close);
  notice.hidden = false;
}

async function request(path, payload) {
  const response = await fetch(path, {
    method: payload ? 'POST' : 'GET', mode: 'same-origin', cache: 'no-store',
    redirect: 'error', referrerPolicy: 'same-origin',
    headers: payload ? { 'Content-Type': 'application/json' } : {},
    body: payload ? JSON.stringify(payload) : undefined,
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}

async function confirmConsent(event) {
  event.preventDefault();
  if (!enabled || !el('agree').checked) return;
  const button = event.currentTarget.querySelector('button');
  if (button.disabled) return;
  button.disabled = true;
  try {
    const { url } = await request('/api/connect', { consent: true });
    const auth = new URL(url);
    if (auth.origin !== 'https://hevy.com' || auth.pathname !== '/oauth/authorize') throw new Error('invalid');
    location.assign(auth.href);
  } catch (error) {
    alertUser(error);
  } finally {
    el('consent').close();
    button.disabled = false;
  }
}

function clearLog() {
  el('notice').hidden = true;
  renderLog(example);
}

export async function start() {
  el('connect').addEventListener('click', () => {
    el('consentForm').reset();
    el('consent').showModal();
  });
  el('consentForm').addEventListener('submit', confirmConsent);
  el('clear').addEventListener('click', clearLog);
  window.addEventListener('pagehide', () => {
    if (live) clearLog();
  });
  let exchange;
  if (location.pathname === '/oauth/callback') {
    const params = new URLSearchParams(location.search);
    history.replaceState(null, '', '/');
    exchange = { code: params.get('code'), state: params.get('state'), error: params.get('error') };
  }
  if (exchange) {
    el('loading').textContent = 'Checking matching sets in your recent workouts…';
    try {
      const { workouts, truncated } = await request('/api/import', exchange);
      enabled = true;
      renderLog(workouts, true, truncated);
      return;
    } catch (error) {
      alertUser(error);
    }
  }
  renderLog(example);
  try {
    const config = await request('/api/config');
    enabled = config.enabled === true;
    el('connect').hidden = !enabled;
  } catch {
    // The sample remains usable without a configured API.
  }
}
