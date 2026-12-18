// §7.5 — one HTTP client wrapper, used everywhere, that throws consistently on
// non-2xx responses. Prevents the "optimistic UI update after a call that silently
// failed" bug class: every caller can rely on a thrown ApiError instead of separately
// checking res.ok.

export class ApiError extends Error {
  constructor(message, status, code, details) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const API_BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:4000/api';

let accessToken = null;
export function setAccessToken(token) {
  // Signing in/out changes what these endpoints return (an admin also sees inactive
  // services/staff), so cached reference data never crosses an auth change.
  if (token !== accessToken) clearApiCache();
  accessToken = token;
}

// Session cache for rarely-changing reference data that many pages load on their own
// (salon settings, the services list, the staff list). Each used to be re-downloaded on
// every page that needs it — with the API overseas, a ~0.7s round trip each time.
//  - Only these exact paths, only GET, only when no extra request options are passed.
//  - Simultaneous requests share one in-flight fetch (e.g. the home page and the WhatsApp
//    button both asking for settings on load).
//  - Any write (POST/PATCH/PUT/DELETE) under the same path clears it, so an admin's edit
//    shows up straight away; it also expires after CACHE_TTL_MS as a backstop.
//  - Failed requests are never cached. Callers get their own copy of the data.
const CACHEABLE_PATHS = new Set(['/settings', '/services', '/staff']);
const CACHE_TTL_MS = 5 * 60_000;
const responseCache = new Map(); // path -> { promise, expiresAt }

export function clearApiCache() {
  responseCache.clear();
}

function invalidateCacheFor(path) {
  const root = `/${path.split('?')[0].split('/')[1] || ''}`;
  responseCache.delete(root);
}

function cachedGet(path, opts) {
  if (!CACHEABLE_PATHS.has(path) || (opts && Object.keys(opts).length > 0)) {
    return request(path, { ...opts, method: 'GET' });
  }
  const hit = responseCache.get(path);
  if (hit && hit.expiresAt > Date.now()) return hit.promise.then((data) => structuredClone(data));
  const promise = request(path, { method: 'GET' });
  responseCache.set(path, { promise, expiresAt: Date.now() + CACHE_TTL_MS });
  promise.catch(() => {
    if (responseCache.get(path)?.promise === promise) responseCache.delete(path);
  });
  return promise.then((data) => structuredClone(data));
}

// The refresh token used to live in an httpOnly cookie, until a real repro showed mobile
// browsers (Samsung Internet's default cross-site-cookie block among them) silently
// refusing to store/send a cookie set by a different domain than the one being browsed
// (this frontend on Vercel, the API on Render) — every page reload looked like a logout.
// Kept in this origin's own localStorage instead: no cross-site cookie policy applies to
// that. Wrapped in try/catch — private browsing mode can throw on access.
const REFRESH_TOKEN_KEY = 'nbm_refresh_token';

export function getRefreshToken() {
  try {
    return localStorage.getItem(REFRESH_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setRefreshToken(token) {
  try {
    if (token) localStorage.setItem(REFRESH_TOKEN_KEY, token);
    else localStorage.removeItem(REFRESH_TOKEN_KEY);
  } catch {
    // Private browsing / storage disabled — session just won't survive a reload.
  }
}

// AuthContext registers this so a 401 from any request (access token expired/invalid)
// clears client-side auth state consistently, instead of each call site having to
// remember to handle it.
let onUnauthorized = null;
export function setUnauthorizedHandler(fn) {
  onUnauthorized = fn;
}

// Plain requests are fast (JSON CRUD) — 30s is already generous. File uploads need much
// more: routed through Render's free tier then relayed to Cloudinary, and Cloudinary's
// own video processing (transcoding/thumbnailing) is noticeably slower than its image
// path. Without any timeout at all, a slow/stuck upload just spun the button's loading
// state forever with zero feedback — found via a real large video upload doing exactly
// that in production.
const DEFAULT_TIMEOUT_MS = 30_000;

async function request(path, { method = 'GET', body, headers = {}, skipUnauthorizedHandler = false, timeoutMs = DEFAULT_TIMEOUT_MS, ...rest } = {}) {
  // FormData (file uploads) must go through as-is — JSON.stringify-ing it would send
  // "[object FormData]", and setting our own Content-Type would drop the multipart
  // boundary fetch generates automatically. Every other caller still gets plain JSON.
  const isFormData = body instanceof FormData;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  let res;
  try {
    res = await fetch(`${API_BASE_URL}${path}`, {
      method,
      headers: {
        ...(body && !isFormData ? { 'Content-Type': 'application/json' } : {}),
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        ...headers,
      },
      body: body ? (isFormData ? body : JSON.stringify(body)) : undefined,
      signal: controller.signal,
      ...rest,
    });
  } catch (err) {
    if (err.name === 'AbortError') {
      throw new ApiError('That took too long and timed out. Check your connection and try again.', 0, 'TIMEOUT');
    }
    throw new ApiError('Could not reach the server. Check your connection and try again.', 0, 'NETWORK_ERROR');
  } finally {
    clearTimeout(timeoutId);
  }

  const isJson = res.headers.get('content-type')?.includes('application/json');
  const payload = isJson ? await res.json().catch(() => null) : null;

  if (!res.ok) {
    if (res.status === 401 && !skipUnauthorizedHandler) onUnauthorized?.();
    throw new ApiError(
      payload?.error?.message || `Request failed with status ${res.status}`,
      res.status,
      payload?.error?.code,
      payload?.error
    );
  }

  return payload;
}

// Writes clear the matching cached GET whether they succeed or fail (a failed write may
// still have partly applied) — `finally`, so the error still reaches the caller.
const write = (method) => (path, body, opts) =>
  request(path, { ...opts, method, body }).finally(() => invalidateCacheFor(path));

export const apiClient = {
  get: (path, opts) => cachedGet(path, opts),
  post: write('POST'),
  patch: write('PATCH'),
  put: write('PUT'),
  delete: (path, opts) => request(path, { ...opts, method: 'DELETE' }).finally(() => invalidateCacheFor(path)),
};
