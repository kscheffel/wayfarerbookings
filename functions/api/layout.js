import { rpc, json, err } from '../_lib.js';
// GET /api/layout — static structure of the venue, cached 5 minutes at the edge.
export async function onRequestGet({ env, waitUntil, request }) {
  try {
    const data = await rpc(env, 'public_layout', {}, { cacheSeconds: 300, ctx: { waitUntil }, request });
    return json({ ok: true, ...data, floor_plan_aspect: 1.2515, turnstile_sitekey: env.TURNSTILE_SITEKEY, manager_whatsapp: env.MANAGER_WHATSAPP, bookings_open_from: env.BOOKINGS_OPEN_FROM || null },
                200, { 'cache-control': 'public, max-age=300' });
  } catch (e) { return err(503, 'bookings_unavailable', 'Booking service is temporarily unavailable'); }
}
