import { readFile } from "node:fs/promises";
import path from "node:path";

/** Nomes públicos. O caminho no disco não vem do visitante. */
const FILES: Record<string, string> = {
  "talonbit-miner.ps1": "deploy/talonbit-miner.ps1",
  "talonbit-miner-windows.bat": "deploy/talonbit-miner-windows.bat",
  "talonbit-miner-unix.sh": "deploy/talonbit-miner-unix.sh",
  "setup-mainnet-vps.sh": "deploy/setup-mainnet-vps.sh",
  "docker-compose.yml": "docker-compose.yml",
  "TalonBit-Whitepaper-PT.pdf": "public/downloads/TalonBit-Whitepaper-PT.pdf",
  "TalonBit-Whitepaper-EN.pdf": "public/downloads/TalonBit-Whitepaper-EN.pdf",
};

export function downloadNames(): string[] {
  return Object.keys(FILES);
}

export async function readDownload(name: string): Promise<{ body: Buffer; filename: string } | null> {
  const rel = FILES[name];
  if (!rel) return null;
  const body = await readFile(path.join(process.cwd(), rel));
  return { body, filename: name };
}
