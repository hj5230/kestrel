// Builds a compact, token-efficient accessibility tree snapshot with @e1/@e2 refs for interactive elements,
// and resolves @eN refs back to DOM coordinates / remote objects for reliable click, fill, and select actions.
import type { CdpClient } from "./cdp";

interface AxNode {
  nodeId: string;
  ignored?: boolean;
  role?: { value?: string };
  name?: { value?: string };
  value?: { value?: unknown };
  description?: { value?: string };
  properties?: { name: string; value?: { value?: unknown } }[];
  childIds?: string[];
  backendDOMNodeId?: number;
}

const INTERACTIVE_ROLES = new Set([
  "link",
  "button",
  "textbox",
  "searchbox",
  "combobox",
  "listbox",
  "option",
  "checkbox",
  "radio",
  "switch",
  "tab",
  "menuitem",
  "menuitemcheckbox",
  "menuitemradio",
  "slider",
  "spinbutton",
  "treeitem",
]);

const LANDMARK_ROLES = new Set([
  "heading",
  "navigation",
  "main",
  "banner",
  "contentinfo",
  "complementary",
  "dialog",
  "alertdialog",
  "form",
  "region",
  "table",
  "list",
  "listitem",
  "img",
]);

const SKIP_ROLES = new Set(["InlineTextBox", "LineBreak", "LayoutTable", "LayoutTableRow", "LayoutTableCell"]);

const clean = (s: unknown, max = 160) => {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > max ? t.slice(0, max - 1) + "…" : t;
};

const propOf = (node: AxNode, name: string) => node.properties?.find((p) => p.name === name)?.value?.value;

export interface SnapshotResult {
  text: string;
  refs: Map<string, number>;
  truncated: boolean;
  refCount: number;
}

export async function captureSnapshot(
  client: CdpClient,
  sessionId: string,
  opts: { maxChars?: number; signal?: AbortSignal } = {},
): Promise<SnapshotResult> {
  const maxChars = Math.max(1000, Math.min(opts.maxChars ?? 14_000, 40_000));
  await client.send("Accessibility.enable", undefined, { sessionId, signal: opts.signal }).catch(() => {});
  const { nodes = [] } = await client.send<{ nodes: AxNode[] }>("Accessibility.getFullAXTree", undefined, {
    sessionId,
    signal: opts.signal,
  });

  const byId = new Map<string, AxNode>();
  for (const n of nodes) byId.set(n.nodeId, n);
  const refs = new Map<string, number>();
  const lines: string[] = [];
  let chars = 0;
  let truncated = false;
  let refNum = 0;

  const pushLine = (line: string) => {
    if (chars + line.length + 1 > maxChars) {
      truncated = true;
      return false;
    }
    lines.push(line);
    chars += line.length + 1;
    return true;
  };

  const visit = (id: string, depth: number, ancestorName: string) => {
    if (truncated || depth > 24) return;
    const node = byId.get(id);
    if (!node) return;
    const role = String(node.role?.value ?? "");
    if (SKIP_ROLES.has(role)) return;

    const interactive = !node.ignored && INTERACTIVE_ROLES.has(role) && typeof node.backendDOMNodeId === "number";
    const name = clean(node.name?.value ?? "");
    const val = clean(node.value?.value ?? "", 120);
    const showStatic = !node.ignored && role === "StaticText" && name && name !== ancestorName;
    const showLandmark = !node.ignored && LANDMARK_ROLES.has(role) && (name || role === "dialog" || role === "alertdialog");

    let nextDepth = depth;
    let nextAncestor = ancestorName;

    if (interactive || showLandmark || showStatic) {
      const attrs: string[] = [];
      if (interactive) {
        const ref = `@e${++refNum}`;
        refs.set(ref, node.backendDOMNodeId!);
        attrs.push(ref);
      }
      if (role === "heading") {
        const level = propOf(node, "level");
        if (level) attrs.push(`level=${level}`);
      }
      if (val && val !== name) attrs.push(`value=${JSON.stringify(val)}`);
      if (propOf(node, "checked") === "true" || propOf(node, "checked") === true) attrs.push("checked");
      if (propOf(node, "selected") === true) attrs.push("selected");
      if (propOf(node, "expanded") === true) attrs.push("expanded");
      if (propOf(node, "disabled") === true) attrs.push("disabled");
      if (propOf(node, "required") === true) attrs.push("required");

      const indent = "  ".repeat(Math.min(depth, 8));
      const label = showStatic ? `text ${JSON.stringify(name)}` : `${role}${name ? ` ${JSON.stringify(name)}` : ""}`;
      const suffix = attrs.length ? ` [${attrs.join(" ")}]` : "";
      if (!pushLine(`${indent}- ${label}${suffix}`)) return;
      nextDepth = depth + 1;
      if (name) nextAncestor = name;
    }

    for (const cid of node.childIds ?? []) visit(cid, nextDepth, nextAncestor);
  };

  const root = nodes[0];
  if (root) visit(root.nodeId, 0, "");
  return { text: lines.join("\n"), refs, truncated, refCount: refNum };
}

/** Resolves a backendDOMNodeId to a Runtime remote object and scrolls it into view. */
export async function resolveBackendNode(client: CdpClient, sessionId: string, backendNodeId: number, signal?: AbortSignal) {
  await client.send("DOM.enable", undefined, { sessionId, signal }).catch(() => {});
  await client.send("DOM.scrollIntoViewIfNeeded", { backendNodeId }, { sessionId, signal }).catch(() => {});
  const { object } = await client.send<{ object: { objectId?: string } }>("DOM.resolveNode", { backendNodeId }, { sessionId, signal });
  if (!object?.objectId) throw new Error("Target element is no longer attached to the page; run browser_snapshot again.");
  return object.objectId;
}

/** Computes the clickable viewport center of an element via DOM.getBoxModel (falling back to JS bounding rect). */
export async function elementCenter(client: CdpClient, sessionId: string, backendNodeId: number, objectId: string, signal?: AbortSignal): Promise<{ x: number; y: number }> {
  try {
    const { model } = await client.send<{ model?: { content?: number[]; border?: number[] } }>(
      "DOM.getBoxModel",
      { backendNodeId },
      { sessionId, signal },
    );
    const quad = model?.border ?? model?.content;
    if (quad && quad.length >= 8) {
      const x = (quad[0]! + quad[2]! + quad[4]! + quad[6]!) / 4;
      const y = (quad[1]! + quad[3]! + quad[5]! + quad[7]!) / 4;
      if (Number.isFinite(x) && Number.isFinite(y) && (x > 0 || y > 0)) return { x, y };
    }
  } catch {}
  const res = await client.send<{ result?: { value?: { x: number; y: number; ok: boolean } } }>(
    "Runtime.callFunctionOn",
    {
      objectId,
      functionDeclaration: `function() {
        this.scrollIntoView({ block: 'center', inline: 'center' });
        const r = this.getBoundingClientRect();
        return { ok: r.width > 0 && r.height > 0, x: r.left + r.width / 2, y: r.top + r.height / 2 };
      }`,
      returnByValue: true,
    },
    { sessionId, signal },
  );
  const v = res.result?.value;
  if (!v?.ok) throw new Error("Target element has zero size or is hidden; run browser_snapshot again.");
  return { x: v.x, y: v.y };
}
