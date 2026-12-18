import assert from "node:assert/strict";
import { test } from "node:test";
import { GET as manifest } from "../src/app/manifest.json/route";
import { handle } from "../src/server/router";

const files: [string, RegExp][] = [
  ["talonbit-miner-windows.bat", /talonbit-miner\.ps1/],
  ["talonbit-miner-unix.sh", /npm run tlbt -- mine/],
  ["setup-mainnet-vps.sh", /docker compose up -d --build/],
  ["docker-compose.yml", /127\.0\.0\.1:3333:3333/],
];

test("os downloads de mineração e de mainnet respondem 200", async () => {
  for (const [name, needle] of files) {
    const res = await handle(new Request(`http://127.0.0.1/downloads/${name}`));
    assert.equal(res.status, 200, name);
    const text = await res.text();
    assert.match(text, needle, name);
    assert.match(res.headers.get("content-disposition") ?? "", new RegExp(name));
    if (name.endsWith(".sh")) assert.match(text, /^#!\/usr\/bin\/env bash/);
    if (name.endsWith(".bat")) assert.match(text, /TLBT Wallet Address|Endereco TLBT/);
    if (name.endsWith(".yml")) {
      assert.match(text, /18444:3456/);
      assert.match(text, /talonbit-data/);
      assert.match(text, /0\.0\.0\.0:3333:3333/);
    }
  }
  const head = await handle(new Request("http://127.0.0.1/downloads/talonbit-miner-windows.bat", { method: "HEAD" }));
  assert.equal(head.status, 200);
  assert.match(head.headers.get("content-disposition") ?? "", /talonbit-miner-windows\.bat/);
  assert.equal(head.headers.get("content-type"), "application/octet-stream");
  const missing = await handle(new Request("http://127.0.0.1/downloads/ausente.sh"));
  assert.equal(missing.status, 404);
  const slipped = await handle(new Request("http://127.0.0.1/downloads/talonbit-miner-unix.sh/extra"));
  assert.equal(slipped.status, 404);
});

test("os whitepapers em PDF e o manifesto do app respondem 200", async () => {
  for (const name of ["TalonBit-Whitepaper-PT.pdf", "TalonBit-Whitepaper-EN.pdf"]) {
    const res = await handle(new Request(`http://127.0.0.1/downloads/${name}`));
    assert.equal(res.status, 200, name);
    const bytes = Buffer.from(await res.arrayBuffer());
    assert.equal(bytes.subarray(0, 5).toString(), "%PDF-");
    assert.ok(bytes.length > 100_000, name);
    assert.equal(res.headers.get("content-type"), "application/pdf");
    assert.match(res.headers.get("content-disposition") ?? "", new RegExp(name.replaceAll(".", "\\.")));
  }
  const res = await manifest();
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type") ?? "", /manifest\+json/);
  const body = (await res.json()) as {
    name: string;
    short_name: string;
    theme_color: string;
    background_color: string;
    display: string;
    start_url: string;
    icons: { src: string; sizes: string; type: string }[];
  };
  assert.equal(body.name, "TalonBit (TLBT)");
  assert.equal(body.short_name, "TalonBit");
  assert.equal(body.theme_color, "#0b0f14");
  assert.equal(body.background_color, "#0b0f14");
  assert.equal(body.display, "standalone");
  assert.equal(body.start_url, "/");
  assert.ok(body.icons.some((icon) => icon.src === "/icons/icon-192.png" && icon.sizes === "192x192"));
  assert.ok(body.icons.some((icon) => icon.src === "/icons/icon-512.png" && icon.sizes === "512x512"));
});
