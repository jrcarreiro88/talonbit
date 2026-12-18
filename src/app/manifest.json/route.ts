import { readFile } from "node:fs/promises";
import path from "node:path";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const body = await readFile(path.join(process.cwd(), "public/manifest.json"));
  return new Response(new Uint8Array(body), {
    headers: {
      "content-type": "application/manifest+json; charset=utf-8",
      "cache-control": "private, no-store",
    },
  });
}
