import { sha256 } from "@noble/hashes/sha2.js";

type Start = { type: "start"; header: number[]; target: string };
type Stop = { type: "stop" };

let stop = false;

self.onmessage = (event: MessageEvent<Start | Stop>) => {
  if (event.data.type === "stop") {
    stop = true;
    return;
  }
  stop = false;
  const header = new Uint8Array(event.data.header);
  const target = BigInt(`0x${event.data.target}`);
  let nonce = 0;
  let hashes = 0;
  const started = performance.now();
  while (!stop) {
    header[76] = nonce & 255;
    header[77] = (nonce >>> 8) & 255;
    header[78] = (nonce >>> 16) & 255;
    header[79] = (nonce >>> 24) & 255;
    const hash = sha256(sha256(header));
    hashes++;
    let value = 0n;
    for (let i = 0; i < 32; i++) value += BigInt(hash[i]!) << (8n * BigInt(i));
    if (value <= target) {
      const ms = performance.now() - started;
      self.postMessage({ type: "found", nonce, hashes, rate: hashes / Math.max(0.001, ms / 1000) });
      return;
    }
    if ((hashes & 0x1fff) === 0) {
      const ms = performance.now() - started;
      self.postMessage({ type: "progress", hashes, rate: hashes / Math.max(0.001, ms / 1000) });
    }
    nonce++;
    if (nonce > 0xffffffff) break;
  }
  self.postMessage({ type: "done", hashes });
};
