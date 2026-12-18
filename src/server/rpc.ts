import { ChainError } from "../core/chain";
import {
  addressFromScript,
  blockHex,
  createWallet,
  disassembleScript,
  importWif,
  isCoinbase,
  isP2pkh,
  isP2sh,
  opReturnScript,
  p2shAddressFromScript,
  scriptForAddress,
  signInput,
  txFromHex,
  txHex,
  txidOf,
  validateAddressInfo,
  verifySpend,
  type Block,
  type Transaction,
  type TxOutput,
  type WalletKeys,
} from "../core/coins";
import { bitsToTarget, difficultyFromTarget, fromHex, toHex } from "../core/primitives";
import { buildPayment } from "../core/wallet";
import type { NodeHandle } from "./service";

export class RpcError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
    this.name = "RpcError";
  }
}

export const WALLET_RPC_METHODS = new Set([
  "getnewaddress",
  "getbalance",
  "getunconfirmedbalance",
  "listunspent",
  "listtransactions",
  "gettransaction",
  "sendtoaddress",
  "sendmany",
  "signrawtransaction",
  "signrawtransactionwithkey",
  "dumpprivkey",
]);

function satsToCoins(sats: bigint): number {
  return Number(sats) / 1e8;
}

function coinsToSats(amount: unknown): bigint {
  if (typeof amount === "string") {
    const clean = amount.trim();
    if (!/^[0-9]+(.[0-9]{1,8})?$/.test(clean)) throw new RpcError(-3, "valor inválido");
    const [whole, frac = ""] = clean.split(".");
    return BigInt(whole) * 100_000_000n + BigInt(frac.padEnd(8, "0"));
  }
  if (typeof amount === "number" && Number.isFinite(amount) && amount >= 0) {
    return BigInt(Math.round(amount * 1e8));
  }
  throw new RpcError(-3, "valor inválido");
}

function scriptTypeOf(script: Uint8Array): string {
  if (isP2pkh(script)) return "pubkeyhash";
  if (isP2sh(script)) return "scripthash";
  if (script.length > 0 && script[0] === 0x6a) return "nulldata";
  return "nonstandard";
}

function decodeTxObject(tx: Transaction, node: NodeHandle) {
  const hex = txHex(tx);
  const txid = txidOf(tx);
  const size = hex.length / 2;
  return {
    txid,
    hash: txid,
    version: tx.version,
    size,
    vsize: size,
    weight: size * 4,
    locktime: tx.locktime,
    vin: tx.inputs.map((inp) =>
      isCoinbase(tx)
        ? {
            coinbase: toHex(inp.scriptSig),
            sequence: inp.sequence >>> 0,
          }
        : {
            txid: inp.prevTxId,
            vout: inp.vout,
            scriptSig: {
              asm: disassembleScript(inp.scriptSig),
              hex: toHex(inp.scriptSig),
            },
            sequence: inp.sequence >>> 0,
          },
    ),
    vout: tx.outputs.map((out, n) => {
      const addr = addressFromScript(out.scriptPubKey, node.chain.params);
      const type = scriptTypeOf(out.scriptPubKey);
      return {
        value: satsToCoins(out.value),
        n,
        scriptPubKey: {
          asm: disassembleScript(out.scriptPubKey),
          hex: toHex(out.scriptPubKey),
          type,
          ...(addr ? { address: addr, addresses: [addr], reqSigs: 1 } : {}),
        },
      };
    }),
  };
}

