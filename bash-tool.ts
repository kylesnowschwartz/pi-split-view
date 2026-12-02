/**
 * bash-tool.ts — pi's bash tool with an optional `description` parameter.
 *
 * The Tool Usage drawer shows the description on a closed bash row. Execution,
 * the other parameters, the prompt snippet and the guidelines come from pi's
 * own `createBashToolDefinition`, built with the same shell path and command
 * prefix settings pi uses for its built-in bash. Render slots are left out, so
 * pi draws the call with its built-in bash renderer.
 */

import {
	SettingsManager,
	createBashToolDefinition,
	type ExtensionAPI,
} from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

export const BASH_DESCRIPTION_PARAMETER =
	'What the command does, 5-10 words, active voice (e.g. "List files in the current folder")';

type BashDefinition = ReturnType<typeof createBashToolDefinition>;

/** pi's bash definition for a working directory, with the shell settings pi
 * applies to its built-in bash. */
function builtInBash(cwd: string): BashDefinition {
	let shellPath: string | undefined;
	let commandPrefix: string | undefined;
	try {
		const settings = SettingsManager.create(cwd);
		shellPath = settings.getShellPath();
		commandPrefix = settings.getShellCommandPrefix();
	} catch {
		/* unreadable settings: pi's defaults */
	}
	return createBashToolDefinition(cwd, { shellPath, commandPrefix });
}

/** Register the bash override. */
export function registerBashTool(pi: ExtensionAPI): void {
	const base = builtInBash(process.cwd());
	const byCwd = new Map<string, BashDefinition>([[process.cwd(), base]]);
	const definitionFor = (cwd: string | undefined): BashDefinition => {
		if (!cwd) return base;
		let def = byCwd.get(cwd);
		if (!def) {
			def = builtInBash(cwd);
			byCwd.set(cwd, def);
		}
		return def;
	};

	const parameters = Type.Object({
		...base.parameters.properties,
		description: Type.Optional(Type.String({ description: BASH_DESCRIPTION_PARAMETER })),
	});

	const { renderCall: _renderCall, renderResult: _renderResult, ...inherited } = base;
	pi.registerTool({
		...inherited,
		parameters,
		execute(
			toolCallId: string,
			params: Record<string, unknown>,
			signal: AbortSignal | undefined,
			onUpdate: Parameters<BashDefinition["execute"]>[3],
			ctx: Parameters<BashDefinition["execute"]>[4],
		) {
			const { description: _description, ...bashParams } = params;
			return definitionFor(ctx?.cwd).execute(
				toolCallId,
				bashParams as any,
				signal,
				onUpdate,
				ctx,
			);
		},
	} as any);
}

/** pi auto-discovers every *.ts in an extensions dir; no-op factory. */
export default function (_pi: ExtensionAPI) {}
