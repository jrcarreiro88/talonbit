import type { ChainParams } from "../../chainparams";
import {
  addressFromScript,
  blockFromHex,
  blockHex,
  buildCoinbase,
  buildGenesis,
  hashHeader,
  LOCKTIME_THRESHOLD,
  SEQUENCE_FINAL,
  SEQUENCE_LOCKTIME_DISABLE_FLAG,
  SEQUENCE_LOCKTIME_MASK,
  SEQUENCE_LOCKTIME_TYPE_FLAG,
  isCoinbase,
  isP2pkh,
  isP2sh,
  isStandardOutputScript,
  merkleRoot,
  opReturnScript,
  scriptForAddress,
  searchNonce,
  sealBlock,
  startsWithHeight,
  txFromHex,
  txHex,
  txidOf,
  txidsInternal,
  verifySpend,
  type Block,
  type BlockHeader,
  type Transaction,
  type TxOutput,
} from "./coins";
import {
  bitsToTarget,
  clampTarget,
  displayHash,
  equalBytes,
  meetsTarget,
  subsidyAt,
  targetToBits,
  utf8,
  workForTarget,
} from "./primitives";

export type { Block, Transaction };

export class ChainError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ChainError";
  }
}

export type Utxo = {
  txid: string;
  vout: number;
  value: bigint;
  scriptPubKey: Uint8Array;
  address: string | null;
  height: number;
  coinbase: boolean;
};

export type MempoolEntry = {
  tx: Transaction;
  txid: string;
  fee: bigint;
  size: number;
  time: number;
};

export type BlockTemplate = {
  version: number;
  previousblockhash: string;
  height: number;
  bits: string;
  target: string;
  curtime: number;
  mintime: number;
  coinbasevalue: string;
  subsidy: string;
  fees: string;
  transactions: { data: string; txid: string; fee: string }[];
};

type Spendable = {
  value: bigint;
  scriptPubKey: Uint8Array;
  height: number;
  coinbase: boolean;
  address: string | null;
};

type IndexedTx = { tx: Transaction; height: number; blockHash: string };

const ZERO = "0".repeat(64);

function keyOf(txid: string, vout: number): string {
  return `${txid}:${vout}`;
}

export class Chain {
  readonly params: ChainParams;
  readonly blocks = new Map<string, Block>();
  main: Block[] = [];
  utxo = new Map<string, Utxo>();
  readonly txIndex = new Map<string, IndexedTx>();
  mempool = new Map<string, MempoolEntry>();
  issued: bigint = 0n;
  totalWork: bigint = 0n;

  private constructor(params: ChainParams) {
    this.params = params;
  }

  static create(params: ChainParams): Chain {
    const chain = new Chain(params);
    chain.adoptFresh([buildGenesis(params)]);
    return chain;
  }

  static restore(params: ChainParams, blockHexes: string[], mempoolHexes: string[] = []): Chain {
    if (blockHexes.length === 0) return Chain.create(params);
    const storedGenesis = blockFromHex(blockHexes[0]);
    const expected = opReturnScript(utf8(params.genesisMessage));
    const script = storedGenesis.transactions[0]?.outputs[0]?.scriptPubKey;
    if (!script || !equalBytes(script, expected)) throw new ChainError("gênese diferente");
    const chain = new Chain(params);
    chain.adoptFresh(blockHexes.map((hex) => blockFromHex(hex)));
    for (const hex of mempoolHexes) {
      try {
        chain.addTransaction(txFromHex(hex));
      } catch {
        /* transação não vale mais */
      }
    }
    return chain;
  }

  get tip(): Block {
    return this.main[this.main.length - 1];
  }

  get height(): number {
    return this.tip.height;
  }

  get genesisHash(): string {
    return this.main[0].hash;
  }

  subsidy(height: number): bigint {
    return subsidyAt(height, this.params.initialRewardSats, this.params.halvingInterval);
  }

  nextBits(): number {
    return this.expectedBits(this.main, this.height + 1);
  }