function formatBlock(block: Block, node: NodeHandle, verbosity: number) {
  if (verbosity === 0) return blockHex(block);
  const hex = blockHex(block);
  const size = hex.length / 2;
  const confirmations = node.chain.main[block.height]?.hash === block.hash ? node.chain.height - block.height + 1 : -1;
  const nextBlock = node.chain.main[block.height + 1];
  const base = {
    hash: block.hash,
    confirmations,
    size,
    strippedsize: size,
    weight: size * 4,
    height: block.height,
    version: block.header.version,
    versionHex: block.header.version.toString(16).padStart(8, "0"),
    merkleroot: block.header.merkleRoot,
    time: block.header.timestamp,
    mediantime: block.header.timestamp,
    nonce: block.header.nonce,
    bits: block.header.bits.toString(16).padStart(8, "0"),
    difficulty: difficultyFromTarget(bitsToTarget(block.header.bits)),
    chainwork: node.chain.totalWork.toString(16).padStart(64, "0"),
    nTx: block.transactions.length,
    ...(block.height > 0 ? { previousblockhash: block.header.prevHash } : {}),
    ...(nextBlock ? { nextblockhash: nextBlock.hash } : {}),
  };
  if (verbosity >= 2) {
    return {
      ...base,
      tx: block.transactions.map((tx) => decodeTxObject(tx, node)),
    };
  }
  return {
    ...base,
    tx: block.transactions.map((tx) => txidOf(tx)),
  };
}

function walletAddressSet(node: NodeHandle): Set<string> {
  return new Set(node.walletKeys.map((k) => k.address));
}

function walletKeyMap(node: NodeHandle): Map<string, WalletKeys> {
  return new Map(node.walletKeys.map((k) => [k.address, k]));
}

