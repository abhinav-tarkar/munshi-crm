# Admin guide

For the person setting up the CRM in a company. Everything below is in **Settings** unless stated otherwise.

## First steps (30 minutes)
1. **Company & branding** — company name, currency, time zone, logo and brand colour. These appear on quotes, booking pages, lead forms and emails.
2. **Email** — choose how emails are sent:
   - *SMTP*: your Gmail or Google Workspace (create an App Password in Google Account → Security), Zoho Mail, Outlook. Gmail: server `smtp.gmail.com`, port 465.
   - *Brevo* or *Resend*: create a free account, verify your domain, paste the API key. Best for sending from your own domain at volume.
   - Click **Send test email to me**.
3. **Team** — invite your people. Each gets a link to set their own password. Roles: *Sales rep* (works leads & deals), *Manager* (also imports/exports, deletes, templates, sequences, automations, website forms), *Admin* (also team, security, branding, privacy, plan).
4. **Security** — turn on two-step sign-in for yourself, then tick *Require two-step sign-in for everyone*.
5. **Website forms** — add a form and click **Connect to website** for the snippet. Submit a test signup and check **Leads**.

## Daily use
- **Home** shows new leads, leads waiting for first contact, pipeline, wins and today's tasks.
- **Leads**: work new leads; log calls/WhatsApp/meetings from the timeline; set status; **Convert to deal** when qualified (creates contact, company and deal).
- **Pipeline**: drag deals between stages; drop on *won* or *lost* at the bottom.
- **Tasks**: your to-dos and reminders. Reminders arrive in the bell, by email and (optionally) Telegram.
- **Quotes**: build from products, then **Customer link** or **Email to customer**. You're notified when they open and when they accept online.
- Press `/` anywhere to search.

## Custom fields
Settings → Custom fields. Add fields to leads, contacts, companies or deals: short/long text, number, amount, date, dropdown, multiple choice, yes/no, email, phone, web link. Options: required, show as list column. A website form field with the same name or label fills the custom field automatically. Use them in automations ("Budget is Over ₹20 lakh"), list filters, CSV and email templates (`{{field_key}}`).

## Sequences (automatic follow-up)
Sequences menu → New sequence. Add steps: *wait N days → send email template* or *→ remind the owner*. Add people from a lead/contact (Add to sequence), from the Leads list (select → Add to sequence), or automatically with an automation. A person leaves the sequence when they unsubscribe, are converted or disqualified, or when someone logs a call, meeting or WhatsApp with them (switch this off per sequence if you prefer).

## Automations
Settings → Automations: *When* something happens (new lead, deal won, quote accepted, meeting booked…), *if* conditions match, *then* create a task, send an email, add to a sequence, assign an owner, tag, change a field, or alert the owner.

## Booking pages
Each person: Settings → Booking page. Choose days, hours, meeting length, buffer and notice. Share the link or embed it on the website. Bookings create/update the lead, add a meeting task, and email a confirmation with a calendar invite.

## Alerts & webhooks
Telegram alerts for new leads, wins, accepted quotes and bookings. Webhooks to Slack, Discord, Google Sheets (Apps Script), Zapier, Make or n8n.

## Privacy & data
- Privacy policy link, lead retention period, email tracking on/off, email footer.
- From a lead or contact (⋯ menu): export or erase a person's data.
- Import/export CSV; export everything as JSON; activity log.

## Troubleshooting
| Problem | Fix |
|---|---|
| Website leads don't arrive | Add `data-debug` to the script tag and check the browser console; list both `example.com` and `www.example.com` under Allowed websites; the CRM must be on https if the website is. |
| Emails show "logged only" | Email isn't set up — Settings → Email. |
| Email tracking or quote links don't work | `PUBLIC_URL` must be set to the CRM's public https address. |
| Someone lost their phone | Team → Edit → Reset two-step sign-in. |
| Someone forgot their password | They use "Forgot password?" (needs email set up), or Team → Edit → Send a password reset link. |
