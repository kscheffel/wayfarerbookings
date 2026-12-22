/* Wayfarer CRM (behind Cloudflare Access). Reads: /admin/api/* → Supabase staff_rpc. Writes: /admin/api/action → n8n → booking.admin()/crm(). */
(() => {
  'use strict';
  if (!['wayfarer-book.pages.dev', 'localhost', '127.0.0.1'].includes(location.hostname)) { location.replace('https://wayfarer-book.pages.dev/admin/'); return; }
  document.head.appendChild(Object.assign(document.createElement('style'), { textContent: WayfarerFloor.CSS }));
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
  const TZ = 'Asia/Dubai';
  const fmt = (o) => { const f = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, ...o }); return (iso) => iso ? f.format(new Date(iso)) : '—'; };
  const T = fmt({ hour: '2-digit', minute: '2-digit', hour12: false }), D = fmt({ day: 'numeric', month: 'short' }), DY = fmt({ day: 'numeric', month: 'short', year: 'numeric' }), DL = fmt({ weekday: 'long', day: 'numeric', month: 'long' }), WD = fmt({ weekday: 'short' });
  const ymd = (iso) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(iso ? new Date(iso) : new Date());
  const noon = (d) => `${d}T12:00:00+04:00`;
  const addDays = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const NAV = [['today', 'Today', 'i-today'], ['calendar', 'Calendar', 'ic-cal'], ['guests', 'Guests', 'i-guests'], ['waitlist', 'Waitlist', 'i-wait'], ['insights', 'Insights', 'i-chart', 1], ['news', 'News', 'i-mail', 1], ['settings', 'Settings', 'i-gear', 1]];
  const ST = { hold: 'On hold', pending_approval: 'Needs approval', confirmed: 'Reserved', seated: 'Seated', closed: 'Visited', cancelled: 'Cancelled', no_show: 'No-show', expired: 'Expired' };
  const SEG = { vip: ['VIP', 'o'], regular: ['Regular', 'g'], recent: ['Recent', 'b'], slipping: ['Slipping away', 'o'], lost: ['Lost', 'r'], birthday: ['Birthday soon', 'o'], no_show: ['No-show risk', 'r'], consent: ['Agreed to news', 'g'], no_visits: ['No visits yet', ''] };
  const SEG_HINT = { regular: '3 or more visits, the last one within 45 days', recent: '1 or 2 visits, the last one within 45 days', slipping: 'Last visit 45 to 120 days ago', lost: 'Last visit more than 120 days ago', birthday: 'Birthday within 14 days', no_show: 'No-shows at or above the approval limit', consent: 'Can receive news by email', no_visits: 'In the database, no visit recorded in this system' };
  const S = { view: 'today', floor: null, sel: null, cal: null, q: { segment: '', tag: '', q: '' }, guests: [], days: 30, brief: null, busy: 0 };

  // ---------- helpers ----------
  async function api(path, body) {
    try {
      const r = await fetch('/admin/api/' + path, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
      const d = await r.json().catch(() => null); if (d) return d;
    } catch { /* network */ }
    return { ok: false, error: { code: 'network', message: 'No connection. Reload the page if this continues.' } };
  }
  const act = (action, p) => api('action', { action, ...p });
  const q = (o) => new URLSearchParams(Object.entries(o).filter(([, v]) => v !== '' && v != null)).toString();
  function toast(m) { const t = $('toast'); t.textContent = m; t.classList.add('on'); clearTimeout(t.h); t.h = setTimeout(() => t.classList.remove('on'), 2800); }
  function banner(e) { $('banner').innerHTML = e ? `<div class="note" role="alert">${esc(e.code === 'unauthorized' ? 'You are signed out. Reload the page to sign in again.' : e.message)}</div>` : ''; }
  const chip = (t, c) => `<span class="chip ${c || ''}">${esc(t)}</span>`;
  const segChips = (s, max = 3) => (s || []).filter((x) => SEG[x] && x !== 'no_visits' && x !== 'consent').slice(0, max).map((x) => chip(...SEG[x])).join(' ');
  const name = (g) => [g?.first_name, g?.last_name].filter(Boolean).join(' ') || g?.phone || 'Guest';
  const occName = (o) => o.kind === 'block' ? (o.block_reason || 'Blocked') : o.guest ? name(o.guest) : o.kind === 'walkin' ? 'Walk-in' : 'Guest';
  const wa = (p) => 'https://wa.me/' + String(p).replace(/\D/g, '');
  const field = (id, label, attrs = '', wide) => `<div class="f"${wide ? ' style="grid-column:1/-1"' : ''}><label for="${id}">${label}</label><input id="${id}" name="${id}" ${attrs}></div>`;
  let back = null;
  function open(html) { if (!$('drawer').classList.contains('on')) back = document.activeElement; $('dBody').innerHTML = html; $('drawer').classList.add('on'); $('scrim').classList.add('on'); document.body.style.overflow = 'hidden'; $('drawer').scrollTop = 0; $('drawer').focus({ preventScroll: true }); }
  function close() { $('drawer').classList.remove('on'); $('scrim').classList.remove('on'); document.body.style.overflow = ''; S.sel = null; if (S.view === 'today' && S.floor) paintFloor(); back?.isConnected && back.focus({ preventScroll: true }); }
  $('dClose').onclick = close; $('scrim').onclick = close; document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  const head = (t, sub, chips) => `<div class="d-head"><h2 id="dTitle">${esc(t)}</h2>${sub ? `<p class="meta">${sub}</p>` : ''}${chips ? `<div class="row">${chips}</div>` : ''}</div>`;
  // form in the drawer; submit() returns an API result
  function form(title, sub, fields, label, submit, done) {
    open(`${head(title, sub)}<form class="form" id="fm" novalidate>${fields}<p class="err" id="fe" role="alert"></p><div class="row"><button class="btn pri" id="fs">${label}</button><button type="button" class="btn" id="fc">Cancel</button></div></form>`);
    $('fc').onclick = close;
    $('fm').onsubmit = async (e) => { e.preventDefault(); const b = $('fs'); if (b.disabled) return; b.disabled = true; $('fe').textContent = ''; const r = await submit(Object.fromEntries(new FormData($('fm')))); b.disabled = false; if (r.ok) done(r); else $('fe').textContent = errText(r); };
  }
  function errText(r) { const c = r.error?.details?.conflicts; return (r.error?.message || 'Something went wrong') + (c?.length ? '. Already there: ' + c.map((x) => `${T(x.starts_at)}–${T(x.ends_at)} ${x.guest_name || ''}`.trim()).join(', ') : ''); }
  function confirmBox(title, text, label, yes) { open(`${head(title)}<p>${text}</p><p class="err" id="fe" role="alert"></p><div class="row"><button class="btn pri" id="y">${label}</button><button class="btn" id="n">Back</button></div>`); $('n').onclick = close; $('y').onclick = async () => { $('y').disabled = true; const r = await yes(); if (r && !r.ok) { $('fe').textContent = errText(r); $('y').disabled = false; } }; }
  async function run(action, p, msg) { const r = await act(action, p); if (!r.ok) { toast(errText(r)); return r; } toast(r.message || msg); close(); load(); return r; }

  // ---------- navigation ----------
  function nav() {
    const w = S.floor?.waiting; $('rail').innerHTML = '<div class="logo">Wayfarer</div>' + NAV.map(([k, l, i, d]) => `<button class="${d ? 'd' : ''}" data-v="${k}" ${S.view === k ? 'aria-current="page"' : ''}><svg viewBox="0 0 24 24"><use href="#${i}"/></svg>${l}${k === 'waitlist' && w ? `<span class="n">${w}</span>` : ''}</button>`).join('') + `<button class="more" id="more" ${NAV.some((n) => n[3] && n[0] === S.view) ? 'aria-current="page"' : ''}><svg viewBox="0 0 24 24"><use href="#i-more"/></svg>More</button><div class="who">${esc(S.actor || '')}</div>`;
    $('rail').querySelectorAll('[data-v]').forEach((b) => b.onclick = () => go(b.dataset.v));
    $('more').onclick = () => { open(`${head('More')}<div class="acts">${NAV.filter((n) => n[3]).map((n) => `<button class="btn" data-v="${n[0]}">${n[1]}</button>`).join('')}</div>`); $('dBody').querySelectorAll('[data-v]').forEach((b) => b.onclick = () => { close(); go(b.dataset.v); }); };
  }
  function go(v) { S.view = v; location.hash = v; nav(); $('title').textContent = NAV.find((n) => n[0] === v)[1]; $('sub').textContent = ''; $('tools').innerHTML = ''; $('main').innerHTML = '<p class="sk">Loading…</p>'; banner(); window.scrollTo(0, 0); load(); }
  const views = {};
  async function load() { const v = S.view, n = ++S.busy; const r = await views[v].get(); if (n !== S.busy || v !== S.view) return; if (!r.ok) { banner(r.error || {}); return; } banner(); if (r.actor) S.actor = r.actor; views[v].show(r); nav(); }

  // ---------- today ----------
  views.today = {
    get: async () => { const [f, w] = await Promise.all([api('floor'), api('waitlist')]); if (f.ok) { f.waiting = (w.items || []).filter((x) => x.date === ymd(f.server_now)).length; f.wl = w.items || []; } return f; },
    show(f) {
      S.floor = f; const now = new Date(f.server_now).getTime(), list = f.today || [], live = list.filter((o) => ['confirmed', 'pending_approval', 'seated'].includes(o.status));
      $('title').textContent = 'Today'; $('sub').textContent = `${DL(f.server_now)} · updated ${T(f.server_now)}${f.settings.bookings_enabled ? '' : ' · online booking is paused'}`;
      $('tools').innerHTML = '<button class="btn org" id="bDay">AI day brief</button><button class="btn pri" id="bNew">New booking</button>'; $('bNew').onclick = () => newBooking({}); $('bDay').onclick = dayBrief;
      const al = [];
      for (const o of list) {
        const st = new Date(o.starts_at).getTime(), who = `Table ${o.table_code}, ${occName(o)}`;
        if (o.status === 'pending_approval') al.push(['r', o, `${who}: needs your approval`]);
        else if (o.status === 'confirmed' && o.kind === 'booking' && now - st > f.settings.no_show_alert_minutes * 6e4) al.push(['r', o, `${who}: ${Math.round((now - st) / 6e4)} min late`]);
      }
      for (const t of f.tables) { const c = t.current; if (c?.status !== 'seated') continue;
        if (ymd(c.seated_at) !== ymd(f.server_now)) al.push(['r', c, `Table ${t.code} is still open since ${D(c.seated_at)}. Release it?`]);
        else if (t.next && new Date(t.next.starts_at).getTime() - now < f.settings.overstay_alert_minutes * 6e4) al.push(['', c, `Table ${t.code} is still seated, next booking at ${T(t.next.starts_at)}`]); }
      const cov = list.filter((o) => ['confirmed', 'pending_approval', 'seated', 'closed'].includes(o.status)).reduce((a, o) => a + (o.party_size || 0), 0);
      $('main').innerHTML = `<div id="brief">${S.brief || ''}</div><div class="today"><div><div class="floor" id="floor"></div><div class="legend"><span><i></i>Free</span><span class="s"><i></i>Seated</span><span class="v"><i></i>Reserved</span><span class="h"><i></i>On hold</span><span class="k"><i></i>Blocked</span></div></div>
        <div><div class="kpis"><div><span class="num">${list.filter((o) => o.kind === 'booking').length}</span><span class="meta">bookings</span></div><div><span class="num">${cov}</span><span class="meta">covers</span></div><div><span class="num">${f.tables.filter((t) => t.ui_status === 'free').length}</span><span class="meta">tables free now</span></div><div><span class="num">${f.waiting}</span><span class="meta">waiting</span></div></div>
        ${al.map(([c, o, t], i) => `<button class="alert ${c}" data-al="${i}"><span>${esc(t)}</span><span class="meta">Open</span></button>`).join('')}
        <div class="sec"><h3>Coming and seated</h3><span class="meta">${live.length}</span></div><div class="list">${live.map(li).join('') || '<div class="empty"><b>A quiet moment</b>No bookings ahead today.</div>'}</div>
        ${list.length > live.length ? `<div class="sec"><h3>Finished</h3></div><div class="list">${list.filter((o) => !live.includes(o)).map(li).join('')}</div>` : ''}</div></div>`;
      paintFloor(); wireOcc($('main')); $('main').querySelectorAll('[data-al]').forEach((b) => b.onclick = () => openOcc(al[+b.dataset.al][1].id));
    },
  };
  const li = (o) => `<button class="li" data-occ="${o.id}"><span class="tm">${T(o.starts_at)}</span><span class="tb ${o.kind === 'block' ? 'block' : o.status}">${esc(o.table_code)}</span><span class="ell"><span class="nm">${esc(occName(o))}</span><br><span class="meta">${o.kind === 'block' ? 'Blocked until ' + T(o.ends_at) : `${plural(o.party_size || 0, 'guest')} · ${ST[o.status]}`}${o.guest_note ? ' · ' + esc(o.guest_note) : ''}</span></span><span>${o.guest?.vip ? chip('VIP', 'o') : o.guest?.visits_count ? chip(plural(o.guest.visits_count, 'visit'), 'g') : o.guest && !o.guest.in_base ? chip('New', 'b') : ''}</span></button>`;
  const wireOcc = (el) => el.querySelectorAll('[data-occ]').forEach((b) => b.onclick = (e) => { e.stopPropagation(); openOcc(b.dataset.occ); });
  function paintFloor() { if (!$('floor')) return; WayfarerFloor.render($('floor'), Object.fromEntries(S.floor.tables.map((t) => [t.code, t.ui_status])), S.sel, null, { tables: Object.fromEntries(S.floor.tables.map((t) => [t.code, t])), onSelect: (c) => { S.sel = c; paintFloor(); openTable(c); } }); }
  async function dayBrief() {
    const b = $('bDay'); b.disabled = true; b.textContent = 'Writing…'; const r = await api('ai', { kind: 'day', date: ymd(S.floor.server_now) });
    S.brief = `<div class="brief">${esc(r.ok ? r.text : r.error?.message || 'The brief is unavailable right now')}${r.ok ? '<p class="meta">Written by AI from today\'s bookings, without names or contacts. Check before you act on it.</p>' : ''}</div>`;
    if ($('brief')) $('brief').innerHTML = S.brief; if ($('bDay')) { $('bDay').disabled = false; $('bDay').textContent = 'AI day brief'; }
  }
  function openTable(code) {
    const t = S.floor.tables.find((x) => x.code === code); if (t.current) return openOcc(t.current.id);
    open(`${head('Table ' + code, `Free now · seats ${t.seats_min}–${t.seats_max}${t.next ? ` · next booking ${T(t.next.starts_at)}` : ''}`)}<div class="acts"><button class="btn pri" id="a1">Seat a walk-in</button><button class="btn" id="a2">New booking</button><button class="btn" id="a3">Block the table</button></div>`);
    $('a1').onclick = () => form(`Walk-in, table ${code}`, 'The table becomes occupied now', `<div class="g2">${field('party_size', 'Guests', `type="number" min="1" max="20" value="${Math.max(2, t.seats_min)}"`)}${field('first_name', 'Name (optional)', 'maxlength="80"')}${field('phone', 'Mobile (optional)', 'inputmode="tel"', 1)}</div>`, 'Seat now', (v) => act('walkin', { ...v, table_code: code }), () => { toast(`Table ${code} is seated`); close(); load(); });
    $('a2').onclick = () => newBooking({ table: code });
    $('a3').onclick = () => { const n = `${ymd(S.floor.server_now)}T${T(S.floor.server_now)}`; form(`Block table ${code}`, 'Guests cannot book it for this time', `<div class="g2">${field('from', 'From', `type="datetime-local" value="${n}"`)}${field('to', 'Until', `type="datetime-local" value="${n.slice(0, 11)}22:00"`)}${field('reason', 'Reason', 'maxlength="200" placeholder="Maintenance, private event"', 1)}</div>`, 'Block', (v) => act('block', { table_code: code, starts_at: v.from + ':00+04:00', ends_at: v.to + ':00+04:00', reason: v.reason }), () => { toast(`Table ${code} is blocked`); close(); load(); }); };
  }

  // ---------- one booking ----------
  async function openOcc(id) {
    const d = await api('occupancy?id=' + id); if (!d.ok || !d.occupancy) return toast('Not found'); const o = d.occupancy, g = o.guest, s = o.status, A = [];
    if (o.kind === 'block') { if (s === 'confirmed') A.push(['close', 'Unblock now', 'pri']); }
    else if (s === 'confirmed') A.push(['seat', 'Guest arrived', 'pri'], ['move', 'Move', ''], ['no_show', 'No-show', ''], ['cancel', 'Cancel booking', 'red']);
    else if (s === 'pending_approval') A.push(['ok', 'Approve', 'pri'], ['decline', 'Decline', 'red'], ['move', 'Move', '']);
    else if (s === 'seated') A.push(['close', 'Release table', 'pri']);
    else if (s === 'closed' && g) A.push(['survey', 'Send the survey now', '']);
    if (o.kind !== 'block') A.push(['note', 'Staff note', '']);
    S.sel = o.table_code; if (S.view === 'today') paintFloor();
    open(`${head(occName(o), `${o.code ? esc(o.code) + ' · ' : ''}Table ${esc(o.table_code)} · ${DL(o.starts_at)}, ${T(o.starts_at)}–${T(o.ends_at)}`, chip(ST[s], s === 'seated' || s === 'pending_approval' ? 'o' : s === 'confirmed' || s === 'no_show' ? 'r' : '') + (g?.vip ? chip('VIP', 'o') : '') + (g?.no_show_count ? chip(plural(g.no_show_count, 'no-show'), 'r') : ''))}
      ${A.length ? `<div class="acts">${A.map(([k, l, c]) => `<button class="btn ${c}" data-k="${k}">${l}</button>`).join('')}</div>` : ''}
      <dl class="kv">${o.party_size ? `<dt>Guests</dt><dd>${o.party_size}</dd>` : ''}${o.guest_note ? `<dt>Request</dt><dd>${esc(o.guest_note)}</dd>` : ''}${o.staff_note ? `<dt>Staff note</dt><dd>${esc(o.staff_note)}</dd>` : ''}${g ? `<dt>Phone</dt><dd><a href="tel:${esc(g.phone)}">${esc(g.phone)}</a></dd>${g.email ? `<dt>Email</dt><dd>${esc(g.email)}</dd>` : ''}<dt>Visits</dt><dd>${g.visits_count}</dd>` : ''}<dt>Source</dt><dd>${esc(o.source)}</dd></dl>
      ${g ? `<div class="row"><button class="btn sm" id="prof">Guest profile</button><a class="btn sm" href="${wa(g.phone)}" target="_blank" rel="noopener">WhatsApp</a></div>` : ''}
      <details><summary>History</summary>${(d.events || []).map((e) => `<div class="tl-item"><span class="meta">${D(e.at)}, ${T(e.at)}</span><p>${ST[e.to]}${e.reason ? `<br><span class="meta">${esc(e.reason)}</span>` : ''}</p><span class="meta">${esc(e.actor)}</span></div>`).join('')}</details>`);
    if (g) $('prof').onclick = () => openGuest(g.id);
    const id2 = { occupancy_id: o.id }, H = {
      seat: () => run('seat', id2, 'Guest seated'), close: () => run('close', id2, `Table ${o.table_code} is free`), ok: () => run('approve', { ...id2, decision: 'approve' }, 'Approved, the guest gets an email'), survey: () => run('feedback_send', id2, 'Survey sent'),
      no_show: () => confirmBox('Mark as no-show?', `${esc(occName(o))} did not come at ${T(o.starts_at)}. After ${S.floor?.settings?.no_show_threshold || 2} no-shows, new bookings need your approval.`, 'Mark no-show', () => run('no_show', id2, 'Marked as no-show')),
      cancel: () => confirmBox('Cancel this booking?', `${esc(occName(o))}, ${D(o.starts_at)} at ${T(o.starts_at)}. The guest gets a cancellation email.`, 'Cancel booking', () => run('cancel', id2, 'Booking cancelled')),
      decline: () => confirmBox('Decline this request?', 'The table becomes free and the guest gets an email.', 'Decline', () => run('approve', { ...id2, decision: 'decline' }, 'Declined')),
      note: () => form('Staff note', esc(occName(o)), `<div class="f"><label for="staff_note">Seen only by the team</label><textarea id="staff_note" name="staff_note" maxlength="500">${esc(o.staff_note || '')}</textarea></div>`, 'Save', (v) => act('note', { ...id2, ...v }), () => { toast('Saved'); close(); load(); }),
      move: () => form('Move booking', esc(occName(o)), `<div class="g2">${field('date', 'Date', `type="date" value="${ymd(o.starts_at)}"`)}${field('time', 'Time', `type="time" step="900" value="${T(o.starts_at)}"`)}${tableSel(o.table_code)}</div>${g?.email ? '<label class="ck"><input type="checkbox" name="notify" checked><span>Email the new details to the guest</span></label>' : ''}`, 'Move', (v) => act('move', { ...id2, table_code: v.table_code, starts_at: `${v.date}T${v.time}:00+04:00`, notify: !!v.notify }), () => { toast('Booking moved'); close(); load(); }),
    };
    $('dBody').querySelectorAll('[data-k]').forEach((b) => b.onclick = () => H[b.dataset.k]());
  }
  const tableSel = (cur) => `<div class="f"><label for="table_code">Table</label><select id="table_code" name="table_code">${WayfarerFloor.TABLES.map((t) => `<option value="${t.code}" ${t.code === cur ? 'selected' : ''}>Table ${t.code}, ${t.min}–${t.max} seats</option>`).join('')}</select></div>`;
  function newBooking(p) {
    const g = p.guest || {};
    form('New booking', g.id ? 'For ' + esc(name(g)) : 'By phone or in person', `<div class="g2">${field('date', 'Date', `type="date" value="${p.date || ymd()}" required`)}${field('time', 'Time', `type="time" step="900" value="${p.time || '19:30'}" required`)}${tableSel(p.table)}${field('party_size', 'Guests', 'type="number" min="1" max="20" value="2"')}<div class="f"><label for="duration_minutes">Duration</label><select id="duration_minutes" name="duration_minutes"><option value="60">1 h</option><option value="90" selected>1.5 h</option><option value="120">2 h</option><option value="180">3 h</option></select></div>${field('phone', 'Mobile', `inputmode="tel" value="${esc(g.phone || '')}" required`)}${field('name', 'Name', `maxlength="120" value="${esc(g.id ? [g.first_name, g.last_name].filter(Boolean).join(' ') : '')}"`)}${field('email', 'Email (for the confirmation)', `type="email" value="${esc(g.email || '')}"`)}${field('guest_note', 'Request', 'maxlength="300"', 1)}</div>`,
      'Book', (v) => act('booking', { ...v, starts_at: `${v.date}T${v.time}:00+04:00` }), (r) => { toast(`Booked, ${r.occupancy?.code || ''}`); close(); load(); });
  }

  // ---------- calendar ----------
  views.calendar = {
    get: () => api('calendar?' + q({ date: S.cal })),
    show(c) {
      S.cal = c.date; const a = parseInt(c.hours?.opens_at || '8', 10), z = Math.max(parseInt(c.hours?.closes_at || '22', 10), a + 1), H = z - a, t0 = new Date(`${c.date}T${String(a).padStart(2, '0')}:00:00+04:00`).getTime(), pc = (iso) => Math.max(0, Math.min(100, (new Date(iso).getTime() - t0) / (H * 36e3)));
      $('sub').textContent = `${DL(noon(c.date))}${c.hours?.is_open ? '' : ' · closed'}${c.hours?.reason ? ' · ' + c.hours.reason : ''}`;
      $('tools').innerHTML = `<button class="btn" id="cp" aria-label="Previous week">←</button><button class="btn" id="ct">Today</button><button class="btn" id="cn" aria-label="Next week">→</button><button class="btn pri" id="bNew">New booking</button>`;
      const to = (d) => { S.cal = d; load(); }; $('cp').onclick = () => to(addDays(c.date, -7)); $('cn').onclick = () => to(addDays(c.date, 7)); $('ct').onclick = () => to(ymd()); $('bNew').onclick = () => newBooking({ date: c.date });
      const now = pc(c.server_now), isToday = ymd(c.server_now) === c.date;
      $('main').innerHTML = `<div class="week">${c.days.map((d) => `<button data-d="${d.d}" aria-pressed="${d.d === c.date}"><span class="meta">${WD(noon(d.d))}</span><span class="num">${+d.d.slice(8)}</span><span class="meta">${d.open ? (d.bookings ? `${d.bookings} · ${plural(d.covers, 'cover')}` : 'No bookings') : 'Closed'}</span></button>`).join('')}</div>
        <div class="tl"><div class="tl-in" style="--h:${H}"><div class="tl-h"><i></i><div class="hrs">${Array.from({ length: H }, (_, i) => `<span>${String(a + i).padStart(2, '0')}:00</span>`).join('')}</div></div>
        ${c.tables.map((t) => `<div class="tl-r"><b>${esc(t.code)}<small>${t.seats_min}–${t.seats_max} seats</small></b><div class="lane" data-t="${esc(t.code)}">${isToday && now > 0 && now < 100 ? `<i class="now" style="left:${now}%"></i>` : ''}${c.items.filter((o) => o.table_code === t.code).map((o) => { const l = pc(o.starts_at), w = pc(o.ends_at) - l; return w > 0 ? `<button class="ev ${o.kind === 'block' ? 'block' : o.status}" data-occ="${o.id}" style="left:${l}%;width:${w}%" title="${esc(`${T(o.starts_at)}–${T(o.ends_at)} ${occName(o)}`)}"><b>${esc(occName(o))}</b>${T(o.starts_at)}${o.party_size ? ' · ' + o.party_size : ''}</button>` : ''; }).join('')}</div></div>`).join('')}</div></div>
        <div class="agenda"><div class="list">${c.items.map(li).join('') || '<div class="empty"><b>Nothing booked</b>Add a booking or pick another day.</div>'}</div></div>`;
      $('main').querySelectorAll('[data-d]').forEach((b) => b.onclick = () => to(b.dataset.d)); wireOcc($('main'));
      $('main').querySelectorAll('.lane').forEach((l) => l.onclick = (e) => { const r = l.getBoundingClientRect(), m = Math.floor((e.clientX - r.left) / r.width * H * 2) * 30 + a * 60; newBooking({ date: c.date, table: l.dataset.t, time: `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}` }); });
    },
  };

  // ---------- guests ----------
  views.guests = {
    get: () => api('crm_guests?' + q({ ...S.q, limit: 50 })),
    show(r) {
      S.guests = r.guests; $('sub').textContent = SEG_HINT[S.q.segment] || `${r.all} guests in the database`;
      if (!$('gq')) {
        $('main').innerHTML = `<div class="filters"><input class="search" id="gq" type="search" placeholder="Name, phone, email or company" aria-label="Search guests" value="${esc(S.q.q)}"><div class="pills" id="gs"></div><div class="pills" id="gt"></div></div><div id="gl"></div>`;
        let h; $('gq').oninput = () => { clearTimeout(h); h = setTimeout(() => { S.q.q = $('gq').value.trim(); load(); }, 280); };
      }
      $('gs').innerHTML = [['', 'All', r.all], ...Object.keys(SEG).map((k) => [k, SEG[k][0], r.segments[k] || 0])].map(([k, l, n]) => `<button class="pill" data-s="${k}" aria-pressed="${S.q.segment === k}">${l}<span class="c">${n}</span></button>`).join('');
      $('gt').hidden = !r.tags.length; $('gt').innerHTML = r.tags.map((t) => `<button class="pill" data-g="${esc(t)}" aria-pressed="${S.q.tag === t}">${esc(t)}</button>`).join('');
      $('gs').querySelectorAll('button').forEach((b) => b.onclick = () => { S.q.segment = b.dataset.s; load(); }); $('gt').querySelectorAll('button').forEach((b) => b.onclick = () => { S.q.tag = S.q.tag === b.dataset.g ? '' : b.dataset.g; load(); });
      paintGuests(r.total);
    },
  };
  function paintGuests(total) {
    $('gl').innerHTML = S.guests.length ? `<table><thead><tr><th style="width:32%">Guest</th><th style="width:20%">Phone</th><th style="width:9%">Visits</th><th style="width:14%">Last visit</th><th>Segments and tags</th></tr></thead><tbody>${S.guests.map((g) => `<tr class="g" data-id="${g.id}" tabindex="0"><td class="ell"><span class="nm">${esc(name(g))}</span>${g.company ? `<br><span class="meta">${esc(g.company)}</span>` : ''}</td><td class="t">${esc(g.phone)}</td><td class="t hm">${g.visits_count || '—'}</td><td class="hm">${g.last_visit_at ? DY(g.last_visit_at) : '—'}</td><td class="ell">${segChips(g.segments, 2)} ${(g.tags || []).slice(0, 2).map((t) => chip(t)).join(' ')}${g.blocked ? chip('Stop list', 'r') : ''}</td></tr>`).join('')}</tbody></table>${S.guests.length < total ? `<div class="row" style="margin-top:20px"><button class="btn" id="gm">Show more</button><span class="meta">${S.guests.length} of ${total}</span></div>` : ''}` : '<div class="empty"><b>No guests here</b>Try another segment or search.</div>';
    $('gl').querySelectorAll('.g').forEach((t) => { t.onclick = () => openGuest(t.dataset.id); t.onkeydown = (e) => { if (e.key === 'Enter') openGuest(t.dataset.id); }; });
    if ($('gm')) $('gm').onclick = async () => { $('gm').disabled = true; const r = await api('crm_guests?' + q({ ...S.q, limit: 50, offset: S.guests.length })); if (r.ok) { S.guests = S.guests.concat(r.guests); paintGuests(r.total); } else toast(errText(r)); };
  }
  const MON = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  async function openGuest(id, data) {
    const r = data || await api('crm_guest?id=' + id); if (!r.ok) return toast(errText(r)); const g = r.guest, s = r.stats || {}, [bm, bd] = (g.birthday || '-').split('-');
    const opt = (n, v, f) => Array.from({ length: n }, (_, i) => { const k = String(i + 1).padStart(2, '0'); return `<option value="${k}" ${k === v ? 'selected' : ''}>${f(i)}</option>`; }).join('');
    open(`${head(name(g), `${esc(g.phone)}${g.email ? ' · ' + esc(g.email) : ''}${g.company ? ' · ' + esc(g.company) : ''}`, segChips(g.segments, 6) + (g.tags || []).map((t) => chip(t)).join('') + (g.blocked ? chip('Stop list', 'r') : ''))}
      <div class="acts"><button class="btn pri" id="gb">New booking</button><a class="btn" href="${wa(g.phone)}" target="_blank" rel="noopener">WhatsApp</a><a class="btn" href="tel:${esc(g.phone)}">Call</a><button class="btn org" id="ga">AI brief</button></div><div id="gai" hidden></div>
      <div class="gs"><div><span class="num">${g.visits_count}</span><span class="meta">visits</span></div><div><span class="num">${s.avg_party ? Math.round(s.avg_party) : '—'}</span><span class="meta">usual party</span></div><div><span class="num">${s.table || '—'}</span><span class="meta">usual table</span></div><div><span class="num">${s.rating || '—'}</span><span class="meta">avg rating</span></div></div>
      ${g.preferences || g.allergies || g.birthday || g.notes ? `<dl class="kv">${g.allergies ? `<dt>Allergies</dt><dd style="color:var(--red);font-weight:600">${esc(g.allergies)}</dd>` : ''}${g.preferences ? `<dt>Preferences</dt><dd>${esc(g.preferences)}</dd>` : ''}${g.birthday ? `<dt>Birthday</dt><dd>${+bd} ${MON[+bm - 1]}</dd>` : ''}${g.notes ? `<dt>Earlier note</dt><dd>${esc(g.notes)}</dd>` : ''}</dl>` : ''}
      <form class="form" id="nf"><div class="f"><label for="nb">Add a note for the team</label><textarea id="nb" maxlength="1000"></textarea></div><div><button class="btn sm">Add note</button></div></form>
      <details id="ed"><summary>Edit profile</summary><form class="form" id="gf" novalidate><div class="g2">${field('first_name', 'First name', `maxlength="80" value="${esc(g.first_name)}"`)}${field('last_name', 'Last name', `maxlength="80" value="${esc(g.last_name)}"`)}${field('gemail', 'Email', `type="email" value="${esc(g.email)}"`)}${field('company', 'Company', `maxlength="120" value="${esc(g.company)}"`)}
        <div class="f"><label for="bm">Birthday month</label><select id="bm"><option value="">Not set</option>${opt(12, bm, (i) => MON[i])}</select></div><div class="f"><label for="bd">Birthday day</label><select id="bd"><option value="">Not set</option>${opt(31, bd, (i) => i + 1)}</select></div>
        ${field('tags', 'Tags, separated by commas', `value="${esc((g.tags || []).join(', '))}" placeholder="window seat, business lunch"`, 1)}</div>
        <div class="f"><label for="preferences">Preferences</label><textarea id="preferences" maxlength="1000">${esc(g.preferences)}</textarea></div>
        <div class="f"><label for="allergies">Allergies and diet</label><input id="allergies" maxlength="500" value="${esc(g.allergies)}"></div><label class="ck"><input type="checkbox" id="ac" ${g.allergies ? 'checked' : ''}><span>The guest agreed that we keep this</span></label>
        <label class="ck"><input type="checkbox" id="vip" ${g.vip ? 'checked' : ''}><span>VIP</span></label><label class="ck"><input type="checkbox" id="blocked" ${g.blocked ? 'checked' : ''}><span>Stop list: cannot book online</span></label>
        <label class="ck"><input type="checkbox" id="mk" ${g.marketing_opt_in ? 'checked' : ''}><span>Agreed to receive news by email${g.marketing_opt_in_at ? `<br><span class="meta">Since ${DY(g.marketing_opt_in_at)}, ${esc(g.marketing_opt_in_source || '')}</span>` : '<br><span class="meta">Tick only if the guest told you so</span>'}</span></label>
        <p class="err" id="ge" role="alert"></p><div class="row"><button class="btn pri" id="gsv">Save</button><button type="button" class="btn red" id="gfg">Erase personal data</button></div></form></details>
      <div><h3 style="margin-bottom:10px">History</h3>${r.timeline.map((x) => `<div class="tl-item"><span class="meta">${DY(x.at)}</span><p>${x.type === 'note' ? `${esc(x.text)}<br><span class="meta">${esc(x.author)}</span>` : x.type === 'visit' ? `${ST[x.status] || esc(x.status)}, table ${esc(x.table)}, ${plural(x.party, 'guest')}${x.note ? `<br><span class="meta">${esc(x.note)}</span>` : ''}` : `Rated ${x.rating ?? '—'} of 5${x.text ? `<br>${esc(x.text)}` : ''}${x.dish ? `<br><span class="meta">Would like: ${esc(x.dish)}</span>` : ''}`}</p>${x.type === 'note' ? `<button class="meta" data-nd="${x.id}">Delete</button>` : `<span class="meta">${esc(x.code || '')}</span>`}</div>`).join('') || '<p class="meta">No visits or notes yet.</p>'}</div>`);
    const again = () => openGuest(g.id);
    $('gb').onclick = () => newBooking({ guest: g });
    $('ga').onclick = async () => { const b = $('ga'); b.disabled = true; b.textContent = 'Writing…'; const a = await api('ai', { kind: 'guest', id: g.id }); if (!$('gai')) return; $('gai').hidden = false; $('gai').innerHTML = `<div class="brief" style="margin:0">${esc(a.ok ? a.text : a.error?.message || 'Unavailable right now')}</div>`; b.disabled = false; b.textContent = 'AI brief'; };
    $('nf').onsubmit = async (e) => { e.preventDefault(); const t = $('nb').value.trim(); if (!t) return; const x = await act('note_add', { guest_id: g.id, body: t }); if (x.ok) { toast('Note added'); again(); } else toast(errText(x)); };
    $('dBody').querySelectorAll('[data-nd]').forEach((b) => b.onclick = async () => { if (b.dataset.sure) { const x = await act('note_delete', { note_id: b.dataset.nd }); toast(x.ok ? 'Note deleted' : errText(x)); again(); } else { b.dataset.sure = 1; b.textContent = 'Sure?'; } });
    $('gf').onsubmit = async (e) => { e.preventDefault(); const m = $('bm').value, d = $('bd').value; if (!m !== !d) { $('ge').textContent = 'Set both the day and the month of the birthday'; return; } $('gsv').disabled = true;
      const x = await act('guest_save', { guest_id: g.id, first_name: $('first_name').value, last_name: $('last_name').value, email: $('gemail').value, company: $('company').value, birthday: m ? `${m}-${d}` : '', tags: $('tags').value.split(','), preferences: $('preferences').value, allergies: $('allergies').value, allergies_consent: $('ac').checked, vip: $('vip').checked, blocked: $('blocked').checked, marketing_opt_in: $('mk').checked });
      if (x.ok) { toast('Saved'); openGuest(g.id, x); if (S.view === 'guests') load(); } else { $('ge').textContent = errText(x); $('gsv').disabled = false; } };
    $('gfg').onclick = () => confirmBox('Erase personal data?', `${esc(name(g))}: name, phone, email, notes and preferences are deleted for good. Visit counts stay without a name. Use this when a guest asks to be deleted.`, 'Erase for good', () => run('guest_forget', { guest_id: g.id }, 'Personal data erased'));
  }

  // ---------- waitlist ----------
  views.waitlist = {
    get: () => api('waitlist'),
    show(r) {
      $('sub').textContent = 'Guests who want a time that is already taken'; $('tools').innerHTML = '<button class="btn pri" id="wa">Add to waitlist</button>'; $('wa').onclick = addWait;
      $('main').innerHTML = r.items.length ? `<div class="list">${r.items.map((w) => `<div class="w"><div><span class="nm">${DL(noon(w.date)).replace(/^(\w{3})\w*/, '$1')}</span><br><span class="meta">${w.from}–${w.to}</span></div><div><span class="nm">${esc(w.name)}</span> ${w.status === 'contacted' ? chip('Contacted', 'b') : ''}<br><span class="meta">${plural(w.party_size, 'guest')} · ${esc(w.phone)}${w.note ? ' · ' + esc(w.note) : ''}</span><br>${w.match ? chip(`Table ${w.match.table} is free at ${w.match.time}`, 'g') : chip('Nothing free yet')}</div><div class="row">${w.match ? `<button class="btn sm pri" data-b="${w.id}">Book ${w.match.time}</button>` : ''}<a class="btn sm" data-c="${w.id}" href="${wa(w.phone)}${w.match ? '?text=' + encodeURIComponent(`Hello ${w.name.split(' ')[0]}, this is Cafe Wayfarer. A table for ${w.party_size} is free on ${D(noon(w.date))} at ${w.match.time}. Shall we book it for you?`) : ''}" target="_blank" rel="noopener">WhatsApp</a><button class="btn sm" data-x="${w.id}">Remove</button></div></div>`).join('')}</div>` : '<div class="empty"><b>Nobody is waiting</b>When a time is full, add the guest here. We show when a table becomes free.</div>';
      const by = (id) => r.items.find((w) => w.id === id), on = (a, f) => $('main').querySelectorAll(`[data-${a}]`).forEach((b) => b.addEventListener('click', () => f(by(b.dataset[a]), b)));
      on('b', async (w, b) => { b.disabled = true; const x = await act('waitlist_book', { id: w.id, table_code: w.match.table, starts_at: `${w.date}T${w.match.time}:00+04:00` }); toast(x.ok ? `Booked, ${x.occupancy.code}` : errText(x)); load(); });
      on('c', async (w) => { if (w.status === 'waiting') { await act('waitlist_status', { id: w.id, status: 'contacted' }); load(); } }); on('x', async (w) => { const x = await act('waitlist_status', { id: w.id, status: 'removed' }); toast(x.ok ? 'Removed' : errText(x)); load(); });
    },
  };
  const addWait = () => form('Add to waitlist', '', `<div class="g2">${field('name', 'Name', 'maxlength="120" required')}${field('phone', 'Mobile', 'inputmode="tel" required')}${field('date', 'Date', `type="date" value="${ymd()}"`)}${field('party_size', 'Guests', 'type="number" min="1" max="20" value="2"')}${field('time_from', 'From', 'type="time" step="1800" value="19:00"')}${field('time_to', 'Until', 'type="time" step="1800" value="20:30"')}${field('note', 'Note', 'maxlength="300"', 1)}</div>`, 'Add', (v) => act('waitlist_add', v), () => { toast('Added to the waitlist'); close(); load(); });

  // ---------- insights ----------
  views.insights = {
    get: () => api('analytics?days=' + S.days),
    show(r) {
      const c = r.current, p = r.previous, n = (x) => +x || 0, rate = (x) => n(x.bookings) ? Math.round(n(x.no_shows) / n(x.bookings) * 100) : null, ret = (x) => n(x.guests) ? Math.round(n(x.returning_guests) / n(x.guests) * 100) : null;
      $('sub').textContent = `Last ${S.days} days, compared with the ${S.days} days before`; $('tools').innerHTML = `<div class="pills">${[7, 30, 90, 365].map((d) => `<button class="pill" data-n="${d}" aria-pressed="${d === S.days}">${d === 365 ? 'Year' : d + ' days'}</button>`).join('')}</div>`; $('tools').querySelectorAll('[data-n]').forEach((b) => b.onclick = () => { S.days = +b.dataset.n; load(); });
      const cell = (l, a, b, u = '', bad) => { const d = a == null || b == null ? null : a - b; return `<div><span class="num">${a == null ? '—' : a + u}</span><span class="meta">${l}</span><br><span class="meta ${!d ? '' : (d > 0) !== !!bad ? 'up' : 'down'}">${d == null ? 'no data to compare' : !d ? 'no change' : `${d > 0 ? '+' : ''}${Math.round(d * 10) / 10}${u}`}</span></div>`; };
      const mx = Math.max(1, ...r.daily.map((d) => d.covers)), hm = {}; r.heat.forEach((h) => hm[h.wd + '-' + h.h] = h.n); const hx = Math.max(1, ...r.heat.map((h) => h.n)), hs = Array.from({ length: 14 }, (_, i) => 8 + i), tx = Math.max(1, ...r.tables.map((t) => t.n)), src = Object.entries(r.sources).sort((a, b) => b[1] - a[1]), sx = Math.max(1, ...src.map((s) => s[1])), SN = { web: 'Website', phone: 'Phone', walkin: 'Walk-in', admin: 'Team' };
      const none = '<p class="meta">No visits in this period yet.</p>', hb = (l, v, m) => `<div class="hb"><span>${esc(l)}</span><i style="width:${v / m * 100}%"></i><span>${v}</span></div>`;
      $('main').innerHTML = `<div class="stats">${cell('covers', n(c.covers), n(p.covers))}${cell('bookings', n(c.bookings), n(p.bookings))}${cell('walk-ins', n(c.walkins), n(p.walkins))}${cell('no-shows', rate(c), rate(p), '%', 1)}${cell('returning guests', ret(c), ret(p), '%')}<div><span class="num">${r.rating.avg ?? '—'}</span><span class="meta">average rating</span><br><span class="meta">${plural(n(r.rating.n), 'review')}</span></div></div>
        <section class="full"><h3>Covers per day</h3><div class="bars" role="img" aria-label="Covers per day, highest ${mx}">${r.daily.map((d) => `<i class="${d.covers ? '' : 'z'}" style="height:${d.covers / mx * 100}%" title="${D(noon(d.d))}: ${plural(d.covers, 'cover')}"></i>`).join('')}</div><div class="axis meta"><span>${D(noon(r.daily[0].d))}</span><span>highest day: ${r.daily.some((d) => d.covers) ? mx : 0}</span><span>${D(noon(r.daily.at(-1).d))}</span></div></section>
        <div class="two"><section><h3>Busiest hours, guests</h3><div class="heat"><span></span>${hs.map((h) => `<span>${h}</span>`).join('')}${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((w, i) => `<span>${w}</span>${hs.map((h) => { const v = hm[(i + 1) + '-' + h] || 0; return `<i title="${w} ${h}:00, ${plural(v, 'guest')}" ${v ? `style="background:color-mix(in srgb, var(--brand) ${Math.round(18 + v / hx * 82)}%, #fff)"` : ''}></i>`; }).join('')}`).join('')}</div></section>
        <section><h3>Bookings by source</h3>${src.map(([k, v]) => hb(SN[k] || k, v, sx)).join('') || none}<h3 style="margin:28px 0 14px">Most used tables</h3>${r.tables.slice(0, 6).map((t) => hb('Table ' + t.code, t.n, tx)).join('') || none}</section></div>`;
    },
  };

  // ---------- news ----------
  views.news = {
    get: () => api('campaigns'),
    show(r) {
      const a = r.audience; $('sub').textContent = `${plural(a.consent || 0, 'guest')} agreed to receive news. Nobody else gets these emails.`; $('tools').innerHTML = '<button class="btn pri" id="cn">New email</button>'; $('cn').onclick = () => edit({});
      $('main').innerHTML = r.items.length ? `<div class="list">${r.items.map((c, i) => `<button class="li" style="grid-template-columns:minmax(0,1fr) auto" data-i="${i}"><span class="ell"><span class="nm">${esc(c.subject)}</span><br><span class="meta">${SEG[c.segment]?.[0] || c.segment} · ${c.status === 'sent' ? `sent ${DY(c.sent_at)}, ${c.delivered} of ${c.recipients} delivered to the mail service` : `draft from ${DY(c.created_at)}`}</span></span>${chip(c.status === 'sent' ? 'Sent' : 'Draft', c.status === 'sent' ? 'g' : '')}</button>`).join('')}</div>` : '<div class="empty"><b>No emails yet</b>Write to guests who agreed to hear from you: opening day, a new menu, an event.</div>';
      $('main').querySelectorAll('[data-i]').forEach((b) => b.onclick = () => { const c = r.items[+b.dataset.i]; c.status === 'sent' ? open(`${head(c.subject, `Sent ${DY(c.sent_at)} by ${esc(c.sent_by)}`)}<h2>${esc(c.heading)}</h2><p style="white-space:pre-line">${esc(c.body)}</p>`) : edit(c); });
      function edit(c) {
        const segs = ['consent', 'vip', 'regular', 'recent', 'slipping', 'lost', 'birthday'];
        open(`${head(c.id ? 'Edit email' : 'New email')}<form class="form" id="cf" novalidate><div class="f"><label for="cs">To</label><select id="cs">${segs.map((s) => `<option value="${s}" ${s === c.segment ? 'selected' : ''}>${s === 'consent' ? 'Everyone who agreed' : SEG[s][0]} (${a[s] || 0})</option>`).join('')}</select></div>${field('subject', 'Subject', `maxlength="150" value="${esc(c.subject)}"`)}${field('heading', 'Heading', `maxlength="150" value="${esc(c.heading)}"`)}<div class="f"><label for="cb">Text. An empty line starts a new paragraph</label><textarea id="cb" maxlength="5000" style="min-height:180px">${esc(c.body)}</textarea></div><p class="meta">An unsubscribe link is added to every email.</p><p class="err" id="ce" role="alert"></p><div class="acts"><button class="btn" id="c1">Save draft</button><button type="button" class="btn" id="c2">Send me a test</button><button type="button" class="btn pri" id="c3">Send</button>${c.id ? '<button type="button" class="btn red" id="c4">Delete</button>' : ''}</div></form>`);
        const save = async () => { const x = await act('campaign_save', { id: c.id || '', segment: $('cs').value, subject: $('subject').value, heading: $('heading').value, body: $('cb').value }); if (x.ok) c.id = x.id; else $('ce').textContent = errText(x); return x.ok; };
        $('cf').onsubmit = async (e) => { e.preventDefault(); if (await save()) { toast('Draft saved'); close(); load(); } };
        $('c2').onclick = async () => { if (await save()) { const x = await act('campaign_test', { id: c.id }); toast(x.ok ? `Test sent to ${x.sent_to}` : errText(x)); } };
        $('c3').onclick = async () => { const s = $('cs').value; if (!(await save())) return; confirmBox('Send this email?', `“${esc($('subject')?.value || c.subject)}” goes to ${plural(a[s] || 0, 'guest')} who agreed to receive news. This cannot be undone.`, `Send to ${a[s] || 0}`, () => run('campaign_send', { id: c.id }, 'On its way')); };
        if ($('c4')) $('c4').onclick = () => confirmBox('Delete this draft?', esc(c.subject), 'Delete', () => run('campaign_delete', { id: c.id }, 'Draft deleted'));
      }
    },
  };

  // ---------- settings ----------
  views.settings = {
    get: () => api('settings'),
    show(r) {
      const s = r.settings, W = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], ex = (r.exceptions || []).filter((e) => !e.is_open);
      $('main').innerHTML = `<div class="set"><section><h3>Online booking</h3><div class="line"><div>Accept bookings on the website<p class="meta">When off, guests see your WhatsApp instead</p></div><button class="sw" id="s1" role="switch" aria-checked="${s.bookings_enabled}" aria-label="Accept bookings on the website"></button></div>
        <div class="line"><div>First date guests can book<p class="meta">Leave empty to allow any date</p></div><div class="f" style="width:150px"><input type="date" id="s2" value="${s.bookings_open_from || ''}" aria-label="First date guests can book"></div></div></section>
        <section><h3>Opening hours</h3><div class="hours"><span></span><span class="meta">Open</span><span class="meta">Close</span><span class="meta">Last seating</span>${r.hours.map((h) => `<span>${W[h.weekday]}</span>` + ['opens_at', 'closes_at', 'last_seating'].map((k) => `<input type="time" data-w="${h.weekday}" data-f="${k}" value="${h[k].slice(0, 5)}" aria-label="${W[h.weekday]} ${k.replace('_', ' ')}">`).join('')).join('')}</div><button class="btn" id="s3">Save hours</button></section>
        <section><h3>Closed days</h3>${ex.map((e) => `<div class="line"><div>${DY(noon(e.d))}<p class="meta">${esc(e.reason || '')}</p></div><button class="btn sm" data-o="${e.d}">Open again</button></div>`).join('') || '<p class="meta" style="margin-bottom:14px">No closed days ahead.</p>'}<div class="g2" style="margin:14px 0">${field('xd', 'Date', 'type="date"')}${field('xr', 'Reason', 'maxlength="100" placeholder="Private event"')}</div><button class="btn" id="s4">Close this day</button></section>
        <section><h3>Booking rules</h3><dl class="kv" style="grid-template-columns:150px 1fr"><dt>Table held for</dt><dd>${s.hold_ttl_seconds / 60} min</dd><dt>Bookable ahead</dt><dd>${s.booking_horizon_days} days</dd><dt>Earliest start</dt><dd>in ${s.min_lead_minutes} min</dd><dt>Guests can choose</dt><dd>${s.duration_choices.map((m) => m < 60 ? m + ' min' : m / 60 + ' h').join(', ')}</dd><dt>Approval needed from</dt><dd>${s.no_show_threshold} no-shows</dd></dl></section></div>`;
      const done = (x, m) => { toast(x.ok ? m : errText(x)); if (x.ok) load(); };
      const flip = async (v) => done(await act('settings', { bookings_enabled: v }), v ? 'Online booking is on' : 'Online booking is off');
      $('s1').onclick = () => s.bookings_enabled ? confirmBox('Stop online booking?', 'Guests will see only your WhatsApp contact until you turn it on again.', 'Stop', async () => { await flip(false); close(); }) : flip(true);
      $('s2').onchange = async () => done(await act('settings', { bookings_open_from: $('s2').value }), 'Saved');
      $('s3').onclick = async () => { const h = {}; $('main').querySelectorAll('[data-w]').forEach((i) => (h[i.dataset.w] ||= { weekday: +i.dataset.w })[i.dataset.f] = i.value); done(await act('service_hours', { hours: Object.values(h) }), 'Hours saved'); };
      $('s4').onclick = async () => $('xd').value ? done(await act('service_exception', { date: $('xd').value, is_open: false, reason: $('xr').value }), 'Day closed') : toast('Pick a date');
      $('main').querySelectorAll('[data-o]').forEach((b) => b.onclick = async () => done(await act('service_exception', { date: b.dataset.o, delete: true }), 'Day is open again'));
    },
  };

  setInterval(() => { if (document.visibilityState === 'visible' && S.view === 'today' && !$('drawer').classList.contains('on')) load(); }, 15000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && S.view === 'today') load(); });
  const h = location.hash.slice(1); go(views[h] ? h : 'today');
})();
