import { test } from "node:test";
import assert from "node:assert/strict";
import {
	appendStreamTail,
	capDisplayLine,
	capToolText,
	formatDuration,
	isInternalNotificationText,
	isToolExpanded,
	keepsInResponseOnly,
	liveTailLines,
	pickThinkingHeadline,
	pickThinkingSummary,
	selectActiveTurns,
	styleThinkingLine,
	thoughtsSinceLastUser,
	tokenizeThinkingLine,
	toolsPagerButtons,
	truncateInline,
	alignTurnSpans,
	computeDrawerHeights,
	drawerBarLayout,
	toolHudBadge,
	visibleTurnsInViewport,
	type ThinkingPalette,
	type TurnSpan,
	bashRowLabel,
	codemodeRowLabel,
	scriptOutput,
	scriptText,
	callDurationText,
	resultImages,
	scriptToolCalls,
	drawerRowLabel,
	capCommand,
	isDrawerTool,
	bashRowTime,
	durationText,
	firstLinePlain,
	fitToCells,
	padTime,
} from "../helpers.ts";
import { normalizeConfig } from "../ui-panels-config.ts";

test("truncateInline collapses whitespace and never splits a surrogate pair", () => {
	assert.equal(truncateInline("  a\n  b\tc  "), "a b c");
	assert.equal(truncateInline("abcdefghij", 5), "abcd…");
	// "abc😀…": the cut would land between the emoji's surrogates → drop it.
	const out = truncateInline("abc😀defgh", 5);
	assert.equal(out, "abc…");
});

test("capToolText keeps the newest suffix with a marker, within the cap", () => {
	assert.equal(capToolText("short", 100), "short");
	const s = "x".repeat(500) + "TAIL";
	const out = capToolText(s, 100);
	assert.ok(out.length <= 100);
	assert.ok(out.startsWith("[truncated: newest 100 of 504 chars]\n"));
	assert.ok(out.endsWith("TAIL"));
	// Never starts the kept suffix on a lone low surrogate.
	const emoji = "😀".repeat(200);
	const e = capToolText(emoji, 101).split("\n")[1];
	assert.ok(e.length % 2 === 0 && e.startsWith("😀"));
});

test("formatDuration", () => {
	assert.equal(formatDuration(420), "0.4s");
	assert.equal(formatDuration(2345), "2.3s");
	assert.equal(formatDuration(42_900), "42s");
	assert.equal(formatDuration(185_000), "3m05s");
	assert.equal(formatDuration(3_720_000), "1h02m");
	assert.equal(formatDuration(2345, true), "2s");
	assert.equal(formatDuration(-5), "0.0s");
});

test("appendStreamTail splits lines before capping (no lost lines)", () => {
	const lines: string[] = [];
	let tail = appendStreamTail(lines, "", "ab", 10);
	tail = appendStreamTail(lines, tail, "c\r\nline2\n" + "y".repeat(30) + "\nend", 10);
	assert.deepEqual(lines, ["abc", "line2", "y".repeat(30)]);
	assert.equal(tail, "end");
});

test("appendStreamTail drops the older half on overflow, not a sliding window", () => {
	const lines: string[] = [];
	let tail = "";
	const seen = new Set<number>();
	for (let i = 0; i < 100; i++) {
		tail = appendStreamTail(lines, tail, "abcdefghij", 40);
		seen.add(tail.length);
		assert.ok(tail.length <= 40);
	}
	assert.equal(lines.length, 0);
	// Start index changes only when the tail overflows (halves), so lengths
	// cycle 20..40 instead of pinning at 40 (which would slide every delta).
	assert.ok(seen.has(30) && seen.has(40));
});

test("capDisplayLine keeps the newest chars with an ellipsis", () => {
	assert.equal(capDisplayLine("short", 10), "short");
	assert.equal(capDisplayLine("0123456789abc", 8), "… 789abc"); // 8 units total
});

test("normalizeConfig: a non-object root reads as an empty config", () => {
	assert.deepEqual(normalizeConfig(null as never), normalizeConfig({}));
	assert.deepEqual(normalizeConfig([] as never), normalizeConfig({}));
	assert.deepEqual(normalizeConfig("x" as never), normalizeConfig({}));
});

test("normalizeConfig: thinkingScope is a strict turn|session read", () => {
	assert.equal(normalizeConfig({}).thinkingScope, "session");
	assert.equal(normalizeConfig({ thinkingScope: "session" }).thinkingScope, "session");
	assert.equal(normalizeConfig({ thinkingScope: "turn" }).thinkingScope, "turn");
	// Anything that is not the literal "turn" must fall back to the default.
	assert.equal(normalizeConfig({ thinkingScope: "all" as never }).thinkingScope, "session");
	assert.equal(normalizeConfig({ thinkingScope: true as never }).thinkingScope, "session");
	assert.equal(normalizeConfig(null as never).thinkingScope, "session");
});

