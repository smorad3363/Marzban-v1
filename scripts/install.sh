#!/usr/bin/env bash
set -Eeuo pipefail
# Stable panel entry point; the explicit node mode is for a dedicated fresh host.
# Keep panel arguments and release resolution unchanged.
if [[ ${1:-} == node ]]; then
    shift
    if (( $# != 0 )); then
        echo 'Usage: install.sh node (fresh dedicated host, interactive)' >&2
        exit 1
    fi
    if (( EUID != 0 )); then
        echo 'Run the node installer as root.' >&2
        exit 1
    fi
    exec 8>"${MARZBAN_INSTALL_LOCK:-/run/lock/marzban-install.lock}"
    flock -n 8 || { echo 'Another installation is running.' >&2; exit 1; }
    # The upstream install action updates an existing Compose installation.
    # Refuse known existing/partial installations, including the Master.
    for path in /opt/marzban /var/lib/marzban /opt/marzban-node /opt/Marzban-node \
        /var/lib/marzban-node /var/lib/Marzban-node /usr/local/bin/marzban \
        /usr/local/bin/marzban-node /usr/local/lib/marzban-node; do
        if [[ -e "$path" || -L "$path" ]]; then
            echo 'Existing Marzban data or software detected; no changes made.' >&2
            exit 1
        fi
    done
    if command -v xray >/dev/null 2>&1 || command -v marzban-node >/dev/null 2>&1 || \
        command -v marzban >/dev/null 2>&1; then
        echo 'Existing Marzban or Xray executable detected; no changes made.' >&2
        exit 1
    fi
    if ! command -v pgrep >/dev/null 2>&1; then
        echo 'Unable to check running Xray processes; no changes made.' >&2
        exit 1
    fi
    if pgrep -ix xray >/dev/null 2>&1; then
        echo 'Existing Xray process detected; no changes made.' >&2
        exit 1
    else
        result=$?
        if [[ $result != 1 ]]; then
            echo 'Unable to check running Xray processes; no changes made.' >&2
            exit 1
        fi
    fi
    if command -v docker >/dev/null 2>&1; then
        containers=$(docker ps -aq) || { echo 'Unable to inspect Docker; no changes made.' >&2; exit 1; }
        if [[ -n "$containers" ]]; then
            echo 'Existing Docker containers detected; use a dedicated fresh host.' >&2
            exit 1
        fi
    fi
    installer="$(mktemp)"
    trap 'rm -f "$installer"' EXIT
    curl --fail --silent --show-error --location --retry 3 \
        https://raw.githubusercontent.com/smorad3363/Marzban-scripts/72f33ff16db380e10fb7a4a3c24dfe708c07a561/marzban-node.sh \
        --output "$installer"
    printf '%s  %s\n' ce62fd27b340445089a416b6adc1747c7779d26a9b15fa134fcafaccd7968b07 "$installer" | sha256sum --check --status
    bash -n "$installer"
    # Official installer remains interactive. Do not pipe SSH passwords or
    # certificates into this wrapper. Its internal downloads are upstream-owned.
    bash "$installer" install
    exit
fi

# The official panel installer resolves the latest stable release and uses
# that exact version for the image, Compose files, and installed CLI.
installer="$(mktemp)"
trap 'rm -f "$installer"' EXIT
curl --fail --silent --show-error --location --retry 3 \
  https://raw.githubusercontent.com/smorad3363/Marzban-v1/main/scripts/marzban.sh \
  --output "$installer"
bash "$installer" ensure "$@"
