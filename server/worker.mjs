const CALLBACK = '/oauth/callback';
const TOKEN_URL = 'https://hevy.com/api/token';
const MAX_PAGES = 3;
const PAGE_SIZE = 10;
const STATUS = { invalid: 400, expired: 401, denied: 403, empty: 422, limit: 429, upstream: 502, disabled: 503 };
const fail = error => Response.json({ error }, { status: STATUS[error] });
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const identifier = value => typeof value === 'string' && /^\S+$/.test(value);

function configured(url, env) {
  const local = url.protocol === 'http:' && url.hostname === 'localhost' && url.port !== '';
  return (url.protocol === 'https:' || local) && url.origin === env.PUBLIC_ORIGIN &&
    identifier(env.HEVY_CLIENT_ID) && identifier(env.HEVY_CLIENT_SECRET);
}

function cookieName(url) {
  return url.protocol === 'https:' ? '__Host-set-again' : 'set-again-local';
}

function stateCookie(url, state) {
  const secure = url.protocol === 'https:' ? '; Secure' : '';
  return `${cookieName(url)}=${state}; Max-Age=${state ? 600 : 0}; HttpOnly; SameSite=Lax; Path=/${secure}`;
}

function connect(url, env) {
  const state = Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join('');
  const auth = new URL('https://hevy.com/oauth/authorize');
  auth.search = new URLSearchParams({
    client_id: env.HEVY_CLIENT_ID, redirect_uri: url.origin + CALLBACK, state,
  }).toString();
  return Response.json({ url: auth.href }, { headers: { 'Set-Cookie': stateCookie(url, state) } });
}

// Bound decoded input even when the sender omits Content-Length.
async function readJson(message, remaining) {
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false });
  let text = '';
  for await (const chunk of message.body) {
    remaining -= chunk.byteLength;
    if (remaining < 0) throw new Error();
    text += decoder.decode(chunk, { stream: true });
  }
  return JSON.parse(text + decoder.decode());
}

class HevyError extends Error {}

async function hevy(url, options) {
  // Never forward a token on a redirect. The worker pins fetch_redirect_error support.
  const response = await fetch(url, {
    ...options, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(8000),
  });
  if (response.status === 429) throw new HevyError('limit');
  if (response.status === 401 || (url === TOKEN_URL && response.status === 400)) throw new HevyError('expired');
  if (response.status === 403) throw new HevyError('denied');
  if (response.status !== 200 || response.redirected) throw new HevyError('upstream');
  return readJson(response, url === TOKEN_URL ? 65536 : 2 * 1024 * 1024);
}

function check(condition) {
  if (!condition) throw new HevyError('upstream');
}

// Preserve explicit nulls and missing values separately. Never coerce strings to numbers.
function numericFields(source, keys) {
  const result = {};
  for (const key of keys) {
    if (!Object.hasOwn(source, key)) continue;
    check(source[key] === null || Number.isFinite(source[key]));
    result[key] = source[key];
  }
  return result;
}

function projectSet(set) {
  check(isObject(set) && (set.type == null || typeof set.type === 'string'));
  return {
    type: set.type,
    ...numericFields(set, ['index', 'weight_kg', 'reps', 'duration_seconds', 'distance_meters']),
  };
}

function projectExercise(exercise, templates) {
  check(isObject(exercise) && identifier(exercise.exercise_template_id) &&
    (exercise.title == null || typeof exercise.title === 'string') && Array.isArray(exercise.sets));
  const id = exercise.exercise_template_id;
  if (!templates.has(id)) templates.set(id, `e${templates.size + 1}`);
  return {
    exercise_template_id: templates.get(id),
    title: exercise.title ?? '',
    ...numericFields(exercise, ['superset_id']),
    sets: exercise.sets.map(projectSet),
  };
}