test("thoughtsSinceLastUser keeps only the reasoning after the last user turn", () => {
	assert.deepEqual(
		thoughtsSinceLastUser([
			{ isUser: true, thoughts: [] },
			{ isUser: false, thoughts: ["a1", "a2"] },
			{ isUser: true, thoughts: [] },
			{ isUser: false, thoughts: ["b1"] },
		]),
		["b1"],
	);
	// No user message yet: the whole sequence counts as one turn.
	assert.deepEqual(thoughtsSinceLastUser([{ isUser: false, thoughts: ["only"] }]), ["only"]);
	// A trailing user message that has not been answered yet leaves it empty.
	assert.deepEqual(
		thoughtsSinceLastUser([
			{ isUser: false, thoughts: ["old"] },
			{ isUser: true, thoughts: [] },
		]),
		[],
	);
	assert.deepEqual(thoughtsSinceLastUser([]), []);
});

test("liveTailLines keeps indentation, blanks and the newest lines", () => {
	assert.deepEqual(liveTailLines("a\n  b\n\nc\n\n", 10), { lines: ["a", "  b", "", "c"], hidden: 0 });
	assert.deepEqual(liveTailLines("1\n2\n3\n4", 2), { lines: ["3", "4"], hidden: 2 });
	assert.deepEqual(liveTailLines("", 5), { lines: [], hidden: 0 });
});

test("liveTailLines sanitises escapes, carriage returns and tabs", () => {
	// Colours and OSC hyperlinks are dropped; a CRLF ending is harmless.
	assert.deepEqual(
		liveTailLines("\x1b[31mred\x1b[0m\r\n\x1b]8;;http://x\x07link\x1b]8;;\x07", 5).lines,
		["red", "link"],
	);
	// Progress bar redraws: only the text after the last \r stays.
	assert.deepEqual(liveTailLines("10%\r50%\r100%", 5).lines, ["100%"]);
	// Tabs expand to 8-column stops; other control chars vanish.
	assert.deepEqual(liveTailLines("a\tb\x07", 5).lines, ["a       b"]);
});

test("keepsInResponseOnly drops bash calls and text-less assistant messages only", () => {
	const child = (name: string, lastMessage?: { content?: unknown }) => ({
		constructor: { name },
		lastMessage,
	});
	const toolRow = (toolName: string) => ({
		constructor: { name: "ToolExecutionComponent" },
		toolName,
	});
	assert.equal(keepsInResponseOnly(toolRow("bash")), false);
	assert.equal(keepsInResponseOnly(toolRow("read")), true);
	assert.equal(keepsInResponseOnly(toolRow("edit")), true);
	assert.equal(keepsInResponseOnly(toolRow("my_custom_tool")), true);
	assert.equal(keepsInResponseOnly(child("UserMessageComponent")), true);
	assert.equal(keepsInResponseOnly(child("CustomEntryComponent")), true);
	assert.equal(keepsInResponseOnly(child("Spacer")), true);
	const text = { type: "text", text: "Done." };
	const thinking = { type: "thinking", thinking: "hm" };
	const call = { type: "toolCall", name: "bash" };
	assert.equal(
		keepsInResponseOnly(child("AssistantMessageComponent", { content: [thinking, text] })),
		true,
	);
	assert.equal(
		keepsInResponseOnly(child("AssistantMessageComponent", { content: [thinking, call] })),
		false,
	);
	assert.equal(
		keepsInResponseOnly(
			child("AssistantMessageComponent", { content: [{ type: "text", text: "  " }] }),
		),
		false,
	);
	// Still streaming, with no message yet: kept, it draws nothing.
	assert.equal(keepsInResponseOnly(child("AssistantMessageComponent")), true);
});

test("isInternalNotificationText matches task-notification and progress-warning XML only", () => {
	assert.equal(
		isInternalNotificationText("<task-notification>\n<task-id>1</task-id>\n</task-notification>"),
		true,
	);
	assert.equal(
		isInternalNotificationText("  \n\t<progress-warning>\n<summary>x</summary>\n</progress-warning>"),
		true,
	);
	assert.equal(isInternalNotificationText("Please inspect <task-notification> rendering"), false);
	assert.equal(isInternalNotificationText("normal user message"), false);
	assert.equal(isInternalNotificationText(""), false);
});

