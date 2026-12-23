/* Cafe Wayfarer — guest booking page. Vanilla JS, no build step.
   Rules baked in (spec §8, §16): server time only; empty/failed poll never means "free";
   one table per hold; hold timer = expires_at − (server_now + elapsed); release on leave. */
(() => {
  'use strict';
  { const st = document.createElement('style'); st.textContent = WayfarerFloor.CSS; document.head.prepend(st); /* app.css wins */ }
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
  const TZ = 'Asia/Dubai';
  const POLL_MS = 15000, BACKOFF = [10000, 20000, 40000, 60000];

  const S = {
    layout: null, tables: {}, maxSeats: 6, party: 2, date: null, time: null, isNow: false, duration: null, durations: [30, 60, 90, 120],
    avail: null, availAt: 0, statuses: {}, selected: null, pollTimer: null, backoff: 0, lastOk: null, failed: false,
    hold: null, holdTimer: null, extendUsed: false, sessionId: null, ts: { widgetId: null, token: null }, mode: 'browse',
    serverOffset: 0, // server_now - Date.now() at last sync
  };
  S.sessionId = (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2)) ;

  // ---------- time helpers (venue local time from server) ----------
  const serverNow = () => new Date(Date.now() + S.serverOffset);
  const syncServer = (iso) => { if (iso) S.serverOffset = new Date(iso).getTime() - Date.now(); };
  const localParts = (d) => { // venue-local Y-M-D and H:M
    const f = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false, weekday: 'short' });
    const p = Object.fromEntries(f.formatToParts(d).map((x) => [x.type, x.value]));
    return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour === '24' ? '00' : p.hour}:${p.minute}`, weekday: p.weekday };
  };
  const addDays = (ymd, n) => { const [y, m, d] = ymd.split('-').map(Number); const dt = new Date(Date.UTC(y, m - 1, d + n)); return dt.toISOString().slice(0, 10); };
  const fmtDate = (ymd, opts = { weekday: 'short', day: 'numeric', month: 'short' }) => { const [y, m, d] = ymd.split('-').map(Number); return new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...opts }).format(new Date(Date.UTC(y, m - 1, d))); };
  const fmtTime = (iso) => new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso));
  const fmtWhen = (iso) => new Intl.DateTimeFormat('en-GB', { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso));

  // ---------- API ----------
  async function api(path, opts = {}) {
    const r = await fetch('/api/' + path, { headers: { 'content-type': 'application/json' }, ...opts, body: opts.body ? JSON.stringify(opts.body) : undefined });
    let data = null; try { data = await r.json(); } catch { /* empty */ }
    if (!data) data = { ok: false, error: { code: 'network', message: 'No response' } };
    return { status: r.status, data };
  }

  // ---------- banners ----------
  function banner(id, kind, html) {
    let el = document.getElementById('bn-' + id);
    if (!html) { el && el.remove(); return; }
    if (!el) { el = document.createElement('div'); el.id = 'bn-' + id; $('banners').appendChild(el); }
    el.className = 'banner ' + kind; el.setAttribute('role', kind === 'error' ? 'alert' : 'status');
    el.innerHTML = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><use href="#${kind === 'error' ? 'ic-warn' : kind === 'warn' ? 'ic-clock' : 'ic-cal'}"/></svg><span>${html}</span>`;
  }
  function setStatus(kind, text) { const p = $('statusPill'); p.className = 'status-pill ' + (kind || ''); $('statusText').textContent = text; }

  // ---------- layout ----------
  async function loadLayout() {
    const { data } = await api('layout');
    if (!data.ok) { setStatus('error', 'offline'); banner('down', 'error', 'Booking is temporarily unavailable. Please message the manager on WhatsApp.'); showEmpty('down'); return false; }
    S.layout = data; syncServer(data.server_now);
    S.tables = Object.fromEntries((data.tables || []).map((t) => [t.code, t]));
    S.maxSeats = data.settings?.max_table_seats || 6;
    S.durations = (data.settings?.duration_choices || [30, 60, 90, 120]).map(Number); const dd = Number(data.settings?.default_duration || 90); S.duration = S.durations.includes(dd) ? dd : S.durations[Math.min(1, S.durations.length - 1)]; renderDurations();
    $('partyHint').textContent = `Up to ${S.maxSeats} online · larger parties via the manager`;
    const wa = data.manager_whatsapp ? 'https://wa.me/' + String(data.manager_whatsapp).replace(/[^0-9]/g, '') : null;
    if (wa) { $('footWa').href = wa; }
    if (!data.bookings_enabled) banner('paused', 'info', 'Online booking is paused right now. Please message the manager on WhatsApp.');
    // date row: today (venue) .. +horizon, but not before bookings_open_from
    const today = localParts(serverNow()).date;
    const openFrom = data.settings?.bookings_open_from || data.bookings_open_from || null;
    const start = openFrom && openFrom > today ? openFrom : today;
    const horizon = data.settings?.booking_horizon_days ?? 7;
    if (openFrom && openFrom > today) banner('opens', 'info', `Online booking opens on <b>${esc(fmtDate(openFrom, { day: 'numeric', month: 'long', year: 'numeric' }))}</b> after our renovation. Each date can be booked up to ${horizon} days ahead — from <b>${esc(fmtDate(addDays(openFrom, -horizon), { day: 'numeric', month: 'long' }))}</b>.`);
    // hide today once nothing can be booked anymore (past last seating minus lead, or closed today)
    const lp = localParts(serverNow()); const wd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(lp.weekday);
    const ex = (data.service_exceptions || []).find((e) => e.date === today); const hh = ex || (data.service_hours || []).find((h) => h.weekday === wd);
    const toMin = (hm) => hm ? (+hm.slice(0, 2)) * 60 + (+hm.slice(3, 5)) : 0; const lead = data.settings?.min_lead_minutes ?? 15;
    const todayGone = hh && (hh.is_open === false || (hh.last_seating && toMin(lp.time) + lead > toMin(hh.last_seating)));
    const days = []; for (let i = 0; i <= horizon; i++) { const d = addDays(today, i); if (d >= start && !(todayGone && d === today)) days.push(d); }
    if (!days.length || days[days.length - 1] < start) { for (let i = 0; i < 8; i++) days.push(addDays(start, i)); }
    S.days = days; S.date = days[0];
    // choice made in the journal on cafewayfarer.com: ?date=2027-01-22&time=19:00&guests=4
    const pre = new URLSearchParams(location.search), g = Number(pre.get('guests'));
    if (g >= 1 && g <= 12) { S.party = g; $('partyVal').textContent = g; $('partyMinus').disabled = g <= 1; $('partyPlus').disabled = g >= 12; }
    if (days.includes(pre.get('date'))) { S.date = pre.get('date'); if (/^([01]\d|2[0-3]):[0-5]\d$/.test(pre.get('time') || '')) S.time = pre.get('time'); }
    renderDays(); $('dateHint').textContent = fmtDate(S.date, { month: 'long', year: 'numeric' });
    return true;
  }
  function renderDays() {
    const today = localParts(serverNow()).date;
    $('days').innerHTML = S.days.map((d) => `<button class="day" role="radio" aria-checked="${d === S.date}" aria-pressed="${d === S.date}" data-d="${d}" aria-label="${esc(fmtDate(d, { weekday: 'long', day: 'numeric', month: 'long' }))}"><span class="dow">${d === today ? 'Today' : esc(fmtDate(d, { weekday: 'short' }))}</span><span class="dnum">${Number(d.slice(8))}</span></button>`).join('');
    $('days').querySelectorAll('.day').forEach((b) => b.addEventListener('click', () => { S.date = b.dataset.d; S.time = null; S.isNow = false; select(null); renderDays(); refresh(true); }));
  }

  // ---------- availability polling ----------
  function schedulePoll(ms) { clearTimeout(S.pollTimer); S.pollTimer = setTimeout(() => refresh(false), ms); }
  async function refresh(userAction, fresh) {
    if (!S.date) return;
    if (document.visibilityState !== 'visible' && !userAction) { schedulePoll(POLL_MS); return; }
    const t = S.time || 'now';
    const { data } = await api(`availability?date=${S.date}&time=${encodeURIComponent(t)}&party_size=${S.party}&duration=${S.duration || ''}${fresh ? '&fresh=' + Date.now() : ''}`);
    if (!data.ok) {
      S.failed = true; S.backoff = Math.min(S.backoff + 1, BACKOFF.length);
      setStatus('error', 'not updated'); banner('poll', 'error', "Couldn't refresh table status. Booking is paused until we reconnect.");
      renderFloor(); updateCta(); schedulePoll(BACKOFF[Math.min(S.backoff - 1, BACKOFF.length - 1)]); return;
    }
    S.failed = false; S.backoff = 0; banner('poll', null); syncServer(data.server_now);
    S.avail = data; S.availAt = Date.now(); S.statuses = Object.fromEntries((data.tables || []).map((x) => [x.code, x]));
    if (!S.time) { // pick default: "now" if open now, else first slot with free tables, else first slot
      const lp = localParts(serverNow()); const toMin = (hm) => hm ? (+hm.slice(0, 2)) * 60 + (+hm.slice(3, 5)) : 0; const minBefore = S.layout?.settings?.immediate_min_before_last_seating ?? 30;
      const nowOk = data.hours?.is_open && data.hours?.last_seating && toMin(lp.time) >= toMin((data.hours.opens_at || '').slice(0, 5)) && toMin(lp.time) <= toMin(data.hours.last_seating.slice(0, 5)) - minBefore;
      const canNow = nowOk && (data.tables || []).some((x) => x.ui_status === 'free' && x.fits);
      if (canNow && S.date === lp.date) { S.isNow = true; S.time = 'now'; }
      else { const slot = (data.slots || []).find((s) => s.free_tables > 0) || (data.slots || [])[0]; if (slot) { S.time = slot.time; S.isNow = false; return refresh(true); } }
    }
    renderTimes(); if (!S.time) { const slot = (data.slots || []).find((x) => x.free_tables > 0) || (data.slots || [])[0]; if (slot) { S.time = slot.time; return refresh(true); }
      // nothing left today: move to the next day automatically (only on first load, never while the user is choosing)
      const todayD = localParts(serverNow()).date; if (!S.autoAdvanced && S.date === todayD && S.days && S.days.length > 1) { S.autoAdvanced = true; S.days = S.days.filter((d) => d !== todayD); S.date = S.days[0]; renderDays(); $('dateHint').textContent = fmtDate(S.date, { month: 'long', year: 'numeric' }); return refresh(true); } }
    if (renderDurations()) return refresh(true); // duration no longer fits before closing → re-query with the shorter one
    renderFloor(); updateCta(); updateEmpty(); tickStatus(); schedulePoll(POLL_MS);
  }
  function tickStatus() { if (!S.availAt) return; const s = Math.round((Date.now() - S.availAt) / 1000); setStatus(S.failed ? 'error' : s > 45 ? 'stale' : '', S.failed ? 'not updated' : `updated ${s}s ago`); }
  setInterval(tickStatus, 1000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refresh(true); });

  function renderTimes() {
    const a = S.avail; if (!a) return;
    const isToday = S.date === localParts(serverNow()).date;
    const nowOk = isToday && a.hours?.is_open && (a.is_now ? true : true);
    const parts = [];
    // "Now" only while immediate booking is allowed: open now and at least N minutes before last seating (N from settings)
    const nowLocal = localParts(serverNow()).time; const lastSeat = (a.hours?.last_seating || '').slice(0, 5); const minBefore = S.layout?.settings?.immediate_min_before_last_seating ?? 30;
    const toMin = (hm) => hm ? (+hm.slice(0, 2)) * 60 + (+hm.slice(3, 5)) : 0;
    const nowAllowed = isToday && a.hours?.is_open && lastSeat && toMin(nowLocal) >= toMin((a.hours?.opens_at || '').slice(0, 5)) && toMin(nowLocal) <= toMin(lastSeat) - minBefore;
    if (nowAllowed) parts.push(`<button class="pill now" role="radio" data-t="now" aria-checked="${S.time === 'now'}" aria-pressed="${S.time === 'now'}">Now <span class="n">${esc(nowLocal)}</span></button>`);
    else if (S.time === 'now') { S.time = null; }
    for (const s of a.slots || []) parts.push(`<button class="pill" role="radio" data-t="${s.time}" aria-checked="${S.time === s.time}" aria-pressed="${S.time === s.time}" ${s.free_tables === 0 ? 'aria-describedby="full"' : ''}>${s.time} <span class="n">${s.free_tables === 0 ? 'full' : s.free_tables + ' free'}</span></button>`);
    if (!parts.length) parts.push(`<span class="caption" style="padding:0 var(--sp-2)">${a.hours?.is_open === false ? esc(a.hours?.reason || 'Closed on this day') : 'No slots left today'}</span>`);
    $('times').innerHTML = parts.join('');
    $('times').querySelectorAll('.pill').forEach((b) => b.addEventListener('click', () => { S.time = b.dataset.t; S.isNow = b.dataset.t === 'now'; select(null); renderTimes(); refresh(true); }));
    $('timeHint').textContent = `${fmtDate(S.date, { weekday: 'short', day: 'numeric', month: 'long' })}${a.hours?.last_seating ? ' · last seating ' + a.hours.last_seating.slice(0, 5) : ''}`;
    $('dateHint').textContent = (a.hours?.is_open === false ? 'Closed · ' : '') + fmtDate(S.date, { month: 'long', year: 'numeric' });
    const sel = $('times').querySelector('[aria-pressed="true"]'); if (sel) sel.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  const durLabel = (m) => m < 60 ? `${m} min` : (m % 60 === 0 ? `${m / 60} h` : `${(m / 60).toFixed(1).replace('.0', '')} h`);
  // minutes left until closing for the selected start time (null = unknown / no cap)
  function minutesToClose() {
    const a = S.avail; if (!a || !a.hours?.closes_at) return null;
    const toMin = (hm) => hm ? (+hm.slice(0, 2)) * 60 + (+hm.slice(3, 5)) : 0;
    const start = S.time === 'now' || !S.time ? toMin(localParts(serverNow()).time) : toMin(S.time);
    return Math.max(0, toMin(a.hours.closes_at.slice(0, 5)) - start);
  }
  function renderDurations() {
    const el = $('durations'); if (!el) return;
    const cap = minutesToClose(); const ok = (m) => cap == null || m <= cap;
    let changed = false; if (S.duration && !ok(S.duration)) { const fit = S.durations.filter(ok); if (fit.length) { S.duration = fit[fit.length - 1]; changed = true; } }
    el.innerHTML = S.durations.map((m) => `<button class="pill" role="radio" data-m="${m}" aria-checked="${m === S.duration}" aria-pressed="${m === S.duration}" ${ok(m) ? '' : 'disabled aria-disabled="true" title="We close at ' + esc((S.avail.hours.closes_at || '').slice(0, 5)) + '"'}>${durLabel(m)}</button>`).join('');
    el.querySelectorAll('.pill:not([disabled])').forEach((b) => b.addEventListener('click', () => { S.duration = +b.dataset.m; renderDurations(); select(null); refresh(true); }));
    const closes = (S.avail?.hours?.closes_at || '').slice(0, 5);
    $('durHint').textContent = cap != null && S.durations.some((m) => !ok(m)) ? `We close at ${closes}` : 'How long you plan to stay';
    return changed;
  }
  function renderFloor() {
    const el = $('floor'); el.classList.remove('skeleton'); el.removeAttribute('aria-busy');
    if (S.failed || !S.avail) { el.classList.add('dim'); } else el.classList.remove('dim');
    const st = {}; for (const [c, x] of Object.entries(S.statuses)) st[c] = x.ui_status;
    WayfarerFloor.render(el, S.failed ? Object.fromEntries(Object.keys(S.tables).map((c) => [c, 'blocked'])) : st, S.selected, S.party, { onSelect: (code) => onTableTap(code), tables: S.tables });
  }
  function updateEmpty() {
    const a = S.avail; const el = $('emptyState'); if (!a || S.failed) { el.hidden = true; return; }
    if (S.party > S.maxSeats) { el.hidden = false; el.innerHTML = `<h2>Party of ${S.party}?</h2><p class="subhead">Our largest table seats ${S.maxSeats}. For bigger groups we'll join tables for you — message the manager.</p>${waBtn()}`; return; }
    const anyFree = (a.tables || []).some((x) => x.ui_status === 'free' && x.fits && x.bookable);
    if (!anyFree && a.hours?.is_open) {
      const alts = (a.slots || []).filter((s) => s.free_tables > 0 && s.time !== S.time).slice(0, 4);
      el.hidden = false; el.innerHTML = `<div class="ico"><svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><use href="#ic-cal"/></svg></div><h2>No free tables ${S.time === 'now' ? 'right now' : 'at ' + esc(S.time)}</h2>${alts.length ? `<p class="subhead">Nearest available for ${S.party}:</p><div class="pills-wrap">${alts.map((s) => `<button class="pill" data-t="${s.time}">${s.time} <span class="n">${s.free_tables} free</span></button>`).join('')}</div>` : '<p class="subhead">Nothing else on this day — try another date or ask the manager.</p>'}${waBtn('Ask the manager on WhatsApp')}`;
      el.querySelectorAll('.pill').forEach((b) => b.addEventListener('click', () => { S.time = b.dataset.t; S.isNow = false; select(null); renderTimes(); refresh(true); }));
      return;
    }
    el.hidden = true;
  }
  const waHref = () => 'https://wa.me/' + String(S.layout?.manager_whatsapp || '971526224746').replace(/[^0-9]/g, '');
  const waBtn = (label = 'WhatsApp the manager') => `<a class="btn whatsapp" href="${waHref()}" target="_blank" rel="noopener">${label}</a>`;

  // ---------- party stepper ----------
  $('partyMinus').addEventListener('click', () => { if (S.party > 1) { S.party--; onPartyChange(); } });
  $('partyPlus').addEventListener('click', () => { if (S.party < 12) { S.party++; onPartyChange(); } });
  function onPartyChange() { $('partyVal').textContent = S.party; $('partyMinus').disabled = S.party <= 1; $('partyPlus').disabled = S.party >= 12; select(null); refresh(true); }

  // ---------- selection & CTA ----------
  function select(code) { S.selected = code; renderFloor(); updateCta(); }
  function ctaLabel() {
    if (S.failed) return ['Status unavailable — booking paused', true];
    if (S.layout && S.layout.bookings_enabled === false) return ['Booking is paused', true];
    if (S.party > S.maxSeats) return ['Message the manager for large parties', true];
    const horizon = S.layout?.settings?.booking_horizon_days ?? 7; const today = localParts(serverNow()).date;
    if (S.date && S.date > addDays(today, horizon)) return [`Booking for ${fmtDate(S.date)} opens on ${fmtDate(addDays(S.date, -horizon))}`, true];
    if (!S.time) return [S.avail?.hours?.is_open === false ? 'Closed on this day — pick another date' : 'No slots left today — pick another date', true];
    if (!S.selected) return ['Select a table on the plan', true];
    const st = S.statuses[S.selected]; if (!st) return ['Select a table on the plan', true];
    if (st.ui_status !== 'free') return [st.max_duration && Number(st.max_duration) < (S.duration || 0) ? `Table ${S.selected}: free for up to ${durLabel(Number(st.max_duration))} — tap for options` : `Table ${S.selected} is ${st.ui_status === 'occupied' ? 'occupied' : st.ui_status === 'blocked' ? 'unavailable' : 'reserved'}`, st.max_duration && Number(st.max_duration) < (S.duration || 0) ? false : true];
    if (st.kept) return ['Please choose a smaller table', true];
    if (!st.fits) return [`Table ${S.selected} seats ${S.tables[S.selected]?.seats_min}–${S.tables[S.selected]?.seats_max}`, true];
    return [`Book Table ${S.selected}`, false];
  }
  function updateCta() { const [label, dis] = ctaLabel(); for (const id of ['cta', 'ctaSide']) { $(id).textContent = label; $(id).disabled = dis; } }
  $('cta').addEventListener('click', () => openTableCard()); $('ctaSide').addEventListener('click', () => openTableCard());
  function onTableTap(code) { select(code); openTableCard(); }

  // ---------- sheet ----------
  const sheet = $('sheet'), scrim = $('scrim');
  function openSheet(head, body, foot) { $('sheetHead').innerHTML = head; $('sheetBody').innerHTML = body; $('sheetFoot').innerHTML = foot; sheet.classList.add('open'); scrim.classList.add('open'); document.body.style.overflow = 'hidden'; const f = sheet.querySelector('input, button.btn'); }
  function closeSheet() { sheet.classList.remove('open'); scrim.classList.remove('open'); document.body.style.overflow = ''; if (S.mode === 'form' || S.mode === 'card') releaseHold(); S.mode = 'browse'; }
  $('sheetClose').addEventListener('click', closeSheet); scrim.addEventListener('click', closeSheet);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && sheet.classList.contains('open')) closeSheet(); });

  function openTableCard(forceFree) {
    const code = S.selected; if (!code) return;
    if (!S.time) { showError('No time selected', S.avail?.hours?.is_open === false ? 'We are closed on this day. Please pick another date.' : 'There are no bookable slots left today. Please pick another date.'); return; } const t = S.tables[code], st = forceFree ? { ui_status: 'free', fits: (S.statuses[code] || {}).fits } : (S.statuses[code] || {});
    S.mode = 'card';
    const zone = (S.layout.zones || []).find((z) => z.id === t.zone_id)?.name || '';
    const badge = `<span class="badge ${st.ui_status || 'free'}">● ${({ free: 'Free', held: 'On hold', reserved: 'Reserved', occupied: 'Occupied', blocked: 'Unavailable' })[st.ui_status] || 'Free'}</span>`;
    const when = S.time === 'now' ? `Now · ${localParts(serverNow()).time}` : `${fmtDate(S.date)} · ${S.time}`;
    const dur = S.duration || S.avail?.slot?.duration_minutes || 90;
    const fits = st.fits !== false, free = st.ui_status === 'free' && t.bookable;
    const maxDur = st.max_duration ? Number(st.max_duration) : null;
    let footer;
    if (S.party > S.maxSeats) footer = `<p class="caption" style="text-align:center">Our largest table seats ${S.maxSeats}.</p>${waBtn('For your party, message the manager')}`;
    else if (st.kept) footer = `<p class="caption" style="text-align:center">We keep Table ${code} for larger parties while a smaller table is free. Please choose one of the free tables.</p><button class="btn neutral" id="sheetBack">Back to the plan</button>`;
    else if (!fits) footer = `<p class="caption" style="text-align:center">Table ${code} seats ${t.seats_min}–${t.seats_max}. Change the number of guests or pick another table.</p><button class="btn neutral" id="sheetBack">Back to the plan</button>`;
    else if (!free && maxDur && maxDur < dur) footer = `<p class="caption" style="text-align:center">Table ${code} is free at this time for up to <b>${durLabel(maxDur)}</b> — the next booking starts right after.</p><button class="btn secondary" id="shortenBtn">Book for ${durLabel(maxDur)} instead</button><button class="btn neutral" id="sheetBack">Choose another table</button>`;
    else if (!free) footer = `<button class="btn neutral" id="sheetBack">Choose another table</button>${waBtn('Or ask the manager')}`;
    else footer = `<div class="turnstile-slot" id="tsSlot"></div><button class="btn primary" id="holdBtn">Book Table ${code}</button>`;
    openSheet(`<div class="head-row"><div><h2 id="sheetTitle">Table ${code}</h2><div class="subhead">${esc(zone)}${zone ? ' · ' : ''}seats ${t.seats_min}–${t.seats_max}</div></div>${badge}</div>`,
      `<dl class="kv"><dt>When</dt><dd>${esc(when)}</dd><dt>Duration</dt><dd>${durLabel(dur)}</dd><dt>Guests</dt><dd>${S.party}</dd></dl>`, footer);
    const back = $('sheetBack'); if (back) back.addEventListener('click', () => { closeSheet(); });
    const sh = $('shortenBtn'); if (sh) sh.addEventListener('click', async () => { S.duration = maxDur; renderDurations(); await refresh(true, true); openTableCard(); });
    if (free && fits) { renderTurnstile(); $('holdBtn').addEventListener('click', doHold); }
  }

  // ---------- Turnstile ----------
  function renderTurnstile() {
    const slot = $('tsSlot'); if (!slot) return; S.ts.token = null;
    const key = S.layout?.turnstile_sitekey; if (!key) { slot.innerHTML = '<span class="caption">Bot check unavailable</span>'; return; }
    const tryRender = () => {
      if (!window.turnstile) { setTimeout(tryRender, 200); return; }
      try { S.ts.widgetId = window.turnstile.render(slot, { sitekey: key, theme: 'auto', appearance: 'interaction-only', callback: (tok) => { S.ts.token = tok; }, 'expired-callback': () => { S.ts.token = null; }, 'error-callback': () => { S.ts.token = null; } }); } catch (e) { /* ignore */ }
    };
    tryRender();
  }
  async function getTurnstileToken() {
    for (let i = 0; i < 40; i++) { if (S.ts.token) return S.ts.token; await new Promise((r) => setTimeout(r, 250)); }
    return S.ts.token;
  }

  // ---------- hold ----------
  async function doHold() {
    const btn = $('holdBtn'); if (!btn || btn.disabled) return; btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> Holding the table…';
    const tok = await getTurnstileToken();
    const starts_at = S.time === 'now' ? null : `${S.date}T${S.time}:00+04:00`;
    const { status, data } = await api('hold', { method: 'POST', body: { table_code: S.selected, starts_at, party_size: S.party, duration_minutes: S.duration, immediate: S.time === 'now', session_id: S.sessionId, turnstile_token: tok || '' } });
    if (window.turnstile && S.ts.widgetId != null) { try { window.turnstile.reset(S.ts.widgetId); } catch {} S.ts.token = null; }
    if (!data.ok) { handleHoldError(status, data); return; }
    syncServer(data.server_now); S.hold = data; S.extendUsed = false; S.mode = 'form'; openForm();
    if (S.statuses[S.selected]) S.statuses[S.selected].ui_status = 'held'; renderFloor(); refresh(true, true);
  }
  function handleHoldError(status, data) {
    const e = data.error || {}; const code = e.code;
    if (code === 'slot_taken') {
      const alts = e.details?.alternatives || [];
      openSheet(`<div class="head-row"><div><h2 id="sheetTitle">Someone just took Table ${esc(S.selected)}</h2><p class="subhead">The plan refreshes every 15 seconds — this one slipped through. Closest alternatives:</p></div></div>`,
        alts.length ? `<div class="list">${alts.map((a, i) => `<div class="item"><span class="tbl-num">${esc(a.table_code)}</span><div class="who"><div class="name">Table ${esc(a.table_code)} · ${esc(fmtTime(a.starts_at))}</div><div class="caption">seats up to ${esc(a.seats_max)}</div></div><button class="btn secondary small" data-alt="${i}">Hold</button></div>`).join('')}</div>` : '<p class="subhead">No alternatives right now — try another time or the manager.</p>',
        `<button class="btn neutral" id="sheetBack">Back to the plan</button>${waBtn()}`);
      $('sheetBack').addEventListener('click', () => { closeSheet(); refresh(true); });
      $('sheetBody').querySelectorAll('[data-alt]').forEach((b) => b.addEventListener('click', () => { const a = alts[+b.dataset.alt]; const lp = localParts(new Date(a.starts_at)); S.date = lp.date; S.time = lp.time; S.isNow = false; S.selected = a.table_code; renderDays(); refresh(true).then(() => openTableCard()); }));
      refresh(true, true); return;
    }
    if (code === 'turnstile_failed') { showError('Bot check failed', 'Please reload the page and try again.'); return; }
    if (code === 'bookings_disabled') { showError('Booking is paused', 'Online booking is temporarily unavailable. Please message the manager.'); return; }
    if (code === 'rate_limited') { showError('Too many attempts', 'Please wait a few minutes before trying again.'); return; }
    if (code === 'hold_exists') { showError('You already hold a table', 'Finish or release the current hold first.'); return; }
    if (status >= 500 || code === 'network' || code === 'upstream_error' || code === 'bookings_unavailable') { showError('Booking temporarily unavailable', 'We could not reach the booking service. Please try again in a minute or message the manager.'); return; }
    showError('Could not hold this table', e.message || 'Please pick another time.');
    refresh(true);
  }
  function showError(title, text) {
    S.mode = 'browse';
    openSheet(`<div class="head-row"><div><h2 id="sheetTitle">${esc(title)}</h2><p class="subhead">${esc(text)}</p></div></div>`, '', `<button class="btn neutral" id="sheetBack">Back to the plan</button>${waBtn()}`);
    $('sheetBack').addEventListener('click', closeSheet);
  }

  // ---------- form with timer ----------
  function openForm() {
    const h = S.hold; const t = S.tables[S.selected];
    openSheet(`<div class="head-row"><div><h2 id="sheetTitle">Your details</h2></div><span class="caption" style="white-space:nowrap">Table ${esc(h.table.code)} · ${esc(fmtTime(h.slot.starts_at))}</span></div>
      <div class="timer" id="timer"><div class="bar"><i id="timerBar"></i></div><span class="t mono subhead" id="timerText" aria-live="off">--:--</span></div>
      <div class="footnote" id="timerHint" aria-live="polite">Table is held for you while you fill in the form</div>`,
      `<form id="bookForm" novalidate>
        <div class="grid2"><div class="field"><label for="fn">First name</label><input id="fn" name="first_name" autocomplete="given-name" required maxlength="80"><span class="hint" hidden></span></div>
        <div class="field"><label for="ln">Last name</label><input id="ln" name="last_name" autocomplete="family-name" required maxlength="80"><span class="hint" hidden></span></div></div>
        <div class="field" style="margin-top:var(--sp-5)"><label for="ph">Mobile</label><input id="ph" name="phone" inputmode="tel" autocomplete="tel" placeholder="050 123 4567" required><span class="hint" id="phHint">UAE numbers can be entered without +971</span></div>
        <div class="field" style="margin-top:var(--sp-5)"><label for="em">Email</label><input id="em" name="email" type="email" inputmode="email" autocomplete="email" required maxlength="254"><span class="hint" id="emHint">For your confirmation and reminder</span></div>
        <div class="field" style="margin-top:var(--sp-5)"><label for="nt">Special request <span style="color:var(--text-3)">(optional)</span></label><input id="nt" name="guest_note" maxlength="500" placeholder="Window seat, birthday…"></div>
        <label class="check" style="margin-top:var(--sp-4)"><input type="checkbox" id="privacy" required><span>I agree to the <a href="/privacy.html" target="_blank" rel="noopener">Privacy Policy</a>. Booking details are used only for this reservation.</span></label>
        <label class="check"><input type="checkbox" id="mkt"><span>Send me occasional news and offers from Cafe Wayfarer</span></label>
        <div id="formError" class="caption" style="color:var(--red)" role="alert"></div>
      </form>`,
      `<button class="btn secondary" id="extendBtn" hidden>Extend hold · +${Math.round((S.layout.settings?.hold_ttl_seconds || 300) / 60)} min</button><button class="btn primary" id="confirmBtn">Confirm booking</button>`);
    S.mode = 'form';
    $('confirmBtn').addEventListener('click', doConfirm);
    $('extendBtn').addEventListener('click', doExtend);
    $('bookForm').addEventListener('submit', (e) => { e.preventDefault(); doConfirm(); });
    setTimeout(() => $('fn').focus(), 350);
    startTimer();
  }
  function startTimer() {
    clearInterval(S.holdTimer);
    const total = (S.layout.settings?.hold_ttl_seconds || 300) * 1000; const warn = (S.layout.settings?.hold_warning_seconds || 60) * 1000;
    const tick = () => {
      if (!S.hold) return; const left = new Date(S.hold.expires_at).getTime() - serverNow().getTime();
      const el = $('timerText'), bar = $('timerBar'), box = $('timer'); if (!el) return;
      const s = Math.max(0, Math.ceil(left / 1000)); el.textContent = `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
      bar.style.width = Math.max(0, Math.min(100, (left / total) * 100)) + '%';
      if (left <= warn) { box.classList.add('warn'); if (!S.extendUsed) { $('extendBtn').hidden = false; $('timerHint').textContent = 'Less than a minute left — you can extend once.'; } }
      if (left <= 0) { clearInterval(S.holdTimer); onExpired(); }
    };
    tick(); S.holdTimer = setInterval(tick, 1000);
  }
  async function doExtend() {
    const b = $('extendBtn'); b.disabled = true;
    const { data } = await api('hold/extend', { method: 'POST', body: { hold_token: S.hold.hold_token } });
    if (data.ok) { syncServer(data.server_now); S.hold.expires_at = data.expires_at; S.extendUsed = true; b.hidden = true; $('timer').classList.remove('warn'); $('timerHint').textContent = 'Hold extended.'; startTimer(); }
    else if (data.error?.code === 'hold_expired') onExpired(); else { b.hidden = true; $('timerHint').textContent = data.error?.message || 'Could not extend.'; }
  }
  function onExpired() {
    const code = S.selected; S.hold = null; S.mode = 'browse'; if (S.statuses[code] && S.statuses[code].ui_status === 'held') { S.statuses[code].ui_status = 'free'; renderFloor(); } refresh(true, true);
    openSheet(`<div class="head-row"><div><h2 id="sheetTitle">Time's up</h2><p class="subhead">We held Table ${esc(code)} for ${Math.round((S.layout.settings?.hold_ttl_seconds || 300) / 60)} minutes. It's back on the plan now — try again and we'll grab it if it's still free.</p></div></div>`, '',
      `<button class="btn primary" id="retryBtn">Try again · Table ${esc(code)}</button><button class="btn neutral" id="sheetBack">Choose another table</button>`);
    $('sheetBack').addEventListener('click', closeSheet);
    $('retryBtn').addEventListener('click', async () => { S.selected = code; S.mode = 'card'; openTableCard(true); refresh(true, true); }); // server decides; the cached plan may still show the old hold
  }
  const readForm = () => ({ hold_token: S.hold?.hold_token, first_name: $('fn').value.trim(), last_name: $('ln').value.trim(), phone: $('ph').value.trim(), email: $('em').value.trim(), guest_note: $('nt').value.trim() || null, marketing_opt_in: $('mkt').checked });
  function validateForm(v) {
    let ok = true; const mark = (id, bad, msg) => { const f = $(id).closest('.field'); f.classList.toggle('error', bad); const h = f.querySelector('.hint'); if (h && bad) { h.textContent = msg; h.hidden = false; } if (bad) ok = false; };
    mark('fn', !v.first_name, 'Please enter your first name'); mark('ln', !v.last_name, 'Please enter your last name');
    mark('ph', v.phone.replace(/[^0-9]/g, '').length < 8, 'Please check the mobile number');
    mark('em', !/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(v.email), 'Please check the email address');
    if (!$('privacy').checked) { $('formError').textContent = 'Please accept the Privacy Policy to continue.'; ok = false; } else $('formError').textContent = '';
    return ok;
  }
  async function doConfirm() {
    const b = $('confirmBtn'); if (b.disabled) return;
    const v = readForm(); if (!validateForm(v)) return;
    b.disabled = true; b.innerHTML = '<span class="spinner"></span> Confirming…';
    const { status, data } = await api('confirm', { method: 'POST', body: v });
    if (data.ok) { clearInterval(S.holdTimer); S.hold = null; S.mode = 'done'; if (S.statuses[S.selected]) S.statuses[S.selected].ui_status = 'reserved'; renderFloor(); showSuccess(data); refresh(true, true); return; }
    b.disabled = false; b.textContent = 'Confirm booking';
    const e = data.error || {};
    if (e.code === 'hold_expired') { onExpired(); return; }
    if (e.code === 'validation_error') { if (e.details?.field === 'phone') { $('ph').closest('.field').classList.add('error'); $('phHint').textContent = e.message; } else if (e.details?.field === 'email') { $('em').closest('.field').classList.add('error'); $('emHint').textContent = e.message; } else $('formError').textContent = e.message; return; }
    if (e.code === 'guest_blocked' || e.code === 'too_many_bookings') { $('formError').innerHTML = `${esc(e.message)} <a href="${waHref()}" target="_blank" rel="noopener">Contact the manager</a>.`; return; }
    $('formError').textContent = e.message || 'Something went wrong. Please try again.';
  }
  function showSuccess(d) {
    const b = d.booking; const status = b.status;
    const ics = () => {
      const s = new Date(b.starts_at), e = new Date(b.ends_at); const f = (x) => x.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
      const txt = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Cafe Wayfarer//Booking//EN', 'BEGIN:VEVENT', `UID:${b.code}@cafewayfarer.com`, `DTSTAMP:${f(new Date())}`, `DTSTART:${f(s)}`, `DTEND:${f(e)}`, `SUMMARY:Cafe Wayfarer — Table ${b.table_code} (${b.code})`, `DESCRIPTION:Reservation ${b.code} for ${b.party_size} guests. Cancel: ${d.cancel_url}`, 'LOCATION:Cafe Wayfarer, DIFC, The Ritz-Carlton, Ground Floor, Dubai', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
      return 'data:text/calendar;charset=utf-8,' + encodeURIComponent(txt);
    };
    openSheet(`<div class="head-row"><div><h2 id="sheetTitle">${status === 'pending_approval' ? 'Request received' : "You're booked"}</h2></div></div>`,
      `<div class="check-anim"><svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="var(--green)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><use href="#ic-check"/></svg></div>
       <div class="caption" style="text-align:center">Booking reference · tap to copy</div>
       <div class="code-box" id="codeBox" title="Tap to copy">${esc(b.code)}</div>
       ${status === 'pending_approval' ? '<div class="banner warn" style="margin:0"><span>Our manager will confirm this reservation shortly — you\'ll get an email.</span></div>' : ''}
       <div class="card"><dl class="kv"><dt>When</dt><dd>${esc(fmtWhen(b.starts_at))} – ${esc(fmtTime(b.ends_at))}</dd><dt>Table</dt><dd>${esc(b.table_name || 'Table ' + b.table_code)}</dd><dt>Guests</dt><dd>${esc(b.party_size)}</dd><dt>Email</dt><dd class="ellip" title="${esc(d.email_sent_to)}">${esc(d.email_sent_to)}</dd></dl></div>
       <p class="footnote" style="text-align:center">Confirmation sent to your email. Please arrive within 15 minutes of your time.</p>`,
      `<a class="btn secondary" download="wayfarer-${esc(b.code)}.ics" href="${ics()}">Add to calendar (.ics)</a>${waBtn('Message the manager on WhatsApp')}<a class="btn neutral" href="${esc(d.cancel_url)}">Cancel this booking</a>`);
    $('codeBox').addEventListener('click', () => { navigator.clipboard?.writeText(b.code); $('codeBox').title = 'Copied'; });
    S.mode = 'done';
    $('sheetClose').onclick = () => { sheet.classList.remove('open'); scrim.classList.remove('open'); document.body.style.overflow = ''; S.mode = 'browse'; select(null); };
  }

  // ---------- release on leave ----------
  function releaseHold() {
    if (!S.hold) return; const tok = S.hold.hold_token; S.hold = null; clearInterval(S.holdTimer);
    const body = JSON.stringify({ hold_token: tok });
    if (navigator.sendBeacon) navigator.sendBeacon('/api/release', new Blob([body], { type: 'application/json' })); else fetch('/api/release', { method: 'POST', body, headers: { 'content-type': 'application/json' }, keepalive: true });
    if (S.selected && S.statuses[S.selected] && S.statuses[S.selected].ui_status === 'held') S.statuses[S.selected].ui_status = 'free';
    setTimeout(() => refresh(true, true), 700);
  }
  window.addEventListener('pagehide', () => { if (S.hold) releaseHold(); });

  // ---------- boot ----------
  (async () => { if (await loadLayout()) refresh(true); })();
  function showEmpty(kind) { const el = $('emptyState'); if (kind === 'down') { el.hidden = false; el.innerHTML = `<h2>Booking temporarily unavailable</h2><p class="subhead">Please message the manager to reserve a table.</p>${waBtn()}`; $('floor').classList.remove('skeleton'); } }
})();
