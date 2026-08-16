import { n8n, json, err, softLimit } from '../_lib.js';
// Proxies guest write endpoints to n8n. The browser never talks to n8n or Supabase directly.
const ROUTES = {
  'hold': 'booking/hold', 'hold/extend': 'booking/hold/extend', 'release': 'booking/release',
  'confirm': 'booking/confirm', 'cancel': 'booking/cancel', 'feedback': 'booking/feedback', 'f': 'booking/f',
};
export async function onRequest({ request, env, params }) {
  const path = (params.path || []).join('/');
  const target = ROUTES[path];
  if (!target) return err(404, 'not_found', 'Unknown endpoint');
  const ip = request.headers.get('cf-connecting-ip') || '0.0.0.0';
  if (!softLimit(ip)) return err(429, 'rate_limited', 'Too many requests');
  const method = request.method;
  if (method === 'GET' && (path === 'cancel' || path === 'f')) {
    const q = new URL(request.url).search;
    const { status, data } = await n8n(env, target, { method: 'GET', query: q });
    return json(data, status);
  }
  if (method !== 'POST') return err(405, 'method_not_allowed', 'POST only');
  let body; try { body = await request.json(); } catch { return err(400, 'validation_error', 'Body must be JSON'); }
  const { status, data } = await n8n(env, target, { body, headers: { 'cf-connecting-ip': ip, 'user-agent': request.headers.get('user-agent') || '' } });
  return json(data, status === 0 ? 503 : status);
}