test("keepsInResponseOnly drops internal notification user components while keeping normal user messages", () => {
	const user = (text?: unknown) => ({
		constructor: { name: "UserMessageComponent" },
		text,
	});
	assert.equal(
		keepsInResponseOnly(user("<task-notification>\n<status>completed</status>\n</task-notification>")),
		false,
	);
	assert.equal(
		keepsInResponseOnly(user("  <progress-warning>\n<summary>work</summary>\n</progress-warning>")),
		false,
	);
	assert.equal(keepsInResponseOnly(user("Explain <task-notification>")), true);
	assert.equal(keepsInResponseOnly(user("Hello")), true);
	assert.equal(keepsInResponseOnly(user(undefined)), true);
});

test("normalizeConfig loads a config that still carries a responseSource key", () => {
	const cfg = normalizeConfig({ responseSource: "messages", trimResponse: true } as any);
	assert.equal(cfg.trimResponse, true);
	assert.equal("responseSource" in cfg, false);
});

test("normalizeConfig: drawers keeps only well-typed open and height per drawer", () => {
	assert.deepEqual(normalizeConfig({}).drawers, {});
	assert.deepEqual(normalizeConfig({ drawers: "bad" as any }).drawers, {});
	assert.deepEqual(normalizeConfig({ drawers: [] as any }).drawers, {});
	assert.deepEqual(
		normalizeConfig({
			drawers: {
				thinking: { open: true, height: 12 },
				tools: { open: false, height: 14 },
			},
		}).drawers,
		{
			thinking: { open: true, height: 12 },
			tools: { open: false, height: 14 },
		},
	);
	assert.deepEqual(
		normalizeConfig({
			drawers: {
				thinking: { open: "yes", height: "12" },
				tools: { height: 9 },
				other: { open: true },
			} as any,
		}).drawers,
		{ thinking: {}, tools: { height: 9 } },
	);
});

test("normalizeConfig ignores keys it does not know", () => {
	const withExtras = normalizeConfig({
		toolMode: "full",
		slots: { main: "messages" },
		layoutMode: "drawers",
		layouts: { drawers: { thinking: { open: true } } },
		thinkingHud: false,
		bandHeight: 13,
	} as any);
	assert.deepEqual(withExtras, normalizeConfig({ toolMode: "full" }));
});

test("isToolExpanded resolves precedence: override > zoom > global > default", () => {
	const empty = new Map<string, boolean>();
	const active = { id: "t1", active: true, isError: false };
	const errored = { id: "t2", active: false, isError: true };
	const clean = { id: "t3", active: false, isError: false };

	// Default (globalOverride = null, not zoomed): only active expands; completed/errored collapse.
	assert.equal(isToolExpanded(active, empty, null), true);
	assert.equal(isToolExpanded(errored, empty, null), false);
	assert.equal(isToolExpanded(clean, empty, null), false);

	// Global "all" expands even clean completed tools.
	assert.equal(isToolExpanded(clean, empty, "all"), true);
	assert.equal(isToolExpanded(active, empty, "all"), true);

	// Global "none" collapses even active & errored tools.
	assert.equal(isToolExpanded(active, empty, "none"), false);
	assert.equal(isToolExpanded(errored, empty, "none"), false);
	assert.equal(isToolExpanded(clean, empty, "none"), false);

	// zoomedTools expands everything (including when globalOverride === "none").
	assert.equal(isToolExpanded(clean, empty, null, true), true);
	assert.equal(isToolExpanded(clean, empty, "none", true), true);

	// Per-tool override beats default, global, AND zoomedTools.
	const overrides = new Map<string, boolean>([
		["t1", false],
		["t3", true],
	]);
	assert.equal(isToolExpanded(active, overrides, null), false);
	assert.equal(isToolExpanded(active, overrides, "all", true), false);
	assert.equal(isToolExpanded(clean, overrides, null), true);
	assert.equal(isToolExpanded(clean, overrides, "none"), true);
});

