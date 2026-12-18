import {
  concat,
  equalBytes,
  hash160,
  ripemd160,
  sha256,
  sha256d,
  toHex,
} from "./primitives";

export const OP = {
  OP_0: 0x00,
  OP_PUSHDATA1: 0x4c,
  OP_PUSHDATA2: 0x4d,
  OP_1NEGATE: 0x4f,
  OP_1: 0x51,
  OP_2: 0x52,
  OP_3: 0x53,
  OP_16: 0x60,
  OP_NOP: 0x61,
  OP_IF: 0x63,
  OP_NOTIF: 0x64,
  OP_ELSE: 0x67,
  OP_ENDIF: 0x68,
  OP_VERIFY: 0x69,
  OP_RETURN: 0x6a,
  OP_DROP: 0x75,
  OP_DUP: 0x76,
  OP_OVER: 0x78,
  OP_SWAP: 0x7c,
  OP_SIZE: 0x82,
  OP_EQUAL: 0x87,
  OP_EQUALVERIFY: 0x88,
  OP_RIPEMD160: 0xa6,
  OP_SHA256: 0xa8,
  OP_HASH160: 0xa9,
  OP_HASH256: 0xaa,
  OP_CHECKSIG: 0xac,
  OP_CHECKSIGVERIFY: 0xad,
  OP_CHECKMULTISIG: 0xae,
  OP_CHECKMULTISIGVERIFY: 0xaf,
  OP_CHECKLOCKTIMEVERIFY: 0xb1,
  OP_CHECKSEQUENCEVERIFY: 0xb2,
} as const;

export const LOCKTIME_THRESHOLD = 500_000_000;
export const SEQUENCE_FINAL = 0xffffffff;
export const SEQUENCE_LOCKTIME_DISABLE_FLAG = 0x80000000;
export const SEQUENCE_LOCKTIME_TYPE_FLAG = 0x00400000;
export const SEQUENCE_LOCKTIME_MASK = 0x0000ffff;

export type ScriptContext = {
  txVersion: number;
  txLocktime: number;
  inputSequence: number;
  checkSig: (sig: Uint8Array, pubkey: Uint8Array, scriptCode: Uint8Array) => boolean;
};

export function encodeMinimalScriptNum(n: number | bigint): Uint8Array {
  let value = typeof n === "bigint" ? n : BigInt(Math.trunc(n));
  if (value === 0n) return new Uint8Array();
  const neg = value < 0n;
  let abs = neg ? -value : value;
  const bytes: number[] = [];
  while (abs > 0n) {
    bytes.push(Number(abs & 0xffn));
    abs >>= 8n;
  }
  if (bytes[bytes.length - 1] & 0x80) {
    bytes.push(neg ? 0x80 : 0x00);
  } else if (neg) {
    bytes[bytes.length - 1] |= 0x80;
  }
  return Uint8Array.from(bytes);
}

export function decodeMinimalScriptNum(bytes: Uint8Array, maxLen = 5): bigint | null {
  if (bytes.length > maxLen) return null;
  if (bytes.length === 0) return 0n;
  const last = bytes[bytes.length - 1];
  const neg = (last & 0x80) !== 0;
  let result = 0n;
  for (let i = 0; i < bytes.length; i++) {
    const b = i === bytes.length - 1 ? bytes[i] & 0x7f : bytes[i];
    result |= BigInt(b) << BigInt(8 * i);
  }
  return neg ? -result : result;
}

export function pushScriptData(data: Uint8Array): Uint8Array {
  if (data.length === 0) return Uint8Array.of(OP.OP_0);
  if (data.length === 1 && data[0] >= 1 && data[0] <= 16) return Uint8Array.of(0x50 + data[0]);
  if (data.length === 1 && data[0] === 0x81) return Uint8Array.of(OP.OP_1NEGATE);
  if (data.length < 76) return concat(Uint8Array.of(data.length), data);
  if (data.length <= 0xff) return concat(Uint8Array.of(OP.OP_PUSHDATA1, data.length), data);
  if (data.length <= 0xffff) {
    return concat(Uint8Array.of(OP.OP_PUSHDATA2, data.length & 0xff, (data.length >> 8) & 0xff), data);
  }
  throw new Error("push grande demais");
}

