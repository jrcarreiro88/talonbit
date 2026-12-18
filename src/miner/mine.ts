import { Worker } from "node:worker_threads";
import path from "node:path";
import { serializeHeader, type BlockHeader } from "../core/coins";
import { meetsTarget, sha256d } from "../core/primitives";

export type MineHit = { nonce: number; hashes: number; ms: number };

function headerCopy(header: BlockHeader): Uint8Array {
  return serializeHeader({ ...header, nonce: 0 });
}

function checkNonce(header: Uint8Array, nonce: number, target: bigint): boolean {
  header[76] = nonce & 255;
  header[77] = (nonce >>> 8) & 255;
  header[78] = (nonce >>> 16) & 255;
  header[79] = (nonce >>> 24) & 255;
  return meetsTarget(sha256d(header), target);
}

export async function mineHeader(
  header: BlockHeader,
  target: bigint,
  threads = 1,
  onProgress?: (hashes: number, rate: number) => void,
  signal?: { stop: boolean },
): Promise<MineHit> {
  const width = Math.max(1, Math.min(8, threads | 0));
  const started = performance.now();
  if (width === 1) return mineSingle(headerCopy(header), target, started, onProgress, signal);
  return mineParallel(header, target, width, started, onProgress, signal);
}

async function mineSingle(
  header: Uint8Array,
  target: bigint,
  started: number,
  onProgress?: (hashes: number, rate: number) => void,
  signal?: { stop: boolean },
): Promise<MineHit> {
  let nonce = 0;
  let hashes = 0;
  while (!signal?.stop) {
    for (let i = 0; i < 20_000; i++, nonce++) {
      if (nonce > 0xffffffff) throw new Error("espaço de nonce esgotado");
      if (checkNonce(header, nonce, target)) {
        return { nonce, hashes: hashes + i + 1, ms: performance.now() - started };
      }
    }
    hashes += 20_000;
    const ms = performance.now() - started;
    onProgress?.(hashes, hashes / Math.max(0.001, ms / 1000));
    await new Promise((resolve) => setImmediate(resolve));
  }
  throw new Error("mineração interrompida");
}

async function mineParallel(
  header: BlockHeader,
  target: bigint,
  threads: number,
  started: number,
  onProgress?: (hashes: number, rate: number) => void,
  signal?: { stop: boolean },
): Promise<MineHit> {
  const workerPath = path.join(process.cwd(), "src/miner/pow-worker.mjs");
  const base = headerCopy(header);
  const workers: Worker[] = [];
  let hashes = 0;
  let settled = false;
  let timer: ReturnType<typeof setInterval> | undefined;
  const stopAll = async () => {
    if (timer) clearInterval(timer);
    await Promise.all(workers.map((worker) => worker.terminate().catch(() => undefined)));
  };
  try {
    const nonce = await new Promise<number>((resolve, reject) => {
      const finish = (value: number) => {
        if (settled) return;
        settled = true;
        resolve(value);
      };
      const fail = (error: Error) => {
        if (settled) return;
        settled = true;
        reject(error);
      };
      let done = 0;
      for (let i = 0; i < threads; i++) {
        const worker = new Worker(workerPath);
        workers.push(worker);
        worker.on("message", (msg: { type: string; nonce?: number; hashes?: number }) => {
          if (msg.type === "progress" || msg.type === "found" || msg.type === "done") {
            hashes += msg.hashes ?? 0;
            const ms = performance.now() - started;
            onProgress?.(hashes, hashes / Math.max(0.001, ms / 1000));
          }
          if (msg.type === "found" && msg.nonce !== undefined) finish(msg.nonce);
          if (msg.type === "done") {
            done += 1;
            if (done === threads) fail(new Error("espaço de nonce esgotado"));
          }
        });
        worker.on("error", (error) => fail(error instanceof Error ? error : new Error(String(error))));
        worker.postMessage({
          type: "job",
          header: base,
          target: target.toString(),
          start: i,
          stride: threads,
        });
      }
      timer = setInterval(() => {
        if (signal?.stop) fail(new Error("mineração interrompida"));
      }, 200);
      timer.unref?.();
    });
    const check = headerCopy(header);
    if (!checkNonce(check, nonce, target)) throw new Error("nonce inválido vindo da thread");
    return { nonce, hashes, ms: performance.now() - started };
  } finally {
    await stopAll();
  }
}
