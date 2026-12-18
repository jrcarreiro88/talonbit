import { CHAIN_PARAMS, withParams, type ChainParams } from "../chainparams";
import { Chain, assembleBlock, mineBlock } from "../src/core/chain";
import { createWallet, type WalletKeys } from "../src/core/coins";

/** Dificuldade minúscula para os testes terminarem na hora. */
export function testParams(over: Partial<ChainParams> = {}): ChainParams {
  return withParams({
    initialBits: 0x20040000,
    powLimitBits: 0x20040000,
    powFloorBits: 0x20010000,
    difficultyAdjustmentInterval: 1000,
    halvingInterval: CHAIN_PARAMS.halvingInterval,
    ...over,
  });
}

export function freshChain(over: Partial<ChainParams> = {}): { chain: Chain; params: ChainParams } {
  const params = testParams(over);
  return { chain: Chain.create(params), params };
}

export function wallet(params: ChainParams): WalletKeys {
  return createWallet(params);
}

export function mineTo(chain: Chain, address: string, extra = Uint8Array.of(1, 2, 3, 4)): ReturnType<typeof mineBlock> {
  const template = chain.makeTemplate();
  const block = mineBlock(assembleBlock(template, chain.params, address, extra));
  chain.submitBlock(block);
  return block;
}
