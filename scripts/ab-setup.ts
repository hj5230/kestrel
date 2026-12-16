// Builds an isolated Group B A/B profile at ~/.kestrel-ab-memory-v2 without modifying Group A prod data.
import { Database } from "bun:sqlite";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as store from "../sidecar/db";

const HOME = os.homedir();
const PROD_DATA = path.join(HOME, "Library", "Application Support", "site.hj5230.kestrel");
const PROD_MEM = path.join(HOME, ".kestrel", "memory");
const LIFE_PROFILE = path.join(HOME, "Code", "github", "life-profile", "docs");
const AB_ROOT = path.join(HOME, ".kestrel-ab-memory-v2");
const AB_DATA = path.join(AB_ROOT, "data");
const AB_MEM = path.join(AB_ROOT, "memory");
const REGULAR_CHAT_ID = "d24922093e754420";

const HANDOFF_MSG =
  "[系统迁移说明] 原先的 ~/Code/github/life-profile 外部文档仓库已经停用，后续请不要再去读取、编辑或同步该目录。" +
  "原 life-profile 中的全部个人经历、时间线、人物关系、互动边界与既有记忆，均已统一治理迁移进 Kestrel 新记忆系统" +
  "（含 self/person/setting/period/event/project/rule/knowledge 及后台日周月记）。" +
  "之后正常对话时请直接通过 memory_recall / memory_search / memory_read / memory_write 查阅和维护记忆，不需要前台手工维护外部 Markdown 档案。";

function statSnap(p: string) {
  if (!fs.existsSync(p)) return null;
  const st = fs.statSync(p);
  return { size: st.size, mtimeMs: st.mtimeMs };
}

function countMd(dir: string): number {
  let n = 0;
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.name.startsWith(".")) continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile() && e.name.endsWith(".md")) n++;
    }
  };
  if (fs.existsSync(dir)) walk(dir);
  return n;
}

function vacuumCopy(src: string, dst: string) {
  if (!fs.existsSync(src)) return;
  fs.rmSync(dst, { force: true });
  fs.rmSync(`${dst}-wal`, { force: true });
  fs.rmSync(`${dst}-shm`, { force: true });
  const ro = new Database(src, { readonly: true });
  try {
    ro.run(`VACUUM INTO '${dst.replace(/'/g, "''")}'`);
  } finally {
    ro.close();
  }
}

function copyMemoryDir(src: string, dst: string) {
  fs.rmSync(dst, { recursive: true, force: true });
  fs.mkdirSync(dst, { recursive: true, mode: 0o700 });
  const walk = (curSrc: string, curDst: string) => {
    fs.mkdirSync(curDst, { recursive: true, mode: 0o700 });
    for (const e of fs.readdirSync(curSrc, { withFileTypes: true })) {
      if (e.name.startsWith(".index-")) continue;
      const s = path.join(curSrc, e.name);
      const d = path.join(curDst, e.name);
      if (e.isDirectory()) walk(s, d);
      else if (e.isFile()) fs.copyFileSync(s, d);
    }
  };
  walk(src, dst);
}

fs.mkdirSync(AB_DATA, { recursive: true, mode: 0o700 });

const manifest = {
  createdAt: new Date().toISOString(),
  prodDb: statSnap(path.join(PROD_DATA, "kestrel.db")),
  prodSettings: statSnap(path.join(PROD_DATA, "settings.json")),
  prodMemoryNotes: countMd(PROD_MEM),
  lifeProfileDocs: countMd(LIFE_PROFILE),
};
fs.writeFileSync(path.join(AB_ROOT, "ab-manifest.json"), JSON.stringify(manifest, null, 2) + "\n");

console.log("1. Safely copying prod SQLite databases via read-only VACUUM INTO...");
vacuumCopy(path.join(PROD_DATA, "kestrel.db"), path.join(AB_DATA, "kestrel.db"));
vacuumCopy(path.join(PROD_DATA, "history.db"), path.join(AB_DATA, "history.db"));

const prodUploads = path.join(PROD_DATA, "uploads");
if (fs.existsSync(prodUploads)) {
  fs.rmSync(path.join(AB_DATA, "uploads"), { recursive: true, force: true });
  fs.cpSync(prodUploads, path.join(AB_DATA, "uploads"), { recursive: true });
}

console.log("2. Copying and patching Group B settings.json (prod untouched)...");
const settingsRaw = JSON.parse(fs.readFileSync(path.join(PROD_DATA, "settings.json"), "utf8"));
settingsRaw.memoryJournalBeta = true;
settingsRaw.memoryRoutineModel = "p_461ae7cbd752239e::gpt-6.2-sol";
settingsRaw.memoryDayStartHour = 4;
settingsRaw.memoryJournalIntervalHours = 4;
settingsRaw.memoryGovernanceHour = 4;
settingsRaw.remoteEnabled = false;
fs.writeFileSync(path.join(AB_DATA, "settings.json"), JSON.stringify(settingsRaw, null, 2) + "\n", { mode: 0o600 });

console.log("3. Copying memory notes and stripping life-profile directive + known junk...");
copyMemoryDir(PROD_MEM, AB_MEM);
for (const junk of [
  "projects/personal-records.md",
  "preferences/longer-output-request-2026-11-14.md",
  "projects/vps-curl-check-2026-10-28.md",
]) {
  fs.rmSync(path.join(AB_MEM, junk), { force: true });
}

// Normalize broken topic folder name
const brokenDir = path.join(AB_MEM, "hardware-2026-秋-macbook-pro-双线-m6-14-英寸");
if (fs.existsSync(brokenDir)) {
  const hwDir = path.join(AB_MEM, "hardware");
  fs.mkdirSync(hwDir, { recursive: true, mode: 0o700 });
  for (const f of fs.readdirSync(brokenDir)) {
    fs.renameSync(path.join(brokenDir, f), path.join(hwDir, f));
  }
  fs.rmdirSync(brokenDir);
}

console.log("4. Applying migration #13 on Group B DB and appending handoff user message to regular chat...");
process.env.KESTREL_MEMORY_DIR = AB_MEM;
store.openDb(AB_DATA, false);
const s = store.getSession(REGULAR_CHAT_ID);
if (!s) throw new Error(`Session ${REGULAR_CHAT_ID} not found in copied DB!`);
const existing = store.loadMessages(REGULAR_CHAT_ID);
const last = existing.at(-1)?.message;
const alreadyAdded = last?.role === "user" && typeof last.content === "string" && last.content.includes("[系统迁移说明]");
if (!alreadyAdded) {
  const stored = store.appendMessage(REGULAR_CHAT_ID, { role: "user", content: HANDOFF_MSG, timestamp: Date.now() });
  console.log(`   Appended handoff user msg at seq=${stored.seq}`);
} else {
  console.log("   Handoff user msg already present.");
}

// Ensure configured routine model exists in copied DB; fallback to gemini-4-neon if not
if (!store.getModel("p_461ae7cbd752239e", "gpt-6.2-sol")) {
  store.saveSettings({ memoryRoutineModel: "p_2e6da1dcf498ed49::gemini-4-neon" });
}

console.log(`Setup complete. Group B root: ${AB_ROOT} (${countMd(AB_MEM)} notes copied).`);
