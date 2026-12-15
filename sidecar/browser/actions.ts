// Low-level CDP page actions: navigation, mouse/keyboard input, controlled-input fill, select, scroll, and eval.
import type { CdpClient } from "./cdp";
import { elementCenter, resolveBackendNode } from "./snapshot";

export function validateBrowserUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) throw new Error("URL cannot be empty.");
  const withScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed) ? trimmed : `https://${trimmed}`;
  let parsed: URL;
  try { parsed = new URL(withScheme); } catch { throw new Error(`Invalid URL: ${raw}`); }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Blocked URL scheme "${parsed.protocol}": only http:// and https:// are allowed.`);
  }
  return parsed.toString();
}

export async function readPageMeta(client: CdpClient, sessionId: string, signal?: AbortSignal): Promise<{ url: string; title: string }> {
  const res = await client.send<{ result?: { value?: { url: string; title: string } } }>(
    "Runtime.evaluate",
    { expression: "({ url: location.href, title: document.title })", returnByValue: true },
    { sessionId, signal },
  );
  return res.result?.value ?? { url: "about:blank", title: "" };
}

export async function sleep(ms: number, signal?: AbortSignal) {
  if (ms <= 0 || signal?.aborted) return;
  await new Promise<void>((resolve) => {
    const t = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      resolve();
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export async function waitForSettle(client: CdpClient, sessionId: string, ms = 400, signal?: AbortSignal) {
  await Promise.race([
    client.waitFor((ev) => ev.sessionId === sessionId && (ev.method === "Page.loadEventFired" || ev.method === "Page.frameStoppedLoading"), Math.max(ms, 1200), signal),
    sleep(ms, signal),
  ]);
  await sleep(Math.min(ms, 300), signal);
}

const KEY_CODES: Record<string, { code: string; keyCode: number; text?: string }> = {
  Enter: { code: "Enter", keyCode: 13, text: "\r" },
  Tab: { code: "Tab", keyCode: 9 },
  Escape: { code: "Escape", keyCode: 27 },
  Backspace: { code: "Backspace", keyCode: 8 },
  Delete: { code: "Delete", keyCode: 46 },
  Space: { code: "Space", keyCode: 32, text: " " },
  ArrowUp: { code: "ArrowUp", keyCode: 38 },
  ArrowDown: { code: "ArrowDown", keyCode: 40 },
  ArrowLeft: { code: "ArrowLeft", keyCode: 37 },
  ArrowRight: { code: "ArrowRight", keyCode: 39 },
  PageUp: { code: "PageUp", keyCode: 33 },
  PageDown: { code: "PageDown", keyCode: 34 },
  Home: { code: "Home", keyCode: 36 },
  End: { code: "End", keyCode: 35 },
};

export async function pressKey(client: CdpClient, sessionId: string, key: string, signal?: AbortSignal) {
  const info = KEY_CODES[key] ?? { code: key.length === 1 ? `Key${key.toUpperCase()}` : key, keyCode: key.length === 1 ? key.charCodeAt(0) : 0, text: key.length === 1 ? key : undefined };
  await client.send(
    "Input.dispatchKeyEvent",
    { type: info.text ? "keyDown" : "rawKeyDown", key, code: info.code, windowsVirtualKeyCode: info.keyCode, nativeVirtualKeyCode: info.keyCode, ...(info.text ? { text: info.text } : {}) },
    { sessionId, signal },
  );
  await client.send(
    "Input.dispatchKeyEvent",
    { type: "keyUp", key, code: info.code, windowsVirtualKeyCode: info.keyCode, nativeVirtualKeyCode: info.keyCode },
    { sessionId, signal },
  );
}

export async function clickNode(client: CdpClient, sessionId: string, backendNodeId: number, signal?: AbortSignal) {
  const objectId = await resolveBackendNode(client, sessionId, backendNodeId, signal);
  const { x, y } = await elementCenter(client, sessionId, backendNodeId, objectId, signal);
  await client.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y }, { sessionId, signal });
  await client.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 }, { sessionId, signal });
  await client.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 }, { sessionId, signal });
}