test("tokenizeThinkingLine highlights semantic cues with lossless round-trip", () => {
	const samples = [
		"**Step 1**: Wait, check `foo()` in split-view.ts and src/a/b.ts (v1.5.0).",
		"Maybe there is a bug or error in ~/.pi/agent/ui-panels.json; let's plan to refactor via bash and Agent.",
		"Actually, the tests passed — verified with evidence using read and edit on package.json.",
		"See https://example.com/error/test.ts for version 1.5.0 and agent notes.",
		"Plain prose without any special cues at all.",
		"",
	];
	for (const line of samples) {
		const tokens = tokenizeThinkingLine(line);
		assert.equal(
			tokens.map((t) => t.text).join(""),
			line,
			`lossless round-trip failed for: ${line}`,
		);
		for (let i = 1; i < tokens.length; i++) {
			assert.notEqual(
				tokens[i - 1]!.kind === "plain" && tokens[i]!.kind === "plain",
				true,
				`adjacent plain tokens were not merged in: ${line}`,
			);
		}
	}

	// Headings, inline code, and paths take priority over inner keywords.
	assert.deepEqual(
		tokenizeThinkingLine("**Plan next** and `check()` in split-view.ts and src/a/b.ts"),
		[
			{ kind: "heading", text: "**Plan next**" },
			{ kind: "plain", text: " and " },
			{ kind: "code", text: "`check()`" },
			{ kind: "plain", text: " in " },
			{ kind: "path", text: "split-view.ts" },
			{ kind: "plain", text: " and " },
			{ kind: "path", text: "src/a/b.ts" },
		],
	);

	// Version numbers and bare URLs are NOT matched as paths or inner keywords.
	assert.deepEqual(
		tokenizeThinkingLine("Release 1.5.0 at https://example.com/error/foo.ts stays plain"),
		[{ kind: "plain", text: "Release 1.5.0 at https://example.com/error/foo.ts stays plain" }],
	);

	// All semantic categories: error, caution, verify, plan, hypothesis, tool.
	assert.deepEqual(
		tokenizeThinkingLine("Bug wait verify plan maybe bash Agent agent"),
		[
			{ kind: "error", text: "Bug" },
			{ kind: "plain", text: " " },
			{ kind: "caution", text: "wait" },
			{ kind: "plain", text: " " },
			{ kind: "verify", text: "verify" },
			{ kind: "plain", text: " " },
			{ kind: "plan", text: "plan" },
			{ kind: "plain", text: " " },
			{ kind: "hypothesis", text: "maybe" },
			{ kind: "plain", text: " " },
			{ kind: "tool", text: "bash" },
			{ kind: "plain", text: " " },
			{ kind: "tool", text: "Agent" },
			{ kind: "plain", text: " agent" },
		],
	);

	// ANSI passthrough: pre-styled divider returns a single plain token untouched.
	const ansiDivider = "\x1b[2m──────────\x1b[22m";
	assert.deepEqual(tokenizeThinkingLine(ansiDivider), [
		{ kind: "plain", text: ansiDivider },
	]);
});

test("styleThinkingLine maps each token kind through the palette", () => {
	const palette: ThinkingPalette = {
		plain: (t) => t,
		heading: (t) => `<H:${t}>`,
		code: (t) => `<C:${t}>`,
		path: (t) => `<P:${t}>`,
		tool: (t) => `<T:${t}>`,
		error: (t) => `<E:${t}>`,
		caution: (t) => `<W:${t}>`,
		verify: (t) => `<V:${t}>`,
		plan: (t) => `<PL:${t}>`,
		hypothesis: (t) => `<HY:${t}>`,
	};
	assert.equal(
		styleThinkingLine("**Goal**: wait, check `fn()` in helpers.ts via read (bug? maybe)", palette),
		"<H:**Goal**>: <W:wait>, <V:check> <C:`fn()`> in <P:helpers.ts> via <T:read> (<E:bug>? <HY:maybe>)",
	);
});

test("pickThinkingHeadline skips generic filler openers when a signal line follows", () => {
	assert.equal(
		pickThinkingHeadline([
			"",
			"Let me check the files.",
			"Inspecting layout-drawers.ts for the drag threshold.",
		]),
		"Inspecting layout-drawers.ts for the drag threshold.",
	);
	assert.equal(
		pickThinkingHeadline(["Fixing `alignTurnSpans` across compaction boundary"]),
		"Fixing `alignTurnSpans` across compaction boundary",
	);
	assert.equal(
		pickThinkingHeadline(["Let me think about this carefully."]),
		"Let me think about this carefully.",
	);
	assert.equal(pickThinkingHeadline(["", "   "]), "");
	assert.equal(normalizeConfig({}).thinkingMode, "compact");
	assert.equal(normalizeConfig({ thinkingMode: "full" }).thinkingMode, "full");
	assert.equal(normalizeConfig({ thinkingMode: "bogus" as any }).thinkingMode, "compact");
	assert.deepEqual(
		pickThinkingSummary([
			"**Constructing Wave 2 Features**",
			"",
			"Adding drawers-below and compact thinking cards.",
			"Next step is testing.",
		]),
		{
			title: "Constructing Wave 2 Features",
			body: "Adding drawers-below and compact thinking cards. Next step is testing.",
		},
	);
	assert.deepEqual(
		pickThinkingSummary(["## Checking Alignment", "Inspecting layout-drawers.ts"]),
		{
			title: "Checking Alignment",
			body: "Inspecting layout-drawers.ts",
		},
	);
	assert.deepEqual(
		pickThinkingSummary(["Let me check.", "Inspecting layout-drawers.ts now."]),
		{
			title: "",
			body: "Inspecting layout-drawers.ts now.",
		},
	);
});

