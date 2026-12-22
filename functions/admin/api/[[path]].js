import { n8n, rpc, json, err } from '../../_lib.js';
// Admin API. Sits behind Cloudflare Access: every request must carry a valid Cf-Access-Jwt-Assertion.
// Reads (floor, guest, day, settings) -> Supabase staff_rpc (no n8n executions spent on polling).
// Writes -> n8n wf-admin with the manager's email as actor.
async function verifyAccess(request, env) {
  if (env.DEV_ACTOR && (request.headers.get('host') || '').startsWith('127.0.0.1')) return env.DEV_ACTOR; // local development only (.dev.vars); never set in production
  const jwt = request.headers.get('cf-access-jwt-assertion') || (request.headers.get('cookie') || '').match(/CF_Authorization=([^;]+)/)?.[1];
  if (!jwt) return null;
  if (!env.ACCESS_TEAM_DOMAIN || !env.ACCESS_AUD) return null; // fail closed until Access is configured
  const [h, p, s] = jwt.split('.'); if (!h || !p || !s) return null;
  const b64 = x => Uint8Array.from(atob(x.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
  const header = JSON.parse(new TextDecoder().decode(b64(h))); const payload = JSON.parse(new TextDecoder().decode(b64(p)));
  if (payload.aud !== env.ACCESS_AUD && !(Array.isArray(payload.aud) && payload.aud.includes(env.ACCESS_AUD))) return null;
  if (payload.exp * 1000 < Date.now()) return null;
  // JWKS (cached by the edge)
  const certs = await (await fetch(`https://${env.ACCESS_TEAM_DOMAIN}/cdn-cgi/access/certs`, { cf: { cacheTtl: 3600 } })).json();
  const jwk = (certs.keys || []).find(k => k.kid === header.kid); if (!jwk) return null;
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64(s), new TextEncoder().encode(`${h}.${p}`));
  return ok ? payload.email : null;
}
export async function onRequest({ request, env, params }) {
  const email = await verifyAccess(request, env);
  if (!email) return err(403, 'unauthorized', 'Sign in via Cloudflare Access');
  const path = (params.path || []).join('/');
  const u = new URL(request.url);
  try {
    if (request.method === 'GET') {
      const map = { floor: ['floor', { at: u.searchParams.get('at') || '' }], guest: ['guest', { phone: u.searchParams.get('phone') || '', q: u.searchParams.get('q') || '', guest_id: u.searchParams.get('id') || '' }],
                    guests: ['guests', { filter: u.searchParams.get('filter') || 'all', q: u.searchParams.get('q') || '', offset: u.searchParams.get('offset') || '0', limit: u.searchParams.get('limit') || '50', sort: u.searchParams.get('sort') || '' }],
                    occupancy: ['occupancy', { id: u.searchParams.get('id') }], day: ['day', { date: u.searchParams.get('date') }], settings: ['settings', {}], stats: ['stats', { date: u.searchParams.get('date') || '' }] };
      // CRM reads take their query string as is; booking.crm_read() validates every parameter
      for (const k of ['calendar', 'crm_guests', 'crm_guest', 'waitlist', 'analytics', 'campaigns']) map[k] = [k, Object.fromEntries(u.searchParams)];
      const m = map[path]; if (!m) return err(404, 'not_found', 'Unknown endpoint');
      const data = await rpc(env, 'staff_rpc', { p_token: env.STAFF_READ_TOKEN, p_action: m[0], p: m[1] });
      return json({ ...data, actor: email });
    }
    if (request.method === 'POST' && path === 'action') {
      const body = await request.json();
      const { status, data } = await n8n(env, 'booking/admin', { body, headers: { 'x-actor-email': email } });
      return json(data, status);
    }
    // AI brief: the database returns a payload without names, phones, emails or allergies; only that goes to the model
    if (request.method === 'POST' && path === 'ai') {
      const b = await request.json(); const kind = b.kind === 'guest' ? 'guest' : 'day';
      const src = await rpc(env, 'staff_rpc', { p_token: env.STAFF_READ_TOKEN, p_action: 'ai_' + kind, p: kind === 'guest' ? { id: b.id } : { date: b.date || '' } });
      if (!src.ok) return json(src, 404);
      const { status, data } = await n8n(env, 'booking/ai', { body: { kind, data: src.data } });
      return json(data, status);
    }
    return err(405, 'method_not_allowed', 'Unsupported');
  } catch (e) { return err(503, 'upstream_error', 'Backend unavailable: ' + String(e.message).slice(0, 120)); }
}
