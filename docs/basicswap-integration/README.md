# TalonBit (TLBT) — BasicSwap ($0 Open-Source P2P DEX) Integration Package

**Status:** Ready to submit (external PR not yet opened)

This package contains everything required to integrate **TalonBit (TLBT)** into **BasicSwap DEX** (v0.19.6 conventions) for trustless, zero-fee peer-to-peer cross-chain atomic swaps.

## 1. Exact TalonBit Atomic-Swap Parameters

| Parameter | Value |
| --- | --- |
| **Coin Name** | `TalonBit` |
| **Ticker** | `TLBT` |
| **Decimals / COIN** | `8` (`100,000,000` base units) |
| **Max Supply** | `21,000,000 TLBT` |
| **PoW / Hash Algorithm** | Double SHA-256 (`sha256d`) |
| **P2PKH Address Version Byte** | `0x35` (`53`, Base58Check prefix `N`) |
| **P2SH Address Version Byte** | `0x3f` (`63`, Base58Check prefix `S`) |
| **WIF Private Key Version Byte** | `0xb3` (`179`, Base58Check prefix `T`) |
| **Default HTTP / JSON-RPC Port** | `3456` (`POST /api/rpc` or `POST /`) |
| **Default P2P / Node Port** | `18444` |
| **Default Stratum Pool Port** | `3333` (`pool.talonbit.com:3333`) |
| **Public Seed Node** | `talonbit.com` (`159.89.83.23`) |
| **Public Block Explorer** | https://talonbit.com/explorer |
| **Script Support** | P2PKH, P2SH, `OP_CHECKLOCKTIMEVERIFY` (`0xb1`), `OP_CHECKSEQUENCEVERIFY` (`0xb2`), `OP_IF`/`OP_ELSE`/`OP_ENDIF`, `OP_SHA256`, `OP_HASH160`, `OP_CHECKSIG`, `OP_CHECKMULTISIG` |
| **Supported TX Versions** | `1` (standard & CLTV) and `2` (CSV relative timelocks) |

## 2. Standard HTLC Redeem Script Template

```text
OP_IF
  OP_SHA256 <32-byte-secret-hash> OP_EQUALVERIFY
  OP_DUP OP_HASH160 <20-byte-recipient-pubkeyhash> OP_EQUALVERIFY OP_CHECKSIG
OP_ELSE
  <locktime> OP_CHECKLOCKTIMEVERIFY OP_DROP
  OP_DUP OP_HASH160 <20-byte-refund-pubkeyhash> OP_EQUALVERIFY OP_CHECKSIG
OP_ENDIF
```

- **Funding output:** P2SH `OP_HASH160 <HASH160(redeemScript)> OP_EQUAL` (address begins with `S`).
- **Claim scriptSig:** `<recipient_sig> <recipient_pubkey> <secret_preimage> OP_1 <redeemScript>`
- **Refund scriptSig (after timelock expiry, `sequence < 0xffffffff`):** `<refund_sig> <refund_pubkey> OP_0 <redeemScript>`
- Relative timelock swaps are also supported by substituting `OP_CHECKSEQUENCEVERIFY` and setting `tx.version = 2`.

## 3. JSON-RPC Methods Verified for BasicSwap

All standard UTXO RPC methods required by BasicSwap are implemented in `src/server/rpc.ts` and verified by `tests/rpc.test.ts` and `tests/script.test.ts`:

- Chain: `getblockchaininfo`, `getblockcount`, `getbestblockhash`, `getblockhash`, `getblock`, `getnetworkinfo`, `getmempoolinfo`, `getrawmempool`, `getrawtransaction`, `gettxout`
- Wallet: `getnewaddress`, `validateaddress`, `getbalance`, `getunconfirmedbalance`, `listunspent`, `listtransactions`, `gettransaction`, `sendtoaddress`, `sendmany`, `dumpprivkey`
- Raw TX / Script: `createrawtransaction`, `decoderawtransaction`, `decodescript`, `signrawtransaction`, `signrawtransactionwithkey`, `sendrawtransaction`

## 4. Files Included

- `interface/tlbt.py` — BasicSwap v0.19.6 Python interface skeleton (`TLBTInterface`), chainparams dict, and `Coins.TLBT` enum/config entries.
- `PR-CHECKLIST-AND-DESCRIPTION.md` — Ready-to-submit checklist and pull request text for `basicswap/basicswap`.
