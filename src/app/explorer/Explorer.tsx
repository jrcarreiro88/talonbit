"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";

type Lang = "en" | "pt" | "es";

type BlockSummary = {
  hash: string;
  height: number;
  time: number;
  bits: string;
  nonce: number;
  txCount: number;
  reward: string;
};

type TxView = {
  txid: string;
  confirmed: boolean;
  height: number | null;
  blockHash?: string | null;
  time?: number | null;
  fee: string | null;
  version?: number;
  locktime?: number;
  size?: number;
  hex?: string;
  inputs: { prevTxId: string; vout: number; address: string | null; value: string | null; coinbase: boolean }[];
  outputs: { n: number; address: string | null; value: string; scriptType?: string }[];
};

type BlockDetail = BlockSummary & {
  header: { version: number; prevHash: string; merkleRoot: string; timestamp: number; bits: number; nonce: number };
  transactions: (TxView | null)[];
};

type AddressDetail = {
  address: string;
  confirmed: string;
  pending: string;
  isscript?: boolean;
  utxos: { txid: string; vout: number; value: string; height: number; coinbase: boolean }[];
  history: {
    txid: string;
    confirmed: boolean;
    height: number | null;
    blockHash: string | null;
    time: number;
    received: string;
    sent: string;
    net: string;
    coinbase: boolean;
  }[];
};

type Overview = {
  status: {
    name: string;
    ticker: string;
    height: number;
    tip: string;
    difficulty: number;
    issued: string;
    maxSupply: string;
    mempool: number;
    reward: string;
    targetBlockTime: number;
  };
  totalBlocks: number;
  offset: number;
  limit: number;
  blocks: BlockSummary[];
  mempool: { txid: string; fee: string; size: number; time: number }[];
};

const COPY: Record<
  Lang,
  {
    title: string;
    subtitle: string;
    backConsole: string;
    searchPh: string;
    searchBtn: string;
    refresh: string;
    height: string;
    difficulty: string;
    issued: string;
    mempool: string;
    reward: string;
    blockTime: string;
    latestBlocks: string;
    pendingTxs: string;
    noMempool: string;
    colHeight: string;
    colHash: string;
    colTime: string;
    colTxs: string;
    colReward: string;
    colNonce: string;
    prevPage: string;
    nextPage: string;
    backLatest: string;
    blockTitle: string;
    txTitle: string;
    addrTitle: string;
    confirmed: string;
    unconfirmed: string;
    pending: string;
    inputs: string;
    outputs: string;
    coinbase: string;
    utxos: string;
    history: string;
    notFound: string;
    rawHex: string;
    prevBlock: string;
    nextBlock: string;
  }
