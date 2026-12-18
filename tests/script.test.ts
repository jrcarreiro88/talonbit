import assert from "node:assert/strict";
import { test } from "node:test";
import { Chain, assembleBlock, mineBlock } from "../src/core/chain";
import {
  buildHtlcRedeemScript,
  createWallet,
  disassembleScript,
  isP2sh,
  p2shAddressFromScript,
  scriptForAddress,
  signP2shHtlcClaim,
  signP2shHtlcRefund,
  txidOf,
  validateAddressInfo,
  verifySpend,
  type Transaction,
} from "../src/core/coins";
import { hash160, sha256, utf8 } from "../src/core/primitives";
import { buildPayment } from "../src/core/wallet";
import { testParams } from "./helpers";

function mineTo(chain: Chain, address: string, count = 1) {
  for (let i = 0; i < count; i++) {
    const tpl = chain.makeTemplate();
    const block = mineBlock(assembleBlock(tpl, chain.params, address, Uint8Array.of(i & 0xff, 1, 2, 3)));
    chain.submitBlock(block);
  }
}

test("P2SH HTLC com CLTV: criação, resgate com segredo válido e rejeição de segredo errado", () => {
  const params = testParams();
  const chain = Chain.create(params);
  const alice = createWallet(params);
  const bob = createWallet(params);

  // Fund Alice
  mineTo(chain, alice.address, 2);

  const preimage = utf8("talonbit-atomic-swap-secret-32b!");
  const secretHash = sha256(preimage);
  const refundHeight = chain.height + 5;

  const redeemScript = buildHtlcRedeemScript({
    secretHash,
    recipientPubKeyHash: hash160(bob.publicKey),
    refundPubKeyHash: hash160(alice.publicKey),
    locktime: refundHeight,
    hashOp: "sha256",
    relative: false,
  });
  const asm = disassembleScript(redeemScript);
  assert.match(asm, /OP_IF OP_SHA256/);
  assert.match(asm, /OP_CHECKLOCKTIMEVERIFY OP_DROP/);

  const htlcAddress = p2shAddressFromScript(redeemScript, params);
  const info = validateAddressInfo(htlcAddress, params);
  assert.equal(info.isvalid, true);
  assert.equal(info.isscript, true);

  const p2shOutScript = scriptForAddress(htlcAddress, params);
  assert.equal(isP2sh(p2shOutScript), true);

  // 1) Alice locks 10 TLBT into the P2SH HTLC
  const lockAmount = 10n * params.coin;
  const fee = 10_000n;
  const lockTx = buildPayment({
    params,
    utxos: chain.utxosFor(alice.address),
    to: [{ address: htlcAddress, value: lockAmount }],
    changeAddress: alice.address,
    fee,
    secret: alice.secret,
  });
  const lockTxId = chain.addTransaction(lockTx);
  mineTo(chain, alice.address, 1);
  assert.equal(chain.balanceOf(htlcAddress).confirmed, lockAmount);

  // 2) Reject wrong secret preimage
  const badClaim: Transaction = {
    version: 1,
    inputs: [{ prevTxId: lockTxId, vout: 0, scriptSig: new Uint8Array(), sequence: 0xffffffff }],
    outputs: [{ value: lockAmount - fee, scriptPubKey: scriptForAddress(bob.address, params) }],
    locktime: 0,
  };
  badClaim.inputs[0].scriptSig = signP2shHtlcClaim(badClaim, 0, bob.secret, utf8("wrong-secret"), redeemScript);
  assert.equal(verifySpend(badClaim, 0, p2shOutScript), false);
  assert.throws(() => chain.addTransaction(badClaim), /assinatura inválida/);

  // 3) Valid claim with correct preimage + Bob's signature
  const claimTx: Transaction = {
    version: 1,
    inputs: [{ prevTxId: lockTxId, vout: 0, scriptSig: new Uint8Array(), sequence: 0xffffffff }],
    outputs: [{ value: lockAmount - fee, scriptPubKey: scriptForAddress(bob.address, params) }],
    locktime: 0,
  };
  claimTx.inputs[0].scriptSig = signP2shHtlcClaim(claimTx, 0, bob.secret, preimage, redeemScript);
  assert.equal(verifySpend(claimTx, 0, p2shOutScript), true);

  const claimTxId = chain.addTransaction(claimTx);
  assert.equal(claimTxId, txidOf(claimTx));
  mineTo(chain, alice.address, 1);
  assert.equal(chain.balanceOf(bob.address).confirmed, lockAmount - fee);
  assert.equal(chain.balanceOf(htlcAddress).confirmed, 0n);
});