export function pushScriptNum(n: number | bigint): Uint8Array {
  const v = typeof n === "bigint" ? n : BigInt(Math.trunc(n));
  if (v === 0n) return Uint8Array.of(OP.OP_0);
  if (v === -1n) return Uint8Array.of(OP.OP_1NEGATE);
  if (v >= 1n && v <= 16n) return Uint8Array.of(0x50 + Number(v));
  return pushScriptData(encodeMinimalScriptNum(v));
}

export function isTruthy(item: Uint8Array | undefined): boolean {
  if (!item || item.length === 0) return false;
  for (let i = 0; i < item.length; i++) {
    if (item[i] !== 0) {
      // Negative zero (0x80 as last byte with all prior bytes zero) is false
      if (i === item.length - 1 && item[i] === 0x80) return false;
      return true;
    }
  }
  return false;
}

export function isP2sh(script: Uint8Array): boolean {
  return script.length === 23 && script[0] === OP.OP_HASH160 && script[1] === 0x14 && script[22] === OP.OP_EQUAL;
}

export function p2shScript(scriptHash: Uint8Array): Uint8Array {
  if (scriptHash.length !== 20) throw new Error("scriptHash inválido");
  const out = new Uint8Array(23);
  out[0] = OP.OP_HASH160;
  out[1] = 0x14;
  out.set(scriptHash, 2);
  out[22] = OP.OP_EQUAL;
  return out;
}

export function hash160FromP2sh(script: Uint8Array): Uint8Array | null {
  if (!isP2sh(script)) return null;
  return script.slice(2, 22);
}

export function isPushOnly(script: Uint8Array): boolean {
  let i = 0;
  while (i < script.length) {
    const op = script[i++];
    if (op === OP.OP_0 || op === OP.OP_1NEGATE || (op >= OP.OP_1 && op <= OP.OP_16)) continue;
    if (op >= 1 && op <= 75) {
      if (i + op > script.length) return false;
      i += op;
      continue;
    }
    if (op === OP.OP_PUSHDATA1) {
      if (i >= script.length) return false;
      const n = script[i++];
      if (i + n > script.length) return false;
      i += n;
      continue;
    }
    if (op === OP.OP_PUSHDATA2) {
      if (i + 1 >= script.length) return false;
      const n = script[i] | (script[i + 1] << 8);
      i += 2;
      if (i + n > script.length) return false;
      i += n;
      continue;
    }
    return false;
  }
  return true;
}