test("toolHudBadge maps core tools to compact 1-cell Nerd Font glyphs and custom tools with names", () => {
	const bash = toolHudBadge("bash", false);
	assert.equal(bash.icon, "\u{F0BE0}");
	assert.equal(bash.showName, false);
	assert.ok(bash.ansiColor.includes("166;227;161"));

	const codemode = toolHudBadge("codemode", false);
	assert.equal(codemode.icon, "\u{F0169}");
	assert.equal(codemode.showName, false);

	const edit = toolHudBadge("Edit", false);
	assert.equal(edit.icon, "\uEE75");
	assert.equal(edit.showName, false);

	const read = toolHudBadge("read", true);
	assert.equal(read.icon, "\uE28B");
	assert.equal(read.showName, false);
	assert.ok(read.ansiColor.includes("30;102;245"));

	const agent = toolHudBadge("Agent", false);
	assert.equal(agent.icon, "\u{F167A}");
	assert.equal(agent.showName, false);

	const mcp = toolHudBadge("mcp_linear_search", false);
	assert.equal(mcp.icon, "\u{F059F}");
	assert.equal(mcp.showName, true);
});

test("computeDrawerHeights clamps open drawers proportionally and preserves Messages/editor budget", () => {
	// Plenty of room: exact requested heights.
	assert.deepEqual(
		computeDrawerHeights(45, { open: true, height: 10 }, { open: true, height: 14 }),
		{ thinking: 10, tools: 14 },
	);
	// Collapsed drawers always take 1 row.
	assert.deepEqual(
		computeDrawerHeights(45, { open: false, height: 10 }, { open: false, height: 14 }),
		{ thinking: 1, tools: 1 },
	);
	// Tight terminal (28 rows -> budget 16): shrinks proportionally, sums to 16.
	const tight = computeDrawerHeights(
		28,
		{ open: true, height: 12 },
		{ open: true, height: 18 },
	);
	assert.equal(tight.thinking + tight.tools, 16);
	assert.ok(tight.thinking >= 5 && tight.tools >= 5);
	// Single open drawer on tight terminal leaves 1 row for the collapsed sibling.
	const single = computeDrawerHeights(
		22,
		{ open: false, height: 10 },
		{ open: true, height: 20 },
	);
	assert.deepEqual(single, { thinking: 1, tools: 9 });
});

test("drawerBarLayout computes exact non-overlapping hit spans for buttons and collapsed pager", () => {
	const wide = drawerBarLayout(100, {
		showPager: true,
		pagerLabel: "Turn 3/8",
		pagerToggleText: "[All]",
		leftToggleCols: 12,
	});
	assert.equal(wide.showButtons, true);
	assert.deepEqual(wide.leftToggle, { start: 1, end: 13 });
	assert.deepEqual(wide.zoom, { start: 93, end: 96 });
	assert.deepEqual(wide.toggle, { start: 96, end: 99 });
	assert.ok(wide.pager !== null);
	assert.equal(wide.pager.prev.end - wide.pager.prev.start, 3);
	assert.equal(wide.pager.next.end - wide.pager.next.start, 3);
	assert.equal(wide.pager.toggle.end - wide.pager.toggle.start, 5);
	// Pager ends 1 border char before zoom button.
	assert.equal(wide.pager.toggle.end + 1, wide.zoom!.start);
	// Narrow terminal omits pager gracefully while keeping zoom/toggle buttons.
	const narrow = drawerBarLayout(36, {
		showPager: true,
		pagerLabel: "Turn 3/8",
		pagerToggleText: "[All]",
	});
	assert.equal(narrow.showButtons, true);
	assert.equal(narrow.pager, null);
	// Very narrow omits buttons too.
	const tiny = drawerBarLayout(14, { showPager: false });
	assert.equal(tiny.showButtons, false);
	assert.equal(tiny.zoom, null);
	assert.equal(tiny.toggle, null);
});

test("alignTurnSpans aligns post-compaction spans in both directions", () => {
	const raw = [
		{ turn: 1, startRow: 10, endRow: 25 },
		{ turn: 2, startRow: 25, endRow: 40 },
	];
	assert.deepEqual(alignTurnSpans(raw, 2), raw);
	// Fewer rendered spans than totalTurns: right-align.
	assert.deepEqual(alignTurnSpans(raw, 15), [
		{ turn: 14, startRow: 10, endRow: 25 },
		{ turn: 15, startRow: 25, endRow: 40 },
	]);
	// More rendered spans than totalTurns (live compaction before reload): keep trailing totalTurns renumbered 1..totalTurns.
	const preAndPost = [
		{ turn: 1, startRow: 0, endRow: 10 },
		{ turn: 2, startRow: 10, endRow: 20 },
		{ turn: 3, startRow: 20, endRow: 30 },
		{ turn: 4, startRow: 30, endRow: 45 },
	];
	assert.deepEqual(alignTurnSpans(preAndPost, 2), [
		{ turn: 1, startRow: 20, endRow: 30 },
		{ turn: 2, startRow: 30, endRow: 45 },
	]);
	assert.deepEqual(alignTurnSpans([], 15), []);
});

