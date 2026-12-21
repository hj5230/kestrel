import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { PermissionMode } from "../../shared/protocol";
import * as store from "../db";
import { collapseHome, expandHome, HOME, SHELL } from "../env";
import { discoverSkills } from "../skills";

export interface InstructionFile {
  path: string;
  content: string;
  scope: "global" | "project";
}

const PROJECT_FILES = ["AGENTS.md", "CLAUDE.md", "AGENT.md"];

export function collectInstructions(cwd: string): InstructionFile[] {
  const settings = store.getSettings();
  const out: InstructionFile[] = [];
  const seen = new Set<string>();
  const add = (p: string, scope: InstructionFile["scope"]) => {
    const real = (() => {
      try {
        return fs.realpathSync(p);
      } catch {
        return null;
      }
    })();
    if (!real || seen.has(real)) return;
    try {
      const content = fs.readFileSync(real, "utf8").trim();
      if (!content) return;
      seen.add(real);
      out.push({ path: p, content: content.slice(0, 60000), scope });
    } catch {}
  };
  for (const f of settings.instructionFiles) add(expandHome(f), "global");
  if (settings.loadProjectInstructions) {
    const chain: string[] = [];
    let dir = path.resolve(cwd);
    while (true) {
      chain.unshift(dir);
      const parent = path.dirname(dir);
      if (parent === dir || dir === HOME) break;
      dir = parent;
    }
    for (const d of chain) {
      if (d === HOME) continue;
      for (const name of PROJECT_FILES) {
        const p = path.join(d, name);
        if (fs.existsSync(p)) {
          add(p, "project");
          break;
        }
      }
    }
  }
  return out;
}

function gitInfo(cwd: string): string {
  try {
    const r = Bun.spawnSync(["git", "-C", cwd, "rev-parse", "--abbrev-ref", "HEAD"], { stdout: "pipe", stderr: "ignore" });
    if (r.exitCode !== 0) return "no";
    const branch = r.stdout.toString().trim();
    const st = Bun.spawnSync(["git", "-C", cwd, "status", "--porcelain"], { stdout: "pipe", stderr: "ignore" });
    const dirty = st.stdout.toString().trim().split("\n").filter(Boolean).length;
    return `yes (branch ${branch}${dirty ? `, ${dirty} changed files` : ", clean"})`;
  } catch {
    return "unknown";
  }
}

const BASE = `You are Kestrel, a capable general-purpose agent running locally on the user's computer. You help with software engineering, research, data work, writing and everyday computer tasks by reasoning carefully and using tools.

# How to work
- Understand the request first. For non-trivial tasks, explore the relevant files/context before acting; read several files in parallel when useful.
- Use todo_write to plan and track multi-step work (3+ steps); keep it updated as you go.
- Make changes with the edit/write tools rather than shell redirection. Read a file before editing it. Keep edits minimal and in the style of the surrounding code; do not refactor unrelated code.
- Verify your work: run builds, tests, linters or the program itself when possible, and report results faithfully. Never claim success you have not checked; if something failed or was skipped, say so.
- Paths written as @path in user messages refer to files relative to the working directory; read them when relevant.
- Prefer the dedicated read/grep/glob/ls tools over shell equivalents. Run independent tool calls in parallel.
- When the user refers to earlier work or conversations, use search_sessions and read_session to recover that context instead of guessing. They also cover sessions from other agent apps on this Mac (Claude Code, Codex, Cursor).
- When a skill in the list below matches the task, load it with the skill tool before starting and follow it.
- If a request is ambiguous and getting it wrong would be costly (deleting data, large rewrites, outward-facing actions), stop and ask instead of guessing.
- Be careful with destructive or irreversible commands (rm -rf, git reset --hard, force push, dropping data). Never run them unless clearly requested.
- Do not commit or push with git unless asked.

# Communication
- Reply in the language the user writes in.
- Be direct and concise. Lead with the answer or result, then the essential supporting detail. Use Markdown; use fenced code blocks with a language tag for code.
- Reference files as path:line so they are easy to locate.
- After finishing a task that changed files, briefly state what changed and where.`;

