import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { COIN } from "../chainparams";
import { txHex } from "../src/core/coins";
import { buildPayment } from "../src/core/wallet";
import { apiMineBudget, apiPoolBudget } from "../src/server/limit";
import { handle } from "../src/server/router";
import { NodeHandle } from "../src/server/service";
import { MemoryStore } from "../src/server/store";
import { mineTo, testParams, wallet } from "./helpers";

const root = path.resolve(import.meta.dirname, "..");

test("saldo e UTXO por endereço, transação assinada no cliente e gasto duplo", async () => {
  const params = testParams();
  const node = await NodeHandle.open({ params, store: new MemoryStore(), stratum: false });
  const alice = wallet(params);
  const bob = wallet(params);
  mineTo(node.chain, alice.address, Uint8Array.of(9, 9, 9, 9));
  try {
    const balance = await handle(api(`/api/balance/${alice.address}`), node);
    assert.equal(balance.headers.get("x-content-type-options"), "nosniff");
    assert.equal(balance.headers.get("x-frame-options"), "DENY");
    assert.equal(balance.headers.get("referrer-policy"), "no-referrer");
    const body = (await balance.json()) as { confirmed: string; pending: string };
    assert.equal(body.confirmed, (50n * COIN).toString());
    assert.equal(body.pending, (50n * COIN).toString());

    const utxos = await handle(api(`/api/utxos/${alice.address}`), node);
    const coins = (await utxos.json()) as { utxos: { txid: string; vout: number; value: string }[] };
    assert.equal(coins.utxos.length, 1);

    const tx = buildPayment({
      params,
      utxos: coins.utxos.map((utxo) => ({
        txid: utxo.txid,
        vout: utxo.vout,
        value: BigInt(utxo.value),
        scriptPubKey: node.chain.utxosFor(alice.address)[0].scriptPubKey,
      })),
      to: [{ address: bob.address, value: 1n * COIN }],
      changeAddress: alice.address,
      fee: 10_000n,
      secret: alice.secret,
    });
    const sent = await handle(
      api("/api/transactions/raw", "POST", { hex: txHex(tx) }, "198.51.100.10"),
      node,
    );
    assert.equal(sent.status, 200);
    const again = await handle(
      api("/api/transactions/raw", "POST", { hex: txHex(tx) }, "198.51.100.10"),
      node,
    );
    assert.equal(again.status, 400);
    const rejected = (await again.json()) as { error: string };
    assert.match(rejected.error, /já existe|gasto duplo/);

    const leaked = await handle(
      api("/api/transactions/raw", "POST", { hex: txHex(tx), privateKey: alice.wif }, "198.51.100.11"),
      node,
    );
    assert.equal(leaked.status, 400);
    const publicStatus = JSON.stringify(node.status()) + JSON.stringify(node.poolView());
    assert.equal(publicStatus.includes(node.poolKey.wif), false);
    assert.equal(publicStatus.includes("poolWif"), false);
  } finally {
    await node.close();
  }
});

test("o limite em memória responde 429 sem abrir mineração", async () => {
  const node = await NodeHandle.open({ params: testParams(), store: new MemoryStore(), stratum: false });
  try {
    for (let i = 0; i < 6; i++) {
      const res = await handle(api("/api/mine", "POST", { address: "nao", threads: 1, blocks: 1 }, "203.0.113.77"), node);
      assert.equal(res.status, 400);
    }
    const blocked = await handle(api("/api/mine", "POST", { address: "nao", threads: 1, blocks: 1 }, "203.0.113.77"), node);
    assert.equal(blocked.status, 429);
    const huge = await handle(
      api("/api/mine", "POST", { address: "x".repeat(20_000) }, "203.0.113.78"),
      node,
    );
    assert.equal(huge.status, 400);
    const body = (await huge.json()) as { error: string };
    assert.match(body.error, /grande demais/);
  } finally {
    await node.close();
  }
});

test("mineração e simulação de pool ficam com teto curto de CPU", () => {
  assert.deepEqual(apiMineBudget(8, 5), { threads: 2, blocks: 1 });
  assert.deepEqual(apiMineBudget(0, 3), { threads: 1, blocks: 1 });
  assert.equal(apiPoolBudget(8_000), 1_200);
  assert.equal(apiPoolBudget(50), 200);
});

test("a interface pública não fala em demo, protótipo ou carteira numerada", async () => {
  const files = await walk(path.join(root, "src/app"));
  const banned = /demo|demonstra[cç][aã]o|prot[oó]tipo|prototype|carteira demo|carteira [123]\b/i;
  for (const file of files) {
    const text = await readFile(file, "utf8");
    assert.equal(banned.test(text), false, file);
  }
});

function api(pathname: string, method = "GET", body?: unknown, ip = "198.51.100.20"): Request {
  return new Request(`http://127.0.0.1${pathname}`, {
    method,
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": ip,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function walk(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = await Promise.all(
    entries.map((entry) => {
      const full = path.join(dir, entry.name);
      return entry.isDirectory() ? walk(full) : [full];
    }),
  );
  return files.flat();
}