export function executeScript(script: Uint8Array, stack: Uint8Array[], ctx: ScriptContext): boolean {
  const execStack: boolean[] = [];
  let i = 0;
  let opCount = 0;
  const executing = () => execStack.every(Boolean);

  while (i < script.length) {
    const op = script[i++];
    const active = executing();

    // Data pushes
    if (op === OP.OP_0) {
      if (active) stack.push(new Uint8Array());
      continue;
    }
    if (op >= 1 && op <= 75) {
      if (i + op > script.length) return false;
      if (active) stack.push(script.slice(i, i + op));
      i += op;
      continue;
    }
    if (op === OP.OP_PUSHDATA1) {
      if (i >= script.length) return false;
      const n = script[i++];
      if (i + n > script.length) return false;
      if (active) stack.push(script.slice(i, i + n));
      i += n;
      continue;
    }
    if (op === OP.OP_PUSHDATA2) {
      if (i + 1 >= script.length) return false;
      const n = script[i] | (script[i + 1] << 8);
      i += 2;
      if (i + n > script.length) return false;
      if (active) stack.push(script.slice(i, i + n));
      i += n;
      continue;
    }
    if (op === OP.OP_1NEGATE) {
      if (active) stack.push(Uint8Array.of(0x81));
      continue;
    }
    if (op >= OP.OP_1 && op <= OP.OP_16) {
      if (active) stack.push(Uint8Array.of(op - 0x50));
      continue;
    }

    if (++opCount > 201) return false;

    // Flow control (must track even in non-executing branches)
    if (op === OP.OP_IF || op === OP.OP_NOTIF) {
      let branch = false;
      if (active) {
        const top = stack.pop();
        if (top === undefined) return false;
        const truth = isTruthy(top);
        branch = op === OP.OP_IF ? truth : !truth;
      }
      execStack.push(branch);
      continue;
    }
    if (op === OP.OP_ELSE) {
      if (execStack.length === 0) return false;
      execStack[execStack.length - 1] = !execStack[execStack.length - 1];
      continue;
    }
    if (op === OP.OP_ENDIF) {
      if (execStack.length === 0) return false;
      execStack.pop();
      continue;
    }

    if (!active) continue;

    switch (op) {
      case OP.OP_NOP:
        break;
      case OP.OP_VERIFY: {
        const top = stack.pop();
        if (!isTruthy(top)) return false;
        break;
      }
      case OP.OP_RETURN:
        return false;
      case OP.OP_DROP: {
        if (stack.length < 1) return false;
        stack.pop();
        break;
      }
      case OP.OP_DUP: {
        const top = stack[stack.length - 1];
        if (!top) return false;
        stack.push(top.slice());
        break;
      }
      case OP.OP_OVER: {
        if (stack.length < 2) return false;
        stack.push(stack[stack.length - 2].slice());
        break;
      }
      case OP.OP_SWAP: {
        if (stack.length < 2) return false;
        const a = stack[stack.length - 1];
        stack[stack.length - 1] = stack[stack.length - 2];
        stack[stack.length - 2] = a;
        break;
      }
      case OP.OP_SIZE: {
        const top = stack[stack.length - 1];
        if (!top) return false;
        stack.push(encodeMinimalScriptNum(top.length));
        break;
      }
      case OP.OP_EQUAL:
      case OP.OP_EQUALVERIFY: {
        const a = stack.pop();
        const b = stack.pop();
        if (!a || !b) return false;
        const eq = equalBytes(a, b);
        if (op === OP.OP_EQUALVERIFY) {
          if (!eq) return false;
        } else {
          stack.push(eq ? Uint8Array.of(1) : new Uint8Array());
        }
        break;
      }
      case OP.OP_RIPEMD160: {
        const top = stack.pop();
        if (!top) return false;
        stack.push(ripemd160(top));
        break;
      }
      case OP.OP_SHA256: {
        const top = stack.pop();
        if (!top) return false;
        stack.push(sha256(top));
        break;
      }
      case OP.OP_HASH160: {
        const top = stack.pop();
        if (!top) return false;
        stack.push(hash160(top));
        break;
      }
      case OP.OP_HASH256: {
        const top = stack.pop();
        if (!top) return false;
        stack.push(sha256d(top));
        break;
      }
      case OP.OP_CHECKSIG:
      case OP.OP_CHECKSIGVERIFY: {
        const pubkey = stack.pop();
        const sig = stack.pop();
        if (!pubkey || !sig) return false;
        const ok = ctx.checkSig(sig, pubkey, script);
        if (op === OP.OP_CHECKSIGVERIFY) {
          if (!ok) return false;
        } else {
          stack.push(ok ? Uint8Array.of(1) : new Uint8Array());
        }
        break;
      }
      case OP.OP_CHECKMULTISIG:
      case OP.OP_CHECKMULTISIGVERIFY: {
        const nKeysItem = stack.pop();
        if (!nKeysItem) return false;
        const nKeysBig = decodeMinimalScriptNum(nKeysItem, 4);
        if (nKeysBig === null || nKeysBig < 0n || nKeysBig > 20n) return false;
        const nKeys = Number(nKeysBig);
        if (stack.length < nKeys + 1) return false;
        const pubkeys: Uint8Array[] = [];
        for (let k = 0; k < nKeys; k++) pubkeys.push(stack.pop()!);
        const nSigsItem = stack.pop();
        if (!nSigsItem) return false;
        const nSigsBig = decodeMinimalScriptNum(nSigsItem, 4);
        if (nSigsBig === null || nSigsBig < 0n || nSigsBig > BigInt(nKeys)) return false;
        const nSigs = Number(nSigsBig);
        if (stack.length < nSigs + 1) return false;
        const sigs: Uint8Array[] = [];
        for (let s = 0; s < nSigs; s++) sigs.push(stack.pop()!);
        // Pop dummy element
        stack.pop();
        let ikey = 0;
        let isig = 0;
        let ok = true;
        while (isig < nSigs) {
          if (nKeys - ikey < nSigs - isig) {
            ok = false;
            break;
          }
          if (ctx.checkSig(sigs[isig], pubkeys[ikey], script)) {
            isig++;
          }
          ikey++;
        }
        if (op === OP.OP_CHECKMULTISIGVERIFY) {
          if (!ok) return false;
        } else {
          stack.push(ok ? Uint8Array.of(1) : new Uint8Array());
        }
        break;
      }
      case OP.OP_CHECKLOCKTIMEVERIFY: {
        const top = stack[stack.length - 1];
        if (!top) return false;
        const locktime = decodeMinimalScriptNum(top, 5);
        if (locktime === null || locktime < 0n) return false;
        if (ctx.inputSequence === SEQUENCE_FINAL) return false;
        const txLock = BigInt(ctx.txLocktime >>> 0);
        const sameKind =
          (txLock < BigInt(LOCKTIME_THRESHOLD) && locktime < BigInt(LOCKTIME_THRESHOLD)) ||
          (txLock >= BigInt(LOCKTIME_THRESHOLD) && locktime >= BigInt(LOCKTIME_THRESHOLD));
        if (!sameKind) return false;
        if (locktime > txLock) return false;
        break;
      }
      case OP.OP_CHECKSEQUENCEVERIFY: {
        const top = stack[stack.length - 1];
        if (!top) return false;
        const seqBig = decodeMinimalScriptNum(top, 5);
        if (seqBig === null || seqBig < 0n) return false;
        const seqNum = Number(seqBig);
        // Disable flag -> NOP
        if ((seqNum & SEQUENCE_LOCKTIME_DISABLE_FLAG) !== 0) break;
        if (ctx.txVersion < 2) return false;
        const txSeq = ctx.inputSequence >>> 0;
        if ((txSeq & SEQUENCE_LOCKTIME_DISABLE_FLAG) !== 0) return false;
        const txType = (txSeq & SEQUENCE_LOCKTIME_TYPE_FLAG) !== 0;
        const scriptType = (seqNum & SEQUENCE_LOCKTIME_TYPE_FLAG) !== 0;
        if (txType !== scriptType) return false;
        if ((seqNum & SEQUENCE_LOCKTIME_MASK) > (txSeq & SEQUENCE_LOCKTIME_MASK)) return false;
        break;
      }
      default:
        return false;
    }
    if (stack.length > 1000) return false;
  }

  return execStack.length === 0;
}

