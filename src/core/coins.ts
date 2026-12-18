import type { ChainParams } from "../../chainparams";
import {
  BufReader,
  BufWriter,
  base58CheckDecode,
  base58CheckEncode,
  bitsToTarget,
  concat,
  displayHash,
  equalBytes,
  fromHex,
  hash160,
  isZeroHash,
  meetsTarget,
  reverseBytes,
  secp,
  sha256d,
  toHex,
  utf8,
  zeroHash,
} from "./primitives";
import {
  LOCKTIME_THRESHOLD,
  OP,
  SEQUENCE_FINAL,
  SEQUENCE_LOCKTIME_DISABLE_FLAG,
  SEQUENCE_LOCKTIME_MASK,
  SEQUENCE_LOCKTIME_TYPE_FLAG,
  buildHtlcRedeemScript,
  disassembleScript,
  evaluateFullScript,
  hash160FromP2sh,
  isP2sh,
  p2shScript,
  pushScriptData,
  pushScriptNum,
  type HtlcParams,
} from "./script";

export {
  LOCKTIME_THRESHOLD,
  OP,
  SEQUENCE_FINAL,
  SEQUENCE_LOCKTIME_DISABLE_FLAG,
  SEQUENCE_LOCKTIME_MASK,
  SEQUENCE_LOCKTIME_TYPE_FLAG,
  buildHtlcRedeemScript,
  disassembleScript,
  hash160FromP2sh,
  isP2sh,
  p2shScript,
  pushScriptData,
  pushScriptNum,
  type HtlcParams,
};

export type TxInput = {
  prevTxId: string;
  vout: number;
  scriptSig: Uint8Array;
  sequence: number;
};

export type TxOutput = {
  value: bigint;
  scriptPubKey: Uint8Array;
};

export type Transaction = {
  version: number;
  inputs: TxInput[];
  outputs: TxOutput[];
  locktime: number;
};

export type BlockHeader = {
  version: number;
  prevHash: string;
  merkleRoot: string;
  timestamp: number;
  bits: number;
  nonce: number;
};

export type Block = {
  header: BlockHeader;
  transactions: Transaction[];
  hash: string;
  height: number;
};

export class CoinError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CoinError";
  }
}

export function encodeScriptNum(n: number): Uint8Array {
  if (n === 0) return Uint8Array.of(0x00);
  if (n >= 1 && n <= 16) return Uint8Array.of(0x50 + n);
  const bytes: number[] = [];
  let x = n;
  while (x > 0) {
    bytes.push(x & 0xff);
    x >>= 8;
  }
  if (bytes[bytes.length - 1] & 0x80) bytes.push(0x00);
  return Uint8Array.from([bytes.length, ...bytes]);
}

export function pushData(data: Uint8Array): Uint8Array {
  if (data.length < 76) return concat(Uint8Array.of(data.length), data);
  if (data.length <= 0xff) return concat(Uint8Array.of(0x4c, data.length), data);
  throw new CoinError("push grande demais");
}

export function p2pkhScript(pubKeyHash: Uint8Array): Uint8Array {
  if (pubKeyHash.length !== 20) throw new CoinError("hash160 inválido");
  const out = new Uint8Array(25);
  out[0] = 0x76;
  out[1] = 0xa9;
  out[2] = 0x14;
  out.set(pubKeyHash, 3);
  out[23] = 0x88;
  out[24] = 0xac;
  return out;
}

export function opReturnScript(data: Uint8Array): Uint8Array {
  return concat(Uint8Array.of(0x6a), pushData(data));
}

export function isP2pkh(script: Uint8Array): boolean {
  return (
    script.length === 25 &&
    script[0] === 0x76 &&
    script[1] === 0xa9 &&
    script[2] === 0x14 &&
    script[23] === 0x88 &&
    script[24] === 0xac
  );
}

export function isStandardOutputScript(script: Uint8Array): boolean {
  return isP2pkh(script) || isP2sh(script);
}

