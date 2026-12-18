# TalonBit (TLBT)

> **PUBLIC MINING IS LIVE — START MINING TLBT NOW**
>
> The TalonBit (TLBT) Layer-1 Proof-of-Work network is open to public miners worldwide (zero premine, 50 TLBT block reward, 21,000,000 max supply).
>
> - **Website, Wallet & Mining Console:** https://talonbit.com
> - **Public Block Explorer:** https://talonbit.com/explorer
> - **Public Stratum v1 Pool:** `stratum+tcp://pool.talonbit.com:3333`
> - **Public Seed Node:** `talonbit.com` (`159.89.83.23`)
> - **Windows Miner:** https://talonbit.com/downloads/talonbit-miner-windows.bat
> - **macOS / Linux One-Click Miner:**
>   ```bash
>   curl -sSL 'https://talonbit.com/downloads/talonbit-miner-unix.sh' | bash -s -- '<YOUR_TLBT_ADDRESS>' 'pool.talonbit.com' '3333'
>   ```
> - **Exchange & DEX Integration Docs:** [`docs/EXCHANGE-INTEGRATION.md`](./docs/EXCHANGE-INTEGRATION.md)
> - **BasicSwap DEX Integration Package:** [`docs/basicswap-integration/README.md`](./docs/basicswap-integration/README.md)

---

## Overview

**TalonBit (TLBT)** is an independent Layer-1 Proof-of-Work (SHA-256d) UTXO blockchain written in TypeScript. Monetary policy, reward schedule, halving, address prefixes, and difficulty rules live in `chainparams.ts`.

- **Max Supply:** 21,000,000 TLBT (8 decimal places, integer base units: `1 TLBT = 100,000,000`)
- **Initial Block Subsidy:** 50 TLBT per block, halving every 210,000 blocks
- **Addresses (Base58Check):** P2PKH `0x35` (`N...`), P2SH `0x3f` (`S...`), WIF `0xb3` (`T...`)
- **Script Engine:** P2PKH, P2SH, `OP_CHECKLOCKTIMEVERIFY` (CLTV), `OP_CHECKSEQUENCEVERIFY` (CSV), `OP_IF`/`OP_ELSE`/`OP_ENDIF`, `OP_SHA256`, `OP_HASH160`, `OP_CHECKSIG`, `OP_CHECKMULTISIG` (ready for cross-chain HTLC atomic swaps)
- **Public Block Explorer:** Dedicated `/explorer` route with live block, transaction, mempool, and address lookup
- **Mining Modes:** Browser Web Worker, multi-thread CPU, public Stratum v1 PPLNS pool (`:3333`), and JSON-RPC (`getmininginfo`, `getblocktemplate`, `submitblock`, `getwork`)
- **Standard JSON-RPC 1.0/2.0:** Full blockchain, wallet, and raw-transaction RPC methods with Basic/Bearer/loopback authentication for sensitive wallet endpoints

## Quick Start (Local Node & Tests)

```bash
npm install
npm test
npm run build
npm start
```

Open `http://localhost:3456` for the wallet & mining console and `http://localhost:3456/explorer` for the block explorer.

## CLI

```bash
# Create a new TLBT wallet
npm run tlbt -- wallet new

# Start a standalone node + Stratum pool
npm run tlbt -- node --port 18444 --stratum 3333

# Mine with CPU threads to the public pool
npm run tlbt -- mine --pool pool.talonbit.com:3333 --address <YOUR_TLBT_ADDRESS> --threads 4
```

## License

ISC
