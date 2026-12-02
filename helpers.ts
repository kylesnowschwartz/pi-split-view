/**
 * helpers.ts — pure, side-effect-free helpers for split-view.ts (unit-tested
 * in test/helpers.test.ts). No pi imports at runtime.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

/** True if c is a UTF-16 high (lead) surrogate. */
export function isHighSurrogate(c: number): boolean {
	return c >= 0xd800 && c <= 0xdbff;
}

/** True if c is a UTF-16 low (trail) surrogate. */
export function isLowSurrogate(c: number): boolean {
	return c >= 0xdc00 && c <= 0xdfff;
}

/** Collapse whitespace and cut to `max` UTF-16 units with an ellipsis,
 * never ending mid surrogate pair. */
export function truncateInline(s: string, max = 40): string {
	const flat = s.replace(/\s+/g, " ").trim();
	if (flat.length <= max) return flat;
	let end = max - 1;
	if (end >= 1 && isHighSurrogate(flat.charCodeAt(end - 1))) end--;
	return flat.slice(0, end) + "…";
}

/** SV-16: storage cap for one tool's text (args JSON or result output). */
export const MAX_TOOL_TEXT_CHARS = 32 * 1024;

/** SV-16: keep the NEWEST suffix within the cap, prefixed by a truncation
 * marker; the cut is code-point aligned. Text within the cap is unchanged. */
export function capToolText(s: string, cap = MAX_TOOL_TEXT_CHARS): string {
	if (s.length <= cap) return s;
	const marker = `[truncated: newest ${cap} of ${s.length} chars]\n`;
	const budget = cap - marker.length;
	let end = s.length;
	let units = 0;
	while (end > 0 && units < budget) {
		const w = end >= 2 && isHighSurrogate(s.charCodeAt(end - 2)) ? 2 : 1;
		if (units + w > budget) break;
		units += w;
		end -= w;
	}
	return marker + s.slice(end);
}

/** Compact duration: 0.4s · 2.3s · 42s · 3m05s · 1h02m. `live` drops the
 * sub-second digit so a running counter ticks once per second. */
export function formatDuration(ms: number, live = false): string {
	const t = Math.max(0, ms);
	if (t < 10_000 && !live) return `${(Math.floor(t / 100) / 10).toFixed(1)}s`;
	const s = Math.floor(t / 1000);
	if (s < 60) return `${s}s`;
	const m = Math.floor(s / 60);
	if (m < 60) return `${m}m${String(s % 60).padStart(2, "0")}s`;
	return `${Math.floor(m / 60)}h${String(m % 60).padStart(2, "0")}m`;
}

/**
 * Append a streamed delta to a newline-free tail, moving completed lines
 * into `lines` (mutated). Lines are split BEFORE the tail is capped, so a
 * large delta never loses complete lines. When the tail exceeds `maxTail` it
 * drops its older half (code-point aligned) in one step instead of sliding by
 * a few chars per delta — a sliding cut would re-flow every wrapped row of
 * the visible paragraph on each flush. Returns the new tail.
 */
export function appendStreamTail(
	lines: string[],
	tail: string,
	delta: string,
	maxTail: number,
): string {
	let t = tail + delta;
	let nl = t.indexOf("\n");
	while (nl !== -1) {
		const seg = t.slice(0, nl);
		lines.push(seg.endsWith("\r") ? seg.slice(0, -1) : seg);
		t = t.slice(nl + 1);
		nl = t.indexOf("\n");
	}
	if (t.length > maxTail) {
		let start = t.length - Math.floor(maxTail / 2);
		if (isLowSurrogate(t.charCodeAt(start))) start++;
		t = t.slice(start);
	}
	return t;
}

/** Cap one display line to its newest `max` UTF-16 units ("… " prefix). */
export function capDisplayLine(line: string, max: number): string {
	if (line.length <= max) return line;
	let start = line.length - (max - 2);
	if (isLowSurrogate(line.charCodeAt(start))) start++;
	return "… " + line.slice(start);
}

/** One inline-image block of a tool result (base64 data + MIME type). */
export interface ImageBlock {
	data: string;
	mimeType: string;
}

/** The image items of a tool result's content, newest `max` of them. */
export function resultImages(result: unknown, max: number): ImageBlock[] {
	const content = (result as { content?: unknown } | undefined)?.content;
	if (!Array.isArray(content)) return [];
	const images: ImageBlock[] = [];
	for (const c of content) {
		if (c?.type === "image" && typeof c.data === "string" && typeof c.mimeType === "string")
			images.push({ data: c.data, mimeType: c.mimeType });
	}
	return images.slice(-Math.max(0, max));
}

/** Live-output view of a streaming tool: the last `max` lines of its raw
 * output, shaped for a terminal-like panel. Unlike the trimmed previews it
 * keeps indentation and blank lines; it drops escape sequences and control
 * characters (a raw stream can carry colours or cursor moves that would
 * corrupt the frame), keeps only what follows the last carriage return of a
 * line (progress bars redraw with \r), expands tabs to 8-column stops and
 * drops trailing blank lines. `hidden` counts the earlier lines left out. */