export function evaluateFullScript(
  scriptSig: Uint8Array,
  scriptPubKey: Uint8Array,
  ctx: ScriptContext,
): boolean {
  const stack: Uint8Array[] = [];
  if (!executeScript(scriptSig, stack, ctx)) return false;
  const p2shStackCopy = isP2sh(scriptPubKey) ? stack.map((item) => item.slice()) : null;
  if (!executeScript(scriptPubKey, stack, ctx)) return false;
  if (!isTruthy(stack[stack.length - 1])) return false;

  if (p2shStackCopy) {
    if (!isPushOnly(scriptSig)) return false;
    const redeemScript = p2shStackCopy.pop();
    if (!redeemScript) return false;
    if (!executeScript(redeemScript, p2shStackCopy, ctx)) return false;
    if (!isTruthy(p2shStackCopy[p2shStackCopy.length - 1])) return false;
  }
  return true;
}

export type HtlcParams = {
  secretHash: Uint8Array;
  recipientPubKeyHash: Uint8Array;
  refundPubKeyHash: Uint8Array;
  locktime: number;
  hashOp?: "sha256" | "hash160";
  relative?: boolean;
};

/**
 * Standard cross-chain Atomic Swap HTLC redeem script:
 *   OP_IF
 *     OP_SHA256|OP_HASH160 <secretHash> OP_EQUALVERIFY
 *     OP_DUP OP_HASH160 <recipientPubKeyHash> OP_EQUALVERIFY OP_CHECKSIG
 *   OP_ELSE
 *     <locktime> OP_CHECKLOCKTIMEVERIFY|OP_CHECKSEQUENCEVERIFY OP_DROP
 *     OP_DUP OP_HASH160 <refundPubKeyHash> OP_EQUALVERIFY OP_CHECKSIG
 *   OP_ENDIF
 */