test("visibleTurnsInViewport handles single, multiple, out-of-range, and empty spans", () => {
	assert.deepEqual(visibleTurnsInViewport([], 0, 20), []);

	const spans: TurnSpan[] = [
		{ turn: 1, startRow: 10, endRow: 25 },
		{ turn: 2, startRow: 25, endRow: 45 },
		{ turn: 3, startRow: 45, endRow: 60 },
	];

	// Single visible turn
	assert.deepEqual(visibleTurnsInViewport(spans, 12, 10), [1]);
	assert.deepEqual(visibleTurnsInViewport(spans, 25, 20), [2]);

	// Multiple visible turns (overlapping boundary)
	assert.deepEqual(visibleTurnsInViewport(spans, 20, 10), [1, 2]);
	assert.deepEqual(visibleTurnsInViewport(spans, 20, 30), [1, 2, 3]);

	// Scroll before first span (e.g. startup header rows 0..9)
	assert.deepEqual(visibleTurnsInViewport(spans, 0, 5), [1]);

	// Scroll past last span
	assert.deepEqual(visibleTurnsInViewport(spans, 70, 10), [3]);

	// Zero/negative viewport height clamps to 1 row
	assert.deepEqual(visibleTurnsInViewport(spans, 25, 0), [2]);
});

test("selectActiveTurns handles all, pinnedTurn clamping, visible filtering, and fallback", () => {
	// scope === "all" with no pin -> null (show all)
	assert.equal(
		selectActiveTurns({
			scope: "all",
			totalTurns: 5,
			pinnedTurn: null,
			visibleTurns: [2, 3],
		}),
		null,
	);

	// totalTurns <= 0 -> []
	assert.deepEqual(
		selectActiveTurns({
			scope: "visible",
			totalTurns: 0,
			pinnedTurn: null,
			visibleTurns: [1],
		}),
		[],
	);

	// pinnedTurn overrides both "visible" and "all" and clamps to [1, totalTurns]
	assert.deepEqual(
		selectActiveTurns({
			scope: "all",
			totalTurns: 5,
			pinnedTurn: 3,
			visibleTurns: [1, 2],
		}),
		[3],
	);
	assert.deepEqual(
		selectActiveTurns({
			scope: "visible",
			totalTurns: 5,
			pinnedTurn: 0,
			visibleTurns: [2],
		}),
		[1],
	);
	assert.deepEqual(
		selectActiveTurns({
			scope: "visible",
			totalTurns: 5,
			pinnedTurn: 99,
			visibleTurns: [2],
		}),
		[5],
	);

	// scope === "visible" filters invalid turns, deduplicates, and sorts ascending
	assert.deepEqual(
		selectActiveTurns({
			scope: "visible",
			totalTurns: 5,
			pinnedTurn: null,
			visibleTurns: [4, 2, 4, 0, 9],
		}),
		[2, 4],
	);

	// Fallback to latest turn when visibleTurns is empty or all invalid, or scope === "turn"
	assert.deepEqual(
		selectActiveTurns({
			scope: "visible",
			totalTurns: 5,
			pinnedTurn: null,
			visibleTurns: [],
		}),
		[5],
	);
	assert.deepEqual(
		selectActiveTurns({
			scope: "visible",
			totalTurns: 5,
			pinnedTurn: null,
			visibleTurns: [0, 8],
		}),
		[5],
	);
	assert.deepEqual(
		selectActiveTurns({
			scope: "turn",
			totalTurns: 5,
			pinnedTurn: null,
			visibleTurns: [1, 2],
		}),
		[5],
	);
});

test("toolsPagerButtons computes exact non-overlapping column ranges", () => {
	assert.equal(toolsPagerButtons(29, "Turn 1/3", "visible", false), null);

	const withLive = toolsPagerButtons(40, "Turn 3/5", "visible", true);
	assert.ok(withLive);
	assert.deepEqual(withLive.prev, { start: 2, end: 5 });
	assert.deepEqual(withLive.next, { start: 15, end: 18 });
	assert.deepEqual(withLive.toggle, { start: 19, end: 24, text: "[All]" });
	assert.equal(withLive.fillCols, 11); // 24 + 11 + 5 === 40

	const allNoLive = toolsPagerButtons(32, "All (5)", "all", false);
	assert.ok(allNoLive);
	assert.equal(allNoLive.toggle.text, "[Sync]");
	assert.equal(allNoLive.toggle.end + allNoLive.fillCols + 1, 32);
});