> = {
  en: {
    title: "TalonBit Block Explorer",
    subtitle: "Live public ledger for TalonBit (TLBT) — browse blocks, transactions, mempool, and addresses.",
    backConsole: "← Wallet & Mining Console",
    searchPh: "Search by block height, block hash, txid, or TLBT address (N... / S...)",
    searchBtn: "Search",
    refresh: "Refresh",
    height: "Block Height",
    difficulty: "Difficulty",
    issued: "Issued Supply",
    mempool: "Mempool",
    reward: "Block Reward",
    blockTime: "Target Block Time",
    latestBlocks: "Latest Blocks",
    pendingTxs: "Mempool (Pending Transactions)",
    noMempool: "No unconfirmed transactions in mempool.",
    colHeight: "Height",
    colHash: "Block Hash",
    colTime: "Time",
    colTxs: "Txs",
    colReward: "Reward",
    colNonce: "Nonce",
    prevPage: "← Newer",
    nextPage: "Older →",
    backLatest: "← All Blocks",
    blockTitle: "Block",
    txTitle: "Transaction",
    addrTitle: "Address",
    confirmed: "Confirmed",
    unconfirmed: "Unconfirmed",
    pending: "Pending",
    inputs: "Inputs",
    outputs: "Outputs",
    coinbase: "Coinbase (Block Reward)",
    utxos: "Unspent Outputs (UTXOs)",
    history: "Transaction History",
    notFound: "No matching block, transaction, or address found.",
    rawHex: "Raw Hex",
    prevBlock: "← Prev Block",
    nextBlock: "Next Block →",
  },
  pt: {
    title: "Explorador de Blocos TalonBit",
    subtitle: "Livro-razão público em tempo real da TalonBit (TLBT) — consulte blocos, transações, mempool e endereços.",
    backConsole: "← Carteira e Mineração",
    searchPh: "Buscar por altura do bloco, hash, txid ou endereço TLBT (N... / S...)",
    searchBtn: "Buscar",
    refresh: "Atualizar",
    height: "Altura",
    difficulty: "Dificuldade",
    issued: "Emissão atual",
    mempool: "Mempool",
    reward: "Recompensa",
    blockTime: "Tempo de bloco",
    latestBlocks: "Últimos Blocos",
    pendingTxs: "Mempool (Transações Pendentes)",
    noMempool: "Nenhuma transação pendente na mempool.",
    colHeight: "Altura",
    colHash: "Hash do Bloco",
    colTime: "Horário",
    colTxs: "Txs",
    colReward: "Recompensa",
    colNonce: "Nonce",
    prevPage: "← Mais novos",
    nextPage: "Mais antigos →",
    backLatest: "← Todos os blocos",
    blockTitle: "Bloco",
    txTitle: "Transação",
    addrTitle: "Endereço",
    confirmed: "Confirmado",
    unconfirmed: "Não confirmado",
    pending: "Pendente",
    inputs: "Entradas",
    outputs: "Saídas",
    coinbase: "Coinbase (Recompensa do Bloco)",
    utxos: "Saídas Não Gastas (UTXOs)",
    history: "Histórico de Transações",
    notFound: "Nenhum bloco, transação ou endereço encontrado.",
    rawHex: "Hex bruto",
    prevBlock: "← Bloco anterior",
    nextBlock: "Próximo bloco →",
  },
  es: {
    title: "Explorador de Bloques TalonBit",
    subtitle: "Registro público en tiempo real de TalonBit (TLBT) — consulta bloques, transacciones, mempool y direcciones.",
    backConsole: "← Billetera y Minería",
    searchPh: "Buscar por altura, hash de bloque, txid o dirección TLBT (N... / S...)",
    searchBtn: "Buscar",
    refresh: "Actualizar",
    height: "Altura",
    difficulty: "Dificultad",
    issued: "Suministro emitido",
    mempool: "Mempool",
    reward: "Recompensa",
    blockTime: "Tiempo de bloque",
    latestBlocks: "Últimos Bloques",
    pendingTxs: "Mempool (Transacciones Pendientes)",
    noMempool: "No hay transacciones pendientes en la mempool.",
    colHeight: "Altura",
    colHash: "Hash del Bloque",
    colTime: "Hora",
    colTxs: "Txs",
    colReward: "Recompensa",
    colNonce: "Nonce",
    prevPage: "← Más nuevos",
    nextPage: "Más antiguos →",
    backLatest: "← Todos los bloques",
    blockTitle: "Bloque",
    txTitle: "Transacción",
    addrTitle: "Dirección",
    confirmed: "Confirmado",
    unconfirmed: "Sin confirmar",
    pending: "Pendiente",
    inputs: "Entradas",
    outputs: "Salidas",
    coinbase: "Coinbase (Recompensa del Bloque)",
    utxos: "Salidas No Gastadas (UTXOs)",
    history: "Historial de Transacciones",
    notFound: "No se encontró ningún bloque, transacción o dirección.",
    rawHex: "Hex crudo",
    prevBlock: "← Bloque anterior",
    nextBlock: "Bloque siguiente →",
  },
};