export function hash160FromScript(script: Uint8Array): Uint8Array | null {
  if (isP2pkh(script)) return script.slice(3, 23);
  if (isP2sh(script)) return hash160FromP2sh(script);
  return null;
}

function derEncode(compact: Uint8Array): Uint8Array {
  const parts = [compact.slice(0, 32), compact.slice(32, 64)].map((raw) => {
    let i = 0;
    while (i < raw.length - 1 && raw[i] === 0) i++;
    const body = raw.slice(i);
    const bytes = body[0] & 0x80 ? concat(Uint8Array.of(0), body) : body;
    return concat(Uint8Array.of(0x02, bytes.length), bytes);
  });
  const body = concat(parts[0], parts[1]);
  return concat(Uint8Array.of(0x30, body.length), body);
}

function derToCompact(der: Uint8Array): Uint8Array | null {
  try {
    if (der[0] !== 0x30) return null;
    const len = der[1];
    if (der.length !== len + 2) return null;
    let i = 2;
    const read = () => {
      if (der[i++] !== 0x02) return null;
      const n = der[i++];
      const slice = der.slice(i, i + n);
      i += n;
      if (slice.length === 0 || slice.length > 33) return null;
      let v = 0n;
      for (const b of slice) v = (v << 8n) + BigInt(b);
      return v;
    };
    const r = read();
    const s = read();
    if (r === null || s === null || i !== der.length) return null;
    const put = (n: bigint) => {
      const out = new Uint8Array(32);
      let x = n;
      for (let k = 31; k >= 0; k--) {
        out[k] = Number(x & 0xffn);
        x >>= 8n;
      }
      return out;
    };
    return concat(put(r), put(s));
  } catch {
    return null;
  }
}

export type WalletKeys = {
  secret: Uint8Array;
  publicKey: Uint8Array;
  address: string;
  wif: string;
};

export function createWallet(params: ChainParams): WalletKeys {
  return walletFromSecret(secp.utils.randomSecretKey(), params);
}

export function walletFromSecret(secret: Uint8Array, params: ChainParams): WalletKeys {
  if (!secp.utils.isValidSecretKey(secret)) throw new CoinError("chave privada inválida");
  const publicKey = secp.getPublicKey(secret, true);
  const payload = new Uint8Array(34);
  payload[0] = params.wifVersion;
  payload.set(secret, 1);
  payload[33] = 0x01;
  return {
    secret,
    publicKey,
    address: addressFromHash(hash160(publicKey), params),
    wif: base58CheckEncode(payload),
  };
}

export function importWif(wif: string, params: ChainParams): WalletKeys {
  const payload = base58CheckDecode(wif.trim());
  if (payload.length !== 34 || payload[0] !== params.wifVersion || payload[33] !== 0x01) {
    throw new CoinError("WIF inválida para esta rede");
  }
  return walletFromSecret(payload.slice(1, 33), params);
}

export function addressFromHash(pubKeyHash: Uint8Array, params: ChainParams): string {
  return base58CheckEncode(concat(Uint8Array.of(params.pubKeyHashVersion), pubKeyHash));
}

export function p2shAddressFromHash(scriptHash: Uint8Array, params: ChainParams): string {
  return base58CheckEncode(concat(Uint8Array.of(params.scriptHashVersion), scriptHash));
}

export function p2shAddressFromScript(redeemScript: Uint8Array, params: ChainParams): string {
  return p2shAddressFromHash(hash160(redeemScript), params);
}

export function addressToHash(address: string, params: ChainParams): Uint8Array {
  const payload = base58CheckDecode(address.trim());
  if (payload.length !== 21 || payload[0] !== params.pubKeyHashVersion) {
    throw new CoinError("endereço inválido nesta rede");
  }
  return payload.slice(1);
}

