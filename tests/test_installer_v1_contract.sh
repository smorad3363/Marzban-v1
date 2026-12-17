#!/usr/bin/env bash
set -eo pipefail

source scripts/marzban.sh
set -u

expected_release="$CLI_RELEASE_VERSION"
expected_runtime="${expected_release#v}"

# Preserve the one-time historical migration contract from v5.2.0 to v1.0.0.
is_allowed_v1_lineage_transition \
  "5.2.0" \
  "v1.0.0" \
  "ghcr.io/smorad3363/marzban-vnext:v5.2.0" \
  "ghcr.io/smorad3363/marzban-vnext:v5.2.0"
! is_allowed_v1_lineage_transition "5.2.1" "v1.0.0" "$V1_LINEAGE_SOURCE_IMAGE" "$V1_LINEAGE_SOURCE_IMAGE"
! is_allowed_v1_lineage_transition "5.2.0" "v1.0.1" "$V1_LINEAGE_SOURCE_IMAGE" "$V1_LINEAGE_SOURCE_IMAGE"
! is_allowed_v1_lineage_transition "5.2.0" "v1.0.0" "ghcr.io/example/other:v5.2.0" "$V1_LINEAGE_SOURCE_IMAGE"
! is_allowed_v1_lineage_transition "5.2.0" "v1.0.0" "$V1_LINEAGE_SOURCE_IMAGE" "ghcr.io/example/other:v5.2.0"

test_root="$(mktemp -d)"
trap 'rm -rf -- "$test_root"' EXIT
printf '#!/usr/bin/env bash\nexit 0\n' > "$test_root/yq"
chmod 700 "$test_root/yq"
# This test exercises control flow, not dependency installation. Missing
# package-manager utilities must never cause a real host package install.
printf '#!/usr/bin/env bash\nexit 0\n' > "$test_root/jq"
chmod 700 "$test_root/jq"
install_package() { echo "Unexpected package installation: $*" >&2; return 1; }
install_yq() { echo "Unexpected yq installation" >&2; return 1; }

PATH="$test_root:$PATH"
COMPOSE_FILE="$test_root/docker-compose.yml"
# The test must not read the CLI markers of an installed staging panel.
CLI_VERSION_FILE="$test_root/.cli-version"
RELEASE_REVISION_FILE="$test_root/.release-revision"
touch "$COMPOSE_FILE"

# is_marzban_up must only report a running application service as up.
# A stopped/exited container may still appear with `compose ps -a`.
COMPOSE=mock_compose_state
mock_compose_state() {
  case "$*" in
    *"ps -q marzban"*) printf '%s\n' "running-marzban-id" ;;
    *) return 0 ;;
  esac
}
is_marzban_up
mock_compose_state() { return 0; }
if is_marzban_up; then
  echo "is_marzban_up treated a stopped service as running" >&2
  exit 1
fi

check_running_as_root() { :; }
is_marzban_installed() { return 0; }
detect_compose() { COMPOSE=mock_compose; }
is_marzban_up() { return 0; }
configured_service_image() {
  case "$1" in
    marzban) printf '%s\n' "ghcr.io/smorad3363/marzban-v1:${expected_release}" ;;
    mysql) printf '%s\n' "mysql:26.7.0" ;;
  esac
}
running_service_container() { printf '%s-id\n' "$1"; }
runtime_app_version() { printf '%s\n' "$expected_runtime"; }
marzban_image_revision() { printf '%040d\n' 1; }
mysql_upgrade_server_version() { printf '%s\n' "26.7.0"; }
verify_version_integrity() {
  test "$1" = "$expected_release"
  printf '%s\n' "INTEGRITY_OK"
}
docker() {
  if [[ "$*" == *".Config.Image"* ]]; then
    printf '%s\n' "ghcr.io/smorad3363/marzban-v1:${expected_release}"
  elif [[ "$*" == *".RepoDigests"* ]]; then
    printf '%s\n' "ghcr.io/smorad3363/marzban-v1@sha256:$(printf '%064d' 2)"
  fi
}

version_output="$(version_command)"
grep -Fxq "CLI version: ${expected_release}" <<< "$version_output"
grep -Fxq "Runtime app version: ${expected_runtime}" <<< "$version_output"
grep -Fxq "Configured Docker image: ghcr.io/smorad3363/marzban-v1:${expected_release}" <<< "$version_output"
grep -Fxq "Configured MySQL image: mysql:26.7.0" <<< "$version_output"
grep -Fxq "Runtime MySQL version: 26.7.0" <<< "$version_output"
grep -Fxq "INTEGRITY_OK" <<< "$version_output"

