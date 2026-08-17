/* Cafe Wayfarer — admin (behind Cloudflare Access). Reads via /admin/api/* (staff RPC), writes via /admin/api/action (n8n). */
(() => {
  'use strict';
  if (location.hostname !== 'wayfarer-book.pages.dev' && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') { location.replace('https://wayfarer-book.pages.dev/admin/'); }
  { const st = document.createElement('style'); st.textContent = WayfarerFloor.CSS; document.head.appendChild(st); }
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
  const TZ = 'Asia/Dubai';
  const fmtT = (iso) => iso ? new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso)) : '—';
  const fmtD = (iso) => iso ? new Intl.DateTimeFormat('en-GB', { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(iso)) : '—';
  const fmtDT = (iso) => iso ? `${fmtD(iso)} ${fmtT(iso)}` : '—';
  const S = { floor: null, selected: null, timer: null, actor: null, view: 'floor', at: null, settings: null };
  const STATUS_LABEL = { hold: 'Hold', pending_approval: 'Needs approval', confirmed: 'Reserved', seated: 'Seated', closed: 'Closed', expired: 'Expired', cancelled: 'Cancelled', no_show: 'No-show' };

  async function api(path, opts = {}) {
    const r = await fetch('/admin/api/' + path, { headers: { 'content-type': 'application/json' }, ...opts, body: opts.body ? JSON.stringify(opts.body) : undefined });
    let d = null; try { d = await r.json(); } catch {}
    return { status: r.status, data: d || { ok: false, error: { code: 'network', message: 'No response' } } };
  }
  const action = (name, p) => api('action', { method: 'POST', body: { action: name, ...p } });
  function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), 2600); }
  function setStatus(kind, text) { $('statusPill').className = 'status-pill ' + (kind || ''); $('statusText').textContent = text; }
  function banner(id, kind, html) { let el = document.getElementById('bn-' + id); if (!html) { el && el.remove(); return; } if (!el) { el = document.createElement('div'); el.id = 'bn-' + id; $('banners').appendChild(el); } el.className = 'banner ' + kind; el.innerHTML = `<span>${html}</span>`; }

  // ---------- floor ----------
  async function loadFloor() {
    const { status, data } = await api('floor' + (S.at ? '?at=' + encodeURIComponent(S.at) : ''));
    if (status === 401 || (status === 403 && data.error?.code === 'unauthorized')) { setStatus('error', 'not signed in'); banner('auth', 'error', 'Not signed in. Reload the page to sign in via Cloudflare Access.'); return; }
    if (!data.ok) { setStatus('error', 'offline'); banner('poll', 'error', 'Cannot reach the database. Showing the last known state.'); return; }
    banner('poll', null); banner('auth', null); S.floor = data; S.actor = data.actor; $('brand').textContent = `Admin · ${data.actor}`;
    setStatus('', `live · ${fmtT(data.server_now)}`);
    renderFloor(); renderToday(); renderAlerts();
    if (!data.settings?.bookings_enabled) banner('paused', 'warn', 'Online bookings are <b>paused</b> (kill switch in Settings).'); else banner('paused', null);
  }
  function renderFloor() {
    const el = $('floor'); el.classList.remove('skeleton');
    const st = {}; for (const t of S.floor.tables) st[t.code] = t.ui_status;
    WayfarerFloor.render(el, st, S.selected, null, { onSelect: (code) => { S.selected = code; renderFloor(); openTable(code); } });
  }
  function renderToday() {
    const list = S.floor.today || []; $('todayTitle').textContent = `${fmtD(S.floor.server_now)} · ${list.filter((o) => o.kind === 'booking' && !['cancelled', 'expired'].includes(o.status)).length} bookings`;
    const seated = list.filter((o) => o.status === 'seated').length, pend = list.filter((o) => o.status === 'pending_approval').length;
    $('todayHint').textContent = `${seated} seated${pend ? ` · ${pend} pending` : ''}`;
    if (!list.length) { $('todayList').innerHTML = '<div class="item"><span class="caption">No bookings today yet.</span></div>'; return; }
    $('todayList').innerHTML = list.map((o) => {
      const g = o.guest || {}; const name = g.first_name ? `${g.first_name} ${g.last_name || ''}`.trim() : (o.kind === 'walkin' ? 'Walk-in' : 'Guest');
      const tag = o.status === 'pending_approval' ? '<span class="badge pending">needs approval</span>' : g.in_base ? `<span class="badge returning">${g.visits_count ? 'returning · ' + g.visits_count : 'in database'}</span>` : g.is_returning ? `<span class="badge returning">returning · ${g.visits_count}</span>` : (g.id ? '<span class="badge new">new</span>' : '');
      const cls = o.status === 'seated' ? 'occupied' : o.status === 'confirmed' ? 'reserved' : o.status === 'pending_approval' ? 'held' : o.status;
      return `<div class="item clickable" data-id="${o.id}"><span class="time">${fmtT(o.starts_at)}</span><span class="tbl-num ${cls}">${esc(o.table_code)}</span><div class="who"><div class="name ellip" title="${esc(name)}">${esc(name)}</div><div class="caption ellip">${o.party_size} guests · ${esc(STATUS_LABEL[o.status] || o.status)}${o.code ? ' · ' + esc(o.code) : ''} ${tag}</div></div></div>`;
    }).join('');
    $('todayList').querySelectorAll('.item').forEach((it) => it.addEventListener('click', () => openOccupancy(it.dataset.id)));
  }
  function renderAlerts() {
    const ev = (S.floor.events || []).filter((e) => ['no_show_alert', 'overstay_conflict', 'overstay_warning', 'pending_approval_new', 'pending_reminder'].includes(e.kind));
    $('alerts').innerHTML = ev.slice(0, 5).map((e) => `<div class="banner warn alert-card" data-occ="${e.occupancy_id || ''}"><span>${esc(({ no_show_alert: 'Guest not seated', overstay_conflict: 'Table runs long — next booking blocked', overstay_warning: 'Table runs long — next booking soon', pending_approval_new: 'Booking needs approval', pending_reminder: 'Still waiting for approval' })[e.kind])}${e.payload?.code ? ' · ' + esc(e.payload.code) : ''} · ${fmtT(e.created_at)}</span></div>`).join('');
    $('alerts').querySelectorAll('[data-occ]').forEach((a) => a.addEventListener('click', () => a.dataset.occ && openOccupancy(a.dataset.occ)));
  }
  function schedule() { clearInterval(S.timer); S.timer = setInterval(() => { if (document.visibilityState === 'visible' && S.view === 'floor') loadFloor(); }, 15000); }
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && loadFloor());

  // ---------- sheet ----------
  const sheet = $('sheet'), scrim = $('scrim');
  function openSheet(head, body, foot) { $('sheetHead').innerHTML = head; $('sheetBody').innerHTML = body; $('sheetFoot').innerHTML = foot; sheet.classList.add('open'); scrim.classList.add('open'); document.body.style.overflow = 'hidden'; }
  function closeSheet() { sheet.classList.remove('open'); scrim.classList.remove('open'); document.body.style.overflow = ''; S.selected = null; if (S.floor) renderFloor(); }
  $('sheetClose').addEventListener('click', closeSheet); scrim.addEventListener('click', closeSheet);
  document.addEventListener('keydown', (e) => e.key === 'Escape' && closeSheet());

  const guestCard = (g, o) => !g ? '' : `<div class="card"><div style="display:flex;justify-content:space-between;gap:12px;align-items:flex-start"><div style="min-width:0"><div style="font-weight:600" class="ellip" title="${esc(g.first_name)} ${esc(g.last_name)}">${esc(g.first_name || '')} ${esc(g.last_name || '')}</div><div class="caption ellip">${esc(g.phone || '')}${g.email ? ' · ' + esc(g.email) : ''}</div></div>${g.in_base ? `<span class="badge returning">in database · ${g.visits_count} visits</span>` : g.is_returning ? `<span class="badge returning">${g.visits_count} visits</span>` : '<span class="badge new">new guest</span>'}</div>
    <div class="divider"></div><dl class="kv">${o?.code ? `<dt>Booking</dt><dd>${esc(o.code)} · ${o.party_size} guests · ${fmtT(o.starts_at)}–${fmtT(o.ends_at)}</dd>` : ''}${o?.guest_note ? `<dt>Note</dt><dd>${esc(o.guest_note)}</dd>` : ''}${o?.staff_note ? `<dt>Staff</dt><dd>${esc(o.staff_note)}</dd>` : ''}<dt>No-shows</dt><dd style="${g.no_show_count ? 'color:var(--red)' : ''}">${g.no_show_count}</dd>${g.notes ? `<dt>Notes</dt><dd>${esc(g.notes)}</dd>` : ''}${g.vip ? '<dt>VIP</dt><dd>yes</dd>' : ''}${g.blocked ? '<dt>Blocked</dt><dd style="color:var(--red)">yes</dd>' : ''}</dl>
    <div style="display:flex;gap:8px;margin-top:12px">${g.phone ? `<a class="btn neutral" style="height:40px" href="tel:${esc(g.phone)}">Call</a><a class="btn whatsapp" style="height:40px" href="https://wa.me/${esc(String(g.phone).replace(/[^0-9]/g, ''))}" target="_blank" rel="noopener">WhatsApp</a>` : ''}</div></div>`;

  function openTable(code) {
    const t = S.floor.tables.find((x) => x.code === code); if (!t) return;
    const cur = t.current; const next = t.next;
    const badge = `<span class="badge ${t.ui_status}">● ${({ free: 'Free', held: 'Hold', reserved: 'Reserved', occupied: 'Seated', blocked: 'Blocked' })[t.ui_status] || t.ui_status}</span>`;
    let sub = cur ? (cur.status === 'seated' ? `Seated since ${fmtT(cur.seated_at)}` : cur.kind === 'block' ? `Blocked: ${esc(cur.block_reason || '')} until ${fmtT(cur.ends_at)}` : `${STATUS_LABEL[cur.status]} ${fmtT(cur.starts_at)}–${fmtT(cur.ends_at)}`) : 'Free now';
    if (next) sub += ` · next ${fmtT(next.starts_at)}${next.code ? ' (' + esc(next.code) + ')' : ''}`;
    let body = cur ? guestCard(cur.guest, cur) : '';
    let acts = '';
    if (!cur) acts = `<div class="action-grid"><button class="btn green" data-a="walkin">Seat walk-in<small>occupies the table now</small></button><button class="btn neutral" data-a="block">Block table<small>maintenance / event</small></button><button class="btn secondary" data-a="phone">Phone booking<small>reserve for later</small></button></div>`;
    else if (cur.status === 'seated') acts = `<div class="action-grid"><button class="btn green" data-a="close">Release table<small>closes this visit</small></button><button class="btn secondary" data-a="feedback">Send feedback survey<small>sends now · auto 2.5 h after close</small></button><button class="btn neutral" data-a="block">Block after<small>maintenance / event</small></button><button class="btn neutral" data-a="note">Staff note<small>e.g. joined with 5</small></button></div>`;
    else if (cur.kind === 'block') acts = `<div class="action-grid"><button class="btn green" data-a="close">Unblock now<small>closes the block</small></button></div>`;
    else if (cur.status === 'confirmed') acts = `<div class="action-grid"><button class="btn green" data-a="seat">Guest arrived<small>seat now</small></button><button class="btn neutral" data-a="no_show">No-show<small>15 min after time</small></button><button class="btn danger" data-a="cancel">Cancel booking<small>asks to confirm</small></button><button class="btn neutral" data-a="note">Staff note</button></div>`;
    else if (cur.status === 'pending_approval') acts = `<div class="banner warn" style="margin:0"><span>Guest has <b>${cur.guest?.no_show_count || 0} previous no-shows</b>. Table is held until you decide.</span></div><div class="action-grid"><button class="btn primary" data-a="approve">Approve<small>confirm booking</small></button><button class="btn danger" data-a="decline">Decline<small>cancel &amp; email guest</small></button></div>`;
    else if (cur.status === 'hold') acts = `<p class="caption">A guest is filling in the form (hold expires ${fmtT(cur.hold_expires_at)}).</p>`;
    body += acts + (next && cur?.status === 'seated' ? `<p class="caption">Next booking on this table (${esc(next.code || '')}, ${fmtT(next.starts_at)}) is a separate record and is not affected by "Release table".</p>` : '');
    openSheet(`<div class="head-row"><div><h2 id="sheetTitle">Table ${esc(code)}</h2><div class="subhead">${sub}</div></div>${badge}</div>`, body, `<button class="btn neutral" id="sheetBack">Close</button>`);
    $('sheetBack').addEventListener('click', closeSheet);
    $('sheetBody').querySelectorAll('[data-a]').forEach((b) => b.addEventListener('click', () => onAction(b.dataset.a, t, cur)));
  }
  async function openOccupancy(id) {
    const { data } = await api('occupancy?id=' + id); if (!data.ok) return toast('Not found');
    const o = data.occupancy; S.selected = o.table_code; renderFloor();
    const t = S.floor.tables.find((x) => x.code === o.table_code);
    let acts = '';
    if (o.status === 'confirmed') acts = `<div class="action-grid"><button class="btn green" data-a="seat">Guest arrived<small>seat now</small></button><button class="btn neutral" data-a="no_show">No-show<small>15 min after time</small></button><button class="btn danger" data-a="cancel">Cancel booking<small>asks to confirm</small></button><button class="btn neutral" data-a="note">Staff note</button></div>`;
    else if (o.status === 'pending_approval') acts = `<div class="action-grid"><button class="btn primary" data-a="approve">Approve</button><button class="btn danger" data-a="decline">Decline</button></div>`;
    else if (o.status === 'seated') acts = `<div class="action-grid"><button class="btn green" data-a="close">Release table</button><button class="btn secondary" data-a="feedback">Send feedback survey</button></div>`;
    else if (o.status === 'closed') acts = `<div class="action-grid"><button class="btn secondary" data-a="feedback">Send feedback survey<small>sends now · auto 2.5 h after close</small></button></div>`;
    const hist = (data.events || []).map((e) => `<div class="caption">${fmtDT(e.at)} · ${esc(e.from || '—')} → ${esc(e.to)} · ${esc(e.actor)}${e.reason ? ' · ' + esc(e.reason) : ''}</div>`).join('');
    openSheet(`<div class="head-row"><div><h2 id="sheetTitle">${esc(o.code || (o.kind === 'walkin' ? 'Walk-in' : 'Booking'))}</h2><div class="subhead">Table ${esc(o.table_code)} · ${fmtDT(o.starts_at)} · ${o.party_size} guests · ${esc(o.source)}</div></div><span class="badge ${o.status === 'seated' ? 'occupied' : o.status === 'confirmed' ? 'reserved' : o.status === 'pending_approval' ? 'pending' : 'blocked'}">${esc(STATUS_LABEL[o.status] || o.status)}</span></div>`,
      guestCard(o.guest, o) + acts + `<details><summary class="caption" style="cursor:pointer;min-height:44px;display:flex;align-items:center">History</summary>${hist || '<div class="caption">—</div>'}</details>`, `<button class="btn neutral" id="sheetBack">Close</button>`);
    $('sheetBack').addEventListener('click', closeSheet);
    $('sheetBody').querySelectorAll('[data-a]').forEach((b) => b.addEventListener('click', () => onAction(b.dataset.a, t, o)));
  }

  // ---------- actions ----------
  async function run(name, p, okMsg) {
    const { data } = await action(name, p);
    if (data.ok) { toast(data.message || okMsg || 'Done'); closeSheet(); await loadFloor(); return data; }
    const e = data.error || {};
    if (e.code === 'slot_taken' && e.details?.conflicts) { showConflicts(e); return null; }
    toast(e.message || 'Failed'); return null;
  }
  function showConflicts(e) {
    const c = e.details.conflicts || [];
    openSheet(`<div class="head-row"><div><h2 id="sheetTitle">Table is not free</h2><p class="subhead">${esc(e.message)}. Existing records on this table:</p></div></div>`,
      `<div class="list">${c.map((x) => `<div class="item"><span class="time">${fmtT(x.starts_at)}</span><div class="who"><div class="name ellip">${esc(x.guest_name || (x.kind === 'block' ? 'Block' : 'Guest'))}${x.code ? ' · ' + esc(x.code) : ''}</div><div class="caption">${esc(STATUS_LABEL[x.status] || x.status)} · until ${fmtT(x.ends_at)}${x.party_size ? ' · ' + x.party_size + ' guests' : ''}</div></div></div>`).join('')}</div><p class="caption">Nothing was changed. Seat the walk-in until the next booking or choose another table.</p>`,
      `<button class="btn neutral" id="sheetBack">Back</button>`);
    $('sheetBack').addEventListener('click', closeSheet);
  }
  function askConfirm(title, text, btnLabel, onYes, extraField) {
    openSheet(`<div class="head-row"><div><h2 id="sheetTitle">${esc(title)}</h2></div></div>`,
      `<div class="confirm-box"><span>${text}</span>${extraField ? `<div class="field"><label for="reason">${esc(extraField)}</label><input id="reason" maxlength="200"></div>` : ''}</div>`,
      `<button class="btn danger" id="yes">${esc(btnLabel)}</button><button class="btn neutral" id="sheetBack">Keep as is</button>`);
    $('sheetBack').addEventListener('click', closeSheet); $('yes').addEventListener('click', () => onYes($('reason')?.value || ''));
  }
  function form(title, fieldsHtml, btnLabel, onSubmit) {
    openSheet(`<div class="head-row"><div><h2 id="sheetTitle">${esc(title)}</h2></div></div>`, `<form id="f" novalidate>${fieldsHtml}<div id="ferr" class="caption" style="color:var(--red)"></div></form>`, `<button class="btn primary" id="go">${esc(btnLabel)}</button><button class="btn neutral" id="sheetBack">Cancel</button>`);
    $('sheetBack').addEventListener('click', closeSheet);
    const go = async () => { $('go').disabled = true; try { await onSubmit(Object.fromEntries(new FormData($('f')).entries())); } finally { const g = $('go'); if (g) g.disabled = false; } };
    $('go').addEventListener('click', go); $('f').addEventListener('submit', (e) => { e.preventDefault(); go(); });
  }
  const stepperHtml = (name, val, min, max) => `<div class="stepper-row" style="padding:0"><div>Guests</div><div class="stepper"><button type="button" data-step="-1">−</button><span class="val" id="sv">${val}</span><button type="button" data-step="1">+</button><input type="hidden" name="${name}" value="${val}"></div></div>`;
  function wireStepper(min, max) { $('sheetBody').querySelectorAll('[data-step]').forEach((b) => b.addEventListener('click', () => { const inp = $('sheetBody').querySelector('input[name=party_size]'); let v = +inp.value + +b.dataset.step; v = Math.max(min, Math.min(max, v)); inp.value = v; $('sv').textContent = v; })); }
  const localDateTime = (iso) => { const d = new Date(iso); const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(d).map((x) => [x.type, x.value])); return `${p.year}-${p.month}-${p.day}T${p.hour === '24' ? '00' : p.hour}:${p.minute}`; };
  function onAction(a, t, o) {
    switch (a) {
      case 'seat': return run('seat', { occupancy_id: o.id }, `Table ${t.code}: guest seated`);
      case 'close': return run('close', { occupancy_id: o.id }, `Table ${t.code} released`);
      case 'no_show': return askConfirm('Mark as no-show?', `${esc(o.code || '')} — the guest's no-show counter increases; two no-shows send future bookings to manual approval.`, 'Mark no-show', () => run('no_show', { occupancy_id: o.id }, 'Marked as no-show'));
      case 'cancel': return askConfirm('Cancel this booking?', `<b>${esc(o.code || '')}</b>, table ${esc(t.code)}, ${fmtDT(o.starts_at)}. The guest gets a cancellation email. This does not release a seated guest — use "Release table" for that.`, 'Cancel booking', (reason) => run('cancel', { occupancy_id: o.id, reason }, 'Booking cancelled'), 'Reason (optional)');
      case 'approve': return run('approve', { occupancy_id: o.id, decision: 'approve' }, 'Approved — guest emailed');
      case 'decline': return askConfirm('Decline this request?', 'The table is released and the guest receives an email.', 'Decline', () => run('approve', { occupancy_id: o.id, decision: 'decline' }, 'Declined'));
      case 'feedback': return run('feedback_send', { occupancy_id: o.id }, 'Survey sent');
      case 'note': return form('Staff note', `<div class="field"><label for="staff_note">Note</label><input id="staff_note" name="staff_note" value="${esc(o.staff_note || '')}" maxlength="500" placeholder="e.g. joined with table 5"></div>`, 'Save', (v) => run('note', { occupancy_id: o.id, staff_note: v.staff_note }, 'Saved'));
      case 'walkin': return form(`Walk-in · Table ${t.code}`, `${stepperHtml('party_size', Math.max(t.seats_min, 2), 1, 12)}<div class="grid2" style="margin-top:var(--sp-5)"><div class="field"><label for="first_name">Name (optional)</label><input id="first_name" name="first_name" maxlength="80"></div><div class="field"><label for="phone">Mobile (optional)</label><input id="phone" name="phone" inputmode="tel"></div></div>`, 'Seat now', (v) => run('walkin', { table_code: t.code, party_size: +v.party_size, first_name: v.first_name, phone: v.phone }, `Walk-in seated at ${t.code}`)), wireStepper(1, 12);
      case 'block': { const now = localDateTime(S.floor.server_now); return form(`Block table ${t.code}`, `<div class="grid2"><div class="field"><label for="starts_at">From</label><input id="starts_at" name="starts_at" type="datetime-local" value="${now}"></div><div class="field"><label for="ends_at">Until</label><input id="ends_at" name="ends_at" type="datetime-local" value="${now.slice(0, 11)}23:00"></div></div><div class="field" style="margin-top:var(--sp-5)"><label for="reason">Reason</label><input id="reason" name="reason" maxlength="200" placeholder="Maintenance, private event…"></div>`, 'Block', (v) => run('block', { table_code: t.code, starts_at: v.starts_at + ':00+04:00', ends_at: v.ends_at + ':00+04:00', reason: v.reason }, `Table ${t.code} blocked`)); }
      case 'phone': return phoneBooking(t);
    }
  }
  function phoneBooking(t) {
    const now = localDateTime(S.floor.server_now).slice(0, 11);
    form(`Phone booking${t ? ' · Table ' + t.code : ''}`, `${t ? '' : `<div class="field"><label for="table_code">Table</label><input id="table_code" name="table_code" placeholder="e.g. 4"></div>`}<div class="grid2" style="margin-top:var(--sp-5)"><div class="field"><label for="date">Date</label><input id="date" name="date" type="date" value="${now.slice(0, 10)}"></div><div class="field"><label for="time">Time</label><input id="time" name="time" type="time" step="900" value="19:30"></div></div><div style="margin-top:var(--sp-5)">${stepperHtml('party_size', t ? Math.max(t.seats_min, 2) : 2, 1, 12)}</div><div class="grid2" style="margin-top:var(--sp-5)"><div class="field"><label for="name">Guest name</label><input id="name" name="name" maxlength="120"></div><div class="field"><label for="phone">Mobile</label><input id="phone" name="phone" inputmode="tel" required></div></div><div class="field" style="margin-top:var(--sp-5)"><label for="email">Email (optional, for confirmation)</label><input id="email" name="email" type="email"></div><div class="field" style="margin-top:var(--sp-5)"><label for="guest_note">Note</label><input id="guest_note" name="guest_note" maxlength="300"></div>`,
      'Confirm booking', (v) => run('booking', { table_code: t ? t.code : v.table_code, starts_at: `${v.date}T${v.time}:00+04:00`, party_size: +v.party_size, phone: v.phone, name: v.name, email: v.email, guest_note: v.guest_note }, 'Booking created'));
    wireStepper(1, 12);
  }
  $('newBooking').addEventListener('click', () => phoneBooking(null));

  // ---------- guests (directory: All / Database (imported Excel) / New guests) ----------
  const G = { filter: 'all', q: '', offset: 0, limit: 50, items: [], total: 0, counts: null, busy: false };
  const SEG_TITLE = { all: 'All guests', base: 'Guest database', new: 'New guests' };
  const guestBadge = (g) => g.in_base ? `<span class="badge returning">in database${g.visits_count ? ' · ' + g.visits_count : ''}</span>` : `<span class="badge new">new${g.visits_count ? ' · ' + g.visits_count : ''}</span>`;
  const guestRow = (g) => `<div class="item clickable" data-id="${g.id}"><div class="who"><div class="name ellip">${esc(g.first_name || '')} ${esc(g.last_name || '')}${(!g.first_name && !g.last_name) ? esc(g.phone) : ''}${g.vip ? ' ★' : ''}${g.blocked ? ' 🚫' : ''}</div><div class="caption ellip">${esc(g.phone)}${g.email ? ' · ' + esc(g.email) : ''}${g.in_base ? '' : ' · since ' + fmtD(g.first_seen_at)}${g.no_show_count ? ' · ' + g.no_show_count + ' no-shows' : ''}</div></div>${guestBadge(g)}</div>`;
  let qTimer;
  $('q').addEventListener('input', () => { clearTimeout(qTimer); qTimer = setTimeout(() => { G.q = $('q').value.trim(); loadGuests(true); }, 300); });
  $('guestSeg').querySelectorAll('button').forEach((b) => b.addEventListener('click', () => { G.filter = b.dataset.f; $('guestSeg').querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', x === b)); loadGuests(true); }));
  $('moreGuests').addEventListener('click', () => loadGuests(false));
  async function loadGuests(reset) {
    if (G.busy) return; G.busy = true;
    if (reset) { G.offset = 0; G.items = []; $('guestList').innerHTML = '<div class="item"><span class="caption">Loading…</span></div>'; }
    const { data } = await api(`guests?filter=${G.filter}&q=${encodeURIComponent(G.q)}&offset=${G.offset}&limit=${G.limit}`);
    G.busy = false;
    if (!data.ok) { $('guestList').innerHTML = `<div class="item"><span class="caption">${esc(data.error?.message || 'Cannot load guests')}</span></div>`; return; }
    G.counts = data.counts; G.total = data.total; G.items = G.items.concat(data.guests || []); G.offset = G.items.length;
    $('guestSeg').querySelectorAll('button').forEach((b) => { b.innerHTML = `<span>${b.dataset.f === 'all' ? 'All' : b.dataset.f === 'base' ? 'Database' : 'New guests'}</span><span class="n">${data.counts[b.dataset.f]}</span>`; });
    $('guestsTitle').textContent = SEG_TITLE[G.filter]; $('guestsHint').textContent = G.q ? `${G.total} match “${G.q}”` : `${G.total} guests${G.filter === 'new' ? ' · newest first' : ' · A–Z'}`;
    $('guestList').innerHTML = G.items.length ? G.items.map(guestRow).join('') : `<div class="item"><span class="caption">${G.q ? 'No guests match' : G.filter === 'new' ? 'No new guests yet — everyone who booked so far is in the database.' : 'No guests'}</span></div>`;
    $('guestList').querySelectorAll('.item.clickable').forEach((it) => it.addEventListener('click', () => openGuestById(it.dataset.id)));
    $('moreGuests').hidden = G.items.length >= G.total; $('moreGuests').textContent = `Show more (${G.total - G.items.length} left)`;
  }
  async function openGuestById(id) { const { data } = await api('guest?id=' + encodeURIComponent(id)); const g = (data.guests || [])[0]; if (g) openGuest(g); else toast('Guest not found'); }
  const searchGuests = () => loadGuests(true);
  function openGuest(g) {
    openSheet(`<div class="head-row"><div><h2 id="sheetTitle">${esc(g.first_name || '')} ${esc(g.last_name || '')}</h2><div class="subhead">${esc(g.phone)} · ${g.in_base ? 'in database (imported)' : 'new guest'} · since ${fmtD(g.first_seen_at)}</div></div></div>`,
      guestCard({ ...g, is_returning: g.visits_count > 0 || g.in_base }, null) + `<div class="card"><h3>History</h3>${(g.history || []).map((h) => `<div class="caption" style="margin-top:var(--sp-2)">${fmtDT(h.starts_at)} · Table ${esc(h.table_code)} · ${h.party_size} · ${esc(STATUS_LABEL[h.status] || h.status)}${h.code ? ' · ' + esc(h.code) : ''}</div>`).join('') || '<div class="caption">No visits yet</div>'}</div>
       <div class="card"><div class="field"><label for="notes">Manager notes</label><textarea id="notes">${esc(g.notes || '')}</textarea></div>
       <div class="settings-row" style="margin-top:var(--sp-4)"><span>VIP</span><button class="switch" id="vip" role="switch" aria-checked="${g.vip}"></button></div>
       <div class="settings-row"><span>Stop list (block online bookings)</span><button class="switch" id="blocked" role="switch" aria-checked="${g.blocked}"></button></div></div>`,
      `<button class="btn primary" id="save">Save</button><button class="btn neutral" id="sheetBack">Close</button>`);
    $('sheetBack').addEventListener('click', closeSheet);
    ['vip', 'blocked'].forEach((id) => $(id).addEventListener('click', () => $(id).setAttribute('aria-checked', $(id).getAttribute('aria-checked') !== 'true')));
    $('save').addEventListener('click', async () => { const { data } = await action('guest_update', { guest_id: g.id, notes: $('notes').value, vip: $('vip').getAttribute('aria-checked') === 'true', blocked: $('blocked').getAttribute('aria-checked') === 'true' }); toast(data.ok ? 'Saved' : (data.error?.message || 'Failed')); if (data.ok) { closeSheet(); searchGuests(); } });
  }

  // ---------- settings ----------
  async function loadSettings() {
    const { data } = await api('settings'); if (!data.ok) { $('settingsBox').innerHTML = '<div class="card"><span class="caption">Cannot load settings</span></div>'; return; }
    S.settings = data; const s = data.settings; const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    $('settingsBox').innerHTML = `
      <div class="card"><div class="settings-row"><div><div style="font-weight:600">Accept online bookings</div><div class="caption">Kill switch. Off = guests see "booking paused" and WhatsApp.</div></div><button class="switch" id="sw_enabled" role="switch" aria-checked="${s.bookings_enabled}" aria-label="Accept online bookings"></button></div>
        <div class="settings-row"><div><div style="font-weight:600">Bookings open from</div><div class="caption">Guests can't book dates before this (renovation).</div></div><input type="date" id="open_from" value="${s.bookings_open_from || ''}" style="height:40px;border-radius:10px;border:1px solid var(--line);background:var(--surface-2);padding:0 8px"></div></div>
      <div class="card" style="margin-top:var(--sp-5)"><h3>Service hours</h3><div class="hours-grid" style="margin-top:var(--sp-4)"><span class="caption">Day</span><span class="caption">Open</span><span class="caption">Close</span><span class="caption">Last seating</span>
        ${(data.hours || []).map((h) => `<span>${days[h.weekday]}</span><input type="time" data-w="${h.weekday}" data-f="opens_at" value="${h.opens_at.slice(0, 5)}"><input type="time" data-w="${h.weekday}" data-f="closes_at" value="${h.closes_at.slice(0, 5)}"><input type="time" data-w="${h.weekday}" data-f="last_seating" value="${h.last_seating.slice(0, 5)}">`).join('')}</div>
        <button class="btn secondary" id="saveHours" style="margin-top:var(--sp-5)">Save hours</button></div>
      <div class="card" style="margin-top:var(--sp-5)"><h3>Closed days &amp; exceptions</h3><div id="excList" style="margin-top:var(--sp-4)">${(data.exceptions || []).filter((e) => !e.is_open).length ? `<div class="caption">${(data.exceptions || []).filter((e) => !e.is_open).length} closed day(s): ${esc((data.exceptions || []).filter((e) => !e.is_open).map((e) => e.d).slice(0, 3).join(', '))}${(data.exceptions || []).filter((e) => !e.is_open).length > 3 ? '…' : ''}</div>` : '<div class="caption">No exceptions</div>'}</div>
        <div class="grid2" style="margin-top:var(--sp-5)"><div class="field"><label for="exc_date">Date</label><input type="date" id="exc_date"></div><div class="field"><label for="exc_reason">Reason</label><input id="exc_reason" placeholder="Private event"></div></div>
        <div style="display:flex;gap:8px;margin-top:12px"><button class="btn danger" id="excClose" style="height:44px">Close that day</button><button class="btn neutral" id="excOpen" style="height:44px">Re-open day</button></div></div>
      <div class="card" style="margin-top:var(--sp-5)"><h3>Timings</h3><dl class="kv" style="margin-top:var(--sp-4)"><dt>Hold</dt><dd>${s.hold_ttl_seconds / 60} min</dd><dt>Buffer</dt><dd>${s.buffer_minutes} min</dd><dt>Horizon</dt><dd>${s.booking_horizon_days} days</dd><dt>Min lead</dt><dd>${s.min_lead_minutes} min</dd><dt>Durations</dt><dd>${(s.duration_choices || []).length ? 'Guest picks: ' + s.duration_choices.map((m) => m < 60 ? m + ' min' : (m / 60) + ' h').join(' · ') : (data.duration_rules || []).map((d) => `≤${d.party_size_max}: ${d.duration_minutes} min`).join(' · ')}</dd></dl><p class="caption" style="margin-top:var(--sp-4)">Changed by the developer on request (kept out of the phone UI on purpose).</p></div>`;
    $('sw_enabled').addEventListener('click', async () => { const v = $('sw_enabled').getAttribute('aria-checked') !== 'true'; if (!v && !confirm('Pause ALL online bookings? Guests will only see the WhatsApp contact.')) return; const { data: r } = await action('settings', { bookings_enabled: v }); if (r.ok) { $('sw_enabled').setAttribute('aria-checked', v); toast(v ? 'Bookings enabled' : 'Bookings paused'); } else toast(r.error?.message || 'Failed'); });
    $('open_from').addEventListener('change', async () => { const { data: r } = await action('settings', { bookings_open_from: $('open_from').value }); toast(r.ok ? 'Saved' : (r.error?.message || 'Failed')); });
    $('saveHours').addEventListener('click', async () => { const hours = {}; $('settingsBox').querySelectorAll('input[data-w]').forEach((i) => { (hours[i.dataset.w] ||= { weekday: +i.dataset.w })[i.dataset.f] = i.value; }); const { data: r } = await action('service_hours', { hours: Object.values(hours) }); toast(r.ok ? 'Hours saved' : (r.error?.message || 'Failed')); });
    $('excClose').addEventListener('click', async () => { const d = $('exc_date').value; if (!d) return toast('Pick a date'); const { data: r } = await action('service_exception', { date: d, is_open: false, reason: $('exc_reason').value }); toast(r.ok ? 'Day closed' : (r.error?.message || 'Failed')); loadSettings(); });
    $('excOpen').addEventListener('click', async () => { const d = $('exc_date').value; if (!d) return toast('Pick a date'); const { data: r } = await action('service_exception', { date: d, delete: true }); toast(r.ok ? 'Day re-opened' : (r.error?.message || 'Failed')); loadSettings(); });
  }

  // ---------- tabs ----------
  document.querySelectorAll('.tabbar button').forEach((b) => b.addEventListener('click', () => {
    S.view = b.dataset.view; document.querySelectorAll('.tabbar button').forEach((x) => x.removeAttribute('aria-current')); b.setAttribute('aria-current', 'page');
    document.querySelectorAll('.view').forEach((v) => v.hidden = v.id !== 'view-' + S.view);
    $('title').textContent = { floor: 'Floor now', guests: 'Guests', settings: 'Settings' }[S.view];
    if (S.view === 'settings') loadSettings(); if (S.view === 'guests') { if (!G.counts) loadGuests(true); } if (S.view === 'floor') loadFloor();
  }));

  loadFloor(); schedule();
})();
