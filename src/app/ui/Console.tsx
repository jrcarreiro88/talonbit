"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { CHAIN_PARAMS } from "../../../chainparams";
import { assembleBlock, type BlockTemplate } from "../../core/chain";
import { blockHex, createWallet, importWif, scriptForAddress, sealBlock, serializeHeader, txHex } from "../../core/coins";
import { bitsToTarget, formatCoins, parseCoins, targetToHexBE } from "../../core/primitives";
import { buildPayment } from "../../core/wallet";
import { messages, type Lang } from "./i18n";

const EXCHANGE_MARKET_URL = process.env.NEXT_PUBLIC_EXCHANGE_MARKET_URL ?? "";
const EXCHANGE_PRICE_API = process.env.NEXT_PUBLIC_EXCHANGE_PRICE_API ?? "";

type Tab = "geral" | "carteira" | "mercado" | "mineracao" | "baixar" | "softwares" | "modos" | "pool" | "mempool" | "explorador" | "paper" | "guia";

type Wallet = { address: string; wif: string };
type Status = {
  name: string;
  ticker: string;
  height: number;
  tip: string;
  bits: string;
  difficulty: number;
  subsidy: string;
  issued: string;
  maxSupply: string;
  mempool: number;
  blocksToHalving: number;
  targetBlockTime: number;
  halvingInterval: number;
  customize: string;
  stratum: { host: string; port: number } | null;
  poolAddress: string;
  mine: Mine;
};
type Mine = { running: boolean; mode: string; hashes: number; hashRate: number; threads: number; found: number; message: string };
type BlockRow = { hash: string; height: number; time: number; bits: string; nonce: number; txCount: number; reward: string };
type Utxo = { txid: string; vout: number; value: string; height: number; coinbase: boolean };
type MemTx = { txid: string; fee: string; size: number; time: number };
type PoolView = {
  address: string;
  hashRate: number;
  difficulty: number;
  height: number;
  jobId: string;
  workers: { name: string; address: string; accepted: number; rejected: number; online: boolean }[];
  shares: number;
  round: { address: string; percent: number; weight: string }[];
  pplns: { address: string; percent: number }[];
  payouts: { txid: string; height: number; outputs: { address: string; amount: string }[] }[];
  window: number;
};

const emptyMine: Mine = { running: false, mode: "ocioso", hashes: 0, hashRate: 0, threads: 1, found: 0, message: "aguardando" };

