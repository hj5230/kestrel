// Exercise the real agent entry point over a private Unix socket, with no user data or model requests.
import { expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { Database } from "bun:sqlite";
import type { ServerEvent, SessionInfo } from "../../shared/protocol";

const entry = path.resolve(import.meta.dir, "../main.ts");

async function start(dir: string, socket: string, token: string) {
  const executable = process.env.KESTREL_TEST_AGENT_BINARY;
  const argv = executable ? [executable] : [process.execPath, entry];
  const child = Bun.spawn([...argv, "--dev", "--socket", socket, "--native-ipc", "--data-dir", dir, "--token", token, "--watch-stdin"], {
    env: { ...process.env, HOME: dir, SHELL: "/bin/sh", KESTREL_MEMORY_DIR: path.join(dir, "memory") },
    stdin: "pipe", stdout: "pipe", stderr: "ignore",
  });
  const reader = child.stdout.pipeThrough(new TextDecoderStream()).getReader();
  const readiness = async () => {
    let text = "";
    while (true) {
      const { value, done } = await reader.read();
      if (done) throw new Error(`Agent exited before readiness (${await child.exited})`);
      text += value;
      const line = text.split("\n").find(l => l.startsWith("KESTREL_READY ") && l.endsWith("}"));
      if (line) return JSON.parse(line.slice("KESTREL_READY ".length));
    }
  };
  const timeout = AbortSignal.timeout(10000);
  try {
    const ready = await Promise.race([readiness(), new Promise<never>((_, reject) => timeout.addEventListener("abort", () => reject(new Error("Agent did not start")), { once: true }))]);
    // Bun omits `port` for a Unix listener. No TCP endpoint or token is advertised.
    expect(ready).toEqual({});
  } catch (error) {
    child.kill();
    await child.exited;
    throw error;
  } finally { void reader.cancel().catch(() => {}); }
  return child;
}

test.skipIf(process.platform === "win32")("private agent IPC supports auth, RPC, uploads, events and process replacement", async () => {
  const dir = fs.mkdtempSync("/tmp/kestrel-ipc-test-");
  const socket = path.join(dir, "agent.sock");
  const token = crypto.randomUUID();
  const request = (endpoint: string, init: RequestInit = {}, bearer: string = token) => fetch(`http://localhost${endpoint}`, {
    ...init, unix: socket, signal: AbortSignal.timeout(4500), headers: { ...init.headers, "x-kestrel-token": bearer },
  });
  const rpc = async <T>(method: string, params: unknown = {}) => {
    const res = await request("/rpc", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ method, params }) });
    const payload = await res.json() as { result: T; error?: string };
    if (payload.error) throw new Error(payload.error);
    return payload.result;
  };
  let child: Awaited<ReturnType<typeof start>> | undefined;
  try {
    fs.writeFileSync(path.join(dir, "models-dev.json"), JSON.stringify({ fetchedAt: Date.now(), catalog: {} }));
    child = await start(dir, socket, token);
    const pid = child.pid;
    expect((await request("/health", {}, "wrong-token")).status).toBe(401);
    expect((await request(`/health?token=${token}`, {}, "")).status).toBe(401);
    expect((await request("/health", { method: "OPTIONS" })).headers.get("access-control-allow-origin")).toBeNull();
    await expect(rpc("constructor")).rejects.toThrow("unknown method");
    expect((await rpc<{ dataDir: string }>("app.info")).dataDir).toBe(dir);
    const events = await request("/ipc/events");
    expect(events.headers.get("content-type")).toContain("application/x-ndjson");
    const reader = events.body!.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = "";
    async function nextEvent(): Promise<ServerEvent> {
      while (!buffer.includes("\n")) {
        const chunk = await reader.read();
        if (chunk.done) throw new Error("Event stream ended");
        buffer += chunk.value;
      }
      const pos = buffer.indexOf("\n");
      const line = buffer.slice(0, pos);
      buffer = buffer.slice(pos + 1);
      return line ? JSON.parse(line) : nextEvent();
    }
    expect((await nextEvent()).type).toBe("mcp_status");
    const session = await rpc<SessionInfo>("sessions.create", { title: "IPC fixture", cwd: dir });
    let event = await nextEvent();
    while (event.type !== "session_updated") event = await nextEvent();
    expect(event.session.id).toBe(session.id);
    await reader.cancel();
    const form = new FormData();
    form.set("sessionId", session.id);
    form.set("file", new File(["sample bytes"], "附件.txt", { type: "text/plain" }));
    const upload = await request("/upload", { method: "POST", body: form });
    expect(upload.status).toBe(200);
    const attachment = await upload.json() as { path: string; name: string };
    expect(attachment.name).toBe("附件.txt");
    expect(fs.readFileSync(attachment.path, "utf8")).toBe("sample bytes");
    child.stdin.end();
    expect(await child.exited).toBe(0);
    await expect(request("/health")).rejects.toThrow();
    child = await start(dir, socket, token);
    expect(child.pid).not.toBe(pid);
    expect((await rpc<SessionInfo[]>("sessions.list")).map(s => s.id)).toEqual([session.id]);
    const db = new Database(path.join(dir, "kestrel-dev.db"), { readonly: true });
    try { expect(db.query("SELECT count(*) AS count FROM sessions").get()).toEqual({ count: 1 }); } finally { db.close(); }
  } finally {
    if (child && child.exitCode === null) { child.kill(); await child.exited; }
    fs.rmSync(dir, { recursive: true, force: true });
  }
}, 25000);
