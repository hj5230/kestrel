// Foreground bash concurrency limiter + lightweight resource mutexes for commands with global locks
// (mutating git ops, package managers, and cargo). Independent commands run in parallel up to the user's limit.
import { stripWrappers } from "../permissions/bash";
import { parseShell } from "../shell";

const GIT_MUTATING = new Set([
  "add", "am", "apply", "bisect", "checkout", "cherry-pick", "clean", "clone", "commit",
  "fetch", "gc", "init", "merge", "mv", "pull", "push", "rebase", "reset", "restore",
  "revert", "rm", "stash", "submodule", "switch", "worktree",
]);

const GIT_READ_FLAGS = new Set(["-a", "--all", "-r", "--remotes", "-v", "-vv", "--verbose", "--list", "-l", "--show-current", "--contains", "--no-contains", "--merged", "--no-merged"]);
const GIT_FLAGS_WITH_ARG = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--super-prefix", "--config-env"]);

const PKG_MUTATING: Record<string, Set<string>> = {
  npm: new Set(["install", "i", "add", "remove", "rm", "uninstall", "un", "update", "up", "ci", "dedupe", "prune", "link", "unlink", "rebuild", "publish"]),
  pnpm: new Set(["install", "i", "add", "remove", "rm", "uninstall", "update", "up", "prune", "link", "unlink", "rebuild", "publish"]),
  yarn: new Set(["install", "add", "remove", "upgrade", "up", "link", "unlink", "publish"]),
  bun: new Set(["install", "i", "add", "remove", "rm", "update", "pm"]),
  cargo: new Set(["build", "b", "check", "c", "test", "t", "clippy", "doc", "install", "update", "fetch", "clean", "run", "r", "bench", "publish"]),
  brew: new Set(["install", "upgrade", "uninstall", "remove", "reinstall", "update", "cleanup", "tap", "untap", "link", "unlink"]),
  pip: new Set(["install", "uninstall"]),
  pip3: new Set(["install", "uninstall"]),
  uv: new Set(["add", "remove", "sync", "lock", "pip"]),
};

function gitSubcommand(words: string[]): { sub: string; rest: string[] } | null {
  let i = 1;
  while (i < words.length) {
    const w = words[i]!;
    if (w === "--") return null;
    if (GIT_FLAGS_WITH_ARG.has(w)) { i += 2; continue; }
    if (w.startsWith("-")) { i++; continue; }
    return { sub: w, rest: words.slice(i + 1) };
  }
  return null;
}

function isMutatingGit(words: string[]): boolean {
  const parsed = gitSubcommand(words);
  if (!parsed) return false;
  if (GIT_MUTATING.has(parsed.sub)) return true;
  if (parsed.sub === "branch" || parsed.sub === "tag") {
    return parsed.rest.some((a) => !GIT_READ_FLAGS.has(a) && !a.startsWith("--sort"));
  }
  return false;
}

function isMutatingPkg(words: string[]): boolean {
  const cmd = words[0];
  const set = cmd ? PKG_MUTATING[cmd] : undefined;
  if (!set) return false;
  const sub = words.slice(1).find((w) => !w.startsWith("-"));
  if (!sub) return cmd === "yarn"; // bare `yarn` runs install
  if (cmd === "uv" && sub === "pip") {
    const next = words.slice(words.indexOf(sub) + 1).find((w) => !w.startsWith("-"));
    return next === "install" || next === "uninstall" || next === "sync";
  }
  return set.has(sub);
}

/** Returns sorted resource lock keys needed by this command (e.g. ["git"], ["pkg"], or []). */
export function locksForCommand(command: string): string[] {
  const parsed = parseShell(command);
  if (!parsed) return [];
  const locks = new Set<string>();
  for (const sc of parsed) {
    const stripped = stripWrappers(sc);
    if (!stripped?.words.length) continue;
    const words = stripped.words;
    const bin = words[0]!;
    if (bin === "git" && isMutatingGit(words)) locks.add("git");
    else if (isMutatingPkg(words)) locks.add("pkg");
  }
  return [...locks].sort();
}

interface Waiter {
  resolve: () => void;
  reject: (err: Error) => void;
  cleanup?: () => void;
}

function createGate(capacity: () => number) {
  let active = 0;
  const queue: Waiter[] = [];

  const drain = () => {
    while (active < Math.max(1, capacity()) && queue.length > 0) {
      const next = queue.shift()!;
      active++;
      next.cleanup?.();
      next.resolve();
    }
  };

  return {
    async acquire(signal?: AbortSignal): Promise<() => void> {
      if (signal?.aborted) throw new Error("Command aborted by user");
      if (active < Math.max(1, capacity()) && queue.length === 0) {
        active++;
      } else {
        await new Promise<void>((resolve, reject) => {
          const waiter: Waiter = { resolve, reject };
          if (signal) {
            const onAbort = () => {
              const idx = queue.indexOf(waiter);
              if (idx >= 0) queue.splice(idx, 1);
              reject(new Error("Command aborted by user"));
            };
            signal.addEventListener("abort", onAbort, { once: true });
            waiter.cleanup = () => signal.removeEventListener("abort", onAbort);
          }
          queue.push(waiter);
        });
      }
      let released = false;
      return () => {
        if (released) return;
        released = true;
        active = Math.max(0, active - 1);
        drain();
      };
    },
  };
}

let currentLimit = 6;
const concurrencyGate = createGate(() => currentLimit);
const resourceGates = new Map<string, ReturnType<typeof createGate>>();

function resourceGate(key: string) {
  let g = resourceGates.get(key);
  if (!g) {
    g = createGate(() => 1);
    resourceGates.set(key, g);
  }
  return g;
}

/**
 * Acquires any required resource mutexes (in sorted order, before holding a concurrency slot so queued
 * git/pkg commands never starve independent commands), then a foreground concurrency slot, and runs `fn`.
 */
export async function runScheduledBash<T>(
  opts: { command: string; limit: number; signal?: AbortSignal },
  fn: () => Promise<T>,
): Promise<T> {
  currentLimit = Math.max(1, Math.min(16, Math.floor(opts.limit) || 6));
  const locks = locksForCommand(opts.command);
  const releases: (() => void)[] = [];
  try {
    for (const key of locks) releases.push(await resourceGate(key).acquire(opts.signal));
    releases.push(await concurrencyGate.acquire(opts.signal));
    return await fn();
  } finally {
    for (let i = releases.length - 1; i >= 0; i--) releases[i]!();
  }
}
