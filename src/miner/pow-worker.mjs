import { parentPort } from "node:worker_threads";
import { sha256 } from "@noble/hashes/sha2.js";

function meets(hash, target) {
  let value = 0n;
  for (let i = 0; i < 32; i++) value += BigInt(hash[i]) << (8n * BigInt(i));
  return value <= target;
}

let stop = false;

parentPort.on("message", (msg) => {
  if (msg.type === "stop") {
    stop = true;
    return;
  }
  if (msg.type !== "job") return;
  stop = false;
  const header = new Uint8Array(msg.header);
  const target = BigInt(msg.target);
  const stride = msg.stride >>> 0;
  let nonce = msg.start >>> 0;
  let hashes = 0;
  let reported = 0;
  const started = performance.now();
  while (!stop) {
    header[76] = nonce & 255;
    header[77] = (nonce >>> 8) & 255;
    header[78] = (nonce >>> 16) & 255;
    header[79] = (nonce >>> 24) & 255;
    const hash = sha256(sha256(header));
    hashes++;
    if (meets(hash, target)) {
      parentPort.postMessage({ type: "found", nonce, hashes: hashes - reported, ms: performance.now() - started });
      return;
    }
    if ((hashes & 0x3fff) === 0) {
      parentPort.postMessage({ type: "progress", hashes: hashes - reported });
      reported = hashes;
    }
    const next = (nonce + stride) >>> 0;
    if (next <= nonce) break;
    nonce = next;
  }
  parentPort.postMessage({ type: "done", hashes: hashes - reported });
});
