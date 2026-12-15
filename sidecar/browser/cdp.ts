// Minimal zero-dependency Chrome DevTools Protocol (CDP) client over Bun's native WebSocket.
// Supports flattened target sessions (sessionId), request timeouts, AbortSignal, and event listeners.
export interface CdpEvent {
  method: string;
  params: any;
  sessionId?: string;
}

interface Pending {
  resolve: (value: any) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
  cleanup?: () => void;
}

export class CdpClient {
  private ws: WebSocket;
  private nextId = 1;
  private pending = new Map<number, Pending>();
  private listeners = new Set<(ev: CdpEvent) => void>();
  private closed = false;

  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.addEventListener("message", (ev) => this.onMessage(String(ev.data)));
    ws.addEventListener("close", () => this.onClose(new Error("Browser debugging connection closed")));
    ws.addEventListener("error", () => this.onClose(new Error("Browser debugging connection error")));
  }

  static connect(wsUrl: string, timeoutMs = 10_000): Promise<CdpClient> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try { ws.close(); } catch {}
        reject(new Error(`Timed out connecting to browser CDP (${timeoutMs}ms)`));
      }, timeoutMs);
      ws.addEventListener("open", () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(new CdpClient(ws));
      }, { once: true });
      ws.addEventListener("error", () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(new Error(`Failed to connect to browser CDP at ${wsUrl}`));
      }, { once: true });
    });
  }

  isOpen(): boolean {
    return !this.closed && this.ws.readyState === WebSocket.OPEN;
  }

  send<T = any>(
    method: string,
    params?: Record<string, unknown>,
    opts: { sessionId?: string; timeoutMs?: number; signal?: AbortSignal } = {},
  ): Promise<T> {
    if (!this.isOpen()) return Promise.reject(new Error("Browser CDP connection is not open"));
    if (opts.signal?.aborted) return Promise.reject(new Error("Browser action aborted"));
    const id = this.nextId++;
    const timeoutMs = opts.timeoutMs ?? 20_000;
    const payload: Record<string, unknown> = { id, method };
    if (params) payload.params = params;
    if (opts.sessionId) payload.sessionId = opts.sessionId;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        const p = this.pending.get(id);
        if (!p) return;
        this.pending.delete(id);
        p.cleanup?.();
        reject(new Error(`CDP ${method} timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      let cleanup: (() => void) | undefined;
      if (opts.signal) {
        const onAbort = () => {
          const p = this.pending.get(id);
          if (!p) return;
          this.pending.delete(id);
          clearTimeout(p.timer);
          reject(new Error(`CDP ${method} aborted`));
        };
        opts.signal.addEventListener("abort", onAbort, { once: true });
        cleanup = () => opts.signal?.removeEventListener("abort", onAbort);
      }
      this.pending.set(id, { resolve, reject, timer, cleanup });
      try {
        this.ws.send(JSON.stringify(payload));
      } catch (e: any) {
        this.pending.delete(id);
        clearTimeout(timer);
        cleanup?.();
        reject(new Error(`CDP send failed: ${e?.message ?? e}`));
      }
    });
  }

  on(fn: (ev: CdpEvent) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  waitFor(predicate: (ev: CdpEvent) => boolean, timeoutMs = 10_000, signal?: AbortSignal): Promise<CdpEvent | null> {
    if (!this.isOpen() || signal?.aborted) return Promise.resolve(null);
    return new Promise((resolve) => {
      let done = false;
      const finish = (ev: CdpEvent | null) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        off();
        signal?.removeEventListener("abort", onAbort);
        resolve(ev);
      };
      const onAbort = () => finish(null);
      const timer = setTimeout(() => finish(null), timeoutMs);
      const off = this.on((ev) => {
        if (predicate(ev)) finish(ev);
      });
      signal?.addEventListener("abort", onAbort, { once: true });
    });
  }

  close() {
    if (this.closed) return;
    this.onClose(new Error("Browser CDP connection closed"));
    try { this.ws.close(); } catch {}
  }

  private onMessage(raw: string) {
    let msg: any;
    try { msg = JSON.parse(raw); } catch { return; }
    if (typeof msg.id === "number") {
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      clearTimeout(p.timer);
      p.cleanup?.();
      if (msg.error) p.reject(new Error(`CDP error ${msg.error.code ?? ""}: ${msg.error.message ?? JSON.stringify(msg.error)}`.trim()));
      else p.resolve(msg.result);
      return;
    }
    if (typeof msg.method === "string") {
      const ev: CdpEvent = { method: msg.method, params: msg.params, sessionId: msg.sessionId };
      for (const fn of this.listeners) {
        try { fn(ev); } catch {}
      }
    }
  }

  private onClose(err: Error) {
    if (this.closed) return;
    this.closed = true;
    for (const [, p] of this.pending) {
      clearTimeout(p.timer);
      p.cleanup?.();
      p.reject(err);
    }
    this.pending.clear();
    this.listeners.clear();
  }
}