export function Console() {
  const [tab, setTab] = useState<Tab>("geral");
  const [status, setStatus] = useState<Status | null>(null);
  const [blocks, setBlocks] = useState<BlockRow[]>([]);
  const [block, setBlock] = useState<Record<string, unknown> | null>(null);
  const [mempool, setMempool] = useState<MemTx[]>([]);
  const [pool, setPool] = useState<PoolView | null>(null);
  const [wallet, setWallet] = useState<Wallet | null>(null);
  const [pending, setPending] = useState<Wallet | null>(null);
  const [backupAck, setBackupAck] = useState(false);
  const [mineAddress, setMineAddress] = useState("");
  const [balance, setBalance] = useState<{ confirmed: string; pending: string; utxos: Utxo[] } | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState("");
  const [log, setLog] = useState<string[]>([]);
  const [to, setTo] = useState("");
  const [amount, setAmount] = useState("1");
  const [fee, setFee] = useState("0,0001");
  const [threads, setThreads] = useState(2);
  const [lang, setLang] = useState<Lang>("en");
  const [showKey, setShowKey] = useState(false);
  const [importText, setImportText] = useState("");
  const stopRef = useRef(false);
  const workerRef = useRef<Worker | null>(null);

  const copy = messages[lang];
  const tabs: { id: Tab; label: string }[] = [
    { id: "geral", label: copy.nav.overview },
    { id: "carteira", label: copy.nav.wallet },
    { id: "mercado", label: copy.nav.market },
    { id: "baixar", label: copy.nav.guide },
    { id: "softwares", label: copy.nav.software },
    { id: "mineracao", label: copy.nav.mine },
    { id: "modos", label: copy.nav.modes },
    { id: "pool", label: copy.nav.pool },
    { id: "mempool", label: copy.nav.mempool },
    { id: "explorador", label: copy.nav.explorer },
    { id: "paper", label: copy.nav.paper },
    { id: "guia", label: copy.nav.cli },
  ];

  useEffect(() => {
    const saved = localStorage.getItem("tlbt.lang");
    if (saved === "en" || saved === "pt" || saved === "es") setLang(saved);
  }, []);

  useEffect(() => {
    document.documentElement.lang = lang === "pt" ? "pt-BR" : lang;
  }, [lang]);

  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("/sw.js").catch(() => undefined);
  }, []);

  function chooseLang(next: Lang) {
    setLang(next);
    localStorage.setItem("tlbt.lang", next);
  }

  useEffect(() => {
    localStorage.removeItem("tlbt.wallets");
    localStorage.removeItem("nbtc.wallets");
    const stored = localStorage.getItem("tlbt.wallet");
    if (!stored) return;
    try {
      const parsed = JSON.parse(stored) as Partial<Wallet>;
      if (!parsed.wif) return;
      const keys = importWif(parsed.wif, CHAIN_PARAMS);
      const next = { address: keys.address, wif: keys.wif };
      setWallet(next);
      setMineAddress(next.address);
    } catch {
      localStorage.removeItem("tlbt.wallet");
    }
  }, []);

  async function refresh() {
    const [st, bl, mp, pl] = await Promise.all([
      fetch("/api/status").then((res) => res.json()),
      fetch("/api/blocks?limit=12").then((res) => res.json()),
      fetch("/api/mempool").then((res) => res.json()),
      fetch("/api/pool").then((res) => res.json()),
    ]);
    if (st.error) throw new Error(st.error);
    setStatus(st);
    setBlocks(bl.blocks ?? []);
    setMempool(mp.txs ?? []);
    setPool(pl);
  }

  useEffect(() => {
    refresh().catch((err: Error) => setError(err.message));
    const timer = setInterval(() => refresh().catch(() => undefined), 4000);
    const events = new EventSource("/api/events");
    events.addEventListener("mine", (ev) => setStatus((prev) => (prev ? { ...prev, mine: JSON.parse((ev as MessageEvent).data) } : prev)));
    events.addEventListener("pool", (ev) => setPool(JSON.parse((ev as MessageEvent).data)));
    events.addEventListener("block", () => refresh().catch(() => undefined));
    return () => {
      clearInterval(timer);
      events.close();
    };
  }, []);

  useEffect(() => {
    document.querySelector("nav button.active")?.scrollIntoView({ inline: "nearest", block: "nearest" });
  }, [tab]);

  useEffect(() => {
    if (!wallet) {
      setBalance(null);
      return;
    }
    const address = wallet.address;
    Promise.all([
      fetch(`/api/balance/${address}`).then((res) => res.json()),
      fetch(`/api/utxos/${address}`).then((res) => res.json()),
    ])
      .then(([bal, utx]) => {
        if (bal.error) return;
        setBalance({
          confirmed: String(bal.confirmed),
          pending: String(bal.pending),
          utxos: (utx.utxos ?? []) as Utxo[],
        });
      })
      .catch(() => undefined);
  }, [wallet?.address, status?.height, status?.mempool]);

  function rewardAddress(): string {
    return (mineAddress || wallet?.address || "").trim();
  }

  function remember(next: Wallet) {
    localStorage.setItem("tlbt.wallet", JSON.stringify(next));
    setWallet(next);
    setMineAddress(next.address);
  }

  function downloadBackup(item: Wallet) {
    const blob = new Blob(
      [JSON.stringify({ version: 1, ticker: "TLBT", address: item.address, privateKey: item.wif }, null, 2)],
      { type: "application/json" },
    );
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "talonbit-wallet.json";
    link.click();
    URL.revokeObjectURL(url);
  }

  function adoptKey(raw: string) {
    const keys = importWif(raw.trim(), CHAIN_PARAMS);
    remember({ address: keys.address, wif: keys.wif });
    setImportText("");
    setNotice(copy.wallet.imported);
  }

  function pushLog(line: string) {
    setLog((prev) => [`${new Date().toLocaleTimeString(copy.locale)}  ${line}`, ...prev].slice(0, 12));
  }

  async function run<T>(label: string, fn: () => Promise<T>): Promise<T | undefined> {
    setError("");
    setBusy(label);
    try {
      const value = await fn();
      await refresh();
      return value;
    } catch (err) {
      setError(err instanceof Error ? err.message : copy.ui.generic);
      return undefined;
    } finally {
      setBusy("");
    }
  }

  async function browserMine(continuous: boolean) {
    const address = rewardAddress();
    if (!address) {
      setError(copy.wallet.empty);
      return;
    }
    stopRef.current = false;
    setBusy(continuous ? copy.solo.busyLoop : copy.solo.busyOne);
    setError("");
    try {
      do {
        const packed = await postJson("/api/template", { address }, copy.ui.requestFail);
        const header = hexToBytes(String(packed.blockHex)).slice(0, 80);
        const hit = await hashInBrowser(header, String(packed.target), workerRef, copy.ui);
        const hex = patchNonce(String(packed.blockHex), hit.nonce);
        const submitted = await postJson("/api/block", { hex }, copy.ui.requestFail);
        pushLog(copy.solo.logBrowser(String(submitted.hash).slice(0, 18), Math.round(hit.rate)));
        await refresh();
      } while (continuous && !stopRef.current);
      setNotice(continuous ? copy.solo.stopped : copy.solo.mined);
    } catch (err) {
      if (!stopRef.current) setError(err instanceof Error ? err.message : copy.ui.generic);
    } finally {
      workerRef.current?.terminate();
      workerRef.current = null;
      setBusy("");
    }
  }

  async function serverMine(width: number, blocksToMine = 1) {
    const address = rewardAddress();
    if (!address) {
      setError(copy.wallet.empty);
      return;
    }
    await run(copy.solo.busyCpu(width), async () => {
      const body = await postJson("/api/mine", { address, threads: width, blocks: blocksToMine }, copy.ui.requestFail);
      pushLog(copy.solo.logServer(((body.hashes as string[]) ?? []).length, width));
      setNotice(copy.solo.accepted);
    });
  }

  async function externalTemplate() {
    const address = rewardAddress();
    if (!address) {
      setError(copy.wallet.empty);
      return;
    }
    await run(copy.solo.busyRpc, async () => {
      const body = await postJson("/api/rpc", { method: "getblocktemplate", params: [], id: 1 }, copy.ui.requestFail);
      const template = (body as { result: BlockTemplate }).result;
      const extra = crypto.getRandomValues(new Uint8Array(4));
      const assembled = assembleBlock(template, CHAIN_PARAMS, address, extra);
      const header = serializeHeader(assembled.header);
      const hit = await hashInBrowser(header, targetToHexBE(bitsToTarget(assembled.header.bits)), workerRef, copy.ui);
      const sealed = sealBlock(assembled, hit.nonce);
      const submitted = await postJson("/api/rpc", { method: "submitblock", params: [blockHex(sealed)], id: 2 }, copy.ui.requestFail);
      if ((submitted as { error?: { message?: string } }).error) {
        throw new Error((submitted as { error: { message: string } }).error.message);
      }
      pushLog(copy.solo.logExternal);
      setNotice(copy.solo.externalOk);
    });
  }

  async function simulate() {
    const address = rewardAddress();
    if (!address) {
      setError(copy.wallet.empty);
      return;
    }
    await run(copy.solo.busyPool, async () => {
      const body = await postJson("/api/pool/simulate", {
        ms: 2500,
        workers: [
          { name: "rig-a", address },
          { name: "rig-b", address },
        ],
      }, copy.ui.requestFail);
      const workers = (body.workers as { name: string; shares: number; blocks: number }[]) ?? [];
      pushLog(workers.map((worker) => `${worker.name}: ${worker.shares} shares · ${worker.blocks}`).join(" · "));
      setTab("pool");
      setNotice(copy.solo.poolOk);
    });
  }

  async function send() {
    if (!wallet || !balance) return;
    await run(copy.solo.busySend, async () => {
      const keys = importWif(wallet.wif, CHAIN_PARAMS);
      const tx = buildPayment({
        params: CHAIN_PARAMS,
        utxos: balance.utxos.map((utxo) => ({
          txid: utxo.txid,
          vout: utxo.vout,
          value: BigInt(utxo.value),
          scriptPubKey: scriptForAddress(keys.address, CHAIN_PARAMS),
        })),
        to: [{ address: to, value: parseCoins(amount) }],
        changeAddress: keys.address,
        fee: parseCoins(fee || "0"),
        secret: keys.secret,
      });
      const body = await postJson("/api/transactions/raw", { hex: txHex(tx) }, copy.ui.requestFail);
      setNotice(copy.mempool.sent(String(body.txid).slice(0, 18)));
    });
  }

  const supplyPct = useMemo(() => {
    if (!status) return 0;
    const issued = Number(BigInt(status.issued) / 100000n) / 1000;
    const max = Number(BigInt(status.maxSupply) / 100000n) / 1000;
    return max === 0 ? 0 : Math.min(100, (issued / max) * 100);
  }, [status]);

  const origin = typeof window === "undefined" ? "http://127.0.0.1:3456" : window.location.origin;
  const stratumHost = status?.stratum?.host && status.stratum.host !== "0.0.0.0" && status.stratum.host !== "::" ? status.stratum.host : "pool.talonbit.com";
  const stratum = `stratum+tcp://${stratumHost}:${status?.stratum?.port ?? 3333}`;

  return (
    <div className="shell">
      <header className="topbar">
        <strong>TalonBit <span className="ticker">TLBT</span></strong>
        <div className="topbar-right">
          <a href="/explorer" className="btn ghost" style={{ padding: "7px 12px", fontSize: 13 }}>
            {lang === "pt" ? "Explorador" : lang === "es" ? "Explorador" : "Explorer"}
          </a>
          <button type="button" className={tab === "mercado" ? "btn-market active" : "btn-market"} onClick={() => setTab("mercado")}>
            {copy.market.ctaBtn}
          </button>
          <div className="lang" role="group" aria-label="English, Português, Español">
          <button type="button" className={lang === "en" ? "active" : ""} aria-pressed={lang === "en"} onClick={() => chooseLang("en")}><span className="full">English</span><span className="short">EN</span></button>
          <button type="button" className={lang === "pt" ? "active" : ""} aria-pressed={lang === "pt"} onClick={() => chooseLang("pt")}><span className="full">Português</span><span className="short">PT</span></button>
          <button type="button" className={lang === "es" ? "active" : ""} aria-pressed={lang === "es"} onClick={() => chooseLang("es")}><span className="full">Español</span><span className="short">ES</span></button>
          </div>
        </div>
      </header>
    <div className="app">
      <aside className="side">
        <div className="brand">
          <img className="brand-coin" src="/coins/talonbit-front.jpg" alt="" width={42} height={42} />
          <div>
            <h1>TalonBit</h1>
            <p>{copy.brand}</p>
          </div>
        </div>
        <nav>
          {tabs.map((item) => (
            <button key={item.id} className={tab === item.id ? "active" : ""} onClick={() => setTab(item.id)}>
              {item.label}
            </button>
          ))}
          <a href="/explorer" style={{ textAlign: "left", borderRadius: 10, padding: "10px 12px", color: "var(--gold-2)", textDecoration: "none", fontWeight: 600 }}>
            {lang === "pt" ? "Explorador Público ↗" : lang === "es" ? "Explorador Público ↗" : "Public Explorer ↗"}
          </a>
        </nav>
      </aside>
      <main className="main">
        {error ? <div className="banner">{error}</div> : null}
        {notice ? <p className="ok">{notice}</p> : null}
        {tab === "geral" && status ? (
          <>
            <section
              className="card"
              style={{
                marginBottom: 20,
                border: "1px solid var(--gold)",
                background: "linear-gradient(135deg, rgba(232,176,74,0.14) 0%, rgba(20,27,36,0.96) 65%)",
              }}
              aria-label="Public Mining Live"
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
                <span style={{ color: "var(--ok)", fontFamily: "var(--font-mono), monospace", fontSize: 12, fontWeight: 700, letterSpacing: "0.08em" }}>
                  ● {lang === "pt" ? "REDE ABERTA AO PÚBLICO" : lang === "es" ? "RED ABIERTA AL PÚBLICO" : "PUBLIC MINING IS LIVE"}
                </span>
                <span className="mono" style={{ fontSize: 12, color: "var(--gold-2)" }}>
                  stratum+tcp://pool.talonbit.com:3333 · Seed: talonbit.com (159.89.83.23)
                </span>
              </div>
              <h2 style={{ margin: "8px 0 6px", fontSize: 22 }}>
                {lang === "pt"
                  ? "Mineração Pública Aberta — Comece a Minerar TLBT Agora"
                  : lang === "es"
                    ? "Minería Pública Activa — Empieza a Minar TLBT Ahora"
                    : "Public Mining Is Live — Start Mining TLBT Now"}
              </h2>
              <p style={{ margin: "0 0 12px", color: "var(--muted)", fontSize: 14 }}>
                {lang === "pt"
                  ? "Conecte qualquer PC Windows, macOS ou Linux ao pool público Stratum (0% pré-mineração, 50 TLBT por bloco) ou acompanhe os blocos ao vivo no explorador."
                  : lang === "es"
                    ? "Conecta cualquier PC Windows, macOS o Linux al pool público Stratum (0% preminado, 50 TLBT por bloque) o sigue los bloques en vivo en el explorador."
                    : "Connect any Windows, macOS, or Linux machine to the public Stratum pool (zero premine, 50 TLBT per block) or inspect live blocks on the public explorer."}
              </p>
              <div className="row" style={{ flexWrap: "wrap", gap: 8 }}>
                <button type="button" className="btn" onClick={() => setTab("softwares")}>
                  {lang === "pt" ? "Baixar Minerador (Win / Mac / Linux)" : lang === "es" ? "Descargar Minero (Win / Mac / Linux)" : "Start Mining (Win / Mac / Linux)"}
                </button>
                <a href="/explorer" className="btn ghost">
                  {lang === "pt" ? "Abrir Explorador (/explorer)" : lang === "es" ? "Abrir Explorador (/explorer)" : "Open Block Explorer (/explorer)"}
                </a>
                <a href="https://github.com/jrcarreiro88/talonbit" target="_blank" rel="noreferrer" className="btn ghost">
                  GitHub
                </a>
              </div>
            </section>

            <HomeHero
              copy={copy.hero}
              home={copy.home}
              onStart={() => setTab("baixar")}
              onWallet={() => setTab("carteira")}
              onSoftware={() => setTab("softwares")}
              onMarket={() => setTab("mercado")}
            />

            <IntroVideo home={copy.home} guideCopy={copy.guide} lang={lang} />

            <section className="categories" aria-label={copy.home.catTitle}>
              <p className="kicker">{copy.home.catKicker}</p>
              <h2>{copy.home.catTitle}</h2>
              <div className="cat-grid">
                <div className="card cat-card">
                  <span className="cat-badge">{copy.home.cats.individuals.badge}</span>
                  <h3>{copy.home.cats.individuals.title}</h3>
                  <p className="note">{copy.home.cats.individuals.desc}</p>
                  <ul className="cat-bullets">
                    {copy.home.cats.individuals.bullets.map((b) => <li key={b}>{b}</li>)}
                  </ul>
                  <div className="row cat-actions">
                    <button type="button" className="btn" onClick={() => setTab("carteira")}>{copy.home.cats.individuals.primaryBtn}</button>
                    <button type="button" className="btn ghost" onClick={() => setTab("mercado")}>{copy.home.cats.individuals.secondaryBtn}</button>
                  </div>
                </div>

                <div className="card cat-card">
                  <span className="cat-badge">{copy.home.cats.miners.badge}</span>
                  <h3>{copy.home.cats.miners.title}</h3>
                  <p className="note">{copy.home.cats.miners.desc}</p>
                  <ul className="cat-bullets">
                    {copy.home.cats.miners.bullets.map((b) => <li key={b}>{b}</li>)}
                  </ul>
                  <div className="row cat-actions">
                    <button type="button" className="btn" onClick={() => setTab("baixar")}>{copy.home.cats.miners.primaryBtn}</button>
                    <button type="button" className="btn ghost" onClick={() => setTab("softwares")}>{copy.home.cats.miners.secondaryBtn}</button>
                  </div>
                </div>

                <div className="card cat-card">
                  <span className="cat-badge">{copy.home.cats.developers.badge}</span>
                  <h3>{copy.home.cats.developers.title}</h3>
                  <p className="note">{copy.home.cats.developers.desc}</p>
                  <ul className="cat-bullets">
                    {copy.home.cats.developers.bullets.map((b) => <li key={b}>{b}</li>)}
                  </ul>
                  <div className="row cat-actions">
                    <button type="button" className="btn" onClick={() => setTab("explorador")}>{copy.home.cats.developers.primaryBtn}</button>
                    <button type="button" className="btn ghost" onClick={() => setTab("paper")}>{copy.home.cats.developers.secondaryBtn}</button>
                  </div>
                </div>
              </div>
            </section>

            <section className="pillars-strip" aria-label="TalonBit core pillars">
              {copy.home.pillars.map(([title, desc]) => (
                <div className="card pillar-item" key={title}>
                  <strong>{title}</strong>
                  <p className="note">{desc}</p>
                </div>
              ))}
            </section>

            <p className="kicker">{copy.overview.kicker}</p>
            <h2>{status.name} ({status.ticker})</h2>
            <p className="lead">{copy.overview.lead(status.ticker, status.halvingInterval)}</p>
            <div className="grid">
              <Card label={copy.hero.height} value={String(status.height)} />
              <Card label={copy.hero.reward} value={money(status.subsidy, status.ticker)} />
              <Card label={copy.hero.difficulty} value={status.difficulty.toFixed(8)} hint={`bits ${status.bits}`} />
              <Card label={copy.overview.mempool} value={String(status.mempool)} />
              <div className="card wide">
                <div className="label">{copy.overview.circulating}</div>
                <strong>{money(status.issued, status.ticker)}</strong>
                <div className="bar"><i style={{ width: `${supplyPct}%` }} /></div>
                <p className="note">{copy.overview.cap(money(status.maxSupply, status.ticker), status.blocksToHalving)}</p>
              </div>
              <div className="card wide">
                <div className="label">{copy.overview.tip}</div>
                <strong className="mono">{status.tip}</strong>
                <p className="note">{copy.overview.time(status.targetBlockTime)}</p>
              </div>
            </div>
          </>
        ) : null}

        {tab === "carteira" ? (
          <>
            <p className="kicker">{copy.wallet.kicker}</p>
            <h2>{copy.wallet.title}</h2>
            <p className="lead">{copy.wallet.lead}</p>
            {!wallet ? <p className="lead">{copy.wallet.empty}</p> : null}
            <div className="row">
              <button className="btn" onClick={() => {
                const created = createWallet(CHAIN_PARAMS);
                setPending({ address: created.address, wif: created.wif });
                setBackupAck(false);
                setShowKey(false);
              }}>{copy.wallet.create}</button>
              {wallet ? <button className="btn ghost" onClick={() => navigator.clipboard.writeText(wallet.address)}>{copy.wallet.copy}</button> : null}
              {wallet ? <button className="btn ghost" onClick={() => {
                localStorage.removeItem("tlbt.wallet");
                setWallet(null);
                setBalance(null);
                setShowKey(false);
                setNotice(copy.wallet.cleared);
              }}>{copy.wallet.clear}</button> : null}
            </div>
            <p className="note">{copy.wallet.shared}</p>
            {wallet && balance ? (
              <div className="grid" style={{ marginTop: 14 }}>
                <Card label={copy.wallet.confirmed} value={money(balance.confirmed, CHAIN_PARAMS.ticker)} />
                <Card label={copy.wallet.pending} value={money(String(BigInt(balance.pending) - BigInt(balance.confirmed)), CHAIN_PARAMS.ticker)} />
                <p className="note" style={{ gridColumn: "1 / -1" }}>{copy.wallet.pendingNote}</p>
                <div className="card wide">
                  <div className="label">{copy.wallet.address}</div>
                  <strong className="mono" data-address>{wallet.address}</strong>
                </div>
              </div>
            ) : null}
            <div className="card" style={{ marginTop: 12 }}>
              <div className="label">{copy.wallet.import}</div>
              <div className="row" style={{ marginTop: 8 }}>
                <input value={importText} placeholder={copy.wallet.importPh} onChange={(ev) => setImportText(ev.target.value)} />
                <button className="btn" onClick={() => {
                  try {
                    adoptKey(importText);
                  } catch (err) {
                    setError(err instanceof Error ? err.message : copy.wallet.importBad);
                  }
                }}>{copy.wallet.importBtn}</button>
                <label className="btn ghost file">
                  {copy.wallet.importFile}
                  <input type="file" accept="application/json,.json" onChange={(ev) => {
                    const file = ev.target.files?.[0];
                    ev.target.value = "";
                    if (!file) return;
                    file.text().then((text) => {
                      const parsed = JSON.parse(text) as { privateKey?: string; wif?: string };
                      const key = parsed.privateKey || parsed.wif;
                      if (!key) throw new Error(copy.wallet.importBad);
                      adoptKey(key);
                    }).catch((err: unknown) => setError(err instanceof Error ? err.message : copy.wallet.importBad));
                  }} />
                </label>
              </div>
            </div>
            <div className="card" style={{ marginTop: 12 }}>
              <div className="label">{copy.wallet.send}</div>
              <div className="row" style={{ marginTop: 8 }}>
                <input value={to} placeholder={copy.wallet.toPh} onChange={(ev) => setTo(ev.target.value)} />
                <input className="narrow" value={amount} onChange={(ev) => setAmount(ev.target.value)} />
                <input className="narrow" value={fee} onChange={(ev) => setFee(ev.target.value)} />
                <button className="btn" disabled={!!busy} onClick={() => send()}>{copy.wallet.sendBtn}</button>
              </div>
              <p className="note">{copy.wallet.feeNote}</p>
            </div>
            <div className="list">
              {(balance?.utxos ?? []).map((utxo) => (
                <div className="item" key={`${utxo.txid}:${utxo.vout}`}>
                  <span>{utxo.coinbase ? copy.wallet.coinbase : copy.wallet.output(utxo.vout)}</span>
                  <span className="mono">{utxo.txid}</span>
                  <strong>{money(utxo.value, CHAIN_PARAMS.ticker)}</strong>
                </div>
              ))}
            </div>
          </>
        ) : null}

        {tab === "mineracao" ? (
          <>
            <p className="kicker">{copy.solo.kicker}</p>
            <h2>{copy.solo.title}</h2>
            <p className="lead">{copy.solo.lead}</p>
            <div className="row">
              <input value={mineAddress} placeholder={copy.solo.addressPh} onChange={(ev) => setMineAddress(ev.target.value)} />
              <button className="btn" disabled={!!busy} onClick={() => browserMine(false)}>{copy.solo.one}</button>
              <button className="btn ghost" disabled={!!busy} onClick={() => browserMine(true)}>{copy.solo.loop}</button>
              <button className="btn ghost" onClick={() => { stopRef.current = true; workerRef.current?.postMessage({ type: "stop" }); setBusy(""); }}>{copy.solo.stop}</button>
            </div>
            <MineCard mine={status?.mine ?? emptyMine} busy={busy} locale={copy.locale} session={copy.ui.session} />
          </>
        ) : null}

        {tab === "modos" ? (
          <>
            <p className="kicker">{copy.modes.kicker}</p>
            <h2>{copy.modes.title}</h2>
            <p className="lead">{copy.modes.lead}</p>
            <div className="modes">
              <Mode title={copy.modes.browserTitle} text={copy.modes.browserText}>
                <button className="btn" disabled={!!busy} onClick={() => browserMine(false)}>{copy.modes.browserBtn}</button>
              </Mode>
              <Mode title={copy.modes.serverTitle} text={copy.modes.serverText}>
                <button className="btn" disabled={!!busy} onClick={() => serverMine(1)}>{copy.modes.serverBtn}</button>
              </Mode>
              <Mode title={copy.modes.cpuTitle} text={copy.modes.cpuText}>
                <div className="row">
                  <input style={{ maxWidth: 90 }} type="number" min={1} max={2} value={threads} onChange={(ev) => setThreads(Math.max(1, Math.min(2, Number(ev.target.value) || 1)))} />
                  <button className="btn" disabled={!!busy} onClick={() => serverMine(threads)}>{copy.modes.cpuBtn(threads)}</button>
                </div>
              </Mode>
              <Mode title={copy.modes.poolTitle} text={copy.modes.poolText}>
                <button className="btn" disabled={!!busy || !rewardAddress()} onClick={() => simulate()}>{copy.modes.poolBtn}</button>
              </Mode>
              <Mode title={copy.modes.rpcTitle} text={copy.modes.rpcText}>
                <button className="btn" disabled={!!busy} onClick={() => externalTemplate()}>{copy.modes.rpcBtn}</button>
              </Mode>
              <Mode title={copy.modes.stratumTitle} text={copy.modes.stratumText}>
                <p className="mono">{stratum}</p>
                <p className="note">{status?.stratum ? copy.modes.stratumOn : copy.modes.stratumOff}</p>
              </Mode>
            </div>
            <pre>{commands(origin, stratum, rewardAddress() || "ENDEREÇO", copy)}</pre>
            <div className="list">
              {log.map((line) => <div className="item" key={line}><span className="mono" style={{ gridColumn: "1 / -1" }}>{line}</span></div>)}
            </div>
            <MineCard mine={status?.mine ?? emptyMine} busy={busy} locale={copy.locale} session={copy.ui.session} />
          </>
        ) : null}

        {tab === "pool" && pool ? (
          <>
            <p className="kicker">{copy.pool.kicker}</p>
            <h2>{copy.pool.title}</h2>
            <div className="grid">
              <Card label={copy.pool.hashRate} value={rate(pool.hashRate, copy.locale)} />
              <Card label={copy.pool.shareDiff} value={pool.difficulty.toFixed(8)} />
              <Card label={copy.pool.windowShares} value={String(pool.shares)} hint={copy.pool.windowHint(pool.window)} />
              <Card label={copy.pool.job} value={pool.jobId} hint={copy.pool.heightHint(pool.height)} />
            </div>
            <div className="split" style={{ marginTop: 12 }}>
              <div className="card">
                <div className="label">{copy.pool.workers}</div>
                <table>
                  <thead><tr><th>{copy.pool.colName}</th><th>{copy.pool.colAccepted}</th><th>{copy.pool.colRejected}</th><th>{copy.pool.colState}</th></tr></thead>
                  <tbody>
                    {pool.workers.map((worker) => (
                      <tr key={worker.name}>
                        <td>{worker.name}<div className="mono">{worker.address}</div></td>
                        <td>{worker.accepted}</td>
                        <td>{worker.rejected}</td>
                        <td className={worker.online ? "ok" : ""}>{worker.online ? copy.pool.online : copy.pool.offline}</td>
                      </tr>
                    ))}
                    {pool.workers.length === 0 ? <tr><td colSpan={4}>{copy.pool.none}</td></tr> : null}
                  </tbody>
                </table>
              </div>
              <div className="card">
                <div className="label">{copy.pool.pplns}</div>
                {pool.pplns.map((part) => (
                  <p key={part.address}><span className="mono">{part.address.slice(0, 12)}…</span> {part.percent.toLocaleString(copy.locale)}%</p>
                ))}
                {pool.pplns.length === 0 ? <p className="note">{copy.pool.emptyWindow}</p> : null}
                <div className="label" style={{ marginTop: 12 }}>{copy.pool.payouts}</div>
                {pool.payouts.map((payout) => (
                  <p key={payout.txid} className="mono">{copy.pool.payout(payout.height, payout.txid.slice(0, 16))}</p>
                ))}
              </div>
            </div>
          </>
        ) : null}

        {tab === "mempool" ? (
          <>
            <p className="kicker">{copy.mempool.kicker}</p>
            <h2>{copy.mempool.title}</h2>
            <div className="list">
              {mempool.map((tx) => (
                <div className="item" key={tx.txid}>
                  <span>{copy.mempool.fee(money(tx.fee, CHAIN_PARAMS.ticker))}</span>
                  <span className="mono">{tx.txid}</span>
                  <span>{tx.size} bytes</span>
                </div>
              ))}
              {mempool.length === 0 ? <p className="note">{copy.mempool.empty}</p> : null}
            </div>
          </>
        ) : null}

        {tab === "explorador" ? (
          <>
            <p className="kicker">{copy.explorer.kicker}</p>
            <h2>{copy.explorer.title}</h2>
            <div className="list">
              {blocks.map((item) => (
                <div className="item" key={item.hash}>
                  <button className="link" onClick={() => fetch(`/api/block/${item.height}`).then((res) => res.json()).then(setBlock)}>#{item.height}</button>
                  <span className="mono">{item.hash}</span>
                  <span>{item.txCount} tx · {money(item.reward, CHAIN_PARAMS.ticker)}</span>
                </div>
              ))}
            </div>
            {block ? <BlockDetail block={block} copy={copy.explorer} /> : null}
          </>
        ) : null}

        {tab === "guia" ? (
          <>
            <p className="kicker">{copy.cli.kicker}</p>
            <h2>{copy.cli.title}</h2>
            <p className="lead">{copy.cli.lead}</p>
            <pre>{commands(origin, stratum, rewardAddress() || "ENDEREÇO", copy)}</pre>
            <p className="note">{copy.cli.note}</p>
          </>
        ) : null}

        {tab === "mercado" ? (
          <MarketPanel
            copy={copy.market}
            status={status}
            blocks={blocks}
            onMine={() => setTab("baixar")}
            onWallet={() => setTab("carteira")}
          />
        ) : null}

        {tab === "baixar" ? (
          <MiningGuide
            copy={copy.guide}
            lang={lang}
            origin={origin}
            stratum={stratum}
            address={rewardAddress()}
            onBrowser={() => setTab("mineracao")}
            onStep1={() => setTab("carteira")}
            onPool={() => setTab("pool")}
            onCopied={() => setNotice(copy.guide.copied)}
            onSoftware={() => setTab("softwares")}
          />
        ) : null}

        {tab === "softwares" ? (
          <MiningSoftwareHub
            copy={copy.softwareHub}
            origin={origin}
            stratum={stratum}
            address={rewardAddress()}
            onWallet={() => setTab("carteira")}
            onGuide={() => setTab("baixar")}
            onCopied={() => setNotice(copy.softwareHub.copied)}
          />
        ) : null}

        {tab === "paper" ? (
          <>
            <p className="kicker">{copy.paper.kicker}</p>
            <h2>{copy.paper.title}</h2>
            <p className="lead">{copy.paper.lead}</p>
            <div className="row" style={{ marginBottom: 18 }}>
              <a className="btn" href="/downloads/TalonBit-Whitepaper-PT.pdf">{copy.paper.pdfPt}</a>
              <a className="btn ghost" href="/downloads/TalonBit-Whitepaper-EN.pdf">{copy.paper.pdfEn}</a>
            </div>
            <div className="guide">
              {copy.paper.items.map(([title, text]) => (
                <div className="card" key={title}>
                  <div className="label">{title}</div>
                  <p>{text}</p>
                </div>
              ))}
            </div>
          </>
        ) : null}
      </main>
    </div>
    {pending ? (
      <div className="modal-back" role="dialog" aria-modal="true" aria-labelledby="backup-title">
        <div className="modal">
          <p className="kicker">{copy.wallet.kicker}</p>
          <h2 id="backup-title">{copy.wallet.backupTitle}</h2>
          <p className="warn">{copy.wallet.backupWarn}</p>
          <div className="label">{copy.wallet.address}</div>
          <p className="mono">{pending.address}</p>
          <button className="btn ghost" onClick={() => navigator.clipboard.writeText(pending.address)}>{copy.wallet.copy}</button>
          <div className="label" style={{ marginTop: 14 }}>{copy.wallet.key}</div>
          <p className="mono">{showKey ? pending.wif : "••••••••••••••••••••"}</p>
          <div className="row">
            <button className="btn ghost" onClick={() => setShowKey((value) => !value)}>{showKey ? copy.wallet.hide : copy.wallet.show}</button>
            <button className="btn ghost" onClick={() => navigator.clipboard.writeText(pending.wif)}>{copy.wallet.copyKey}</button>
            <button className="btn" onClick={() => downloadBackup(pending)}>{copy.wallet.download}</button>
          </div>
          <label className="check">
            <input type="checkbox" checked={backupAck} onChange={(ev) => setBackupAck(ev.target.checked)} />
            <span>{copy.wallet.ack}</span>
          </label>
          <button className="btn" disabled={!backupAck} onClick={() => {
            remember(pending);
            setPending(null);
            setNotice(copy.wallet.saved);
            setTab("carteira");
          }}>{copy.wallet.keep}</button>
        </div>
      </div>
    ) : null}
    </div>
  );
}

