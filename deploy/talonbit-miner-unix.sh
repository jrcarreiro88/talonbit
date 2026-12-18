#!/usr/bin/env bash
# TalonBit (TLBT) — macOS / Linux Stratum Miner Launcher
set -euo pipefail

ADDRESS="${ADDRESS:-}"
POOL="${POOL:-pool.talonbit.com:3333}"
WORKER="${WORKER:-$(hostname -s 2>/dev/null || echo rig1)}"
THREADS="${THREADS:-$(nproc 2>/dev/null || sysctl -n hw.ncpu 2>/dev/null || echo 4)}"

echo "============================================================"
echo "   TalonBit (TLBT) Miner — macOS / Linux"
echo "   Pool: stratum+tcp://${POOL}"
echo "============================================================"

if [[ -z "$ADDRESS" || "$ADDRESS" == \<* ]]; then
  read -r -p "Paste your TLBT Wallet Address: " ADDRESS
fi
if ! [[ "$ADDRESS" =~ ^[1-9A-HJ-NP-Za-km-z]{20,80}$ ]]; then
  echo "[ERROR] Invalid TLBT wallet address. Create one at https://talonbit.com"
  exit 1
fi

if command -v cpuminer >/dev/null 2>&1; then
  exec cpuminer -a sha256d -o "stratum+tcp://${POOL}" -u "${ADDRESS}.${WORKER}" -p x -t "${THREADS}"
elif command -v minerd >/dev/null 2>&1; then
  exec minerd -a sha256d -o "stratum+tcp://${POOL}" -u "${ADDRESS}.${WORKER}" -p x -t "${THREADS}"
elif [[ -f "package.json" ]] && grep -q '"name": "talonbit"' package.json && command -v node >/dev/null 2>&1; then
  exec npm run tlbt -- mine --pool "${POOL}" --address "${ADDRESS}" --threads "${THREADS}" --worker "${WORKER}"
else
  echo "[INFO] Install cpuminer-opt (https://github.com/JayDDee/cpuminer-opt/releases) or run:"
  echo "  cpuminer -a sha256d -o stratum+tcp://${POOL} -u ${ADDRESS}.${WORKER} -p x -t ${THREADS}"
  exit 1
fi