export function liveTailLines(text: string, max: number): { lines: string[]; hidden: number } {
	const all = text.split("\n");
	while (all.length > 0 && all[all.length - 1].trim() === "") all.pop();
	const start = Math.max(0, all.length - Math.max(0, max));
	const lines = all.slice(start).map((raw) => {
		const seg = raw
			// CSI (colours, cursor moves) and OSC (titles, hyperlinks) sequences.
			.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")
			.replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "")
			.split("\r")
			.filter((p) => p !== "")
			.pop() ?? "";
		let out = "";
		for (const ch of seg.replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "")) {
			if (ch === "\t") out += " ".repeat(8 - (out.length % 8));
			else out += ch;
		}
		return out.trimEnd();
	});
	return { lines, hidden: start };
}

/** SV-27: the reasoning of the current turn. `turns` is the conversation in
 * order; the result is every thought that follows the last user message, so a
 * resumed or branch-switched session reconstructs the same slice the "turn"
 * scope keeps live. With no user message yet, the whole sequence is one turn. */
export function thoughtsSinceLastUser(
	turns: ReadonlyArray<{ isUser: boolean; thoughts: readonly string[] }>,
): string[] {
	let start = 0;
	for (let i = turns.length - 1; i >= 0; i--) {
		if (turns[i]?.isUser) {
			start = i + 1;
			break;
		}
	}
	const out: string[] = [];
	for (let i = start; i < turns.length; i++) {
		for (const thought of turns[i]?.thoughts ?? []) out.push(thought);
	}
	return out;
}

/** True when text is raw internal agent notification XML (<task-notification> or <progress-warning>). */
export function isInternalNotificationText(text: string): boolean {
	const trimmed = text.trim();
	return (
		trimmed.startsWith("<task-notification>") ||
		trimmed.startsWith("<progress-warning>")
	);
}

/** The tools whose calls the Tool Usage drawer holds. */
export const DRAWER_TOOL_NAMES: readonly string[] = ["bash", "codemode"];

/** Whether the Tool Usage drawer holds this call: a bash or codemode call of
 * the main agent. A call another tool made (one with a parent call id, such as
 * a tool call inside a codemode script) belongs to its parent's row. */
export function isDrawerTool(toolName: unknown, parentToolCallId?: unknown): boolean {
	if (typeof parentToolCallId === "string" && parentToolCallId) return false;
	return typeof toolName === "string" && DRAWER_TOOL_NAMES.includes(toolName);
}

/** `0.4s` under ten seconds, `12s` under a minute, `1m05s` past it. */
export function durationText(ms: number): string {
	const t = Math.max(0, ms);
	if (t < 10_000) return `${(Math.floor(t / 100) / 10).toFixed(1)}s`;
	const seconds = Math.floor(t / 1000);
	if (seconds < 60) return `${seconds}s`;
	return `${Math.floor(seconds / 60)}m${String(seconds % 60).padStart(2, "0")}s`;
}

/** What a drawer row reads to show its time. */
export interface BashRowTiming {
	active: boolean;
	startedAt?: number;
	endedAt?: number;
	/** Run time pi saved with a resumed call's result. */
	durationMs?: number;
}

/** A drawer row's time: whole seconds so far while running (`7s`), the
 * duration once ended, the saved run time of a resumed call, empty when
 * none is known. */
export function bashRowTime(call: BashRowTiming, now: number): string {
	if (call.startedAt === undefined)
		return !call.active && call.durationMs !== undefined ? durationText(call.durationMs) : "";
	if (call.active) return `${Math.max(0, Math.floor((now - call.startedAt) / 1000))}s`;
	if (call.endedAt === undefined) return "";
	return durationText(call.endedAt - call.startedAt);
}

const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f-\u009f]/g;

/** The first non-blank line of `text`, tabs as spaces, control characters
 * (escape sequences included) removed, outer whitespace trimmed. */
export function firstLinePlain(text: string): string {
	for (const line of text.split(/\r?\n/)) {
		const plain = line.replace(/\t/g, " ").replace(CONTROL_CHARS_RE, "").trim();
		if (plain) return plain;
	}
	return "";
}

/** A drawer row's label, and whether it is a description of the call
 * (plain text) or a line of its command or script (coloured as code). */
export interface DrawerRowLabel {
	text: string;
	isDescription: boolean;
}

/** As much of a drawer call as its label reads: the tool name, the bash
 * `description` argument, and the bash command or codemode script. */
export interface DrawerRowCall {
	name: string;
	description?: string;
	command: string;
}

/** The lines of `text`, produced one at a time so a long script is never
 * split whole. */
function* textLines(text: string): Generator<string> {
	let start = 0;
	while (start <= text.length) {
		let end = text.indexOf("\n", start);
		if (end < 0) end = text.length;
		yield text.slice(start, end);
		start = end + 1;
	}
}

const OPTIONS_LINE_RE = /^\s*\/\/\s*@options:/;

/** A bash row's label: the call's description when it has one, else the
 * first line of the command. */
export function bashRowLabel(description: string | undefined, command: string): DrawerRowLabel {
	const described = firstLinePlain(description ?? "");
	if (described) return { text: described, isDescription: true };
	return { text: firstLinePlain(command), isDescription: false };
}