export async function executeStandardRpc(node: NodeHandle, method: string, params: unknown[]): Promise<unknown> {
  const chain = node.chain;
  const cp = chain.params;

  switch (method) {
    // --- Blockchain / Network ---
    case "getblockchaininfo": {
      const tip = chain.tip;
      const bits = chain.nextBits();
      return {
        chain: "main",
        ticker: cp.ticker,
        blocks: chain.height,
        headers: chain.height,
        bestblockhash: tip.hash,
        difficulty: difficultyFromTarget(bitsToTarget(bits)),
        mediantime: tip.header.timestamp,
        verificationprogress: 1,
        initialblockdownload: false,
        chainwork: chain.totalWork.toString(16).padStart(64, "0"),
        pruned: false,
        softforks: {
          p2sh: { type: "buried", active: true, height: 0 },
          cltv: { type: "buried", active: true, height: 0 },
          csv: { type: "buried", active: true, height: 0 },
        },
      };
    }

    case "getblockcount":
      return chain.height;

    case "getbestblockhash":
      return chain.tip.hash;

    case "getblockhash": {
      const height = Number(params[0]);
      if (!Number.isInteger(height) || height < 0 || height > chain.height) {
        throw new RpcError(-8, "altura de bloco fora do intervalo");
      }
      return chain.main[height].hash;
    }

    case "getblock": {
      const id = String(params[0] ?? "");
      const verbosity =
        params[1] === undefined
          ? 1
          : typeof params[1] === "boolean"
            ? params[1]
              ? 1
              : 0
            : Number(params[1]);
      const block = /^d+$/.test(id) ? chain.main[Number(id)] : chain.blocks.get(id);
      if (!block) throw new RpcError(-5, "bloco não encontrado");
      return formatBlock(block, node, Number.isFinite(verbosity) ? verbosity : 1);
    }

    case "getdifficulty":
      return difficultyFromTarget(bitsToTarget(chain.nextBits()));

    case "getnetworkinfo":
      return {
        version: 10000,
        subversion: "/TalonBit:1.0.0/",
        protocolversion: 70016,
        connections: node.peers.length,
        networkactive: true,
        networks: [{ name: "ipv4", limited: false, reachable: true }],
        relayfee: satsToCoins(cp.minRelayFeeSats),
        warnings: "",
      };

    case "getmempoolinfo": {
      let bytes = 0;
      for (const entry of chain.mempool.values()) bytes += entry.size;
      return {
        loaded: true,
        size: chain.mempool.size,
        bytes,
        usage: bytes * 2,
        maxmempool: cp.maxMempoolTxs,
        mempoolminfee: satsToCoins(cp.minRelayFeeSats),
      };
    }

    case "getrawmempool": {
      const verbose = Boolean(params[0]);
      if (!verbose) return [...chain.mempool.keys()];
      const out: Record<string, unknown> = {};
      for (const [txid, entry] of chain.mempool.entries()) {
        out[txid] = {
          size: entry.size,
          vsize: entry.size,
          fee: satsToCoins(entry.fee),
          time: entry.time,
          height: chain.height,
        };
      }
      return out;
    }

    case "getrawtransaction": {
      const txid = String(params[0] ?? "").trim();
      const verbose = Boolean(params[1]);
      const indexed = chain.txIndex.get(txid);
      const mem = chain.mempool.get(txid);
      const tx = indexed?.tx ?? mem?.tx;
      if (!tx) throw new RpcError(-5, "transação não encontrada");
      const hex = txHex(tx);
      if (!verbose) return hex;
      const decoded = decodeTxObject(tx, node);
      const block = indexed ? chain.main[indexed.height] : undefined;
      return {
        hex,
        ...decoded,
        ...(block
          ? {
              blockhash: block.hash,
              confirmations: chain.height - indexed!.height + 1,
              time: block.header.timestamp,
              blocktime: block.header.timestamp,
            }
          : { confirmations: 0, time: mem?.time ?? 0 }),
      };
    }

    case "gettxout": {
      const txid = String(params[0] ?? "").trim();
      const vout = Number(params[1]);
      const includeMempool = params[2] === undefined ? true : Boolean(params[2]);
      if (!txid || !Number.isInteger(vout) || vout < 0) throw new RpcError(-3, "parâmetros inválidos");
      const key = `${txid}:${vout}`;
      const utxo = chain.utxo.get(key);
      if (utxo) {
        // If spent in mempool and includeMempool is true, return null
        if (includeMempool) {
          for (const entry of chain.mempool.values()) {
            if (entry.tx.inputs.some((inp) => inp.prevTxId === txid && inp.vout === vout)) return null;
          }
        }
        const addr = addressFromScript(utxo.scriptPubKey, cp);
        return {
          bestblock: chain.tip.hash,
          confirmations: chain.height - utxo.height + 1,
          value: satsToCoins(utxo.value),
          scriptPubKey: {
            asm: disassembleScript(utxo.scriptPubKey),
            hex: toHex(utxo.scriptPubKey),
            type: scriptTypeOf(utxo.scriptPubKey),
            ...(addr ? { address: addr, addresses: [addr], reqSigs: 1 } : {}),
          },
          coinbase: utxo.coinbase,
        };
      }
      if (includeMempool) {
        const mem = chain.mempool.get(txid);
        const out = mem?.tx.outputs[vout];
        if (out) {
          const addr = addressFromScript(out.scriptPubKey, cp);
          return {
            bestblock: chain.tip.hash,
            confirmations: 0,
            value: satsToCoins(out.value),
            scriptPubKey: {
              asm: disassembleScript(out.scriptPubKey),
              hex: toHex(out.scriptPubKey),
              type: scriptTypeOf(out.scriptPubKey),
              ...(addr ? { address: addr, addresses: [addr], reqSigs: 1 } : {}),
            },
            coinbase: false,
          };
        }
      }
      return null;
    }

    // --- Address & Script ---
    case "validateaddress": {
      const address = String(params[0] ?? "");
      return validateAddressInfo(address, cp);
    }

    case "decodescript": {
      const hex = String(params[0] ?? "").trim();
      if (!/^[0-9a-fA-F]*$/.test(hex) || hex.length % 2 !== 0) {
        throw new RpcError(-22, "script hex inválido");
      }
      const script = fromHex(hex);
      const type = scriptTypeOf(script);
      const addr = addressFromScript(script, cp);
      const p2sh = p2shAddressFromScript(script, cp);
      return {
        asm: disassembleScript(script),
        type,
        ...(addr ? { reqSigs: 1, addresses: [addr], address: addr } : {}),
        p2sh,
      };
    }

    // --- Raw Transactions ---
    case "createrawtransaction": {
      const rawInputs = params[0];
      const rawOutputs = params[1];
      const locktime = params[2] === undefined ? 0 : Number(params[2]);
      if (!Array.isArray(rawInputs)) throw new RpcError(-3, "inputs deve ser uma lista");
      if (!Number.isInteger(locktime) || locktime < 0 || locktime > 0xffffffff) {
        throw new RpcError(-3, "locktime inválido");
      }
      const inputs = rawInputs.map((item) => {
        if (!item || typeof item !== "object") throw new RpcError(-3, "entrada inválida");
        const rec = item as Record<string, unknown>;
        const txid = String(rec.txid ?? "").trim();
        const vout = Number(rec.vout);
        const sequence = rec.sequence === undefined ? (locktime > 0 ? 0xfffffffe : 0xffffffff) : Number(rec.sequence);
        if (!/^[0-9a-fA-F]{64}$/.test(txid) || !Number.isInteger(vout) || vout < 0) {
          throw new RpcError(-3, "txid ou vout inválido");
        }
        return {
          prevTxId: txid.toLowerCase(),
          vout,
          scriptSig: new Uint8Array(),
          sequence: sequence >>> 0,
        };
      });

      const outputs: TxOutput[] = [];
      const addOutputMap = (obj: Record<string, unknown>) => {
        for (const [key, val] of Object.entries(obj)) {
          if (key === "data") {
            const dataHex = String(val ?? "");
            outputs.push({ value: 0n, scriptPubKey: opReturnScript(fromHex(dataHex)) });
          } else {
            outputs.push({ value: coinsToSats(val), scriptPubKey: scriptForAddress(key, cp) });
          }
        }
      };

      if (Array.isArray(rawOutputs)) {
        for (const entry of rawOutputs) {
          if (!entry || typeof entry !== "object") throw new RpcError(-3, "saída inválida");
          addOutputMap(entry as Record<string, unknown>);
        }
      } else if (rawOutputs && typeof rawOutputs === "object") {
        addOutputMap(rawOutputs as Record<string, unknown>);
      } else {
        throw new RpcError(-3, "outputs inválido");
      }

      const tx: Transaction = {
        version: inputs.some((i) => i.sequence < 0xfffffffe) ? 2 : 1,
        inputs,
        outputs,
        locktime: locktime >>> 0,
      };
      return txHex(tx);
    }

    case "decoderawtransaction": {
      const hex = String(params[0] ?? "").trim();
      if (!hex || !/^[0-9a-fA-F]+$/.test(hex) || hex.length % 2 !== 0) {
        throw new RpcError(-22, "transação hex inválida");
      }
      const tx = txFromHex(hex);
      return decodeTxObject(tx, node);
    }

    case "signrawtransaction":
    case "signrawtransactionwithkey": {
      const hex = String(params[0] ?? "").trim();
      const tx = txFromHex(hex);
      const privkeysParam = method === "signrawtransactionwithkey" ? params[1] : params[2];
      const prevtxsParam = method === "signrawtransactionwithkey" ? params[2] : params[1];

      const keyRing = new Map<string, WalletKeys>();
      if (method === "signrawtransaction") {
        for (const k of node.walletKeys) keyRing.set(k.address, k);
      }
      if (Array.isArray(privkeysParam)) {
        for (const wif of privkeysParam) {
          const imported = importWif(String(wif), cp);
          keyRing.set(imported.address, imported);
        }
      }

      const prevOverrides = new Map<string, { scriptPubKey: Uint8Array; redeemScript?: Uint8Array }>();
      if (Array.isArray(prevtxsParam)) {
        for (const item of prevtxsParam) {
          if (!item || typeof item !== "object") continue;
          const rec = item as Record<string, unknown>;
          const prevTxId = String(rec.txid ?? "").toLowerCase();
          const vout = Number(rec.vout);
          const spk = typeof rec.scriptPubKey === "string" ? fromHex(rec.scriptPubKey) : null;
          const rs = typeof rec.redeemScript === "string" ? fromHex(rec.redeemScript) : undefined;
          if (prevTxId && Number.isInteger(vout) && spk) {
            prevOverrides.set(`${prevTxId}:${vout}`, { scriptPubKey: spk, redeemScript: rs });
          }
        }
      }

      let allSigned = true;
      const errors: { txid: string; vout: number; error: string }[] = [];
      const signedInputs = tx.inputs.map((inp) => ({ ...inp }));
      const workingTx: Transaction = { ...tx, inputs: signedInputs };

      for (let i = 0; i < workingTx.inputs.length; i++) {
        const inp = workingTx.inputs[i];
        const key = `${inp.prevTxId}:${inp.vout}`;
        const override = prevOverrides.get(key);
        const utxo = chain.utxo.get(key);
        const prevScript = override?.scriptPubKey ?? utxo?.scriptPubKey;
        if (!prevScript) {
          allSigned = false;
          errors.push({ txid: inp.prevTxId, vout: inp.vout, error: "saída anterior não encontrada" });
          continue;
        }
        const addr = addressFromScript(prevScript, cp);
        const keyEntry = addr ? keyRing.get(addr) : undefined;
        if (isP2pkh(prevScript) && keyEntry) {
          workingTx.inputs[i].scriptSig = signInput(workingTx, i, keyEntry.secret, prevScript);
          if (!verifySpend(workingTx, i, prevScript)) {
            allSigned = false;
            errors.push({ txid: inp.prevTxId, vout: inp.vout, error: "falha na verificação da assinatura" });
          }
        } else {
          if (!verifySpend(workingTx, i, prevScript)) {
            allSigned = false;
            errors.push({ txid: inp.prevTxId, vout: inp.vout, error: "chave privada ausente ou script não assinado" });
          }
        }
      }

      return {
        hex: txHex(workingTx),
        complete: allSigned,
        ...(errors.length > 0 ? { errors } : {}),
      };
    }

    case "sendrawtransaction": {
      const hex = String(params[0] ?? "").trim();
      if (!hex || !/^[0-9a-fA-F]+$/.test(hex) || hex.length % 2 !== 0) {
        throw new RpcError(-22, "transação hex inválida");
      }
      return await node.acceptTx(hex);
    }

    // --- Wallet ---
    case "getnewaddress": {
      const key = createWallet(cp);
      node.walletKeys.push(key);
      await node.save();
      return key.address;
    }

    case "dumpprivkey": {
      const address = String(params[0] ?? "").trim();
      const found = walletKeyMap(node).get(address);
      if (!found) throw new RpcError(-4, "chave privada não encontrada na carteira do nó");
      return found.wif;
    }

    case "getbalance": {
      const minconf = params[1] === undefined ? 1 : Math.max(0, Math.floor(Number(params[1]) || 0));
      const addrs = walletAddressSet(node);
      let total = 0n;
      for (const utxo of chain.utxo.values()) {
        if (!utxo.address || !addrs.has(utxo.address)) continue;
        const conf = chain.height - utxo.height + 1;
        if (conf >= minconf) total += utxo.value;
      }
      if (minconf === 0) {
        for (const entry of chain.mempool.values()) {
          for (const out of entry.tx.outputs) {
            const addr = addressFromScript(out.scriptPubKey, cp);
            if (addr && addrs.has(addr)) total += out.value;
          }
          for (const inp of entry.tx.inputs) {
            const prev = chain.utxo.get(`${inp.prevTxId}:${inp.vout}`);
            if (prev?.address && addrs.has(prev.address)) total -= prev.value;
          }
        }
      }
      return satsToCoins(total);
    }

    case "getunconfirmedbalance": {
      const addrs = walletAddressSet(node);
      let unconfirmed = 0n;
      for (const entry of chain.mempool.values()) {
        for (const out of entry.tx.outputs) {
          const addr = addressFromScript(out.scriptPubKey, cp);
          if (addr && addrs.has(addr)) unconfirmed += out.value;
        }
      }
      return satsToCoins(unconfirmed);
    }

    case "listunspent": {
      const minconf = params[0] === undefined ? 1 : Math.max(0, Math.floor(Number(params[0]) || 0));
      const maxconf = params[1] === undefined ? 9_999_999 : Math.floor(Number(params[1]) || 9_999_999);
      const filter = Array.isArray(params[2]) && params[2].length > 0 ? new Set(params[2].map(String)) : walletAddressSet(node);

      const list: unknown[] = [];
      for (const utxo of chain.utxo.values()) {
        if (!utxo.address || !filter.has(utxo.address)) continue;
        const confirmations = chain.height - utxo.height + 1;
        if (confirmations < minconf || confirmations > maxconf) continue;
        list.push({
          txid: utxo.txid,
          vout: utxo.vout,
          address: utxo.address,
          scriptPubKey: toHex(utxo.scriptPubKey),
          amount: satsToCoins(utxo.value),
          confirmations,
          spendable: walletAddressSet(node).has(utxo.address),
          solvable: true,
          safe: true,
        });
      }
      return list;
    }

    case "listtransactions": {
      const count = params[1] === undefined ? 10 : Math.max(1, Math.min(200, Math.floor(Number(params[1]) || 10)));
      const skip = params[2] === undefined ? 0 : Math.max(0, Math.floor(Number(params[2]) || 0));
      const addrs = walletAddressSet(node);
      const results: unknown[] = [];

      const inspectTx = (tx: Transaction, height: number | null, blockHash: string | null, time: number) => {
        const txid = txidOf(tx);
        const confirmations = height === null ? 0 : chain.height - height + 1;
        let received = 0n;
        let sent = 0n;
        let primaryAddr: string | null = null;
        for (const out of tx.outputs) {
          const a = addressFromScript(out.scriptPubKey, cp);
          if (a && addrs.has(a)) {
            received += out.value;
            primaryAddr ??= a;
          }
        }
        if (!isCoinbase(tx)) {
          for (const inp of tx.inputs) {
            const prev = chain.txIndex.get(inp.prevTxId)?.tx.outputs[inp.vout];
            if (prev) {
              const a = addressFromScript(prev.scriptPubKey, cp);
              if (a && addrs.has(a)) {
                sent += prev.value;
                primaryAddr ??= a;
              }
            }
          }
        }
        if (received === 0n && sent === 0n) return;
        const net = received - sent;
        results.push({
          address: primaryAddr,
          category: isCoinbase(tx) ? "generate" : net >= 0n ? "receive" : "send",
          amount: satsToCoins(net),
          confirmations,
          txid,
          time,
          ...(blockHash ? { blockhash: blockHash } : {}),
        });
      };

      for (const entry of chain.mempool.values()) inspectTx(entry.tx, null, null, entry.time);
      for (let h = chain.main.length - 1; h >= 0; h--) {
        const block = chain.main[h];
        for (const tx of block.transactions) inspectTx(tx, block.height, block.hash, block.header.timestamp);
      }
      return results.slice(skip, skip + count);
    }

    case "gettransaction": {
      const txid = String(params[0] ?? "").trim();
      const indexed = chain.txIndex.get(txid);
      const mem = chain.mempool.get(txid);
      const tx = indexed?.tx ?? mem?.tx;
      if (!tx) throw new RpcError(-5, "transação não encontrada");
      const addrs = walletAddressSet(node);
      let net = 0n;
      for (const out of tx.outputs) {
        const a = addressFromScript(out.scriptPubKey, cp);
        if (a && addrs.has(a)) net += out.value;
      }
      if (!isCoinbase(tx)) {
        for (const inp of tx.inputs) {
          const prev = chain.txIndex.get(inp.prevTxId)?.tx.outputs[inp.vout];
          if (prev) {
            const a = addressFromScript(prev.scriptPubKey, cp);
            if (a && addrs.has(a)) net -= prev.value;
          }
        }
      }
      const block = indexed ? chain.main[indexed.height] : undefined;
      return {
        amount: satsToCoins(net),
        confirmations: indexed ? chain.height - indexed.height + 1 : 0,
        ...(block ? { blockhash: block.hash, blocktime: block.header.timestamp } : {}),
        txid,
        time: block?.header.timestamp ?? mem?.time ?? 0,
        hex: txHex(tx),
      };
    }

    case "sendtoaddress": {
      const address = String(params[0] ?? "").trim();
      const amountSats = coinsToSats(params[1]);
      if (amountSats <= 0n) throw new RpcError(-3, "valor deve ser positivo");
      scriptForAddress(address, cp);
      return await sendFromNodeWallet(node, [{ address, value: amountSats }]);
    }

    case "sendmany": {
      const amounts = params[1];
      if (!amounts || typeof amounts !== "object" || Array.isArray(amounts)) {
        throw new RpcError(-3, "amounts deve ser um objeto { endereco: valor }");
      }
      const targets = Object.entries(amounts as Record<string, unknown>).map(([address, val]) => {
        scriptForAddress(address, cp);
        const value = coinsToSats(val);
        if (value <= 0n) throw new RpcError(-3, "valor deve ser positivo");
        return { address, value };
      });
      if (targets.length === 0) throw new RpcError(-3, "informe ao menos um destinatário");
      return await sendFromNodeWallet(node, targets);
    }

    default:
      return undefined;
  }
}