export async function hoverNode(client: CdpClient, sessionId: string, backendNodeId: number, signal?: AbortSignal) {
  const objectId = await resolveBackendNode(client, sessionId, backendNodeId, signal);
  const { x, y } = await elementCenter(client, sessionId, backendNodeId, objectId, signal);
  await client.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y }, { sessionId, signal });
}

/** Replaces an input/textarea/contenteditable value cleanly so React/Vue/Svelte controlled inputs react properly. */
export async function fillNode(client: CdpClient, sessionId: string, backendNodeId: number, value: string, replace: boolean, signal?: AbortSignal) {
  const objectId = await resolveBackendNode(client, sessionId, backendNodeId, signal);
  await client.send(
    "Runtime.callFunctionOn",
    {
      objectId,
      arguments: [{ value }, { value: replace }],
      functionDeclaration: `function(val, replace) {
        this.focus();
        if (this.isContentEditable) {
          if (replace) this.textContent = val;
          else this.textContent = (this.textContent || '') + val;
          this.dispatchEvent(new InputEvent('input', { bubbles: true, data: val }));
          return;
        }
        const proto = this.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
        const next = replace ? val : String(this.value ?? '') + val;
        if (setter) setter.call(this, next);
        else this.value = next;
        this.dispatchEvent(new Event('input', { bubbles: true }));
        this.dispatchEvent(new Event('change', { bubbles: true }));
      }`,
    },
    { sessionId, signal },
  );
}

export async function selectOption(client: CdpClient, sessionId: string, backendNodeId: number, value: string, signal?: AbortSignal): Promise<string> {
  const objectId = await resolveBackendNode(client, sessionId, backendNodeId, signal);
  const res = await client.send<{ result?: { value?: { ok: boolean; selected?: string; error?: string } } }>(
    "Runtime.callFunctionOn",
    {
      objectId,
      arguments: [{ value }],
      functionDeclaration: `function(wanted) {
        if (this.tagName !== 'SELECT') return { ok: false, error: 'Target is not a <select> element.' };
        const opts = Array.from(this.options);
        const match = opts.find(o => o.value === wanted) || opts.find(o => o.text.trim().toLowerCase() === wanted.trim().toLowerCase());
        if (!match) return { ok: false, error: 'No matching option for ' + JSON.stringify(wanted) };
        this.value = match.value;
        this.dispatchEvent(new Event('input', { bubbles: true }));
        this.dispatchEvent(new Event('change', { bubbles: true }));
        return { ok: true, selected: match.text.trim() || match.value };
      }`,
      returnByValue: true,
    },
    { sessionId, signal },
  );
  const out = res.result?.value;
  if (!out?.ok) throw new Error(out?.error ?? "Select failed");
  return out.selected ?? value;
}

export async function scrollPage(client: CdpClient, sessionId: string, direction: "up" | "down", amount = 600, signal?: AbortSignal) {
  const delta = direction === "up" ? -Math.abs(amount) : Math.abs(amount);
  await client.send(
    "Runtime.evaluate",
    { expression: `window.scrollBy({ top: ${delta}, behavior: 'instant' })`, returnByValue: true },
    { sessionId, signal },
  );
}

export async function navigateHistory(client: CdpClient, sessionId: string, delta: -1 | 1, signal?: AbortSignal) {
  const { currentIndex, entries = [] } = await client.send<{ currentIndex: number; entries: { id: number }[] }>(
    "Page.getNavigationHistory",
    undefined,
    { sessionId, signal },
  );
  const target = entries[currentIndex + delta];
  if (!target) throw new Error(delta < 0 ? "No previous page in tab history." : "No next page in tab history.");
  await client.send("Page.navigateToHistoryEntry", { entryId: target.id }, { sessionId, signal });
}
