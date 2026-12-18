/**
 * PARÂMETROS DA MOEDA
 * -------------------
 * TalonBit (TLBT) é a identidade oficial desta rede Layer-1 Proof-of-Work.
 * A política monetária também fica aqui: recompensa, halving e dificuldade.
 * Reinicie o nó depois de alterar um destes valores.
 *
 * Política monetária: 21.000.000 de moedas, 8 casas decimais,
 * recompensa inicial de 50 TLBT e halving a cada 210.000 blocos.
 *
 * Tudo que mexe em saldo usa inteiros na menor unidade (1 TLBT = 100.000.000).
 * Não use ponto flutuante para valores.
 */

export const COIN = 100_000_000n;

export const CHAIN_PARAMS = {
  /** Nome oficial, exibido na interface e na CLI. */
  name: "TalonBit",
  /** Ticker oficial. */
  ticker: "TLBT",
  /** Unidade mínima: 8 casas decimais. */
  decimals: 8,
  coin: COIN,
  /** Teto de emissão: 21 milhões de moedas, na menor unidade. */
  maxSupplySats: 21_000_000n * COIN,
  /** Recompensa inicial do bloco, na menor unidade (50 TLBT). */
  initialRewardSats: 50n * COIN,
  /**
   * Blocos entre halvings. Com 210.000 blocos e 50 TLBT iniciais,
   * a soma da série cabe exatamente em 21 milhões de TLBT.
   */
  halvingInterval: 210_000,
  /** Tempo alvo entre blocos, em segundos. */
  targetBlockTimeSec: 2,
  /** A cada quantos blocos a dificuldade é recalculada. */
  difficultyAdjustmentInterval: 20,
  /**
   * Dificuldade inicial (~800 mil hashes) em formato compacto (nBits).
   */
  initialBits: 0x1e14f8b5,
  /** Alvo mais fácil permitido (não fica trivial demais). */
  powLimitBits: 0x1e53e2d6,
  /** Alvo mais difícil permitido neste perfil de rede. */
  powFloorBits: 0x1e0431bd,
  /** Byte de versão Base58Check para P2PKH. Endereços começam com N. */
  pubKeyHashVersion: 0x35,
  /** Byte de versão Base58Check para P2SH (scripts / timelock / atomic swaps). Endereços começam com S. */
  scriptHashVersion: 0x3f,
  /** Byte de versão WIF. Chaves exportadas começam com T. */
  wifVersion: 0xb3,
  /** Confirmações para gastar a coinbase. */
  coinbaseMaturity: 1,
  /** Poeira: troco abaixo disso vira taxa. */
  dustSats: 546n,
  /** Taxa mínima de relay. */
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
