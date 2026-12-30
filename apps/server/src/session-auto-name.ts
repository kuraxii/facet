/**
 * 主机侧的自动会话命名。
 *
 * 新会话首条用户消息发出时并行生成一个短名字并写回会话；配置存放在主机 `settings.json`
 * 的 `session.autoName` 中，模型与思考档位默认跟随 Facet 的默认模型与默认思考设置，无需
 * 首次使用弹窗即可开箱工作。
 *
 * 分叉出来的会话不自动命名；用户手动改过名、生成期间改了名、或会话已归属自动化任务时
 * 都保持原样。名字生成失败只静默跳过，不影响对话。
 */
import {
	readFirstUserMessage,
	readRecentUserMessages,
	readSessionHeader,
	readSessionName,
	type SessionNameCompletionInput,
} from "@facet/agent";
import {
	type AgentDefaults,
	DEFAULT_SESSION_AUTO_NAME_SETTINGS,
	isAcpLocator,
	type ModelRef,
	type SessionAutoNameSettings,
} from "@facet/protocol";

/** 默认的自动命名系统提示词（新会话首条消息触发时使用）。 */
export const DEFAULT_SUMMARY_PROMPT =
	"Your task is to provide a title for the dialog in 5 words or less (or 15 Chinese characters or less for Chinese), in the same language as the first user message. Make sure your response is concise and captures the user's core intent.";

/** 右键菜单手动「自动重命名」的默认系统提示词（附带最新 5 条用户消息）。 */
export const DEFAULT_MANUAL_RENAME_PROMPT =
	"Your task is to provide a title for the dialog in 5 words or less (or 15 Chinese characters or less for Chinese), in the same language as the last dialog turn. Make sure your response is concise but covers the main aspects of the dialog.";

/** 手动自动重命名附带的最新用户消息条数。 */
const MANUAL_RENAME_RECENT_LIMIT = 5;