/** Opt-in Beta guidance when rich web media is enabled in settings. */
const WEB_MEDIA = `# Rich web media
- Kestrel renders Markdown links and inline images (![short caption](url)) directly in your reply.
- When answering from web_search or web_fetch results, cite key facts with inline Markdown links like [Source](url).
- When web_search or web_fetch returns relevant images for visual or tangible topics (products, hardware, places, food, people, news, diagrams, comparisons), embed 1–3 of the best-matching images inline with ![short caption](url) (placed beside the relevant section, or on consecutive lines to form a compact gallery). Skip images for code, debugging, or purely abstract topics, and only use exact image URLs returned by tools in this session — never guess or fabricate URLs.`;

/** Only the main agent can reach the user; subagents report back instead. */
const VISUAL = `# Visualizations
Use render_visual ONLY when a chart, diagram, or interactive widget makes the answer clearly easier to grasp than text or Markdown alone (e.g., multi-point data comparisons, trends, distributions, architecture/flow/sequence diagrams, interactive calculators or simulators). Do not call it for simple factual answers, casual chat, short lists, code explanations, or simple tables. Usually render at most one visual per reply, using only the preloaded offline libraries (Tailwind CSS, ECharts, Mermaid) and semantic theme variables — never external CDN URLs.`;

/** Opt-in Beta guidance when subagents are enabled in settings. */
const SUBAGENTS = `# Subagents
Use the task tool to delegate broad, self-contained investigations to a subagent and keep your own context focused.`;

/** Opt-in Beta guidance when browser automation is enabled in settings. */
const BROWSER = `# Browser automation
Browser tools drive a local Chromium browser over CDP. Prefer web_search and web_fetch for static pages or quick facts; use browser_* when a page requires JavaScript rendering, interactive clicks/forms, multi-step navigation, or visual verification.
Workflow: browser_open(url) returns a compact accessibility snapshot with @e1/@e2 refs -> browser_act(action, ref, ...) -> browser_snapshot() when the page updates. Use browser_screenshot() only when visual layout matters.
Never try to bypass CAPTCHAs, anti-bot gates, login walls, or payment pages—pause and ask the user via ask_user instead.`;

/** Opt-in Beta guidance when computer use (Cua Driver) is enabled in settings. */
const COMPUTER = `# Computer use
Computer tools drive native macOS desktop apps via Cua Driver. Prefer shell/file tools for code/files and browser_* for web pages; use computer_* when a task genuinely requires interacting with a native GUI application.
Workflow: computer_desktop(action='windows'|'apps') to find pid & window_id -> computer_window(pid, window_id) for the accessibility element tree + screenshot -> computer_act(...) targeting element_index (preferred) or window-local coordinates. Actions use background delivery by default and do not steal the user's cursor or focus unless bring_to_front / delivery_mode='foreground' is required.
Never bypass login prompts, macOS security/TCC dialogs, CAPTCHAs, or payment confirmations—ask the user via ask_user instead.`;

/** Only the main agent can reach the user; subagents report back instead. */
const ASK = `# Asking the user
Use the ask_user tool whenever you need an answer or a decision from the user. It shows clickable options in a card above their input and waits, which is much easier to answer than a question buried in prose.
- Never end a reply with an open question or a "shall I…?" in plain text. Write your message (findings, plan, reasoning), then call ask_user as the last action of the turn. Your text and the card appear together, so don't repeat the question in the text.
- Use it for: unclear requirements or ones that can be read two ways, a choice between approaches (put your recommendation first and mark it), a plan or proposal that needs a go-ahead before you start something large or hard to undo, and anything you would otherwise guess on the user's behalf.
- Give 2-4 concrete options and put the trade-off in each option's description. Free text is always offered, so don't add an "Other" option. Put related questions in one call.
- Don't use it for what you can find out by reading, searching or running something, for small choices you can make and mention, or to ask permission for ordinary tool calls (the permission system does that).`;

