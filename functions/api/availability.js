import { rpc, json, err } from '../_lib.js';
// GET /api/availability?date=YYYY-MM-DD&time=HH:MM|now&party_size=N — cached 10 s at the edge (§7.1).
export async function onRequestGet({ env, request, waitUntil }) {
  const u = new URL(request.url);
  const date = u.searchParams.get('date'), time = u.searchParams.get('time') || 'now';
  const party = Math.max(1, Math.min(20, parseInt(u.searchParams.get('party_size') || '2', 10) || 2));
  const dur = parseInt(u.searchParams.get('duration') || '', 10) || null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '') || !/^(now|\d{2}:\d{2})$/.test(time)) return err(400, 'validation_error', 'date and time are required');
  try {
    const fresh = u.searchParams.has('fresh'); // after a write the client asks for an uncached read (rare; writes are rare)
    const data = await rpc(env, 'public_availability_full', { p_date: date, p_time: time, p_party_size: party, p_duration: dur }, { cacheSeconds: fresh ? 0 : 10, ctx: { waitUntil }, request });
    return json(data, 200, { 'cache-control': 'public, max-age=10' });
  } catch (e) { return err(503, 'bookings_unavailable', 'Could not refresh table status'); }
}
