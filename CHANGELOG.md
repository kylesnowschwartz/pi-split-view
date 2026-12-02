# Changelog

Notable changes to `pi-split-view`. Versioning is [SemVer](https://semver.org/).

## Unreleased

### Added

- Codemode calls in the Tool Usage drawer: a codemode script gets a card labelled by
  its leading comment or first line of code; the open card shows the script, the tool
  calls it made and its output. Tool calls made inside a script no longer get cards of
  their own. While codemode is active, the model is asked to start each script with a
  one-line comment saying what it does.
- The drawers view: Messages on top, pi's editor below it, then a Thinking drawer and a
  Tool Usage drawer at the bottom of the screen. Each drawer is a one-row bar when
  collapsed and a framed panel when open. A drawer opens on the first thinking block or
  tool call, toggles with a click, `/split-thinking`, `/split-tools` or `/split-drawer`,
  resizes by dragging its top border, and zooms with `[↗]`. The collapsed Tool Usage bar
  carries the turn pager.
- An optional `description` parameter on the `bash` tool: what the command does, in a
  few words. The extension registers pi's own bash tool definition with this parameter
  added; execution, the other parameters, the prompt text and pi's rendering of the call
  are pi's own.

- File tree pane: a right column that shows the session's working directory with git
  status colors and letters and `+N -N` line changes against HEAD. A row a tool
  call touches gets a bar and a bold name in a saturated tone (purple for reads, orange
  for writes, green for `bash` changes, red for a failed call). The name shimmers while
  the call runs and for 3 seconds after, then holds its tone for 12 seconds. Files a `bash` call changed
  are marked when it ends. The folders above touched files open at once; other folders
  close only when the touched rows need the room, at most once every 2 seconds, and
  never above a running or held row. A click selects a file, and the next prompt tells
  the model which file is selected. `/split-tree` toggles the pane, its left border
  drags to resize it, and `/split-save` stores it under the `tree: { open, width }`
  config key. The tree logic is adapted from data-goblin/claude-code-filetree (MIT).

### Changed

- The extension needs pi 1.6.0 or later (`peerDependencies` was `>=1.2.0`).
- The Tool Usage drawer holds `bash` calls of the main agent only. Every other tool
  call (read, edit, write and the rest) stays in the conversation as pi draws it.
- Response-only mode draws pi's own transcript components minus `bash` calls and
  text-less assistant messages. What other extensions draw in the transcript (markdown
  transformers, custom entries, custom messages) renders and takes mouse input.
- A closed drawer row reads caret, status mark, bash icon, time, then the call's
  description, or the command's first line highlighted when there is no description. The
  time counts whole seconds while the command runs and reads `0.4s`, `12s` or `1m05s`
  once it ends; times are padded to the widest one so the labels line up.
- The drawers view is the only layout. It is on at startup unless pi runs with
  `--no-split`, and `/split` toggles between it and the bare pi layout.
- Config shape of `~/.pi/agent/ui-panels.json`. The keys are `toolMode`, `toolsScope`,
  `trimResponse`, `thinkingScope`, `thinkingMode`,
  `thinkingHudMode` and a new top-level
  `drawers: { thinking: { open, height }, tools: { open, height } }`. The keys `split`,
  `thinking`, `tools`, `files`, `diff`, `slots`, `bandHeight`, `toolsWidthPct`,
  `filesWidth`, `dockSide`, `layoutMode`, `layouts` and the boolean `thinkingHud` are
  ignored. An existing file is not converted: drawer state saved under
  `layouts.drawers` has to be moved to `drawers` by hand or saved again with
  `/split-save`.

### Removed

- The grid layout: the top band of Thinking and Tool Usage panels, the dock column, and
  the drag-resizes of the band height, the band split and the dock width.
- Named slots and layout presets.
- The commands `/split-preset`, `/split-slot`, `/split-dock-side`, `/split-height`,
  `/split-tools-width`, `/files` and `/split-diff`, and the `position above|below`
  argument of `/split-drawer`. The drawers are always below the editor.
- The Files panel with its edit-diff subpanel, the regular-mode files overlay, and the
  tracking of files that tools read and write.
- The framed Messages panel and the `[×]` hide button of band panels. `[×]` on a zoomed
  panel leaves the zoom.
- The head+tail output preview of the band's Tool Usage panel. Tool output shows in the
  tool cards.
- The one-row file summary below the editor (`📂 53  a.ts · b.ts  +50`).
- The response doc this extension built for response-only mode, with the `responseSource`
  and `answerDivider` config keys, `/split-response-source` and `/split-divider`. A config
  file that still has either key loads; the key is ignored.
- Subagent tool calls in the Tool Usage drawer.
- Drawer card bodies for tools other than `bash`: syntax-highlighted code, coloured
  diffs, JSON arguments, inline images and pi's own tool rows, and the Tree-sitter
  grammars other than `bash`.

### Fixed

- An open Thinking or Tool Usage drawer stays open at its height when a prompt is
  submitted. A new turn closed each drawer that was not toggled by hand, and the first
  thinking block or tool call opened it again.

## [1.5.0] — 2026-11-12

### Added

- Live-output view for the Tool Usage panel. While a tool that streams partial results
  runs (`tool_execution_update`, e.g. `bash`), a `[▶]` button appears at the right end of
  the panel's bottom frame (away from the header's zoom/close buttons): it pins the panel
  to the newest running streaming tool and shows its raw output stream (last 300 lines,
  indentation and blank lines kept, long lines wrapped, colours/progress-bar `\r` redraws
  cleaned up) instead of the trimmed 20-line preview, tail-following, in band and zoomed
  view alike. The pinned tool never changes on its own: a newer streaming tool is only
  announced in the status line, and live mode stays on after the tool ends (status turns to
  finished/failed) so the output can still be read. `[◼]` leaves it.
  `/split-tools-live` pins the newest streaming tool, opens a picker when there is a
  choice (several streaming tools, or switching away from the pinned one), and
  `/split-tools-live off` leaves live mode.