/** A codemode row's label. A leading `// @options:` line is skipped. When
 * the script opens with a `//` or `/* … *\/` comment, the label is the
 * comment's first non-empty text (a leading `*` dropped); otherwise it is
 * the first line of code. */
export function codemodeRowLabel(script: string): DrawerRowLabel {
	let optionsSkipped = false;
	let openComment: "line" | "block" | null = null;
	for (const line of textLines(script)) {
		const code = firstLinePlain(line);
		if (openComment === "block") {
			const close = code.indexOf("*/");
			const described = commentText(close < 0 ? code : code.slice(0, close));
			if (described) return { text: described, isDescription: true };
			if (close >= 0) openComment = null;
			continue;
		}
		if (!code) continue;
		if (!optionsSkipped && !openComment && OPTIONS_LINE_RE.test(code)) {
			optionsSkipped = true;
			continue;
		}
		optionsSkipped = true;
		if (code.startsWith("//")) {
			const described = commentText(code.replace(/^\/+/, ""));
			if (described) return { text: described, isDescription: true };
			openComment = "line";
			continue;
		}
		if (code.startsWith("/*")) {
			const body = code.slice(2);
			const close = body.indexOf("*/");
			const described = commentText(close < 0 ? body : body.slice(0, close));
			if (described) return { text: described, isDescription: true };
			openComment = close < 0 ? "block" : null;
			continue;
		}
		return { text: code, isDescription: false };
	}
	return { text: "", isDescription: false };
}

/** A comment line's text without leading `*`s, cleaned like a description. */
function commentText(text: string): string {
	return firstLinePlain(text.replace(/^\s*\*+/, ""));
}

/** A drawer row's label for a bash or codemode call. */
export function drawerRowLabel(call: DrawerRowCall): DrawerRowLabel {
	if (call.name === "codemode") return codemodeRowLabel(call.command);
	return bashRowLabel(call.description, call.command);
}

/** One tool call a codemode script made, as its row lists it. */
export interface ScriptToolCall {
	name: string;
	/** Compact JSON of the arguments. */
	args: string;
	status: "running" | "ok" | "error" | "cancelled";
	durationMs?: number;
	error?: string;
}

const SCRIPT_CALL_STATUSES = new Set(["running", "ok", "error", "cancelled"]);

/** The tool calls a codemode result's `details` lists, in call order; empty
 * when it lists none. */
export function scriptToolCalls(details: unknown): ScriptToolCall[] {
	const calls = (details as { calls?: unknown } | undefined)?.calls;
	if (!Array.isArray(calls)) return [];
	const out: ScriptToolCall[] = [];
	for (const c of calls) {
		if (!c || typeof c.name !== "string") continue;
		out.push({
			name: c.name,
			args: typeof c.args === "string" ? c.args : "",
			status: SCRIPT_CALL_STATUSES.has(c.status) ? c.status : "running",
			durationMs: typeof c.durationMs === "number" ? c.durationMs : undefined,
			error: typeof c.error === "string" && c.error ? c.error : undefined,
		});
	}
	return out;
}

const SCRIPT_RESULT_HEADER_RE = /^Script (?:completed|failed)\r?\nWall time [^\n]*\r?\nOutput:\r?\n?/;

/** A codemode result's text without its "Script completed|failed", wall
 * time and "Output:" header lines. */
export function scriptOutput(text: string): string {
	return text.replace(SCRIPT_RESULT_HEADER_RE, "");
}

/** A codemode script ready to highlight: line breaks as `\n` only. */
export function scriptText(code: string): string {
	return code.replace(/\r\n?/g, "\n");
}

/** A tool call's duration inside a script: whole milliseconds under one
 * second (`42ms`), else as `durationText`. */
export function callDurationText(ms: number): string {
	if (ms < 1000) return `${Math.max(0, Math.round(ms))}ms`;
	return durationText(ms);
}

/** Terminal cells of plain text, one per code point. */
function codePointCells(text: string): number {
	return Array.from(text).length;
}

/** A bash command or codemode script as the drawer stores it: at most MAX_TOOL_TEXT_CHARS
 * UTF-16 units from its start, never ending mid surrogate pair. */
export function capCommand(command: string): string {
	if (command.length <= MAX_TOOL_TEXT_CHARS) return command;
	let end = MAX_TOOL_TEXT_CHARS;
	if (isHighSurrogate(command.charCodeAt(end - 1))) end--;
	return command.slice(0, end);
}

/** `text` cut to `cells` cells, ending in `…` when cut. Every code point
 * takes at least one cell, so only the first `cells + 1` code points are
 * measured. */
export function fitToCells(
	text: string,
	cells: number,
	measure: (text: string) => number = codePointCells,
): string {
	if (cells <= 0) return "";
	const head: string[] = [];
	for (const ch of text) {
		head.push(ch);
		if (head.length > cells) break;
	}
	const bounded = head.join("");
	if (bounded.length === text.length && measure(text) <= cells) return text;
	const chars = head;
	while (chars.length > 0 && measure(chars.join("")) + 1 > cells) chars.pop();
	return `${chars.join("").trimEnd()}…`;
}

