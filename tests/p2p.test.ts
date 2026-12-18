import assert from "node:assert/strict";
import { test } from "node:test";
import { createWallet } from "../src/core/coins";
import { serve } from "../src/server/http";
import { MemoryStore } from "../src/server/store";
import { NodeHandle } from "../src/server/service";
import { pullPeer } from "../src/p2p/sync";
import { mineTo, testParams } from "./helpers";

test("o nó com mais trabalho vence a sincronização", async () => {
  const params = testParams();
  const a = await NodeHandle.open({ params, store: new MemoryStore(), stratum: false });
  const b = await NodeHandle.open({ params, store: new MemoryStore(), stratum: false });
  const serverA = await serve(a, 0);
  const serverB = await serve(b, 0);
  try {
    const miner = createWallet(params);
    mineTo(a.chain, miner.address, Uint8Array.of(1));
    mineTo(a.chain, miner.address, Uint8Array.of(2));
    mineTo(a.chain, miner.address, Uint8Array.of(3));
    assert.equal(await pullPeer(b.chain, `http://127.0.0.1:${serverA.port}`), true);
    assert.equal(b.chain.height, 3);
    assert.equal(b.chain.tip.hash, a.chain.tip.hash);
    mineTo(b.chain, miner.address, Uint8Array.of(4));
    mineTo(b.chain, miner.address, Uint8Array.of(5));
    assert.equal(await pullPeer(a.chain, `http://127.0.0.1:${serverB.port}`), true);
    assert.equal(a.chain.height, 5);
    assert.equal(a.chain.tip.hash, b.chain.tip.hash);
    assert.equal(await pullPeer(b.chain, `http://127.0.0.1:${serverA.port}`), false);
  } finally {
    await serverA.close();
    await serverB.close();
    await a.close();
    await b.close();
  }
});
