import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { sql } from "../lib/db";

export interface SnapshotStore {
  load(): Promise<string | null>;
  save(body: string): Promise<void>;
}

export class MemoryStore implements SnapshotStore {
  body: string | null = null;
  async load(): Promise<string | null> {
    return this.body;
  }
  async save(body: string): Promise<void> {
    this.body = body;
  }
}

export class JsonStore implements SnapshotStore {
  constructor(private file: string) {}

  async load(): Promise<string | null> {
    try {
      return await readFile(this.file, "utf8");
    } catch {
      return null;
    }
  }

  async save(body: string): Promise<void> {
    await mkdir(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    await writeFile(tmp, body);
    await rename(tmp, this.file);
  }
}

export class PgStore implements SnapshotStore {
  constructor(private id: number) {}

  // Snapshots are kept in a JSON file: rewriting the whole chain into PGlite on every
  // block made .pglite grow without bound (WAL never recycled) until the disk filled up.
  private file(): string {
    return "/opt/talonbit/data/chain-snapshot-" + this.id + ".json";
  }

  async load(): Promise<string | null> {
    try {
      return readFileSync(this.file(), "utf8");
    } catch {
      // First start after migration: fall back to the snapshot stored in PGlite.
    }
    const rows = await sql<{ body: string }>("select body from chain_snapshot where id = $1", [this.id]);
    return rows[0]?.body ?? null;
  }

  async save(body: string): Promise<void> {
    mkdirSync("/opt/talonbit/data", { recursive: true });
    const tmp = this.file() + "." + process.pid + ".tmp";
    writeFileSync(tmp, body, { mode: 0o600 });
    renameSync(tmp, this.file());
  }
}
