/**
 * PARÂMETROS DA MOEDA
 * -------------------
 * TalonBit (TLBT) é a identidade oficial desta testnet. A política monetária
 * também fica aqui: recompensa, halving e dificuldade. Reinicie o nó depois
 * de alterar um destes valores.
 *
 * A política segue o Bitcoin: 21.000.000 de moedas, 8 casas decimais,
 * recompensa inicial de 50 e halving a cada 210.000 blocos. A dificuldade
 * inicial é de testnet (bloco em cerca de 1–3 segundos num núcleo de CPU).
 *
 * Tudo que mexe em saldo usa inteiros em satoshis (1 moeda = 100.000.000).
 * Não use ponto flutuante para valores.
 */

export const COIN = 100_000_000n;

export const CHAIN_PARAMS = {
  /** Nome oficial, exibido na interface e na CLI. */
  name: "TalonBit",
  /** Ticker oficial. */
  ticker: "TLBT",
  /** Unidade mínima. 8 casas, como o satoshi. */
  decimals: 8,
  coin: COIN,
  /** Teto de emissão: 21 milhões de moedas, em satoshis. */
  maxSupplySats: 21_000_000n * COIN,
  /** Recompensa inicial do bloco, em satoshis (50 moedas). */
  initialRewardSats: 50n * COIN,
  /**
   * Blocos entre halvings. 210.000 reproduz o Bitcoin e, com 50 moedas
   * de recompensa, a soma da série cabe em 21 milhões. Se reduzir este
   * número, a emissão total cai; o teto continua sendo exigido na validação.
   */
  halvingInterval: 210_000,
  /** Tempo alvo entre blocos, em segundos (testnet interativa). */
  targetBlockTimeSec: 2,
  /** A cada quantos blocos a dificuldade é recalculada. Bitcoin: 2016. */
  difficultyAdjustmentInterval: 20,
  /**
   * Dificuldade inicial (~800 mil hashes, cerca de 1–2 s em JS).
   * Formato compacto do Bitcoin (nBits).
   */
  initialBits: 0x1e14f8b5,
  /** Alvo mais fácil permitido (não fica trivial demais). */
  powLimitBits: 0x1e53e2d6,
  /** Alvo mais difícil permitido nesta testnet, para a demo não travar. */
  powFloorBits: 0x1e0431bd,
  /** Byte de versão Base58Check. Endereços P2PKH começam com N. */
  pubKeyHashVersion: 0x35,
  /** Byte de versão WIF. Chaves exportadas começam com T. */
  wifVersion: 0xb3,
  /** Confirmações para gastar a coinbase. Bitcoin: 100. Testnet: 1. */
  coinbaseMaturity: 1,
  /** Poeira: troco abaixo disso vira taxa. */
  dustSats: 546n,
  /** Taxa mínima de relay. Zero deixa a testnet livre para experiências. */
  minRelayFeeSats: 0n,
  maxMempoolTxs: 300,
  maxBlockTxs: 100,
  maxBlockBytes: 500_000,
  genesisTimestamp: 1_797_595_200,
  genesisMessage: "TalonBit/TLBT — testnet educacional — 18/dez/2026",
  minerTag: "/TalonBit/",
  /** Janela PPLNS (últimas N shares) usada para dividir a recompensa do pool. */
  pplnsWindow: 40,
  /** Shares cerca de 32× mais fáceis que o bloco, para o painel encher. */
  shareEaseFactor: 32,
  defaultHttpPort: 3456,
  defaultNodePort: 18444,
  defaultStratumPort: 3333,
  defaultWsPort: 18446,
  /** Pares fixos. A interface não aceita URL arbitrária (evita SSRF). */
  defaultPeers: [] as string[],
};

export type ChainParams = typeof CHAIN_PARAMS;

export function withParams(over: Partial<ChainParams> = {}): ChainParams {
  return { ...CHAIN_PARAMS, ...over };
}
