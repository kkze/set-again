import assert from 'node:assert/strict';
import test from 'node:test';
import worker from '../server/worker.mjs';

const origin = 'https://set-again.example';
const env = { PUBLIC_ORIGIN: origin, HEVY_CLIENT_ID: 'public-id', HEVY_CLIENT_SECRET: 'fake-secret' };
const token = { access_token: 'fake-access', refresh_token: 'fake-refresh', username: 'private-user' };
const page = (page, page_count, ...workouts) => ({ page, page_count, workouts });
const workout = id => ({
  id, start_time: '2026-03-19T12:00:00Z', description: 'private description', media: ['private photo'],
  exercises: [{
    exercise_template_id: 'private-template', title: 'Bench press', notes: 'private notes', superset_id: null,
    sets: [{ index: 0, type: 'normal', weight_kg: 25.5, reps: 8, duration_seconds: null, distance_meters: null, rpe: 9 }],
  }],
});

// No test can fall through to the live service.
function mockHevy(t, ...responses) {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push(new Request(url, options));
    const next = responses.shift();
    if (next === undefined || next instanceof Error) throw next ?? new Error('Unexpected network request');
    return next instanceof Response ? next : Response.json(next);
  });
  return calls;
}

function post(path, body, cookie = '', headers = {}, config = env) {
  return worker.fetch(new Request(config.PUBLIC_ORIGIN + path, {
    method: 'POST', body: JSON.stringify(body),
    headers: { Origin: config.PUBLIC_ORIGIN, 'Content-Type': 'application/json; charset=utf-8', Cookie: cookie, ...headers },
  }), config);
}

function protectedHeaders(response) {
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  assert.equal(response.headers.get('Referrer-Policy'), 'no-referrer');
  assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff');
  const policy = response.headers.get('Content-Security-Policy');
  assert.match(policy, /frame-ancestors 'none'/);
  assert.match(policy, /script-src 'self'/);
  assert.match(policy, /img-src 'self' data:/);
  assert.doesNotMatch(policy, /unsafe-inline|unsafe-eval/);
}

async function connect(config = env) {
  const response = await post('/api/connect', { consent: true }, '', {}, config);
  assert.equal(response.status, 200);
  protectedHeaders(response);
  const data = await response.json();
  assert.deepEqual(Object.keys(data), ['url']);
  const url = new URL(data.url);
  const header = response.headers.get('Set-Cookie');
  return { url, header, cookie: header.split(';')[0], state: url.searchParams.get('state') };
}

async function runImport() {
  const { state, cookie } = await connect();
  const response = await post('/api/import', { code: 'fake-code', state, error: null }, cookie);
  protectedHeaders(response);
  assert.match(response.headers.get('Set-Cookie'), /Max-Age=0/);
  return response;
}

test('security events contain only fixed steps and outcomes, even on upstream failure', async t => {
  const events = [];
  t.mock.method(console, 'info', (...args) => events.push(args));
  mockHevy(t, new Error('private response'), token, page(1, 0));
  await runImport();
  await runImport();
  await post('/api/import?code=private', { state: 'private' });
  await worker.fetch(new Request(origin + '/oauth/callback?code=private'), env);
  assert.deepEqual(events, [
    [{ event: 'connect', outcome: 200 }], [{ event: 'import', outcome: 502 }],
    [{ event: 'connect', outcome: 200 }], [{ event: 'import', outcome: 200 }],
  ]);
});