/** 解析 `provider/modelId`（按第一个斜杠切分）。 */
export function parseSessionNameModelSpec(model: string | null | undefined): ModelRef | undefined {
	const trimmed = model?.trim();
	if (!trimmed) {
		return undefined;
	}
	const index = trimmed.indexOf("/");
	if (index <= 0 || index === trimmed.length - 1) {
		return undefined;
	}
	return { provider: trimmed.slice(0, index), id: trimmed.slice(index + 1) };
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
	/** 读取当前主机的自动命名设置 */
	configOf: () => SessionAutoNameSettings;
	/** 读取 Facet 默认模型与思考档位；未指定命名模型或思考时默认跟随这里 */
	defaultsOf: () => AgentDefaults;
	/** 调模型生成原始名字文本 */
	generate: (input: SessionNameCompletionInput) => Promise<string | undefined>;
	/** 会话此刻使用的模型，作为最后一级候选兜底 */
	modelOf: (file: string) => ModelRef | undefined;
	/** 会话记录里已有的名字（快速路径，避免每轮都整份扫文件） */
	nameOf: (file: string) => string | undefined;
	/** 读取会话最新的若干条用户消息（按时间正序；手动自动重命名优先使用） */
	recentUserMessagesOf?: (file: string, limit: number) => Promise<readonly string[]> | readonly string[];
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
	 * 收到用户消息后立即尝试并行命名。
	 *
	 * 首条用户消息发出时即可启动命名，不必等首轮回复结束；此时新建会话文件可能尚未落盘，
	 * 直接复用内存里的用户消息文本并在写回时经运行态改名。
	 */
	async noteUserMessage(file: string, text: string): Promise<void> {
		const trimmed = text.trim();
		if (trimmed.length === 0) {
			return;
		}
		await this.attemptAutoName(file, trimmed);
	}

	/**
	 * 一轮结束后兜底检查并命名。
	 *
	 * 只处理普通的新 Pi 会话：ACP、分叉会话、已有名字、自动化会话都跳过；生成期间用户
	 * 手动改名也不会被覆盖。任何失败都静默吞掉，不回到会话状态机上。
	 */
	async noteTurnFinished(file: string): Promise<void> {
		await this.attemptAutoName(file);
	}

	/**
	 * 手动触发立即重命名。
	 *
	 * 由用户在侧栏菜单主动发起：不受自动命名开关、已有名字、分叉或 ACP 限制，附带最新 5 条
	 * 用户消息按当前命名设置重新生成并覆盖会话名；缺少用户消息或生成失败时抛出错误给界面展示。
	 */
	async renameNow(file: string): Promise<string> {
		if (this.inFlight.has(file)) {
			throw new Error("Session naming is already in progress");
		}
		this.inFlight.add(file);
		try {
			const config = this.options.configOf() ?? DEFAULT_SESSION_AUTO_NAME_SETTINGS;
			const provided = (await this.options.recentUserMessagesOf?.(file, MANUAL_RENAME_RECENT_LIMIT)) ?? [];
			const normalizedProvided = provided.map((item) => item.trim()).filter((item) => item.length > 0);
			const recentMessages =
				normalizedProvided.length > 0
					? normalizedProvided.slice(-MANUAL_RENAME_RECENT_LIMIT)
					: isAcpLocator(file)
						? []
						: await readRecentUserMessages(file, MANUAL_RENAME_RECENT_LIMIT);
			if (recentMessages.length === 0) {
				throw new Error("No user message found in session");
			}
			const plan = this.resolvePlan(file, config, DEFAULT_MANUAL_RENAME_PROMPT);
			if (plan.models.length === 0) {
				throw new Error("No available model for session naming");
			}
			const raw = await this.options.generate({
				recentMessages,
				summaryPrompt: plan.summaryPrompt,
				models: plan.models,
				...(plan.thinkingLevel === undefined ? {} : { thinkingLevel: plan.thinkingLevel }),
			});
			const name = raw === undefined ? undefined : normalizeSessionName(raw, config.maxNameLength);
			if (name === undefined) {
				throw new Error("Could not generate session name");
			}
			await this.options.rename(file, name);
			return name;
		} finally {
			this.inFlight.delete(file);
		}
	}

	private resolvePlan(
		file: string,
		config: SessionAutoNameSettings,
		defaultPrompt: string = DEFAULT_SUMMARY_PROMPT,
	): {
		models: ModelRef[];
		thinkingLevel: SessionNameCompletionInput["thinkingLevel"];
		summaryPrompt: string;
	} {
		const defaults = this.options.defaultsOf();
		const models: ModelRef[] = [];
		const pushModel = (candidate: ModelRef | undefined): void => {
			if (
				candidate !== undefined &&
				!models.some((model) => model.provider === candidate.provider && model.id === candidate.id)
			) {
				models.push(candidate);
			}
		};
		// 优先级：显式指定的命名模型 → Facet 默认模型 → 当前会话模型
		pushModel(parseSessionNameModelSpec(config.model));
		pushModel(defaults.initialModel ?? defaults.model);
		pushModel(this.options.modelOf(file));
		const thinkingLevel =
			config.thinkingLevel !== ""
				? config.thinkingLevel
				: (defaults.initialThinkingLevel ?? defaults.thinkingLevel);
		const summaryPrompt =
			config.summaryPrompt.trim().length > 0 ? config.summaryPrompt.trim() : defaultPrompt;
		return { models, thinkingLevel, summaryPrompt };
	}

	private async attemptAutoName(file: string, initialText?: string): Promise<void> {
		if (isAcpLocator(file) || this.inFlight.has(file)) {
			return;
		}
		this.inFlight.add(file);
		try {
			const config = this.options.configOf() ?? DEFAULT_SESSION_AUTO_NAME_SETTINGS;
			if (!config.enabled || this.options.skip(file)) {
				return;
			}
			const existing = this.options.nameOf(file);
			if (existing !== undefined && existing.trim().length > 0) {
				return;
			}
			const header = await readSessionHeader(file).catch(() => undefined);
			if (header !== undefined) {
				// 分叉出来的会话不做自动命名
				if (header.parentSessionPath !== undefined) {
					return;
				}
				if ((await readSessionName(file).catch(() => undefined)) !== undefined) {
					return;
				}
			} else if (initialText === undefined) {
				// 兜底路径下文件不存在则跳过；首条消息路径下新会话可能尚未落盘，直接沿用内存文本
				return;
			}
			const source =
				initialText !== undefined && initialText.length > 0
					? initialText
					: (await readFirstUserMessage(file).catch(() => "")).trim();
			if (source.length === 0) {
				return;
			}
			const plan = this.resolvePlan(file, config);
			if (plan.models.length === 0) {
				return;
			}
			const raw = await this.options.generate({
				source,
				summaryPrompt: plan.summaryPrompt,
				models: plan.models,
				...(plan.thinkingLevel === undefined ? {} : { thinkingLevel: plan.thinkingLevel }),
			});
			const name = raw === undefined ? undefined : normalizeSessionName(raw, config.maxNameLength);
			if (name === undefined) {
				return;
			}
			// 生成期间用户可能手动改了名；两条路径都再确认一次
			const renamed = this.options.nameOf(file);
			if (
				(renamed !== undefined && renamed.trim().length > 0) ||
				(await readSessionName(file).catch(() => undefined)) !== undefined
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
