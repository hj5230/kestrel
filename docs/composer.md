# The composer

The input is a CodeMirror 6 Markdown editor with Obsidian-like source reveal. There is one document and one layout:
no transparent textarea, highlighted mirror, geometry synchronization or `execCommand` edits.

## Ownership

| Part | Owns |
| --- | --- |
| CM6 (`state`, `view`, `commands`) | Text, selection, DOM mapping, composition, clipboard, history and layout |
| Official `lang-markdown` / Lezer GFM | Parsing, list/task/quote continuation, markup backspace |
| Official `language-data` | Lazy loading of fenced code languages |
| `editor.tsx` | One view per mount, explicit external replacements, Preact callbacks, paste attachments |
| `keys.ts` | Completion menu, history recall, send/stop and Return policy |
| `commands.ts` | Official newline commands plus closing a newly opened code fence |
| `preview-rules.ts` | Declarative inline/heading styles and reveal scope |
| `live-preview.ts`, `preview-widgets.ts` | Selection/focus-aware source hiding, code frames and inert list/task widgets |
| `src/styles/composer.css` | Actual typography and colors; no fake bold or zero-width CSS syntax hiding |
| `composer.tsx`, existing hooks | Sending, drafts, attachments and the `/` / `@` menu |

## Source reveal

- Strong/emphasis/strike/code/link source is visible when a selection touches the span, endpoints included.
- Heading and quote source is visible on the active line. List/task source becomes an inert bullet/checkbox when inactive.
- A complete standalone fenced block hides its entire fence rows when inactive. Code remains editable text, not a
  rendered widget. Selecting any part of the block reveals its fences. Empty, unclosed and container-nested fences
  stay source so there is always an editable entry point.
- Blur collapses syntax even if the stored caret is inside it. Any selection crossing syntax reveals it.
- Hidden ranges are `Decoration.replace` plus `atomicRanges`. Source is never deleted; copy and send read CM6's document.
- Composition maps existing decorations and postpones structural rebuilds until the browser finishes composition.
- Images and HTML stay source: drafts do not load arbitrary remote images or execute HTML. Tables retain editable GFM
  source in a monospaced style; this is not Obsidian's entire document-editing UI.

To add a simple style, add a Lezer node rule and a CSS class. Structural behavior belongs in the preview extension,
not DOM mutation or a second Markdown parser. Official CM6 APIs remain responsible for layout and cursor mapping.

## Input and state

The view is mounted once and destroyed on unmount. Current callbacks are read from a ref, not captured at creation.
Typing updates Preact's draft; the matching render does **not** rewrite the document. External edits use the smallest
replacement range and preserve/move selection explicitly. Completion acceptance is undoable; loading a draft isn't.

The scroller grows naturally to 320px, then scrolls. Touch text is 16px. Font metrics, bold, italics, code fonts and
heading sizes may change because there is no second layout to match. No autosize observer is needed.

Keys, in priority order:

1. Composition keystrokes bypass every keymap without preventing the native event.
2. Open completion menu: arrows, Return, Tab and Escape.
3. Escape stops a running turn.
4. Unmodified arrows at the appropriate history boundary recall earlier messages; Shift+Arrow still selects.
5. Tab / Shift+Tab use official CM6 indentation in lists/code; in prose they move focus.
6. Mod+Return sends. Return otherwise makes a newline on touch, with Shift, with the Mod+Return preference, or in code;
   desktop plain Return sends. Software-keyboard newlines continue Markdown too.

Newline commands, paste, undo and selection always operate on source offsets. Do not derive offsets from rendered text.

## Verification

`npm test` includes state tests in `markdown.test.ts` and shortcut tests in `keys.test.ts`: source fidelity for core
Markdown cases, reveal/blur/selection, fenced blocks, composition mapping, newline, undo, sending and IME guards.

Browser verification covers desktop and 375pt touch/phone-frame layouts: source/DOM offset round trips, character/caret
coordinates, reveal and collapse, actual typography, copy/paste source, undo, long-content scrolling and no overflow.
Test slash/file completions and a failed submit restoring the draft when changing integration code.

A Chromium phone frame is **not** proof of iOS IME, dictation, autocorrect, magnifier or touch-selection behavior.
Native iOS builds must compile; those keyboard behaviors need real-device validation. Do not claim zero bugs.
