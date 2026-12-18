import assert from "node:assert/strict";
import { test } from "node:test";
import { COIN } from "../chainparams";
import { assembleBlock, mineBlock, type BlockTemplate } from "../src/core/chain";
import { blockHex, createWallet, headerMeetsTarget, sealBlock } from "../src/core/coins";
import { bitsToTarget } from "../src/core/primitives";
import { mineHeader } from "../src/miner/mine";
import { serve } from "../src/server/http";
import { MemoryStore } from "../src/server/store";
import { NodeHandle } from "../src/server/service";
import { freshChain, testParams } from "./helpers";

test("mineração com duas threads acha um nonce válido", async () => {
  const { chain, params } = freshChain();
  const miner = createWallet(params);
  const block = assembleBlock(chain.makeTemplate(), params, miner.address, Uint8Array.of(4, 4, 4, 4));
  const hit = await mineHeader(block.header, bitsToTarget(block.header.bits), 2);
  assert.ok(hit.hashes > 0);
  const sealed = sealBlock(block, hit.nonce);
  assert.equal(headerMeetsTarget(sealed.header, bitsToTarget(sealed.header.bits)), true);
  chain.submitBlock(sealed);
  assert.equal(chain.balanceOf(miner.address).confirmed, 50n * COIN);
});

test("getblocktemplate e submitblock", async () => {
  const node = await NodeHandle.open({ params: testParams(), store: new MemoryStore(), stratum: false });
  const miner = createWallet(node.chain.params);
  const template = (await node.rpc("getblocktemplate", [])) as BlockTemplate;
  assert.equal(template.previousblockhash, node.chain.tip.hash);
  assert.ok(template.transactions);
  assert.equal(BigInt(template.coinbasevalue), 50n * COIN);
  const block = mineBlock(assembleBlock(template, node.chain.params, miner.address, Uint8Array.of(8, 8, 8, 8)));
  assert.equal(await node.rpc("submitblock", [blockHex(block)]), null);
  assert.equal(node.chain.height, 1);
  assert.equal(node.chain.balanceOf(miner.address).confirmed, 50n * COIN);
  const info = (await node.rpc("getmininginfo", [])) as { blocks: number; testnet: boolean };
  assert.equal(info.blocks, 1);
  assert.equal(info.testnet, true);
  await node.close();
});

test("o HTTP do nó responde status e recusa bloco inválido", async () => {
  const node = await NodeHandle.open({ params: testParams(), store: new MemoryStore(), stratum: false });
  const server = await serve(node, 0);
  try {
    const status = await fetch(`http://127.0.0.1:${server.port}/api/status`);
    const body = (await status.json()) as { height: number };
    assert.equal(body.height, 0);
    const rejected = await fetch(`http://127.0.0.1:${server.port}/api/rpc`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ method: "submitblock", params: ["00"], id: 1 }),
    });
    const rpc = (await rejected.json()) as { error: { message: string } | null };
    assert.ok(rpc.error?.message);
  } finally {
    await server.close();
    await node.close();
  }
});