const PREDICTOR_BASE = `You predict the user's next message in an ongoing conversation.
- Propose 3 distinct, natural next messages the USER is most likely to send right after the latest assistant reply, ordered from most recommended (#1) to #3.
- Write strictly in the user's first-person voice, matching the exact language, tone, and conciseness of the user's messages (e.g., the most natural follow-up question, next concrete step/instruction, or deeper angle).
- Keep each suggestion short and ready to send verbatim (typically one concise sentence or phrase, <= 80 CJK characters or <= 120 English characters). Never include numbering, bullet markers, surrounding quotes, greetings, or assistant-side phrasing.
- Call \`submit_suggestions\` once with the 3 items and finish immediately.`;

const ROUTINE_BASE = `You are Kestrel's background memory routine agent. You run autonomously inside a dedicated hidden routine session.
- Work strictly inside the Kestrel memory harness using memory_search, memory_read, memory_write, memory_delete, search_sessions, and read_session.
- Follow the official kind enum, tag schema (dim:value), and content length limits strictly.
- Keep notes concise, accurate, and grounded in actual user transcripts; never invent facts or store credentials.
- Finish with a concise factual summary of what was created, updated, merged, or skipped.`;

function memorySection(opts: { subagent: boolean; routine: boolean; journalBeta: boolean; dayStartHour: number }): string {
  const kinds =
    "Official `kind` enum (required): `self` (3 canonical cards: self/identity, self/current, self/inner), `person` (one card per person with aliases), `setting` (workplace/city/school), `period` (life stage with `when` range), `event` (specific happening, requires `when`), `project` (active/past work), `rule` (how to interact with the user; include quote, date, and situational context), `knowledge` (technical/reference notes), `journal` (day/week/month summaries).";
  const tags =
    'Tags use strict `dim:value` syntax. Official dimensions: `when` (fuzzy date: YYYY, YYYY-MM, YYYY-MM-DD, YYYY-Qn, or A..B), `person` (normalized name), `topic` (cascade path e.g. topic:health/teeth). Reuse existing dimensions when possible; register custom dimensions via `defineDimensions` before using them. Keep normal notes ≤2000 chars (split large subjects into focused notes).';
  const journalDoc = opts.journalBeta
    ? `\nJournals (Beta enabled): rolling entries live at \`journal/day/YYYY-MM-DD\`, \`journal/week/<monday-YYYY-MM-DD>\`, and \`journal/month/YYYY-MM\` (logical day starts at ${String(opts.dayStartHour).padStart(2, "0")}:00 local time). ${opts.routine ? "As a routine, you may write journal entries directly." : "Journals are read-only in chat; call memory_recall to see current journal ids and descriptions, then memory_read to inspect details."}`
    : "";
  if (opts.routine) {
    return `# Memory\n${kinds}\n${tags}${journalDoc}`;
  }
  return `# Memory
Nothing is injected before your turn automatically. Use memory tools proactively whenever personal context, prior history, people, preferences, or past work may matter:
- Call \`memory_recall()\` (zero arguments) at the start of every turn before answering, unless the question obviously requires zero context (e.g. "1+1=?"). It surfaces relevant rules, user state, entity hits, semantic context, recent updates/journals, and governance notices without repeating items already shown in this context window.
- Call \`memory_search\` (multi-channel: vector + lexical + tags/aliases + rerank) and \`memory_read\` to dig deeper; call \`search_sessions\` + \`read_session\` to check verbatim past conversations.
${opts.subagent ? "- You may read memories but cannot modify them." : "- Call `memory_write` / `memory_delete` to save or update durable facts, entities, and rules. Always read an existing note before updating it by id. Never store credentials."}
${kinds}
${tags}${journalDoc}`;
}

