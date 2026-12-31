# Munshi CRM

[![Watch the demo](https://img.shields.io/badge/Watch_the_demo-6_min-a8b08c?style=flat-square&logo=youtube&logoColor=black)](https://abhinav-tarkar.github.io/products/munshi-crm/) ![Node.js 22.5+](https://img.shields.io/badge/Node.js-22.5+-5b7a5f?style=flat-square&logo=nodedotjs&logoColor=white) ![Zero dependencies](https://img.shields.io/badge/npm_dependencies-0-success?style=flat-square) ![Tests: 30 passing](https://img.shields.io/badge/tests-30_passing-success?style=flat-square) [![License: MIT](https://img.shields.io/badge/license-MIT-blue?style=flat-square)](LICENSE)

**A free, open-source sales CRM that turns every signup on your website into a lead, then helps your team follow up and close the deal.**

*Munshi* is the old word for the trusted clerk who kept a business's books in order. This one keeps your sales in order: every lead captured, every follow-up remembered, every deal tracked.

- **Free for everyone, forever.** MIT licence. No plans, no trials, no limits on users, companies or records.
- **Zero dependencies.** Runs on Node.js alone, with nothing to install from npm, and uses no paid services.
- **Built for Indian businesses** (₹ and lakh/crore formatting, GST-style quotes, WhatsApp logging, DPDP Act tools), and works anywhere.

[Watch the 6-minute demo](https://abhinav-tarkar.github.io/products/munshi-crm/) · [Features](docs/FEATURES.md) · [Deploy it](docs/DEPLOYMENT.md)

![Munshi CRM dashboard](docs/screenshots/dashboard.webp)

---

## What it does

**Capture leads from any website**
- One script tag captures every signup, contact and demo form: WordPress (Contact Form 7, Elementor, Gravity Forms), Webflow, Wix, HubSpot-style and hand-written forms. Fields are recognised by name, label, placeholder or autocomplete. Login forms are skipped; passwords and card numbers are never sent.
- Plain HTML form endpoint, server-to-server API, a hosted lead form, and a meeting **booking page**.
- UTM and campaign tracking, duplicate merging, spam honeypot, allowed-websites list, round-robin assignment, instant auto-reply and 0–100 lead scoring.

**Sell**
- Convert a lead into a contact, company and deal in one click. Drag-and-drop pipeline, won and lost reasons, warnings for deals that go quiet.
- One timeline for calls, meetings, WhatsApp, notes and emails, with **email open and click tracking**.
- **Follow-up sequences** that stop on their own when someone replies, unsubscribes or becomes a customer.
- **Quotes customers accept online**: share a link, see when it's opened, the customer types their name to accept, and the deal is marked won.

**Run the team**
- Dashboard, revenue forecast, lead funnel, leaderboard, lost-deal reasons, source and campaign reports.
- **Custom fields** for leads, contacts, companies and deals, used everywhere: forms, lists, filters, CSV, website capture and the API.
- Automations (when, if, then), webhooks for Slack, Discord, Google Sheets, Zapier, Make and n8n, and Telegram alerts.
- Roles (admin, manager, sales rep), your own logo and colours, dark mode, and installable on phones.

**Security and privacy**
- Two-step sign-in with any authenticator app, invitations, password reset, account lockout, personal API tokens.
- Passwords hashed with scrypt; stored credentials encrypted (AES-256-GCM); CSRF protection; strict Content-Security-Policy; audit log.
- India DPDP Act and GDPR tools: consent records, unsubscribe links, do-not-contact list, export or erase a person's data, automatic data retention.
- Host many companies on one server; each company's data is isolated, and automated tests check it.

| Leads | Lead details |
|---|---|
| ![Leads list](docs/screenshots/leads.webp) | ![Lead details](docs/screenshots/lead.webp) |
| **Pipeline** | **Quote your customer accepts online** |
| ![Pipeline](docs/screenshots/pipeline.webp) | ![Online quote](docs/screenshots/quote.webp) |

---

## Quick start

You need **Node.js 22.5 or newer**. Nothing else.

```bash
git clone https://github.com/abhinav-tarkar/munshi-crm.git
cd munshi-crm
npm start                          # one company → http://localhost:3000
```

Open it in your browser and create the owner account. Then:

```bash
npm run seed                       # optional: demo data; prints a random password to sign in with
CRM_MODE=saas npm start            # optional: host many companies, each signs up on its own
npm test                           # 30 automated tests
```

Or with Docker: `cp .env.example .env && docker compose --env-file .env -f deploy/docker-compose.yml up -d`, then open http://localhost:3000. The port is private to that machine; to share it, put Caddy or Cloudflare Tunnel in front, or change `CRM_BIND` in `.env`.

## Connect your website

In the CRM, go to **Settings → Website forms → Add form → Connect to website**, and paste the snippet before `</body>` on your site:

```html
<script src="https://crm.yourcompany.com/embed/crm-capture.js"
        data-crm="https://crm.yourcompany.com" data-key="pk_xxxxxxxx" data-forms="auto" async></script>
```

Your forms keep working exactly as before; a copy of each signup arrives in the CRM as a lead. Other options: a plain HTML form action, the server API (`POST /api/v1/leads`), a hosted form link, or the booking page. To troubleshoot, add `data-debug` to the script tag and watch the browser console.

## Free services it works with

| Need | Free option |
|---|---|
| Server and database | Node.js built-in modules and SQLite |
| Email | SMTP (Gmail, Zoho or Outlook app password), Brevo or Resend free plans |
| Alerts | Telegram bots, Slack and Discord webhooks |
| Calendar | Google Calendar links and standard .ics files, no API keys |
| PDFs | The browser's "Save as PDF" on quotes |
| Hosting | Your own machine with Cloudflare Tunnel, or a free cloud VM |

Free plans change, so check each provider's current limits.

## Settings

| Variable | Purpose |
|---|---|
| `CRM_MODE` | `single` (default, one company) or `saas` (many companies on one server) |
| `PUBLIC_URL` | Your https address, needed for email tracking, unsubscribe, quote and booking links |
| `PORT`, `HOST` | Where to listen (default 3000, 0.0.0.0) |
| `DATA_DIR` | Database, encryption key and backups (default `./data`) |
| `APP_SECRET` | Optional fixed encryption key, at least 32 random characters; otherwise one is generated in `DATA_DIR/.app-secret`. Back it up with the database. |
| `TRUST_PROXY` | `1` behind Caddy, Nginx or Cloudflare |
| `BACKUPS` | `off` to turn off nightly backups |

Upgrading from an earlier version: replace the code and start it. The database upgrades itself on first start.

## Documentation

- [Admin guide](docs/ADMIN-GUIDE.md): setting up and running the CRM for a company
- [Deployment](docs/DEPLOYMENT.md): hosting, HTTPS, backups and upgrades
- [Security](docs/SECURITY.md): how accounts and data are protected
- [Data protection](docs/DATA-PROTECTION.md): DPDP Act and GDPR features
- [Features](docs/FEATURES.md): the full feature list
- [Product notes](docs/PRODUCT-NOTES.md): the problem, and the decisions behind the product
- `/api/docs` in any running installation: the API reference

## Project layout

```
server.js                    HTTP server, routing, background jobs (reminders, sequences, retention, backups)
src/db.js                    Schema, automatic migrations, per-company settings
src/context.js               Request-scoped company context
src/auth.js, src/secret.js   Passwords, sessions, two-step sign-in, tokens, encryption at rest
src/entities.js              Record rules and cross-company link checks
src/routes/                  auth, crud, admin, platform, docs
src/routes/sales/            leads, timeline, email, pipeline, quotes, sequences, notifications, search, reports
src/routes/public/           lead form, submissions, quotes, booking, unsubscribe, tracking
src/services/                leads (capture, scoring), events (automations, webhooks), email, sequences, custom fields, notifications
public/                      Web app (plain JavaScript, no build step), embed script, booking page, phone app files
scripts/seed.js              Demo data
test/                        Automated tests (company isolation, features, core)
```

## Contributing

Issues and pull requests are welcome; see [CONTRIBUTING.md](CONTRIBUTING.md). Please run `npm test` before opening a pull request, and keep the project free of runtime dependencies.

## Support the project

It is free, with no paid plan. If it helps you, star the repository, report a problem or tell someone who could use it.

## Licence

[MIT](LICENSE). Free to use, change and share, for any number of users and companies, including commercial use.

Built by [Abhinav Kumar Tarkar](https://abhinav-tarkar.github.io/).
