#!/usr/bin/env bash
# Launches Group B (Memory v2) sidecar + Vite dev UI against ~/.kestrel-ab-memory-v2 without touching Group A prod.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
AB_DATA="${HOME}/.kestrel-ab-memory-v2/data"
AB_MEM="${HOME}/.kestrel-ab-memory-v2/memory"
SIDECAR_PORT="${AB_SIDECAR_PORT:-47841}"
VITE_PORT="${AB_VITE_PORT:-1441}"
TOKEN="${AB_TOKEN:-ab-memory-v2}"

if [ ! -f "${AB_DATA}/kestrel.db" ]; then
  echo "Group B profile not found at ${AB_DATA}. Run: bun run scripts/ab-setup.ts" >&2
  exit 1
fi

echo "Starting Group B sidecar on http://127.0.0.1:${SIDECAR_PORT} (data=${AB_DATA}, memory=${AB_MEM})..."
KESTREL_MEMORY_DIR="${AB_MEM}" bun run "${ROOT_DIR}/sidecar/main.ts" \
  --data-dir "${AB_DATA}" \
  --port "${SIDECAR_PORT}" \
  --token "${TOKEN}" &
SIDECAR_PID=$!

cleanup() {
  kill "${SIDECAR_PID}" 2>/dev/null || true
}
trap cleanup EXIT INT TERM

sleep 1
echo ""
echo "================================================================"
echo "Group B (Memory v2) Browser URL:"
echo "  http://127.0.0.1:${VITE_PORT}/?backend=http://127.0.0.1:${SIDECAR_PORT}&token=${TOKEN}"
echo ""
echo "Or launch as a standalone Tauri desktop window:"
echo "  KESTREL_DATA_DIR=${AB_DATA} KESTREL_MEMORY_DIR=${AB_MEM} KESTREL_VITE_PORT=${VITE_PORT} npm run dev:app"
echo "================================================================"
echo ""

cd "${ROOT_DIR}"
KESTREL_VITE_PORT="${VITE_PORT}" \
VITE_KESTREL_BACKEND="http://127.0.0.1:${SIDECAR_PORT}" \
VITE_KESTREL_TOKEN="${TOKEN}" \
npm run dev