async function importWorkouts(code, env) {
  const token = await hevy(TOKEN_URL, {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'authorization_code', code,
      client_id: env.HEVY_CLIENT_ID, client_secret: env.HEVY_CLIENT_SECRET,
    }),
  });
  check(isObject(token) && identifier(token.access_token));

  // All account-specific data, including the replacement IDs, lives inside this request.
  const templates = new Map();
  const seen = new Set();
  const workouts = [];
  let pages;
  for (let page = 1; page <= MAX_PAGES; page++) {
    const data = await hevy(`https://api.hevyapp.com/v1/workouts?page=${page}&pageSize=${PAGE_SIZE}`, {
      method: 'GET', headers: { Authorization: `Bearer ${token.access_token}` },
    });
    check(isObject(data) && data.page === page && Number.isSafeInteger(data.page_count) &&
      data.page_count >= 0 && Array.isArray(data.workouts) && data.workouts.length <= PAGE_SIZE);
    pages ??= data.page_count;
    check(data.page_count === pages);
    if (!data.workouts.length && page === 1 && pages <= 1) return fail('empty');
    check(pages >= page && data.workouts.length > 0);

    for (const item of data.workouts) {
      check(isObject(item) && identifier(item.id) && typeof item.start_time === 'string' &&
        Number.isFinite(Date.parse(item.start_time)) && Array.isArray(item.exercises));
      const exercises = item.exercises.map(exercise => projectExercise(exercise, templates));
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      workouts.push({ id: `w${seen.size}`, start_time: item.start_time, exercises });
    }
    if (page === pages) break;
  }
  return Response.json({ workouts, truncated: pages > MAX_PAGES });
}

async function api(request, url, env) {
  const enabled = configured(url, env);
  if (url.pathname === '/api/config' && request.method === 'GET') return Response.json({ enabled });
  const importing = url.pathname === '/api/import';
  if ((!importing && url.pathname !== '/api/connect') || request.method !== 'POST') return fail('invalid');
  if (!enabled) return fail('disabled');
  if (request.headers.get('Origin') !== url.origin ||
      request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    return fail('invalid');
  }
  const payload = await readJson(request, 8192).catch(() => null);
  if (!isObject(payload)) return fail('invalid');
  if (!importing) return payload.consent === true ? connect(url, env) : fail('invalid');

  const { state, code, error } = payload;
  const prefix = cookieName(url) + '=';
  const cookies = (request.headers.get('Cookie') || '').split(';').map(c => c.trim()).filter(c => c.startsWith(prefix));
  if (typeof state !== 'string' || !/^[a-f0-9]{32}$/.test(state) ||
      cookies.length !== 1 || cookies[0] !== prefix + state) return fail('expired');
  if (error === 'access_denied') return fail('denied');
  if ((error != null && error !== '') || !identifier(code)) return fail('invalid');
  return importWorkouts(code, env);
}

async function assets(request, url, env) {
  if (!['GET', 'HEAD'].includes(request.method)) return fail('invalid');
  const index = url.pathname === CALLBACK || url.pathname === '/';
  if (index) url.pathname = '/index.html';
  url.search = '';
  // The asset binding must never receive OAuth codes, browser cookies, or referrers.
  const response = await env.ASSETS.fetch(new Request(url, { method: request.method, redirect: 'error' }));
  if (index && response.status !== 200) return fail('upstream');
  return response;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    let response;
    try {
      response = url.pathname.startsWith('/api/') ? await api(request, url, env) : await assets(request, url, env);
    } catch (error) {
      response = fail(error instanceof HevyError ? error.message : 'upstream');
    }
    // Only fixed, query-free routes can emit a security event. Never log request data or exceptions.
    if (request.method === 'POST' && request.url === env.PUBLIC_ORIGIN + url.pathname &&
        (url.pathname === '/api/connect' || url.pathname === '/api/import')) {
      console.info({
        event: url.pathname === '/api/connect' ? 'connect' : 'import',
        outcome: response.status === STATUS.empty ? 200 : response.status,
      });
    }
    const headers = new Headers(response.headers);
    if (url.pathname === '/api/import' && request.method === 'POST' && request.headers.get('Origin') === url.origin) {
      headers.set('Set-Cookie', stateCookie(url, ''));
    }
    headers.set('Cache-Control', 'no-store');
    headers.set('Referrer-Policy', 'no-referrer');
    headers.set('X-Content-Type-Options', 'nosniff');
    headers.set('X-Frame-Options', 'DENY');
    // Keep pre-approval access limited to the review link, away from public search.
    headers.set('X-Robots-Tag', 'noindex, nofollow');
    headers.set('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
    return new Response(response.body, { status: response.status, headers });
  },
};