export function validateAddressInfo(
  address: string,
  params: ChainParams,
): { isvalid: boolean; address?: string; scriptPubKey?: string; isscript?: boolean; pubkeyhash?: string } {
  try {
    const clean = address.trim();
    const payload = base58CheckDecode(clean);
    if (payload.length !== 21) return { isvalid: false };
    const hash = payload.slice(1);
    if (payload[0] === params.pubKeyHashVersion) {
      return {
        isvalid: true,
        address: clean,
        scriptPubKey: toHex(p2pkhScript(hash)),
        isscript: false,
        pubkeyhash: toHex(hash),
      };
    }
    if (payload[0] === params.scriptHashVersion) {
      return {
        isvalid: true,
        address: clean,
        scriptPubKey: toHex(p2shScript(hash)),
        isscript: true,
      };
    }
    return { isvalid: false };
  } catch {
    return { isvalid: false };
  }
}

export function scriptForAddress(address: string, params: ChainParams): Uint8Array {
  const payload = base58CheckDecode(address.trim());
  if (payload.length !== 21) throw new CoinError("endereço inválido nesta rede");
  if (payload[0] === params.pubKeyHashVersion) return p2pkhScript(payload.slice(1));
  if (payload[0] === params.scriptHashVersion) return p2shScript(payload.slice(1));
  throw new CoinError("endereço inválido nesta rede");
}

export function addressFromScript(script: Uint8Array, params: ChainParams): string | null {
  if (isP2pkh(script)) return addressFromHash(script.slice(3, 23), params);
  if (isP2sh(script)) return p2shAddressFromHash(script.slice(2, 22), params);
  return null;
}

export function serializeTx(tx: Transaction): Uint8Array {
  const w = new BufWriter();
  w.u32(tx.version);
  w.varint(tx.inputs.length);
  for (const input of tx.inputs) {
    w.bytes(reverseBytes(fromHex(input.prevTxId)));
    w.u32(input.vout);
    w.varint(input.scriptSig.length);
    w.bytes(input.scriptSig);
    w.u32(input.sequence);
  }
  w.varint(tx.outputs.length);
  for (const output of tx.outputs) {
    w.u64(output.value);
    w.varint(output.scriptPubKey.length);
    w.bytes(output.scriptPubKey);
  }
  w.u32(tx.locktime);
  return w.finish();
}

export function parseTx(bytes: Uint8Array): Transaction {
  const r = new BufReader(bytes);
  const tx = readTx(r);
  if (r.remaining !== 0) throw new CoinError("bytes sobrando na transação");
  return tx;
}

function readTx(r: BufReader): Transaction {
  const version = r.u32();
  const inCount = r.varint();
  const inputs: TxInput[] = [];
  for (let i = 0; i < inCount; i++) {
    const prevTxId = displayHash(r.bytes(32));
    const vout = r.u32();
    const scriptLen = r.varint();
    const scriptSig = r.bytes(scriptLen);
    const sequence = r.u32();
    inputs.push({ prevTxId, vout, scriptSig, sequence });
  }
  const outCount = r.varint();
  const outputs: TxOutput[] = [];
  for (let i = 0; i < outCount; i++) {
    const value = r.u64();
    const scriptLen = r.varint();
    outputs.push({ value, scriptPubKey: r.bytes(scriptLen) });
  }
  const locktime = r.u32();
  return { version, inputs, outputs, locktime };
}

export function txidOf(tx: Transaction): string {
  return displayHash(sha256d(serializeTx(tx)));
}

export function txHex(tx: Transaction): string {
  return toHex(serializeTx(tx));
}

export function txFromHex(hex: string): Transaction {
  return parseTx(fromHex(hex));
}

export function isCoinbase(tx: Transaction): boolean {
  return tx.inputs.length === 1 && isZeroHash(tx.inputs[0].prevTxId) && tx.inputs[0].vout === 0xffffffff;
}

export function sighash(tx: Transaction, index: number, prevScript: Uint8Array): Uint8Array {
  const w = new BufWriter();
  w.u32(tx.version);
  w.varint(tx.inputs.length);
  tx.inputs.forEach((input, i) => {
    w.bytes(reverseBytes(fromHex(input.prevTxId)));
    w.u32(input.vout);
    const script = i === index ? prevScript : new Uint8Array();
    w.varint(script.length);
    w.bytes(script);
    w.u32(input.sequence);
  });
  w.varint(tx.outputs.length);
  for (const output of tx.outputs) {
    w.u64(output.value);
    w.varint(output.scriptPubKey.length);
    w.bytes(output.scriptPubKey);
  }
  w.u32(tx.locktime);
  w.u32(1);
  return sha256d(w.finish());
}