  balanceOf(address: string): { confirmed: bigint; pending: bigint } {
    let confirmed = 0n;
    for (const utxo of this.utxo.values()) if (utxo.address === address) confirmed += utxo.value;
    let pending = confirmed;
    for (const entry of this.mempool.values()) {
      for (const output of entry.tx.outputs) {
        if (addressFromScript(output.scriptPubKey, this.params) === address) pending += output.value;
      }
      for (const input of entry.tx.inputs) {
        const spent = this.lookup(input.prevTxId, input.vout);
        if (spent?.address === address) pending -= spent.value;
      }
    }
    return { confirmed, pending };
  }

  utxosFor(address: string): Utxo[] {
    return [...this.utxo.values()].filter((utxo) => utxo.address === address);
  }

  getTx(txid: string): Transaction | null {
    return this.txIndex.get(txid)?.tx ?? this.mempool.get(txid)?.tx ?? null;
  }

  addTransaction(tx: Transaction, time = Math.floor(Date.now() / 1000)): string {
    if (tx.version !== 1 && tx.version !== 2) throw new ChainError("versão de transação não suportada");
    if (isCoinbase(tx)) throw new ChainError("coinbase não entra na mempool");
    if (tx.inputs.length === 0 || tx.outputs.length === 0) throw new ChainError("transação vazia");
    const raw = txHex(tx);
    if (raw.length / 2 > 100_000) throw new ChainError("transação grande demais");
    const txid = txidOf(tx);
    if (this.txIndex.has(txid) || this.mempool.has(txid)) throw new ChainError("transação já existe");

    const reserved = new Set<string>();
    for (const entry of this.mempool.values()) {
      for (const input of entry.tx.inputs) reserved.add(keyOf(input.prevTxId, input.vout));
    }
    let inValue = 0n;
    const seen = new Set<string>();
    for (let i = 0; i < tx.inputs.length; i++) {
      const input = tx.inputs[i];
      const key = keyOf(input.prevTxId, input.vout);
      if (seen.has(key) || reserved.has(key)) throw new ChainError("gasto duplo na mempool");
      seen.add(key);
      const prev = this.lookup(input.prevTxId, input.vout);
      if (!prev) throw new ChainError("saída anterior inexistente");
      this.assertMature(prev, this.height + 1);
      this.assertSequenceLock(tx, i, prev.height, this.main[prev.height]?.header.timestamp ?? 0, this.height + 1, time);
      if (!verifySpend(tx, i, prev.scriptPubKey)) throw new ChainError("assinatura inválida");
      inValue += prev.value;
    }
    let outValue = 0n;
    for (const output of tx.outputs) {
      if (output.value < 0n) throw new ChainError("valor negativo");
      if (!isStandardOutputScript(output.scriptPubKey)) throw new ChainError("só saídas P2PKH ou P2SH são aceitas");
      outValue += output.value;
    }
    if (outValue > inValue) throw new ChainError("saídas maiores que as entradas");
    const fee = inValue - outValue;
    this.assertLocktimeFinal(tx, this.height + 1, time);
    if (fee < this.params.minRelayFeeSats) throw new ChainError("taxa abaixo do mínimo");
    if (this.mempool.size >= this.params.maxMempoolTxs) throw new ChainError("mempool cheia");
    this.mempool.set(txid, { tx, txid, fee, size: raw.length / 2, time });
    return txid;
  }

  makeTemplate(now = Math.floor(Date.now() / 1000)): BlockTemplate {
    const height = this.height + 1;
    const bits = this.nextBits();
    const selected = this.selectTransactions();
    const fees = selected.reduce((sum, tx) => sum + tx.fee, 0n);
    const subsidy = this.subsidy(height);
    const times: number[] = [];
    for (let i = this.main.length - 1; i >= 0 && times.length < 11; i--) times.push(this.main[i].header.timestamp);
    times.sort((a, b) => a - b);
    const median = times[Math.floor(times.length / 2)] ?? 0;
    const curtime = Math.max(now, median + 1, this.tip.header.timestamp + 1);
    return {
      version: 0x20000000,
      previousblockhash: this.tip.hash,
      height,
      bits: bits.toString(16).padStart(8, "0"),
      target: bitsToTarget(bits).toString(16).padStart(64, "0"),
      curtime,
      mintime: median + 1,
      coinbasevalue: (subsidy + fees).toString(),
      subsidy: subsidy.toString(),
      fees: fees.toString(),
      transactions: selected.map((tx) => ({ data: txHex(tx.tx), txid: tx.txid, fee: tx.fee.toString() })),
    };
  }