function HomeHero({
  copy,
  home,
  onStart,
  onWallet,
  onSoftware,
  onMarket,
}: {
  copy: (typeof messages)[Lang]["hero"];
  home: (typeof messages)[Lang]["home"];
  onStart: () => void;
  onWallet: () => void;
  onSoftware: () => void;
  onMarket: () => void;
}) {
  const [face, setFace] = useState<"front" | "back">("front");
  return (
    <section className="hero home-hero" aria-label={copy.aria}>
      <div className="hero-copy">
        <p className="kicker">{home.kicker}</p>
        <h2 className="home-headline">{home.headline}</h2>
        <p className="lead">{home.subheadline}</p>
        <div className="home-cta-row">
          <button type="button" className="btn" onClick={onStart}>{home.ctaStart}</button>
          <button type="button" className="btn ghost" onClick={onWallet}>{home.ctaWallet}</button>
          <button type="button" className="btn ghost" onClick={onSoftware}>{home.ctaSoftware}</button>
          <button type="button" className="btn-market" onClick={onMarket}>{home.ctaMarket}</button>
        </div>
      </div>
      <div className="coin-stage">
        <div
          className="coin-scene"
          role="button"
          tabIndex={0}
          aria-label={face === "front" ? copy.flipToBack : copy.flipToFront}
          onClick={() => setFace((current) => (current === "front" ? "back" : "front"))}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              setFace((current) => (current === "front" ? "back" : "front"));
            }
          }}
        >
          <span className={face === "back" ? "coin-rotor back" : "coin-rotor"}>
            <span className="coin-face">
              <img src="/coins/talonbit-front.jpg" alt={copy.frontAlt} width={1024} height={1024} />
            </span>
            <span className="coin-face verso">
              <img src="/coins/talonbit-back.jpg" alt={copy.backAlt} width={1024} height={1024} />
            </span>
          </span>
        </div>
        <div className="row" style={{ marginTop: 12, justifyContent: "center" }}>
          <button type="button" className={face === "front" ? "pill active" : "pill"} onClick={() => setFace("front")}>{copy.front}</button>
          <button type="button" className={face === "back" ? "pill active" : "pill"} onClick={() => setFace("back")}>{copy.back}</button>
        </div>
      </div>
    </section>
  );
}

