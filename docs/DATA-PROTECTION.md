# Data protection (India DPDP Act 2023, GDPR)

This explains the features that help a company meet its obligations. It is not legal advice; the company using the CRM (the data fiduciary / controller) remains responsible for its own compliance.

## What personal data the CRM holds
Names, email addresses, phone numbers, job titles, company details, messages people send through forms, website visit details (landing page, referrer, campaign, IP address, browser), notes and call logs written by the team, emails sent and whether they were opened, meeting bookings, and any custom fields the company adds.

## Features
| Requirement | How the CRM helps |
|---|---|
| Notice & consent | Hosted forms can show an optional or required consent checkbox with your wording and a link to your privacy policy. On your own forms, checkboxes named consent/agree/opt-in are recorded automatically. Each lead/contact shows whether consent was given, when, the exact wording and where. |
| Withdrawal of consent | Every marketing email (sequences, automations) has an unsubscribe link and a `List-Unsubscribe` header. Unsubscribing stops sequences immediately and adds the person to the do-not-contact list. |
| Right to access | On a lead or contact: ⋯ → Export personal data (JSON with all records, activities, emails, bookings about that person). |
| Right to erasure | ⋯ → Erase personal data (admins). Removes names, contact details, messages and notes from every lead/contact with that email, and remembers only a one-way hash so they aren't contacted again. Business totals (deal values) are kept. |
| Purpose & storage limitation | Settings → Privacy & data → delete unconverted leads after N months of inactivity. |
| Security safeguards | See SECURITY.md (encryption of credentials, 2FA, access control, audit log). |
| Accountability | Audit log of exports, erasures, imports, deletions and settings changes. |
| Data portability | Full CSV and JSON export. |

## When you host the CRM for other companies (multi-company mode)
You act as a **data processor** for each customer company. Sign a data-processing agreement covering at least:
1. Subject matter: providing the CRM service; categories of data and data principals as above.
2. You process data only on the customer's documented instructions.
3. Confidentiality of your staff; security measures (SECURITY.md).
4. Sub-processors: your hosting provider and any email provider you configure for the platform; notify customers of changes.
5. Help with data-principal requests (the built-in export/erase tools).
6. Breach notification without undue delay (the DPDP Rules set timelines — check the current rules).
7. Deletion or return of data at the end of the contract (company export + deletion from the console).
8. Location of servers and any cross-border transfer.
9. Audits and information on request.

## Practical tips for customers
- Put your privacy policy URL in Settings → Privacy & data.
- Use consent checkboxes on marketing signup forms.
- Turn on two-step sign-in for everyone.
- Set a retention period for leads that never converted.
- Keep the email footer with your company address (Settings → Privacy & data).