test('serves the demo, privacy page and callback without leaking OAuth query or browser headers', async t => {
  const calls = mockHevy(t);
  const preview = 'https://preview.example';
  const assets = [];
  const config = { ASSETS: { async fetch(req) { assets.push(req); return new Response('static'); } } };
  for (const path of ['/', '/privacy.html', '/oauth/callback?code=private&state=private']) {
    const res = await worker.fetch(new Request(preview + path, {
      headers: { Cookie: 'sensitive', Referer: 'https://hevy.com/example' },
    }), config);
    protectedHeaders(res);
    assert.equal(res.status, 200);
    assert.equal(await res.text(), 'static');
  }
  assert.deepEqual(assets.map(req => req.url), ['/index.html', '/privacy.html', '/index.html'].map(p => preview + p));
  for (const req of assets) assert.deepEqual([...req.headers], []);
  assert.deepEqual(await (await worker.fetch(new Request(preview + '/api/config'), config)).json(), { enabled: false });
  assert.deepEqual(await (await post('/api/connect', { consent: true }, '', {}, { PUBLIC_ORIGIN: origin })).json(),
    { error: 'disabled' });
  assert.equal(calls.length, 0);
});

test('enables only the exact configured origin, allowing explicit localhost development ports', async t => {
  mockHevy(t);
  for (const [url, configured, enabled] of [
    [origin, origin, true], [origin, origin + '/', false], [origin, origin + '/foo', false],
    ['https://preview.example', origin, false], ['http://unsafe.example', 'http://unsafe.example', false],
    ['http://localhost', 'http://localhost', false], ['http://localhost:8787', 'http://localhost:8787', true],
  ]) {
    const res = await worker.fetch(new Request(url + '/api/config'), { ...env, PUBLIC_ORIGIN: configured });
    protectedHeaders(res);
    assert.deepEqual(await res.json(), { enabled });
  }
  const local = await connect({ ...env, PUBLIC_ORIGIN: 'http://localhost:8787' });
  assert.doesNotMatch(local.header, /Secure|__Host-/);
});

test('requires same-origin JSON and explicit consent before issuing fresh browser-bound state', async t => {
  const calls = mockHevy(t);
  for (const [consent, headers] of [
    [true, { Origin: 'https://untrusted.example' }], [true, { 'Content-Type': 'text/plain' }], ['true'], [false],
  ]) {
    const res = await post('/api/connect', { consent }, '', headers);
    assert.deepEqual(await res.json(), { error: 'invalid' });
    assert.equal(res.headers.has('Set-Cookie'), false);
  }
  const { url, header, state } = await connect();
  assert.equal(url.origin + url.pathname, 'https://hevy.com/oauth/authorize');
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    client_id: env.HEVY_CLIENT_ID, redirect_uri: origin + '/oauth/callback', state,
  });
  assert.match(state, /^[a-f0-9]{32}$/);
  assert.notEqual((await connect()).state, state);
  assert.match(header, /^__Host-set-again=/);
  for (const flag of ['Secure', 'HttpOnly', 'SameSite=Lax', 'Path=/', 'Max-Age=600']) assert.ok(header.includes(flag));
  assert.equal(calls.length, 0);
});

test('denial, missing code, wrong cookie and cross-origin import never attempt exchange', async t => {
  const calls = mockHevy(t);
  const { state, cookie } = await connect();
  for (const [payload, sentCookie, error] of [
    [{ state, error: 'access_denied' }, cookie, 'denied'], [{ state }, cookie, 'invalid'],
    [{ state, code: 'x' }, '', 'expired'], [{ state, code: 'x' }, cookie + '; ' + cookie, 'expired'],
    [{ state, code: 'x' }, (await connect()).cookie, 'expired'],
  ]) {
    const res = await post('/api/import', payload, sentCookie);
    assert.deepEqual(await res.json(), { error });
    assert.match(res.headers.get('Set-Cookie'), /Max-Age=0/);
  }
  const crossSite = await post('/api/import', { state, code: 'x' }, cookie, { Origin: 'https://other.example' });
  assert.deepEqual(await crossSite.json(), { error: 'invalid' });
  assert.equal(crossSite.headers.has('Set-Cookie'), false);
  assert.equal(calls.length, 0);
});

