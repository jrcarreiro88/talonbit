import { blockFromHex } from "../core/coins";
import type { Chain } from "../core/chain";

export function allowedPeer(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export async function pullPeer(chain: Chain, baseUrl: string): Promise<boolean> {
  if (!allowedPeer(baseUrl)) return false;
  const root = baseUrl.replace(/\/$/, "");
  const statusRes = await fetch(`${root}/api/p2p/status`, { signal: AbortSignal.timeout(4_000) });
  if (!statusRes.ok) return false;
  const status = (await statusRes.json()) as { chainwork?: string; genesis?: string; height?: number };
  if (status.genesis && status.genesis !== chain.genesisHash) return false;
  const theirs = BigInt(status.chainwork ?? "0");
  if (theirs <= chain.totalWork) return false;
  const blocksRes = await fetch(`${root}/api/p2p/blocks?fromHeight=0`, { signal: AbortSignal.timeout(8_000) });
  if (!blocksRes.ok) return false;
  const body = (await blocksRes.json()) as { blocks?: string[] };
  const blocks = (body.blocks ?? []).map((hex) => blockFromHex(hex));
  return chain.adoptIfBetter(blocks);
}
