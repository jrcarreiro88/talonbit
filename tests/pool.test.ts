import assert from "node:assert/strict";
import net from "node:net";
import { test } from "node:test";
import { COIN } from "../chainparams";
import { Chain, mineBlock, assembleBlock } from "../src/core/chain";
import { createWallet, serializeHeader } from "../src/core/coins";
import { meetsTarget, sha256d, toHex } from "../src/core/primitives";
import {
  Coordinator,
  headerForShare,
  headerFromNotify,
  notifyParams,
  splitAmounts,
} from "../src/pool/coordinator";
import { StratumServer } from "../src/pool/stratum";
import { testParams } from "./helpers";

test("splitAmounts reparte o resto no maior peso", () => {
  assert.deepEqual(splitAmounts(10n, [1n, 1n, 1n]), [4n, 3n, 3n]);
  assert.deepEqual(splitAmounts(5n, [0n]), [0n]);
});

test("o cabeçalho do notify coincide com o do servidor", () => {
  const params = testParams();
  const chain = Chain.create(params);
  const pool = createWallet(params);
  const job = new Coordinator(chain, pool).current();
  const left = serializeHeader(headerForShare(job, "aabbccdd", "00112233", job.ntime, 7));
  const right = serializeHeader(headerFromNotify(notifyParams(job), "aabbccdd", "00112233", 7));
  assert.equal(toHex(left), toHex(right));
});

test("shares no Stratum e pagamento proporcional", async () => {
  const params = testParams({
    initialBits: 0x20010000,
    powLimitBits: 0x207fffff,
    powFloorBits: 0x20010000,
    shareEaseFactor: 64,
  });
  const chain = Chain.create(params);
  const pool = createWallet(params);
  const alice = createWallet(params);
  const bob = createWallet(params);
  const coord = new Coordinator(chain, pool);
  coord.authorize("rig-a", alice.address);
  coord.authorize("rig-b", bob.address);
  const job = coord.current();
  const weakA = findNonce(job, "11111111", false);
  const weakA2 = findNonce(job, "22222222", false);
  const weakB = findNonce(job, "33333333", false);
  const strong = findNonce(job, "44444444", true);
  for (const [worker, found] of [
    ["rig-a", weakA],
    ["rig-a", weakA2],
    ["rig-b", weakB],
  ] as const) {
    const result = coord.submit({ worker, jobId: job.id, extranonce1: found.en1, extranonce2: found.en2, ntime: ntime(job.ntime), nonce: hex32(found.nonce) });
    assert.equal(result.accepted, true);
    assert.equal(result.blockHash, undefined);
  }
  const won = coord.submit({
    worker: "rig-a",
    jobId: job.id,
    extranonce1: strong.en1,
    extranonce2: strong.en2,
    ntime: ntime(job.ntime),
    nonce: hex32(strong.nonce),
  });
  assert.ok(won.blockHash);
  assert.equal(chain.height, 1);
  assert.equal(chain.mempool.size, 1);
  const reward = 50n * COIN;
  const expected = splitAmounts(reward, [3n, 1n]);
  const server = new StratumServer(coord);
  const port = await server.listen("127.0.0.1", 0);
  try {
    const session = await stratumSession(port);
    session.send({ id: 1, method: "mining.subscribe", params: ["teste"] });
    const hello = await session.wait((line) => line.includes('"method":"mining.notify"'));
    const subscribed = hello.find((line) => line.includes('"id":1'));
    const en1 = String(JSON.parse(subscribed ?? hello[0]).result[1]);
    session.send({ id: 2, method: "mining.authorize", params: ["rig-a", alice.address] });
    await session.wait((line) => line.includes('"id":2'));
    const notify = JSON.parse(hello.find((line) => line.includes('"method":"mining.notify"')) ?? "{}") as { params: unknown[] };
    const share = findNonce(coord.current(), en1, false);
    const header = headerFromNotify(notify.params, en1, share.en2, share.nonce);
    session.send({
      id: 3,
      method: "mining.submit",
      params: ["rig-a", String(notify.params[0]), share.en2, String(notify.params[7]), hex32(share.nonce)],
    });
    const ack = await session.wait((line) => line.includes('"id":3'));
    assert.match(ack.at(-1) ?? "", /"result":true/);
    assert.equal(serializeMatches(header, coord.current(), en1, share.en2, share.nonce), true);
    session.close();
  } finally {
    await server.close();
  }
  const confirmer = createWallet(params);
  chain.submitBlock(mineBlock(assembleBlock(chain.makeTemplate(), params, confirmer.address, Uint8Array.of(1))));
  assert.equal(chain.balanceOf(alice.address).confirmed, expected[0]);
  assert.equal(chain.balanceOf(bob.address).confirmed, expected[1]);
});

function ntime(value: number): string {
  return (value >>> 0).toString(16).padStart(8, "0");
}

function hex32(value: number): string {
  return (value >>> 0).toString(16).padStart(8, "0");
}

function findNonce(job: ReturnType<Coordinator["current"]>, en1: string, wantBlock: boolean) {
  for (let salt = 1; salt < 80; salt++) {
    const en2 = salt.toString(16).padStart(8, "0");
    const header = serializeHeader(headerForShare(job, en1, en2, job.ntime, 0));
    for (let nonce = 0; nonce < 20_000; nonce++) {
      header[76] = nonce & 255;
      header[77] = (nonce >>> 8) & 255;
      header[78] = (nonce >>> 16) & 255;
      header[79] = (nonce >>> 24) & 255;
      const hash = sha256d(header);
      const share = meetsTarget(hash, job.shareTarget);
      const block = meetsTarget(hash, job.blockTarget);
      if (wantBlock ? block : share && !block) return { en1, en2, nonce };
    }
  }
  throw new Error("nonce de teste não apareceu");
}

function serializeMatches(header: ReturnType<typeof headerFromNotify>, job: ReturnType<Coordinator["current"]>, en1: string, en2: string, nonce: number) {
  return toHex(serializeHeader(header)) === toHex(serializeHeader(headerForShare(job, en1, en2, header.timestamp, nonce)));
}

function stratumSession(port: number) {
  const socket = net.connect(port, "127.0.0.1");
  let buffer = "";
  const lines: string[] = [];
  socket.setEncoding("utf8");
  socket.on("data", (chunk) => {
    buffer += chunk;
    let nl = buffer.indexOf("\n");
    while (nl >= 0) {
      lines.push(buffer.slice(0, nl).trim());
      buffer = buffer.slice(nl + 1);
      nl = buffer.indexOf("\n");
    }
  });
  return {
    send(payload: unknown) {
      socket.write(`${JSON.stringify(payload)}\n`);
    },
    async wait(match: (joined: string) => boolean) {
      const start = Date.now();
      while (Date.now() - start < 3000) {
        if (match(lines.join("\n"))) return [...lines];
        await new Promise((resolve) => setTimeout(resolve, 15));
      }
      throw new Error(`stratum sem resposta: ${lines.join(" | ")}`);
    },
    close() {
      socket.destroy();
    },
  };
}
