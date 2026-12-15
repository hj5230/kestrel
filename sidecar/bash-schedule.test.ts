// Verifies parallel foreground bash execution, configurable concurrency limits, git/pkg resource mutexes, and abort handling.
import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as store from "./db";
import { closeSettingsFile } from "./db/settings-file";
import { createBashTool } from "./tools/bash";
import { locksForCommand, runScheduledBash } from "./tools/bash-schedule";
import type { ToolContext } from "./tools/types";

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("locksForCommand", () => {
  test("classifies mutating git and package-manager commands while keeping read-only commands lock-free", () => {
    expect(locksForCommand("git status")).toEqual([]);
    expect(locksForCommand("git -C /tmp log --oneline -n 5")).toEqual([]);
    expect(locksForCommand("git diff HEAD~1")).toEqual([]);
    expect(locksForCommand("git branch --show-current")).toEqual([]);
    expect(locksForCommand("git add -A")).toEqual(["git"]);
    expect(locksForCommand("git -C repo commit -m 'hi'")).toEqual(["git"]);
    expect(locksForCommand("git branch new-feat")).toEqual(["git"]);
    expect(locksForCommand("timeout 10 git push origin main")).toEqual(["git"]);

    expect(locksForCommand("bun test sidecar")).toEqual([]);
    expect(locksForCommand("bun run build")).toEqual([]);
    expect(locksForCommand("npm run check")).toEqual([]);
    expect(locksForCommand("bun install")).toEqual(["pkg"]);
    expect(locksForCommand("npm ci")).toEqual(["pkg"]);
    expect(locksForCommand("cargo test")).toEqual(["pkg"]);
    expect(locksForCommand("brew install ripgrep")).toEqual(["pkg"]);

    expect(locksForCommand("cargo build && git add .")).toEqual(["git", "pkg"]);
    expect(locksForCommand("python3 -c 'print(1)'")).toEqual([]);
  });
});

describe("runScheduledBash", () => {
  test("enforces concurrency cap while running independent commands in parallel", async () => {
    let active = 0;
    let peak = 0;
    await Promise.all(
      [1, 2, 3, 4].map((i) =>
        runScheduledBash({ command: `echo ${i}`, limit: 2 }, async () => {
          active++;
          peak = Math.max(peak, active);
          await delay(60);
          active--;
        }),
      ),
    );
    expect(peak).toBe(2);
  });

  test("serializes mutating git commands without blocking independent commands", async () => {
    let gitActive = 0;
    let gitPeak = 0;
    let independentRanDuringGit = false;

    const gitJob = (cmd: string) =>
      runScheduledBash({ command: cmd, limit: 4 }, async () => {
        gitActive++;
        gitPeak = Math.max(gitPeak, gitActive);
        await delay(80);
        gitActive--;
      });

    const p1 = gitJob("git add a.txt");
    const p2 = gitJob("git commit -m 'test'");
    const p3 = runScheduledBash({ command: "echo independent", limit: 4 }, async () => {
      await delay(20);
      if (gitActive === 1) independentRanDuringGit = true;
    });

    await Promise.all([p1, p2, p3]);
    expect(gitPeak).toBe(1);
    expect(independentRanDuringGit).toBe(true);
  });

  test("aborts a queued waiter immediately when AbortSignal fires", async () => {
    let releaseFirst!: () => void;
    const hold = new Promise<void>((r) => (releaseFirst = r));
    const first = runScheduledBash({ command: "git commit -m '1'", limit: 4 }, () => hold);
    await delay(10);

    const ac = new AbortController();
    const second = runScheduledBash({ command: "git commit -m '2'", limit: 4, signal: ac.signal }, async () => "never");
    ac.abort();
    await expect(second).rejects.toThrow("Command aborted by user");
    releaseFirst();
    await first;
  });
});

describe("createBashTool parallel integration", () => {
  test("does not set sequential executionMode, runs 3 bash calls concurrently, and validates bashConcurrency setting", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kestrel-bash-par-"));
    store.openDb(dir, true);
    try {
      expect(store.getSettings().bashConcurrency).toBe(6);
      expect(() => store.saveSettings({ bashConcurrency: 0 })).toThrow("Invalid setting");
      expect(() => store.saveSettings({ bashConcurrency: 99 })).toThrow("Invalid setting");
      store.saveSettings({ bashConcurrency: 3 });
      expect(store.getSettings().bashConcurrency).toBe(3);

      const ctx: ToolContext = {
        sessionId: "s_par",
        cwd: () => dir,
        settings: () => store.getSettings(),
        readFiles: new Map(),
        setTodos: () => {},
        runSubagent: async () => "",
        ask: async () => null,
      };
      const bash = createBashTool(ctx);
      expect((bash as any).executionMode).toBeUndefined();

      const t0 = Date.now();
      const results = await Promise.all([
        bash.execute("1", { command: "sleep 0.25 && echo one" }),
        bash.execute("2", { command: "sleep 0.25 && echo two" }),
        bash.execute("3", { command: "sleep 0.25 && echo three" }),
      ]);
      const elapsed = Date.now() - t0;
      expect(results.map((r) => (r.content[0] as any).text)).toEqual(["one", "two", "three"]);
      // 3x 250ms sequential would take >= 750ms; running in parallel finishes well under 650ms.
      expect(elapsed).toBeLessThan(650);
    } finally {
      closeSettingsFile();
      store.db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
