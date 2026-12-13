#!/usr/bin/env bash
# Install the host agent on this machine (run with sudo from the repo root):
#   sudo ./host-agent/install.sh            this host (the dashboard reads the file directly)
#   sudo ./host-agent/install.sh --serve    another host: also publish the file to the tailnet
#                                           with `tailscale serve` (HTTPS, port 8443)
# In WSL it also reads container CPU/memory, and the Windows drive health written by
# host-agent/windows/drives.ps1 (install that on the Windows side first).
set -euo pipefail
cd "$(dirname "$0")"
SERVE=0; [ "${1:-}" = "--serve" ] && SERVE=1
IS_WSL=0; grep -qi microsoft /proc/version 2>/dev/null && IS_WSL=1

if [ ! -d /run/systemd/system ]; then
  echo "systemd is not running. In WSL, add this to /etc/wsl.conf, then run 'wsl --shutdown' in Windows and try again:"
  printf '  [boot]\n  systemd=true\n'
  exit 1
fi

command -v jq >/dev/null || apt-get install -y jq
[ "$IS_WSL" = 1 ] || command -v smartctl >/dev/null || apt-get install -y smartmontools

install -m 755 health-check.sh /usr/local/bin/home-dashboard-agent
install -m 644 home-dashboard-agent.service home-dashboard-agent.timer /etc/systemd/system/
install -d -m 755 /var/lib/home-dashboard
systemctl daemon-reload
systemctl enable --now home-dashboard-agent.timer
systemctl start home-dashboard-agent.service
echo "Wrote $(jq -r '.checks | length' /var/lib/home-dashboard/health.json) checks, $(jq -r '.drives | length' /var/lib/home-dashboard/health.json) drives, $(jq -r '.containers | length' /var/lib/home-dashboard/health.json) containers"
[ "$IS_WSL" = 1 ] && [ "$(jq -r '.drives | length' /var/lib/home-dashboard/health.json)" = 0 ] && \
  echo "No Windows drives yet: run host-agent/windows/install.ps1 in an elevated PowerShell on Windows."

if [ "$SERVE" = 1 ]; then
  # Serves only this folder (health.json and the CPU history), tailnet only
  tailscale serve --bg --https=8443 /var/lib/home-dashboard
  name=$(tailscale status --json | jq -r '.Self.DNSName | rtrimstr(".")')
  echo "Published: https://$name:8443/health.json"
fi