async function sendFromNodeWallet(node: NodeHandle, targets: { address: string; value: bigint }[]): Promise<string> {
  const cp = node.chain.params;
  const keyMap = walletKeyMap(node);
  if (keyMap.size === 0) throw new RpcError(-6, "carteira do nó vazia — gere um endereço com getnewaddress");
  const fee = cp.minRelayFeeSats > 0n ? cp.minRelayFeeSats : 1000n;
  const need = targets.reduce((s, t) => s + t.value, fee);

  // Collect all spendable UTXOs owned by node wallet keys (skip already spent in mempool)
  const spentInMempool = new Set<string>();
  for (const entry of node.chain.mempool.values()) {
    for (const inp of entry.tx.inputs) spentInMempool.add(`${inp.prevTxId}:${inp.vout}`);
  }

  const ownedUtxos = [...node.chain.utxo.values()].filter(
    (u) =>
      u.address &&
      keyMap.has(u.address) &&
      !spentInMempool.has(`${u.txid}:${u.vout}`) &&
      (!u.coinbase || node.chain.height + 1 - u.height >= cp.coinbaseMaturity),
  );

  // If a single key covers it, use buildPayment; otherwise sign multi-key inputs directly
  ownedUtxos.sort((a, b) => (a.value < b.value ? -1 : a.value > b.value ? 1 : 0));
  const selected: typeof ownedUtxos = [];
  let have = 0n;
  for (const u of ownedUtxos) {
    selected.push(u);
    have += u.value;
    if (have >= need) break;
  }
  if (have < need) throw new RpcError(-6, "saldo insuficiente na carteira do nó");

  const changeAddress = node.walletKeys[0].address;
  if (selected.every((u) => u.address === selected[0].address)) {
    const key = keyMap.get(selected[0].address!)!;
    const tx = buildPayment({
      params: cp,
      utxos: selected,
      to: targets,
      changeAddress,
      fee,
      secret: key.secret,
    });
    return await node.acceptTx(txHex(tx));
  }

  const outputs: TxOutput[] = targets.map((t) => ({
    value: t.value,
    scriptPubKey: scriptForAddress(t.address, cp),
  }));
  let change = have - need;
  if (change > 0n && change < cp.dustSats) change = 0n;
  if (change > 0n) outputs.push({ value: change, scriptPubKey: scriptForAddress(changeAddress, cp) });

  const tx: Transaction = {
    version: 1,
    inputs: selected.map((u) => ({
      prevTxId: u.txid,
      vout: u.vout,
      scriptSig: new Uint8Array(),
      sequence: 0xffffffff,
    })),
    outputs,
    locktime: 0,
  };
  for (let i = 0; i < selected.length; i++) {
    const key = keyMap.get(selected[i].address!)!;
    tx.inputs[i].scriptSig = signInput(tx, i, key.secret, selected[i].scriptPubKey);
  }
  return await node.acceptTx(txHex(tx));
}

export const ALL_RPC_METHODS = [
  "getblockchaininfo",
  "getblockcount",
  "getbestblockhash",
  "getblockhash",
  "getblock",
  "getdifficulty",
  "getnetworkinfo",
  "getmininginfo",
  "getmempoolinfo",
  "getrawmempool",
  "getrawtransaction",
  "gettxout",
  "getblocktemplate",
  "submitblock",
  "getwork",
  "validateaddress",
  "getnewaddress",
  "getbalance",
  "getunconfirmedbalance",
  "listunspent",
  "listtransactions",
  "gettransaction",
  "sendtoaddress",
  "sendmany",
  "dumpprivkey",
  "createrawtransaction",
  "decoderawtransaction",
  "decodescript",
  "signrawtransaction",
  "signrawtransactionwithkey",
  "sendrawtransaction",
  "help",
];

export { ChainError };
