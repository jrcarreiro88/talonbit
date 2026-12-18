import { hmac } from "@noble/hashes/hmac.js";
import { ripemd160 } from "@noble/hashes/legacy.js";
import { sha256 } from "@noble/hashes/sha2.js";
import * as secp from "@noble/secp256k1";
import { COIN } from "../../chainparams";

if (!secp.hashes.sha256) {
  secp.hashes.sha256 = (message) => sha256(message);
  secp.hashes.hmacSha256 = (key, message) => hmac(sha256, key, message);
}

export { secp, sha256, ripemd160 };

const HEX = "0123456789abcdef";

export function toHex(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += HEX[b >> 4] + HEX[b & 15];
  return s;
}

export function fromHex(hex: string): Uint8Array {
  const h = hex.trim().toLowerCase();
  if (h.length % 2 !== 0 || /[^0-9a-f]/.test(h)) throw new Error("hex inválido");
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(h.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function concat(...parts: Uint8Array[]): Uint8Array {
  let n = 0;
  for (const p of parts) n += p.length;
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}

export function reverseBytes(bytes: Uint8Array): Uint8Array {
  const out = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) out[i] = bytes[bytes.length - 1 - i];
  return out;
}

export function sha256d(data: Uint8Array): Uint8Array {
  return sha256(sha256(data));
}

export function hash160(data: Uint8Array): Uint8Array {
  return ripemd160(sha256(data));
}

export function utf8(s: string): Uint8Array {
  return new TextEncoder().encode(s);
}

export function displayHash(internal: Uint8Array): string {
  return toHex(reverseBytes(internal));
}

export class BufWriter {
  private parts: Uint8Array[] = [];
  private len = 0;

  u8(n: number) {
    this.parts.push(Uint8Array.of(n & 0xff));
    this.len += 1;
    return this;
  }

  u32(n: number) {
    const b = new Uint8Array(4);
    const v = n >>> 0;
    b[0] = v & 0xff;
    b[1] = (v >>> 8) & 0xff;
    b[2] = (v >>> 16) & 0xff;
    b[3] = (v >>> 24) & 0xff;
    this.parts.push(b);
    this.len += 4;
    return this;
  }

  u64(n: bigint) {
    if (n < 0n || n > 0xffffffffffffffffn) throw new Error("u64 fora do intervalo");
    const b = new Uint8Array(8);
    let x = n;
    for (let i = 0; i < 8; i++) {
      b[i] = Number(x & 0xffn);
      x >>= 8n;
    }
    this.parts.push(b);
    this.len += 8;
    return this;
  }

  bytes(b: Uint8Array) {
    this.parts.push(b);
    this.len += b.length;
    return this;
  }

  varint(n: number) {
    if (!Number.isInteger(n) || n < 0) throw new Error("varint inválido");
    if (n < 0xfd) this.u8(n);
    else if (n <= 0xffff) {
      this.u8(0xfd);
      this.u8(n & 0xff);
      this.u8((n >> 8) & 0xff);
    } else if (n <= 0xffffffff) {
      this.u8(0xfe);
      this.u32(n);
    } else throw new Error("varint grande demais");
    return this;
  }

  finish(): Uint8Array {
    const out = new Uint8Array(this.len);
    let o = 0;
    for (const p of this.parts) {
      out.set(p, o);
      o += p.length;
    }
    return out;
  }
}

export class BufReader {
  private o = 0;
  constructor(private readonly b: Uint8Array) {}

  u8(): number {
    if (this.o >= this.b.length) throw new Error("transação truncada");
    return this.b[this.o++];
  }

  u32(): number {
    const n = this.u8() | (this.u8() << 8) | (this.u8() << 16) | (this.u8() << 24);
    return n >>> 0;
  }

  u64(): bigint {
    let n = 0n;
    for (let i = 0; i < 8; i++) n += BigInt(this.u8()) << (8n * BigInt(i));
    return n;
  }

  bytes(n: number): Uint8Array {
    if (this.o + n > this.b.length) throw new Error("transação truncada");
    const s = this.b.slice(this.o, this.o + n);
    this.o += n;
    return s;
  }

  varint(): number {
    const f = this.u8();
    if (f < 0xfd) return f;
    if (f === 0xfd) return this.u8() | (this.u8() << 8);
    if (f === 0xfe) return this.u32();
    throw new Error("varint não suportado");
  }

  rest(): Uint8Array {
    return this.b.slice(this.o);
  }

  get remaining(): number {
    return this.b.length - this.o;
  }
}

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

export function base58Encode(bytes: Uint8Array): string {
  let zeros = 0;
  while (zeros < bytes.length && bytes[zeros] === 0) zeros++;
  const digits = [0];
  for (let i = zeros; i < bytes.length; i++) {
    let carry = bytes[i];
    for (let j = 0; j < digits.length; j++) {
      const x = digits[j] * 256 + carry;
      digits[j] = x % 58;
      carry = Math.floor(x / 58);
    }
    while (carry > 0) {
      digits.push(carry % 58);
      carry = Math.floor(carry / 58);
    }
  }
  let s = "1".repeat(zeros);
  for (let i = digits.length - 1; i >= 0; i--) s += ALPHABET[digits[i]];
  return s;
}

export function base58Decode(str: string): Uint8Array {
  if (str.length === 0) return new Uint8Array();
  const bytes = [0];
  for (const ch of str) {
    const value = ALPHABET.indexOf(ch);
    if (value < 0) throw new Error("base58 inválido");
    let carry = value;
    for (let j = 0; j < bytes.length; j++) {
      carry += bytes[j] * 58;
      bytes[j] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) {
      bytes.push(carry & 0xff);
      carry >>= 8;
    }
  }
  let leading = 0;
  while (leading < str.length && str[leading] === "1") leading++;
  const out = new Uint8Array(leading + bytes.length);
  for (let i = 0; i < bytes.length; i++) out[out.length - 1 - i] = bytes[i];
  return out;
}

export function base58CheckEncode(payload: Uint8Array): string {
  const checksum = sha256d(payload).slice(0, 4);
  return base58Encode(concat(payload, checksum));
}

export function base58CheckDecode(text: string): Uint8Array {
  const full = base58Decode(text.trim());
  if (full.length < 5) throw new Error("dado curto demais");
  const payload = full.slice(0, -4);
  const checksum = full.slice(-4);
  const expect = sha256d(payload).slice(0, 4);
  if (!equalBytes(checksum, expect)) throw new Error("checksum Base58Check inválido");
  return payload;
}

export function parseCoins(text: string, coin = COIN): bigint {
  const t = text.trim().replace(/\s/g, "").replace(",", ".");
  if (!/^\d+(\.\d+)?$/.test(t)) throw new Error("valor inválido");
  const [whole, frac = ""] = t.split(".");
  if (frac.length > 8) throw new Error("no máximo 8 casas decimais");
  const fracPadded = (frac + "00000000").slice(0, 8);
  return BigInt(whole) * coin + BigInt(fracPadded);
}

export function formatCoins(sats: bigint, coin = COIN): string {
  const neg = sats < 0n;
  const v = neg ? -sats : sats;
  const whole = v / coin;
  const frac = (v % coin).toString().padStart(8, "0").replace(/0+$/, "");
  const wholeFmt = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  const text = frac ? `${wholeFmt},${frac}` : wholeFmt;
  return neg ? `-${text}` : text;
}

export function u32be(n: number): string {
  return (n >>> 0).toString(16).padStart(8, "0");
}

export function bitsToTarget(bits: number): bigint {
  if (!Number.isInteger(bits) || bits <= 0 || bits > 0xffffffff) throw new Error("bits inválidos");
  if (bits & 0x00800000) throw new Error("alvo negativo");
  const exponent = bits >>> 24;
  const mantissa = bits & 0xffffff;
  if (mantissa === 0 || exponent === 0) return 0n;
  if (exponent > 32) throw new Error("alvo grande demais");
  const target =
    exponent <= 3
      ? BigInt(mantissa) >> (8n * BigInt(3 - exponent))
      : BigInt(mantissa) << (8n * BigInt(exponent - 3));
  if (target <= 0n || target >= 1n << 256n) throw new Error("alvo fora do intervalo");
  return target;
}

export function targetToBits(target: bigint): number {
  if (target <= 0n || target >= 1n << 256n) throw new Error("alvo fora do intervalo");
  let hex = target.toString(16);
  if (hex.length % 2) hex = `0${hex}`;
  const raw = fromHex(hex);
  const bytes = raw[0] & 0x80 ? concat(Uint8Array.of(0), raw) : raw;
  let size = bytes.length;
  let mantissa = ((bytes[0] ?? 0) << 16) | ((bytes[1] ?? 0) << 8) | (bytes[2] ?? 0);
  if (mantissa & 0x800000) {
    mantissa >>= 8;
    size += 1;
  }
  return ((size << 24) | mantissa) >>> 0;
}

export function clampTarget(target: bigint, easiest: bigint, hardest: bigint): bigint {
  let t = target;
  if (t > easiest) t = easiest;
  if (t < hardest) t = hardest;
  if (t <= 0n) t = 1n;
  return t;
}

/** Interpreta o digest SHA-256d (byte 0 = menos significativo) e compara ao alvo. */
export function meetsTarget(internalHash: Uint8Array, target: bigint): boolean {
  let value = 0n;
  for (let i = 0; i < 32; i++) value += BigInt(internalHash[i]) << (8n * BigInt(i));
  return value <= target;
}

export function targetToBytesLE(target: bigint): Uint8Array {
  const out = new Uint8Array(32);
  let x = target;
  for (let i = 0; i < 32; i++) {
    out[i] = Number(x & 0xffn);
    x >>= 8n;
  }
  return out;
}

export function targetToHexBE(target: bigint): string {
  return target.toString(16).padStart(64, "0");
}

/** Alvo padrão para difficulty 1 (nBits 0x1d00ffff). */
export const BITCOIN_DIFF1 = bitsToTarget(0x1d00ffff);

export function difficultyFromTarget(target: bigint, base = BITCOIN_DIFF1): number {
  if (target <= 0n) return Number.POSITIVE_INFINITY;
  const scale = 1_000_000_000n;
  return Number((base * scale) / target) / 1_000_000_000;
}

export function targetFromDifficulty(diff: number, base = BITCOIN_DIFF1): bigint {
  if (!(diff > 0) || !Number.isFinite(diff)) return base;
  const scale = 1_000_000_000n;
  const d = BigInt(Math.max(1, Math.round(diff * 1e9)));
  const target = (base * scale) / d;
  return target <= 0n ? 1n : target;
}

export function workForTarget(target: bigint): bigint {
  return (1n << 256n) / (target + 1n);
}

export function subsidyAt(height: number, initial: bigint, interval: number): bigint {
  if (height < 0) return 0n;
  const halvings = Math.floor(height / interval);
  if (halvings >= 64) return 0n;
  return initial >> BigInt(halvings);
}

export function totalSubsidy(initial: bigint, interval: number): bigint {
  let reward = initial;
  let total = 0n;
  while (reward > 0n) {
    total += reward * BigInt(interval);
    reward >>= 1n;
  }
  return total;
}

const ZERO32 = "00".repeat(32);
export function zeroHash(): string {
  return ZERO32;
}

export function isZeroHash(hash: string): boolean {
  return hash === ZERO32;
}
