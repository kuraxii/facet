/**
 * 宿主插件的内置终端受控门面。
 *
 * 复用 `TerminalManager` 为声明了 `terminals` 权限的插件提供终端枚举、回滚输出读取、
 * 创建、输入写入与终止能力。
 */
import type { TerminalService } from "../terminals.ts";
import { PluginHostError, type PluginTerminalsFacade, requirePluginPermission } from "./types.ts";

const DEFAULT_OUTPUT_MAX_CHARS = 16_000;
const MAX_OUTPUT_CHARS = 100_000;

/** 未注入终端门面时的安全空实现。 */
export const NOOP_TERMINALS_FACADE: PluginTerminalsFacade = {
	list: async () => [],
	get: async () => undefined,
	readOutput: async () => {
		throw new PluginHostError("Terminals facade is not configured on this host");
	},
	create: async () => {
		throw new PluginHostError("Terminals facade is not configured on this host");
	},
	write: async () => {
		throw new PluginHostError("Terminals facade is not configured on this host");
	},
	kill: async () => {
		throw new PluginHostError("Terminals facade is not configured on this host");
	},
};

/** 为指定插件构造受 `terminals` 权限保护的内置终端门面。 */
export function createPluginTerminalsFacade(
	pluginId: string,
	permissions: ReadonlySet<string>,
	terminals: Pick<TerminalService, "list" | "get" | "serialize" | "create" | "write" | "kill">,
): PluginTerminalsFacade {
	return {
		list: async () => {
			requirePluginPermission(pluginId, permissions, "terminals");
			return terminals.list();
		},
		get: async (id) => {
			requirePluginPermission(pluginId, permissions, "terminals");
			return terminals.get(id);
		},
		readOutput: async (id, maxChars = DEFAULT_OUTPUT_MAX_CHARS) => {
			requirePluginPermission(pluginId, permissions, "terminals");
			const snapshot = terminals.serialize(id);
			const bounded = Math.max(256, Math.min(MAX_OUTPUT_CHARS, Math.floor(maxChars)));
			const text =
				snapshot.text.length > bounded ? snapshot.text.slice(snapshot.text.length - bounded) : snapshot.text;
			return {
				text,
				seq: snapshot.seq,
				cols: snapshot.cols,
				rows: snapshot.rows,
			};
		},
		create: async (options) => {
			requirePluginPermission(pluginId, permissions, "terminals");
			return await terminals.create({
				cwd: options?.cwd ?? process.cwd(),
				cols: options?.cols ?? 80,
				rows: options?.rows ?? 24,
				...(options?.title === undefined ? {} : { title: options.title }),
				...(options?.command === undefined ? {} : { command: options.command }),
				...(options?.args === undefined ? {} : { args: options.args }),
			});
		},
		write: async (id, data) => {
			requirePluginPermission(pluginId, permissions, "terminals");
			terminals.write(id, data);
		},
		kill: async (id) => {
			requirePluginPermission(pluginId, permissions, "terminals");
			terminals.kill(id);
		},
	};
}
