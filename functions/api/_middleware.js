// The restaurant site books from its own pages, so only its own addresses may call the public booking API from a browser.
const ALLOWED = new Set(['https://cafewayfarer.com', 'https://www.cafewayfarer.com', 'https://wayfarer-site-git-full-site-scheffel-6404s-projects.vercel.app']);
export async function onRequest({ request, next }) {
  const origin = request.headers.get('origin') || '', ok = ALLOWED.has(origin);
  const cors = ok ? { 'access-control-allow-origin': origin, 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-allow-headers': 'content-type', 'access-control-max-age': '86400' } : {};
  if (request.method === 'OPTIONS') return new Response(null, { status: ok ? 204 : 403, headers: { ...cors, vary: 'Origin' } });
  const r = await next(), out = new Response(r.body, r);
  out.headers.append('vary', 'Origin'); for (const k in cors) out.headers.set(k, cors[k]);
  return out;
}
