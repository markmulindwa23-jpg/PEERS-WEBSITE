# PEERS School Website — backend foundation

This repository now includes the first D1-backed API foundation. It is intentionally separate from the public static website.

## Files
- `src/worker.js`: API routes for health, public published content, admissions enquiries and visit-event collection.
- `migrations/0001_initial.sql`: D1 tables for website content, campuses, gallery, news/events, chatbot FAQs, admissions enquiries and visitor events.
- `wrangler.example.toml`: example Cloudflare Worker + D1 configuration. Copy to `wrangler.toml` and replace the D1 name and ID with the actual database details.

## Deploy preparation
1. Create a Cloudflare D1 database for this website (do not reuse the bursar database).
2. Copy `wrangler.example.toml` to `wrangler.toml`, then fill in the actual D1 database name and ID.
3. Apply migrations: `npx wrangler d1 migrations apply DB --remote`.
4. Deploy the Worker: `npx wrangler deploy`.
5. Verify `/api/health` and `/api/public/content`.

## API
- `GET /api/health`
- `GET /api/public/content` — returns published site settings, campuses, gallery, news/events and FAQs.
- `POST /api/analytics/visit` — records a page-view event. The browser should send a random visit key; do not send names, emails, phone numbers or full IP addresses.
- `POST /api/enquiries` — records an admissions enquiry.

## Important security boundary
This is a backend foundation, not yet a complete production admin system. No admin write routes or login are exposed. Before adding admin editing, implement administrator authentication, secure sessions, role permissions, CSRF/origin protections, rate limits, audit logs and private media upload controls. Do not put passwords, API keys, Cloudflare tokens or private student information in this repository.

The parent portal is not connected yet. It must use a separately authenticated integration with the existing bursar API and enforce student/guardian access on the server.