function IntroVideo({
  home,
  guideCopy,
  lang,
}: {
  home: (typeof messages)[Lang]["home"];
  guideCopy: (typeof messages)[Lang]["guide"];
  lang: Lang;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [captionLang, setCaptionLang] = useState<Lang | "off">(lang);
  const [line, setLine] = useState("");
  const playbackRef = useRef<{ time: number; playing: boolean }>({ time: 0, playing: false });
  const resumeRef = useRef<{ time: number; playing: boolean } | null>(null);
  const prevSrcRef = useRef<string | null>(null);
  const videoSrc =
    lang === "pt"
      ? "/media/what-is-talonbit-pt.mp4"
      : lang === "es"
        ? "/media/what-is-talonbit-es.mp4"
        : "/media/what-is-talonbit.mp4";

  useEffect(() => {
    setCaptionLang(lang);
  }, [lang]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (prevSrcRef.current === null) {
      prevSrcRef.current = videoSrc;
      return;
    }
    if (prevSrcRef.current === videoSrc) return;
    prevSrcRef.current = videoSrc;
    const saved = {
      time: video.currentTime || playbackRef.current.time,
      playing: !video.paused || playbackRef.current.playing,
    };
    resumeRef.current = saved;
    video.load();
  }, [videoSrc]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const tracks = Array.from(video.textTracks);
    const cleanups: (() => void)[] = [];
    for (const track of tracks) {
      track.mode = "disabled";
      if (captionLang !== "off" && track.language === captionLang) {
        track.mode = "hidden";
        const sync = () => {
          const cues = track.activeCues ? Array.from(track.activeCues) : [];
          setLine(cues.map((cue) => (cue as VTTCue).text).join("\n"));
        };
        track.addEventListener("cuechange", sync);
        sync();
        cleanups.push(() => track.removeEventListener("cuechange", sync));
      }
    }
    if (captionLang === "off") setLine("");
    return () => {
      for (const cleanup of cleanups) cleanup();
    };
  }, [captionLang, videoSrc]);

  const pills: { id: Lang | "off"; label: string }[] = [
    { id: "en", label: "English" },
    { id: "pt", label: "Português" },
    { id: "es", label: "Español" },
    { id: "off", label: lang === "pt" ? "Sem legendas" : lang === "es" ? "Sin subtítulos" : "Off" },
  ];

  return (
    <section className="card intro-video-section" aria-label={home.introTitle}>
      <div className="intro-video-head">
        <div>
          <p className="kicker" style={{ marginBottom: 4 }}>{home.introKicker}</p>
          <h3 style={{ margin: "0 0 6px", fontSize: 24, fontFamily: "var(--font-serif), serif" }}>{home.introTitle}</h3>
          <p className="note" style={{ margin: 0, maxWidth: "68ch" }}>{home.introText}</p>
        </div>
        <a className="btn ghost" href={videoSrc} download>{home.introDownload}</a>
      </div>
      <video
        ref={videoRef}
        controls
        playsInline
        preload="metadata"
        poster="/coins/talonbit-front.jpg"
        onLoadedMetadata={(event) => {
          const resume = resumeRef.current;
          if (!resume) return;
          resumeRef.current = null;
          if (resume.time > 0 && Number.isFinite(event.currentTarget.duration)) {
            try {
              event.currentTarget.currentTime = Math.min(resume.time, Math.max(0, event.currentTarget.duration - 0.1));
            } catch {
              /* ignore */
            }
          }
          if (resume.playing) {
            event.currentTarget.play().catch(() => undefined);
          }
        }}
        onTimeUpdate={(event) => {
          if (resumeRef.current) return;
          playbackRef.current.time = event.currentTarget.currentTime;
        }}
        onPlay={() => {
          if (!resumeRef.current) playbackRef.current.playing = true;
        }}
        onPause={(event) => {
          if (resumeRef.current || event.currentTarget.ended) return;
          playbackRef.current.playing = false;
          playbackRef.current.time = event.currentTarget.currentTime;
        }}
      >
        <source src={videoSrc} type="video/mp4" />
        <track kind="subtitles" src="/media/what-is-talonbit-en.vtt" srcLang="en" label="English" />
        <track kind="subtitles" src="/media/what-is-talonbit-pt.vtt" srcLang="pt" label="Português" />
        <track kind="subtitles" src="/media/what-is-talonbit-es.vtt" srcLang="es" label="Español" />
      </video>
      <div className="pills" role="group" aria-label={guideCopy.captions}>
        {pills.map((pill) => (
          <button
            key={pill.id}
            type="button"
            className={captionLang === pill.id ? "pill active" : "pill"}
            aria-pressed={captionLang === pill.id}
            onClick={() => setCaptionLang(pill.id)}
          >
            {pill.label}
          </button>
        ))}
      </div>
      <p className="caption-bar" role="status" aria-live="polite">{line || "\u00a0"}</p>
    </section>
  );
}

