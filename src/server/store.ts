import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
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

  async load(): Promise<string | null> {
    const rows = await sql<{ body: string }>("select body from chain_snapshot where id = $1", [this.id]);
    return rows[0]?.body ?? null;
  }

  async save(body: string): Promise<void> {
    await sql(
      `insert into chain_snapshot (id, body, updated_at) values ($1, $2, $3)
       on conflict (id) do update set body = excluded.body, updated_at = excluded.updated_at`,
      [this.id, body, Date.now()],
    );
  }
}
