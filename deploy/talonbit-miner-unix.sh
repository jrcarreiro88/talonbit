#!/usr/bin/env bash
# TalonBit (TLBT) — macOS / Linux Stratum Miner Launcher
# Supports:
#   curl -sSL https://talonbit.com/downloads/talonbit-miner-unix.sh | bash -s -- <wallet> <pool_host> <pool_port> [threads] [worker]
#   curl -sSL https://talonbit.com/downloads/talonbit-miner-unix.sh | bash -s -- <wallet> [threads] [worker]
#   bash talonbit-miner-unix.sh --address <wallet> --pool <host:port> --threads <n> --worker <name>
set -euo pipefail

ADDRESS="${ADDRESS:-}"
POOL="${POOL:-pool.talonbit.com:3333}"
POOL_HOST=""
POOL_PORT=""
WORKER="${WORKER:-$(hostname -s 2>/dev/null || echo rig1)}"
DEFAULT_THREADS="$(nproc 2>/dev/null || sysctl -n hw.ncpu 2>/dev/null || echo 4)"
THREADS="${THREADS:-$DEFAULT_THREADS}"
DRY_RUN=0
POSITIONAL=()

usage() {
  cat <<'EOF'
TalonBit (TLBT) Miner — macOS / Linux

Usage:
  talonbit-miner-unix.sh <wallet> [threads] [worker]
  talonbit-miner-unix.sh <wallet> <pool_host> <pool_port> [threads] [worker]
  talonbit-miner-unix.sh --address <wallet> [--pool host:port] [--threads N] [--worker name]

Options:
  -a, --address <addr>   TLBT wallet address (required unless entered interactively)
  -p, --pool <host:port> Stratum pool endpoint (default: pool.talonbit.com:3333)
  -H, --host <host>      Stratum pool host
  -P, --port <port>      Stratum pool port (default: 3333)
  -t, --threads <N>      CPU thread count (default: auto-detected)
  -w, --worker <name>    Worker name (default: hostname)
      --dry-run          Validate arguments and print the resolved command without mining
  -h, --help             Show this help message
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    -a|--address)
      ADDRESS="${2:-}"
      shift 2
      ;;
    -p|--pool)
      POOL="${2:-}"
      shift 2
      ;;
    -H|--host)
      POOL_HOST="${2:-}"
      shift 2
      ;;
    -P|--port)
      POOL_PORT="${2:-}"
      shift 2
      ;;
    -t|--threads)
      THREADS="${2:-}"
      shift 2
      ;;
    -w|--worker)
      WORKER="${2:-}"
      shift 2
      ;;
    --dry-run)
      DRY_RUN=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    --)
      shift
      while [[ $# -gt 0 ]]; do
        POSITIONAL+=("$1")
        shift
      done
      ;;
    -*)
      echo "[ERROR] Unknown option: $1" >&2
      usage >&2
      exit 1
      ;;
    *)
      POSITIONAL+=("$1")
      shift
      ;;
  esac
done

