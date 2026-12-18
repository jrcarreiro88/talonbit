import os from "node:os";
import { WebSocketServer } from "ws";
import { CHAIN_PARAMS, type ChainParams } from "../../chainparams";
import { Chain, ChainError, assembleBlock, mineBlock } from "../core/chain";
import {
  blockFromHex,
  blockHex,
  createWallet,
  importWif,
  scriptForAddress,
  sealBlock,
  serializeHeader,
  txFromHex,
  txidOf,
  type WalletKeys,
} from "../core/coins";
import {
  bitsToTarget,
  difficultyFromTarget,
  meetsTarget,
  sha256d,
  targetToHexBE,
} from "../core/primitives";
import { mineHeader } from "../miner/mine";
import { Coordinator, headerForShare, type PoolPayout, type PoolShare } from "../pool/coordinator";
import { StratumServer } from "../pool/stratum";
import { allowedPeer, pullPeer } from "../p2p/sync";
import { ALL_RPC_METHODS, RpcError, executeStandardRpc } from "./rpc";
import { MemoryStore, PgStore, type SnapshotStore } from "./store";

export type MineView = {
  running: boolean;
  mode: string;
  hashes: number;
  hashRate: number;
  threads: number;
  found: number;
  message: string;
};

type Snapshot = {
  v: 1;
  blocks: string[];
  mempool: string[];
  poolWif: string;
  walletWifs?: string[];
  shares: { worker: string; address: string; weight: string; time: number; jobId: string }[];
  payouts: PoolPayout[];
};

const nodes = globalThis as unknown as { tlbtNodes?: Map<string, Promise<NodeHandle>> };

export function threadCap(requested: number): number {
  const cores = Math.max(1, os.cpus().length);
  const asked = Number.isFinite(requested) ? Math.floor(requested) : 1;
  return Math.max(1, Math.min(8, cores, asked));
}