test('keeps secrets on the server and returns only scoped fields from at most three pages', async t => {
  const second = workout('private-2');
  delete second.exercises[0].superset_id;
  delete second.exercises[0].title;
  const third = workout('private-3');
  third.exercises[0].superset_id = 0;
  third.exercises[0].exercise_template_id = 'another-template';
  const calls = mockHevy(t, token, page(1, 4, workout('private-1')), page(2, 4, workout('private-1'), second),
    page(3, 4, third));
  const response = await runImport();
  assert.equal(response.status, 200);
  const body = await response.text();
  assert.doesNotMatch(body, /fake-|private|another-template|access_token|notes|rpe|media/);
  const result = JSON.parse(body);
  assert.deepEqual(Object.keys(result).sort(), ['truncated', 'workouts']);
  assert.equal(result.truncated, true);
  assert.deepEqual(result.workouts.map(w => w.id), ['w1', 'w2', 'w3']);
  assert.deepEqual(result.workouts[0], {
    id: 'w1', start_time: '2026-03-19T12:00:00Z',
    exercises: [{ exercise_template_id: 'e1', title: 'Bench press', superset_id: null,
      sets: [{ index: 0, type: 'normal', weight_kg: 25.5, reps: 8, duration_seconds: null, distance_meters: null }] }],
  });
  assert.deepEqual(result.workouts.map(w => w.exercises[0].exercise_template_id), ['e1', 'e1', 'e2']);
  assert.equal(Object.hasOwn(result.workouts[1].exercises[0], 'superset_id'), false);
  assert.equal(result.workouts[1].exercises[0].title, '');
  assert.equal(result.workouts[2].exercises[0].superset_id, 0);
  assert.equal(calls.length, 4);
  assert.equal(calls[0].url, 'https://hevy.com/api/token');
  assert.equal(calls[0].method, 'POST');
  assert.deepEqual(Object.fromEntries(await calls[0].formData()), {
    grant_type: 'authorization_code', code: 'fake-code', client_id: env.HEVY_CLIENT_ID, client_secret: env.HEVY_CLIENT_SECRET,
  });
  for (const [i, req] of calls.entries()) {
    assert.equal(req.redirect, 'error');
    assert.equal(req.cache, 'no-store');
    assert.equal(req.headers.has('Cookie'), false);
    if (i === 0) continue;
    assert.equal(req.url, `https://api.hevyapp.com/v1/workouts?page=${i}&pageSize=10`);
    assert.equal(req.method, 'GET');
    assert.equal(req.headers.get('Authorization'), 'Bearer fake-access');
  }
});

test('isolates imports and never reports partial results from malformed pages or service errors', async t => {
  const bad = workout('x');
  bad.exercises[0].sets[0].weight_kg = { private: 'sensitive' };
  const wrongType = workout('z');
  wrongType.exercises[0].sets[0].reps = '8';
  const cases = [
    ['expired', new Response('secret', { status: 400 })],
    ['limit', token, new Response('private', { status: 429 })],
    ['upstream', new Error('network secret')], ['upstream', { access_token: {} }],
    ['upstream', token, Response.redirect('https://elsewhere.example')],
    ['upstream', token, page(1, 1, wrongType)], ['upstream', token, page(1, 1, bad)],
    ['upstream', token, page(1, 2, workout('x')), page(1, 2, workout('y'))],
    ['upstream', token, page(1, 2, workout('x')), page(2, 3, workout('y'))],
    ['empty', token, page(1, 0)], ['empty', token, page(1, 1)],
  ];
  const calls = mockHevy(t, ...cases.flatMap(([, ...responses]) => responses), token, page(1, 1, workout('final')));
  for (const [error] of cases) {
    const res = await runImport();
    assert.equal(res.ok, false);
    assert.deepEqual(await res.json(), { error });
  }
  const final = await (await runImport()).json();
  assert.equal(final.truncated, false);
  assert.deepEqual(final.workouts.map(w => w.id), ['w1']);
  assert.equal(calls.length, cases.reduce((sum, c) => sum + c.length - 1, 2));
});