# Positional argument handling:
# Form A (from talonbit.com one-click): <wallet> <pool_host> <pool_port> [threads] [worker]
# Form B (classic positional):          <wallet> [threads] [worker] [pool_host:port]
if [[ ${#POSITIONAL[@]} -ge 1 && -z "$ADDRESS" ]]; then
  ADDRESS="${POSITIONAL[0]}"
fi

if [[ ${#POSITIONAL[@]} -ge 2 ]]; then
  ARG2="${POSITIONAL[1]}"
  ARG3="${POSITIONAL[2]:-}"
  ARG4="${POSITIONAL[3]:-}"
  ARG5="${POSITIONAL[4]:-}"

  if [[ "$ARG2" == *:* || "$ARG2" == *.* || "$ARG2" == "localhost" ]]; then
    if [[ "$ARG2" == *:* ]]; then
      POOL="$ARG2"
      [[ -n "$ARG3" ]] && THREADS="$ARG3"
      [[ -n "$ARG4" ]] && WORKER="$ARG4"
    elif [[ "$ARG3" =~ ^[0-9]+$ ]]; then
      POOL="${ARG2}:${ARG3}"
      [[ -n "$ARG4" ]] && THREADS="$ARG4"
      [[ -n "$ARG5" ]] && WORKER="$ARG5"
    else
      POOL="${ARG2}:3333"
      [[ -n "$ARG3" ]] && WORKER="$ARG3"
    fi
  elif [[ "$ARG2" =~ ^[0-9]+$ ]]; then
    THREADS="$ARG2"
    [[ -n "$ARG3" ]] && WORKER="$ARG3"
    if [[ -n "$ARG4" ]]; then
      POOL="$ARG4"
    fi
  else
    WORKER="$ARG2"
    [[ -n "$ARG3" && "$ARG3" =~ ^[0-9]+$ ]] && THREADS="$ARG3"
  fi
fi

if [[ -n "$POOL_HOST" ]]; then
  POOL="${POOL_HOST}:${POOL_PORT:-3333}"
elif [[ -n "$POOL_PORT" ]]; then
  POOL="${POOL%%:*}:${POOL_PORT}"
fi

# Strip accidental stratum+tcp:// prefix if caller passed full URL
POOL="${POOL#stratum+tcp://}"

echo "============================================================"
echo "   TalonBit (TLBT) Miner — macOS / Linux"
echo "   Pool: stratum+tcp://${POOL}"
echo "============================================================"

if [[ -z "$ADDRESS" || "$ADDRESS" == \<* ]]; then
  if [[ -r /dev/tty && -t 1 ]]; then
    read -r -p "Paste your TLBT Wallet Address: " ADDRESS < /dev/tty
  elif [[ -t 0 ]]; then
    read -r -p "Paste your TLBT Wallet Address: " ADDRESS
  else
    echo "[ERROR] Missing TLBT wallet address. Pass it as argument #1 or --address <wallet>." >&2
    exit 1
  fi
fi

if ! [[ "$ADDRESS" =~ ^[1-9A-HJ-NP-Za-km-z]{20,80}$ ]]; then
  echo "[ERROR] Invalid TLBT wallet address: ${ADDRESS}" >&2
  echo "        Create one at https://talonbit.com" >&2
  exit 1
fi

if ! [[ "$THREADS" =~ ^[1-9][0-9]*$ ]]; then
  echo "[ERROR] Invalid thread count: ${THREADS} (must be a positive integer)" >&2
  exit 1
fi

WORKER="$(printf '%s' "$WORKER" | tr -cd 'A-Za-z0-9._-')"
[[ -z "$WORKER" ]] && WORKER="rig1"

echo "   Wallet:  ${ADDRESS}"
echo "   Worker:  ${WORKER}"
echo "   Threads: ${THREADS}"
echo "============================================================"

if [[ "$DRY_RUN" -eq 1 ]]; then
  echo "[DRY-RUN] stratum+tcp://${POOL} user=${ADDRESS}.${WORKER} threads=${THREADS}"
  exit 0
fi

if command -v cpuminer >/dev/null 2>&1; then
  exec cpuminer -a sha256d -o "stratum+tcp://${POOL}" -u "${ADDRESS}.${WORKER}" -p x -t "${THREADS}"
elif command -v minerd >/dev/null 2>&1; then
  exec minerd -a sha256d -o "stratum+tcp://${POOL}" -u "${ADDRESS}.${WORKER}" -p x -t "${THREADS}"
elif [[ -f "package.json" ]] && grep -q '"name": "talonbit"' package.json && command -v node >/dev/null 2>&1; then
  exec npm run tlbt -- mine --pool "${POOL}" --address "${ADDRESS}" --threads "${THREADS}" --worker "${WORKER}"
else
  echo "[INFO] No cpuminer/minerd binary found in PATH."
  echo "       Install cpuminer-opt (https://github.com/JayDDee/cpuminer-opt/releases) or run:"
  echo "       cpuminer -a sha256d -o stratum+tcp://${POOL} -u ${ADDRESS}.${WORKER} -p x -t ${THREADS}"
  exit 1
fi
