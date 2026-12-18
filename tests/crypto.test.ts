import assert from "node:assert/strict";
import { test } from "node:test";
import { COIN, CHAIN_PARAMS } from "../chainparams";
import { createWallet, importWif, merkleRoot, merkleRootFromBranch, txidsInternal } from "../src/core/coins";
import { sha256 } from "@noble/hashes/sha2.js";
import { base58CheckEncode, bitsToTarget, targetToBits, totalSubsidy } from "../src/core/primitives";
import { freshChain, mineTo, wallet } from "./helpers";
import { buildPayment } from "../src/core/wallet";

test("WIF comprimida da chave 1 e endereço com N", () => {
  const payload = new Uint8Array(34);
  payload[0] = 0x80;
  payload[32] = 1;
  payload[33] = 0x01;
  assert.equal(base58CheckEncode(payload), "KwDiBf89QgGbjEhKnhXJuH7LrciVrZi3qYjgd9M7rFU73sVHnoWn");
  const keys = createWallet(CHAIN_PARAMS);
  assert.match(keys.address, /^N/);
  assert.equal(importWif(keys.wif, CHAIN_PARAMS).address, keys.address);
});

test("SHA-256 de abc e bits de ida e volta", () => {
  assert.equal(
    Buffer.from(sha256(new TextEncoder().encode("abc"))).toString("hex"),
    "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
  );
  const bits = 0x1e14f8b5;
  assert.equal(targetToBits(bitsToTarget(bits)), bits);
});

test("a série de recompensas cabe em 21 milhões", () => {
  const total = totalSubsidy(CHAIN_PARAMS.initialRewardSats, CHAIN_PARAMS.halvingInterval);
  assert.ok(total <= CHAIN_PARAMS.maxSupplySats);
  assert.ok(total > 20_000_000n * COIN);
});

test("Merkle de uma transação e ramo da coinbase", () => {
  const { chain, params } = freshChain();
  const miner = wallet(params);
  mineTo(chain, miner.address);
  const ids = txidsInternal(chain.tip.transactions);
  const root = merkleRoot(ids);
  assert.equal(Buffer.from(merkleRootFromBranch(ids[0], [])).toString("hex"), Buffer.from(root).toString("hex"));
});
