#!/usr/bin/env bash
# ServerHub - Run backend and frontend development servers together.
# Usage: ./dev.sh
set -euo pipefail

readonly SCRIPT_DIR="$(dirname "$(realpath "$0")")"
# Holds "<script pid>\n<backend pgid>\n<frontend pgid>" of the running instance.
readonly PID_FILE="$SCRIPT_DIR/.dev.pid"

backend_pid=""
frontend_pid=""

cleanup() {
  trap - EXIT

  if [[ -n "$backend_pid" ]] && kill -0 -- "-$backend_pid" 2>/dev/null; then
    kill -- "-$backend_pid" 2>/dev/null || true
  fi
  if [[ -n "$frontend_pid" ]] && kill -0 -- "-$frontend_pid" 2>/dev/null; then
    kill -- "-$frontend_pid" 2>/dev/null || true
  fi

  wait "$backend_pid" "$frontend_pid" 2>/dev/null || true

  # Only remove the PID file if it still belongs to this instance.
  if [[ -f "$PID_FILE" ]] && [[ "$(head -n1 "$PID_FILE" 2>/dev/null)" == "$$" ]]; then
    rm -f "$PID_FILE"
  fi
}

# Wait until a PID (or "-PGID") is gone. Returns 1 after ~10 s.
wait_until_gone() {
  local target="$1" i
  for ((i = 0; i < 50; i++)); do
    kill -0 -- "$target" 2>/dev/null || return 0
    sleep 0.2
  done
  return 1
}

terminate() {
  local target="$1"
  kill -0 -- "$target" 2>/dev/null || return 0
  kill -TERM -- "$target" 2>/dev/null || true
  if ! wait_until_gone "$target"; then
    kill -KILL -- "$target" 2>/dev/null || true
    wait_until_gone "$target" || true
  fi
}

# Kill/replace: stop an instance already running from another shell or
# SSH session, plus any orphaned server process groups it left behind.
stop_previous_instance() {
  [[ -f "$PID_FILE" ]] || return 0

  local old_pid="" old_backend="" old_frontend=""
  { read -r old_pid; read -r old_backend; read -r old_frontend; } <"$PID_FILE" || true

  if [[ "$old_pid" =~ ^[0-9]+$ && "$old_pid" != "$$" ]] \
    && kill -0 "$old_pid" 2>/dev/null \
    && grep -qa 'dev.sh' "/proc/${old_pid}/cmdline" 2>/dev/null; then
    echo "Another dev.sh instance is running (PID ${old_pid}); stopping it..."
    terminate "$old_pid"
  fi

  local pgid
  for pgid in "$old_backend" "$old_frontend"; do
    if [[ "$pgid" =~ ^[0-9]+$ ]] && kill -0 -- "-$pgid" 2>/dev/null; then
      echo "Stopping leftover server process group ${pgid}..."
      terminate "-$pgid"
    fi
  done

  rm -f "$PID_FILE"
}

ensure_dependencies() {
  local package_dir="$1"
  local required_binary="$2"

  if [[ ! -x "${package_dir}/node_modules/.bin/${required_binary}" ]]; then
    echo "Installing dependencies in ${package_dir}..."
    (cd "$package_dir" && npm ci)
  fi
}

find_available_port() {
  node - "$@" <<'NODE'
const net = require('node:net');
const [start, host, reserved] = process.argv.slice(2);
const reservedPort = Number(reserved);

function probe(port) {
  if (port === reservedPort) {
    probe(port + 1);
    return;
  }
  if (port > 65535) {
    console.error(`No available port found starting at ${start}.`);
    process.exit(1);
  }

  const server = net.createServer();
  server.once('error', (error) => {
    if (error.code === 'EADDRINUSE') {
      probe(port + 1);
    } else {
      console.error(`Cannot check port ${port}: ${error.message}`);
      process.exit(1);
    }
  });
  server.listen({ port, ...(host ? { host } : {}) }, () => {
    server.close(() => console.log(port));
  });
}

probe(Number(start));
NODE
}

command -v node &>/dev/null || { echo "Node.js is required."; exit 1; }
command -v npm &>/dev/null || { echo "npm is required."; exit 1; }
command -v setsid &>/dev/null || { echo "setsid (util-linux) is required."; exit 1; }

stop_previous_instance

ensure_dependencies "$SCRIPT_DIR/backend" "tsx"
ONNXRUNTIME_NODE_INSTALL_CUDA="${ONNXRUNTIME_NODE_INSTALL_CUDA:-skip}" \
  ensure_dependencies "$SCRIPT_DIR/frontend" "vite"

BACKEND_PORT="$(find_available_port 4000 '')"
FRONTEND_PORT="$(find_available_port 5173 0.0.0.0 "$BACKEND_PORT")"
readonly BACKEND_PORT FRONTEND_PORT

trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
# SSH disconnect: the servers run in their own sessions (setsid) and would
# otherwise survive the hang-up as orphans.
trap 'exit 129' HUP

echo "Starting ServerHub in development mode..."
if [[ "$BACKEND_PORT" != 4000 ]]; then
  echo "  Backend port 4000 is busy; using ${BACKEND_PORT}."
fi
if [[ "$FRONTEND_PORT" != 5173 ]]; then
  echo "  Frontend port 5173 is busy; using ${FRONTEND_PORT}."
fi
echo "  Frontend: http://localhost:${FRONTEND_PORT}"
echo "  Backend:  http://localhost:${BACKEND_PORT}"
echo "Press Ctrl+C to stop both servers."
echo ""

(
  cd "$SCRIPT_DIR/backend"
  PORT="$BACKEND_PORT" NODE_ENV=development exec setsid npm run dev
) &
backend_pid=$!

(
  cd "$SCRIPT_DIR/frontend"
  DEV_BACKEND_PORT="$BACKEND_PORT" exec setsid npm run dev -- --host 0.0.0.0 --port "$FRONTEND_PORT" --strictPort
) &
frontend_pid=$!

printf '%s\n%s\n%s\n' "$$" "$backend_pid" "$frontend_pid" >"$PID_FILE"

set +e
wait -n "$backend_pid" "$frontend_pid"
exit_code=$?
set -e

if [[ $exit_code -ne 0 ]]; then
  echo "A development server stopped with an error."
fi

exit "$exit_code"