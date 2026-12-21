// Builds the standalone sidecar binary named for the target Rust triple (`src-tauri/binaries/kestrel-agent-<triple>[.exe]`).
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dir, "..");

function hostTriple(): string {
  const r = spawnSync("rustc", ["-vV"], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`rustc -vV failed: ${r.stderr || r.error?.message || "unknown error"}`);
  const m = /^host:\s+(\S+)/m.exec(r.stdout);
  if (!m) throw new Error("could not determine rustc host triple");
  return m[1];
}

const BUN_TARGETS: Record<string, string> = {
  "aarch64-apple-darwin": "bun-darwin-arm64",
  "x86_64-apple-darwin": "bun-darwin-x64",
  "x86_64-pc-windows-msvc": "bun-windows-x64",
  "aarch64-pc-windows-msvc": "bun-windows-arm64",
  "x86_64-unknown-linux-gnu": "bun-linux-x64",
  "aarch64-unknown-linux-gnu": "bun-linux-arm64",
};

const triple = process.argv[2] || process.env.TAURI_ENV_TARGET_TRIPLE || hostTriple();
const isWin = triple.includes("windows");
const outDir = path.join(ROOT, "src-tauri", "binaries");
fs.mkdirSync(outDir, { recursive: true });

const outFile = path.join(outDir, `kestrel-agent-${triple}${isWin ? ".exe" : ""}`);
const args = ["build", path.join(ROOT, "sidecar", "main.ts"), "--compile", "--minify", "--sourcemap=none"];
const bunTarget = BUN_TARGETS[triple];
if (bunTarget) args.push(`--target=${bunTarget}`);
args.push("--outfile", outFile);

const res = spawnSync(process.execPath, args, { cwd: ROOT, stdio: "inherit" });
if (res.status !== 0) process.exit(res.status ?? 1);
console.log(`built ${path.relative(ROOT, outFile)}`);