export function buildHtlcRedeemScript(opts: HtlcParams): Uint8Array {
  const hashOp = opts.hashOp ?? "sha256";
  const expectedHashLen = hashOp === "sha256" ? 32 : 20;
  if (opts.secretHash.length !== expectedHashLen) {
    throw new Error(`secretHash deve ter ${expectedHashLen} bytes para ${hashOp}`);
  }
  if (opts.recipientPubKeyHash.length !== 20 || opts.refundPubKeyHash.length !== 20) {
    throw new Error("pubKeyHash inválido para HTLC");
  }
  if (!Number.isInteger(opts.locktime) || opts.locktime < 0) {
    throw new Error("locktime inválido para HTLC");
  }
  const hashOpcode = hashOp === "sha256" ? OP.OP_SHA256 : OP.OP_HASH160;
  const timelockOpcode = opts.relative ? OP.OP_CHECKSEQUENCEVERIFY : OP.OP_CHECKLOCKTIMEVERIFY;

  return concat(
    Uint8Array.of(OP.OP_IF, hashOpcode),
    pushScriptData(opts.secretHash),
    Uint8Array.of(OP.OP_EQUALVERIFY, OP.OP_DUP, OP.OP_HASH160),
    pushScriptData(opts.recipientPubKeyHash),
    Uint8Array.of(OP.OP_EQUALVERIFY, OP.OP_CHECKSIG, OP.OP_ELSE),
    pushScriptNum(opts.locktime),
    Uint8Array.of(timelockOpcode, OP.OP_DROP, OP.OP_DUP, OP.OP_HASH160),
    pushScriptData(opts.refundPubKeyHash),
    Uint8Array.of(OP.OP_EQUALVERIFY, OP.OP_CHECKSIG, OP.OP_ENDIF),
  );
}

const OP_NAMES: Record<number, string> = {
  [OP.OP_0]: "0",
  [OP.OP_1NEGATE]: "-1",
  [OP.OP_NOP]: "OP_NOP",
  [OP.OP_IF]: "OP_IF",
  [OP.OP_NOTIF]: "OP_NOTIF",
  [OP.OP_ELSE]: "OP_ELSE",
  [OP.OP_ENDIF]: "OP_ENDIF",
  [OP.OP_VERIFY]: "OP_VERIFY",
  [OP.OP_RETURN]: "OP_RETURN",
  [OP.OP_DROP]: "OP_DROP",
  [OP.OP_DUP]: "OP_DUP",
  [OP.OP_OVER]: "OP_OVER",
  [OP.OP_SWAP]: "OP_SWAP",
  [OP.OP_SIZE]: "OP_SIZE",
  [OP.OP_EQUAL]: "OP_EQUAL",
  [OP.OP_EQUALVERIFY]: "OP_EQUALVERIFY",
  [OP.OP_RIPEMD160]: "OP_RIPEMD160",
  [OP.OP_SHA256]: "OP_SHA256",
  [OP.OP_HASH160]: "OP_HASH160",
  [OP.OP_HASH256]: "OP_HASH256",
  [OP.OP_CHECKSIG]: "OP_CHECKSIG",
  [OP.OP_CHECKSIGVERIFY]: "OP_CHECKSIGVERIFY",
  [OP.OP_CHECKMULTISIG]: "OP_CHECKMULTISIG",
  [OP.OP_CHECKMULTISIGVERIFY]: "OP_CHECKMULTISIGVERIFY",
  [OP.OP_CHECKLOCKTIMEVERIFY]: "OP_CHECKLOCKTIMEVERIFY",
  [OP.OP_CHECKSEQUENCEVERIFY]: "OP_CHECKSEQUENCEVERIFY",
};

export function disassembleScript(script: Uint8Array): string {
  const parts: string[] = [];
  let i = 0;
  while (i < script.length) {
    const op = script[i++];
    if (op >= 1 && op <= 75) {
      parts.push(toHex(script.slice(i, i + op)));
      i += op;
      continue;
    }
    if (op === OP.OP_PUSHDATA1) {
      const n = script[i++] ?? 0;
      parts.push(toHex(script.slice(i, i + n)));
      i += n;
      continue;
    }
    if (op === OP.OP_PUSHDATA2) {
      const n = (script[i] ?? 0) | ((script[i + 1] ?? 0) << 8);
      i += 2;
      parts.push(toHex(script.slice(i, i + n)));
      i += n;
      continue;
    }
    if (op >= OP.OP_1 && op <= OP.OP_16) {
      parts.push(String(op - 0x50));
      continue;
    }
    parts.push(OP_NAMES[op] ?? `OP_UNKNOWN_0x${op.toString(16).padStart(2, "0")}`);
  }
  return parts.join(" ");
}
