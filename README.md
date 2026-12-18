# TalonBit (TLBT)

**Layer-1 SHA-256d Proof-of-Work Blockchain · Node · Wallet · Stratum Mining Pool**

Official Website: [https://talonbit.com](https://talonbit.com)  
Mining Pool: `stratum+tcp://pool.talonbit.com:3333`  
Whitepaper: [English (PDF)](https://talonbit.com/downloads/TalonBit-Whitepaper-EN.pdf) · [Português (PDF)](https://talonbit.com/downloads/TalonBit-Whitepaper-PT.pdf)  
Exchange & Node Integration Guide: [docs/EXCHANGE-INTEGRATION.md](docs/EXCHANGE-INTEGRATION.md)

---

## Languages / Idiomas

- [English](#english)
- [Português](#português)
- [Español](#español)

---

<a id="english"></a>
## English

### What is TalonBit (TLBT)?

**TalonBit (`TLBT`)** is an independent Layer-1 Proof-of-Work blockchain built in TypeScript and running 24/7 at **[talonbit.com](https://talonbit.com)**. It provides a complete peer-to-peer digital currency stack — full node, UTXO ledger, non-custodial wallet, block explorer, and Stratum mining pool — with transparent, auditable monetary rules enforced directly in code (`chainparams.ts`).

### Key Capabilities

- **Mining (CPU, GPU & ASIC):** Mine `TLBT` on Windows, macOS, Linux, or ASIC hardware connected to the public Stratum pool at `stratum+tcp://pool.talonbit.com:3333`. Ready-to-run miner scripts are included in `deploy/` (`talonbit-miner.ps1`, `talonbit-miner-windows.bat`, and `talonbit-miner-unix.sh`).
- **Non-Custodial Wallet:** Generate Base58Check P2PKH addresses (starting with `N`) and WIF keys (starting with `T`), sign transactions locally, and broadcast signed transactions without exposing private keys to the node.
- **Peer-to-Peer Network:** Nodes validate headers, SHA-256d proof-of-work, UTXO spending rules, and sync chain state across peers (default node port `18444`, HTTP API/console port `3456`, Stratum port `3333`).
- **Buy, Sell & Market Transparency:** Open-source consensus rules, fixed supply cap of **21,000,000 TLBT**, zero premine, and public block/transaction verification via the web console and REST/JSON-RPC APIs.

### Chain Parameters (`chainparams.ts`)

| Parameter | Value |
| --- | --- |
| Coin Name / Ticker | **TalonBit (`TLBT`)** |
| Consensus Algorithm | **SHA-256d Proof-of-Work** |
| Maximum Supply | **21,000,000 TLBT** (8 decimals) |
| Initial Block Reward | **50 TLBT** |
| Halving Interval | **210,000 blocks** |
| Target Block Time (current config) | **2 seconds** |
| Difficulty Adjustment | **Every 20 blocks** |
| Coinbase Maturity (current config) | **1 confirmation** |
| Address Prefix / Version Byte | `N` (`0x35`) · WIF `T` (`0xb3`) |
| Stratum Pool | `stratum+tcp://pool.talonbit.com:3333` (PPLNS, 40-share window) |
| Official Website | [https://talonbit.com](https://talonbit.com) |

### Quick Start — Mining

**Windows (PowerShell):**
```powershell
.deploy	alonbit-miner.ps1 -Address YOUR_TLBT_ADDRESS -Pool pool.talonbit.com -Port 3333
```
Or double-click `deploy/talonbit-miner-windows.bat`.

**macOS / Linux:**
```bash
bash deploy/talonbit-miner-unix.sh YOUR_TLBT_ADDRESS
```

### Self-Hosting a Node (Docker / VPS)

**Docker Compose:**
```bash
docker compose up -d --build
```

**Ubuntu VPS (one-step setup script):**
```bash
sudo bash deploy/setup-mainnet-vps.sh
```

**Local Development:**
```bash
npm install
npm run build
npm start
# Run test suite:
npm test
```

### Whitepapers & Documentation

- English Whitepaper (PDF): [https://talonbit.com/downloads/TalonBit-Whitepaper-EN.pdf](https://talonbit.com/downloads/TalonBit-Whitepaper-EN.pdf)
- Portuguese Whitepaper (PDF): [https://talonbit.com/downloads/TalonBit-Whitepaper-PT.pdf](https://talonbit.com/downloads/TalonBit-Whitepaper-PT.pdf)
- Exchange & Node Integration Technical Guide: [docs/EXCHANGE-INTEGRATION.md](docs/EXCHANGE-INTEGRATION.md)

---

<a id="português"></a>
## Português

### O que é a TalonBit (TLBT)?

A **TalonBit (`TLBT`)** é uma blockchain Layer-1 independente com consenso **Proof-of-Work SHA-256d**, operando 24 horas por dia em **[talonbit.com](https://talonbit.com)**. Ela reúne em um único repositório o nó completo, o livro-razão UTXO, carteira não custodial, explorador de blocos e pool de mineração Stratum, com regras monetárias transparentes e auditáveis definidas diretamente em `chainparams.ts`.

### O que a TalonBit faz

- **Mineração (CPU, GPU e ASIC):** Minere `TLBT` no Windows, macOS, Linux ou em equipamentos ASIC conectando-se à pool pública `stratum+tcp://pool.talonbit.com:3333`. Os scripts prontos ficam em `deploy/` (`talonbit-miner.ps1`, `talonbit-miner-windows.bat` e `talonbit-miner-unix.sh`).
- **Carteira Não Custodial:** Crie endereços P2PKH Base58Check (iniciados por `N`) e chaves WIF (iniciadas por `T`), assine transações localmente e transmita apenas a transação assinada para a rede.
- **Rede Peer-to-Peer:** Os nós validam cabeçalhos, prova de trabalho SHA-256d, regras de gasto de UTXOs e sincronizam blocos entre pares (porta do nó `18444`, console/API HTTP `3456`, Stratum `3333`).
- **Compra, Venda e Transparência de Mercado:** Código aberto, teto máximo fixo de **21.000.000 TLBT**, emissão por mineração e verificação pública de blocos e saldos pela interface web e pelas APIs REST/JSON-RPC.

### Como Rodar um Nó ou Minerar

- **Mineração Windows:** execute `deploy/talonbit-miner.ps1` ou `deploy/talonbit-miner-windows.bat`.
- **Mineração macOS / Linux:** execute `bash deploy/talonbit-miner-unix.sh SEU_ENDERECO_TLBT`.
- **Nó com Docker:** `docker compose up -d --build`.
- **VPS Ubuntu 24/7:** `sudo bash deploy/setup-mainnet-vps.sh`.
- **Whitepaper em Português (PDF):** [https://talonbit.com/downloads/TalonBit-Whitepaper-PT.pdf](https://talonbit.com/downloads/TalonBit-Whitepaper-PT.pdf)

---

<a id="español"></a>
## Español

### ¿Qué es TalonBit (TLBT)?

**TalonBit (`TLBT`)** es una blockchain Layer-1 independiente con consenso **Proof-of-Work SHA-256d**, activa 24/7 en **[talonbit.com](https://talonbit.com)**. Incluye nodo completo, libro contable UTXO, billetera sin custodia, explorador de bloques y pool de minería Stratum, con reglas monetarias abiertas y verificables en `chainparams.ts`.

### Funcionalidades Principales

- **Minería (CPU, GPU y ASIC):** Mina `TLBT` en Windows, macOS, Linux o hardware ASIC usando el pool público `stratum+tcp://pool.talonbit.com:3333`. Los scripts de minería están en `deploy/` (`talonbit-miner.ps1`, `talonbit-miner-windows.bat` y `talonbit-miner-unix.sh`).
- **Billetera Sin Custodia:** Genera direcciones Base58Check P2PKH (que comienzan con `N`) y claves WIF (que comienzan con `T`), firma transacciones localmente y envíalas a la red sin exponer tus claves privadas.
- **Red Peer-to-Peer:** Los nodos validan encabezados, prueba de trabajo SHA-256d y reglas UTXO, sincronizando la cadena con otros pares (puerto del nodo `18444`, consola/API HTTP `3456`, Stratum `3333`).
- **Compra, Venta y Transparencia:** Código abierto, suministro máximo fijo de **21.000.000 TLBT**, emisión por minería y verificación pública de bloques y transacciones.

### Inicio Rápido

- **Minería Windows:** ejecuta `deploy/talonbit-miner.ps1` o `deploy/talonbit-miner-windows.bat`.
- **Minería macOS / Linux:** ejecuta `bash deploy/talonbit-miner-unix.sh TU_DIRECCION_TLBT`.
- **Nodo con Docker:** `docker compose up -d --build`.
- **VPS Ubuntu 24/7:** `sudo bash deploy/setup-mainnet-vps.sh`.

---

## Contact / Contato / Contacto

- Website: [https://talonbit.com](https://talonbit.com)
- Email: `newenglandus@gmail.com`
- License: ISC
