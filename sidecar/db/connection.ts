// The SQLite connection every store module shares, opened once at startup with the schema brought up to date.
import { Database } from "bun:sqlite";
import fs from "node:fs";
import path from "node:path";
import { MIGRATIONS } from "./migrations";
import { logger } from "../log";

const log = logger("db");

export let db: Database;
export let dbPath = "";
let open = false;
export const isDbOpen = () => open;

export function importLegacyDb(dataDir: string, target: string, dev: boolean) {
  if (fs.existsSync(target)) return;
  const legacy = path.join(path.dirname(dataDir), "com.zhaoshangqi.helm", dev ? "helm-dev.db" : "helm.db");
  if (!fs.existsSync(legacy)) return;
  const old = new Database(legacy);
  try {
    old.run(`VACUUM INTO '${target.replace(/'/g, "''")}'`);
  } finally {
    old.close();
  }
}

export function closeConnection() {
  open = false;
  try {
    db?.close();
  } catch {}
}

export function connect(dataDir: string, dev: boolean) {
  closeConnection();
  fs.mkdirSync(dataDir, { recursive: true });
  dbPath = path.join(dataDir, dev ? "kestrel-dev.db" : "kestrel.db");
  importLegacyDb(dataDir, dbPath, dev);
  db = new Database(dbPath, { create: true, strict: true });
  db.run("PRAGMA journal_mode = WAL");
  db.run("PRAGMA foreign_keys = ON");
  db.run("PRAGMA busy_timeout = 5000");
  db.run("CREATE TABLE IF NOT EXISTS _migrations (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL)");
  const done = new Set((db.query("SELECT version FROM _migrations").all() as { version: number }[]).map((r) => r.version));
  MIGRATIONS.forEach((sql, i) => {
    const v = i + 1;
    if (done.has(v)) return;
    log.info("applying migration", { version: v });
    db.transaction(() => {
      db.run(sql);
      db.run("INSERT INTO _migrations (version, applied_at) VALUES (?, ?)", [v, Date.now()]);
    })();
  });
  try {
    fs.chmodSync(dbPath, 0o600);
  } catch {}
  const stuck = db.run("UPDATE sessions SET status = 'idle' WHERE status IN ('running', 'waiting')");
  if (stuck.changes) log.warn("sessions were still running at the last shutdown", { count: stuck.changes });
  open = true;
  log.info("database opened", { path: dbPath, migrations: MIGRATIONS.length, applied: done.size });
}

export const json = <T>(s: string | null | undefined, fallback: T): T => {
  if (!s) return fallback;
  try {
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
};
