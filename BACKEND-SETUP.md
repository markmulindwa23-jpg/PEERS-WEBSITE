# PEERS Website — Cloudflare Worker + D1

This repository contains the PEERS public website, Admin Studio and a D1-backed API foundation. The Worker is configured to serve the static website and API from one origin, so the Admin Studio can use secure same-origin cookies.

## Configure Cloudflare
1. Create a **new, separate D1 database** for PEERS website content. Do not reuse the bursar database.
2. Copy `wrangler.example.toml` to `wrangler.toml`; fill in the real PEERS D1 database name and ID. Keep the Worker name `peers-website` if you intend to update the existing `peers-website.markmulindwa23.workers.dev` service. Confirm the existing Cloudflare service and deployment method before replacing it.
3. Install Wrangler locally: `npm install --save-dev wrangler`.
4. Apply both migrations: `npx wrangler d1 migrations apply DB --remote`.
5. Set administrator secrets. Generate a hash locally with `node scripts/hash-admin-password.mjs "YOUR-LONG-UNIQUE-PASSWORD"`; copy the output, then run `npx wrangler secret put ADMIN_PASSWORD_HASH` and paste the hash. Run `npx wrangler secret put ADMIN_EMAIL` and enter the admin email. Never commit either value.
6. Deploy: `npx wrangler deploy`.
7. Verify `https://YOUR-WORKER/api/health`, then open `/admin.html` and sign in.

## API
- `GET /api/health`
- `POST /api/admin/login`, `GET /api/admin/session`, `POST /api/admin/logout`
- `GET/PUT /api/admin/content`
- `GET/POST/PUT/DELETE /api/admin/campuses`, `gallery`, `news`, `faqs`
- `GET /api/admin/enquiries`, `PATCH /api/admin/enquiries/:id`
- `GET /api/admin/analytics`
- `GET /api/public/content`
- `POST /api/analytics/visit`
- `POST /api/enquiries`

## Security notes
Admin passwords are verified with PBKDF2-HMAC-SHA256; sessions use random HttpOnly, Secure, SameSite=Strict cookies and hashed session tokens in D1. Login attempts are throttled by email. Admin changes are written to an audit table. Never put secrets in source control.

The admin login and homepage text editor call the API. Other Admin Studio modules are not all wired to server persistence yet. Gallery publishing requires an explicit consent confirmation. Before broad production use, add per-admin accounts/roles, IP/device-aware throttling, CSRF token protection, content sanitization, media storage with file scanning, retention controls and tested backups.

Visitor analytics stores random browser visit keys, page paths, referrer host and Cloudflare country code; it does not intentionally store full IP addresses. Add consent/privacy notices appropriate to the school's policies.

The parent portal is not implemented. It must be a separate authenticated service and verify guardian-to-student permissions on the server before reading bursar records. Never expose financial records through public content routes.
