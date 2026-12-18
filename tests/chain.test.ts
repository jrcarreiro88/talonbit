import assert from "node:assert/strict";
import { test } from "node:test";
import { COIN } from "../chainparams";
import { Chain, assembleBlock, mineBlock } from "../src/core/chain";
import { buildPayment } from "../src/core/wallet";
import { freshChain, mineTo, testParams, wallet } from "./helpers";

test("gasto, troco e rejeição de gasto duplo", () => {
  const { chain, params } = freshChain();
  const alice = wallet(params);
  const bob = wallet(params);
  mineTo(chain, alice.address);
  assert.equal(chain.balanceOf(alice.address).confirmed, 50n * COIN);
  const utxos = chain.utxosFor(alice.address);
  const tx = buildPayment({
    params,
    utxos,
    to: [{ address: bob.address, value: 30n * COIN }],
    changeAddress: alice.address,
    fee: 1000n,
    secret: alice.secret,
  });
  chain.addTransaction(tx);
  assert.throws(() => chain.addTransaction(tx), /já existe|gasto duplo/);
  assert.throws(
    () =>
      chain.addTransaction(
        buildPayment({
          params,
          utxos,
          to: [{ address: bob.address, value: 1n * COIN }],
          changeAddress: alice.address,
          fee: 1000n,
          secret: alice.secret,
        }),
      ),
    /gasto duplo/,
  );
  mineTo(chain, bob.address, Uint8Array.of(7, 7, 7, 7));
  assert.equal(chain.balanceOf(bob.address).confirmed, 30n * COIN + 50n * COIN + 1000n);
  assert.equal(chain.balanceOf(alice.address).confirmed, 20n * COIN - 1000n);
  assert.equal(chain.mempool.size, 0);
});

test("halving reduz a recompensa", () => {
  const { chain } = freshChain({ halvingInterval: 2 });
  const miner = wallet(chain.params);
  assert.equal(chain.subsidy(1), 50n * COIN);
  assert.equal(chain.subsidy(2), 25n * COIN);
  mineTo(chain, miner.address);
  mineTo(chain, miner.address, Uint8Array.of(2));
  assert.equal(chain.balanceOf(miner.address).confirmed, 75n * COIN);
});

test("a cadeia recarrega do snapshot", () => {
  const { chain, params } = freshChain();
  const miner = wallet(params);
  mineTo(chain, miner.address);
  const restored = Chain.restore(params, chain.exportBlocks(), chain.exportMempool());
  assert.equal(restored.height, chain.height);
  assert.equal(restored.tip.hash, chain.tip.hash);
  assert.equal(restored.balanceOf(miner.address).confirmed, chain.balanceOf(miner.address).confirmed);
});

test("coinbase acima do subsídio é recusada", () => {
  const { chain, params } = freshChain();
  const miner = wallet(params);
  const template = chain.makeTemplate();
  const greedy = mineBlock(
    assembleBlock(
      { ...template, coinbasevalue: (BigInt(template.coinbasevalue) + 1n).toString() },
      params,
      miner.address,
      Uint8Array.of(3, 3, 3, 3),
    ),
  );
  assert.throws(() => chain.submitBlock(greedy), /coinbase não respeita subsídio/);
  assert.equal(chain.height, 0);
});
