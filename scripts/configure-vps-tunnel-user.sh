#!/usr/bin/env bash
set -euo pipefail

# Creates restricted SSH tunnel account `musebot-tunnel` on VPS for Muse Bot
# Isolated from `ubuntu`, `muse-tunnel` (14319), and `coke-dots` (14317).

VPS_HOST="${VPS_HOST:-your-vps.example.com}"
VPS_ADMIN_USER="${VPS_ADMIN_USER:-ubuntu}"
MUSE_BOT_SSH_KEY="${MUSE_BOT_SSH_KEY:-}"
TUNNEL_USER="musebot-tunnel"
TUNNEL_PORT="14320"

if [[ -z "${MUSE_BOT_SSH_KEY}" || ! -f "${MUSE_BOT_SSH_KEY}" ]]; then
  echo "ERROR: Set MUSE_BOT_SSH_KEY=/path/to/existing-vps-key.pem" >&2
  exit 1
fi

PUB_KEY="$(ssh-keygen -y -f "${MUSE_BOT_SSH_KEY}")"
AUTH_LINE="command=\"/usr/bin/false\",restrict,port-forwarding,permitlisten=\"127.0.0.1:${TUNNEL_PORT}\",permitopen=\"none.invalid:1\" ${PUB_KEY}"

echo "Checking VPS ${VPS_HOST} port ${TUNNEL_PORT} and configuring ${TUNNEL_USER}..."
ssh -i "${MUSE_BOT_SSH_KEY}" -o IdentitiesOnly=yes "${VPS_ADMIN_USER}@${VPS_HOST}" bash -s <<EOF
set -euo pipefail
if ss -lnt | grep -q "127.0.0.1:${TUNNEL_PORT} "; then
  echo "ERROR: Port ${TUNNEL_PORT} is already in use on VPS!" >&2
  exit 1
fi

if ! id -u "${TUNNEL_USER}" >/dev/null 2>&1; then
  sudo useradd --system --create-home --shell /usr/sbin/nologin "${TUNNEL_USER}"
fi

sudo mkdir -p "/home/${TUNNEL_USER}/.ssh"
sudo chmod 700 "/home/${TUNNEL_USER}/.ssh"
echo '${AUTH_LINE}' | sudo tee "/home/${TUNNEL_USER}/.ssh/authorized_keys" >/dev/null
sudo chmod 600 "/home/${TUNNEL_USER}/.ssh/authorized_keys"
sudo chown -R "${TUNNEL_USER}:${TUNNEL_USER}" "/home/${TUNNEL_USER}/.ssh"
echo "Configured ${TUNNEL_USER} with permitlisten=127.0.0.1:${TUNNEL_PORT}."
EOF
