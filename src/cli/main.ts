import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { CHAIN_PARAMS } from "../../chainparams";
import { createWallet, importWif, scriptForAddress, txHex } from "../core/coins";
import { formatCoins, parseCoins } from "../core/primitives";
import { buildPayment } from "../core/wallet";
import { mineOnPool } from "../pool/stratum";
import { serve } from "../server/http";
import { JsonStore } from "../server/store";
import { NodeHandle, threadCap } from "../server/service";

type StoredWallet = { name: string; address: string; wif: string };

const argv = process.argv.slice(2);
const command = argv[0] ?? "help";

function flag(name: string): string | undefined {
  const index = argv.indexOf(`--${name}`);
  if (index < 0) return undefined;
  return argv[index + 1];
}

function datadir(): string {
  return path.resolve(flag("datadir") ?? "data-cli");
}

function rpcBase(): string {
  return (flag("rpc") ?? `http://127.0.0.1:${CHAIN_PARAMS.defaultHttpPort}`).replace(/\/$/, "");
}

async function wallets(): Promise<StoredWallet[]> {
  try {
    return JSON.parse(await readFile(path.join(datadir(), "wallets.json"), "utf8")) as StoredWallet[];
  } catch {
    return [];
  }
}

async function saveWallets(list: StoredWallet[]): Promise<void> {
  await mkdir(datadir(), { recursive: true });
  await writeFile(path.join(datadir(), "wallets.json"), JSON.stringify(list, null, 2));
}

async function rpcAlive(): Promise<boolean> {
  try {
    const res = await fetch(`${rpcBase()}/api/status`, { signal: AbortSignal.timeout(500) });
    return res.ok;
  } catch {
    return false;
  }
}

async function rpc(method: string, params: unknown[] = []): Promise<unknown> {
  const res = await fetch(`${rpcBase()}/api/rpc`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ method, params, id: 1 }),
  });
  const body = (await res.json()) as { result?: unknown; error?: { message?: string } | null };
  if (body.error) throw new Error(body.error.message ?? "RPC recusou");
  return body.result;
}

async function localNode(): Promise<NodeHandle> {
  return NodeHandle.open({ store: new JsonStore(path.join(datadir(), "chain.json")), stratum: false, sync: false, peers: [] });
}

function coins(sats: string | bigint): string {
  return `${formatCoins(typeof sats === "string" ? BigInt(sats) : sats)} ${CHAIN_PARAMS.ticker}`;
}