export function signRawSig(tx: Transaction, index: number, secret: Uint8Array, scriptCode: Uint8Array): Uint8Array {
  const hash = sighash(tx, index, scriptCode);
  const compact = secp.sign(hash, secret, { prehash: false, lowS: true });
  return concat(derEncode(compact), Uint8Array.of(0x01));
}

export function signInput(tx: Transaction, index: number, secret: Uint8Array, prevScript: Uint8Array): Uint8Array {
  const sig = signRawSig(tx, index, secret, prevScript);
  const pubkey = secp.getPublicKey(secret, true);
  return concat(pushData(sig), pushData(pubkey));
}

export function signP2shHtlcClaim(
  tx: Transaction,
  index: number,
  secret: Uint8Array,
  preimage: Uint8Array,
  redeemScript: Uint8Array,
): Uint8Array {
  const sig = signRawSig(tx, index, secret, redeemScript);
  const pubkey = secp.getPublicKey(secret, true);
  return concat(
    pushScriptData(sig),
    pushScriptData(pubkey),
    pushScriptData(preimage),
    Uint8Array.of(OP.OP_1),
    pushScriptData(redeemScript),
  );
}

export function signP2shHtlcRefund(
  tx: Transaction,
  index: number,
  secret: Uint8Array,
  redeemScript: Uint8Array,
): Uint8Array {
  const sig = signRawSig(tx, index, secret, redeemScript);
  const pubkey = secp.getPublicKey(secret, true);
  return concat(
    pushScriptData(sig),
    pushScriptData(pubkey),
    Uint8Array.of(OP.OP_0),
    pushScriptData(redeemScript),
  );
}

export function signTransaction(
  tx: Transaction,
  secrets: Uint8Array[],
  prevScripts: Uint8Array[],
): Transaction {
  if (secrets.length !== tx.inputs.length || prevScripts.length !== tx.inputs.length) {
    throw new CoinError("faltam chaves para assinar");
  }
  const inputs = tx.inputs.map((input, i) => ({
    ...input,
    scriptSig: signInput(tx, i, secrets[i], prevScripts[i]),
  }));
  return { ...tx, inputs };
}

function checkSig(sig: Uint8Array, pubkey: Uint8Array, hash: Uint8Array): boolean {
  if (sig.length < 9 || sig[sig.length - 1] !== 0x01) return false;
  const compact = derToCompact(sig.slice(0, -1));
  if (!compact || pubkey.length !== 33) return false;
  try {
    return secp.verify(compact, hash, pubkey, { prehash: false, lowS: true });
  } catch {
    return false;
  }
}

export function evalScripts(scriptSig: Uint8Array, scriptPubKey: Uint8Array, hash: Uint8Array): boolean {
  const stack: Uint8Array[] = [];
  const run = (script: Uint8Array) => {
    let i = 0;
    while (i < script.length) {
      const op = script[i++];
      if (op === 0x00) {
        stack.push(new Uint8Array());
        continue;
      }
      if (op >= 1 && op <= 75) {
        if (i + op > script.length) return false;
        stack.push(script.slice(i, i + op));
        i += op;
        continue;
      }
      if (op === 0x4c) {
        if (i >= script.length) return false;
        const n = script[i++];
        if (i + n > script.length) return false;
        stack.push(script.slice(i, i + n));
        i += n;
        continue;
      }
      if (op === 0x76) {
        const top = stack[stack.length - 1];
        if (!top) return false;
        stack.push(top.slice());
        continue;
      }
      if (op === 0xa9) {
        const top = stack.pop();
        if (!top) return false;
        stack.push(hash160(top));
        continue;
      }
      if (op === 0x88) {
        const a = stack.pop();
        const b = stack.pop();
        if (!a || !b || !equalBytes(a, b)) return false;
        continue;
      }
      if (op === 0xac) {
        const pubkey = stack.pop();
        const sig = stack.pop();
        if (!pubkey || !sig) return false;
        stack.push(checkSig(sig, pubkey, hash) ? Uint8Array.of(1) : new Uint8Array());
        continue;
      }
      return false;
    }
    return true;
  };
  if (!run(scriptSig) || !run(scriptPubKey)) return false;
  const top = stack[stack.length - 1];
  return !!top && top.some((b) => b !== 0);
}

