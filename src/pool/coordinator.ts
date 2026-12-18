import type { Chain } from "../core/chain";
import type { BlockHeader } from "../core/coins";
import {
  buildCoinbase,
  merkleBranch,
  merkleRootFromBranch,
  parseTx,
  scriptForAddress,
  serializeHeader,
  signTransaction,
  txFromHex,
  txidOf,
  type Transaction,
  type WalletKeys,
} from "../core/coins";
import {
  bitsToTarget,
  concat,
  difficultyFromTarget,
  displayHash,
  fromHex,
  meetsTarget,
  reverseBytes,
  sha256d,
  targetFromDifficulty,
  toHex,
  utf8,
} from "../core/primitives";
import { headerPrevFromStratum, stratumPrev } from "./codec";

export type PoolShare = {
  worker: string;
  address: string;
  weight: bigint;
  time: number;
  jobId: string;
};

export type PoolPayout = {
  txid: string;
  height: number;
  outputs: { address: string; amount: string }[];
};

export type PoolJob = {
  id: string;
  height: number;
  prevHash: string;
  version: number;
  bits: number;
  ntime: number;
  coinb1: string;
  coinb2: string;
  merkleBranch: string[];
  coinbaseValue: bigint;
  otherTxHex: string[];
  blockTarget: bigint;
  shareTarget: bigint;
  difficulty: number;
};

export type ShareResult = {
  accepted: boolean;
  error?: string;
  blockHash?: string;
  payoutTxid?: string;
};

function hexPad(value: number, bytes: number): string {
  return (value >>> 0).toString(16).padStart(bytes * 2, "0");
}

export function splitAmounts(total: bigint, weights: bigint[]): bigint[] {
  if (weights.length === 0 || total <= 0n) return weights.map(() => 0n);
  const sum = weights.reduce((a, b) => a + b, 0n);
  if (sum <= 0n) return weights.map(() => 0n);
  const raw = weights.map((weight) => (total * weight) / sum);
  let used = raw.reduce((a, b) => a + b, 0n);
  let best = 0;
  for (let i = 1; i < weights.length; i++) if (weights[i]! > weights[best]!) best = i;
  raw[best] = (raw[best] ?? 0n) + (total - used);
  return raw;
}

export class Coordinator {
  private jobSeq = 1;
  private job: PoolJob | null = null;
  private shares: PoolShare[] = [];
  private round: PoolShare[] = [];
  private seen = new Set<string>();
  readonly payouts: PoolPayout[] = [];
  readonly workers = new Map<
    string,
    { name: string; address: string; accepted: number; rejected: number; lastSeen: number; online: boolean }
  >();

  constructor(
    readonly chain: Chain,
    readonly pool: WalletKeys,
  ) {}

  current(): PoolJob {
    if (!this.job || this.job.prevHash !== this.chain.tip.hash || this.job.height !== this.chain.height + 1) {
      this.job = this.buildJob();
    }
    return this.job;
  }

  refresh(): PoolJob {
    this.job = this.buildJob();
    return this.job;
  }

  authorize(name: string, address: string): void {
    const current = this.workers.get(name) ?? {
      name,
      address,
      accepted: 0,
      rejected: 0,
      lastSeen: 0,
      online: true,
    };
    current.address = address;
    current.online = true;
    current.lastSeen = Date.now();
    this.workers.set(name, current);
  }

  setOnline(name: string, online: boolean): void {
    const worker = this.workers.get(name);
    if (worker) worker.online = online;
  }

