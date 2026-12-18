import { requireIdentity } from "../../cursor/identity.js";
import { ChainError } from "../core/chain";
import { CoinError, scriptForAddress, validateAddressInfo } from "../core/coins";
import { readDownload } from "./downloads";
import { apiMineBudget, apiPoolBudget, takeLimit } from "./limit";
import { RpcError, WALLET_RPC_METHODS } from "./rpc";
import { NodeHandle, nodeForStage } from "./service";

const encoder = new TextEncoder();

const SECURITY = {
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "no-referrer",
  "permissions-policy": "camera=(), microphone=(), geolocation=()",
  "cross-origin-opener-policy": "same-origin",
};

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "private, no-store",
      ...SECURITY,
    },
  });
}

function withSecurity(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(SECURITY)) headers.set(key, value);
  return new Response(response.body, { status: response.status, headers });
}

function fail(error: unknown, status = 400): Response {
  const message = error instanceof Error ? error.message : "erro";
  const safe =
    error instanceof ChainError || error instanceof CoinError
      ? message
      : message.includes("/") || message.includes("\\") || message.length > 180
        ? "não foi possível concluir a operação"
        : message;
  return json({ error: safe }, status);
}

function bodyLimit(path: string): number {
  if (path === "/api/block" || path === "/api/p2p/block" || path === "/api/rpc" || path === "/") return 1_200_000;
  if (path === "/api/tx" || path === "/api/transactions/raw") return 256_000;
  return 16_000;
}

async function readJson(request: Request, limit: number): Promise<Record<string, unknown>> {
  const text = await request.text();
  if (text.length > limit) throw new ChainError("corpo grande demais");
  if (!text.trim()) return {};
  const parsed = JSON.parse(text) as unknown;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new ChainError("JSON inválido");
  return parsed as Record<string, unknown>;
}

function clientKey(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "";
  const ip = forwarded || request.headers.get("x-real-ip") || "local";
  return ip.replace(/[^\d.a-fA-F:]/g, "").slice(0, 64) || "local";
}

function allow(request: Request, path: string): boolean {
  const key = clientKey(request);
  const windowMs = 60_000;
  if (request.method === "POST" && path === "/api/mine") return takeLimit(`${key}:mine`, 6, windowMs);
  if (request.method === "POST" && path === "/api/pool/simulate") return takeLimit(`${key}:pool`, 4, windowMs);
  if (request.method === "POST" && (path === "/api/tx" || path === "/api/transactions/raw")) return takeLimit(`${key}:tx`, 20, windowMs);
  if (request.method === "POST" && (path === "/api/rpc" || path === "/")) return takeLimit(`${key}:rpc`, 40, windowMs);
  if (request.method === "POST") return takeLimit(`${key}:post`, 30, windowMs);
  return takeLimit(`${key}:get`, 180, windowMs);
}

export async function handle(request: Request, existing?: NodeHandle): Promise<Response> {
  return withSecurity(await dispatch(request, existing));
}

async function dispatch(request: Request, existing?: NodeHandle): Promise<Response> {
  const identity = await requireIdentity(request);
  if (identity instanceof Response) return identity;
  const earlyUrl = new URL(request.url);
  const earlyPath = earlyUrl.pathname.replace(/\/+$/, "") || "/";
  if ((request.method === "GET" || request.method === "HEAD") && earlyPath.startsWith("/downloads/")) {
    const file = await sendDownload(decodeURIComponent(earlyPath.slice("/downloads/".length)));
    if (request.method === "HEAD") return new Response(null, { status: file.status, headers: file.headers });
    return file;
  }
  if (earlyPath.startsWith("/api/") && !allow(request, earlyPath)) {
    return json({ error: "muitas requisições" }, 429);
  }
  const stage = identity.stage === "preview" ? "preview" : "production";
  let node: NodeHandle;
  try {
    node = existing ?? (await nodeForStage(stage));
  } catch (error) {
    return fail(error, 500);
  }
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";
  try {
    if (request.method === "GET" && path === "/api/events") return events(node);
    if (request.method === "GET") return get(node, path, url);
    if (request.method === "POST") return await post(node, path, request);
    return json({ error: "método não suportado" }, 405);
  } catch (error) {
    if (error instanceof SyntaxError) return json({ error: "JSON inválido" }, 400);
    return fail(error, error instanceof ChainError && /andamento/.test(error.message) ? 409 : 400);
  }
}

async function sendDownload(name: string): Promise<Response> {
  if (!name || name.includes("/") || name.includes("\\") || name.includes("..")) {
    return json({ error: "não encontrado" }, 404);
  }
  const file = await readDownload(name);
  if (!file) return json({ error: "não encontrado" }, 404);
  const type = file.filename.endsWith(".pdf")
    ? "application/pdf"
    : file.filename.endsWith(".yml")
      ? "application/yaml"
      : file.filename.endsWith(".ps1")
        ? "text/plain; charset=utf-8"
        : "application/octet-stream";
  return new Response(new Uint8Array(file.body), {
    headers: {
      "content-type": type,
      "content-disposition": `attachment; filename="${file.filename}"`,
      "cache-control": "private, no-store",
    },
  });
}

