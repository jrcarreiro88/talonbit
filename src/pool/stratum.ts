import net from "node:net";
import type { Coordinator } from "./coordinator";
import { headerFromNotify, notifyParams } from "./coordinator";
import { mineHeader } from "../miner/mine";
import { bitsToTarget, targetFromDifficulty } from "../core/primitives";
import type { BlockHeader } from "../core/coins";

type Session = {
  id: string;
  socket: net.Socket;
  buffer: string;
  authorized: string | null;
  extranonce1: string;
  sharesWindow: number[];
  subscribed: boolean;
};

function randomId(): string {
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export class StratumServer {
  private server: net.Server | null = null;
  private sessions = new Map<net.Socket, Session>();
  private seq = 1;
  port = 0;

  constructor(
    private coordinator: Coordinator,
    private maxConnections = 1000,
    private onBlock?: (blockHash: string) => void | Promise<void>,
  ) {}

  listen(host: string, port: number): Promise<number> {
    this.server = net.createServer((socket) => this.onSocket(socket));
    return new Promise((resolve, reject) => {
      this.server!.once("error", reject);
      this.server!.listen(port, host, () => {
        const address = this.server!.address();
        this.port = typeof address === "object" && address ? address.port : port;
        resolve(this.port);
      });
    });
  }

  close(): Promise<void> {
    for (const socket of this.sessions.keys()) socket.destroy();
    this.sessions.clear();
    return new Promise((resolve) => {
      if (!this.server) return resolve();
      this.server.close(() => resolve());
    });
  }

  broadcastJob(): void {
    const job = this.coordinator.refresh();
    const params = notifyParams(job);
    for (const session of this.sessions.values()) {
      if (!session.subscribed) continue;
      this.send(session.socket, { id: null, method: "mining.set_difficulty", params: [job.difficulty] });
      this.send(session.socket, { id: null, method: "mining.notify", params });
    }
  }

  private onSocket(socket: net.Socket): void {
    if (this.sessions.size >= this.maxConnections) {
      socket.end();
      return;
    }
    socket.setEncoding("utf8");
    const session: Session = {
      id: String(this.seq++),
      socket,
      buffer: "",
      authorized: null,
      extranonce1: randomId(),
      sharesWindow: [],
      subscribed: false,
    };
    this.sessions.set(socket, session);
    socket.on("data", (chunk) => this.onData(session, String(chunk)));
    socket.on("close", () => {
      if (session.authorized) this.coordinator.setOnline(session.authorized, false);
      this.sessions.delete(socket);
    });
    socket.on("error", () => socket.destroy());
  }

  private onData(session: Session, chunk: string): void {
    session.buffer += chunk;
    if (session.buffer.length > 64_000) {
      session.socket.destroy();
      return;
    }
    let nl = session.buffer.indexOf("\n");
    while (nl >= 0) {
      const line = session.buffer.slice(0, nl).trim();
      session.buffer = session.buffer.slice(nl + 1);
      if (line) this.onLine(session, line);
      nl = session.buffer.indexOf("\n");
    }
  }

  private onLine(session: Session, line: string): void {
    let msg: { id?: number | string | null; method?: string; params?: unknown[] };
    try {
      msg = JSON.parse(line) as typeof msg;
    } catch {
      return;
    }
    const method = msg.method ?? "";
    const params = Array.isArray(msg.params) ? msg.params : [];
    if (method === "mining.subscribe") {
      session.subscribed = true;
      const job = this.coordinator.current();
      this.send(session.socket, {
        id: msg.id ?? null,
        result: [[["mining.set_difficulty", session.id], ["mining.notify", session.id]], session.extranonce1, 4],
        error: null,
      });
      this.send(session.socket, { id: null, method: "mining.set_difficulty", params: [job.difficulty] });
      this.send(session.socket, { id: null, method: "mining.notify", params: notifyParams(job) });
      return;
    }
    if (method === "mining.configure") {
      this.send(session.socket, { id: msg.id ?? null, result: {}, error: null });
      return;
    }
    if (method === "mining.extranonce.subscribe" || method === "mining.suggest_difficulty") {
      this.send(session.socket, { id: msg.id ?? null, result: true, error: null });
      return;
    }
    if (method === "mining.authorize") {
      const rawUser = String(params[0] ?? "").trim().slice(0, 96);
      const rawPass = String(params[1] ?? "").trim().slice(0, 96);
      const base58 = /^[1-9A-HJ-NP-Za-km-z]{20,80}$/;
      let name = "";
      let address = "";
      const dot = rawUser.indexOf(".");
      const userPrefix = dot > 0 ? rawUser.slice(0, dot) : rawUser;
      if (base58.test(userPrefix)) {
        // Standard Stratum v1: -u <WALLET>.<worker> -p x  (or -u <WALLET>)
        address = userPrefix;
        const suffix = dot > 0 ? rawUser.slice(dot + 1).replace(/[^A-Za-z0-9._-]/g, "").slice(0, 24) : "worker";
        name = `${userPrefix.slice(0, 8)}...${userPrefix.slice(-4)}.${suffix || "worker"}`;
      } else if (rawUser && base58.test(rawPass)) {
        // Legacy TalonBit format: -u rig1 -p <WALLET>
        name = rawUser.slice(0, 64);
        address = rawPass;
      } else if (rawUser && rawPass) {
        name = rawUser.slice(0, 64);
        address = rawPass;
      }
      if (!name || !address) {
        this.send(session.socket, { id: msg.id ?? null, result: false, error: [24, "wallet address required (-u WALLET.worker -p x)", null] });
        return;
      }
      this.coordinator.authorize(name, address);
      session.authorized = name;
      this.send(session.socket, { id: msg.id ?? null, result: true, error: null });
      return;
    }
    if (method === "mining.submit") {
      if (!session.authorized) {
        this.send(session.socket, { id: msg.id ?? null, result: false, error: [24, "não autorizado", null] });
        return;
      }
      const now = Date.now();
      session.sharesWindow = session.sharesWindow.filter((time) => now - time < 1000);
      if (session.sharesWindow.length >= 150) {
        this.send(session.socket, { id: msg.id ?? null, result: false, error: [20, "muitas shares por segundo", null] });
        return;
      }
      session.sharesWindow.push(now);
      const result = this.coordinator.submit({
        worker: session.authorized,
        jobId: String(params[1] ?? ""),
        extranonce2: String(params[2] ?? "").padStart(8, "0").slice(-8),
        ntime: String(params[3] ?? "").padStart(8, "0").slice(-8),
        nonce: String(params[4] ?? "").padStart(8, "0").slice(-8),
        extranonce1: session.extranonce1,
      });
      if (!result.accepted) {
        this.send(session.socket, { id: msg.id ?? null, result: false, error: [23, result.error ?? "share recusada", null] });
        return;
      }
      this.send(session.socket, { id: msg.id ?? null, result: true, error: null });
      if (result.blockHash) {
        this.broadcastJob();
        void Promise.resolve(this.onBlock?.(result.blockHash)).catch(() => {});
      }
      return;
    }
    this.send(session.socket, { id: msg.id ?? null, result: null, error: [20, "método desconhecido", null] });
  }

  private send(socket: net.Socket, payload: unknown): void {
    if (!socket.destroyed) socket.write(`${JSON.stringify(payload)}\n`);
  }
}

export type PoolMineResult = { shares: number; blocks: number; hashes: number };

export async function mineOnPool(opts: {
  host: string;
  port: number;
  worker: string;
  address: string;
  threads?: number;
  maxShares?: number;
  signal?: { stop: boolean };
}): Promise<PoolMineResult> {
  const threads = Math.max(1, Math.min(8, opts.threads ?? 1));
  const maxShares = opts.maxShares ?? 1;
  const socket = net.connect(opts.port, opts.host);
  let buffer = "";
  let extranonce1 = "";
  let difficulty = 1;
  let notify: unknown[] | null = null;
  let nextId = 1;
  let shares = 0;
  let blocks = 0;
  let hashes = 0;
  let generation = 0;
  const pending = new Map<number, () => void>();

  const send = (payload: unknown) => socket.write(`${JSON.stringify(payload)}\n`);

  const closed = new Promise<void>((resolve, reject) => {
    socket.on("error", reject);
    socket.on("close", () => resolve());
  });

  socket.on("data", (chunk) => {
    buffer += String(chunk);
    let nl = buffer.indexOf("\n");
    while (nl >= 0) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (line) onLine(line);
      nl = buffer.indexOf("\n");
    }
  });

  const onLine = (line: string) => {
    let msg: { id?: number | null; method?: string; result?: unknown; params?: unknown[] };
    try {
      msg = JSON.parse(line) as typeof msg;
    } catch {
      return;
    }
    if (msg.id === 1 && Array.isArray(msg.result)) {
      extranonce1 = String(msg.result[1] ?? "");
      send({ id: nextId++, method: "mining.authorize", params: [opts.worker, opts.address] });
    }
    if (msg.method === "mining.set_difficulty") difficulty = Number((msg.params ?? [])[0] ?? difficulty);
    if (msg.method === "mining.notify") {
      notify = msg.params ?? null;
      generation += 1;
    }
    if (typeof msg.id === "number" && msg.result === true) {
      const done = pending.get(msg.id);
      if (done) {
        shares += 1;
        pending.delete(msg.id);
        done();
      }
    }
  };

  await new Promise<void>((resolve, reject) => {
    socket.once("error", reject);
    socket.once("connect", () => {
      send({ id: nextId++, method: "mining.subscribe", params: ["talonbit/1.0"] });
      resolve();
    });
  });

  const signal = opts.signal ?? { stop: false };
  try {
    while (shares < maxShares && !signal.stop) {
      const waitUntil = Date.now() + 5_000;
      while (!notify || !extranonce1) {
        if (Date.now() > waitUntil) throw new Error("o pool não enviou trabalho");
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      const job = notify;
      const seen = generation;
      const extra = randomId();
      const header: BlockHeader = headerFromNotify(job, extranonce1, extra, 0);
      const shareTarget = targetFromDifficulty(difficulty > 0 ? difficulty : 1e-12);
      const blockTarget = bitsToTarget(header.bits);
      const target = shareTarget > blockTarget ? shareTarget : blockTarget;
      const hit = await mineHeader(header, target, threads, undefined, signal);
      hashes += hit.hashes;
      if (generation !== seen || signal.stop) continue;
      const id = nextId++;
      const accepted = new Promise<void>((resolve) => pending.set(id, resolve));
      send({
        id,
        method: "mining.submit",
        params: [
          opts.worker,
          String(job[0]),
          extra,
          String(job[7]),
          hit.nonce.toString(16).padStart(8, "0"),
        ],
      });
      const before = shares;
      await Promise.race([
        accepted,
        new Promise((resolve) => setTimeout(resolve, 2_000)),
        closed,
      ]);
      if (shares === before) break;
      if (generation !== seen) blocks += 1;
    }
  } finally {
    socket.destroy();
  }
  return { shares, blocks, hashes };
}