  submitBlock(block: Block): void {
    const hash = hashHeader(block.header).display;
    if (this.blocks.has(hash)) return;
    if (block.header.prevHash === ZERO) throw new ChainError("o bloco gênese já existe");
    const parent = this.blocks.get(block.header.prevHash);
    if (!parent) throw new ChainError("bloco órfão: o pai ainda não chegou");
    const normalized: Block = { ...block, hash, height: parent.height + 1 };
    this.rejectFuture(normalized);
    if (parent.hash === this.tip.hash) {
      const utxo = new Map(this.utxo);
      const txIndex = new Map(this.txIndex);
      const issued = { v: this.issued };
      this.applyOne(normalized, utxo, txIndex, issued, this.main);
      this.blocks.set(hash, normalized);
      this.main = [...this.main, normalized];
      this.utxo = utxo;
      this.replaceIndex(txIndex);
      this.issued = issued.v;
      this.totalWork += workForTarget(bitsToTarget(normalized.header.bits));
      this.refreshMempool();
      return;
    }
    this.blocks.set(hash, normalized);
    const candidate = this.walk(normalized);
    const work = candidate.reduce((sum, item) => sum + workForTarget(bitsToTarget(item.header.bits)), 0n);
    if (work > this.totalWork) {
      try {
        this.adoptFresh(candidate);
      } catch (error) {
        this.blocks.delete(hash);
        throw error;
      }
    }
  }

  adoptIfBetter(blocks: Block[]): boolean {
    if (blocks.length === 0) return false;
    const normalized: Block[] = [];
    let work = 0n;
    for (let i = 0; i < blocks.length; i++) {
      const hash = hashHeader(blocks[i].header).display;
      const block: Block = { ...blocks[i], hash, height: i };
      if (i === 0 && block.header.prevHash !== ZERO) throw new ChainError("gênese inválida");
      if (i > 0 && block.header.prevHash !== normalized[i - 1].hash) throw new ChainError("cadeia recebida não é contínua");
      work += workForTarget(bitsToTarget(block.header.bits));
      normalized.push(block);
    }
    if (this.main.length && normalized[0].hash !== this.genesisHash) throw new ChainError("gênese diferente");
    if (work <= this.totalWork) return false;
    this.adoptFresh(normalized);
    return true;
  }

  exportBlocks(): string[] {
    return this.main.map((block) => blockHex(block));
  }

  exportMempool(): string[] {
    return [...this.mempool.values()].map((entry) => txHex(entry.tx));
  }

  describeTx(txid: string) {
    const indexed = this.txIndex.get(txid);
    const mem = this.mempool.get(txid);
    const tx = indexed?.tx ?? mem?.tx;
    if (!tx) return null;
    return {
      txid,
      confirmed: Boolean(indexed),
      height: indexed?.height ?? null,
      fee: mem ? mem.fee.toString() : null,
      inputs: tx.inputs.map((input) => {
        if (isCoinbase(tx)) {
          return { prevTxId: input.prevTxId, vout: input.vout, address: null, value: null, coinbase: true };
        }
        const found = this.lookup(input.prevTxId, input.vout) ?? this.historicOutput(input.prevTxId, input.vout);
        return {
          prevTxId: input.prevTxId,
          vout: input.vout,
          address: found?.address ?? null,
          value: found ? found.value.toString() : null,
          coinbase: false,
        };
      }),
      blockHash: indexed?.blockHash ?? null,
      time: indexed ? (this.main[indexed.height]?.header.timestamp ?? null) : (mem?.time ?? null),
      version: tx.version,
      locktime: tx.locktime,
      size: txHex(tx).length / 2,
      hex: txHex(tx),
      outputs: tx.outputs.map((output, n) => ({
        n,
        address: addressFromScript(output.scriptPubKey, this.params),
        value: output.value.toString(),
        scriptType: isP2pkh(output.scriptPubKey) ? "p2pkh" : isP2sh(output.scriptPubKey) ? "p2sh" : output.scriptPubKey[0] === 0x6a ? "nulldata" : "nonstandard",
      })),
    };
  }

