import { rpc, json, err, softLimit } from '../_lib.js';
// POST /api/unsubscribe?t=<token> — also serves the one-click List-Unsubscribe header of campaign emails.
export async function onRequestPost({ request, env }) {
  if (!softLimit(request.headers.get('cf-connecting-ip') || '0.0.0.0')) return err(429, 'rate_limited', 'Too many requests');
  const t = new URL(request.url).searchParams.get('t') || '';
  try { const d = await rpc(env, 'public_unsubscribe', { p_token: t }); return json(d, d.ok ? 200 : 404); }
  catch { return err(503, 'bookings_unavailable', 'Please try again in a minute'); }
}
