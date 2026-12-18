import type { Metadata } from "next";
import { Suspense } from "react";
import { Explorer } from "./Explorer";

export const metadata: Metadata = {
  title: "TalonBit (TLBT) — Block Explorer",
  description: "Public TalonBit (TLBT) Layer-1 Proof-of-Work block explorer: inspect live blocks, transactions, mempool, and addresses.",
};

export default function ExplorerPage() {
  return (
    <Suspense fallback={<div style={{ padding: 32, color: "#93a0b0" }}>Loading TalonBit Explorer…</div>}>
      <Explorer />
    </Suspense>
  );
}
