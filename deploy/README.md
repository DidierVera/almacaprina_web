# Putting Alma Caprina on its own server

Everything runs on one VPS: the site (`yourdomain.com`), the API (`api.yourdomain.com`), PostgreSQL and the uploaded files.

## 0. What you need
- A VPS with **Ubuntu 24.04** (1 vCPU / 4 GB RAM is plenty).
- A domain. In its DNS add three **A records** pointing to the server's IP: `@`, `www`, `api`.

## 1. Install (once)
From your computer: `ssh root@SERVER_IP`. Then on the server:

```bash
apt-get update && apt-get install -y git
git clone https://github.com/DidierVera/almacaprina_web.git /opt/almacaprina
cd /opt/almacaprina
bash deploy/setup-server.sh yourdomain.com your@email.com
```

## 2. Telegram values
`nano /etc/almacaprina.env`, fill `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `TELEGRAM_WEBHOOK_SECRET`, save, then:

```bash
systemctl restart almacaprina-api
```

## 3. Bring the real data (on the day of the change)
On your computer, take a fresh backup of Supabase and copy it to the server:

```powershell
$env:SUPABASE_SECRET_KEY='...'; node scripts/backup.mjs
scp -r backups root@SERVER_IP:/root/backups
```

On the server (this REPLACES the server's products, settings and orders):

```bash
cp -r /root/backups /var/lib/almacaprina/import && chown -R almacaprina: /var/lib/almacaprina/import
cd /opt/almacaprina/server
sudo -u almacaprina node --env-file=/etc/almacaprina.env db/import-backup.mjs /var/lib/almacaprina/import/YYYY-MM-DD
rm -rf /var/lib/almacaprina/import /root/backups
```

## 4. Your admin user

```bash
cd /opt/almacaprina/server
sudo -u almacaprina node --env-file=/etc/almacaprina.env db/create-admin.mjs your@email.com
```

## 5. Telegram buttons
Only now (a bot has a single webhook: this takes it away from Supabase). On your computer:

```powershell
$env:TELEGRAM_BOT_TOKEN='...'; $env:TELEGRAM_WEBHOOK_SECRET='...'; $env:TELEGRAM_WEBHOOK_URL='https://api.yourdomain.com/api/telegram/webhook'; node scripts/set-telegram-webhook.mjs
```

Extra phones (up to two) are then linked from the panel: **Ajustes → Teléfonos que reciben los pedidos**.

## 6. Check
- `https://api.yourdomain.com/api/health` answers `{"ok":true}`.
- Place a test order with a transfer proof; the Telegram message and its buttons work.
- Sign in at `https://yourdomain.com/admin/`.

## Every new version

```bash
bash /opt/almacaprina/deploy/publish.sh
```

## Backups
Made every night in `/var/backups/almacaprina` (14 kept). Copy them off the server regularly, from your computer:

```powershell
scp -r root@SERVER_IP:/var/backups/almacaprina C:\almacaprina-server-backups
```

Restore a database dump (replaces the current data):

```bash
systemctl stop almacaprina-api
sudo -u postgres pg_restore --clean --if-exists -d almacaprina < /var/backups/almacaprina/db_DATE.dump
tar -xzf /var/backups/almacaprina/files_DATE.tar.gz -C /var/lib/almacaprina/files
systemctl start almacaprina-api
```

## When something fails
- API log: `journalctl -u almacaprina-api -n 100 --no-pager`
- Web server log: `tail -n 50 /var/log/nginx/error.log`
- Keep the system updated: `apt-get update && apt-get upgrade` (security updates install themselves).