export function configuredPeers(params: ChainParams): string[] {
  const env = (process.env.TLBT_PEERS ?? process.env.NBTC_PEERS ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  return [...params.defaultPeers, ...env].filter(allowedPeer);
}

export class NodeHandle {
  readonly mine: MineView = {
    running: false,
    mode: "ocioso",
    hashes: 0,
    hashRate: 0,
    threads: 1,
    found: 0,
    message: "aguardando",
  };
  stratum: StratumServer | null = null;
  stratumHost = "127.0.0.1";
  private busy = false;
  private stopFlag = { stop: false };
  private listeners = new Set<(event: string, data: unknown) => void>();
  private works = new Map<string, string>();
  private ws: WebSocketServer | null = null;
  private syncTimer: ReturnType<typeof setInterval> | null = null;
  private saveChain: Promise<void> = Promise.resolve();

  private constructor(
    readonly chain: Chain,
    readonly poolKey: WalletKeys,
    readonly walletKeys: WalletKeys[],
    readonly pool: Coordinator,
    readonly peers: string[],
    private store: SnapshotStore,
  ) {}

  static async open(opts: {
    params?: ChainParams;
    store?: SnapshotStore;
    stratum?: boolean;
    stratumHost?: string;
    stratumPort?: number;
    wsPort?: number;
    peers?: string[];
    sync?: boolean;
  } = {}): Promise<NodeHandle> {
    const params = opts.params ?? CHAIN_PARAMS;
    const store = opts.store ?? new MemoryStore();
    const raw = await store.load();
    let chain: Chain;
    let poolKey: WalletKeys;
    let walletKeys: WalletKeys[] = [];
    let shares: PoolShare[] = [];
    let payouts: PoolPayout[] = [];
    let fresh = !raw;
    if (raw) {
      const snap = JSON.parse(raw) as Snapshot;
      try {
        chain = Chain.restore(params, snap.blocks ?? [], snap.mempool ?? []);
        poolKey = importWif(snap.poolWif, params);
        walletKeys = (snap.walletWifs ?? []).map((wif) => importWif(wif, params));
        shares = (snap.shares ?? []).map((share) => ({ ...share, weight: BigInt(share.weight) }));
        payouts = snap.payouts ?? [];
      } catch (error) {
        if (!(error instanceof ChainError) || !error.message.includes("gênese")) throw error;
        chain = Chain.create(params);
        poolKey = createWallet(params);
        fresh = true;
      }
    } else {
      chain = Chain.create(params);
      poolKey = createWallet(params);
    }
    const pool = new Coordinator(chain, poolKey);
    pool.loadHistory(shares, payouts);
    const node = new NodeHandle(chain, poolKey, walletKeys, pool, opts.peers ?? configuredPeers(params), store);
    if (fresh) await node.save();
    if (opts.stratum) {
      node.stratumHost = opts.stratumHost ?? process.env.TLBT_STRATUM_HOST ?? process.env.NBTC_STRATUM_HOST ?? "127.0.0.1";
      const port = opts.stratumPort ?? Number(process.env.TLBT_STRATUM_PORT ?? process.env.NBTC_STRATUM_PORT ?? params.defaultStratumPort);
      const server = new StratumServer(pool, 1000, () => {
        node.emit("block", { height: node.chain.height, hash: node.chain.tip.hash });
        return node.save();
      });
      try {
        await server.listen(node.stratumHost, port);
        node.stratum = server;
      } catch {
        node.stratum = null;
      }
    }
    if (opts.wsPort) {
      try {
        node.ws = new WebSocketServer({ host: "127.0.0.1", port: opts.wsPort });
        node.ws.on("error", () => undefined);
      } catch {
        node.ws = null;
      }
    }
    if (opts.sync && node.peers.length) {
      node.syncTimer = setInterval(() => {
        void node.syncOnce();
      }, 4_000);
      node.syncTimer.unref?.();
    }
    return node;
  }

  async close(): Promise<void> {
    if (this.syncTimer) clearInterval(this.syncTimer);
    await this.stratum?.close();
    this.ws?.close();
  }

  subscribe(fn: (event: string, data: unknown) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit(event: string, data: unknown): void {
    const packet = JSON.stringify({ event, data });
    for (const fn of this.listeners) fn(event, data);
    this.ws?.clients.forEach((client) => {
      if (client.readyState === 1) client.send(packet);
    });
  }

  async save(): Promise<void> {
    const body: Snapshot = {
      v: 1,
      blocks: this.chain.exportBlocks(),
      mempool: this.chain.exportMempool(),
      poolWif: this.poolKey.wif,
      ...(this.walletKeys.length > 0 ? { walletWifs: this.walletKeys.map((k) => k.wif) } : {}),
      shares: this.pool.snapshotShares().map((share) => ({ ...share, weight: share.weight.toString() })),
      payouts: this.pool.payouts.slice(0, 20),
    };
    const serialized = JSON.stringify(body);
    this.saveChain = this.saveChain.then(() => this.store.save(serialized), () => this.store.save(serialized));
    await this.saveChain;
  }

  status() {
    const params = this.chain.params;
    const next = this.chain.height + 1;
    const bits = this.chain.nextBits();
    return {
      name: params.name,
      ticker: params.ticker,
      decimals: params.decimals,
      height: this.chain.height,
      tip: this.chain.tip.hash,
      genesis: this.chain.genesisHash,
      bits: bits.toString(16).padStart(8, "0"),
      target: targetToHexBE(bitsToTarget(bits)),
      difficulty: difficultyFromTarget(bitsToTarget(bits)),
      subsidy: this.chain.subsidy(next).toString(),
      issued: this.chain.issued.toString(),
      maxSupply: params.maxSupplySats.toString(),
      mempool: this.chain.mempool.size,
      chainwork: this.chain.totalWork.toString(),
      targetBlockTime: params.targetBlockTimeSec,
      halvingInterval: params.halvingInterval,
      blocksToHalving: params.halvingInterval - (next % params.halvingInterval),
      reward: this.chain.subsidy(next).toString(),
      customize: "TalonBit (TLBT) é a identidade oficial desta testnet.",
      mine: this.mine,
      stratum: this.stratum
        ? {
            host:
              process.env.TLBT_STRATUM_PUBLIC_HOST ??
              (this.stratumHost === "0.0.0.0" || this.stratumHost === "::" ? "pool.talonbit.com" : this.stratumHost),
            port: this.stratum.port,
          }
        : null,
      peers: this.peers,
      poolAddress: this.poolKey.address,
    };
  }

  poolView() {
    const job = this.pool.current();
    const window = this.pool.snapshotShares();
    const round = this.pool.roundShares();
    return {
      address: this.poolKey.address,
      hashRate: this.pool.hashRate(),
      difficulty: job.difficulty,
      height: job.height,
      jobId: job.id,
      workers: [...this.pool.workers.values()],
      shares: window.length,
      round: splitView(round),
      pplns: splitView(window),
      payouts: this.pool.payouts,
      window: this.chain.params.pplnsWindow,
    };
  }

  blocks(limit = 20) {
    const all = this.chain.main;
    return all.slice(Math.max(0, all.length - limit)).reverse().map((block) => summarizeBlock(block));
  }

  block(id: string) {
    const block = /^\d+$/.test(id) ? this.chain.main[Number(id)] : this.chain.blocks.get(id);
    if (!block) return null;
    return {
      ...summarizeBlock(block),
      header: block.header,
      transactions: block.transactions.map((tx) => this.chain.describeTx(txidOf(tx))),
    };
  }

  async acceptTx(hex: string): Promise<string> {
    const txid = this.chain.addTransaction(txFromHex(hex));
    await this.save();
    this.emit("tx", { txid });
    return txid;
  }

  async acceptBlock(hex: string): Promise<string> {
    const block = blockFromHex(hex);
    this.chain.submitBlock(block);
    await this.afterBlock();
    return block.hash || this.chain.tip.hash;
  }

  async templateFor(address: string) {
    scriptForAddress(address, this.chain.params);
    const template = this.chain.makeTemplate();
    const extra = crypto.getRandomValues(new Uint8Array(4));
    const block = assembleBlock(template, this.chain.params, address, extra);
    return {
      template,
      blockHex: blockHex(block),
      target: targetToHexBE(bitsToTarget(block.header.bits)),
      bits: block.header.bits.toString(16).padStart(8, "0"),
      height: template.height,
      reward: template.coinbasevalue,
    };
  }

  async soloMine(address: string, threads: number, blocks: number): Promise<string[]> {
    scriptForAddress(address, this.chain.params);
    const count = Math.max(1, Math.min(5, Math.floor(blocks) || 1));
    const width = threadCap(threads);
    return this.withCpu(`solo ${width} thread(s)`, async () => {
      const found: string[] = [];
      for (let i = 0; i < count; i++) {
        if (this.stopFlag.stop) break;
        const packed = await this.templateFor(address);
        const block = blockFromHex(packed.blockHex);
        const hit = await mineHeader(block.header, bitsToTarget(block.header.bits), width, (hashes, rate) => {
          this.mine.hashes = hashes;
          this.mine.hashRate = rate;
          this.mine.threads = width;
          this.emit("mine", this.mine);
        }, this.stopFlag);
        const sealed = sealBlock(block, hit.nonce);
        this.chain.submitBlock(sealed);
        await this.afterBlock();
        found.push(sealed.hash);
        this.mine.found += 1;
        this.mine.message = `bloco ${sealed.hash.slice(0, 16)}… em ${(hit.ms / 1000).toFixed(2)} s`;
      }
      return found;
    });
  }

  async simulatePool(workers: { name: string; address: string }[], ms: number) {
    const list = workers.slice(0, 4).map((worker, index) => ({
      name: worker.name.slice(0, 32) || `worker-${index + 1}`,
      address: worker.address,
    }));
    if (list.length === 0) throw new ChainError("informe ao menos um trabalhador");
    for (const worker of list) scriptForAddress(worker.address, this.chain.params);
    const budget = Math.max(200, Math.min(1_200, Math.floor(ms) || 800));
    return this.withCpu("simulação de pool", async () => {
      const end = Date.now() + budget;
      const stats = list.map((worker) => ({ ...worker, shares: 0, blocks: 0 }));
      const extras = list.map(() => randomHex(4));
      while (Date.now() < end && !this.stopFlag.stop) {
        const job = this.pool.current();
        for (let i = 0; i < list.length; i++) {
          this.pool.authorize(list[i].name, list[i].address);
          const en2 = randomHex(4);
          const probe = headerForShare(job, extras[i], en2, job.ntime, 0);
          const raw = serializeHeader(probe);
          let nonce = -1;
          for (let step = 0; step < 400; step++) {
            raw[76] = step & 255;
            raw[77] = (step >>> 8) & 255;
            raw[78] = (step >>> 16) & 255;
            raw[79] = (step >>> 24) & 255;
            if (!meetsTarget(sha256d(raw), job.shareTarget)) continue;
            nonce = step;
            break;
          }
          if (nonce >= 0) {
            const result = this.pool.submit({
              worker: list[i].name,
              jobId: job.id,
              extranonce1: extras[i],
              extranonce2: en2,
              ntime: job.ntime.toString(16).padStart(8, "0"),
              nonce: nonce.toString(16).padStart(8, "0"),
            });
            if (result.accepted) stats[i].shares += 1;
            if (result.blockHash) {
              stats[i].blocks += 1;
              await this.afterBlock();
            }
          }
        }
        this.emit("pool", this.poolView());
        await new Promise((resolve) => setImmediate(resolve));
      }
      await this.save();
      return { ms: budget, workers: stats, pool: this.poolView() };
    });
  }

  async rpc(method: string, params: unknown[]): Promise<unknown> {
    if (method === "getmininginfo") {
      const bits = this.chain.nextBits();
      return {
        blocks: this.chain.height,
        currentblocktx: this.chain.tip.transactions.length,
        difficulty: difficultyFromTarget(bitsToTarget(bits)),
        networkhashps: this.mine.hashRate,
        pooledtx: this.chain.mempool.size,
        chain: this.chain.params.ticker,
        testnet: true,
      };
    }
    if (method === "getblocktemplate") {
      const template = this.chain.makeTemplate();
      return {
        ...template,
        capabilities: ["coinbasetxn", "workid"],
        coinbasevalue: Number(template.coinbasevalue),
        coinbaseaux: { flags: "" },
        transactions: template.transactions.map((tx) => ({
          data: tx.data,
          txid: tx.txid,
          hash: tx.txid,
          fee: Number(tx.fee),
        })),
      };
    }
    if (method === "submitblock") {
      const hex = String(params[0] ?? "");
      if (!/^[0-9a-fA-F]+$/.test(hex) || hex.length < 160 || hex.length > 1_000_000) {
        throw new ChainError("bloco hex inválido");
      }
      await this.acceptBlock(hex);
      return null;
    }
    if (method === "getwork") {
      if (params[0]) return this.submitWork(String(params[0]));
      const address = typeof params[1] === "string" && params[1] ? params[1] : this.poolKey.address;
      return this.issueWork(address);
    }
    const standard = await executeStandardRpc(this, method, params);
    if (standard !== undefined) return standard;
    if (method === "help") {
      return ALL_RPC_METHODS.join("\n");
    }
    throw new RpcError(-32601, `método RPC desconhecido: ${method}`);
  }

  async syncOnce(): Promise<boolean> {
    let changed = false;
    for (const peer of this.peers) {
      try {
        if (await pullPeer(this.chain, peer)) {
          changed = true;
          await this.afterBlock();
        }
      } catch {
        /* par indisponível */
      }
    }
    return changed;
  }

  private issueWork(address: string) {
    scriptForAddress(address, this.chain.params);
    const template = this.chain.makeTemplate();
    const extra = crypto.getRandomValues(new Uint8Array(4));
    const block = assembleBlock(template, this.chain.params, address, extra);
    const hex = blockHex(block);
    this.works.set(block.header.merkleRoot, hex);
    if (this.works.size > 32) {
      const first = this.works.keys().next().value;
      if (first) this.works.delete(first);
    }
    const header = hex.slice(0, 160);
    return {
      data: header,
      target: targetLittle(bitsToTarget(block.header.bits)),
      hash1: "00".repeat(64),
    };
  }

  private async submitWork(data: string): Promise<boolean> {
    const clean = data.trim().toLowerCase();
    if (!/^[0-9a-f]+$/.test(clean) || (clean.length !== 160 && clean.length !== 256)) return false;
    const header = clean.slice(0, 160);
    const merkle = displayMerkle(header);
    const stored = this.works.get(merkle);
    if (!stored) return false;
    const storedHeader = stored.slice(0, 160);
    if (header.slice(0, 136) !== storedHeader.slice(0, 136) || header.slice(144, 152) !== storedHeader.slice(144, 152)) {
      return false;
    }
    const block = blockFromHex(stored);
    const nonce = u32le(header.slice(152, 160));
    const time = u32le(header.slice(136, 144));
    const sealed = sealBlock({ ...block, header: { ...block.header, timestamp: time, nonce: 0 } }, nonce);
    if (!meetsTarget(sha256d(fromHexBytes(header)), bitsToTarget(sealed.header.bits))) return false;
    this.chain.submitBlock(sealed);
    await this.afterBlock();
    return true;
  }

  private async afterBlock(): Promise<void> {
    this.pool.refresh();
    this.stratum?.broadcastJob();
    await this.save();
    this.emit("block", { height: this.chain.height, hash: this.chain.tip.hash });
  }

  private async withCpu<T>(mode: string, fn: () => Promise<T>): Promise<T> {
    if (this.busy) throw new ChainError("já existe uma mineração em andamento");
    this.busy = true;
    this.stopFlag.stop = false;
    this.mine.running = true;
    this.mine.mode = mode;
    this.mine.hashes = 0;
    this.mine.hashRate = 0;
    this.mine.message = mode;
    try {
      return await fn();
    } finally {
      this.busy = false;
      this.mine.running = false;
      this.mine.mode = "ocioso";
      this.emit("mine", this.mine);
    }
  }
}

export function nodeForStage(stage: string): Promise<NodeHandle> {
  nodes.tlbtNodes ??= new Map();
  const key = stage === "preview" ? "preview" : "production";
  const existing = nodes.tlbtNodes.get(key);
  if (existing) return existing;
  const opening = NodeHandle.open({
    store: new PgStore(key === "preview" ? 2 : 1),
    stratum: key === "production",
    wsPort: key === "production" ? CHAIN_PARAMS.defaultWsPort : undefined,
    sync: true,
  }).catch((error: unknown) => {
    nodes.tlbtNodes?.delete(key);
    throw error;
  });
  nodes.tlbtNodes.set(key, opening);
  return opening;
}

function splitView(shares: PoolShare[]) {
  const grouped = new Map<string, bigint>();
  for (const share of shares) grouped.set(share.address, (grouped.get(share.address) ?? 0n) + share.weight);
  const total = [...grouped.values()].reduce((a, b) => a + b, 0n);
  return [...grouped.entries()].map(([address, weight]) => ({
    address,
    weight: weight.toString(),
    percent: total === 0n ? 0 : Number((weight * 10_000n) / total) / 100,
  }));
}

function summarizeBlock(block: { hash: string; height: number; header: { timestamp: number; bits: number; nonce: number }; transactions: { outputs: { value: bigint }[] }[] }) {
  const reward = block.transactions[0]?.outputs.reduce((sum, output) => sum + output.value, 0n) ?? 0n;
  return {
    hash: block.hash,
    height: block.height,
    time: block.header.timestamp,
    bits: block.header.bits.toString(16).padStart(8, "0"),
    nonce: block.header.nonce,
    txCount: block.transactions.length,
    reward: reward.toString(),
  };
}

function randomHex(bytes: number): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return [...buf].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function targetLittle(target: bigint): string {
  let hex = target.toString(16).padStart(64, "0");
  const bytes = hex.match(/../g) ?? [];
  return bytes.reverse().join("");
}

function displayMerkle(headerHex: string): string {
  const merkle = headerHex.slice(72, 136);
  const bytes = merkle.match(/../g) ?? [];
  return bytes.reverse().join("");
}

function u32le(hex8: string): number {
  const b = fromHexBytes(hex8);
  return (b[0] ?? 0) | ((b[1] ?? 0) << 8) | ((b[2] ?? 0) << 16) | ((b[3] ?? 0) << 24);
}

function fromHexBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export { mineBlock };
