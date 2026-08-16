// Shared helpers for Pages Functions (Cloudflare Workers runtime).
export const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } });

export const err = (status, code, message, details = {}) => json({ ok: false, error: { code, message, details } }, status);

// Call a Supabase RPC as `anon` (only SECURITY DEFINER read functions are granted to anon).
export async function rpc(env, fn, args, { cacheSeconds = 0, ctx, request } = {}) {
  const url = `${env.SUPABASE_URL}/rest/v1/rpc/${fn}`;
  const init = { method: 'POST', headers: { apikey: env.SUPABASE_ANON, authorization: `Bearer ${env.SUPABASE_ANON}`, 'content-type': 'application/json', 'content-profile': 'booking', 'accept-profile': 'booking' }, body: JSON.stringify(args) };
  // Edge cache: key on fn+args so 100 visitors in 10 s -> 1 DB call.
  const cache = caches.default;
  const cacheKey = new Request(`https://cache.wayfarer.local/${fn}?${encodeURIComponent(JSON.stringify(args))}`, { method: 'GET' });
  if (cacheSeconds > 0) {
    const hit = await cache.match(cacheKey);
    if (hit) return hit.json();
  }
  const r = await fetch(url, init);
  if (!r.ok) { const t = await r.text(); throw new Error(`rpc ${fn} ${r.status}: ${t.slice(0, 300)}`); }
  const data = await r.json();
  if (cacheSeconds > 0 && ctx) {
    ctx.waitUntil(cache.put(cacheKey, new Response(JSON.stringify(data), { headers: { 'content-type': 'application/json', 'cache-control': `public, max-age=${cacheSeconds}` } })));
  }
  return data;
}

// Forward a request to an n8n webhook with the internal secret. Never exposes n8n to the browser.
export async function n8n(env, path, { method = 'POST', body, headers = {}, query = '' } = {}) {
  const r = await fetch(`${env.N8N_BASE}/webhook/${path}${query}`, {
    method, headers: { 'content-type': 'application/json', 'x-booking-secret': env.BOOKING_SECRET, ...headers },
    body: method === 'GET' ? undefined : JSON.stringify(body || {}),
  });
  const text = await r.text();
  let data; try { data = JSON.parse(text); } catch { data = { ok: false, error: { code: 'upstream_error', message: 'Booking service returned an unexpected response', details: {} } }; }
  return { status: r.status, data };
}

// Simple per-IP token bucket in memory (per isolate) — a soft limit in front of n8n; the DB enforces the real one.
const buckets = new Map();
export function softLimit(ip, limit = 30, windowMs = 60_000) {
  const now = Date.now(); const b = buckets.get(ip) || { n: 0, t: now };
  if (now - b.t > windowMs) { b.n = 0; b.t = now; }
  b.n++; buckets.set(ip, b);
  return b.n <= limit;
}