/** `time` padded with spaces to `cells` cells, so every row's label starts
 * at one column. */
export function padTime(time: string, cells: number): string {
	return time + " ".repeat(Math.max(0, cells - codePointCells(time)));
}

/** As much of a pi transcript component as `keepsInResponseOnly` reads. */
export interface TranscriptChild {
	constructor: { name: string };
	/** Tool name of a `ToolExecutionComponent` row. */
	toolName?: unknown;
	lastMessage?: { content?: unknown; stopReason?: unknown };
	text?: unknown;
}

/**
 * Whether response-only mode draws a child of pi's transcript: everything
 * but bash and codemode calls (the Tool Usage drawer holds those), internal
 * task-notification/progress-warning user messages, and assistant messages
 * with no text, which would draw only a thinking label or nothing. A
 * text-less assistant message that stopped on an error or an abort stays: it
 * draws pi's error or abort notice.
 */
export function keepsInResponseOnly(child: TranscriptChild): boolean {
	const kind = child?.constructor?.name;
	if (kind === "ToolExecutionComponent") return !isDrawerTool(child.toolName);
	if (kind === "UserMessageComponent") {
		const text = (child as any).text;
		if (typeof text === "string" && isInternalNotificationText(text))
			return false;
		return true;
	}
	if (kind !== "AssistantMessageComponent") return true;
	const stopReason = child.lastMessage?.stopReason;
	if (stopReason === "error" || stopReason === "aborted") return true;
	const content = child.lastMessage?.content;
	if (!Array.isArray(content)) return true;
	return content.some(
		(part: any) =>
			part?.type === "text" && typeof part.text === "string" && part.text.trim(),
	);
}

/** Global override for tool card expansion in the Tools panel. */
export type ToolExpandGlobal = "all" | "none" | null;

/**
 * Whether a tool card in the Tools panel should render expanded.
 * Precedence: per-tool override > zoomed tools panel > global override >
 * default (active/running tools and errors stay expanded; clean completed
 * tools auto-collapse).
 */
export function isToolExpanded(
	entry: { id: string; active: boolean; isError: boolean },
	overrides: ReadonlyMap<string, boolean>,
	globalOverride: ToolExpandGlobal,
	zoomedTools = false,
): boolean {
	if (overrides.has(entry.id)) return overrides.get(entry.id)!;
	if (zoomedTools) return true;
	if (globalOverride === "all") return true;
	if (globalOverride === "none") return false;
	return entry.active;
}

export type ThinkingTokenKind =
	| "plain"
	| "heading"
	| "code"
	| "path"
	| "tool"
	| "error"
	| "caution"
	| "verify"
	| "plan"
	| "hypothesis";

export interface ThinkingToken {
	kind: ThinkingTokenKind;
	text: string;
}

export type ThinkingPalette = Record<ThinkingTokenKind, (text: string) => string>;

const THINKING_TOOL_NAMES = new Set<string>([
	"bash",
	"read",
	"edit",
	"write",
	"grep",
	"find",
	"ls",
	"Agent",
	"codemode",
	"ask_user",
	"SendMessage",
	"TaskOutput",
	"TaskStop",
]);

const THINKING_PATH_EXT =
	"ts|tsx|js|jsx|mjs|cjs|json|md|py|rb|go|rs|sh|yml|yaml|toml|css|html|sql|txt|jsonl";

/**
 * Single-pass left-to-right tokenizer regex for thinking lines.
 * Capture groups correspond to priority order:
 *  1: heading (**...**)
 *  2: code (`...`)
 *  3: URL passthrough (kept plain so URL substrings never match path/keywords)
 *  4: path (explicit ~/ ./ ../ /dir/file, known extensions, or multi-segment/trailing-slash paths)
 *  5: error
 *  6: caution
 *  7: verify
 *  8: plan
 *  9: hypothesis
 * 10: tool (exact-case checked against THINKING_TOOL_NAMES)
 */
const THINKING_TOKEN_RE = new RegExp(
	[
		`(\\*\\*[^*\\n]+\\*\\*)`,
		`(\`[^\`\\n]+\`)`,
		`(https?:\\/\\/[^\\s)>"'\\]]+)`,
		`((?<![:/\\.\\w-])(?:(?:~\\/|\\.\\.?\\/)[\\w.@-]+(?:\\/[\\w.@-]+)*\\/?|\\/[\\w.@-]+(?:\\/[\\w.@-]+)+\\/?|\\/[\\w.@-]+\\.(?:${THINKING_PATH_EXT})\\b|(?:[\\w.@-]+\\/)*[\\w.@-]+\\.(?:${THINKING_PATH_EXT})\\b|[\\w.@-]+(?:\\/[\\w.@-]+){2,}\\/?(?![\\w./-])|[\\w.@-]+(?:\\/[\\w.@-]+)*\\/(?![\\w./-])))`,
		`(\\b(?:bug|bugs|error|errors|fail|fails|failed|failure|broken|crash|exception|wrong|invalid)\\b)`,
		`(\\b(?:wait|actually|however|instead|careful|risk|blocker|caveat|warning|problem|issue|backtrack|missed|conflict|stuck)\\b)`,
		`(\\b(?:verify|verified|verifying|confirm|confirmed|check|checked|checking|test|tests|testing|passed|passing|validate|validated|proven|evidence)\\b)`,
		`(\\b(?:plan|planning|approach|strategy|decide|decided|decision|next|goal|step|steps|implement|refactor|design)\\b)`,
		`(\\b(?:maybe|might|probably|possibly|assuming|assumption|hypothesis|unclear|unknown|wonder|suspect|likely)\\b)`,
		`(\\b(?:bash|read|edit|write|grep|find|ls|Agent|codemode|ask_user|SendMessage|TaskOutput|TaskStop)\\b)`,
	].join("|"),
	"gi",
);