  addressHistory(address: string, limit = 100) {
    const items: {
      txid: string;
      confirmed: boolean;
      height: number | null;
      blockHash: string | null;
      time: number;
      received: string;
      sent: string;
      net: string;
      coinbase: boolean;
    }[] = [];

    // Mempool first (newest)
    for (const entry of this.mempool.values()) {
      let received = 0n;
      let sent = 0n;
      for (const out of entry.tx.outputs) {
        if (addressFromScript(out.scriptPubKey, this.params) === address) received += out.value;
      }
      for (const inp of entry.tx.inputs) {
        const prev = this.lookup(inp.prevTxId, inp.vout) ?? this.historicOutput(inp.prevTxId, inp.vout);
        if (prev?.address === address) sent += prev.value;
      }
      if (received > 0n || sent > 0n) {
        items.push({
          txid: entry.txid,
          confirmed: false,
          height: null,
          blockHash: null,
          time: entry.time,
          received: received.toString(),
          sent: sent.toString(),
          net: (received - sent).toString(),
          coinbase: false,
        });
      }
    }

    // Confirmed blocks from tip down
    for (let h = this.main.length - 1; h >= 0 && items.length < limit; h--) {
      const block = this.main[h];
      for (const tx of block.transactions) {
        let received = 0n;
        let sent = 0n;
        const cb = isCoinbase(tx);
        for (const out of tx.outputs) {
          if (addressFromScript(out.scriptPubKey, this.params) === address) received += out.value;
        }
        if (!cb) {
          for (const inp of tx.inputs) {
            const prev = this.historicOutput(inp.prevTxId, inp.vout);
            if (prev?.address === address) sent += prev.value;
          }
        }
        if (received > 0n || sent > 0n) {
          items.push({
            txid: txidOf(tx),
            confirmed: true,
            height: block.height,
            blockHash: block.hash,
            time: block.header.timestamp,
            received: received.toString(),
            sent: sent.toString(),
            net: (received - sent).toString(),
            coinbase: cb,
          });
          if (items.length >= limit) break;
        }
      }
    }
    return items;
  }

  private adoptFresh(blocks: Block[]) {
    const kept = [...this.mempool.values()].map((entry) => entry.tx);
    const utxo = new Map<string, Utxo>();
    const txIndex = new Map<string, IndexedTx>();
    const issued = { v: 0n };
    const main: Block[] = [];
    let work = 0n;
    for (let i = 0; i < blocks.length; i++) {
      const hash = hashHeader(blocks[i].header).display;
      const block: Block = { ...blocks[i], hash, height: i };
      if (i === 0 && block.header.prevHash !== ZERO) throw new ChainError("gênese inválida");
      if (i > 0 && block.header.prevHash !== main[i - 1].hash) throw new ChainError("elo anterior quebrado");
      this.rejectFuture(block);
      this.applyOne(block, utxo, txIndex, issued, main);
      this.blocks.set(block.hash, block);
      main.push(block);
      work += workForTarget(bitsToTarget(block.header.bits));
    }
    this.main = main;
    this.utxo = utxo;
    this.replaceIndex(txIndex);
    this.issued = issued.v;
    this.totalWork = work;
    this.mempool.clear();
    for (const tx of kept) {
      try {
        this.addTransaction(tx);
      } catch {
        /* ficou inválida após o reorg */
      }
    }
  }