async function main(): Promise<void> {
  if (command === "help" || command === "--help") {
    console.log(`${CHAIN_PARAMS.name} (${CHAIN_PARAMS.ticker}) — testnet educacional

  npm run tlbt -- wallet create [--name alice]
  npm run tlbt -- wallet import <wif> [--name alice]
  npm run tlbt -- wallet list
  npm run tlbt -- wallet balance [endereço]
  npm run tlbt -- send --from END --to END --amount 1,5 --fee 0,0001
  npm run tlbt -- mine --address END [--threads 4] [--blocks 1]
  npm run tlbt -- mine --pool 127.0.0.1:3333 --address END [--threads 2] [--worker rig1] [--max-shares 5]
  npm run tlbt -- chain
  npm run tlbt -- mempool
  npm run tlbt -- node start [--port 18444] [--stratum 3333] [--datadir data-cli] [--peers http://127.0.0.1:3456]
  npm run tlbt -- rpc <método> [json]

TalonBit (TLBT) é a identidade oficial. A CLI fala com o app em ${rpcBase()} quando ele está no ar.`);
    return;
  }

  if (command === "wallet" && argv[1] === "create") {
    const wallet = createWallet(CHAIN_PARAMS);
    const name = flag("name") ?? `carteira-${(await wallets()).length + 1}`;
    const list = await wallets();
    list.push({ name, address: wallet.address, wif: wallet.wif });
    await saveWallets(list);
    console.log(`${name}\nendereço ${wallet.address}\nWIF ${wallet.wif}`);
    return;
  }

  if (command === "wallet" && argv[1] === "import") {
    const wif = argv[2];
    if (!wif) throw new Error("informe a WIF");
    const wallet = importWif(wif, CHAIN_PARAMS);
    const name = flag("name") ?? wallet.address.slice(0, 8);
    const list = await wallets();
    list.push({ name, address: wallet.address, wif: wallet.wif });
    await saveWallets(list);
    console.log(`${name}\nendereço ${wallet.address}`);
    return;
  }

  if (command === "wallet" && argv[1] === "list") {
    const list = await wallets();
    if (!list.length) console.log("nenhuma carteira local. Crie uma com wallet create.");
    for (const wallet of list) console.log(`${wallet.name}\t${wallet.address}`);
    return;
  }

  if (command === "wallet" && argv[1] === "balance") {
    const address = argv[2] ?? (await wallets())[0]?.address;
    if (!address) throw new Error("informe um endereço");
    if (await rpcAlive()) {
      const res = await fetch(`${rpcBase()}/api/address/${address}`);
      const body = (await res.json()) as { confirmed: string; pending: string; error?: string };
      if (body.error) throw new Error(body.error);
      console.log(`confirmado ${coins(body.confirmed)}\npendente ${coins(body.pending)}`);
      return;
    }
    const node = await localNode();
    const balance = node.chain.balanceOf(address);
    console.log(`confirmado ${coins(balance.confirmed)}\npendente ${coins(balance.pending)}`);
    return;
  }

  if (command === "send") {
    const from = flag("from");
    const to = flag("to");
    const amount = flag("amount");
    if (!from || !to || !amount) throw new Error("use --from --to --amount");
    const wallet = (await wallets()).find((item) => item.address === from || item.name === from);
    if (!wallet) throw new Error("carteira de origem não está neste datadir");
    const keys = importWif(wallet.wif, CHAIN_PARAMS);
    const fee = parseCoins(flag("fee") ?? "0");
    const node = (await rpcAlive()) ? null : await localNode();
    const utxos = node
      ? node.chain.utxosFor(keys.address)
      : await (async () => {
          const res = await fetch(`${rpcBase()}/api/address/${keys.address}`);
          const body = (await res.json()) as { utxos: { txid: string; vout: number; value: string }[]; error?: string };
          if (body.error) throw new Error(body.error);
          return body.utxos.map((utxo) => ({
            txid: utxo.txid,
            vout: utxo.vout,
            value: BigInt(utxo.value),
            scriptPubKey: scriptForAddress(keys.address, CHAIN_PARAMS),
          }));
        })();
    const tx = buildPayment({
      params: CHAIN_PARAMS,
      utxos,
      to: [{ address: to, value: parseCoins(amount) }],
      changeAddress: keys.address,
      fee,
      secret: keys.secret,
    });
    const hex = txHex(tx);
    if (node) {
      console.log(await node.acceptTx(hex));
      return;
    }
    const res = await fetch(`${rpcBase()}/api/tx`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ hex }),
    });
    const body = (await res.json()) as { txid?: string; error?: string };
    if (body.error) throw new Error(body.error);
    console.log(body.txid);
    return;
  }

  if (command === "mine") {
    const address = flag("address") ?? (await wallets())[0]?.address;
    if (!address) throw new Error("informe --address");
    const threads = threadCap(Number(flag("threads") ?? 1));
    const pool = flag("pool");
    if (pool) {
      const [host, portText] = pool.split(":");
      const result = await mineOnPool({
        host: host || "127.0.0.1",
        port: Number(portText || CHAIN_PARAMS.defaultStratumPort),
        worker: flag("worker") ?? "cli",
        address,
        threads,
        maxShares: Number(flag("max-shares") ?? 3),
      });
      console.log(`shares ${result.shares}  blocos vistos ${result.blocks}  hashes ${result.hashes}`);
      return;
    }
    const blocks = Number(flag("blocks") ?? 1);
    if (await rpcAlive()) {
      const res = await fetch(`${rpcBase()}/api/mine`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ address, threads, blocks }),
      });
      const body = (await res.json()) as { hashes?: string[]; error?: string; height?: number };
      if (body.error) throw new Error(body.error);
      console.log(`altura ${body.height}\n${(body.hashes ?? []).join("\n")}`);
      return;
    }
    const node = await localNode();
    const found = await node.soloMine(address, threads, blocks);
    console.log(found.join("\n"));
    return;
  }

  if (command === "chain") {
    if (await rpcAlive()) {
      const status = (await (await fetch(`${rpcBase()}/api/status`)).json()) as {
        height: number;
        tip: string;
        subsidy: string;
        issued: string;
        difficulty: number;
      };
      console.log(`altura ${status.height}\ntip ${status.tip}\nrecompensa ${coins(status.subsidy)}\nemitido ${coins(status.issued)}\ndificuldade ${status.difficulty}`);
      if (argv[1] === "blocks") {
        const body = (await (await fetch(`${rpcBase()}/api/blocks?limit=10`)).json()) as { blocks: { height: number; hash: string }[] };
        for (const block of body.blocks) console.log(`${block.height}\t${block.hash}`);
      }
      return;
    }
    const node = await localNode();
    console.log(`altura ${node.chain.height}\ntip ${node.chain.tip.hash}`);
    return;
  }

  if (command === "mempool") {
    if (await rpcAlive()) {
      const body = (await (await fetch(`${rpcBase()}/api/mempool`)).json()) as { txs: { txid: string; fee: string }[] };
      if (!body.txs.length) console.log("mempool vazia");
      for (const tx of body.txs) console.log(`${tx.txid}\ttaxa ${coins(tx.fee)}`);
      return;
    }
    const node = await localNode();
    console.log(`${node.chain.mempool.size} transação(ões)`);
    return;
  }

  if (command === "node" && argv[1] === "start") {
    const peers = (flag("peers") ?? "")
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
    const node = await NodeHandle.open({
      store: new JsonStore(path.join(datadir(), "chain.json")),
      stratum: true,
      stratumPort: Number(flag("stratum") ?? CHAIN_PARAMS.defaultStratumPort),
      wsPort: Number(flag("ws") ?? CHAIN_PARAMS.defaultWsPort),
      peers,
      sync: peers.length > 0,
    });
    const httpPort = Number(flag("port") ?? CHAIN_PARAMS.defaultNodePort);
    const server = await serve(node, httpPort);
    console.log(`${CHAIN_PARAMS.name} nó em http://127.0.0.1:${server.port}`);
    console.log(`stratum ${node.stratum ? `stratum+tcp://${node.stratumHost}:${node.stratum.port}` : "indisponível"}`);
    console.log(`altura ${node.chain.height}  pool ${node.poolKey.address}`);
    await new Promise(() => {});
  }

  if (command === "rpc") {
    const method = argv[1];
    if (!method) throw new Error("informe o método");
    const params = argv[2] ? (JSON.parse(argv[2]) as unknown[]) : [];
    console.log(JSON.stringify(await rpc(method, params), null, 2));
    return;
  }

  throw new Error("comando desconhecido. Use help.");
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "erro";
  console.error(message);
  process.exitCode = 1;
});
