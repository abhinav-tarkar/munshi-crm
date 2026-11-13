# Changelog

## 3.0.0 — November 2026: Munshi CRM, open source

- Renamed to **Munshi CRM** and released as open source under the MIT licence.
- Free for everyone: removed licence keys, plans, trials and every user or record limit.
- Multi-company mode stays, for anyone who wants to host many companies on one server.

## 2.0.0 — November 2026

**Two ways to run it**
- Multi-company mode: company sign-up, suspend/delete companies, platform console, platform email.
- Single-company mode for one business on its own server.
- White-label branding: logo, brand colour, product name.

**New features**
- Custom fields for leads, contacts, companies and deals (11 field types) across forms, lists, filters, CSV, website capture, automations, templates and the API.
- Email sequences with automatic stop rules.
- Email open and click tracking; unsubscribe links and `List-Unsubscribe` header; multipart HTML emails.
- Online quote acceptance with view tracking, customer name capture and automatic deal win.
- Meeting booking pages with availability, buffers, notice, confirmation emails, .ics and Google Calendar links, cancellation.
- In-app notifications; dark mode; installable app (PWA); API docs and OpenAPI spec; personal API tokens.

**Security & privacy**
- Two-step sign-in (TOTP + recovery codes, can be required company-wide), invitations, password reset, account lockout, session management, stronger password rules.
- Credentials encrypted at rest; audit log with IP; HSTS; webhook private-address blocking.
- DPDP/GDPR tools: consent records, export/erase personal data, do-not-contact list, data retention.
- Strict per-company data isolation with automated tests.

**Operations**
- Nightly backups with retention; company data export (JSON); automatic database upgrade from 1.x.
- 26 automated tests.

## 1.0.0
- Leads, contacts, companies, pipeline, tasks, quotes, reports, automations, webhooks, website lead capture.