  private applyOne(
    block: Block,
    utxo: Map<string, Utxo>,
    txIndex: Map<string, IndexedTx>,
    issued: { v: bigint },
    main: Block[],
  ) {
    const height = block.height;
    if (main.length !== height) throw new ChainError("altura inconsistente");
    if (block.transactions.length === 0) throw new ChainError("bloco sem transações");
    const coinbase = block.transactions[0];
    if (!isCoinbase(coinbase)) throw new ChainError("a primeira transação precisa ser coinbase");
    if (block.transactions.slice(1).some((tx) => isCoinbase(tx))) throw new ChainError("coinbase extra");
    if (!startsWithHeight(coinbase.inputs[0].scriptSig, height)) throw new ChainError("coinbase sem a altura do bloco");
    const root = displayHash(merkleRoot(txidsInternal(block.transactions)));
    if (root !== block.header.merkleRoot) throw new ChainError("Merkle root não confere");
    if (block.header.bits !== this.expectedBits(main, height)) throw new ChainError("dificuldade inesperada");
    if (!meetsTarget(hashHeader(block.header).internal, bitsToTarget(block.header.bits))) {
      throw new ChainError("prova de trabalho inválida");
    }
    if (height > 0) {
      const times: number[] = [];
      for (let i = height - 1; i >= 0 && times.length < 11; i--) times.push(main[i].header.timestamp);
      times.sort((a, b) => a - b);
      const median = times[Math.floor(times.length / 2)] ?? 0;
      if (block.header.timestamp <= median) throw new ChainError("timestamp anterior à mediana");
    }
    if (height === 0) {
      for (const tx of block.transactions) txIndex.set(txidOf(tx), { tx, height, blockHash: block.hash });
      return;
    }

    const seen = new Set<string>();
    let fees = 0n;
    let bytes = 80;
    for (let t = 1; t < block.transactions.length; t++) {
      const tx = block.transactions[t];
      if (tx.version !== 1 && tx.version !== 2) throw new ChainError("versão de transação não suportada");
      this.assertLocktimeFinal(tx, height, block.header.timestamp);
      const txid = txidOf(tx);
      if (txIndex.has(txid)) throw new ChainError("txid repetido");
      bytes += txHex(tx).length / 2;
      if (bytes > this.params.maxBlockBytes || t > this.params.maxBlockTxs) throw new ChainError("bloco grande demais");
      let inValue = 0n;
      for (let i = 0; i < tx.inputs.length; i++) {
        const input = tx.inputs[i];
        const key = keyOf(input.prevTxId, input.vout);
        if (seen.has(key)) throw new ChainError("gasto duplo dentro do bloco");
        seen.add(key);
        const prevOut = utxo.get(key);
        if (!prevOut) throw new ChainError("entrada gasta ou inexistente");
        this.assertMature(prevOut, height);
        this.assertSequenceLock(tx, i, prevOut.height, main[prevOut.height]?.header.timestamp ?? 0, height, block.header.timestamp);
        if (!verifySpend(tx, i, prevOut.scriptPubKey)) throw new ChainError("assinatura inválida");
        inValue += prevOut.value;
        utxo.delete(key);
      }
      let outValue = 0n;
      for (const output of tx.outputs) {
        if (output.value < 0n || !isStandardOutputScript(output.scriptPubKey)) throw new ChainError("saída inválida");
        outValue += output.value;
      }
      if (outValue > inValue) throw new ChainError("transação cria moedas");
      fees += inValue - outValue;
      this.addOutputs(utxo, tx, txid, height, false);
      txIndex.set(txid, { tx, height, blockHash: block.hash });
    }

    const coinbaseId = txidOf(coinbase);
    if (txIndex.has(coinbaseId)) throw new ChainError("txid de coinbase repetido");
    let claimed = 0n;
    for (const output of coinbase.outputs) {
      if (output.value < 0n) throw new ChainError("coinbase negativa");
      if (output.value > 0n && !isP2pkh(output.scriptPubKey)) throw new ChainError("saída de coinbase inválida");
      claimed += output.value;
    }
    const subsidy = this.subsidy(height);
    if (claimed < fees || claimed > fees + subsidy) throw new ChainError("coinbase não respeita subsídio e taxas");
    const fresh = claimed - fees;
    if (issued.v + fresh > this.params.maxSupplySats) throw new ChainError("teto de 21.000.000 moedas atingido");
    issued.v += fresh;
    this.addOutputs(utxo, coinbase, coinbaseId, height, true);
    txIndex.set(coinbaseId, { tx: coinbase, height, blockHash: block.hash });
  }

  private expectedBits(main: Block[], height: number): number {
    if (height === 0) return this.params.initialBits;
    const prev = main[height - 1];
    if (!prev) throw new ChainError("bloco anterior ausente");
    const interval = this.params.difficultyAdjustmentInterval;
    if (height % interval !== 0) return prev.header.bits;
    const first = main[height - interval];
    if (!first) throw new ChainError("histórico curto demais para a dificuldade");
    let timespan = prev.header.timestamp - first.header.timestamp;
    const expected = interval * this.params.targetBlockTimeSec;
    const min = Math.max(1, Math.floor(expected / 4));
    const max = expected * 4;
    if (timespan < min) timespan = min;
    if (timespan > max) timespan = max;
    const next = clampTarget(
      (bitsToTarget(prev.header.bits) * BigInt(timespan)) / BigInt(Math.max(1, expected)),
      bitsToTarget(this.params.powLimitBits),
      bitsToTarget(this.params.powFloorBits),
    );
    return targetToBits(next);
  }

