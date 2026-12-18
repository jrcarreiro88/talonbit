import { reverseBytes } from "../core/primitives";

/** Inverte cada palavra de 32 bits, como o utilitário do node-stratum-pool. */
export function swab32(bytes: Uint8Array): Uint8Array {
  const out = new Uint8Array(bytes);
  for (let i = 0; i + 4 <= out.length; i += 4) {
    const a = out[i]!;
    const b = out[i + 1]!;
    const c = out[i + 2]!;
    const d = out[i + 3]!;
    out[i] = d;
    out[i + 1] = c;
    out[i + 2] = b;
    out[i + 3] = a;
  }
  return out;
}

/** Hash de 32 bytes no formato que o `mining.notify` envia. */
export function stratumPrev(displayHex: string): string {
  const display = fromHex32(displayHex);
  return toHex(reverseBytes(swab32(display)));
}

/** Recupera os bytes internos do cabeçalho a partir do prevhash do Stratum. */
export function headerPrevFromStratum(encodedHex: string): Uint8Array {
  const encoded = fromHex32(encodedHex);
  return reverseBytes(swab32(reverseBytes(encoded)));
}

function fromHex32(hex: string): Uint8Array {
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) throw new Error("hash de 32 bytes inválido");
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i++) out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
