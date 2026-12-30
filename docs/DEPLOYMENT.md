# Deployment

The CRM is a single Node.js process with an SQLite database file. Anything that can run Node.js 22.5+ with a persistent disk can host it.

## Linux server (recommended)

Works on Oracle Cloud Always Free (Arm), any VPS, or an office machine.

```bash
# 1. Install Node.js 22 LTS (https://nodejs.org or your distribution's NodeSource packages)
sudo useradd --system --create-home --home-dir /opt/munshi-crm munshi
sudo -u munshi cp -r munshi-crm/* /opt/munshi-crm/
cd /opt/munshi-crm && sudo -u munshi cp .env.example .env    # edit PUBLIC_URL, CRM_MODE

# 2. Run as a service
sudo cp deploy/munshi-crm.service /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now munshi-crm
sudo systemctl status munshi-crm          # logs: journalctl -u munshi-crm -f

# 3. Free automatic HTTPS with Caddy (https://caddyserver.com)
sudo cp deploy/Caddyfile /etc/caddy/Caddyfile   # change the domain
sudo systemctl reload caddy
```

Point your domain's DNS (A record) at the server first. Set `TRUST_PROXY=1` in `.env` when running behind Caddy or Nginx.

## Docker

```bash
cp .env.example .env     # edit PUBLIC_URL
docker compose --env-file .env -f deploy/docker-compose.yml up -d
```

The port is published on `127.0.0.1` only, so use Caddy or Cloudflare Tunnel on the same machine for HTTPS. On a trusted office network you can set `CRM_BIND=0.0.0.0` in `.env`.

The database, encryption key and backups live in the `crm-data` volume.

## Office machine + Cloudflare Tunnel

Run `npm start` on a machine that stays on, then use a free Cloudflare Tunnel (`cloudflared`) to publish it on your domain with HTTPS, without opening router ports. Set `TRUST_PROXY=1`.

## Things to avoid

- Free "web service" platforms with throw-away disks: the database would be wiped on each deploy unless you attach a persistent volume.
- Running several copies of the server on the same database file at the same time. Use one process per database.

## Backups

- Automatic: every night to `DATA_DIR/backups/crm-YYYY-MM-DD.sqlite` (kept 14 days; change under Platform settings).
- On demand: Settings → Privacy & data → "Download full database backup" (platform owner).
- **Also back up `DATA_DIR/.app-secret`** (or set `APP_SECRET`). It encrypts stored passwords and API keys; without it, saved email passwords must be re-entered after a restore.
- Copy backups off the server (e.g. `rclone` to Google Drive, or a nightly `scp`).

Restore: stop the service, copy a backup over `data/crm.sqlite`, delete `crm.sqlite-wal` and `crm.sqlite-shm` if present, start the service.

## Upgrading

Stop the service, replace the code (keep `data/` and `.env`), start the service. Database changes are applied automatically at start-up. Take a backup first.

## Health and monitoring

- `GET /healthz` returns `{ ok: true }` — use it with a free uptime monitor.
- Errors are written to the service log.

## Performance notes

SQLite with write-ahead logging handles many readers and fast single writes. A 1–2 CPU server serves dozens of small teams. For very large SaaS deployments, run several installations behind different subdomains (each with its own database).
