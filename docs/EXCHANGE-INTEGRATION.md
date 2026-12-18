# TalonBit (TLBT) — Exchange & DEX Integration Guide

TalonBit (**TLBT**) is an independent Layer-1 Proof-of-Work (SHA-256d) UTXO blockchain with zero premine, 21,000,000 max supply, 8 decimal places, native P2SH + timelock scripts (`OP_CHECKLOCKTIMEVERIFY` / `OP_CHECKSEQUENCEVERIFY`), a public Block Explorer, a public Stratum v1 mining pool, and standard JSON-RPC 1.0/2.0 support.

## Network & Public Infrastructure

| Item | Value |
| --- | --- |
| **Coin Name / Ticker** | TalonBit / `TLBT` |
| **Consensus / PoW** | Proof-of-Work, double SHA-256 (`sha256d`) |
| **Max Supply / Decimals** | `21,000,000 TLBT` / `8` decimals (`1 TLBT = 100,000,000` base units) |
| **Block Reward / Halving** | `50 TLBT` initial subsidy, halving every `210,000` blocks |
| **Address Versions (Base58Check)** | P2PKH: `0x35` (starts with `N`), P2SH: `0x3f` (starts with `S`), WIF: `0xb3` (starts with `T`) |
| **Website & Console** | https://talonbit.com |
| **Public Block Explorer** | https://talonbit.com/explorer |
| **Public Stratum v1 Pool** | `stratum+tcp://pool.talonbit.com:3333` |
| **Public Seed Node** | `talonbit.com` (`159.89.83.23`) |
| **Source Repository** | https://github.com/jrcarreiro88/talonbit |

## Public Block Explorer (`/explorer`)

- Web UI: `https://talonbit.com/explorer`
  - Direct block link: `https://talonbit.com/explorer?block=<height_or_hash>`
  - Direct transaction link: `https://talonbit.com/explorer?tx=<txid>`
  - Direct address link: `https://talonbit.com/explorer?address=<tlbt_address>`
- Public REST API:
  - `GET /api/explorer/overview?limit=25&offset=0` — chain status, latest blocks, and mempool
  - `GET /api/explorer/search?q=<height|hash|txid|address>` — universal search
  - `GET /api/explorer/address/<address>` — confirmed/pending balance, UTXOs, and full tx history
  - `GET /api/block/<height_or_hash>` — block header and decoded transactions
  - `GET /api/tx/<txid>` — transaction details, inputs, outputs, and raw hex

## JSON-RPC 1.0 / 2.0 Interface

Endpoint: `POST http://127.0.0.1:3456/api/rpc` (or `POST /`)

### Security & Authentication

- **Read-only / mining / relay methods** are available for node monitoring and mining clients.
- **Wallet & signing methods** (`getnewaddress`, `getbalance`, `getunconfirmedbalance`, `listunspent`, `listtransactions`, `gettransaction`, `sendtoaddress`, `sendmany`, `signrawtransaction`, `signrawtransactionwithkey`, `dumpprivkey`) are **strictly protected**:
  - Configure `TLBT_RPC_USER` + `TLBT_RPC_PASS` (HTTP Basic Auth) or `TLBT_RPC_TOKEN` (Bearer token).
  - If no credentials env var is set, wallet methods are restricted strictly to direct loopback (`127.0.0.1` / `::1`) connections; proxied public requests receive `401 Unauthorized`.

### Supported JSON-RPC Methods

- **Blockchain & Network:** `getblockchaininfo`, `getblockcount`, `getbestblockhash`, `getblockhash`, `getblock`, `getdifficulty`, `getnetworkinfo`, `getmininginfo`, `getmempoolinfo`, `getrawmempool`, `getrawtransaction`, `gettxout`
- **Mining:** `getblocktemplate`, `submitblock`, `getwork`
- **Wallet:** `getnewaddress`, `validateaddress`, `getbalance`, `getunconfirmedbalance`, `listunspent`, `listtransactions`, `gettransaction`, `sendtoaddress`, `sendmany`, `dumpprivkey`
- **Raw Transactions & Atomic Swaps:** `createrawtransaction`, `decoderawtransaction`, `decodescript`, `signrawtransaction`, `signrawtransactionwithkey`, `sendrawtransaction`
- **Utility:** `help`

## P2SH & Timelock Atomic-Swap Support

TalonBit natively validates standard P2SH outputs (`OP_HASH160 <20-byte-hash> OP_EQUAL`, Base58Check prefix `0x3f`) and full HTLC redeem scripts including:

- `OP_CHECKLOCKTIMEVERIFY` (`0xb1`) — absolute height or timestamp locktime
- `OP_CHECKSEQUENCEVERIFY` (`0xb2`) — relative block or 512-second time locktime (tx version `2`)
- `OP_IF` / `OP_NOTIF` / `OP_ELSE` / `OP_ENDIF`, `OP_SHA256`, `OP_HASH160`, `OP_RIPEMD160`, `OP_HASH256`, `OP_CHECKSIG`, `OP_CHECKMULTISIG`

See [`docs/basicswap-integration/README.md`](./basicswap-integration/README.md) for the complete BasicSwap DEX integration blueprint.
