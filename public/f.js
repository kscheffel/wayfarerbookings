(async () => {
  const $ = document.getElementById('main'); const esc = s => String(s ?? '').replace(/[&<>"]/g, m => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[m]));
  const q = new URLSearchParams(location.search); const t = q.get('t') || location.pathname.split('/f/')[1]; let r = q.get('r');
  if (!t) { $.innerHTML = '<div class="card"><h2>Link is not valid</h2></div>'; return; }
  const stars = sel => `<div class="pills-wrap" role="radiogroup" aria-label="Rating">${[1,2,3,4,5].map(i => `<button class="pill" data-r="${i}" aria-pressed="${String(i)===String(sel)}" style="width:52px;justify-content:center;font-size:var(--fs-title)">${i}</button>`).join('')}</div><p class="caption" style="text-align:center">1 = poor · 5 = excellent</p>`;
  const render = (state) => {
    $.innerHTML = `<div class="card">${state.rating ? `<h2>Thank you${state.rating >= 4 ? '!' : ' for telling us'}</h2><p class="subhead">${state.rating >= 4 ? 'We\'re glad you enjoyed it. If you have a moment, a review on Google Maps means a lot to a small team.' : state.rating === 3 ? 'We\'ll take it on board — the manager has been notified.' : 'We\'re sorry it wasn\'t right. The owner has been notified personally and may reach out.'}</p>` : '<h2>Rate your visit</h2>'}
      <div style="margin-top:12px">${stars(state.rating)}</div></div>
      <div class="card"><h2 style="font-size:var(--fs-title)">Anything to add?</h2>
        <div class="field" style="margin-top:12px"><label for="dish">Which dish or drink would you add to our menu?</label><input id="dish" maxlength="200" value="${esc(state.dish||'')}"></div>
        <div class="field" style="margin-top:12px"><label for="cmt">Comment (optional)</label><textarea id="cmt" maxlength="2000">${esc(state.comment||'')}</textarea></div>
        <button class="btn primary" id="send" style="margin-top:12px">Send</button><div class="caption" id="msg" style="margin-top:8px"></div></div>`;
    $.querySelectorAll('[data-r]').forEach(b => b.addEventListener('click', () => submit({ rating: +b.dataset.r })));
    document.getElementById('send').addEventListener('click', () => submit({ rating: state.rating, dish_suggestion: document.getElementById('dish').value, comment: document.getElementById('cmt').value }, true));
  };
  const state = { rating: null };
  async function submit(p, final) {
    const res = await fetch('/api/feedback', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: t, ...p }) }); const d = await res.json().catch(() => ({}));
    if (!d.ok) { $.innerHTML = `<div class="card"><h2>Link is not valid</h2><p class="subhead">${esc(d.error?.message||'')}</p></div>`; return; }
    Object.assign(state, p, { rating: d.rating || state.rating }); render(state);
    if (final) { document.getElementById('msg').textContent = 'Thank you — sent.'; }
  }
  if (r) await submit({ rating: +r }); else render(state);
})();
