# TalonBit (TLBT) — Exchange & Node Integration Guide

This technical guide documents how to build, run, inspect, and integrate a **TalonBit (`TLBT`)** node for exchanges, mining pools, block explorers, and infrastructure operators.

---

## 1. Network & Consensus Specification

All consensus constants are defined in [`chainparams.ts`](../chainparams.ts):

| Field | Value |
| --- | --- |
| Coin Name | **TalonBit** |
| Ticker | **TLBT** |
| Consensus | **SHA-256d Proof-of-Work** (double SHA-256) |
| Ledger Model | **UTXO** (legacy P2PKH transaction & block serialization, secp256k1 ECDSA) |
| Decimals | **8** (`1 TLBT = 100,000,000` base units) |
| Max Supply | **21,000,000 TLBT** (`2,100,000,000,000,000` base units) |
| Initial Block Reward | **50 TLBT** (`5,000,000,000` base units) |
| Halving Interval | **210,000 blocks** |
| Target Block Time (current `chainparams.ts`) | **2 seconds** |
| Difficulty Adjustment Interval | **20 blocks** |
| Initial Compact Target (`initialBits`) | `0x1e14f8b5` (`powLimitBits: 0x1e53e2d6`, `powFloorBits: 0x1e0431bd`) |
| Coinbase Maturity (current `chainparams.ts`) | **1 confirmation** |
| Dust Threshold | `546` base units (`0.00000546 TLBT`) |
| Minimum Relay Fee | `0` base units |
| Max Block Size / Max Block Txs | `500,000` bytes / `100` transactions |
| Address Encoding | **Base58Check P2PKH**, version byte `0x35` (prefix `N`) |
| Private Key Encoding | **Base58Check WIF**, version byte `0xb3` (prefix `T`) |
| Genesis Hash (live node) | `0000059305b570fa4e0336e98d5e624c7c23c71f9cd26656365f782d6ff943d4` |
| Genesis Timestamp | `1797595200` (2026-12-18) |

---

## 2. Public Endpoints & Ports

| Service | Endpoint / Port |
| --- | --- |
| Official Website & Web Console | `https://talonbit.com` |
| Live Status API | `https://talonbit.com/api/status` |
| Stratum Mining Pool | `stratum+tcp://pool.talonbit.com:3333` (PPLNS, 40-share window) |
| Default HTTP Console & API Port | `3456` |
| Default P2P Node Sync Port | `18444` (mapped to HTTP sync in `docker-compose.yml`) |
| Default Stratum Port | `3333` |
| Default WebSocket Port | `18446` |
| Seed Host | `159.89.83.23` |

---

## 3. Building & Running a Node

### Option A: Docker Compose (Recommended)

```bash
git clone https://github.com/jrcarreiro88/talonbit.git
cd talonbit
docker compose up -d --build
```

- Chain state persists in the `talonbit-data` Docker volume (`/app/.pglite`).
- Environment variables:
  - `TLBT_STRATUM_HOST` (default `127.0.0.1`; set `0.0.0.0` inside container)
  - `TLBT_STRATUM_PORT` (default `3333`)
  - `TLBT_PEERS` (comma-separated HTTP/HTTPS peer URLs, e.g. `https://talonbit.com`)

### Option B: Ubuntu VPS Automated Setup

```bash
sudo bash deploy/setup-mainnet-vps.sh
```

### Option C: From Source (Node.js 20+)

```bash
npm install
npm run build
npm start
# Run unit & integration tests:
npm test
# CLI wallet / node utility:
npm run tlbt -- --help
```

---

## 4. REST API Reference

Base URL (local): `http://127.0.0.1:3456` · Public: `https://talonbit.com`

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/api/status` | Chain height, tip hash, genesis hash, bits, difficulty, subsidy, issued supply, max supply, mempool size, stratum info |
| `GET` | `/api/blocks?limit=20` | Latest blocks (up to 100) |
| `GET` | `/api/block/:heightOrHash` | Full block details by height or block hash |
| `GET` | `/api/tx/:txid` | Transaction details by txid |
| `GET` | `/api/balance/:address` | Confirmed and pending balance (base units) |
| `GET` | `/api/utxos/:address` | Unspent transaction outputs (UTXOs) for an address |
| `GET` | `/api/address/:address` | Combined balance and UTXO list |
| `GET` | `/api/mempool` | Pending mempool transactions |
| `GET` | `/api/p2p/status` | Peer sync status (`height`, `tip`, `chainwork`, `genesis`) |
| `GET` | `/api/p2p/blocks?fromHeight=0` | Export serialized blocks from a given height |
| `POST` | `/api/tx` | Broadcast a locally signed raw transaction (`{ "hex": "..." }`) |
| `POST` | `/api/block` | Submit a serialized block (`{ "hex": "..." }`) |
| `GET` | `/api/events` | Server-Sent Events (SSE) stream for live chain updates |

---

## 5. JSON-RPC Endpoint (`POST /api/rpc`)

Currently implemented JSON-RPC methods:
- `getmininginfo`
- `getblocktemplate`
- `submitblock`
- `getwork`
- `help`

Example:
```bash
curl -sS -X POST https://talonbit.com/api/rpc \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"1.0","id":"1","method":"getmininginfo","params":[]}'
```

---

## 6. Wallet & Exchange Daemon Integration Notes

- **Key Management:** The current reference node is non-custodial by design — private keys are held client-side (browser or CLI `data-cli/wallets.json`) and only signed raw hex transactions are submitted via `POST /api/tx`.
- **Standard Exchange Daemon Compatibility:** Exchanges requiring a custodial hot-wallet daemon with authenticated JSON-RPC methods (`getnewaddress`, `sendtoaddress`, `listtransactions`, `listsinceblock`, `getblockcount`, `getblockchaininfo`, `getblockhash`, `getblock`, `getrawtransaction`, `sendrawtransaction`, `validateaddress`, `getbalance`, `listunspent`) can integrate either:
  1. Using standard UTXO client-side signing against `/api/utxos/:address`, `/api/block/:height`, and `POST /api/tx`, **or**
  2. Via the upcoming TalonBit Exchange RPC Compatibility Layer (HTTP Basic Auth + watch-only deposit indexing + dedicated `/explorer` routes).

---

## 7. Contact

- Official Website: [https://talonbit.com](https://talonbit.com)
- Source Code: [https://github.com/jrcarreiro88/talonbit](https://github.com/jrcarreiro88/talonbit)
- Technical Contact: `newenglandus@gmail.com`
