// Gives Kestrel Dev a snapshot of the installed app's database, so providers and real sessions are there to try
// changes on. The installed app's files are only read; the copy goes to Kestrel Dev's own folder.
// Usage: bun scripts/dev-seed.ts [--force]
import { Database } from "bun:sqlite";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const support = path.join(os.homedir(), "Library", "Application Support");
const source = path.join(support, "site.hj5230.kestrel", "kestrel.db");
const targetDir = path.join(support, "site.hj5230.kestrel.dev");
const target = path.join(targetDir, "kestrel-dev.db");

if (!fs.existsSync(source)) throw new Error(`no database at ${source}`);
if (fs.existsSync(target) && !process.argv.includes("--force")) {
  console.log(`${target} already exists; pass --force to replace it (quit Kestrel Dev first)`);
  process.exit(0);
}
fs.mkdirSync(targetDir, { recursive: true });
for (const f of [target, `${target}-wal`, `${target}-shm`]) fs.rmSync(f, { force: true });
const db = new Database(source, { readonly: true });
try {
  db.run(`VACUUM INTO '${target.replace(/'/g, "''")}'`);
} finally {
  db.close();
}
// The installed app owns the phone listener; the copy must not try to take the same port.
const copy = new Database(target);
try {
  const row = copy.query("SELECT value FROM meta WHERE key = 'settings'").get() as { value: string } | null;
  if (row) copy.run("UPDATE meta SET value = ? WHERE key = 'settings'", [JSON.stringify({ ...JSON.parse(row.value), remoteEnabled: false })]);
} finally {
  copy.close();
}
console.log(`copied ${source} to ${target} (phone listener off)`);