/**
 * Tokenize a single line of Thinking text into non-overlapping semantic spans.
 * Pre-styled lines containing ANSI CSI escapes (`\x1b[`) are returned untouched
 * as a single `"plain"` token. Concatenating all token `.text` values is
 * guaranteed to equal `line`.
 */
export function tokenizeThinkingLine(line: string): ThinkingToken[] {
	if (line.includes("\x1b[")) return [{ kind: "plain", text: line }];
	const tokens: ThinkingToken[] = [];
	const push = (kind: ThinkingTokenKind, text: string) => {
		if (!text) return;
		const prev = tokens[tokens.length - 1];
		if (kind === "plain" && prev?.kind === "plain") {
			prev.text += text;
		} else {
			tokens.push({ kind, text });
		}
	};
	let lastIndex = 0;
	THINKING_TOKEN_RE.lastIndex = 0;
	let m: RegExpExecArray | null;
	while ((m = THINKING_TOKEN_RE.exec(line)) !== null) {
		if (m.index > lastIndex) {
			push("plain", line.slice(lastIndex, m.index));
		}
		const text = m[0];
		let kind: ThinkingTokenKind = "plain";
		if (m[1] !== undefined) kind = "heading";
		else if (m[2] !== undefined) kind = "code";
		else if (m[3] !== undefined) kind = "plain";
		else if (m[4] !== undefined) kind = "path";
		else if (m[5] !== undefined) kind = "error";
		else if (m[6] !== undefined) kind = "caution";
		else if (m[7] !== undefined) kind = "verify";
		else if (m[8] !== undefined) kind = "plan";
		else if (m[9] !== undefined) kind = "hypothesis";
		else if (m[10] !== undefined) {
			kind = THINKING_TOOL_NAMES.has(text) ? "tool" : "plain";
		}
		push(kind, text);
		lastIndex = m.index + text.length;
	}
	if (lastIndex < line.length) {
		push("plain", line.slice(lastIndex));
	}
	return tokens;
}

/** Apply `palette` functions to each semantic token of `line` and join. */
export function styleThinkingLine(line: string, palette: ThinkingPalette): string {
	return tokenizeThinkingLine(line)
		.map((token) => palette[token.kind](token.text))
		.join("");
}

// ─── turn pagination helpers ─────────────────────────────────────────────────

export interface TurnSpan {
	turn: number;
	startRow: number;
	endRow: number;
}

/**
 * Return sorted ascending unique `turn` values whose `[startRow, endRow)`
 * overlaps the viewport `[scrollTop, scrollTop + Math.max(1, viewportHeight))`.
 * If `spans` is empty, returns `[]`. If nothing overlaps, returns the first
 * turn when `scrollTop < spans[0].startRow`, else the last turn.
 */
/**
 * Align rendered turn spans against totalTurns across compaction boundaries:
 * - If `spans.length < totalTurns` (post-compaction tail rendered), right-align to `totalTurns`.
 * - If `spans.length > totalTurns` (pre-compaction messages still in chatContainer while
 *   reconstruct tracks active context entries), keep the trailing `totalTurns` spans numbered 1..totalTurns.
 */
export function alignTurnSpans(
	spans: readonly TurnSpan[],
	totalTurns: number,
): TurnSpan[] {
	if (spans.length === 0 || totalTurns <= 0) return [];
	if (spans.length > totalTurns) {
		const tail = spans.slice(spans.length - totalTurns);
		return tail.map((s, idx) => ({
			turn: idx + 1,
			startRow: s.startRow,
			endRow: s.endRow,
		}));
	}
	if (spans.length === totalTurns) {
		return spans.map((s) => ({ ...s }));
	}
	const offset = totalTurns - spans.length;
	return spans.map((s) => ({
		turn: s.turn + offset,
		startRow: s.startRow,
		endRow: s.endRow,
	}));
}

export function visibleTurnsInViewport(
	spans: readonly TurnSpan[],
	scrollTop: number,
	viewportHeight: number,
): number[] {
	if (spans.length === 0) return [];
	const vpEnd = scrollTop + Math.max(1, viewportHeight);
	const seen = new Set<number>();
	for (const span of spans) {
		if (span.endRow > scrollTop && span.startRow < vpEnd) {
			seen.add(span.turn);
		}
	}
	if (seen.size > 0) {
		return [...seen].sort((a, b) => a - b);
	}
	return scrollTop < spans[0]!.startRow
		? [spans[0]!.turn]
		: [spans[spans.length - 1]!.turn];
}