export function verifySpend(tx: Transaction, index: number, prevScript: Uint8Array): boolean {
  if (!isP2pkh(prevScript) && !isP2sh(prevScript)) return false;
  const input = tx.inputs[index];
  if (!input) return false;
  return evaluateFullScript(input.scriptSig, prevScript, {
    txVersion: tx.version,
    txLocktime: tx.locktime,
    inputSequence: input.sequence >>> 0,
    checkSig: (sig, pubkey, scriptCode) => checkSig(sig, pubkey, sighash(tx, index, scriptCode)),
  });
}

export function merkleRoot(txidsInternal: Uint8Array[]): Uint8Array {
  if (txidsInternal.length === 0) return new Uint8Array(32);
  let level = txidsInternal.map((t) => t.slice());
  while (level.length > 1) {
    if (level.length % 2 === 1) level.push(level[level.length - 1].slice());
    const next: Uint8Array[] = [];
    for (let i = 0; i < level.length; i += 2) next.push(sha256d(concat(level[i], level[i + 1])));
    level = next;
  }
  return level[0];
}

export function merkleBranch(txidsInternal: Uint8Array[], index: number): Uint8Array[] {
  let level = txidsInternal.map((t) => t.slice());
  let idx = index;
  const branch: Uint8Array[] = [];
  while (level.length > 1) {
    if (level.length % 2 === 1) level.push(level[level.length - 1].slice());
    branch.push(level[idx ^ 1].slice());
    const next: Uint8Array[] = [];
    for (let i = 0; i < level.length; i += 2) next.push(sha256d(concat(level[i], level[i + 1])));
    level = next;
    idx >>= 1;
  }
  return branch;
}

export function merkleRootFromBranch(coinbaseInternal: Uint8Array, branch: Uint8Array[]): Uint8Array {
  let h = coinbaseInternal.slice();
  let idx = 0;
  for (const sib of branch) {
    h = (idx & 1) === 0 ? sha256d(concat(h, sib)) : sha256d(concat(sib, h));
    idx >>= 1;
  }
  return h;
}

export function txidsInternal(txs: Transaction[]): Uint8Array[] {
  return txs.map((tx) => reverseBytes(fromHex(txidOf(tx))));
}

export function serializeHeader(header: BlockHeader): Uint8Array {
  const w = new BufWriter();
  w.u32(header.version);
  w.bytes(reverseBytes(fromHex(header.prevHash)));
  w.bytes(reverseBytes(fromHex(header.merkleRoot)));
  w.u32(header.timestamp);
  w.u32(header.bits);
  w.u32(header.nonce);
  return w.finish();
}

export function hashHeader(header: BlockHeader): { display: string; internal: Uint8Array } {
  const internal = sha256d(serializeHeader(header));
  return { display: displayHash(internal), internal };
}

export function headerMeetsTarget(header: BlockHeader, target: bigint): boolean {
  return meetsTarget(hashHeader(header).internal, target);
}

export function serializeBlock(block: Block): Uint8Array {
  const w = new BufWriter();
  w.bytes(serializeHeader(block.header));
  w.varint(block.transactions.length);
  for (const tx of block.transactions) w.bytes(serializeTx(tx));
  return w.finish();
}

export function blockHex(block: Block): string {
  return toHex(serializeBlock(block));
}

