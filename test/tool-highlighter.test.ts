import test from "node:test";
import assert from "node:assert/strict";
import { initTheme, type Theme, type ThemeColor } from "@earendil-works/pi-coding-agent";
import {
	initToolHighlighter,
	isTreeSitterReady,
	highlightBashCommand,
	styleDrawerRowLabel,
	highlightJavaScript,
	highlightCliOutputLine,
	highlightCliOutput,
	isLightTheme,
} from "../tool-highlighter.ts";
import { scriptText } from "../helpers.ts";

const ANSI_RE = /\x1b\[[0-9;]*m/g;
const stripAnsi = (s: string): string => s.replace(ANSI_RE, "");

/**
 * Minimal deterministic mock Theme that tags each semantic token with a unique
 * ANSI SGR code so tests can assert exact color assignments AND lossless
 * ANSI-stripped round-trips.
 */
const TOKEN_SGR: Record<string, string> = {
	success: "\x1b[32m",
	error: "\x1b[31m",
	warning: "\x1b[33m",
	mdLink: "\x1b[36m",
	mdCode: "\x1b[35m",
	dim: "\x1b[2m",
	accent: "\x1b[34m",
	syntaxFunction: "\x1b[94m",
	syntaxString: "\x1b[92m",
	syntaxOperator: "\x1b[96m",
	syntaxVariable: "\x1b[91m",
	syntaxNumber: "\x1b[93m",
};

function makeMockTheme(appearance: "dark" | "light" = "dark"): Theme {
	return {
		appearance,
		fg(color: ThemeColor, text: string): string {
			const code = TOKEN_SGR[color] ?? "\x1b[37m";
			return `${code}${text}\x1b[0m`;
		},
		bold(text: string): string {
			return `\x1b[1m${text}\x1b[22m`;
		},
	} as unknown as Theme;
}

test("isLightTheme detects light appearance and defaults to dark", () => {
	assert.equal(isLightTheme(undefined), false);
	assert.equal(isLightTheme(makeMockTheme("dark")), false);
	assert.equal(isLightTheme(makeMockTheme("light")), true);
});

test("highlightBashCommand fallback works before Tree-sitter init and is lossless", () => {
	const theme = makeMockTheme("dark");
	const cmd = 'rg -n --glob="*.ts" "RichToolsBody" src/split-view.ts | head -n 5';
	const styled = highlightBashCommand(cmd, theme, false);

	assert.ok(styled.includes("\x1b["), "expected ANSI escape codes");
	assert.equal(stripAnsi(styled), cmd, "stripping ANSI must preserve exact command");
	// Flags should be styled with warning color, distinct from quoted strings.
	assert.ok(styled.includes(`${TOKEN_SGR.warning}-n\x1b[0m`));
	assert.ok(styled.includes(`${TOKEN_SGR.warning}--glob\x1b[0m`));
	assert.ok(styled.includes(`${TOKEN_SGR.mdLink}src/split-view.ts\x1b[0m`));

	// ANSI-passthrough invariant.
	const preColored = "\x1b[32mecho ok\x1b[0m";
	assert.equal(highlightBashCommand(preColored, theme), preColored);
	assert.equal(highlightBashCommand("", theme), "");
});

test("initToolHighlighter loads the bash grammar once and calls back each time", async () => {
	let readyCount = 0;
	await initToolHighlighter(() => {
		readyCount++;
	});
	assert.equal(isTreeSitterReady(), true);
	assert.equal(readyCount, 1);

	// Idempotent second call invokes callback without re-initializing.
	await initToolHighlighter(() => {
		readyCount++;
	});
	assert.equal(readyCount, 2);

	// Light and dark grammar colours differ for the same command.
	const light = highlightBashCommand('echo "hello" && ls -la', undefined, true);
	const dark = highlightBashCommand('echo "hello" && ls -la', undefined, false);
	assert.notEqual(light, dark);
	assert.equal(stripAnsi(dark), 'echo "hello" && ls -la');
});

test("highlightBashCommand with Tree-sitter ready preserves plain text and highlights flags/paths", () => {
	assert.equal(isTreeSitterReady(), true);
	const theme = makeMockTheme("dark");
	const cmd = 'rg -n --glob "*.ts" --max-count=5 "foo" src/index.ts | head -n 10';
	const styled = highlightBashCommand(cmd, theme, false);

	assert.ok(styled.includes("\x1b["));
	assert.equal(stripAnsi(styled), cmd, "stripping ANSI must equal original command verbatim");
	assert.ok(styled.includes(`${TOKEN_SGR.warning}-n\x1b[0m`));
	assert.ok(styled.includes(`${TOKEN_SGR.warning}--glob\x1b[0m`));
	assert.ok(styled.includes(`${TOKEN_SGR.warning}--max-count\x1b[0m`));
	assert.ok(styled.includes(`${TOKEN_SGR.mdLink}src/index.ts\x1b[0m`));
});

test("highlightCliOutputLine: node:test, tsc, git --stat, lossless round-trip & ANSI passthrough", () => {
	const theme = makeMockTheme("dark");

	const lines = [
		"✔ truncateInline collapses whitespace (0.614ms)",
		"✖ broken test case (12.5ms)",
		"ℹ tests 42",
		"ℹ pass 42",
		"ℹ fail 0",
		"ℹ fail 1",
		"ℹ duration_ms 320.737",
		"split-view.ts:1828:5 - error TS2339: Property 'foo' does not exist on type 'Bar'.",
		"⚠ WARN deprecated flag '--old'",
		"npm ERR! code ELIFECYCLE",
		"commit 564ee1a9b2c3d4",
		" split-view.ts | 12 +++++++-----",
		" 2 files changed, 10 insertions(+), 3 deletions(-)",
	];

	// Lossless text invariant across all lines.
	const styledLines = highlightCliOutput(lines.join("\n"), theme);
	assert.equal(styledLines.length, lines.length);
	for (let i = 0; i < lines.length; i++) {
		assert.equal(
			stripAnsi(styledLines[i]!),
			lines[i],
			`line ${i} failed lossless round-trip`,
		);
	}

	// Specific semantic color assertions:
	// 1. Pass + duration
	assert.ok(styledLines[0]!.includes(`${TOKEN_SGR.success}✔\x1b[0m`));
	assert.ok(styledLines[0]!.includes(`${TOKEN_SGR.dim}(0.614ms)\x1b[0m`));

	// 2. Fail bold + duration
	assert.ok(styledLines[1]!.includes(`${TOKEN_SGR.error}\x1b[1m✖\x1b[22m\x1b[0m`));
	assert.ok(styledLines[1]!.includes(`${TOKEN_SGR.dim}(12.5ms)\x1b[0m`));

	// 3. Summary info
	assert.ok(styledLines[2]!.includes(`${TOKEN_SGR.accent}ℹ\x1b[0m`));
	assert.ok(styledLines[2]!.includes(`${TOKEN_SGR.accent}tests 42\x1b[0m`));

	// 4. pass 42 -> success
	assert.ok(styledLines[3]!.includes(`${TOKEN_SGR.success}pass 42\x1b[0m`));

	// 5. fail 0 -> success (NOT error!)
	assert.ok(styledLines[4]!.includes(`${TOKEN_SGR.success}fail 0\x1b[0m`));
	assert.ok(!styledLines[4]!.includes(TOKEN_SGR.error), "fail 0 must NOT be colored red");

	// 6. fail 1 -> error (red)
	assert.ok(styledLines[5]!.includes(`${TOKEN_SGR.error}fail 1\x1b[0m`));

	// 7. duration_ms -> dim
	assert.ok(styledLines[6]!.includes(`${TOKEN_SGR.dim}duration_ms 320.737\x1b[0m`));

	// 8. tsc diagnostic: file:line:col -> mdLink, error TS2339 -> bold error, 'foo'/'Bar' -> mdCode
	assert.ok(styledLines[7]!.includes(`${TOKEN_SGR.mdLink}split-view.ts:1828:5\x1b[0m`));
	assert.ok(styledLines[7]!.includes(`${TOKEN_SGR.error}\x1b[1merror TS2339\x1b[22m\x1b[0m`));
	assert.ok(styledLines[7]!.includes(`${TOKEN_SGR.mdCode}'foo'\x1b[0m`));
	assert.ok(styledLines[7]!.includes(`${TOKEN_SGR.mdCode}'Bar'\x1b[0m`));

	// 9. warning
	assert.ok(styledLines[8]!.includes(`${TOKEN_SGR.warning}⚠\x1b[0m`));
	assert.ok(styledLines[8]!.includes(`${TOKEN_SGR.warning}WARN\x1b[0m`));

	// 10. npm ERR!
	assert.ok(styledLines[9]!.includes(`${TOKEN_SGR.error}ERR!\x1b[0m`));

	// 11. git commit header
	assert.ok(styledLines[10]!.includes(`${TOKEN_SGR.warning}commit 564ee1a9b2c3d4\x1b[0m`));

	// 12. git diff --stat bar
	assert.ok(styledLines[11]!.includes(`${TOKEN_SGR.success}+++++++\x1b[0m`));
	assert.ok(styledLines[11]!.includes(`${TOKEN_SGR.error}-----\x1b[0m`));

	// 13. git diff --stat summary
	assert.ok(styledLines[12]!.includes(`${TOKEN_SGR.accent}2 files changed\x1b[0m`));
	assert.ok(styledLines[12]!.includes(`${TOKEN_SGR.success}10 insertions(+)\x1b[0m`));
	assert.ok(styledLines[12]!.includes(`${TOKEN_SGR.error}3 deletions(-)\x1b[0m`));

	// ANSI-passthrough invariant: pre-colored line returned completely untouched.
	const preColored = "\x1b[38;5;208merror TS2339: already styled\x1b[0m";
	assert.equal(highlightCliOutputLine(preColored, theme), preColored);
});

test("styleDrawerRowLabel colours the command fallback and leaves a description plain", () => {
	const theme = makeMockTheme("dark");
	const command = "echo hi; ls -la | head -3";
	for (const description of [undefined, "", null as unknown as undefined]) {
		const styled = styleDrawerRowLabel({ name: "bash", description, command }, 80, theme, false);
		assert.ok(/\x1b\[[0-9;]*m/.test(styled), "fallback label carries ANSI colour codes");
		assert.equal(stripAnsi(styled), command);
	}
	assert.equal(styleDrawerRowLabel({ name: "bash", description: "List files", command }, 80, theme, false), "List files");
	assert.equal(stripAnsi(styleDrawerRowLabel({ name: "bash", command }, 10, theme, false)), "echo hi;…");
});

test("styleDrawerRowLabel colours a codemode code line as JavaScript and leaves a comment plain", () => {
	initTheme("dark");
	const theme = makeMockTheme("dark");
	const code = 'const out = await tools.bash({ command: "ls" });';
	const styled = styleDrawerRowLabel({ name: "codemode", command: code }, 80, theme, false);
	assert.ok(/\x1b\[[0-9;]*m/.test(styled), "code label carries ANSI colour codes");
	assert.equal(stripAnsi(styled), code);
	const described = styleDrawerRowLabel(
		{ name: "codemode", command: "// List the files\n" + code },
		80,
		theme,
		false,
	);
	assert.equal(described, "List the files");
});

test("a CRLF script highlights to one row per line", () => {
	initTheme("dark");
	const rows = highlightJavaScript(scriptText("const a = 1;\r\nconst b = 2;\r\nrun();"));
	assert.equal(rows.length, 3);
	assert.ok(rows.every((r) => !r.includes("\r")));
});
