type Bucket = { count: number; reset: number };

const buckets = new Map<string, Bucket>();

/** Janela fixa em memória. Devolve false quando o limite da chave estourou. */
export function takeLimit(key: string, limit: number, windowMs: number, now = Date.now()): boolean {
  const current = buckets.get(key);
  if (!current || now >= current.reset) {
    buckets.set(key, { count: 1, reset: now + windowMs });
    return true;
  }
  if (current.count >= limit) return false;
  current.count += 1;
  return true;
}

export function resetLimits(): void {
  buckets.clear();
}

/** Uma chamada de mineração no HTTP usa no máximo duas threads e um bloco. */
export function apiMineBudget(threads: number, _blocks: number): { threads: number; blocks: number } {
  const width = Number.isFinite(threads) ? Math.floor(threads) : 1;
  return { threads: Math.max(1, Math.min(2, width)), blocks: 1 };
}

/** A simulação da pool fica abaixo de um segundo e meio de CPU. */
export function apiPoolBudget(ms: number): number {
  const asked = Number.isFinite(ms) ? Math.floor(ms) : 800;
  return Math.max(200, Math.min(1_200, asked || 800));
}
