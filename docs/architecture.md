# Architecture boundaries

`npm run check` enforces these rules with `scripts/check-architecture.ts`, which parses the TypeScript AST of every
file instead of pattern-matching text. Test files are exempt: they exercise internals deliberately.

## Model calls

All model traffic goes through `sidecar/model/inference.ts`:

- One-shot tasks call `complete(task, target, prompt, system, signal)`. The task names the operation (title,
  compaction, merge, memory, reviewQuick/reviewDetailed, probe) and picks its policy (timeout, retries, token cap,
  temperature) from the table in that file. `selectTaskModel` resolves the task's configured model, falling back to
  the session's model when the setting is empty or the provider is gone.
- The agent loop streams through `streamConversation`, which shares request construction with `complete` while
  letting the loop own tools, schemas and message shaping.

Nothing outside `sidecar/model/inference.ts` may import `generateText` or `streamText` from `ai`. Token accounting
uses `bookUsage` / `recordSideUsage` in `sidecar/side-model.ts` for every call, one entry point per purpose.

## Tools, skills, MCP

A run's capabilities come from `toolsFor(kind, ctx)` in `sidecar/agent/capabilities.ts`: the profile table maps a
session kind (`chat`, `subagent`) to its tools, and conditional entries (web search, skills, memory, MCP) attach
there. This list is what the model can see; permission to execute stays in `sidecar/agent/gate.ts`.

## Process boundary

The Tauri shell owns the sidecar's lifecycle: it spawns it, reads `KESTREL_READY`, supervises restarts and writes
its logs. The desktop window does not talk to the sidecar directly; it invokes commands on the shell
(`src-tauri/src/desktop/ipc.rs`), which bridges to the sidecar over a private Unix socket in a mode-0700 directory.
The socket path and token stay in Rust. `sidecar/server.ts` keeps TCP for the browser dev server and the phone's
existing remote listener; local-only method rules and the phone pairing model are unchanged.

## Front end: UI layer and application layer

Views (`src/App.tsx`, `src/components`, `src/pages`, `src/hooks`) dispatch typed operations and read read-only state:

- `invoke(Events["<domain>.<action>"], params)` from `src/lib/application` runs a registered handler; `Events` maps
  names to `AppEvent` descriptors created in `registry.ts`. Adding an operation means declaring it once in
  `src/lib/application/<domain>.ts` and registering it in `index.ts`.
- `appEvents` (`src/lib/application/topics.ts`) is the pub/sub bus for backend events, connection state and UI
  notifications such as `sidebar.toggleRequested`. Operation lifecycle metadata is published there; payloads with
  user content are not.
- Read-only state comes from `src/lib/application/state.ts`, a facade over the signal store. Views may read signals
  but never write them.

The registry rejects duplicate operation names and descriptors from another registry, and it surfaces handler
errors without retrying or replaying operations.