test("normalizeConfig handles toolsScope strictly with default visible", () => {
	assert.equal(normalizeConfig({}).toolsScope, "visible");
	assert.equal(normalizeConfig({ toolsScope: "visible" }).toolsScope, "visible");
	assert.equal(normalizeConfig({ toolsScope: "turn" }).toolsScope, "turn");
	assert.equal(normalizeConfig({ toolsScope: "all" }).toolsScope, "all");
	assert.equal(
		normalizeConfig({ toolsScope: "bogus" as any }).toolsScope,
		"visible",
	);
	assert.equal(
		normalizeConfig({ toolsScope: 123 as any }).toolsScope,
		"visible",
	);
	assert.equal(
		normalizeConfig({ toolsScope: null as any }).toolsScope,
		"visible",
	);
});




test("durationText: tenths under 10s, whole seconds under a minute, minutes past it", () => {
	assert.equal(durationText(400), "0.4s");
	assert.equal(durationText(9_999), "9.9s");
	assert.equal(durationText(12_300), "12s");
	assert.equal(durationText(65_000), "1m05s");
	assert.equal(durationText(-5), "0.0s");
});

test("bashRowTime: live seconds while running, duration when ended, empty when unknown", () => {
	assert.equal(bashRowTime({ active: true, startedAt: 1_000 }, 8_900), "7s");
	assert.equal(bashRowTime({ active: true, startedAt: 1_000 }, 1_200), "0s");
	assert.equal(bashRowTime({ active: false, startedAt: 0, endedAt: 400 }, 9_999), "0.4s");
	assert.equal(bashRowTime({ active: false, startedAt: 0, endedAt: 65_000 }, 0), "1m05s");
	assert.equal(bashRowTime({ active: false }, 0), "");
	assert.equal(bashRowTime({ active: false, startedAt: 0 }, 0), "");
});

test("firstLinePlain keeps the first non-blank line without control characters", () => {
	assert.equal(firstLinePlain("\n  ls -la\ncat x"), "ls -la");
	assert.equal(firstLinePlain("a\tb\x1b\x07c"), "a bc");
	assert.equal(firstLinePlain(""), "");
});

test("bashRowLabel prefers the description and falls back to the command", () => {
	assert.deepEqual(bashRowLabel("List files\nmore", "ls"), {
		text: "List files",
		isDescription: true,
	});
	assert.deepEqual(bashRowLabel("  ", "git status\ngit log"), {
		text: "git status",
		isDescription: false,
	});
	assert.deepEqual(bashRowLabel(undefined, "npm test"), {
		text: "npm test",
		isDescription: false,
	});
});

test("fitToCells cuts with a final ellipsis only when the text overflows", () => {
	assert.equal(fitToCells("hello", 5), "hello");
	assert.equal(fitToCells("hello world", 6), "hello…");
	assert.equal(fitToCells("hello", 1), "…");
	assert.equal(fitToCells("hello", 0), "");
	assert.equal(fitToCells("ab", 1, (t) => t.length * 2), "…");
});

test("padTime pads to the widest time so labels line up", () => {
	assert.equal(padTime("0.4s", 5), "0.4s ");
	assert.equal(padTime("1m05s", 5), "1m05s");
	assert.equal(padTime("", 3), "   ");
});

test("keepsInResponseOnly keeps a text-less assistant message that stopped on an error or abort", () => {
	const assistant = (stopReason: string) => ({
		constructor: { name: "AssistantMessageComponent" },
		lastMessage: { content: [{ type: "thinking", thinking: "hm" }], stopReason },
	});
	assert.equal(keepsInResponseOnly(assistant("error")), true);
	assert.equal(keepsInResponseOnly(assistant("aborted")), true);
	assert.equal(keepsInResponseOnly(assistant("toolUse")), false);
});

test("a 50,000 character one-line command is capped and its label cut fast", () => {
	const command = "echo " + "x".repeat(50_000);
	const started = performance.now();
	const stored = capCommand(command);
	const label = fitToCells(bashRowLabel(undefined, stored).text, 80);
	const elapsed = performance.now() - started;
	assert.ok(stored.length <= 32 * 1024);
	assert.ok(stored.startsWith("echo x"));
	assert.equal(Array.from(label).length, 80);
	assert.ok(label.endsWith("…"));
	assert.ok(elapsed < 50, `took ${elapsed}ms`);
});

test("isDrawerTool holds the main agent's bash and codemode calls only", () => {
	assert.equal(isDrawerTool("bash"), true);
	assert.equal(isDrawerTool("codemode"), true);
	assert.equal(isDrawerTool("read"), false);
	assert.equal(isDrawerTool("bash", "call_1"), false);
	assert.equal(isDrawerTool("bash", ""), true);
	const row = (toolName: string) => ({ constructor: { name: "ToolExecutionComponent" }, toolName });
	assert.equal(keepsInResponseOnly(row("codemode")), false);
	assert.equal(keepsInResponseOnly(row("read")), true);
});

