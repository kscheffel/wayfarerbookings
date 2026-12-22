(() => { // asks first: mail scanners open links, a click must be a person
  const m = document.getElementById('main'), t = new URLSearchParams(location.search).get('t');
  const card = (h, p, b = '') => { m.innerHTML = `<div class="card"><h2>${h}</h2><p class="subhead" style="margin-top:8px">${p}</p></div>${b}`; };
  if (!t) return card('Link is not valid', 'Please use the link from our email.');
  card('Stop receiving our news?', 'You will still get emails about your own bookings.', '<button class="btn primary" id="go">Unsubscribe</button>');
  document.getElementById('go').addEventListener('click', async () => {
    document.getElementById('go').disabled = true; const r = await fetch('/api/unsubscribe?t=' + encodeURIComponent(t), { method: 'POST' }).catch(() => null);
    if (r && r.ok) card('Done', 'We will not send you news any more.'); else card('Could not unsubscribe', 'Please try again, or write to <a href="mailto:service@cafewayfarer.com">service@cafewayfarer.com</a>.');
  });
})();
