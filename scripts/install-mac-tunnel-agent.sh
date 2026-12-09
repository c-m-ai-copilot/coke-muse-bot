#!/usr/bin/env bash
set -euo pipefail

# Installs macOS LaunchAgent for Muse Bot SSH reverse tunnel:
# VPS 127.0.0.1:14320 -> Mac 127.0.0.1:18082

VPS_HOST="${VPS_HOST:-your-vps.example.com}"
TUNNEL_USER="${TUNNEL_USER:-musebot-tunnel}"
VPS_PORT="${VPS_PORT:-14320}"
LOCAL_PORT="${MUSE_BOT_PORT:-18082}"
MUSE_BOT_SSH_KEY="${MUSE_BOT_SSH_KEY:-}"

if [[ -z "${MUSE_BOT_SSH_KEY}" || ! -f "${MUSE_BOT_SSH_KEY}" ]]; then
  echo "ERROR: Set MUSE_BOT_SSH_KEY=/path/to/existing-vps-key.pem" >&2
  exit 1
fi

APP_SUPPORT_DIR="${HOME}/Library/Application Support/Muse Bot"
KEY_DEST="${APP_SUPPORT_DIR}/vps-tunnel.pem"
PLIST_PATH="${HOME}/Library/LaunchAgents/com.musebot.tunnel.plist"

mkdir -p "${APP_SUPPORT_DIR}" "${HOME}/Library/LaunchAgents"
cp "${MUSE_BOT_SSH_KEY}" "${KEY_DEST}"
chmod 600 "${KEY_DEST}"

cat > "${PLIST_PATH}" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>com.musebot.tunnel</string>
  <key>ProgramArguments</key>
  <array>
    <string>/usr/bin/ssh</string>
    <string>-N</string>
    <string>-T</string>
    <string>-o</string><string>ExitOnForwardFailure=yes</string>
    <string>-o</string><string>ServerAliveInterval=30</string>
    <string>-o</string><string>ServerAliveCountMax=3</string>
    <string>-o</string><string>IdentitiesOnly=yes</string>
    <string>-i</string><string>${KEY_DEST}</string>
    <string>-R</string><string>127.0.0.1:${VPS_PORT}:127.0.0.1:${LOCAL_PORT}</string>
    <string>${TUNNEL_USER}@${VPS_HOST}</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>StandardOutPath</key>
  <string>${APP_SUPPORT_DIR}/tunnel.out.log</string>
  <key>StandardErrorPath</key>
  <string>${APP_SUPPORT_DIR}/tunnel.err.log</string>
</dict>
</plist>
EOF

launchctl bootout "gui/$(id -u)" "${PLIST_PATH}" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "${PLIST_PATH}"
echo "Installed and started com.musebot.tunnel (VPS 127.0.0.1:${VPS_PORT} -> Mac 127.0.0.1:${LOCAL_PORT})."