- Head+tail output preview in the unzoomed full-detail mode of the Tool Usage panel: the
  output's true first line (captured when output was first seen, since the stored buffer
  keeps only the last 20 lines), a `+N more` marker counting the real hidden lines, then
  the last 2 lines, so a running command's fresh tail stays visible instead of the oldest
  lines of the stored window.

## [1.4.0] — 2026-11-03

### Added

- `thinkingScope` config key, toggled with `/split-thinking-scope [turn|session]` (default
  `session`, the existing accumulate-everything behaviour). `turn` makes the Thinking panel
  carry only the current turn's reasoning: a new user message clears the panel's buffer, so it
  no longer fills up with the reasoning of every earlier turn; the text itself still lives in
  the transcript. An interrupted turn used to leave a dangling
  streamed block behind, which the next `thinking.start()` then pushed into the history —
  that residue is dropped along with the rest of the turn. `/split-save` persists the scope, and
  a resumed or branch-switched session reconstructs the same slice instead of every turn.

### Fixed

- Scrolling the Thinking panel away from the end no longer slides under you while reasoning
  streams. The panel body rebuilt a newest-`MAX_BODY_ROWS` window on every 50 ms flush, so a
  fixed scroll offset resolved to different text each time a line arrived — scrolling up was
  impossible to hold. The Thinking panel now walks its whole buffer back to the first row; the
  Tool Usage panel keeps the windowed body it needs. That body is bounded by VISUAL rows
  (`MAX_UNWINDOWED_ROWS`, 4x the normal window) rather than by `MAX_LINES`, because
  `MAX_LINES` counts logical lines and one of them can wrap into hundreds. A buffer past
  either cap still drops its oldest rows, so a very long single turn can shift under a
  scrolled-away panel — that is the remaining limit.
- Scrolling a panel to its top or bottom no longer scrolls the transcript as well. pi's wheel
  routing (`tui-alt-screen.js`, `routeWheel`) hands whatever a nested `ScrollView` did not
  consume to the PRIMARY scroll view even when that panel declares `overscroll: "contain"`,
  so the wheel spilled into the main window at either end of a panel. Panel bodies now consume
  the wheel themselves, which makes the TUI skip that routing entirely (`handleMouse` →
  `handled` → `return { consume: true }`). A body without a `ScrollView` of its own — the files
  dock list — consumes it as well: doing nothing beats scrolling the transcript from under the
  cursor. Visible trade-off: the scrollbar's hover highlight
  is no longer refreshed on wheel — the active-scroll highlight still is. The complete fix
  belongs in pi-tui's `routeWheel`, which should stop before the primary fallback.

