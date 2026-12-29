#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
# ServerHub — Build script
# Usage : sudo bash build.sh
#
# Installs dependencies when manifests change, then rebuilds frontend + backend.
# Use this after updating source files (does not touch .env, nginx, or systemd).
# ─────────────────────────────────────────────────────────────────────────────
set -euo pipefail

APP_DIR="/opt/serverhub"
SCRIPT_DIR="$(dirname "$(realpath "$0")")"
SERVICE_NAME="serverhub"
NODE_MIN_VERSION=22
BUILD_STATE_DIR="${APP_DIR}/.build-state"

get_node_major_version() {
  if ! command -v node &>/dev/null; then
    return 1
  fi

  node -e "process.stdout.write(process.versions.node.split('.')[0])"
}

dependency_fingerprint() {
  local package_dir="$1"
  sha256sum "${package_dir}/package.json" "${package_dir}/package-lock.json" | sha256sum | awk '{print $1}'
}

ensure_dependencies() {
  local package_name="$1"
  local package_dir="$2"
  local required_binary="$3"
  local state_file="${BUILD_STATE_DIR}/${package_name}-dependencies.sha256"
  local current_fingerprint stored_fingerprint=""

  current_fingerprint="$(dependency_fingerprint "$package_dir")"
  if [[ -f "$state_file" ]]; then
    stored_fingerprint="$(<"$state_file")"
  fi

  if [[ ! -x "${package_dir}/node_modules/.bin/${required_binary}" || "$current_fingerprint" != "$stored_fingerprint" ]]; then
    echo "→ Installing ${package_name} dependencies..."
    cd "$package_dir"
    rm -f "$state_file"
    npm ci
    printf '%s\n' "$current_fingerprint" > "$state_file"
  else
    echo "✓ ${package_name^} dependencies unchanged — skipping npm install"
  fi
}

# ── Preflight checks ─────────────────────────────────────────────────────────
if [[ $EUID -ne 0 ]]; then
  echo "This script must be run as root (sudo bash build.sh)"
  exit 1
fi

NODE_VERSION="$(get_node_major_version || true)"
if [[ -z "$NODE_VERSION" || "$NODE_VERSION" -lt "$NODE_MIN_VERSION" ]]; then
  echo "Node.js ${NODE_MIN_VERSION}+ is required (detected: ${NODE_VERSION:-missing})."
  echo "Run install.sh first, or install Node.js manually."
  exit 1
fi

if [[ ! -d "$APP_DIR/backend" || ! -d "$APP_DIR/frontend" ]]; then
  echo "ServerHub not found at ${APP_DIR}."
  echo "Run install.sh first."
  exit 1
fi

sync_sources() {
  local source_dir target_dir source_real target_real
  source_dir="$1"
  target_dir="$2"
  source_real="$(realpath "$source_dir")"
  target_real="$(realpath "$target_dir")"

  if [[ "$source_real" == "$target_real" ]]; then
    echo "→ Source and target are the same directory (${target_real}); skipping source sync."
    return
  fi

  if [[ ! -d "$source_dir/backend" || ! -d "$source_dir/frontend" ]]; then
    echo "Current script directory does not look like a ServerHub source tree: ${source_dir}"
    echo "Expected to find backend/ and frontend/."
    exit 1
  fi

  echo "→ Syncing sources from ${source_dir} to ${target_dir}..."
  cd "$source_dir"
  find . \
    -not -path '*/node_modules/*' \
    -not -path '*/dist/*' \
    -not -name '.env' \
    -not -name 'app-storage.json' \
    -not -name 'app.db' \
    -not -name 'app.db-shm' \
    -not -name 'app.db-wal' \
    | while IFS= read -r f; do
        dst="$target_dir/$f"
        if [[ -d "$f" ]]; then
          mkdir -p "$dst"
        else
          cp "$f" "$dst"
        fi
      done

  # Code trees are mirrored: a source file deleted here must not linger in the
  # target, where it would still be compiled. Data files never live in these.
  local code_dir
  for code_dir in frontend/src backend/src; do
    [[ -d "$target_dir/$code_dir" ]] || continue
    (cd "$target_dir/$code_dir" && find . -type f) | while IFS= read -r f; do
      if [[ ! -e "$source_dir/$code_dir/$f" ]]; then
        echo "  - removing stale $code_dir/${f#./}"
        rm -f "$target_dir/$code_dir/$f"
      fi
    done
    find "$target_dir/$code_dir" -mindepth 1 -type d -empty -delete
  done
}

sync_sources "$SCRIPT_DIR" "$APP_DIR"
mkdir -p "$BUILD_STATE_DIR"

# ── Build tools (required by better-sqlite3 native addon) ────────────────────
need_build_tools=0
command -v python3 &>/dev/null || need_build_tools=1
command -v make    &>/dev/null || need_build_tools=1
command -v g++     &>/dev/null || need_build_tools=1

if [[ $need_build_tools -eq 1 ]]; then
  if command -v apt-get &>/dev/null; then
    echo "→ Installing build tools (python3, make, g++)..."
    apt-get install -y python3 make g++ &>/dev/null
    echo "✓ Build tools installed"
  else
    echo "Warning: python3, make and g++ are required to compile the native SQLite module."
    echo "Press Enter to continue, or Ctrl+C to cancel."
    read -r
  fi
else
  echo "✓ Build tools detected (python3 / make / g++)"
fi

# ── Install dependencies when manifests change ───────────────────────────────
ensure_dependencies "backend" "$APP_DIR/backend" "tsc"
ONNXRUNTIME_NODE_INSTALL_CUDA="${ONNXRUNTIME_NODE_INSTALL_CUDA:-skip}" \
  ensure_dependencies "frontend" "$APP_DIR/frontend" "vite"

# ── Build ─────────────────────────────────────────────────────────────────────
echo "→ Building frontend..."
cd "$APP_DIR/frontend"
npm run build

echo "→ Building backend..."
cd "$APP_DIR/backend"
npm run build

# ── Restart service ───────────────────────────────────────────────────────────
echo "→ Restarting ${SERVICE_NAME}..."
systemctl restart "$SERVICE_NAME"

echo ""
echo "✓ Build complete — ${SERVICE_NAME} restarted."
echo ""
echo "  journalctl -u ${SERVICE_NAME} -f    # live logs"
echo ""
