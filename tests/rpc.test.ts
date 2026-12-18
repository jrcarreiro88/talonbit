import assert from "node:assert/strict";
import { test } from "node:test";
import { assembleBlock, mineBlock } from "../src/core/chain";
import { buildHtlcRedeemScript, createWallet } from "../src/core/coins";
import { hash160, sha256, toHex, utf8 } from "../src/core/primitives";
import { handle } from "../src/server/router";
import { NodeHandle } from "../src/server/service";
import { testParams } from "./helpers";

async function callRpc(
  node: NodeHandle,
  method: string,
  params: unknown[] = [],
  opts: { headers?: Record<string, string>; url?: string } = {},
) {
  const res = await handle(
    new Request(opts.url ?? "http://127.0.0.1:3456/api/rpc", {
      method: "POST",
      headers: { "content-type": "application/json", ...(opts.headers ?? {}) },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    }),
    node,
  );
  return { status: res.status, body: (await res.json()) as { result: any; error: any; id: unknown } };
}

test("JSON-RPC padrão: blockchain, carteira, transações cruas, decodescript e sendrawtransaction", async () => {
  const params = testParams();
  const node = await NodeHandle.open({ params });

  // 1) Blockchain / network info
  const info = await callRpc(node, "getblockchaininfo");
  assert.equal(info.status, 200);
  assert.equal(info.body.error, null);
  assert.equal(info.body.result.ticker, "TLBT");
  assert.equal(info.body.result.blocks, 0);
  assert.equal(info.body.result.softforks.p2sh.active, true);
  assert.equal(info.body.result.softforks.cltv.active, true);
  assert.equal(info.body.result.softforks.csv.active, true);

  const count = await callRpc(node, "getblockcount");
  assert.equal(count.body.result, 0);

  const bestHash = await callRpc(node, "getbestblockhash");
  assert.equal(bestHash.body.result, node.chain.genesisHash);

  const hash0 = await callRpc(node, "getblockhash", [0]);
  assert.equal(hash0.body.result, node.chain.genesisHash);

  const blk0 = await callRpc(node, "getblock", [node.chain.genesisHash, 1]);
  assert.equal(blk0.body.result.height, 0);

  // 2) Wallet methods on localhost
  const addrRes = await callRpc(node, "getnewaddress");
  assert.equal(addrRes.status, 200);
  const walletAddr = addrRes.body.result as string;
  assert.ok(walletAddr.startsWith("N"));

  const valRes = await callRpc(node, "validateaddress", [walletAddr]);
  assert.equal(valRes.body.result.isvalid, true);
  assert.equal(valRes.body.result.isscript, false);

  const invalidVal = await callRpc(node, "validateaddress", ["not-an-address"]);
  assert.equal(invalidVal.body.result.isvalid, false);

  // Mine 2 blocks to walletAddr so it has confirmed balance
  for (let i = 0; i < 2; i++) {
    const tpl = node.chain.makeTemplate();
    const block = mineBlock(assembleBlock(tpl, params, walletAddr, Uint8Array.of(i, 9, 8, 7)));
    node.chain.submitBlock(block);
  }

  const bal = await callRpc(node, "getbalance");
  assert.equal(bal.body.result, 100);

  const unspent = await callRpc(node, "listunspent", [1, 9999999]);
  assert.equal(unspent.body.result.length, 2);

  // 3) sendtoaddress + listtransactions + gettransaction
  const receiver = createWallet(params);
  const sendRes = await callRpc(node, "sendtoaddress", [receiver.address, 12.5]);
  assert.equal(sendRes.body.error, null);
  const sentTxid = sendRes.body.result as string;
  assert.match(sentTxid, /^[0-9a-f]{64}$/);

  const mempool = await callRpc(node, "getrawmempool");
  assert.ok(mempool.body.result.includes(sentTxid));

  const txDetails = await callRpc(node, "gettransaction", [sentTxid]);
  assert.equal(txDetails.body.result.txid, sentTxid);

  // Confirm the tx
  const tpl = node.chain.makeTemplate();
  node.chain.submitBlock(mineBlock(assembleBlock(tpl, params, walletAddr, Uint8Array.of(4, 4, 4, 4))));

  const listTx = await callRpc(node, "listtransactions", ["*", 10, 0]);
  assert.ok(listTx.body.result.length >= 1);

  // 4) Raw transaction workflow: createrawtransaction -> decoderawtransaction -> signrawtransactionwithkey -> sendrawtransaction
  const utxos2 = (await callRpc(node, "listunspent", [1, 9999999, [walletAddr]])).body.result;
  const pick = utxos2[0];
  const wifRes = await callRpc(node, "dumpprivkey", [walletAddr]);
  const wif = wifRes.body.result as string;
  const rawHexRes = await callRpc(node, "createrawtransaction", [
    [{ txid: pick.txid, vout: pick.vout }],
    { [receiver.address]: Number((pick.amount - 0.001).toFixed(8)) },
  ]);
  assert.equal(rawHexRes.body.error, null);
  const rawHex = rawHexRes.body.result as string;

  const decoded = await callRpc(node, "decoderawtransaction", [rawHex]);
  assert.equal(decoded.body.result.vout[0].scriptPubKey.address, receiver.address);

  const signed = await callRpc(node, "signrawtransactionwithkey", [rawHex, [wif]]);
  assert.equal(signed.body.result.complete, true);

  const broadcast = await callRpc(node, "sendrawtransaction", [signed.body.result.hex]);
  assert.equal(broadcast.body.error, null);
  assert.match(broadcast.body.result, /^[0-9a-f]{64}$/);

  // 5) decodescript on HTLC redeem script
  const htlc = buildHtlcRedeemScript({
    secretHash: sha256(utf8("test-secret")),
    recipientPubKeyHash: hash160(receiver.publicKey),
    refundPubKeyHash: hash160(createWallet(params).publicKey),
    locktime: 500,
  });
  const ds = await callRpc(node, "decodescript", [toHex(htlc)]);
  assert.equal(ds.body.error, null);
  assert.match(ds.body.result.asm, /OP_CHECKLOCKTIMEVERIFY/);
  assert.ok(ds.body.result.p2sh.startsWith("S"));

  // 6) Security: remote proxied request without auth MUST be blocked (401) for wallet methods
  const blocked = await callRpc(node, "getnewaddress", [], {
    url: "https://talonbit.com/api/rpc",
    headers: { "x-forwarded-for": "203.0.113.42" },
  });
  assert.equal(blocked.status, 401);
  assert.ok(blocked.body.error);

  // Public read-only RPC still works remotely
  const remoteRead = await callRpc(node, "getblockcount", [], {
    url: "https://talonbit.com/api/rpc",
    headers: { "x-forwarded-for": "203.0.113.42" },
  });
  assert.equal(remoteRead.status, 200);
  assert.equal(remoteRead.body.result, node.chain.height);

  // 7) Explorer API endpoints
  const ovRes = await handle(new Request("http://127.0.0.1:3456/api/explorer/overview?limit=10"), node);
  assert.equal(ovRes.status, 200);
  const ov = (await ovRes.json()) as any;
  assert.equal(ov.blocks.length, node.chain.height + 1);

  const searchRes = await handle(new Request(`http://127.0.0.1:3456/api/explorer/search?q=${walletAddr}`), node);
  assert.equal(searchRes.status, 200);
  const sr = (await searchRes.json()) as any;
  assert.equal(sr.type, "address");
  assert.ok(sr.address.history.length >= 2);
});
