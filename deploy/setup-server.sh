#!/usr/bin/env bash
# First-time installation on a fresh Ubuntu 24.04 VPS. Run as root, once (safe to run again):
#   bash deploy/setup-server.sh yourdomain.com your@email.com
# Before running it, point these DNS "A" records to the server's IP: @, www and api.
set -euo pipefail

DOMAIN="${1:-}"
EMAIL="${2:-}"
if [[ $EUID -ne 0 ]]; then echo "Run this as root." >&2; exit 1; fi
if [[ ! $DOMAIN =~ ^[a-z0-9.-]+\.[a-z]{2,}$ || -z $EMAIL ]]; then
  echo "Usage: bash deploy/setup-server.sh yourdomain.com your@email.com" >&2; exit 1
fi

APP_DIR=/opt/almacaprina
WEB_DIR=/var/www/almacaprina
FILES_DIR=/var/lib/almacaprina/files
BACKUP_DIR=/var/backups/almacaprina
ENV_FILE=/etc/almacaprina.env
REPO=https://github.com/DidierVera/almacaprina_web.git

echo "== Packages"
export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y ca-certificates curl gnupg git rsync nginx postgresql certbot python3-certbot-nginx ufw unattended-upgrades

# Node.js 22 LTS from NodeSource's signed apt repository (Ubuntu's own package is too old)
if ! command -v node >/dev/null || [[ $(node -p 'process.versions.node.split(".")[0]') -lt 22 ]]; then
  install -d -m 755 /etc/apt/keyrings
  curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key | gpg --dearmor --yes -o /etc/apt/keyrings/nodesource.gpg
  echo "deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_22.x nodistro main" > /etc/apt/sources.list.d/nodesource.list
  apt-get update
  apt-get install -y nodejs
fi

echo "== User, folders and code"
id almacaprina &>/dev/null || useradd --system --home /var/lib/almacaprina --shell /usr/sbin/nologin almacaprina
install -d -m 750 -o almacaprina -g almacaprina /var/lib/almacaprina "$FILES_DIR"
install -d -m 700 "$BACKUP_DIR"
install -d -m 755 "$WEB_DIR"
[[ -d $APP_DIR/.git ]] || git clone "$REPO" "$APP_DIR"

echo "== Database and settings"
if [[ ! -f $ENV_FILE ]]; then
  DB_PASSWORD=$(openssl rand -hex 24)
  sudo -u postgres psql -v ON_ERROR_STOP=1 <<SQL
do \$\$ begin
  if not exists (select 1 from pg_roles where rolname = 'almacaprina') then create role almacaprina login; end if;
end \$\$;
alter role almacaprina password '$DB_PASSWORD';
SQL
  sudo -u postgres psql -tAc "select 1 from pg_database where datname = 'almacaprina'" | grep -q 1 \
    || sudo -u postgres createdb -O almacaprina almacaprina
  umask 027
  cat > "$ENV_FILE" <<ENV
DATABASE_URL=postgres://almacaprina:$DB_PASSWORD@127.0.0.1:5432/almacaprina
JWT_SECRET=$(openssl rand -hex 48)
HOST=127.0.0.1
PORT=3000
TRUST_PROXY=1
FILES_DIR=$FILES_DIR
PUBLIC_URL=https://api.$DOMAIN
SITE_URL=https://$DOMAIN
ALLOWED_ORIGINS=https://$DOMAIN,https://www.$DOMAIN
TELEGRAM_BOT_TOKEN=
TELEGRAM_CHAT_ID=
TELEGRAM_WEBHOOK_SECRET=
ENV
  umask 022
  chown root:almacaprina "$ENV_FILE"
  chmod 640 "$ENV_FILE"
fi
echo "DOMAIN=$DOMAIN" > /etc/almacaprina.deploy

echo "== API service"
cp "$APP_DIR/deploy/almacaprina-api.service" /etc/systemd/system/
systemctl daemon-reload
systemctl enable almacaprina-api

echo "== Web server"
sed "s/__DOMAIN__/$DOMAIN/g" "$APP_DIR/deploy/nginx.conf" > /etc/nginx/sites-available/almacaprina
ln -sf /etc/nginx/sites-available/almacaprina /etc/nginx/sites-enabled/almacaprina
rm -f /etc/nginx/sites-enabled/default

bash "$APP_DIR/deploy/publish.sh" --no-pull

nginx -t
systemctl reload nginx

echo "== Firewall (only SSH and web)"
ufw allow OpenSSH
ufw allow 'Nginx Full'
ufw --force enable

echo "== HTTPS certificate"
certbot --nginx --non-interactive --agree-tos --redirect -m "$EMAIL" -d "$DOMAIN" -d "www.$DOMAIN" -d "api.$DOMAIN"

echo "== Daily backup"
cat > /etc/cron.d/almacaprina-backup <<CRON
30 2 * * * root bash $APP_DIR/deploy/backup.sh >> /var/log/almacaprina-backup.log 2>&1
CRON

echo
echo "Done. Next: fill in the Telegram values in $ENV_FILE, import your data and create your admin (see deploy/README.md)."