function get(node: NodeHandle, path: string, url: URL): Response {
  if (path === "/api/status" || path === "/api/params") return json(node.status());
  if (path === "/api/blocks") return json({ blocks: node.blocks(clamp(url.searchParams.get("limit"), 20, 100)) });
  if (path.startsWith("/api/block/")) return one(node.block(decodeURIComponent(path.slice("/api/block/".length))));
  if (path.startsWith("/api/tx/")) return one(node.chain.describeTx(decodeURIComponent(path.slice("/api/tx/".length))));
  const balancePath = namedAddress(path, "/api/balance/");
  const utxoPath = namedAddress(path, "/api/utxos/");
  const legacyPath = namedAddress(path, "/api/address/");
  if (balancePath || utxoPath || legacyPath) {
    const view = addressView(node, (balancePath || utxoPath || legacyPath) as string);
    if (balancePath) return json({ address: view.address, confirmed: view.confirmed, pending: view.pending });
    if (utxoPath) return json({ address: view.address, utxos: view.utxos });
    return json(view);
  }
  if (path === "/api/mempool") {
    return json({
      txs: [...node.chain.mempool.values()].map((entry) => ({
        txid: entry.txid,
        fee: entry.fee.toString(),
        size: entry.size,
        time: entry.time,
      })),
    });
  }
  if (path === "/api/pool") return json(node.poolView());
  if (path === "/api/mine/status") return json(node.mine);
  if (path === "/api/p2p/status") {
    const status = node.status();
    return json({ height: status.height, tip: status.tip, chainwork: status.chainwork, genesis: status.genesis });
  }
  if (path === "/api/p2p/blocks") {
    const from = clamp(url.searchParams.get("fromHeight"), 0, 1_000_000);
    return json({ blocks: node.chain.exportBlocks().slice(from) });
  }
  if (path === "/api/explorer/overview") {
    const limit = clamp(url.searchParams.get("limit"), 25, 100);
    const offset = clamp(url.searchParams.get("offset"), 0, 1_000_000);
    const total = node.chain.main.length;
    const end = Math.max(0, total - offset);
    const start = Math.max(0, end - limit);
    const blocks = node.chain.main
      .slice(start, end)
      .reverse()
      .map((block) => ({
        hash: block.hash,
        height: block.height,
        time: block.header.timestamp,
        bits: block.header.bits.toString(16).padStart(8, "0"),
        nonce: block.header.nonce,
        txCount: block.transactions.length,
        reward: (block.transactions[0]?.outputs.reduce((s, o) => s + o.value, 0n) ?? 0n).toString(),
      }));
    const mempool = [...node.chain.mempool.values()].map((entry) => ({
      txid: entry.txid,
      fee: entry.fee.toString(),
      size: entry.size,
      time: entry.time,
    }));
    return json({ status: node.status(), totalBlocks: total, offset, limit, blocks, mempool });
  }
  if (path === "/api/explorer/search") {
    const q = (url.searchParams.get("q") ?? "").trim();
    if (!q) return json({ error: "informe altura, hash, txid ou endereço" }, 400);
    if (/^d+$/.test(q)) {
      const b = node.block(q);
      if (b) return json({ type: "block", id: String(b.height), block: b });
    }
    if (/^[0-9a-fA-F]{64}$/.test(q)) {
      const lower = q.toLowerCase();
      const b = node.block(lower);
      if (b) return json({ type: "block", id: b.hash, block: b });
      const tx = node.chain.describeTx(lower);
      if (tx) return json({ type: "tx", id: tx.txid, tx });
    }
    const addrInfo = validateAddressInfo(q, node.chain.params);
    if (addrInfo.isvalid) {
      const view = addressView(node, q);
      return json({
        type: "address",
        id: q,
        address: {
          ...view,
          isscript: Boolean(addrInfo.isscript),
          history: node.chain.addressHistory(q, 100),
        },
      });
    }
    return json({ error: "não encontrado" }, 404);
  }
  const explorerAddr = namedAddress(path, "/api/explorer/address/");
  if (explorerAddr) {
    const addrInfo = validateAddressInfo(explorerAddr, node.chain.params);
    if (!addrInfo.isvalid) return json({ error: "endereço inválido" }, 400);
    const view = addressView(node, explorerAddr);
    return json({
      ...view,
      isscript: Boolean(addrInfo.isscript),
      history: node.chain.addressHistory(explorerAddr, 100),
    });
  }
  return json({ error: "rota não encontrada" }, 404);
}

function namedAddress(path: string, prefix: string): string | null {
  if (!path.startsWith(prefix)) return null;
  const address = decodeURIComponent(path.slice(prefix.length));
  if (!address || address.includes("/") || address.includes("\\")) return "";
  return address;
}