test("codemodeRowLabel skips the options line and prefers a leading comment", () => {
	const options = '// @options: {"timeout_ms": 60000}';
	assert.deepEqual(codemodeRowLabel(`${options}\n\n//  List the files\nawait tools.bash({})`), {
		text: "List the files",
		isDescription: true,
	});
	assert.deepEqual(codemodeRowLabel("/* Count lines */ const n = 1;"), {
		text: "Count lines",
		isDescription: true,
	});
	assert.deepEqual(codemodeRowLabel("/** Doc\n * more */"), { text: "Doc", isDescription: true });
	assert.deepEqual(codemodeRowLabel(`${options}\n\tconst a = 1;\n// later`), {
		text: "const a = 1;",
		isDescription: false,
	});
	assert.deepEqual(codemodeRowLabel("//\nconst b = 2;"), { text: "const b = 2;", isDescription: false });
	assert.deepEqual(codemodeRowLabel("/**\n * Count the TODOs per file\n */\nrun();"), {
		text: "Count the TODOs per file",
		isDescription: true,
	});
	assert.deepEqual(codemodeRowLabel("//\n// Real label\nrun();"), {
		text: "Real label",
		isDescription: true,
	});
	assert.deepEqual(codemodeRowLabel("/*\n\n*/\nrun();"), { text: "run();", isDescription: false });
	assert.deepEqual(codemodeRowLabel(""), { text: "", isDescription: false });
	assert.deepEqual(drawerRowLabel({ name: "codemode", description: "ignored", command: "x()" }), {
		text: "x()",
		isDescription: false,
	});
	assert.deepEqual(drawerRowLabel({ name: "bash", description: "Desc", command: "ls" }), {
		text: "Desc",
		isDescription: true,
	});
});

test("a 50,000 character codemode script is capped and its label cut fast", () => {
	const script = "const s = '" + "x".repeat(50_000) + "';\n".repeat(2);
	const started = performance.now();
	const label = fitToCells(codemodeRowLabel(capCommand(script)).text, 80);
	const elapsed = performance.now() - started;
	assert.equal(Array.from(label).length, 80);
	assert.ok(label.startsWith("const s = 'x"));
	assert.ok(elapsed < 50, `took ${elapsed}ms`);
});

test("scriptOutput drops the codemode result header", () => {
	assert.equal(scriptOutput("Script completed\nWall time 0.3 seconds\nOutput:\nhello\n"), "hello\n");
	assert.equal(scriptOutput("Script failed\nWall time 1.0 seconds\nOutput:\nScript error:\nboom"), "Script error:\nboom");
	assert.equal(scriptOutput("plain text"), "plain text");
});

test("scriptToolCalls reads the call list and ignores malformed entries", () => {
	assert.deepEqual(scriptToolCalls(undefined), []);
	assert.deepEqual(
		scriptToolCalls({
			calls: [
				{ id: "a/1", name: "bash", args: '{"command":"ls"}', status: "ok", durationMs: 12 },
				{ id: "a/2", name: "read", args: "{}", status: "error", error: "nope" },
				{ id: "a/3" },
			],
		}),
		[
			{ name: "bash", args: '{"command":"ls"}', status: "ok", durationMs: 12, error: undefined },
			{ name: "read", args: "{}", status: "error", durationMs: undefined, error: "nope" },
		],
	);
});

test("scriptText turns CRLF and CR line breaks into LF", () => {
	assert.equal(scriptText("a\r\nb\rc\n"), "a\nb\nc\n");
});

test("callDurationText shows whole milliseconds under one second", () => {
	assert.equal(callDurationText(42.4), "42ms");
	assert.equal(callDurationText(999.4), "999ms");
	assert.equal(callDurationText(1500), "1.5s");
});

test("resultImages keeps the newest image items only", () => {
	const img = (n: number) => ({ type: "image", data: `d${n}`, mimeType: "image/png" });
	const content = [{ type: "text", text: "/tmp/a.png" }, img(1), img(2), img(3)];
	assert.deepEqual(resultImages({ content }, 2), [
		{ data: "d2", mimeType: "image/png" },
		{ data: "d3", mimeType: "image/png" },
	]);
	assert.deepEqual(resultImages(undefined, 2), []);
});

test("bashRowTime shows the saved run time of a resumed call", () => {
	assert.equal(bashRowTime({ active: false, durationMs: 420 }, 0), "0.4s");
	assert.equal(bashRowTime({ active: false }, 0), "");
});
