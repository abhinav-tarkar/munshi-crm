# Munshi CRM: product notes

Why it exists, what it does and the decisions behind it.

## The problem

- **Leads leak between the website and the sales team.** A signup form emails someone, the email gets buried, and the follow-up happens days later or not at all.
- **Follow-up depends on memory.** Without reminders and automatic emails, the second and third touch rarely happen.
- **Mainstream CRMs charge per user** and take setup work that a ten-person business doesn't have time for.

## What I built

- **Capture every signup.** One script tag copies every form on a website into the CRM, including WordPress, Webflow and Wix forms, with campaign tracking, duplicate merging and lead scoring.
- **Follow up automatically.** Sequences send a welcome email, a reminder and a call task, and stop on their own when the person replies, unsubscribes or becomes a customer.
- **Close the deal.** Drag-and-drop pipeline, quotes customers accept online with their name, and booking pages that turn a meeting request into a lead and a task.
- **Run the team.** Dashboard, forecast, funnel and leaderboard, automations, custom fields, roles, and alerts on Telegram, Slack or email.
- **Keep data safe.** Two-step sign-in, encrypted credentials, an audit log, and India DPDP Act tools: consent records, unsubscribe links, and export or erase a person's data.
- **Run it anywhere.** One company per server, or many companies on one server, each fully isolated. Works on phones and can be installed like an app.

## Product decisions

### Never touch the website's own form

Businesses won't risk breaking their signup flow for a CRM. The capture script only reads a copy of the form when it's submitted, skips login and payment fields, and fails silently, so the website behaves exactly as before.

### Make follow-up stop as well as start

Automatic emails that keep going after someone has replied damage trust. Sequences stop by themselves on a logged call, an unsubscribe or a conversion, and the team can switch that off per sequence.

### Let the customer close the loop

Instead of a PDF that disappears into an inbox, quotes are a link. The salesperson is notified when it's opened and accepted, and the deal is marked won without anyone updating it.

### Free, with no limits

I first designed license keys and paid plans, then removed them. The people who need this most are the smallest teams, and a free tool with no user cap removes the reason not to try it.