function fmtTlbt(satsStr: string): string {
  const neg = satsStr.startsWith("-");
  const clean = neg ? satsStr.slice(1) : satsStr;
  const v = BigInt(clean || "0");
  const whole = v / 100_000_000n;
  const frac = (v % 100_000_000n).toString().padStart(8, "0");
  return `${neg ? "-" : ""}${whole.toLocaleString("en-US")}.${frac} TLBT`;
}

function fmtTime(sec: number | null | undefined): string {
  if (!sec) return "—";
  return new Date(sec * 1000).toLocaleString();
}

function shortHash(h: string, n = 10): string {
  if (!h || h.length <= n * 2 + 3) return h;
  return `${h.slice(0, n)}…${h.slice(-n)}`;
}

export function Explorer() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const [lang, setLang] = useState<Lang>("en");
  const [overview, setOverview] = useState<Overview | null>(null);
  const [offset, setOffset] = useState(0);
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const [blockView, setBlockView] = useState<BlockDetail | null>(null);
  const [txView, setTxView] = useState<TxView | null>(null);
  const [addrView, setAddrView] = useState<AddressDetail | null>(null);
  const [showRaw, setShowRaw] = useState(false);

  const t = COPY[lang];

  useEffect(() => {
    try {
      const saved = localStorage.getItem("tlbt.lang");
      if (saved === "en" || saved === "pt" || saved === "es") setLang(saved);
    } catch {
      /* ignore */
    }
  }, []);

  const chooseLang = (next: Lang) => {
    setLang(next);
    try {
      localStorage.setItem("tlbt.lang", next);
    } catch {
      /* ignore */
    }
  };

  const loadOverview = useCallback(async (pageOffset = 0) => {
    setLoading(true);
    try {
      const res = await fetch(`/api/explorer/overview?limit=25&offset=${pageOffset}`, { cache: "no-store" });
      if (res.ok) setOverview((await res.json()) as Overview);
    } finally {
      setLoading(false);
    }
  }, []);

  const openBlock = useCallback(
    async (id: string, pushUrl = true) => {
      setError("");
      setLoading(true);
      setTxView(null);
      setAddrView(null);
      setShowRaw(false);
      try {
        const res = await fetch(`/api/block/${encodeURIComponent(id)}`, { cache: "no-store" });
        if (!res.ok) {
          setBlockView(null);
          setError(COPY[lang].notFound);
          return;
        }
        const data = (await res.json()) as BlockDetail;
        setBlockView(data);
        if (pushUrl) router.push(`/explorer?block=${encodeURIComponent(String(data.height))}`);
      } finally {
        setLoading(false);
      }
    },
    [lang, router],
  );

  const openTx = useCallback(
    async (txid: string, pushUrl = true) => {
      setError("");
      setLoading(true);
      setBlockView(null);
      setAddrView(null);
      setShowRaw(false);
      try {
        const res = await fetch(`/api/tx/${encodeURIComponent(txid)}`, { cache: "no-store" });
        if (!res.ok) {
          setTxView(null);
          setError(COPY[lang].notFound);
          return;
        }
        const data = (await res.json()) as TxView;
        setTxView(data);
        if (pushUrl) router.push(`/explorer?tx=${encodeURIComponent(txid)}`);
      } finally {
        setLoading(false);
      }
    },
    [lang, router],
  );

  const openAddress = useCallback(
    async (address: string, pushUrl = true) => {
      setError("");
      setLoading(true);
      setBlockView(null);
      setTxView(null);
      setShowRaw(false);
      try {
        const res = await fetch(`/api/explorer/address/${encodeURIComponent(address)}`, { cache: "no-store" });
        if (!res.ok) {
          setAddrView(null);
          setError(COPY[lang].notFound);
          return;
        }
        const data = (await res.json()) as AddressDetail;
        setAddrView(data);
        if (pushUrl) router.push(`/explorer?address=${encodeURIComponent(address)}`);
      } finally {
        setLoading(false);
      }
    },
    [lang, router],
  );

  const clearDetail = () => {
    setBlockView(null);
    setTxView(null);
    setAddrView(null);
    setError("");
    router.push("/explorer");
  };

  useEffect(() => {
    loadOverview(offset);
  }, [loadOverview, offset]);

  useEffect(() => {
    const b = searchParams.get("block");
    const tx = searchParams.get("tx");
    const addr = searchParams.get("address");
    if (b) openBlock(b, false);
    else if (tx) openTx(tx, false);
    else if (addr) openAddress(addr, false);
    else {
      setBlockView(null);
      setTxView(null);
      setAddrView(null);
    }
  }, [searchParams, openBlock, openTx, openAddress]);

  const onSearch = async (ev: React.FormEvent) => {
    ev.preventDefault();
    const q = query.trim();
    if (!q) return;
    setError("");
    setLoading(true);
    try {
      const res = await fetch(`/api/explorer/search?q=${encodeURIComponent(q)}`, { cache: "no-store" });
      if (!res.ok) {
        setError(t.notFound);
        return;
      }
      const data = (await res.json()) as { type: "block" | "tx" | "address"; id: string; block?: BlockDetail; tx?: TxView; address?: AddressDetail };
      if (data.type === "block" && data.block) {
        setTxView(null);
        setAddrView(null);
        setBlockView(data.block);
        router.push(`/explorer?block=${encodeURIComponent(String(data.block.height))}`);
      } else if (data.type === "tx" && data.tx) {
        setBlockView(null);
        setAddrView(null);
        setTxView(data.tx);
        router.push(`/explorer?tx=${encodeURIComponent(data.tx.txid)}`);
      } else if (data.type === "address" && data.address) {
        setBlockView(null);
        setTxView(null);
        setAddrView(data.address);
        router.push(`/explorer?address=${encodeURIComponent(data.address.address)}`);
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="shell">
      <header className="topbar">
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <a href="/" style={{ display: "inline-flex", alignItems: "center", gap: 10, textDecoration: "none", color: "inherit" }}>
            <img className="brand-coin" src="/coins/talonbit-front.jpg" alt="TalonBit" width={32} height={32} style={{ width: 32, height: 32 }} />
            <strong>
              TalonBit <span className="ticker">TLBT</span>
            </strong>
          </a>
          <span className="ticker" style={{ opacity: 0.7 }}>EXPLORER</span>
        </div>
        <div className="topbar-right" style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <a href="/" className="btn ghost" style={{ padding: "7px 12px", fontSize: 13 }}>
            {t.backConsole}
          </a>
          <div className="lang" role="group" aria-label="English, Português, Español">
            <button type="button" className={lang === "en" ? "active" : ""} onClick={() => chooseLang("en")}>
              <span className="full">English</span><span className="short">EN</span>
            </button>
            <button type="button" className={lang === "pt" ? "active" : ""} onClick={() => chooseLang("pt")}>
              <span className="full">Português</span><span className="short">PT</span>
            </button>
            <button type="button" className={lang === "es" ? "active" : ""} onClick={() => chooseLang("es")}>
              <span className="full">Español</span><span className="short">ES</span>
            </button>
          </div>
        </div>
      </header>

      <main className="main" style={{ margin: "0 auto", width: "100%", maxWidth: 1180 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", flexWrap: "wrap", gap: 12, marginBottom: 18 }}>
          <div>
            <h1 style={{ fontFamily: "var(--font-serif), serif", margin: "0 0 6px", fontSize: 30 }}>{t.title}</h1>
            <p style={{ margin: 0, color: "var(--muted)" }}>{t.subtitle}</p>
          </div>
          <button type="button" className="btn ghost" onClick={() => loadOverview(offset)} disabled={loading}>
            {t.refresh}
          </button>
        </div>

        <form onSubmit={onSearch} style={{ display: "flex", gap: 10, marginBottom: 20, flexWrap: "wrap" }}>
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t.searchPh}
            style={{
              flex: "1 1 320px",
              padding: "12px 14px",
              borderRadius: 10,
              border: "1px solid var(--line)",
              background: "var(--card)",
              color: "var(--ink)",
              fontFamily: "var(--font-mono), monospace",
              fontSize: 13,
            }}
          />
          <button type="submit" className="btn" disabled={loading}>
            {t.searchBtn}
          </button>
        </form>

        {error ? (
          <div className="banner" style={{ marginBottom: 16 }}>
            {error}
          </div>
        ) : null}

        {overview ? (
          <div className="grid" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 12, marginBottom: 24 }}>
            <div className="card">
              <div className="label">{t.height}</div>
              <strong style={{ fontSize: 20 }}>#{overview.status.height.toLocaleString("en-US")}</strong>
            </div>
            <div className="card">
              <div className="label">{t.issued}</div>
              <strong style={{ fontSize: 16 }}>{fmtTlbt(overview.status.issued)}</strong>
            </div>
            <div className="card">
              <div className="label">{t.reward}</div>
              <strong style={{ fontSize: 16 }}>{fmtTlbt(overview.status.reward)}</strong>
            </div>
            <div className="card">
              <div className="label">{t.difficulty}</div>
              <strong style={{ fontSize: 16 }}>{overview.status.difficulty.toFixed(6)}</strong>
            </div>
            <div className="card">
              <div className="label">{t.mempool}</div>
              <strong style={{ fontSize: 20 }}>{overview.status.mempool}</strong>
            </div>
            <div className="card">
              <div className="label">{t.blockTime}</div>
              <strong style={{ fontSize: 18 }}>{overview.status.targetBlockTime}s</strong>
            </div>
          </div>
        ) : null}

        {/* BLOCK DETAIL VIEW */}
        {blockView ? (
          <section className="card" style={{ marginBottom: 24 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 14 }}>
              <button type="button" className="btn ghost" onClick={clearDetail}>{t.backLatest}</button>
              <div style={{ display: "flex", gap: 8 }}>
                {blockView.height > 0 ? (
                  <button type="button" className="btn ghost" onClick={() => openBlock(String(blockView.height - 1))}>
                    {t.prevBlock}
                  </button>
                ) : null}
                {overview && blockView.height < overview.status.height ? (
                  <button type="button" className="btn ghost" onClick={() => openBlock(String(blockView.height + 1))}>
                    {t.nextBlock}
                  </button>
                ) : null}
              </div>
            </div>
            <h2 style={{ margin: "0 0 12px" }}>{t.blockTitle} #{blockView.height}</h2>
            <div style={{ display: "grid", gap: 8, fontSize: 13, fontFamily: "var(--font-mono), monospace", wordBreak: "break-all" }}>
              <div><span style={{ color: "var(--muted)" }}>Hash:</span> {blockView.hash}</div>
              <div><span style={{ color: "var(--muted)" }}>Prev:</span> {blockView.header.prevHash}</div>
              <div><span style={{ color: "var(--muted)" }}>Merkle:</span> {blockView.header.merkleRoot}</div>
              <div><span style={{ color: "var(--muted)" }}>{t.colTime}:</span> {fmtTime(blockView.time)}</div>
              <div><span style={{ color: "var(--muted)" }}>Bits / Nonce:</span> {blockView.bits} / {blockView.nonce}</div>
              <div><span style={{ color: "var(--muted)" }}>{t.colReward}:</span> {fmtTlbt(blockView.reward)}</div>
            </div>
            <h3 style={{ margin: "20px 0 10px" }}>{t.colTxs} ({blockView.transactions.length})</h3>
            <div className="list">
              {blockView.transactions.filter(Boolean).map((tx) => (
                <div className="item" key={tx!.txid} style={{ flexDirection: "column", alignItems: "stretch", gap: 8 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
                    <button
                      type="button"
                      onClick={() => openTx(tx!.txid)}
                      style={{ background: "none", border: 0, padding: 0, color: "var(--gold-2)", fontFamily: "var(--font-mono), monospace", textAlign: "left", wordBreak: "break-all" }}
                    >
                      {tx!.txid}
                    </button>
                    <span style={{ color: "var(--muted)", fontSize: 12 }}>
                      {tx!.inputs.length} in → {tx!.outputs.length} out
                    </span>
                  </div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 12, fontSize: 12 }}>
                    {tx!.outputs.map((o) => (
                      <span key={o.n} style={{ color: "var(--ink)" }}>
                        {o.address ? (
                          <button
                            type="button"
                            onClick={() => openAddress(o.address!)}
                            style={{ background: "none", border: 0, padding: 0, color: "var(--gold)", fontFamily: "var(--font-mono), monospace" }}
                          >
                            {o.address}
                          </button>
                        ) : (
                          <span style={{ color: "var(--muted)" }}>{o.scriptType ?? "OP_RETURN"}</span>
                        )}{" "}
                        <strong>{fmtTlbt(o.value)}</strong>
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </section>
        ) : null}

        {/* TX DETAIL VIEW */}
        {txView ? (
          <section className="card" style={{ marginBottom: 24 }}>
            <div style={{ marginBottom: 14 }}>
              <button type="button" className="btn ghost" onClick={clearDetail}>{t.backLatest}</button>
            </div>
            <h2 style={{ margin: "0 0 10px" }}>{t.txTitle}</h2>
            <div style={{ display: "grid", gap: 8, fontSize: 13, fontFamily: "var(--font-mono), monospace", wordBreak: "break-all", marginBottom: 16 }}>
              <div><span style={{ color: "var(--muted)" }}>TXID:</span> {txView.txid}</div>
              <div>
                <span style={{ color: "var(--muted)" }}>Status:</span>{" "}
                {txView.confirmed ? (
                  <span style={{ color: "var(--ok)" }}>
                    {t.confirmed} —{" "}
                    <button
                      type="button"
                      onClick={() => openBlock(String(txView.height))}
                      style={{ background: "none", border: 0, padding: 0, color: "var(--gold-2)", fontFamily: "inherit" }}
                    >
                      {t.blockTitle} #{txView.height}
                    </button>
                  </span>
                ) : (
                  <span style={{ color: "var(--gold)" }}>{t.unconfirmed}</span>
                )}
              </div>
              {txView.time ? <div><span style={{ color: "var(--muted)" }}>{t.colTime}:</span> {fmtTime(txView.time)}</div> : null}
              {txView.size ? <div><span style={{ color: "var(--muted)" }}>Size / Version / Locktime:</span> {txView.size} bytes / v{txView.version ?? 1} / {txView.locktime ?? 0}</div> : null}
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: 16 }}>
              <div>
                <h3 style={{ margin: "0 0 8px" }}>{t.inputs} ({txView.inputs.length})</h3>
                <div className="list">
                  {txView.inputs.map((inp, idx) => (
                    <div className="item" key={idx} style={{ flexDirection: "column", alignItems: "flex-start", gap: 4 }}>
                      {inp.coinbase ? (
                        <strong>{t.coinbase}</strong>
                      ) : (
                        <>
                          {inp.address ? (
                            <button
                              type="button"
                              onClick={() => openAddress(inp.address!)}
                              style={{ background: "none", border: 0, padding: 0, color: "var(--gold-2)", fontFamily: "var(--font-mono), monospace", wordBreak: "break-all" }}
                            >
                              {inp.address}
                            </button>
                          ) : (
                            <span className="mono">{shortHash(inp.prevTxId)}:{inp.vout}</span>
                          )}
                          {inp.value ? <strong>{fmtTlbt(inp.value)}</strong> : null}
                        </>
                      )}
                    </div>
                  ))}
                </div>
              </div>
              <div>
                <h3 style={{ margin: "0 0 8px" }}>{t.outputs} ({txView.outputs.length})</h3>
                <div className="list">
                  {txView.outputs.map((out) => (
                    <div className="item" key={out.n} style={{ flexDirection: "column", alignItems: "flex-start", gap: 4 }}>
                      <div style={{ display: "flex", justifyContent: "space-between", width: "100%", gap: 8 }}>
                        <span style={{ color: "var(--muted)", fontSize: 12 }}>#{out.n} ({out.scriptType ?? "p2pkh"})</span>
                        <strong>{fmtTlbt(out.value)}</strong>
                      </div>
                      {out.address ? (
                        <button
                          type="button"
                          onClick={() => openAddress(out.address!)}
                          style={{ background: "none", border: 0, padding: 0, color: "var(--gold-2)", fontFamily: "var(--font-mono), monospace", wordBreak: "break-all" }}
                        >
                          {out.address}
                        </button>
                      ) : null}
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {txView.hex ? (
              <div style={{ marginTop: 16 }}>
                <button type="button" className="btn ghost" onClick={() => setShowRaw((v) => !v)}>
                  {t.rawHex}
                </button>
                {showRaw ? (
                  <pre style={{ marginTop: 8, padding: 12, borderRadius: 10, background: "#0e141b", overflowX: "auto", fontSize: 12, wordBreak: "break-all", whiteSpace: "pre-wrap" }}>
                    {txView.hex}
                  </pre>
                ) : null}
              </div>
            ) : null}
          </section>
        ) : null}

        {/* ADDRESS DETAIL VIEW */}
        {addrView ? (
          <section className="card" style={{ marginBottom: 24 }}>
            <div style={{ marginBottom: 14 }}>
              <button type="button" className="btn ghost" onClick={clearDetail}>{t.backLatest}</button>
            </div>
            <h2 style={{ margin: "0 0 8px" }}>
              {t.addrTitle}{" "}
              <span className="ticker">{addrView.isscript ? "P2SH" : "P2PKH"}</span>
            </h2>
            <p className="mono" style={{ wordBreak: "break-all", color: "var(--gold-2)", margin: "0 0 16px" }}>
              {addrView.address}
            </p>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 12, marginBottom: 20 }}>
              <div className="card">
                <div className="label">{t.confirmed}</div>
                <strong style={{ fontSize: 18 }}>{fmtTlbt(addrView.confirmed)}</strong>
              </div>
              <div className="card">
                <div className="label">{t.pending}</div>
                <strong style={{ fontSize: 18 }}>{fmtTlbt(addrView.pending)}</strong>
              </div>
              <div className="card">
                <div className="label">{t.utxos}</div>
                <strong style={{ fontSize: 18 }}>{addrView.utxos.length}</strong>
              </div>
            </div>

            <h3 style={{ margin: "0 0 10px" }}>{t.history} ({addrView.history.length})</h3>
            <div className="list">
              {addrView.history.map((item) => (
                <div className="item" key={item.txid} style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
                  <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                    <button
                      type="button"
                      onClick={() => openTx(item.txid)}
                      style={{ background: "none", border: 0, padding: 0, color: "var(--gold-2)", fontFamily: "var(--font-mono), monospace", textAlign: "left" }}
                    >
                      {shortHash(item.txid, 14)}
                    </button>
                    <span style={{ fontSize: 12, color: "var(--muted)" }}>
                      {item.confirmed ? `#${item.height} · ${fmtTime(item.time)}` : t.unconfirmed}
                      {item.coinbase ? ` · Coinbase` : ""}
                    </span>
                  </div>
                  <strong style={{ color: item.net.startsWith("-") ? "var(--bad)" : "var(--ok)", fontFamily: "var(--font-mono), monospace" }}>
                    {item.net.startsWith("-") ? "" : "+"}
                    {fmtTlbt(item.net)}
                  </strong>
                </div>
              ))}
            </div>
          </section>
        ) : null}

        {/* LATEST BLOCKS & MEMPOOL */}
        {!blockView && !txView && !addrView && overview ? (
          <>
            <section className="card" style={{ marginBottom: 20 }}>
              <h2 style={{ margin: "0 0 12px" }}>{t.pendingTxs}</h2>
              {overview.mempool.length === 0 ? (
                <p style={{ margin: 0, color: "var(--muted)" }}>{t.noMempool}</p>
              ) : (
                <div className="list">
                  {overview.mempool.map((tx) => (
                    <div className="item" key={tx.txid} style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
                      <button
                        type="button"
                        onClick={() => openTx(tx.txid)}
                        style={{ background: "none", border: 0, padding: 0, color: "var(--gold-2)", fontFamily: "var(--font-mono), monospace" }}
                      >
                        {shortHash(tx.txid, 16)}
                      </button>
                      <span style={{ color: "var(--muted)", fontSize: 13 }}>
                        {tx.size} B · fee {fmtTlbt(tx.fee)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="card">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10, marginBottom: 14 }}>
                <h2 style={{ margin: 0 }}>{t.latestBlocks}</h2>
                <div style={{ display: "flex", gap: 8 }}>
                  <button type="button" className="btn ghost" disabled={offset === 0} onClick={() => setOffset((o) => Math.max(0, o - 25))}>
                    {t.prevPage}
                  </button>
                  <button
                    type="button"
                    className="btn ghost"
                    disabled={offset + 25 >= overview.totalBlocks}
                    onClick={() => setOffset((o) => o + 25)}
                  >
                    {t.nextPage}
                  </button>
                </div>
              </div>

              <div style={{ overflowX: "auto" }}>
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
                  <thead>
                    <tr style={{ textAlign: "left", color: "var(--muted)", borderBottom: "1px solid var(--line)" }}>
                      <th style={{ padding: "8px 6px" }}>{t.colHeight}</th>
                      <th style={{ padding: "8px 6px" }}>{t.colHash}</th>
                      <th style={{ padding: "8px 6px" }}>{t.colTime}</th>
                      <th style={{ padding: "8px 6px" }}>{t.colTxs}</th>
                      <th style={{ padding: "8px 6px" }}>{t.colReward}</th>
                      <th style={{ padding: "8px 6px" }}>{t.colNonce}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {overview.blocks.map((b) => (
                      <tr key={b.hash} style={{ borderBottom: "1px solid rgba(42,54,70,0.45)" }}>
                        <td style={{ padding: "10px 6px", fontWeight: 600 }}>
                          <button
                            type="button"
                            onClick={() => openBlock(String(b.height))}
                            style={{ background: "none", border: 0, padding: 0, color: "var(--gold)", fontWeight: 700 }}
                          >
                            #{b.height}
                          </button>
                        </td>
                        <td style={{ padding: "10px 6px", fontFamily: "var(--font-mono), monospace" }}>
                          <button
                            type="button"
                            onClick={() => openBlock(b.hash)}
                            style={{ background: "none", border: 0, padding: 0, color: "var(--gold-2)", fontFamily: "inherit" }}
                          >
                            {shortHash(b.hash, 10)}
                          </button>
                        </td>
                        <td style={{ padding: "10px 6px", color: "var(--muted)" }}>{fmtTime(b.time)}</td>
                        <td style={{ padding: "10px 6px" }}>{b.txCount}</td>
                        <td style={{ padding: "10px 6px", fontFamily: "var(--font-mono), monospace" }}>{fmtTlbt(b.reward)}</td>
                        <td style={{ padding: "10px 6px", fontFamily: "var(--font-mono), monospace", color: "var(--muted)" }}>{b.nonce}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        ) : null}
      </main>
    </div>
  );
}