test("P2SH HTLC com CLTV: rejeita reembolso antecipado e aceita após altura de expiração", () => {
  const params = testParams();
  const chain = Chain.create(params);
  const alice = createWallet(params);
  const bob = createWallet(params);

  mineTo(chain, alice.address, 2);

  const secretHash = sha256(utf8("secret-never-revealed"));
  const refundHeight = chain.height + 4; // e.g., height 6
  const redeemScript = buildHtlcRedeemScript({
    secretHash,
    recipientPubKeyHash: hash160(bob.publicKey),
    refundPubKeyHash: hash160(alice.publicKey),
    locktime: refundHeight,
    hashOp: "sha256",
    relative: false,
  });
  const htlcAddress = p2shAddressFromScript(redeemScript, params);
  const p2shOutScript = scriptForAddress(htlcAddress, params);

  const lockAmount = 5n * params.coin;
  const fee = 10_000n;
  const lockTx = buildPayment({
    params,
    utxos: chain.utxosFor(alice.address),
    to: [{ address: htlcAddress, value: lockAmount }],
    changeAddress: alice.address,
    fee,
    secret: alice.secret,
  });
  const lockTxId = chain.addTransaction(lockTx);
  mineTo(chain, alice.address, 1); // chain.height = 3

  // Early refund attempt with locktime < refundHeight -> fails script CLTV
  const earlyLockTx: Transaction = {
    version: 1,
    inputs: [{ prevTxId: lockTxId, vout: 0, scriptSig: new Uint8Array(), sequence: 0xfffffffe }],
    outputs: [{ value: lockAmount - fee, scriptPubKey: scriptForAddress(alice.address, params) }],
    locktime: refundHeight - 1,
  };
  earlyLockTx.inputs[0].scriptSig = signP2shHtlcRefund(earlyLockTx, 0, alice.secret, redeemScript);
  assert.equal(verifySpend(earlyLockTx, 0, p2shOutScript), false);

  // Refund with valid script locktime = refundHeight, but chain height is still too low -> rejected by chain finality
  const refundTx: Transaction = {
    version: 1,
    inputs: [{ prevTxId: lockTxId, vout: 0, scriptSig: new Uint8Array(), sequence: 0xfffffffe }],
    outputs: [{ value: lockAmount - fee, scriptPubKey: scriptForAddress(alice.address, params) }],
    locktime: refundHeight,
  };
  refundTx.inputs[0].scriptSig = signP2shHtlcRefund(refundTx, 0, alice.secret, redeemScript);
  assert.equal(verifySpend(refundTx, 0, p2shOutScript), true);
  assert.throws(() => chain.addTransaction(refundTx), /locktime/);

  // Mine blocks until next block height >= refundHeight
  while (chain.height + 1 < refundHeight) {
    mineTo(chain, bob.address, 1);
  }

  // Now refund succeeds!
  const beforeAlice = chain.balanceOf(alice.address).confirmed;
  chain.addTransaction(refundTx);
  mineTo(chain, bob.address, 1);
  assert.equal(chain.balanceOf(alice.address).confirmed, beforeAlice + lockAmount - fee);
  assert.equal(chain.balanceOf(htlcAddress).confirmed, 0n);
});

test("P2SH HTLC com CSV (timelock relativo): rejeita antes de N blocos e aceita depois", () => {
  const params = testParams();
  const chain = Chain.create(params);
  const alice = createWallet(params);
  const bob = createWallet(params);

  mineTo(chain, alice.address, 2);

  const relativeBlocks = 3;
  const secretHash = hash160(utf8("csv-secret"));
  const redeemScript = buildHtlcRedeemScript({
    secretHash,
    recipientPubKeyHash: hash160(bob.publicKey),
    refundPubKeyHash: hash160(alice.publicKey),
    locktime: relativeBlocks,
    hashOp: "hash160",
    relative: true,
  });
  const htlcAddress = p2shAddressFromScript(redeemScript, params);
  const p2shOutScript = scriptForAddress(htlcAddress, params);

  const lockAmount = 4n * params.coin;
  const fee = 10_000n;
  const lockTx = buildPayment({
    params,
    utxos: chain.utxosFor(alice.address),
    to: [{ address: htlcAddress, value: lockAmount }],
    changeAddress: alice.address,
    fee,
    secret: alice.secret,
  });
  const lockTxId = chain.addTransaction(lockTx);
  mineTo(chain, bob.address, 1); // lockTx confirmed at height 3

  // Refund with version 2 and sequence = relativeBlocks (3 blocks)
  const refundTx: Transaction = {
    version: 2,
    inputs: [{ prevTxId: lockTxId, vout: 0, scriptSig: new Uint8Array(), sequence: relativeBlocks }],
    outputs: [{ value: lockAmount - fee, scriptPubKey: scriptForAddress(alice.address, params) }],
    locktime: 0,
  };
  refundTx.inputs[0].scriptSig = signP2shHtlcRefund(refundTx, 0, alice.secret, redeemScript);
  assert.equal(verifySpend(refundTx, 0, p2shOutScript), true);

  // At height 3 (next block 4 -> delta 1 < 3), must be rejected!
  assert.throws(() => chain.addTransaction(refundTx), /CSV/);

  // Mine 2 more blocks so height = 5 (next block = 6, delta = 6 - 3 = 3 >= 3)
  mineTo(chain, bob.address, 2);
  const beforeAlice = chain.balanceOf(alice.address).confirmed;
  chain.addTransaction(refundTx);
  mineTo(chain, bob.address, 1);
  assert.equal(chain.balanceOf(alice.address).confirmed, beforeAlice + lockAmount - fee);
});
