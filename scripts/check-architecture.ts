// Check import boundaries on parsed TypeScript, not formatting or comments. Read models expose read-only signals.
import { parse } from "@babel/parser";
import type { Node } from "@babel/types";
import path from "node:path";

const files = new Bun.Glob("{src,sidecar}/**/*.{ts,tsx}");
const violations: string[] = [];
const view = /^src\/(?:App\.tsx$|components\/|pages\/|hooks\/)/;
const viewInternals = /^src\/lib\/(?:api|store|events|attach|download|log-view)(?:\.|\/|$)/;
const allowedApplication = /^src\/lib\/application(?:\/index|\/state|\/preact)?(?:\.tsx?)?$/;

function resolve(file: string, spec: string) {
  if (spec.startsWith("@/")) return "src/" + spec.slice(2);
  if (spec.startsWith(".")) return path.posix.normalize(path.posix.join(path.posix.dirname(file), spec));
  return spec;
}

function inspect(file: string, node: Node, spec: string, names?: string[]) {
  const target = resolve(file, spec);
  const fail = (message: string) => violations.push(`${file}:${node.loc?.start.line ?? 1}: ${message} (${spec})`);
  if (view.test(file)) {
    if (viewInternals.test(target) || target.startsWith("@tauri-apps/") || target.startsWith("sidecar/"))
      fail("Use a registered application operation or a read model");
    if (target.startsWith("src/lib/application/") && !allowedApplication.test(target))
      fail("Import only the public application entry points");
  }
  if (file.startsWith("src/") && target.startsWith("sidecar/")) fail("UI and application code must use the process protocol");
  if (file.startsWith("sidecar/") && target.startsWith("src/")) fail("The agent cannot depend on the frontend");
  if (file.startsWith("sidecar/") && file !== "sidecar/model/inference.ts" && spec === "ai" &&
      (!names || names.some(n => n === "generateText" || n === "streamText"))) fail("Use the model inference boundary");
  if (/^sidecar\/(model|llm)\//.test(file) && target.startsWith("sidecar/agent/")) fail("Model adapters cannot depend on the agent loop");
}

function visit(file: string, node: Node) {
  // CSS rotation of an svg drifts off-centre in WebKit; the kit's Spinner turns its shape inside the SVG instead.
  const text = node.type === "StringLiteral" ? node.value : node.type === "TemplateElement" ? node.value.raw : "";
  if (text.includes("animate-spin")) violations.push(`${file}:${node.loc?.start.line ?? 1}: Use <Spinner> from components/ui/spinner, not animate-spin`);
  if (node.type === "ImportDeclaration") {
    if (node.importKind === "type") return;
    const runtime = node.specifiers.filter(s => s.type !== "ImportSpecifier" || s.importKind !== "type");
    if (!node.specifiers.length || runtime.length) {
      inspect(file, node, node.source.value, runtime.every(s => s.type === "ImportSpecifier")
        ? runtime.map(s => s.imported.type === "Identifier" ? s.imported.name : s.imported.value) : undefined);
    }
    return;
  }
  if (node.type === "ImportExpression" && node.source.type === "StringLiteral") inspect(file, node, node.source.value);
  if ((node.type === "ExportNamedDeclaration" || node.type === "ExportAllDeclaration") && node.source && node.exportKind !== "type")
    inspect(file, node, node.source.value);
  if (node.type === "CallExpression" && node.callee.type === "Identifier" && node.callee.name === "require" && node.arguments[0]?.type === "StringLiteral")
    inspect(file, node, node.arguments[0].value);
  for (const value of Object.values(node)) {
    if (Array.isArray(value)) {
      for (const child of value) if (child && typeof child.type === "string") visit(file, child);
    } else if (value && typeof value === "object" && typeof value.type === "string") visit(file, value);
  }
}

for await (const rawFile of files.scan()) {
  const file = rawFile.replace(/\\/g, "/");
  if (file.endsWith(".test.ts") || file.endsWith(".test.tsx") || file.endsWith(".d.ts")) continue;
  visit(file, parse(await Bun.file(rawFile).text(), {
    sourceType: "module", createImportExpressions: true, plugins: file.endsWith(".tsx") ? ["typescript", "jsx"] : ["typescript"],
  }));
}
if (violations.length) {
  console.error(violations.sort().join("\n"));
  process.exitCode = 1;
} else console.log("Architecture boundaries ok.");