  submit(opts: {
    worker: string;
    jobId: string;
    extranonce1: string;
    extranonce2: string;
    ntime: string;
    nonce: string;
  }): ShareResult {
    const job = this.job;
    const worker = this.workers.get(opts.worker);
    if (!job || job.id !== opts.jobId) {
      if (worker) worker.rejected += 1;
      return { accepted: false, error: "trabalho desatualizado" };
    }
    if (!worker) return { accepted: false, error: "trabalhador não autorizado" };
    if (!/^[0-9a-fA-F]{8}$/.test(opts.extranonce2) || !/^[0-9a-fA-F]{8}$/.test(opts.ntime) || !/^[0-9a-fA-F]{8}$/.test(opts.nonce)) {
      worker.rejected += 1;
      return { accepted: false, error: "campos hex inválidos" };
    }
    const dup = `${opts.jobId}:${opts.extranonce1}:${opts.extranonce2}:${opts.ntime}:${opts.nonce}`;
    if (this.seen.has(dup)) {
      worker.rejected += 1;
      return { accepted: false, error: "share repetida" };
    }
    const header = headerForShare(job, opts.extranonce1, opts.extranonce2, Number.parseInt(opts.ntime, 16), Number.parseInt(opts.nonce, 16));
    const hash = sha256d(serializeHeader(header));
    const tolerance = targetFromDifficulty(Math.max(job.difficulty, 1e-12));
    const shareOk = meetsTarget(hash, job.shareTarget) || meetsTarget(hash, tolerance);
    if (!shareOk) {
      worker.rejected += 1;
      return { accepted: false, error: "share abaixo da dificuldade" };
    }
    this.seen.add(dup);
    if (this.seen.size > 20_000) this.seen.clear();
    const weight = expectedHashes(job.shareTarget);
    const share: PoolShare = { worker: opts.worker, address: worker.address, weight, time: Date.now(), jobId: job.id };
    this.shares.push(share);
    this.round.push(share);
    if (this.shares.length > this.chain.params.pplnsWindow * 4) {
      this.shares.splice(0, this.shares.length - this.chain.params.pplnsWindow * 4);
    }
    worker.accepted += 1;
    worker.lastSeen = Date.now();
    if (!meetsTarget(hash, job.blockTarget)) return { accepted: true };

    const coinbase = concat(fromHex(job.coinb1), fromHex(opts.extranonce1), fromHex(opts.extranonce2), fromHex(job.coinb2));
    const tx = parseTx(coinbase);
    const block = {
      header,
      transactions: [tx, ...job.otherTxHex.map((hex) => txFromHex(hex))],
      hash: displayHash(hash),
      height: job.height,
    };
    const before = this.chain.height;
    try {
      this.chain.submitBlock(block);
    } catch {
      return { accepted: true };
    }
    if (this.chain.height === before) return { accepted: true };
    // A payout failure must never prevent the new job from being built and broadcast,
    // otherwise every miner keeps submitting shares for the replaced job ("trabalho desatualizado").
    let payoutTxid: string | undefined;
    try {
      payoutTxid = this.pay(this.chain.height);
    } catch (error) {
      console.error("[pool] payout failed:", error instanceof Error ? error.message : error);
    }
    this.seen.clear();
    this.refresh();
    return { accepted: true, blockHash: block.hash, payoutTxid };
  }

  private pay(height: number): string | undefined {
    const window = this.shares.slice(-this.chain.params.pplnsWindow);
    this.round = [];
    if (window.length === 0) return undefined;
    const grouped = new Map<string, bigint>();
    for (const share of window) {
      // Ignore shares credited to addresses that are not valid on this network (they cannot be paid).
      try {
        scriptForAddress(share.address, this.chain.params);
      } catch {
        continue;
      }
      grouped.set(share.address, (grouped.get(share.address) ?? 0n) + share.weight);
    }
    const coinbaseTx = this.chain.tip.transactions[0];
    if (!coinbaseTx) return undefined;
    const txid = txidOf(coinbaseTx);
    const utxo = this.chain.utxosFor(this.pool.address).find((item) => item.txid === txid && item.vout === 0);
    if (!utxo) return undefined;
    const addresses = [...grouped.keys()];
    const amounts = splitAmounts(
      utxo.value,
      addresses.map((address) => grouped.get(address) ?? 0n),
    ).map((amount) => (amount > 0n && amount < this.chain.params.dustSats ? 0n : amount));
    const outputs = addresses
      .map((address, index) => ({ address, value: amounts[index] ?? 0n }))
      .filter((output) => output.value >= this.chain.params.dustSats);
    if (outputs.length === 0) return undefined;
    const spent = outputs.reduce((sum, output) => sum + output.value, 0n);
    const last = outputs[outputs.length - 1]!;
    last.value += utxo.value - spent;
    const unsigned: Transaction = {
      version: 1,
      inputs: [{ prevTxId: utxo.txid, vout: utxo.vout, scriptSig: new Uint8Array(), sequence: 0xffffffff }],
      outputs: outputs.map((output) => ({
        value: output.value,
        scriptPubKey: scriptForAddress(output.address, this.chain.params),
      })),
      locktime: 0,
    };
    const signed = signTransaction(unsigned, [this.pool.secret], [utxo.scriptPubKey]);
    this.chain.addTransaction(signed);
    const payout: PoolPayout = {
      txid: txidOf(signed),
      height,
      outputs: outputs.map((output) => ({ address: output.address, amount: output.value.toString() })),
    };
    this.payouts.unshift(payout);
    this.payouts.splice(20);
    return payout.txid;
  }

  snapshotShares(): PoolShare[] {
    return this.shares.slice(-this.chain.params.pplnsWindow);
  }