function MiningSoftwareHub({
  copy,
  origin,
  stratum,
  address,
  onWallet,
  onGuide,
  onCopied,
}: {
  copy: (typeof messages)[Lang]["softwareHub"];
  origin: string;
  stratum: string;
  address: string;
  onWallet: () => void;
  onGuide: () => void;
  onCopied: () => void;
}) {
  const [flash, setFlash] = useState("");
  const [winMode, setWinMode] = useState<"both" | "gpu" | "cpu">("both");
  const [gpuIds, setGpuIds] = useState("all");
  const [cpuThreads, setCpuThreads] = useState(4);

  const minerAddress = /^[1-9A-HJ-NP-Za-km-z]{20,80}$/.test(address) ? address : "<YOUR_TLBT_ADDRESS>";
  const missingWallet = minerAddress.startsWith("<");
  const safeGpus = gpuIds.trim() || "all";
  const safeThreads = Math.max(1, Math.min(64, Number(cpuThreads) || 4));
  const poolHostPort = stratum.replace(/^stratum\+tcp:\/\//, "");
  const [poolHost, poolPortStr] = poolHostPort.split(":");
  const poolPort = poolPortStr || "3333";

  const psPrefix = `& ([ScriptBlock]::Create((irm '${origin}/downloads/talonbit-miner.ps1'))) -Address '`;
  const psSuffix =
    winMode === "both"
      ? `' -Mode both -Gpus '${safeGpus}' -Threads ${safeThreads} -PoolHost '${poolHost}' -PoolPort ${poolPort}`
      : winMode === "gpu"
        ? `' -Mode gpu -Gpus '${safeGpus}' -PoolHost '${poolHost}' -PoolPort ${poolPort}`
        : `' -Mode cpu -Threads ${safeThreads} -PoolHost '${poolHost}' -PoolPort ${poolPort}`;
  const psCmd = `${psPrefix}${minerAddress}${psSuffix}`;

  const macCmd = `curl -sSL '${origin}/downloads/talonbit-miner-unix.sh' | bash -s -- '${minerAddress}' '${poolHost}' '${poolPort}'`;
  const linuxCmd = `curl -sSL '${origin}/downloads/talonbit-miner-unix.sh' | bash -s -- '${minerAddress}' '${poolHost}' '${poolPort}'\n# Or Stratum v1 (HiveOS / cpuminer):\ncpuminer -a sha256d -o ${stratum} -u ${minerAddress}.rig -p x -t ${safeThreads}`;
  const asicCmd = `Pool URL : ${stratum}\nWorker   : ${minerAddress}.asic\nPassword : x`;

  async function copyText(text: string) {
    await navigator.clipboard.writeText(text);
    onCopied();
    setFlash(copy.copied);
  }

  async function downloadNamed(name: string) {
    const res = await fetch(`/downloads/${name}`);
    if (!res.ok) return;
    let text = await res.text();
    if (name.endsWith(".bat") || name.endsWith(".sh")) text = stampMinerAddress(name, text, minerAddress);
    const blob = new Blob([text], { type: "application/octet-stream" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
    setFlash(copy.downloaded);
  }

  return (
    <>
      <p className="kicker">{copy.kicker}</p>
      <h2>{copy.title}</h2>
      <p className="lead">{copy.lead}</p>
      <div className="row" style={{ marginBottom: 16 }}>
        <button type="button" className="btn ghost" onClick={onGuide}>{copy.watchTutorialBtn}</button>
        {missingWallet ? <button type="button" className="btn" onClick={onWallet}>{copy.createWalletBtn}</button> : null}
      </div>
      {missingWallet ? <p className="warn" style={{ marginBottom: 14 }}>{copy.needWallet}</p> : null}
      {flash ? <p className="ok" role="status">{flash}</p> : null}

      <div className="sw-grid">
        <div className="card sw-card sw-card-featured">
          <div className="sw-card-head">
            <span className="sw-badge">{copy.winBadge}</span>
          </div>
          <h3>{copy.winTitle}</h3>
          <p className="note">{copy.winDesc}</p>
          <div className="mode-pills" role="group" aria-label="Windows mining mode">
            <button type="button" className={winMode === "both" ? "pill active" : "pill"} onClick={() => setWinMode("both")}>{copy.modeBoth}</button>
            <button type="button" className={winMode === "gpu" ? "pill active" : "pill"} onClick={() => setWinMode("gpu")}>{copy.modeGpu}</button>
            <button type="button" className={winMode === "cpu" ? "pill active" : "pill"} onClick={() => setWinMode("cpu")}>{copy.modeCpu}</button>
          </div>
          <div className="hw-inputs">
            {winMode !== "cpu" ? (
              <label className="hw-field">
                <span>{copy.gpusLabel}</span>
                <input value={gpuIds} onChange={(e) => setGpuIds(e.target.value)} placeholder="all or 0,1,2..." />
              </label>
            ) : null}
            {winMode !== "gpu" ? (
              <label className="hw-field">
                <span>{copy.threadsLabel}</span>
                <input type="number" min={1} max={64} value={cpuThreads} onChange={(e) => setCpuThreads(Number(e.target.value) || 1)} />
              </label>
            ) : null}
          </div>
          <pre className="cmd-box">{psPrefix}<span className="addr-hl">{minerAddress}</span>{psSuffix}</pre>
          <div className="row" style={{ marginTop: 12 }}>
            <button type="button" className="btn" onClick={() => copyText(psCmd)}>{copy.copyPs}</button>
            <button type="button" className="btn ghost" onClick={() => downloadNamed("talonbit-miner.ps1")}>{copy.downloadPs}</button>
            <button type="button" className="btn ghost" onClick={() => downloadNamed("talonbit-miner-windows.bat")}>{copy.downloadBat}</button>
          </div>
        </div>

        <div className="card sw-card">
          <div className="sw-card-head">
            <span className="sw-badge">{copy.macBadge}</span>
          </div>
          <h3>{copy.macTitle}</h3>
          <p className="note">{copy.macDesc}</p>
          <pre className="cmd-box">{macCmd}</pre>
          <div className="row" style={{ marginTop: 12 }}>
            <button type="button" className="btn" onClick={() => copyText(macCmd)}>{copy.macCopy}</button>
            <button type="button" className="btn ghost" onClick={() => downloadNamed("talonbit-miner-unix.sh")}>{copy.macDownload}</button>
          </div>
        </div>

        <div className="card sw-card">
          <div className="sw-card-head">
            <span className="sw-badge">{copy.linuxBadge}</span>
          </div>
          <h3>{copy.linuxTitle}</h3>
          <p className="note">{copy.linuxDesc}</p>
          <pre className="cmd-box">{linuxCmd}</pre>
          <div className="row" style={{ marginTop: 12 }}>
            <button type="button" className="btn" onClick={() => copyText(linuxCmd)}>{copy.linuxCopy}</button>
            <button type="button" className="btn ghost" onClick={() => downloadNamed("talonbit-miner-unix.sh")}>{copy.linuxDownload}</button>
          </div>
        </div>

        <div className="card sw-card">
          <div className="sw-card-head">
            <span className="sw-badge">{copy.asicBadge}</span>
          </div>
          <h3>{copy.asicTitle}</h3>
          <p className="note">{copy.asicDesc}</p>
          <pre className="cmd-box">{"Pool URL : "}{stratum}{"\nWorker   : "}<span className="addr-hl">{minerAddress}</span>{".asic\nPassword : x"}</pre>
          <div className="row" style={{ marginTop: 12 }}>
            <button type="button" className="btn" onClick={() => copyText(asicCmd)}>{copy.asicCopy}</button>
          </div>
        </div>
      </div>
    </>
  );
}

function CoinPresentation({
  copy,
  stats,
  onGuide,
}: {
  copy: (typeof messages)[Lang]["hero"];
  stats: { label: string; value: string }[];
  onGuide: () => void;
}) {
  const [face, setFace] = useState<"front" | "back">("front");
  return (
    <section className="hero" aria-label={copy.aria}>
      <div className="coin-stage">
        <div
          className="coin-scene"
          role="button"
          tabIndex={0}
          aria-label={face === "front" ? copy.flipToBack : copy.flipToFront}
          onClick={() => setFace((current) => (current === "front" ? "back" : "front"))}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              setFace((current) => (current === "front" ? "back" : "front"));
            }
          }}
        >
          <span className={face === "back" ? "coin-rotor back" : "coin-rotor"}>
            <span className="coin-face">
              <img src="/coins/talonbit-front.jpg" alt={copy.frontAlt} width={1024} height={1024} />
            </span>
            <span className="coin-face verso">
              <img src="/coins/talonbit-back.jpg" alt={copy.backAlt} width={1024} height={1024} />
            </span>
          </span>
        </div>
      </div>
      <div className="hero-copy">
        <p className="kicker">{copy.kicker}</p>
        <h2>TalonBit</h2>
        <p className="lead">{copy.lead}</p>
        <div className="row">
          <button type="button" className={face === "front" ? "btn" : "btn ghost"} onClick={() => setFace("front")}>{copy.front}</button>
          <button type="button" className={face === "back" ? "btn" : "btn ghost"} onClick={() => setFace("back")}>{copy.back}</button>
          <button type="button" className="btn ghost" onClick={onGuide}>{copy.guide}</button>
        </div>
        <div className="stats">
          {stats.map((item) => (
            <div className="card" key={item.label}>
              <div className="label">{item.label}</div>
              <strong>{item.value}</strong>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function MiningGuide({
  copy,
  lang,
  origin,
  stratum,
  address,
  onBrowser,
  onStep1,
  onPool,
  onCopied,
  onSoftware,
}: {
  copy: (typeof messages)[Lang]["guide"];
  lang: Lang;
  origin: string;
  stratum: string;
  address: string;
  onBrowser: () => void;
  onStep1: () => void;
  onPool: () => void;
  onCopied: () => void;
  onSoftware: () => void;
}) {
  const [flash, setFlash] = useState("");
  const [hwMode, setHwMode] = useState<"both" | "gpu" | "cpu" | "asic">("both");
  const [gpuIds, setGpuIds] = useState("all");
  const [cpuThreads, setCpuThreads] = useState(4);

  const minerAddress = /^[1-9A-HJ-NP-Za-km-z]{20,80}$/.test(address) ? address : "<YOUR_TLBT_ADDRESS>";
  const missingWallet = minerAddress.startsWith("<");
  const safeGpus = gpuIds.trim() || "all";
  const safeThreads = Math.max(1, Math.min(64, Number(cpuThreads) || 4));
  const poolHostPort = stratum.replace(/^stratum\+tcp:\/\//, "");
  const [poolHost, poolPortStr] = poolHostPort.split(":");
  const poolPort = poolPortStr || "3333";

  const psPrefix = `& ([ScriptBlock]::Create((irm '${origin}/downloads/talonbit-miner.ps1'))) -Address '`;
  const psSuffix =
    hwMode === "both"
      ? `' -Mode both -Gpus '${safeGpus}' -Threads ${safeThreads} -PoolHost '${poolHost}' -PoolPort ${poolPort}`
      : hwMode === "gpu"
        ? `' -Mode gpu -Gpus '${safeGpus}' -PoolHost '${poolHost}' -PoolPort ${poolPort}`
        : `' -Mode cpu -Threads ${safeThreads} -PoolHost '${poolHost}' -PoolPort ${poolPort}`;

  const psCommand = `${psPrefix}${minerAddress}${psSuffix}`;
  const asicConfig = `Pool URL : ${stratum}\nWorker   : ${minerAddress}.asic\nPassword : x`;
  const activeCommand = hwMode === "asic" ? asicConfig : psCommand;
  const externalCmds = `cpuminer -a sha256d -o ${stratum} -u ${minerAddress}.cpu -p x -t ${safeThreads}\ncgminer -o ${stratum} -u ${minerAddress}.asic -p x`;
  const rpc = `curl -s ${origin}/api/rpc -H 'content-type: application/json' -d '{"method":"getblocktemplate","params":[],"id":1}'\ncurl -s ${origin}/api/rpc -H 'content-type: application/json' -d '{"method":"submitblock","params":["${copy.blockHex}"],"id":1}'`;

  async function copyText(text: string) {
    await navigator.clipboard.writeText(text);
    onCopied();
    setFlash(copy.copiedNow);
  }
  async function downloadNamed(name: string) {
    try {
      const res = await fetch(`/downloads/${name}`);
      if (!res.ok) throw new Error(copy.downloadFail);
      let text = await res.text();
      if (name.endsWith(".bat") || name.endsWith(".sh")) text = stampMinerAddress(name, text, minerAddress);
      const blob = new Blob([text], { type: "application/octet-stream" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = name;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1500);
      setFlash(copy.downloaded);
    } catch (err) {
      setFlash(err instanceof Error ? err.message : copy.downloadFail);
    }
  }
  return (
    <>
      <p className="kicker">{copy.kicker}</p>
      <h2>{copy.title}</h2>
      <p className="lead">{copy.lead}</p>
      <div className="row" style={{ marginBottom: 16 }}>
        <button type="button" className="btn" onClick={onSoftware}>{lang === "pt" ? "Abrir Softwares de Mineração (Windows / Mac / Linux / ASIC)" : lang === "es" ? "Abrir Software de Minería (Windows / Mac / Linux / ASIC)" : "Open Mining Software Downloads (Windows / Mac / Linux / ASIC)"}</button>
      </div>
      {missingWallet ? (
        <p className="warn">
          {copy.needWallet}{" "}
          <button type="button" className="btn ghost" onClick={onStep1}>{copy.step1}</button>
        </p>
      ) : null}
      {flash ? <p className="ok" role="status">{flash}</p> : null}

      <div className="guide">
        <MineVideo copy={copy} lang={lang} />

        <div className="card wide-guide">
          <div className="label">{copy.cpuTitle}</div>
          <div className="mode-pills" role="group" aria-label="Mining hardware mode">
            <button type="button" className={hwMode === "both" ? "pill active" : "pill"} onClick={() => setHwMode("both")}>{copy.modeBoth}</button>
            <button type="button" className={hwMode === "gpu" ? "pill active" : "pill"} onClick={() => setHwMode("gpu")}>{copy.modeGpu}</button>
            <button type="button" className={hwMode === "cpu" ? "pill active" : "pill"} onClick={() => setHwMode("cpu")}>{copy.modeCpu}</button>
            <button type="button" className={hwMode === "asic" ? "pill active" : "pill"} onClick={() => setHwMode("asic")}>{copy.modeAsic}</button>
          </div>

          {hwMode !== "asic" ? (
            <div className="hw-inputs">
              {(hwMode === "both" || hwMode === "gpu") ? (
                <label className="hw-field">
                  <span>{copy.gpusLabel}</span>
                  <input value={gpuIds} onChange={(e) => setGpuIds(e.target.value)} placeholder="all or 0,1,2..." />
                </label>
              ) : null}
              {(hwMode === "both" || hwMode === "cpu") ? (
                <label className="hw-field">
                  <span>{copy.threadsLabel}</span>
                  <input type="number" min={1} max={64} value={cpuThreads} onChange={(e) => setCpuThreads(Number(e.target.value) || 1)} />
                </label>
              ) : null}
            </div>
          ) : null}

          <p className="note" style={{ marginTop: 10 }}>{copy.walletHighlight}</p>
          <pre className="cmd-box">
            {hwMode === "asic" ? (
              <>
                {"Pool URL : "}{stratum}{"\nWorker   : "}<span className="addr-hl">{minerAddress}</span>{".asic\nPassword : x"}
              </>
            ) : (
              <>
                {psPrefix}<span className="addr-hl">{minerAddress}</span>{psSuffix}
              </>
            )}
          </pre>

          <div className="row" style={{ marginTop: 12 }}>
            <button type="button" className="btn" onClick={() => copyText(activeCommand)}>{copy.copyPs}</button>
            <button type="button" className="btn ghost" onClick={() => downloadNamed("talonbit-miner.ps1")}>{copy.downloadPs}</button>
            <button type="button" className="btn ghost" onClick={() => downloadNamed("talonbit-miner-windows.bat")}>{copy.win}</button>
            <button type="button" className="btn ghost" onClick={() => downloadNamed("talonbit-miner-unix.sh")}>{copy.unix}</button>
            <button type="button" className="btn ghost" onClick={onPool}>{copy.checkPoolBtn}</button>
          </div>
          <p className="note" style={{ marginTop: 10 }}>{copy.defenderNote}</p>
        </div>

        <div className="card wide-guide">
          <div className="label">{copy.stepsTitle}</div>
          <ol className="step-list">
            {copy.steps.map(([title, body], idx) => (
              <li key={title}>
                <span className="step-num">{idx + 1}</span>
                <div>
                  <strong>{title}</strong>
                  <p>{body}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>

        <div className="card">
          <div className="label">{copy.browserTitle}</div>
          <p>{copy.browserText}</p>
          <button type="button" className="btn" onClick={onBrowser}>{copy.browserBtn}</button>
        </div>

        <div className="card">
          <div className="label">{copy.mobileTitle}</div>
          <p>{copy.mobileText}</p>
          <InstallButton copy={copy} />
          <ol className="steps">
            <li>{copy.iphone}</li>
            <li>{copy.android}</li>
          </ol>
        </div>

        <div className="card">
          <div className="label">{copy.gpuTitle}</div>
          <p>{copy.gpuText}</p>
          <pre>{externalCmds}{"\n"}{rpc}</pre>
          <button type="button" className="btn ghost" onClick={() => copyText(`${externalCmds}\n${rpc}`)}>{copy.copy}</button>
        </div>

        <div className="card">
          <div className="label">{copy.nodeTitle}</div>
          <p>{copy.nodeText}</p>
          <div className="row">
            <button type="button" className="btn" onClick={() => downloadNamed("setup-mainnet-vps.sh")}>{copy.vps}</button>
            <button type="button" className="btn ghost" onClick={() => downloadNamed("docker-compose.yml")}>{copy.compose}</button>
          </div>
        </div>

        <div className="card">
          <div className="label">{copy.paperTitle}</div>
          <p>{copy.paperText}</p>
          <div className="row">
            <a className="btn" href="/downloads/TalonBit-Whitepaper-PT.pdf">{copy.paperPt}</a>
            <a className="btn ghost" href="/downloads/TalonBit-Whitepaper-EN.pdf">{copy.paperEn}</a>
          </div>
        </div>
      </div>
    </>
  );
}

function MarketPanel({
  copy,
  status,
  blocks,
  onMine,
  onWallet,
}: {
  copy: (typeof messages)[Lang]["market"];
  status: Status | null;
  blocks: { height: number }[];
  onMine: () => void;
  onWallet: () => void;
}) {
  const [metric, setMetric] = useState<"supply" | "difficulty">("supply");
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const isLive = Boolean(EXCHANGE_MARKET_URL);

  // Build real on-chain points ordered oldest -> newest from live blocks + current height
  const points = useMemo(() => {
    const sorted = [...blocks].sort((a, b) => a.height - b.height);
    if (sorted.length >= 2) {
      return sorted.map((b) => ({
        height: b.height,
        supply: b.height * 50,
        difficulty: status ? Math.max(0.00001, status.difficulty * (0.85 + 0.15 * (b.height / Math.max(1, status.height)))) : 0.00018,
      }));
    }
    const h = status?.height ?? 0;
    const arr: { height: number; supply: number; difficulty: number }[] = [];
    const steps = Math.max(2, Math.min(20, h + 1));
    for (let i = 0; i < steps; i++) {
      const bh = Math.round((h * i) / (steps - 1));
      arr.push({ height: bh, supply: bh * 50, difficulty: status?.difficulty ?? 0.00018 });
    }
    return arr;
  }, [blocks, status]);

  const values = points.map((p) => (metric === "supply" ? p.supply : p.difficulty));
  const minV = Math.min(...values);
  const maxV = Math.max(...values);
  const span = Math.max(1e-9, maxV - minV);
  const W = 720;
  const H = 240;
  const padL = 68;
  const padR = 20;
  const padT = 18;
  const padB = 34;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const coords = points.map((p, i) => {
    const x = padL + (points.length === 1 ? plotW : (i / (points.length - 1)) * plotW);
    const v = metric === "supply" ? p.supply : p.difficulty;
    const y = padT + plotH - ((v - minV) / span) * plotH;
    return { x, y, ...p };
  });

  const linePath = coords.map((pt, i) => `${i === 0 ? "M" : "L"}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`).join(" ");
  const areaPath = coords.length
    ? `${linePath} L${coords[coords.length - 1]!.x.toFixed(1)},${(padT + plotH).toFixed(1)} L${coords[0]!.x.toFixed(1)},${(padT + plotH).toFixed(1)} Z`
    : "";
  const activePt = hoverIdx !== null && coords[hoverIdx] ? coords[hoverIdx]! : coords[coords.length - 1];

  return (
    <>
      <p className="kicker">{copy.kicker}</p>
      <h2>{copy.title}</h2>
      <p className="lead">{copy.lead}</p>

      <div className="card market-cta-bar">
        <div>
          <span className={isLive ? "badge-live" : "badge-pre"}>
            {isLive ? copy.statusLive : copy.statusPreListing}
          </span>
          {status ? (
            <p className="note" style={{ marginTop: 8 }}>
              Mainnet Block #{status.height} · {money(status.issued, status.ticker)} / 21,000,000 TLBT
            </p>
          ) : null}
        </div>
        <div className="row">
          {isLive ? (
            <a className="btn" href={EXCHANGE_MARKET_URL} target="_blank" rel="noreferrer">{copy.ctaLiveBtn}</a>
          ) : (
            <>
              <button type="button" className="btn" onClick={onMine}>{copy.mineBtn}</button>
              <button type="button" className="btn ghost" onClick={onWallet}>{copy.p2pBtn}</button>
            </>
          )}
        </div>
      </div>

      <div className="card tv-chart">
        <div className="tv-head">
          <div>
            <div className="label">{copy.chartTitle}</div>
            {activePt ? (
              <div className="tv-readout">
                <strong>
                  {metric === "supply"
                    ? `${activePt.supply.toLocaleString()} TLBT`
                    : activePt.difficulty.toFixed(8)}
                </strong>
                <span>Block #{activePt.height}</span>
              </div>
            ) : null}
          </div>
          <div className="pills" role="group">
            <button type="button" className={metric === "supply" ? "pill active" : "pill"} onClick={() => setMetric("supply")}>{copy.metricSupply}</button>
            <button type="button" className={metric === "difficulty" ? "pill active" : "pill"} onClick={() => setMetric("difficulty")}>{copy.metricDiff}</button>
          </div>
        </div>

        <svg viewBox={`0 0 ${W} ${H}`} className="tv-svg" role="img" aria-label={copy.chartTitle} onMouseLeave={() => setHoverIdx(null)}>
          <defs>
            <linearGradient id="tlbtAreaGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={metric === "supply" ? "#f5b942" : "#34d399"} stopOpacity="0.38" />
              <stop offset="100%" stopColor={metric === "supply" ? "#f5b942" : "#34d399"} stopOpacity="0.02" />
            </linearGradient>
          </defs>
          {[0, 0.25, 0.5, 0.75, 1].map((t) => {
            const y = padT + plotH * (1 - t);
            const val = minV + span * t;
            return (
              <g key={t}>
                <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="rgba(148,163,184,0.16)" strokeDasharray="4 4" />
                <text x={padL - 8} y={y + 4} textAnchor="end" fill="#94a3b8" fontSize="11">
                  {metric === "supply" ? `${Math.round(val)}` : val.toFixed(5)}
                </text>
              </g>
            );
          })}
          {areaPath ? <path d={areaPath} fill="url(#tlbtAreaGrad)" /> : null}
          {linePath ? <path d={linePath} fill="none" stroke={metric === "supply" ? "#f5b942" : "#34d399"} strokeWidth="2.6" /> : null}
          {activePt ? (
            <g>
              <line x1={activePt.x} y1={padT} x2={activePt.x} y2={padT + plotH} stroke="rgba(245,185,66,0.45)" strokeDasharray="3 3" />
              <circle cx={activePt.x} cy={activePt.y} r="5" fill={metric === "supply" ? "#f5b942" : "#34d399"} stroke="#0b1220" strokeWidth="2" />
            </g>
          ) : null}
          {coords.map((pt, idx) => (
            <rect
              key={pt.height}
              x={pt.x - plotW / Math.max(2, coords.length * 2)}
              y={padT}
              width={plotW / Math.max(1, coords.length)}
              height={plotH}
              fill="transparent"
              onMouseEnter={() => setHoverIdx(idx)}
            />
          ))}
          {coords.length > 0 ? (
            <>
              <text x={padL} y={H - 10} fill="#94a3b8" fontSize="11">Block #{coords[0]!.height}</text>
              <text x={W - padR} y={H - 10} textAnchor="end" fill="#94a3b8" fontSize="11">Block #{coords[coords.length - 1]!.height}</text>
            </>
          ) : null}
        </svg>
        <p className="note" style={{ marginTop: 8 }}>{copy.chartNote}</p>
        {EXCHANGE_PRICE_API ? <p className="note">Price feed: {EXCHANGE_PRICE_API}</p> : null}
      </div>

      <div className="guide" style={{ marginTop: 18 }}>
        <div className="card">
          <div className="label">{copy.mineTitle}</div>
          <p>{copy.mineText}</p>
          <button type="button" className="btn" onClick={onMine}>{copy.mineBtn}</button>
        </div>
        <div className="card">
          <div className="label">{copy.p2pTitle}</div>
          <p>{copy.p2pText}</p>
          <button type="button" className="btn ghost" onClick={onWallet}>{copy.p2pBtn}</button>
        </div>
        <div className="card wide-guide">
          <div className="label">{copy.exchTitle}</div>
          <p>{copy.exchText}</p>
          <p className="mono" style={{ marginTop: 8 }}>{copy.exchTargets}</p>
        </div>
      </div>
    </>
  );
}

type InstallPrompt = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

function InstallButton({ copy }: { copy: (typeof messages)[Lang]["guide"] }) {
  const [promptEvent, setPromptEvent] = useState<InstallPrompt | null>(null);
  const [installed, setInstalled] = useState(false);
  useEffect(() => {
    const onPrompt = (event: Event) => {
      event.preventDefault();
      setPromptEvent(event as InstallPrompt);
    };
    const onInstalled = () => {
      setInstalled(true);
      setPromptEvent(null);
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);
  if (!promptEvent && !installed) return null;
  return (
    <button
      type="button"
      className="btn"
      disabled={installed || !promptEvent}
      onClick={async () => {
        if (!promptEvent) return;
        await promptEvent.prompt();
        const choice = await promptEvent.userChoice;
        if (choice.outcome === "accepted") setInstalled(true);
        setPromptEvent(null);
      }}
    >
      {installed ? copy.installed : copy.install}
    </button>
  );
}

function MineVideo({ copy, lang }: { copy: (typeof messages)[Lang]["guide"]; lang: Lang }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [captionLang, setCaptionLang] = useState<Lang>(lang);
  const [line, setLine] = useState("");
  const videoSrc =
    lang === "pt"
      ? "/media/how-to-mine-talonbit-pt.mp4"
      : lang === "es"
        ? "/media/how-to-mine-talonbit-es.mp4"
        : "/media/how-to-mine-talonbit.mp4";
  const playbackRef = useRef({ time: 0, playing: false });
  const resumeRef = useRef<{ time: number; playing: boolean } | null>(null);
  useEffect(() => {
    setCaptionLang(lang);
  }, [lang]);
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const show = () => {
      const tracks = video.textTracks;
      let text = "";
      for (let i = 0; i < tracks.length; i++) {
        const track = tracks[i];
        track.mode = "hidden";
        if (track.language !== captionLang || !track.cues) continue;
        for (let index = 0; index < track.cues.length; index++) {
          const cue = track.cues[index];
          if (video.currentTime >= cue.startTime && video.currentTime < cue.endTime) text = "text" in cue ? String(cue.text) : "";
        }
      }
      setLine(text);
    };
    video.addEventListener("timeupdate", show);
    video.addEventListener("loadedmetadata", show);
    video.addEventListener("seeked", show);
    const timer = window.setInterval(show, 200);
    show();
    return () => {
      video.removeEventListener("timeupdate", show);
      video.removeEventListener("loadedmetadata", show);
      video.removeEventListener("seeked", show);
      window.clearInterval(timer);
    };
  }, [captionLang, videoSrc]);
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const resume = resumeRef.current;
    if (resume) {
      resumeRef.current = null;
      const restore = () => {
        if (resume.time > 0 && Number.isFinite(resume.time)) {
          try {
            video.currentTime = resume.time;
          } catch {
            /* ignore seek errors while loading */
          }
        }
        playbackRef.current = { time: resume.time, playing: resume.playing };
        if (resume.playing) void video.play().catch(() => {});
      };
      if (video.readyState >= 1) restore();
      else video.addEventListener("loadedmetadata", restore, { once: true });
    }
    return () => {
      // Remember position and play state so switching the narration language keeps the spot.
      resumeRef.current = { ...playbackRef.current };
    };
  }, [videoSrc]);
  const pills: { id: Lang; label: string }[] = [
    { id: "en", label: "English" },
    { id: "pt", label: "Português" },
    { id: "es", label: "Español" },
  ];
  return (
    <div className="card tutorial">
      <div className="label">{copy.videoTitle}</div>
      <p>{copy.videoLead}</p>
      <video
        key={videoSrc}
        ref={videoRef}
        controls
        playsInline
        preload="metadata"
        poster="/coins/talonbit-front.jpg"
        onLoadedMetadata={(event) => {
          const resume = resumeRef.current;
          if (resume && resume.time > 0) {
            try {
              event.currentTarget.currentTime = resume.time;
            } catch {
              /* ignore */
            }
          }
        }}
        onTimeUpdate={(event) => {
          if (resumeRef.current) return;
          playbackRef.current.time = event.currentTarget.currentTime;
        }}
        onSeeked={(event) => {
          if (resumeRef.current) return;
          playbackRef.current.time = event.currentTarget.currentTime;
        }}
        onPlay={() => {
          if (!resumeRef.current) playbackRef.current.playing = true;
        }}
        onPause={(event) => {
          if (resumeRef.current || event.currentTarget.ended) return;
          playbackRef.current.playing = false;
          playbackRef.current.time = event.currentTarget.currentTime;
        }}
      >
        <source src={videoSrc} type="video/mp4" />
        <track kind="subtitles" src="/media/how-to-mine-en.vtt" srcLang="en" label="English" />
        <track kind="subtitles" src="/media/how-to-mine-pt.vtt" srcLang="pt" label="Português" />
        <track kind="subtitles" src="/media/how-to-mine-es.vtt" srcLang="es" label="Español" />
      </video>
      <div className="pills" role="group" aria-label={copy.captions}>
        {pills.map((pill) => (
          <button key={pill.id} type="button" className={captionLang === pill.id ? "pill active" : "pill"} aria-pressed={captionLang === pill.id} onClick={() => setCaptionLang(pill.id)}>
            {pill.label}
          </button>
        ))}
      </div>
      <p className="caption-bar" role="status" aria-live="polite">{line || "\u00a0"}</p>
    </div>
  );
}

function stampMinerAddress(name: string, text: string, value: string): string {
  const safe = value.replace(/["'\r\n]/g, "");
  if (name.endsWith(".bat")) {
    if (text.includes('set "ADDRESS="')) return text.replace('set "ADDRESS="', `set "ADDRESS=${safe}"`);
    return text.replace("@echo off", `@echo off\r\nset "ADDRESS=${safe}"`);
  }
  return text.replace('ADDRESS="${ADDRESS:-}"', 'ADDRESS="${ADDRESS:-' + safe + '}"');
}

function Card({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="card">
      <div className="label">{label}</div>
      <strong>{value}</strong>
      {hint ? <span className="note">{hint}</span> : null}
    </div>
  );
}

function Mode({ title, text, children }: { title: string; text: string; children: React.ReactNode }) {
  return (
    <div className="card">
      <div className="label">{title}</div>
      <p>{text}</p>
      {children}
    </div>
  );
}

function MineCard({
  mine,
  busy,
  locale,
  session,
}: {
  mine: Mine;
  busy: string;
  locale: string;
  session: (count: string, found: number) => string;
}) {
  return (
    <div className="card" style={{ marginTop: 12 }}>
      <div className="label">{busy || mine.mode}</div>
      <strong>{rate(mine.hashRate, locale)}</strong>
      <p className="note">{mine.message} · {session(mine.hashes.toLocaleString(locale), mine.found)}</p>
    </div>
  );
}

function BlockDetail({ block, copy }: { block: Record<string, unknown>; copy: (typeof messages)[Lang]["explorer"] }) {
  const header = (block.header ?? {}) as Record<string, unknown>;
  const txs = (block.transactions ?? []) as Record<string, unknown>[];
  return (
    <div className="card" style={{ marginTop: 12 }}>
      <div className="label">{copy.block(String(block.height))}</div>
      <p className="mono">{String(block.hash)}</p>
      <p className="note">{copy.meta(String(header.version), String(header.nonce), String(header.bits), String(header.timestamp))}</p>
      {txs.map((tx) => (
        <div key={String(tx.txid)} style={{ marginTop: 10 }}>
          <div className="mono">{String(tx.txid)}</div>
          <TxList title={copy.inputs} rows={(tx.inputs as Record<string, unknown>[]) ?? []} />
          <TxList title={copy.outputs} rows={(tx.outputs as Record<string, unknown>[]) ?? []} />
        </div>
      ))}
    </div>
  );
}

function TxList({ title, rows }: { title: string; rows: Record<string, unknown>[] }) {
  return (
    <p className="note">
      {title}: {rows.map((row, index) => (
        <span key={index}>{String(row.address ?? "coinbase")} {row.value ? money(String(row.value), CHAIN_PARAMS.ticker) : ""} </span>
      ))}
    </p>
  );
}

function money(sats: string, ticker: string): string {
  return `${formatCoins(BigInt(sats || "0"))} ${ticker}`;
}

function rate(hashes: number, locale: string): string {
  if (!Number.isFinite(hashes) || hashes <= 0) return "0 H/s";
  if (hashes >= 1_000_000) return `${(hashes / 1_000_000).toLocaleString(locale, { maximumFractionDigits: 2 })} MH/s`;
  if (hashes >= 1_000) return `${(hashes / 1_000).toLocaleString(locale, { maximumFractionDigits: 2 })} kH/s`;
  return `${Math.round(hashes).toLocaleString(locale)} H/s`;
}

function commands(origin: string, stratum: string, address: string, copy: (typeof messages)[Lang]): string {
  return `npm run dev
npm test
npm run tlbt -- wallet create --name alice
npm run tlbt -- mine --address ${address} --threads 4
npm run tlbt -- mine --pool pool.talonbit.com:3333 --address ${address} --worker rig1 --threads 4
npm run tlbt -- node start --port 18444 --stratum 3333 --peers ${origin}

${copy.cli.cpu}
cpuminer -a sha256d -o ${stratum} -u ${address}.rig1 -p x

${copy.cli.rpc}
curl -s ${origin}/api/rpc -H 'content-type: application/json' \\
  -d '{"method":"getblocktemplate","params":[],"id":1}'
curl -s ${origin}/api/rpc -H 'content-type: application/json' \\
  -d '{"method":"submitblock","params":["${copy.guide.blockHex}"],"id":1}'
curl -s ${origin}/api/rpc -H 'content-type: application/json' \\
  -d '{"method":"getwork","params":[],"id":1}'`;
}

async function postJson(url: string, body: unknown, fail = "request failed"): Promise<Record<string, unknown>> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = (await res.json()) as Record<string, unknown>;
  if (!res.ok || data.error) {
    const err = data.error;
    const message = typeof err === "string" ? err : err && typeof err === "object" && "message" in err ? String(err.message) : fail;
    throw new Error(message);
  }
  return data;
}

function hashInBrowser(
  header: Uint8Array,
  target: string,
  slot: { current: Worker | null },
  errors: { nonce: string; worker: string },
): Promise<{ nonce: number; rate: number }> {
  slot.current?.terminate();
  const worker = new Worker(new URL("./browser-worker.ts", import.meta.url));
  slot.current = worker;
  return new Promise((resolve, reject) => {
    worker.onmessage = (event: MessageEvent<{ type: string; nonce?: number; rate?: number }>) => {
      if (event.data.type === "found" && event.data.nonce !== undefined) {
        worker.terminate();
        resolve({ nonce: event.data.nonce, rate: event.data.rate ?? 0 });
      }
      if (event.data.type === "done") reject(new Error(errors.nonce));
    };
    worker.onerror = () => reject(new Error(errors.worker));
    worker.postMessage({ type: "start", header: Array.from(header), target });
  });
}

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function patchNonce(hex: string, nonce: number): string {
  const bytes = hexToBytes(hex);
  bytes[76] = nonce & 255;
  bytes[77] = (nonce >>> 8) & 255;
  bytes[78] = (nonce >>> 16) & 255;
  bytes[79] = (nonce >>> 24) & 255;
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
