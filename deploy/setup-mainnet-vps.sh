#!/usr/bin/env bash
# Sobe um nó TalonBit (TLBT) 24/7 com pool Stratum numa VPS Ubuntu.
set -euo pipefail

if [[ "$(id -u)" -ne 0 ]]; then
  echo "Execute com sudo: sudo bash deploy/setup-mainnet-vps.sh"
  exit 1
fi

root="$(cd "$(dirname "$0")" && pwd)"
if [[ -f "$root/docker-compose.yml" ]]; then
  cd "$root"
elif [[ -f "$root/../docker-compose.yml" ]]; then
  cd "$root/.."
else
  echo "Não encontrei docker-compose.yml. Rode o script dentro do repositório TalonBit."
  exit 1
fi

export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y ca-certificates curl docker.io
if ! docker compose version >/dev/null 2>&1; then
  apt-get install -y docker-compose-v2 || apt-get install -y docker-compose
fi
systemctl enable --now docker

read -r -p "Domínio público para o site (vazio para pular o proxy): " DOMAIN
DOMAIN="${DOMAIN:-}"
if [[ -n "$DOMAIN" ]] && ! [[ "$DOMAIN" =~ ^[A-Za-z0-9.-]+$ ]]; then
  echo "Domínio inválido."
  exit 1
fi

docker compose up -d --build

if [[ -n "$DOMAIN" ]]; then
  apt-get install -y nginx
  cat > /etc/nginx/sites-available/talonbit <<EOF
server {
  listen 80;
  server_name ${DOMAIN};
  location / {
    proxy_pass http://127.0.0.1:3456;
    proxy_http_version 1.1;
    proxy_set_header Host \$host;
    proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto \$scheme;
  }
}
EOF
  ln -sfn /etc/nginx/sites-available/talonbit /etc/nginx/sites-enabled/talonbit
  rm -f /etc/nginx/sites-enabled/default
  nginx -t
  systemctl enable --now nginx
  systemctl reload nginx
  echo "Site em http://${DOMAIN}"
fi

echo "Nó na porta 3456. Pares em http://ESTE_IP:18444. Pool stratum+tcp://ESTE_IP:3333"
echo "A cadeia fica no volume Docker talonbit-data."