export type ToolsScope = "visible" | "turn" | "all";

/**
 * Resolve which 1-indexed turn(s) should be displayed in the Tool Usage and
 * Thinking panels, or `null` to show all turns.
 */
export function selectActiveTurns(opts: {
	scope: ToolsScope;
	totalTurns: number;
	pinnedTurn: number | null;
	visibleTurns: readonly number[];
}): number[] | null {
	const { scope, totalTurns, pinnedTurn, visibleTurns } = opts;
	if (scope === "all" && pinnedTurn === null) return null;
	if (totalTurns <= 0) return [];
	if (pinnedTurn !== null) {
		const clamped = Math.max(1, Math.min(totalTurns, Math.trunc(pinnedTurn)));
		return [clamped];
	}
	if (scope === "visible" && visibleTurns.length > 0) {
		const seen = new Set<number>();
		for (const t of visibleTurns) {
			const n = Math.trunc(t);
			if (n >= 1 && n <= totalTurns) seen.add(n);
		}
		if (seen.size > 0) {
			return [...seen].sort((a, b) => a - b);
		}
	}
	return [totalTurns];
}

export interface PagerButtonRange {
	start: number;
	end: number;
}

export interface ToolsPagerLayout {
	prev: PagerButtonRange;
	next: PagerButtonRange;
	toggle: PagerButtonRange & { text: "[All]" | "[Sync]" };
	label: string;
	fillCols: number;
}

/**
 * Compute exact column coordinates for the tools panel bottom-frame turn pager:
 * `╰─[◀] <label> [▶]─[All]──…──[▶]─╯` (or `…──╯` without the live button).
 * Shared by both rendering and mouse hit-testing.
 */
export function toolsPagerButtons(
	width: number,
	label: string,
	scope: ToolsScope,
	hasLiveButton: boolean,
): ToolsPagerLayout | null {
	if (width < 30) return null;
	const toggleText: "[All]" | "[Sync]" = scope === "all" ? "[Sync]" : "[All]";
	const rightReserved = hasLiveButton ? 5 : 1; // "[▶]─╯" or "╯"
	const minFill = hasLiveButton ? 1 : 0;
	// Fixed prefix/controls: "╰─" (2) + "[◀]" (3) + " " (1) + " " (1) + "[▶]" (3) + "─" (1) + toggleText
	const fixedCols = 11 + toggleText.length;
	const maxLabelLen = width - rightReserved - minFill - fixedCols;
	if (maxLabelLen < 3) return null;
	const displayLabel =
		label.length > maxLabelLen ? label.slice(0, maxLabelLen) : label;

	const prev: PagerButtonRange = { start: 2, end: 5 };
	const nextStart = 5 + displayLabel.length + 2;
	const next: PagerButtonRange = { start: nextStart, end: nextStart + 3 };
	const toggleStart = next.end + 1;
	const toggle = {
		start: toggleStart,
		end: toggleStart + toggleText.length,
		text: toggleText,
	};
	const fillCols = width - rightReserved - toggle.end;
	return { prev, next, toggle, label: displayLabel, fillCols };
}

export interface DrawerHeightInput {
	open: boolean;
	height: number;
}

export interface DrawerHeightResult {
	thinking: number;
	tools: number;
}

/**
 * Clamp expanded drawer heights so Messages always keeps at least `minMessages`
 * rows and the editor keeps at least `editorReserve` rows.
 */
export function computeDrawerHeights(
	rows: number,
	thinking: DrawerHeightInput,
	tools: DrawerHeightInput,
	minMessages = 6,
	editorReserve = 6,
	minOpenHeight = 5,
): DrawerHeightResult {
	const tReq = thinking.open
		? Math.max(minOpenHeight, Math.min(30, thinking.height))
		: 1;
	const uReq = tools.open
		? Math.max(minOpenHeight, Math.min(30, tools.height))
		: 1;
	const budget = Math.max(2, rows - minMessages - editorReserve);
	if (tReq + uReq <= budget) {
		return { thinking: tReq, tools: uReq };
	}
	if (thinking.open && tools.open) {
		const minBoth = minOpenHeight * 2;
		if (budget <= minBoth) {
			const half = Math.max(1, Math.floor(budget / 2));
			return { thinking: half, tools: Math.max(1, budget - half) };
		}
		const ratio = tReq / (tReq + uReq);
		const tH = Math.max(
			minOpenHeight,
			Math.min(budget - minOpenHeight, Math.round(budget * ratio)),
		);
		return { thinking: tH, tools: Math.max(minOpenHeight, budget - tH) };
	}
	if (thinking.open) {
		return { thinking: Math.max(1, Math.min(tReq, budget - 1)), tools: 1 };
	}
	if (tools.open) {
		return { thinking: 1, tools: Math.max(1, Math.min(uReq, budget - 1)) };
	}
	return { thinking: 1, tools: 1 };
}

export interface DrawerBarSpan {
	start: number;
	end: number;
}