export function parseBlock(bytes: Uint8Array): Block {
  const r = new BufReader(bytes);
  const version = r.u32();
  const prevHash = displayHash(r.bytes(32));
  const merkleRoot = displayHash(r.bytes(32));
  const timestamp = r.u32();
  const bits = r.u32();
  const nonce = r.u32();
  const count = r.varint();
  const transactions: Transaction[] = [];
  for (let i = 0; i < count; i++) transactions.push(readTx(r));
  if (r.remaining !== 0) throw new CoinError("bytes sobrando no bloco");
  const header = { version, prevHash, merkleRoot, timestamp, bits, nonce };
  return { header, transactions, hash: hashHeader(header).display, height: -1 };
}

export function blockFromHex(hex: string): Block {
  return parseBlock(fromHex(hex));
}

export function buildCoinbase(opts: {
  height: number;
  outputs: TxOutput[];
  extranonce: Uint8Array;
  tag?: Uint8Array;
}): { tx: Transaction; coinb1: Uint8Array; coinb2: Uint8Array } {
  if (opts.extranonce.length === 0 || opts.extranonce.length >= 76) {
    throw new CoinError("extranonce inválido");
  }
  const heightPush = encodeScriptNum(opts.height);
  const tagPush = opts.tag && opts.tag.length ? pushData(opts.tag) : new Uint8Array();
  const scriptLen = heightPush.length + 1 + opts.extranonce.length + tagPush.length;
  const head = new BufWriter();
  head.u32(1);
  head.varint(1);
  head.bytes(new Uint8Array(32));
  head.u32(0xffffffff);
  head.varint(scriptLen);
  head.bytes(heightPush);
  head.u8(opts.extranonce.length);
  const tail = new BufWriter();
  tail.bytes(tagPush);
  tail.u32(0xffffffff);
  tail.varint(opts.outputs.length);
  for (const output of opts.outputs) {
    tail.u64(output.value);
    tail.varint(output.scriptPubKey.length);
    tail.bytes(output.scriptPubKey);
  }
  tail.u32(0);
  const coinb1 = head.finish();
  const coinb2 = tail.finish();
  const tx = parseTx(concat(coinb1, opts.extranonce, coinb2));
  return { tx, coinb1, coinb2 };
}

export function startsWithHeight(scriptSig: Uint8Array, height: number): boolean {
  const prefix = encodeScriptNum(height);
  if (scriptSig.length < prefix.length) return false;
  return equalBytes(scriptSig.slice(0, prefix.length), prefix);
}

export function searchNonce(header: BlockHeader, target: bigint, limit = 8_000_000): number | null {
  const base = serializeHeader({ ...header, nonce: 0 });
  for (let nonce = 0; nonce < limit; nonce++) {
    base[76] = nonce & 0xff;
    base[77] = (nonce >>> 8) & 0xff;
    base[78] = (nonce >>> 16) & 0xff;
    base[79] = (nonce >>> 24) & 0xff;
    if (meetsTarget(sha256d(base), target)) return nonce;
  }
  return null;
}

export function sealBlock(block: Block, nonce: number): Block {
  const header = { ...block.header, nonce };
  return { ...block, header, hash: hashHeader(header).display };
}

export const GENESIS_PREV = zeroHash();

export function buildGenesis(params: ChainParams): Block {
  const message = utf8(params.genesisMessage);
  const { tx } = buildCoinbase({
    height: 0,
    outputs: [{ value: 0n, scriptPubKey: opReturnScript(message) }],
    extranonce: message.slice(0, 32),
    tag: utf8(params.minerTag),
  });
  const root = displayHash(merkleRoot(txidsInternal([tx])));
  const header: BlockHeader = {
    version: 1,
    prevHash: GENESIS_PREV,
    merkleRoot: root,
    timestamp: params.genesisTimestamp,
    bits: params.initialBits,
    nonce: 0,
  };
  const nonce = searchNonce(header, bitsToTarget(params.initialBits));
  if (nonce === null) throw new CoinError("não foi possível minerar o bloco gênese");
  return { header: { ...header, nonce }, transactions: [tx], hash: hashHeader({ ...header, nonce }).display, height: 0 };
}
