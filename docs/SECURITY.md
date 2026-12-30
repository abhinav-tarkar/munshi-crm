# Security overview

For IT teams and anyone reviewing Munshi CRM before they run it.

## Architecture
- Single Node.js process using only Node's built-in modules — no third-party runtime packages, so no dependency supply-chain risk.
- Data in an SQLite database on the server's disk. In multi-company mode every business record carries a company ID; every query, update and delete is restricted to the signed-in user's company, and links to another company's records are refused. Automated tests attempt cross-company reads, edits, deletes and links on every resource.

## Authentication
- Passwords hashed with scrypt (N=16384, r=8, p=1) and a per-user salt. Minimum 10 characters; common passwords and passwords containing the email name are rejected.
- Two-step sign-in (TOTP, RFC 6238) with one-time recovery codes; can be required for the whole company. Codes cannot be replayed.
- Account lockout after 8 failed attempts (15 minutes); per-network rate limits on sign-in, sign-up, password reset and public forms.
- Sessions: random 256-bit tokens, stored hashed; HttpOnly, SameSite=Lax cookies (Secure over HTTPS); 14-day expiry; users can see and revoke their sessions; changing a password signs out other devices.
- Invitations and password resets use single-use, expiring tokens (stored hashed).
- Personal API tokens (`crm_…`) are stored hashed, shown once, and can be revoked.

## Authorisation
- Roles: sales rep, manager, admin; optional "reps see only their own records". A separate platform-owner flag controls backups and the companies console.

## Data protection
- Stored credentials (email passwords, API keys, Telegram tokens, 2FA secrets) are encrypted with AES-256-GCM using a server key (`APP_SECRET` or `data/.app-secret`). There is no built-in key: a short, empty or placeholder one stops the CRM at start-up.
- Email unsubscribe and click-tracking links are HMAC-signed; quote and booking links use unguessable tokens.
- Webhooks can be HMAC-signed; webhook targets on private network addresses are refused.
- Erasure removes personal data and keeps only a one-way hash of the email on the do-not-contact list.

## Web security
- CSRF: cookie-authenticated writes require a custom header that browsers cannot send cross-site.
- Content-Security-Policy on the app (`script-src 'self'`, no inline scripts), `X-Frame-Options: DENY`, `nosniff`, strict referrer policy, HSTS over HTTPS.
- All user content is escaped on output; uploaded logos are restricted to image types and SVGs with scripts are rejected.
- Public form endpoints check allowed websites, use a honeypot field, and never store password, card or OTP fields.
- Spreadsheet exports neutralise formula injection.

## Operations
- Audit log of sign-ins, failed sign-ins, exports, imports, deletions, setting changes, privacy requests and admin actions, with IP addresses.
- Nightly database backups; data export (CSV, JSON) for every customer.
- Recommended: serve only over HTTPS (Caddy or Cloudflare), keep the OS and Node.js updated, restrict SSH, store backups off-server.

## Reporting a vulnerability
[Your security contact email]. Please include steps to reproduce.
