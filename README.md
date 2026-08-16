# Cafe Wayfarer — table booking (frontend + Cloudflare Pages Functions)

Static guest page + admin (behind Cloudflare Access) + Pages Functions that proxy to Supabase RPC (reads, edge-cached) and n8n webhooks (writes).
No guest data lives in this repository.

## Layout
- `public/` — static site (`index.html`, `app.js`, `app.css`, `floorplan.js`, `cancel.html`, `f.html`, `privacy.html`, `admin/`)
- `functions/api/*` — guest API: `layout` (5 min edge cache), `availability` (10 s edge cache), write proxies to n8n
- `functions/admin/api/*` — admin API: verifies the Cloudflare Access JWT, reads via `booking.staff_rpc`, writes via n8n `wf-admin`
- `wrangler.toml` — Pages config (`pages_build_output_dir = "public"`)

## Deploy
```
npm i -g wrangler
export CLOUDFLARE_API_TOKEN=...   # token with Pages Write
wrangler pages deploy public --project-name wayfarer-book --branch main
```
Environment variables (Pages → Settings → Variables and Secrets, or `wrangler pages secret put`):
`SUPABASE_URL`, `SUPABASE_ANON`, `N8N_BASE`, `BOOKING_SECRET`, `STAFF_READ_TOKEN`, `TURNSTILE_SITEKEY`, `MANAGER_WHATSAPP`, `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD`.
Local dev: copy them into `.dev.vars` (git-ignored) and run `wrangler pages dev public`.

## Custom domain
`book.cafewayfarer.com` → Pages custom domain (CNAME `wayfarer-book.pages.dev`), admin at `/admin/` behind Access.