export interface DrawerBarLayout {
	showButtons: boolean;
	leftToggle: DrawerBarSpan | null;
	zoom: DrawerBarSpan | null;
	toggle: DrawerBarSpan | null;
	pager: {
		prev: DrawerBarSpan;
		next: DrawerBarSpan;
		toggle: DrawerBarSpan;
		label: string;
		toggleText: string;
	} | null;
	/** Columns available for the left title + summary text (between ╭ and fill). */
	labelRoom: number;
	/** Column where the pager starts (or null if no pager). */
	pagerStart: number | null;
}

/**
 * Pure column geometry for a 1-row DrawerHeader (shared by render and mouse
 * hit-testing so click targets always match painted cells).
 * Layout: `╭<label>─…─[◀] <pagerLabel> [▶]─[All]─[↗][▸]╮`
 */
export function drawerBarLayout(
	width: number,
	opts: {
		showPager: boolean;
		pagerLabel?: string;
		pagerToggleText?: string;
		minLabelCols?: number;
		leftToggleCols?: number;
	},
): DrawerBarLayout {
	const contentWidth = Math.max(1, width - 2);
	const showButtons = contentWidth >= 16;
	const zoom: DrawerBarSpan | null = showButtons
		? { start: width - 7, end: width - 4 }
		: null;
	const toggle: DrawerBarSpan | null = showButtons
		? { start: width - 4, end: width - 1 }
		: null;
	const buttonsWidth = showButtons ? 6 : 0;

	let pager: DrawerBarLayout["pager"] = null;
	let pagerStart: number | null = null;
	let pagerWidth = 0;

	if (opts.showPager && opts.pagerLabel && opts.pagerToggleText) {
		const labelText = ` ${opts.pagerLabel} `;
		const toggleText = opts.pagerToggleText;
		// `[◀]`(3) + labelText + `[▶]`(3) + `─`(1) + toggleText + `─`(1)
		const needed = 3 + labelText.length + 3 + 1 + toggleText.length + 1;
		const minLabel = opts.minLabelCols ?? 18;
		if (contentWidth - buttonsWidth - needed >= minLabel) {
			pagerWidth = needed;
			const start = width - 1 - buttonsWidth - needed;
			pagerStart = start;
			const prev: DrawerBarSpan = { start, end: start + 3 };
			const nextStart = prev.end + labelText.length;
			const next: DrawerBarSpan = { start: nextStart, end: nextStart + 3 };
			const toggleStart = next.end + 1;
			const pToggle: DrawerBarSpan = {
				start: toggleStart,
				end: toggleStart + toggleText.length,
			};
			pager = {
				prev,
				next,
				toggle: pToggle,
				label: opts.pagerLabel,
				toggleText,
			};
		}
	}

	const labelRoom = Math.max(1, contentWidth - buttonsWidth - pagerWidth);
	const leftCols = Math.max(0, Math.min(labelRoom, opts.leftToggleCols ?? 0));
	const leftToggle: DrawerBarSpan | null =
		leftCols > 0 ? { start: 1, end: 1 + leftCols } : null;
	return { showButtons, leftToggle, zoom, toggle, pager, labelRoom, pagerStart };
}

export interface ToolHudBadge {
	/** 1-cell Nerd Font icon (matching tail-claude-mux waterfall glyphs). */
	icon: string;
	/** 24-bit ANSI foreground escape for Catppuccin Mocha (dark) or Latte (light). */
	ansiColor: string;
	/** True when the tool name should still be printed after the icon (custom/MCP tools). */
	showName: boolean;
}

const COMPACT_ICON_TOOLS = new Set([
	"bash",
	"codemode",
	"run",
	"shell",
	"read",
	"grep",
	"find",
	"ls",
	"glob",
	"edit",
	"write",
	"notebookedit",
	"agent",
	"task",
]);

/**
 * Map a tool name to its 1-cell Nerd Font HUD badge and Catppuccin color
 * (reusing tail-claude-mux's waterfall glyph + palette vocabulary).
 */
export function toolHudBadge(name: string, light = false): ToolHudBadge {
	const lower = name.trim().toLowerCase();
	// Catppuccin Mocha (dark) vs Latte (light) 24-bit foreground codes.
	const blue = light ? "\x1b[38;2;30;102;245m" : "\x1b[38;2;137;180;250m";
	const peach = light ? "\x1b[38;2;254;100;11m" : "\x1b[38;2;250;179;135m";
	const green = light ? "\x1b[38;2;64;160;43m" : "\x1b[38;2;166;227;161m";
	const teal = light ? "\x1b[38;2;23;146;153m" : "\x1b[38;2;148;226;213m";
	const mauve = light ? "\x1b[38;2;136;57;239m" : "\x1b[38;2;203;166;247m";
	const yellow = light ? "\x1b[38;2;223;142;29m" : "\x1b[38;2;249;226;175m";

	const showName = !COMPACT_ICON_TOOLS.has(lower);

	if (
		lower === "read" ||
		lower === "grep" ||
		lower === "find" ||
		lower === "ls" ||
		lower === "glob" ||
		lower === "search"
	) {
		return { icon: "\uE28B", ansiColor: blue, showName }; // nf-fae-book_open_o
	}
	if (lower === "edit" || lower === "write" || lower === "notebookedit") {
		return { icon: "\uEE75", ansiColor: peach, showName }; // nf-fa-pen_nib
	}
	if (lower === "bash" || lower === "run" || lower === "shell") {
		return { icon: "\u{F0BE0}", ansiColor: green, showName }; // nf-md-wrench_outline
	}
	if (lower === "codemode") {
		return { icon: "\u{F0169}", ansiColor: yellow, showName }; // nf-md-code_braces
	}
	if (
		lower === "agent" ||
		lower === "task" ||
		lower === "sendmessage" ||
		lower === "listpeers" ||
		lower === "taskoutput" ||
		lower === "taskstop" ||
		lower === "skill"
	) {
		return { icon: "\u{F167A}", ansiColor: mauve, showName }; // nf-md-robot_outline
	}
	return { icon: "\u{F059F}", ansiColor: teal, showName }; // nf-md-web
}