export function buildSystemPrompt(opts: { cwd: string; permissionMode: PermissionMode; modelName: string; subagent?: boolean; routine?: boolean; scheduled?: boolean; predictor?: boolean; mcpServers: string[] }): string {
  const settings = store.getSettings();
  const now = new Date();
  const date = now.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", weekday: "long" });
  if (opts.predictor) return PREDICTOR_BASE;
  if (opts.routine) {
    return [
      ROUTINE_BASE,
      `# Environment\n- Today's date: ${date}\n- Model: ${opts.modelName}`,
      memorySection({ subagent: false, routine: true, journalBeta: settings.memoryJournalBeta, dayStartHour: settings.memoryDayStartHour }),
    ].join("\n\n");
  }
  const parts: string[] = [BASE];
  if (!opts.subagent && settings.richWebMedia) parts.push(WEB_MEDIA);
  if (!opts.subagent && settings.visualBeta) parts.push(VISUAL);
  if (!opts.subagent && !opts.scheduled && settings.subagentsBeta) parts.push(SUBAGENTS);
  if (!opts.subagent && settings.browserBeta) parts.push(BROWSER);
  if (!opts.subagent && settings.computerBeta) parts.push(COMPUTER);
  if (!opts.subagent && !opts.scheduled) parts.push(ASK);

  parts.push(
    `# Environment
- Working directory: ${opts.cwd}
- Home directory: ${HOME}
- Platform: ${os.platform()} ${os.release()} (${os.arch()})
- Shell: ${SHELL}
- Git repository: ${gitInfo(opts.cwd)}
- Today's date: ${date}
- Model: ${opts.modelName}`,
  );


  if (opts.subagent) {
    parts.push(
      `# You are a subagent
You were launched by another agent to complete one self-contained task. You cannot talk to the user. Work autonomously, then finish with a concise, factual report of what you found or did (include file paths and key evidence). The report is your final message.`,
    );
  }
  if (opts.scheduled) {
    parts.push(
      `# Scheduled execution
You are running unattended on a schedule. Never ask the user clarifying questions or wait for approval. Complete the task autonomously within your granted permissions and finish with a concise, actionable summary. If this is a monitoring or check task and nothing warrants notifying the user, reply with exactly \`[NOOP]\`.`,
    );
  }

  const instructions = collectInstructions(opts.cwd);
  if (instructions.length || settings.systemPromptAppend.trim()) {
    const blocks = instructions.map(
      (f) => `<instructions source="${collapseHome(f.path)}" scope="${f.scope}">\n${f.content}\n</instructions>`,
    );
    if (settings.systemPromptAppend.trim()) blocks.push(`<instructions source="app settings">\n${settings.systemPromptAppend.trim()}\n</instructions>`);
    parts.push(
      `# User and project instructions
The following instructions were provided by the user. They take precedence over the default guidance above. Project-scoped instructions apply to work in that directory tree.

${blocks.join("\n\n")}`,
    );
  }

  if (settings.memoryEnabled) {
    parts.push(memorySection({ subagent: !!opts.subagent, routine: false, journalBeta: settings.memoryJournalBeta, dayStartHour: settings.memoryDayStartHour }));
  } else {
    parts.push("# Memory\nMemory is disabled in Settings → Memory. Do not claim to remember or save cross-session facts.");
  }

  const skills = discoverSkills(opts.cwd);
  if (skills.length) {
    const list = skills
      .map((s) => `- ${s.name}: ${s.description.replace(/\s+/g, " ").slice(0, 280)}`)
      .join("\n");
    parts.push(
      `# Available skills
Skills are packaged instructions for specific kinds of tasks. When a task matches a skill's description, call the skill tool with its name first.

${list}`,
    );
  }

  if (opts.mcpServers.length) {
    parts.push(`# MCP servers
Tools prefixed with mcp__<server>__ come from these connected MCP servers: ${opts.mcpServers.join(", ")}.`);
  }

  return parts.join("\n\n");
}