function addressView(node: NodeHandle, address: string) {
  if (!address) throw new CoinError("endereço inválido nesta rede");
  scriptForAddress(address, node.chain.params);
  const balance = node.chain.balanceOf(address);
  return {
    address,
    confirmed: balance.confirmed.toString(),
    pending: balance.pending.toString(),
    utxos: node.chain.utxosFor(address).map((utxo) => ({
      txid: utxo.txid,
      vout: utxo.vout,
      value: utxo.value.toString(),
      height: utxo.height,
      coinbase: utxo.coinbase,
    })),
  };
}

function signedHex(value: string): string {
  const hex = value.trim();
  if (!/^[0-9a-fA-F]+$/.test(hex) || hex.length % 2 !== 0 || hex.length > 200_000) {
    throw new ChainError("transação inválida");
  }
  return hex;
}

async function post(node: NodeHandle, path: string, request: Request): Promise<Response> {
  const body = await readJson(request, bodyLimit(path));
  if (path === "/api/tx" || path === "/api/transactions/raw") {
    if ("privateKey" in body || "wif" in body || "secret" in body) {
      return json({ error: "envie só a transação assinada" }, 400);
    }
    const txid = await node.acceptTx(signedHex(String(body.hex ?? "")));
    return json({ txid });
  }
  if (path === "/api/template") {
    return json(await node.templateFor(String(body.address ?? "")));
  }
  if (path === "/api/block" || path === "/api/p2p/block") {
    const hash = await node.acceptBlock(String(body.hex ?? ""));
    return json({ hash, height: node.chain.height });
  }
  if (path === "/api/mine") {
    const budget = apiMineBudget(Number(body.threads ?? 1), Number(body.blocks ?? 1));
    const hashes = await node.soloMine(String(body.address ?? ""), budget.threads, budget.blocks);
    return json({ hashes, height: node.chain.height, mine: node.mine });
  }
  if (path === "/api/pool/simulate") {
    const workers = Array.isArray(body.workers) ? body.workers : [];
    const clean = workers
      .filter((item): item is { name?: string; address?: string } => Boolean(item) && typeof item === "object")
      .slice(0, 2)
      .map((item) => ({ name: String(item.name ?? ""), address: String(item.address ?? "") }));
    return json(await node.simulatePool(clean, apiPoolBudget(Number(body.ms ?? 800))));
  }
  if (path === "/api/rpc" || path === "/") return rpc(node, body, request);
  return json({ error: "rota não encontrada" }, 404);
}

function isWalletRpcAuthorized(request: Request): boolean {
  const token = process.env.TLBT_RPC_TOKEN?.trim();
  const user = process.env.TLBT_RPC_USER?.trim();
  const pass = process.env.TLBT_RPC_PASS?.trim();
  const auth = request.headers.get("authorization") ?? "";

  if (token) {
    if (auth === `Bearer ${token}`) return true;
  }
  if (user && pass) {
    const expected = `Basic ${Buffer.from(`${user}:${pass}`).toString("base64")}`;
    if (auth === expected) return true;
  }
  if (token || (user && pass)) {
    return false;
  }

  // No explicit credentials configured: allow ONLY direct loopback requests (never proxied public traffic)
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) return false;
  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp && realIp !== "127.0.0.1" && realIp !== "::1") return false;
  const host = new URL(request.url).hostname;
  return host === "127.0.0.1" || host === "localhost" || host === "::1";
}

async function rpc(node: NodeHandle, body: Record<string, unknown>, request: Request): Promise<Response> {
  const method = String(body.method ?? "");
  const params = Array.isArray(body.params) ? body.params : [];
  const id = body.id ?? null;
  const isV2 = body.jsonrpc === "2.0";
  const envelope = (payload: Record<string, unknown>) => (isV2 ? { jsonrpc: "2.0", ...payload } : payload);

  if (WALLET_RPC_METHODS.has(method) && !isWalletRpcAuthorized(request)) {
    return json(
      envelope({ result: null, error: { code: -32600, message: "autenticação RPC obrigatória para métodos de carteira" }, id }),
      401,
    );
  }
  try {
    const result = await node.rpc(method, params);
    return json(envelope({ result, error: null, id }));
  } catch (error) {
    const code = error instanceof RpcError ? error.code : -1;
    const message = error instanceof Error ? error.message : "erro";
    return json(envelope({ result: null, error: { code, message }, id }));
  }
}

function events(node: NodeHandle): Response {
  let stop = () => {};
  const stream = new ReadableStream({
    start(controller) {
      const send = (event: string, data: unknown) => {
        controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      };
      send("status", node.status());
      const off = node.subscribe(send);
      const timer = setInterval(() => controller.enqueue(encoder.encode(`: ping\n\n`)), 15_000);
      stop = () => {
        off();
        clearInterval(timer);
      };
    },
    cancel() {
      stop();
    },
  });
  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "private, no-store",
      connection: "keep-alive",
    },
  });
}

function one(value: unknown): Response {
  if (!value) return json({ error: "não encontrado" }, 404);
  return json(value);
}

function clamp(value: string | null, fallback: number, max: number): number {
  const n = Number(value ?? fallback);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(max, Math.floor(n)));
}
