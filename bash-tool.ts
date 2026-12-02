/**
 * bash-tool.ts — pi's bash tool with an optional `description` parameter.
 *
 * The Tool Usage drawer shows the description on a closed bash row. Execution,
 * the other parameters, the prompt snippet and the guidelines come from pi's
 * own `createBashToolDefinition`, built with the shell path and command
 * prefix of the session's effective settings (`pi.getSettings()`, the same
 * settings, with the same project trust, pi's built-in bash reads). Render
 * slots are left out, so pi draws the call with its built-in bash renderer.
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

/** Shell path and command prefix of the session's effective settings; pi's
 * defaults when the session's settings are not readable. */
function sessionShellOptions(pi: ExtensionAPI): { shellPath?: string; commandPrefix?: string } {
	try {
		const settings = SettingsManager.inMemory(pi.getSettings());
		return {
			shellPath: settings.getShellPath(),
			commandPrefix: settings.getShellCommandPrefix(),
		};
	} catch {
		return {};
	}
}

/** Register the bash override. Call it only when bash is an active tool:
 * registering a tool named `bash` activates it. */
export function registerBashTool(pi: ExtensionAPI): void {
	const base = createBashToolDefinition(process.cwd());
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
			const cwd = ctx?.cwd || process.cwd();
			return createBashToolDefinition(cwd, sessionShellOptions(pi)).execute(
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