  roundShares(): PoolShare[] {
    return [...this.round];
  }

  loadHistory(shares: PoolShare[], payouts: PoolPayout[]): void {
    for (const share of shares) {
      this.authorize(share.worker, share.address);
      this.shares.push(share);
    }
    this.payouts.push(...payouts.slice(0, 20));
  }

  hashRate(): number {
    const now = Date.now();
    const recent = this.shares.filter((share) => now - share.time < 60_000);
    const work = recent.reduce((sum, share) => sum + share.weight, 0n);
    return Number(work) / 60;
  }

  private buildJob(): PoolJob {
    const template = this.chain.makeTemplate();
    const placeholder = new Uint8Array(8);
    const built = buildCoinbase({
      height: template.height,
      outputs: [
        {
          value: BigInt(template.coinbasevalue),
          scriptPubKey: scriptForAddress(this.pool.address, this.chain.params),
        },
      ],
      extranonce: placeholder,
      tag: utf8(this.chain.params.minerTag),
    });
    const otherIds = template.transactions.map((tx) => reverseBytes(fromHex(tx.txid)));
    const branch = merkleBranch([new Uint8Array(32), ...otherIds], 0).map((item) => toHex(item));
    const bits = Number.parseInt(template.bits, 16);
    const blockTarget = bitsToTarget(bits);
    const easiest = bitsToTarget(this.chain.params.powLimitBits);
    let shareTarget = blockTarget * BigInt(this.chain.params.shareEaseFactor);
    if (shareTarget > easiest) shareTarget = easiest;
    if (shareTarget < blockTarget) shareTarget = blockTarget;
    return {
      id: (this.jobSeq++).toString(16),
      height: template.height,
      prevHash: template.previousblockhash,
      version: template.version,
      bits,
      ntime: template.curtime,
      coinb1: toHex(built.coinb1),
      coinb2: toHex(built.coinb2),
      merkleBranch: branch,
      coinbaseValue: BigInt(template.coinbasevalue),
      otherTxHex: template.transactions.map((tx) => tx.data),
      blockTarget,
      shareTarget,
      difficulty: difficultyFromTarget(shareTarget),
    };
  }
}

export function notifyParams(job: PoolJob): unknown[] {
  return [
    job.id,
    stratumPrev(job.prevHash),
    job.coinb1,
    job.coinb2,
    job.merkleBranch,
    hexPad(job.version, 4),
    hexPad(job.bits, 4),
    hexPad(job.ntime, 4),
    true,
  ];
}

export function headerForShare(
  job: PoolJob,
  extranonce1: string,
  extranonce2: string,
  ntime: number,
  nonce: number,
): BlockHeader {
  const coinbase = concat(fromHex(job.coinb1), fromHex(extranonce1), fromHex(extranonce2), fromHex(job.coinb2));
  const root = merkleRootFromBranch(
    sha256d(coinbase),
    job.merkleBranch.map((hex) => fromHex(hex)),
  );
  return {
    version: job.version,
    prevHash: job.prevHash,
    merkleRoot: displayHash(root),
    timestamp: ntime,
    bits: job.bits,
    nonce,
  };
}

/** Cabeçalho montado por um minerador externo a partir do `mining.notify`. */
export function headerFromNotify(
  params: unknown[],
  extranonce1: string,
  extranonce2: string,
  nonce: number,
): BlockHeader {
  const branch = Array.isArray(params[4]) ? (params[4] as string[]) : [];
  const coinbase = concat(
    fromHex(String(params[2] ?? "")),
    fromHex(extranonce1),
    fromHex(extranonce2),
    fromHex(String(params[3] ?? "")),
  );
  const root = merkleRootFromBranch(
    sha256d(coinbase),
    branch.map((hex) => fromHex(hex)),
  );
  return {
    version: Number.parseInt(String(params[5] ?? "0"), 16),
    prevHash: displayHash(headerPrevFromStratum(String(params[1] ?? ""))),
    merkleRoot: displayHash(root),
    timestamp: Number.parseInt(String(params[7] ?? "0"), 16),
    bits: Number.parseInt(String(params[6] ?? "0"), 16),
    nonce,
  };
}

export function rebuildHeader(job: PoolJob, extranonce1: string, extranonce2: string, ntime: number, nonce: number): Uint8Array {
  return serializeHeader(headerForShare(job, extranonce1, extranonce2, ntime, nonce));
}

function expectedHashes(target: bigint): bigint {
  if (target <= 0n) return 1n;
  const hashes = (1n << 256n) / target;
  return hashes > 0n ? hashes : 1n;
}
