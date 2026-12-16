// Side-by-side read-only A/B metrics report comparing Group A (prod) vs Group B (~/.kestrel-ab-memory-v2).
import { Database } from "bun:sqlite";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const HOME = os.homedir();
const A_DB = path.join(HOME, "Library", "Application Support", "site.hj5230.kestrel", "kestrel.db");
const B_DB = path.join(HOME, ".kestrel-ab-memory-v2", "data", "kestrel.db");
const A_MEM = path.join(HOME, ".kestrel", "memory");
const B_MEM = path.join(HOME, ".kestrel-ab-memory-v2", "memory");
const REGULAR_CHAT_ID = "d24922093e754420";

function countNotes(dir: string): { total: number; oversized: number } {
  let total = 0, oversized = 0;
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.name.startsWith(".")) continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile() && e.name.endsWith(".md")) {
        total++;
        const raw = fs.readFileSync(p, "utf8");
        const body = raw.split("---\n", 3)[2] ?? raw;
        const limit = p.includes("/journal/") ? 3000 : 2000;
        if (body.trim().length > limit) oversized++;
      }
    }
  };
  if (fs.existsSync(dir)) walk(dir);
  return { total, oversized };
}

function summarizeDb(dbPath: string, memDir: string, label: string) {
  if (!fs.existsSync(dbPath)) {
    console.log(`\n=== ${label}: MISSING (${dbPath}) ===`);
    return;
  }
  const db = new Database(dbPath, { readonly: true });
  try {
    const rc = db.query(
      `SELECT COUNT(*) msgs, SUM(role='user') userTurns, SUM(role='toolResult') toolResults
       FROM messages WHERE session_id = ?`,
    ).get(REGULAR_CHAT_ID) as any;
    const usage = db.query(
      `SELECT COALESCE(SUM(input),0) inp, COALESCE(SUM(cache_read),0) cacheRead, COALESCE(SUM(output),0) outp, COALESCE(SUM(cost),0) cost
       FROM usage_events WHERE session_id = ?`,
    ).get(REGULAR_CHAT_ID) as any;
    const notes = countNotes(memDir);
    const cacheRatio = usage.inp + usage.cacheRead > 0 ? ((usage.cacheRead / (usage.inp + usage.cacheRead)) * 100).toFixed(1) : "0.0";
    const toolsPerTurn = rc.userTurns > 0 ? (rc.toolResults / rc.userTurns).toFixed(2) : "0.00";
    const costPerTurn = rc.userTurns > 0 ? (usage.cost / rc.userTurns).toFixed(3) : "0.000";

    console.log(`\n=== ${label} ===`);
    console.log(`  regular chat: ${rc.userTurns} user turns | ${rc.toolResults} tool results (${toolsPerTurn}/turn) | cacheRead=${cacheRatio}% | $${usage.cost.toFixed(2)} ($${costPerTurn}/turn)`);
    console.log(`  memory corpus: ${notes.total} notes (oversized: ${notes.oversized})`);

    const hasMemEvents = !!db.query("SELECT 1 FROM sqlite_master WHERE type='table' AND name='memory_events'").get();
    if (hasMemEvents) {
      const evCounts = db.query("SELECT event_type, COUNT(*) n FROM memory_events GROUP BY event_type ORDER BY n DESC").all() as any[];
      const runs = db.query("SELECT routine_id, status, COUNT(*) n, COALESCE(SUM(usage_cost),0) cost FROM routine_runs GROUP BY routine_id, status").all() as any[];
      console.log("  memory_events:", evCounts.map((r) => `${r.event_type}=${r.n}`).join(", ") || "(none)");
      console.log("  routine_runs:", runs.map((r) => `${r.routine_id}:${r.status}=${r.n}($${Number(r.cost).toFixed(4)})`).join(", ") || "(none)");
    }
  } finally {
    db.close();
  }
}

summarizeDb(A_DB, A_MEM, "Group A (Prod Control)");
summarizeDb(B_DB, B_MEM, "Group B (Memory v2 Treatment)");
