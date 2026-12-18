import type { ChainParams } from "../../chainparams";
import type { Utxo } from "./chain";
import {
  createWallet,
  importWif,
  scriptForAddress,
  signTransaction,
  txidOf,
  type Transaction,
  type TxOutput,
  type WalletKeys,
} from "./coins";
import { parseCoins } from "./primitives";

export type { WalletKeys };
export { createWallet, importWif, parseCoins };

export function buildPayment(opts: {
  params: ChainParams;
  utxos: Pick<Utxo, "txid" | "vout" | "value" | "scriptPubKey">[];
  to: { address: string; value: bigint }[];
  changeAddress: string;
  fee: bigint;
  secret: Uint8Array;
}): Transaction {
  if (opts.to.length === 0) throw new Error("informe um destinatário");
  if (opts.fee < 0n) throw new Error("taxa inválida");
  let need = opts.fee;
  for (const output of opts.to) {
    if (output.value <= 0n) throw new Error("valor inválido");
    need += output.value;
  }
  const sorted = [...opts.utxos].sort((a, b) => (a.value < b.value ? -1 : a.value > b.value ? 1 : 0));
  const selected: typeof sorted = [];
  let have = 0n;
  for (const utxo of sorted) {
    selected.push(utxo);
    have += utxo.value;
    if (have >= need) break;
  }
  if (have < need) throw new Error("saldo insuficiente");
  const outputs: TxOutput[] = opts.to.map((output) => ({
    value: output.value,
    scriptPubKey: scriptForAddress(output.address, opts.params),
  }));
  let change = have - need;
  if (change > 0n && change < opts.params.dustSats) change = 0n;
  if (change > 0n) {
    outputs.push({ value: change, scriptPubKey: scriptForAddress(opts.changeAddress, opts.params) });
  }
  const unsigned: Transaction = {
    version: 1,
    inputs: selected.map((utxo) => ({
      prevTxId: utxo.txid,
      vout: utxo.vout,
      scriptSig: new Uint8Array(),
      sequence: 0xffffffff,
    })),
    outputs,
    locktime: 0,
  };
  return signTransaction(
    unsigned,
    selected.map(() => opts.secret),
    selected.map((utxo) => utxo.scriptPubKey),
  );
}

export function paymentTxid(tx: Transaction): string {
  return txidOf(tx);
}
