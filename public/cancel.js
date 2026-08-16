(async () => {
  const $ = document.getElementById('main'); const esc = s => String(s ?? '').replace(/[&<>"]/g, m => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[m]));
  const t = new URLSearchParams(location.search).get('t');
  const fmt = iso => new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Dubai',weekday:'short',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(iso));
  if (!t) { $.innerHTML = '<div class="card"><h2>Link is not valid</h2><p class="subhead">Please use the cancel link from your confirmation email.</p></div>'; return; }
  const r = await fetch('/api/cancel?t=' + encodeURIComponent(t)); const d = await r.json().catch(() => ({}));
  if (!d.ok) { $.innerHTML = '<div class="card"><h2>Booking not found</h2><p class="subhead">This link may have been used already. If you need help, message the manager.</p></div>'; return; }
  const b = d.booking;
  if (b.status === 'cancelled') { $.innerHTML = `<div class="card"><h2>Already cancelled</h2><p class="subhead">Booking ${esc(b.code)} is cancelled. <a href="/">Book again</a></p></div>`; return; }
  if (!b.cancellable) { $.innerHTML = `<div class="card"><h2>Cannot cancel online</h2><p class="subhead">Booking ${esc(b.code)} (${esc(b.status)}) can no longer be cancelled here. Please contact the manager.</p></div>`; return; }
  $.innerHTML = `<div class="card"><h2>Cancel ${esc(b.code)}?</h2><dl class="kv" style="margin-top:12px"><dt>When</dt><dd>${esc(fmt(b.starts_at))}</dd><dt>Table</dt><dd>Table ${esc(b.table_code)}</dd><dt>Guests</dt><dd>${esc(b.party_size)}</dd></dl></div>
    <button class="btn danger" id="go">Yes, cancel this booking</button><a class="btn neutral" href="/">Keep it</a>`;
  document.getElementById('go').addEventListener('click', async () => {
    const btn = document.getElementById('go'); btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> Cancelling…';
    const r2 = await fetch('/api/cancel', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ t }) }); const d2 = await r2.json().catch(() => ({}));
    $.innerHTML = d2.ok ? `<div class="card"><h2>Cancelled</h2><p class="subhead">Booking ${esc(b.code)} is cancelled — we've emailed you a confirmation. Hope to see you another time.</p></div><a class="btn primary" href="/">Book again</a>`
                        : `<div class="card"><h2>Could not cancel</h2><p class="subhead">${esc(d2.error?.message || 'Please contact the manager.')}</p></div>`;
  });
})();
