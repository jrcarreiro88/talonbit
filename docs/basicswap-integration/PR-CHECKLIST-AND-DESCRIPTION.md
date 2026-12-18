# BasicSwap Upstream PR Checklist & Description (TalonBit — TLBT)

**Status:** Ready to submit (not yet submitted to `basicswap/basicswap`)

## Pre-Submission Checklist

- [x] TalonBit node implements P2SH (`OP_HASH160 <20B> OP_EQUAL`, Base58Check prefix `0x3f`)
- [x] TalonBit node implements `OP_CHECKLOCKTIMEVERIFY` (`0xb1`) and `OP_CHECKSEQUENCEVERIFY` (`0xb2`)
- [x] TalonBit node validates HTLC claim (secret preimage + recipient signature) and refund (after CLTV/CSV expiry) in automated tests (`tests/script.test.ts`)
- [x] TalonBit node exposes standard JSON-RPC 1.0/2.0 wallet and raw-transaction methods (`tests/rpc.test.ts`)
- [x] Public Block Explorer live at https://talonbit.com/explorer
- [x] Public Stratum pool live at `stratum+tcp://pool.talonbit.com:3333` and public source code at https://github.com/jrcarreiro88/talonbit
- [ ] Fork `basicswap/basicswap`, wire `interface/tlbt.py` into `basicswap/chainparams.py` and `basicswap/interface/__init__.py`, and run BasicSwap's local swap test harness
- [ ] Open PR against `basicswap/basicswap`

---

## Ready-to-Submit PR Description

**Title:** `Add TalonBit (TLBT) UTXO atomic-swap coin interface`

**Body:**
```markdown
### Summary
This PR adds support for **TalonBit (TLBT)**, an open-source Layer-1 Proof-of-Work (SHA-256d) UTXO coin with native P2SH, `OP_CHECKLOCKTIMEVERIFY`, and `OP_CHECKSEQUENCEVERIFY` support.

### Coin Specifications
- **Name / Ticker:** TalonBit (`TLBT`)
- **PoW Algorithm:** Double SHA-256 (`sha256d`)
- **Decimals / Max Supply:** 8 decimals / 21,000,000 TLBT (zero premine)
- **Address Prefixes (Base58Check):** P2PKH `0x35` (`N...`), P2SH `0x3f` (`S...`), WIF `0xb3` (`T...`)
- **JSON-RPC:** Standard UTXO JSON-RPC 1.0/2.0 (`getblockchaininfo`, `getnewaddress`, `validateaddress`, `getbalance`, `listunspent`, `createrawtransaction`, `decoderawtransaction`, `decodescript`, `signrawtransactionwithkey`, `sendrawtransaction`, `gettxout`, etc.)
- **Atomic-Swap Script Support:** P2SH HTLC with `OP_IF`/`OP_ELSE`/`OP_ENDIF`, `OP_SHA256`/`OP_HASH160`, `OP_CHECKLOCKTIMEVERIFY`, and `OP_CHECKSEQUENCEVERIFY`

### Links
- Website: https://talonbit.com
- Public Block Explorer: https://talonbit.com/explorer
- Source Code: https://github.com/jrcarreiro88/talonbit
- Integration Docs: https://github.com/jrcarreiro88/talonbit/tree/main/docs/basicswap-integration
```