  private addOutputs(utxo: Map<string, Utxo>, tx: Transaction, txid: string, height: number, coinbase: boolean) {
    tx.outputs.forEach((output, vout) => {
      if (output.value === 0n || !isStandardOutputScript(output.scriptPubKey)) return;
      utxo.set(keyOf(txid, vout), {
        txid,
        vout,
        value: output.value,
        scriptPubKey: output.scriptPubKey,
        address: addressFromScript(output.scriptPubKey, this.params),
        height,
        coinbase,
      });
    });
  }

  private assertMature(utxo: Spendable, spendHeight: number) {
    if (utxo.coinbase && spendHeight - utxo.height < this.params.coinbaseMaturity) {
      throw new ChainError("coinbase ainda não maturada");
    }
  }

  private assertLocktimeFinal(tx: Transaction, spendHeight: number, spendTime: number) {
    if (tx.locktime === 0) return;
    const allFinal = tx.inputs.every((input) => (input.sequence >>> 0) === SEQUENCE_FINAL);
    if (allFinal) return;
    const lock = tx.locktime >>> 0;
    const threshold = lock < LOCKTIME_THRESHOLD ? spendHeight : spendTime;
    if (lock > threshold) {
      throw new ChainError("transação ainda travada por locktime");
    }
  }

  private assertSequenceLock(
    tx: Transaction,
    index: number,
    prevHeight: number,
    prevTime: number,
    spendHeight: number,
    spendTime: number,
  ) {
    if (tx.version < 2) return;
    const seq = tx.inputs[index].sequence >>> 0;
    if ((seq & SEQUENCE_LOCKTIME_DISABLE_FLAG) !== 0) return;
    const masked = seq & SEQUENCE_LOCKTIME_MASK;
    if ((seq & SEQUENCE_LOCKTIME_TYPE_FLAG) === 0) {
      if (spendHeight - prevHeight < masked) {
        throw new ChainError("transação ainda travada por timelock relativo (CSV)");
      }
    } else {
      if (spendTime - prevTime < masked * 512) {
        throw new ChainError("transação ainda travada por timelock relativo de tempo (CSV)");
      }
    }
  }

  private lookup(txid: string, vout: number): Spendable | null {
    const found = this.utxo.get(keyOf(txid, vout));
    if (found) return found;
    const mem = this.mempool.get(txid);
    const output = mem?.tx.outputs[vout];
    if (!output) return null;
    return {
      value: output.value,
      scriptPubKey: output.scriptPubKey,
      height: this.height,
      coinbase: false,
      address: addressFromScript(output.scriptPubKey, this.params),
    };
  }

  private historicOutput(txid: string, vout: number): Spendable | null {
    const indexed = this.txIndex.get(txid);
    const output = indexed?.tx.outputs[vout];
    if (!indexed || !output) return null;
    return {
      value: output.value,
      scriptPubKey: output.scriptPubKey,
      height: indexed.height,
      coinbase: isCoinbase(indexed.tx),
      address: addressFromScript(output.scriptPubKey, this.params),
    };
  }

  private selectTransactions(): MempoolEntry[] {
    const pending = [...this.mempool.values()].sort((a, b) => {
      const ar = (a.fee * 1000n) / BigInt(Math.max(1, a.size));
      const br = (b.fee * 1000n) / BigInt(Math.max(1, b.size));
      return ar === br ? 0 : ar > br ? -1 : 1;
    });
    const utxo = new Map(this.utxo);
    const chosen: MempoolEntry[] = [];
    const left = new Set(pending.map((entry) => entry.txid));
    let bytes = 200;
    let progressed = true;
    while (progressed && chosen.length < this.params.maxBlockTxs) {
      progressed = false;
      for (const entry of pending) {
        if (!left.has(entry.txid) || bytes + entry.size > this.params.maxBlockBytes) continue;
        if (!this.tryApply(entry.tx, utxo, this.height + 1)) continue;
        chosen.push(entry);
        left.delete(entry.txid);
        bytes += entry.size;
        progressed = true;
      }
    }
    return chosen;
  }

