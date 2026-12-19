/**
 * 主机侧的自动会话命名。
 *
 * 新会话首轮结束后，用首条用户消息生成一个短名字并写回会话文件；只在主机层做：
 * 不改动 pi 扩展注入，也不在会话里多挂一个模型调用插件。配置沿用 `session-names.json`
 * （`<agentDir>/session-names.json`，字段与旧插件兼容）。
 *
 * 分叉出来的会话不自动命名；用户手动改过名、生成期间改了名、或会话已归属自动化任务时
 * 都保持原样。名字生成失败只静默跳过，不影响对话。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
	readFirstUserMessage,
	readSessionHeader,
	readSessionName,
	type SessionNameCompletionInput,
} from "@facet/agent";
import { isAcpLocator, type ModelRef } from "@facet/protocol";

/** 自动会话命名配置。 */
export interface SessionNamesConfig {
	/** 生成会话名使用的模型，格式 `provider/modelId`；null 表示未配置 */
	model: string | null;
	/** 首轮回复后自动命名新会话 */
	autoNameNewSessions: boolean;
	/** 给模型看的系统提示词 */
	summaryPrompt: string;
	/** 名字清理后的长度上限 */
	maxNameLength: number;
}

/** 默认的命名提示词，与旧 `session-names` 插件的默认值保持一致。 */
export const DEFAULT_SUMMARY_PROMPT =
	"Generate a concise, natural one-sentence session name in the same language as the first user message. Summarize the user's core intent. Return only the name, without quotes, punctuation, or explanation.";

const DEFAULT_CONFIG: SessionNamesConfig = {
	model: null,
	autoNameNewSessions: true,
	summaryPrompt: DEFAULT_SUMMARY_PROMPT,
	maxNameLength: 30,
};

/** 会话命名配置文件的路径。 */
export function sessionNamesConfigPath(agentDir: string): string {
	return join(agentDir, "session-names.json");
}

/** 读取配置；文件不存在时按默认值创建。旧的 `"overwrite"` 值按开启处理。 */
export function loadSessionNamesConfig(path: string): SessionNamesConfig {
	if (!existsSync(path)) {
		try {
			mkdirSync(dirname(path), { recursive: true });
			writeFileSync(path, `${JSON.stringify(DEFAULT_CONFIG, null, 2)}\n`, "utf8");
		} catch {
			// 只读数据目录不能让命名能力整体失效
		}
		return { ...DEFAULT_CONFIG };
	}
	try {
		const raw = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
		return {
			model: typeof raw.model === "string" && raw.model.trim() ? raw.model.trim() : null,
			autoNameNewSessions: raw.autoNameNewSessions === "overwrite" || raw.autoNameNewSessions === true,
			summaryPrompt:
				typeof raw.summaryPrompt === "string" && raw.summaryPrompt.trim()
					? raw.summaryPrompt
					: DEFAULT_CONFIG.summaryPrompt,
			maxNameLength:
				typeof raw.maxNameLength === "number" && Number.isFinite(raw.maxNameLength) && raw.maxNameLength > 0
					? Math.min(Math.floor(raw.maxNameLength), 100)
					: DEFAULT_CONFIG.maxNameLength,
		};
	} catch {
		return { ...DEFAULT_CONFIG };
	}
}

/** 解析 `provider/modelId`（按第一个斜杠切分）。 */
export function parseSessionNameModelSpec(model: string | null): ModelRef | undefined {
	if (!model) {
		return undefined;
	}
	const index = model.indexOf("/");
	if (index <= 0 || index === model.length - 1) {
		return undefined;
	}
	return { provider: model.slice(0, index), id: model.slice(index + 1) };
}

/** 去掉包裹引号、列表符号与换行，再按上限截断。 */
export function normalizeSessionName(raw: string, maxLength: number): string | undefined {
	let name = raw
		.trim()
		.replace(/^["'`「『“]+|["'`」』”]+$/g, "")
		.trim()
		.replace(/[\r\n]+/g, " ")
		.replace(/\s+/g, " ")
		.trim();
	name = name.replace(/^[-*•·]\s*/, "").trim();
	if (!name) {
		return undefined;
	}
	return name.slice(0, maxLength);
}

/** 自动命名的依赖。 */
export interface SessionAutoNamerOptions {
	/** 配置目录；配置读 `<agentDir>/session-names.json` */
	agentDir: string;
	/** 调模型生成原始名字文本 */
	generate: (input: SessionNameCompletionInput) => Promise<string | undefined>;
	/** 会话此刻使用的模型，作为未配置命名模型时的候选 */
	modelOf: (file: string) => ModelRef | undefined;
	/** 会话记录里已有的名字（快速路径，避免每轮都整份扫文件） */
	nameOf: (file: string) => string | undefined;
	/** 不需要自动命名的会话（例如归属自动化任务的会话） */
	skip: (file: string) => boolean;
	/** 写回会话名 */
	rename: (file: string, name: string) => Promise<void>;
}

export class SessionAutoNamer {
	private readonly options: SessionAutoNamerOptions;
	/** 正在生成名字的会话文件；同一会话同时只跑一次 */
	private readonly inFlight = new Set<string>();

	constructor(options: SessionAutoNamerOptions) {
		this.options = options;
	}

	/**
	 * 一轮结束后检查并命名。
	 *
	 * 只处理普通的新 Pi 会话：ACP、分叉会话、已有名字、自动化会话都跳过；生成期间用户
	 * 手动改名也不会被覆盖。任何失败都静默吞掉，不回到会话状态机上。
	 */
	async noteTurnFinished(file: string): Promise<void> {
		if (isAcpLocator(file) || this.inFlight.has(file)) {
			return;
		}
		this.inFlight.add(file);
		try {
			const config = loadSessionNamesConfig(sessionNamesConfigPath(this.options.agentDir));
			if (!config.autoNameNewSessions || this.options.skip(file)) {
				return;
			}
			const existing = this.options.nameOf(file);
			if (existing !== undefined && existing.trim().length > 0) {
				return;
			}
			const header = await readSessionHeader(file).catch(() => undefined);
			// 分叉出来的会话不做自动命名
			if (header === undefined || header.parentSessionPath !== undefined) {
				return;
			}
			if ((await readSessionName(file)) !== undefined) {
				return;
			}
			const source = (await readFirstUserMessage(file)).trim();
			if (source.length === 0) {
				return;
			}
			const models: ModelRef[] = [];
			const configured = parseSessionNameModelSpec(config.model);
			if (configured !== undefined) {
				models.push(configured);
			}
			const current = this.options.modelOf(file);
			if (
				current !== undefined &&
				!models.some((model) => model.provider === current.provider && model.id === current.id)
			) {
				models.push(current);
			}
			if (models.length === 0) {
				return;
			}
			const raw = await this.options.generate({
				source,
				summaryPrompt: config.summaryPrompt,
				models,
			});
			const name = raw === undefined ? undefined : normalizeSessionName(raw, config.maxNameLength);
			if (name === undefined) {
				return;
			}
			// 生成期间用户可能手动改了名；两条路径都再确认一次
			const renamed = this.options.nameOf(file);
			if (
				(renamed !== undefined && renamed.trim().length > 0) ||
				(await readSessionName(file)) !== undefined
			) {
				return;
			}
			await this.options.rename(file, name);
		} catch {
			// 自动命名失败不影响会话
		} finally {
			this.inFlight.delete(file);
		}
	}
}