# Explicit immutable staging installation is reported by the marker, while the
# runtime version remains the semantic version exposed to existing clients.
staging_release="sha-$(printf '%040d' 1)"
printf '%s\n' "$staging_release" > "$CLI_VERSION_FILE"
verify_version_integrity() {
  test "$1" = "$staging_release" || return 1
  printf '%s\n' "STAGING_INTEGRITY_OK"
}
staging_output="$(version_command)"
grep -Fxq "CLI version: $staging_release" <<< "$staging_output"
grep -Fxq "Runtime app version: ${expected_runtime}" <<< "$staging_output"
grep -Fxq "STAGING_INTEGRITY_OK" <<< "$staging_output"
rm -f -- "$CLI_VERSION_FILE"


APP_NAME=marzban
CALL_FILE="$test_root/owner-call"
PASSWORD_FILE="$test_root/owner-password"
export CALL_FILE PASSWORD_FILE
mock_compose() {
  printf '%s\n' "$*" > "$CALL_FILE"
  printf '%s' "${MARZBAN_ADMIN_PASSWORD:-}" > "$PASSWORD_FILE"
}

printf '%s\n' "owner-secret" | create_owner_command release_owner >/dev/null
grep -Fq -- '-e MARZBAN_ADMIN_PASSWORD marzban marzban-cli admin bootstrap-owner --username release_owner' "$CALL_FILE"
! grep -Fq 'owner-secret' "$CALL_FILE"
grep -Fxq 'owner-secret' "$PASSWORD_FILE"
test -z "${MARZBAN_ADMIN_PASSWORD:-}"
grep -Fq 'Usage: marzban create-owner [USERNAME]' <<< "$(create_owner_command --help)"
if (create_owner_command release_owner unexpected >/dev/null 2>&1); then
  echo "create-owner accepted unexpected arguments" >&2
  exit 1
fi

printf '%s\n' "INSTALLER_V1_CONTRACT_OK"

grep -Fq 'Unable to read the running Marzban version.' scripts/marzban.sh
grep -Fq 'update_command --version "$1"' scripts/marzban.sh
update_body="$(sed -n '/^update_command() {/,/^rollback_command() {/p' scripts/marzban.sh)"
if grep -Fxq '    down_marzban' <<< "$update_body"; then echo 'Unexpected global stop' >&2; exit 1; fi
grep -Fq -- 'up -d --no-deps marzban' <<< "$update_body"
grep -Fq 'sha256sum -c SHA256SUMS' <<< "$update_body"
grep -Fq 'Already current and healthy:' <<< "$update_body"

# Exercise the wrapper's routing without touching any installed services.
APP_DIR="$test_root/app"
DATA_DIR="$test_root/data"
COMPOSE_FILE="$APP_DIR/docker-compose.yml"
ENV_FILE="$APP_DIR/.env"
export MARZBAN_INSTALL_LOCK="$test_root/installer.lock"
# Exact current-version check must finish before image download or Compose writes.
mkdir -p "$APP_DIR"
printf '%040d\n' 1 > "$RELEASE_REVISION_FILE"
release_commit_for_version() { printf '%040d\n' 1; }
verify_version_integrity() { [ "$1" = "$expected_release" ]; }
verify_marzban_health() { :; }
ensure_marzban_image() { echo 'Unexpected image download for no-op' >&2; return 1; }
runtime_app_version() { printf '%s\n' "$expected_runtime"; }
( update_command --version "$expected_release" )
runtime_app_version() { printf '999.0.0\n'; }
if ( MARZBAN_UNIFIED_INSTALL=1 update_command --version "$expected_release" ); then
    echo 'Automatic downgrade unexpectedly accepted' >&2; exit 1
fi
# Independent routing fixtures must start with neither directory present.
APP_DIR="$test_root/fresh-app"
DATA_DIR="$test_root/fresh-data"
COMPOSE_FILE="$APP_DIR/docker-compose.yml"
ENV_FILE="$APP_DIR/.env"
install_command() { printf '%s\n' "INSTALL:$*" > "$CALL_FILE"; }
update_command() { printf '%s\n' "UPDATE:$*:${MARZBAN_UNIFIED_INSTALL:-0}" > "$CALL_FILE"; }
unified_install_command
grep -Fxq 'INSTALL:--version latest --database mysql' "$CALL_FILE"
mkdir -p "$DATA_DIR"
if unified_install_command; then echo 'Incomplete data unexpectedly accepted' >&2; exit 1; fi
grep -Fxq 'INSTALL:--version latest --database mysql' "$CALL_FILE"
mkdir -p "$APP_DIR"
printf 'services: {}\n' > "$COMPOSE_FILE"
printf 'TEST=1\n' > "$ENV_FILE"
unified_install_command --version "$expected_release"
grep -Fxq "UPDATE:--version $expected_release:1" "$CALL_FILE"
if unified_install_command --allow-downgrade; then echo 'Unsafe flag accepted' >&2; exit 1; fi
printf '%s\n' 'UNIFIED_INSTALLER_ROUTING_OK'