## [1.3.1] — 2026-10-27

### Fixed

- Response-only mode (`/split-trim-response`) no longer erases pi's startup transcript: the startup
  banner and the `[Context]`/`[Skills]`/`[Prompts]`/`[Extensions]` resource listing now stay
  visible at the top of the response panel. The panel mounts pi's own live header and
  loaded-resources containers (previously they were unmounted together with the replaced
  transcript), so `ctrl+o` expansion, theme changes and resource refreshes keep working.

## [1.3.0] — 2026-10-27

### Added

- Zooming the Tool Usage panel (`[↗]`) now shows full detail for every tool: its whole
  stored output (up to 20 lines) instead of the 2-line preview, whatever the
  `/split-tools-view` mode.
- Tool results that contain images (e.g. `read` on an image file) render inline in the
  Tool Usage panel in full detail and zoomed views, using pi-tui's `Image` component like
  pi's transcript does (Kitty/iTerm2). Other terminals show pi's text fallback. In the
  (non-zoomed) band the image is a thumbnail of at most 6 rows.
- The zoomed Tool Usage panel shows each `edit` call's coloured diff (up to 150 lines).

### Fixed

- Thinking / Tool Usage panel text rows no longer get a doubled left edge (`│`).
- Tool outputs rebuilt on resume / branch switch are no longer empty (the ingest path got
  the content array instead of the result message).

## [1.2.0] — 2026-10-21

### Added

- Mouse: `[↗]`/`[↙]` header buttons expand a panel over the area above the editor
  (and restore it), `[×]` hides it; drag the band's bottom border to resize its
  height, the Tool Usage panel's left edge for the thinking ↔ tools split, and the
  files dock's left edge for its width (`filesWidth` in the config, saved by
  `/split-save`). Mouse wheel over a panel's frame now scrolls that panel.
- Tool durations in the Tool Usage panel, with a live elapsed counter while a call runs.
- The band hides itself when the terminal is too short to fit it above the transcript.
- `npm test`: unit tests for the pure helpers (moved to `helpers.ts`).

### Changed

- Thinking panel: wrapped rows are memoized per line (only the streaming tail
  re-wraps on a flush), the scrollback window grows from 96 to 400 rows, and flushes
  run every 50 ms instead of 100 ms.
- Resizing the terminal re-applies panel widths in place instead of rebuilding the
  layout, so panel scroll positions survive.

### Fixed

- Response-only mode: the response view is now pi's primary scroll view, so
  PgUp/PgDn, pi's Ctrl+F search and the jump-to-end indicator act on it. They used to
  act on the Thinking panel.
- Thinking panel: long paragraphs without line breaks were cut to their last 600
  characters and re-flowed on every streaming flush, which made the text jump around.
  They are now kept whole (up to 16K characters) and re-flow at most once per ~8K.
- Thinking panel: a streamed chunk over 2,000 characters could drop complete lines
  before they were split out.

## [1.1.0] — 2026-10-16

### Added

- `/split-diff` — toggle the files dock's edit-diff subpanel independently, keeping just
  the touched-files list.
- A dim dashed rule between **successive assistant answers** in response-only mode
  (`/split-trim-response`). It never appears around user messages, and can be switched
  back to plain blank-line spacing with `/split-divider space` or the `answerDivider`
  config key (`"rule"` | `"space"`, default `"rule"`).
- `tsconfig.json` and `npm run typecheck` (`tsc --noEmit`).

### Changed

- `peerDependencies` floored to `>=1.2.0` (was `*`) so API drift is visible.
- Files-dock width computation deduplicated onto one helper.

### Fixed

- `/split-save` now uses a valid notification severity (previously an unsupported
  `"success"`, which pi silently downgraded to a neutral status).
- The `setWidget` factory returns a conformant `Component` (`invalidate()`) and uses the
  theme passed by pi instead of reading a non-existent `tui.theme`.
- The `tool_result` edit-path value is guarded to a string (`{}` → `string` type error).

## [1.0.x] and earlier

See the git history for releases before 1.1.0.