const GENERIC_THINKING_OPENERS =
	/^(?:let me|let's|okay|ok\b|alright|sure\b|hmm+|wait\b|now\b|so\b|well\b|first\b|next\b|good\b|great\b|nice\b|right\b|interesting\b)/i;
const SIGNAL_THINKING_LINE =
	/(?:[a-zA-Z0-9_.-]+\.(?:ts|tsx|js|jsx|go|rb|py|md|json|sh)\b|`[^`]+`|\b[a-z][a-zA-Z0-9]*\([^)]*\)|->|=>|\b(?:fix|bug|error|fail|however|instead|actually|need to|should|because)\b)/i;

/**
 * Pick a compact 1-line headline for a ThinkingBlock.
 * Prefers the first non-empty line, but if it starts with generic filler
 * ("Let me check...", "Okay, ...") and a stronger signal line appears within
 * the first 5 non-empty lines, returns that signal line instead.
 */
export function pickThinkingHeadline(lines: readonly string[]): string {
	const nonEmpty: string[] = [];
	for (const raw of lines) {
		const trimmed = raw.trim().replace(/^#+\s*/, "").replace(/^[-*•]\s+/, "");
		if (trimmed.length > 0) {
			nonEmpty.push(trimmed);
			if (nonEmpty.length >= 5) break;
		}
	}
	if (nonEmpty.length === 0) return "";
	const first = nonEmpty[0]!;
	if (!GENERIC_THINKING_OPENERS.test(first) || SIGNAL_THINKING_LINE.test(first)) {
		return truncateInline(first, 120);
	}
	for (let i = 1; i < nonEmpty.length; i++) {
		if (SIGNAL_THINKING_LINE.test(nonEmpty[i]!)) {
			return truncateInline(nonEmpty[i]!, 120);
		}
	}
	return truncateInline(first, 120);
}

export interface ThinkingSummary {
	/** Bold heading title (markdown ** / # stripped) when the block opens with one, else "". */
	title: string;
	/** Inline body preview text joining the remaining lines for the rest of the row. */
	body: string;
}

const BOLD_HEADING_RE = /^\*\*([^*]+)\*\*$/;

/**
 * Extract a compact 1-row `{ title, body }` pair for a ThinkingBlock.
 * - If the first non-empty line is a markdown heading (`**Title**` or `# Title`),
 *   returns it as `title` (markers stripped) and joins subsequent lines into `body`.
 * - Otherwise returns `title: ""` and joins the block's non-empty lines into `body`
 *   (skipping a generic filler opener when a stronger signal line follows).
 */
export function pickThinkingSummary(
	lines: readonly string[],
	maxBodyChars = 320,
): ThinkingSummary {
	const nonEmpty: string[] = [];
	for (const raw of lines) {
		const trimmed = raw.trim();
		if (trimmed.length > 0) nonEmpty.push(trimmed);
	}
	if (nonEmpty.length === 0) return { title: "", body: "" };

	const first = nonEmpty[0]!;
	const boldMatch = BOLD_HEADING_RE.exec(first);
	const hashHeading = /^#+\s+(.+)$/.exec(first);
	if (boldMatch || hashHeading) {
		const title = truncateInline((boldMatch?.[1] ?? hashHeading?.[1] ?? "").trim(), 80);
		const rest = nonEmpty.slice(1).join(" ");
		return {
			title,
			body: rest ? truncateInline(rest, maxBodyChars) : "",
		};
	}

	let startIdx = 0;
	if (
		nonEmpty.length > 1 &&
		GENERIC_THINKING_OPENERS.test(first) &&
		!SIGNAL_THINKING_LINE.test(first)
	) {
		for (let i = 1; i < Math.min(5, nonEmpty.length); i++) {
			if (SIGNAL_THINKING_LINE.test(nonEmpty[i]!)) {
				startIdx = i;
				break;
			}
		}
	}
	const joined = nonEmpty.slice(startIdx).join(" ");
	return { title: "", body: truncateInline(joined, maxBodyChars) };
}

export default function (_pi: ExtensionAPI) {
	/* shared helper module, not a real extension */
}