  private tryApply(tx: Transaction, utxo: Map<string, Utxo>, height: number): boolean {
    const scratch = new Map(utxo);
    try {
      this.consume(tx, scratch, height);
      for (const [k, v] of scratch) utxo.set(k, v);
      for (const key of [...utxo.keys()]) if (!scratch.has(key)) utxo.delete(key);
      return true;
    } catch {
      return false;
    }
  }

  private consume(tx: Transaction, utxo: Map<string, Utxo>, height: number) {
    const now = Math.max(Math.floor(Date.now() / 1000), this.tip.header.timestamp + 1);
    this.assertLocktimeFinal(tx, height, now);
    let inValue = 0n;
    for (let i = 0; i < tx.inputs.length; i++) {
      const input = tx.inputs[i];
      const prev = utxo.get(keyOf(input.prevTxId, input.vout));
      if (!prev) throw new ChainError("entrada ausente");
      this.assertMature(prev, height);
      this.assertSequenceLock(tx, i, prev.height, this.main[prev.height]?.header.timestamp ?? 0, height, now);
      if (!verifySpend(tx, i, prev.scriptPubKey)) throw new ChainError("assinatura inválida");
      inValue += prev.value;
      utxo.delete(keyOf(input.prevTxId, input.vout));
    }
    let outValue = 0n;
    for (const output of tx.outputs) outValue += output.value;
    if (outValue > inValue) throw new ChainError("transação cria moedas");
    this.addOutputs(utxo, tx, txidOf(tx), height, false);
  }

  private refreshMempool() {
    const txs = [...this.mempool.values()].map((entry) => entry.tx);
    this.mempool.clear();
    for (const tx of txs) {
      try {
        this.addTransaction(tx);
      } catch {
        /* removida */
      }
    }
  }

  private rejectFuture(block: Block) {
    if (block.header.timestamp > Math.floor(Date.now() / 1000) + 2 * 60 * 60) {
      throw new ChainError("bloco no futuro");
    }
  }

  private replaceIndex(txIndex: Map<string, IndexedTx>) {
    this.txIndex.clear();
    for (const [key, value] of txIndex) this.txIndex.set(key, value);
  }

  private walk(block: Block): Block[] {
    const chain: Block[] = [];
    let cursor: Block | undefined = block;
    const guard = new Set<string>();
    while (cursor && !guard.has(cursor.hash)) {
      guard.add(cursor.hash);
      chain.push(cursor);
      if (cursor.header.prevHash === ZERO) break;
      cursor = this.blocks.get(cursor.header.prevHash);
    }
    chain.reverse();
    if (chain[0]?.header.prevHash !== ZERO) throw new ChainError("cadeia não chega ao gênese");
    return chain.map((item, height) => ({ ...item, height }));
  }
}

export function coinbasePaying(params: ChainParams, height: number, address: string, value: bigint, extra: Uint8Array): Transaction {
  const output: TxOutput = { value, scriptPubKey: scriptForAddress(address, params) };
  return buildCoinbase({
    height,
    outputs: value > 0n ? [output] : [],
    extranonce: extra,
    tag: utf8(params.minerTag),
  }).tx;
}

export function assembleBlock(template: BlockTemplate, params: ChainParams, address: string, extranonce: Uint8Array): Block {
  const coinbase = coinbasePaying(params, template.height, address, BigInt(template.coinbasevalue), extranonce);
  const txs = [coinbase, ...template.transactions.map((tx) => txFromHex(tx.data))];
  const header: BlockHeader = {
    version: template.version,
    prevHash: template.previousblockhash,
    merkleRoot: displayHash(merkleRoot(txidsInternal(txs))),
    timestamp: template.curtime,
    bits: Number.parseInt(template.bits, 16),
    nonce: 0,
  };
  return { header, transactions: txs, hash: hashHeader(header).display, height: template.height };
}

export function mineBlock(block: Block, limit = 8_000_000): Block {
  const nonce = searchNonce(block.header, bitsToTarget(block.header.bits), limit);
  if (nonce === null) throw new ChainError("prova de trabalho não encontrada");
  return sealBlock(block, nonce);
}
