/**
 * 工具调用的一句话说明。
 *
 * 一行只放一个短摘要,让同一轮里十几次调用可以整列扫过去。
 * 参数结构由工具决定,这里按常见字段取,取不到就退回空串。
 */

import { createI18n, type Translate, translate } from "@facet/i18n";

/** 没有 Provider 时的中文译文。 */
const fallbackI18n = createI18n("zh-CN");
const fallbackT = translate(fallbackI18n);

/** 摘要在 JS 侧的安全字符上限；实际可见截断交由 CSS 省略号按行宽处理。 */
const MAX_TARGET = 240;

/** 依次尝试的参数字段,前面的更具体。 */
const TARGET_KEYS = [
	"command",
	"path",
	"file_path",
	"filePath",
	"file",
	"pattern",
	"query",
	"url",
	"name",
	"task",
	"description",
	"prompt",
] as const;

function shorten(value: string): string {
	const flat = value.replace(/\s+/g, " ").trim();
	return flat.length > MAX_TARGET ? `${flat.slice(0, MAX_TARGET)}…` : flat;
}

/** 脚本类工具的正文摘要：取第一行有内容、且不是注释的行。 */
function codeSummary(code: string): string {
	for (const line of code.split("\n")) {
		const trimmed = line.trim();
		if (trimmed.length === 0 || trimmed.startsWith("//")) {
			continue;
		}
		return shorten(trimmed);
	}
	return "";
}

/** 提问工具的第一条问题文本，用于头部摘要。 */
function firstQuestionText(questions: unknown): string {
	if (!Array.isArray(questions) || questions.length === 0) {
		return "";
	}
	const first = questions[0];
	if (typeof first !== "object" || first === null) {
		return "";
	}
	const record = first as Record<string, unknown>;
	for (const key of ["question", "header"] as const) {
		const value = record[key];
		if (typeof value === "string" && value.trim().length > 0) {
			return value.trim();
		}
	}
	return "";
}

/** 取工具调用的参数摘要。 */
export function toolTarget(input: unknown): string {
	if (typeof input === "string") {
		return shorten(input);
	}
	if (typeof input !== "object" || input === null) {
		return "";
	}
	const record = input as Record<string, unknown>;
	// 脚本类工具的参数整段是代码，取第一行有内容的当摘要
	if (typeof record.code === "string") {
		const summary = codeSummary(record.code);
		if (summary.length > 0) {
			return summary;
		}
	}
	const question = firstQuestionText(record.questions);
	if (question.length > 0) {
		return shorten(question);
	}
	for (const key of TARGET_KEYS) {
		const value = record[key];
		if (typeof value === "string" && value.trim().length > 0) {
			return shorten(value);
		}
	}
	return "";
}

/**
 * 参数摘要对应的完整内容。
 *
 * 行上一行放不下,所以摘要会截断;鼠标停在摘要上时用弹窗给出没截断的那份,
 * 脚本类工具给整段代码。
 */
export function toolDetail(input: unknown): string {
	if (typeof input === "string") {
		return input.trim();
	}
	if (typeof input !== "object" || input === null) {
		return "";
	}
	const record = input as Record<string, unknown>;
	if (typeof record.code === "string") {
		const code = scriptCode(record);
		if (code !== undefined) {
			return code;
		}
	}
	const question = firstQuestionText(record.questions);
	if (question.length > 0) {
		return question;
	}
	for (const key of TARGET_KEYS) {
		const value = record[key];
		if (typeof value === "string" && value.trim().length > 0) {
			return value.trim();
		}
	}
	return "";
}

/**
 * 工具卡片右侧的状态文字。
 *
 * 成功与失败只靠颜色和边框区分,不再写字;文字位置留给耗时。执行中仍写出「执行中」,
 * 因为它不是结论,还需要一个明确的进行时状态;未执行也写出来,它不是执行结果。
 */
export function toolStatusText(
	status: "running" | "done" | "failed" | "skipped",
	durationMs: number | undefined,
	t: Translate = fallbackT,
): string {
	if (status === "running") {
		return t("transcript.running");
	}
	if (status === "skipped") {
		return t("transcript.skipped");
	}
	if (durationMs === undefined) {
		return "";
	}
	if (durationMs < 1000) {
		return `${Math.round(durationMs)}ms`;
	}
	return `${(durationMs / 1000).toFixed(1)}s`;
}

/**
 * 长输出截断成可折叠的一段。
 *
 * 先按行数判断,再按字符数兜底,二者任一超出就只显示开头。
 */
export function foldOutput(
	output: string,
	maxLines = 12,
	maxChars = 1400,
): {
	preview: string;
	hiddenLines: number;
} {
	const lines = output.split("\n");
	if (lines.length > maxLines) {
		return { preview: lines.slice(0, maxLines).join("\n"), hiddenLines: lines.length - maxLines };
	}
	if (output.length > maxChars) {
		const preview = output.slice(0, maxChars);
		return { preview, hiddenLines: output.slice(maxChars).split("\n").length };
	}
	return { preview: output, hiddenLines: 0 };
}

/**
 * 脚本类工具的完整代码。
 *
 * `codemode` 的参数是一个 `code` 字段,展开时要看整段脚本,行上的摘要只取第一行。
 */
export function scriptCode(input: unknown): string | undefined {
	if (typeof input !== "object" || input === null) {
		return undefined;
	}
	const code = (input as { code?: unknown }).code;
	if (typeof code !== "string" || code.trim().length === 0) {
		return undefined;
	}
	// 只去掉首尾的空行，代码自身的缩进保留
	return code.replace(/^(?:[ \t]*\r?\n)+/, "").trimEnd();
}

/** 工具的归类,决定行首图标与过程行标题里算进哪一项。 */
export type ToolCategory = "command" | "read" | "edit" | "search" | "other";

/** 工具的短名与归类。 */
export interface ToolKind {
	/** 行里显示的短名,例如 Shell、Read；认不出的工具用原名 */
	label: string;
	/** 归类 */
	category: ToolCategory;
}

/** 认识的名字对应的短名与归类；没列出的按其他工具处理。 */
const KINDS: Readonly<Record<string, { label: string; category: ToolCategory }>> = {
	bash: { label: "Shell", category: "command" },
	exec: { label: "Shell", category: "command" },
	read: { label: "Read", category: "read" },
	write: { label: "Write", category: "edit" },
	edit: { label: "Edit", category: "edit" },
	multiedit: { label: "Edit", category: "edit" },
	grep: { label: "Grep", category: "search" },
	glob: { label: "Glob", category: "search" },
	search_context: { label: "Search", category: "search" },
	web_search: { label: "Search", category: "search" },
	fetch_content: { label: "Fetch", category: "other" },
	source_check: { label: "Check", category: "other" },
	get_search_content: { label: "Search", category: "search" },
	// 脚本类工具：一行的参数就是整段代码，摘要取第一行有内容的
	codemode: { label: "Codemode", category: "command" },
	ask_user_question: { label: "Ask", category: "other" },
};

/** 取工具的短名与归类；认不出的工具原样显示名字。 */
export function toolKind(name: string): ToolKind {
	const known = KINDS[name.toLowerCase()];
	return known === undefined ? { label: name, category: "other" } : known;
}

/**
 * 过滤掉界面上无需重复展示的工具输出文本。
 *
 * `read` 读取图片时，底层会返回 `Read image file [image/png]` 这类占位说明；
 * 图片本身已在 `.tr-images` 中直接展示，非失败态下再挂折叠文本属于冗余提示。
 */
export function visibleToolOutput(
	name: string,
	status: "running" | "done" | "failed" | "skipped",
	output: string | undefined,
	imageCount: number,
): string {
	if (output === undefined || output.length === 0) {
		return "";
	}
	if (status !== "failed" && imageCount > 0 && name.toLowerCase() === "read") {
		return "";
	}
	return output;
}

/**
 * 提取 `write` 工具写入的文件正文。
 *
 * `write` 返回文本通常只是 `Successfully wrote to <path>`，展开时直接展示传入的
 * `content`（兼容 `text`）更有信息量；保留原始缩进与换行，空串或缺失时返回 `undefined`。
 */
export function writeContent(input: unknown): string | undefined {
	if (typeof input !== "object" || input === null) {
		return undefined;
	}
	const record = input as Record<string, unknown>;
	for (const key of ["content", "text"] as const) {
		const value = record[key];
		if (typeof value === "string" && value.length > 0) {
			return value;
		}
	}
	return undefined;
}

/** 从单条编辑项中按 `-` / `+` 前缀拼出简化补丁行。 */
function formatEditBlock(item: unknown): string | undefined {
	if (typeof item !== "object" || item === null) {
		return undefined;
	}
	const record = item as Record<string, unknown>;
	const oldText =
		typeof record.oldText === "string"
			? record.oldText
			: typeof record.old_string === "string"
				? record.old_string
				: "";
	const newText =
		typeof record.newText === "string"
			? record.newText
			: typeof record.new_string === "string"
				? record.new_string
				: "";
	if (oldText.length === 0 && newText.length === 0) {
		return undefined;
	}
	const lines: string[] = [];
	if (oldText.length > 0) {
		for (const line of oldText.split("\n")) {
			lines.push(`-${line}`);
		}
	}
	if (newText.length > 0) {
		for (const line of newText.split("\n")) {
			lines.push(`+${line}`);
		}
	}
	return lines.join("\n");
}

/**
 * 提取 `edit` / `multiedit` 工具的可读补丁文本。
 *
 * 优先使用服务端返回的 `details.patch`（标准 unified patch）；缺失时退回由
 * `input.edits` 或顶层 `oldText`/`newText`（兼容 `old_string`/`new_string`）拼出的
 * 增删行，最后兜底 `details.diff`。
 */
export function editPatch(details: unknown, input: unknown): string | undefined {
	if (typeof details === "object" && details !== null) {
		const patch = (details as { patch?: unknown }).patch;
		if (typeof patch === "string" && patch.trim().length > 0) {
			return patch.trimEnd();
		}
	}
	if (typeof input === "object" && input !== null) {
		const record = input as Record<string, unknown>;
		const blocks: string[] = [];
		if (Array.isArray(record.edits)) {
			for (const entry of record.edits) {
				const formatted = formatEditBlock(entry);
				if (formatted !== undefined) {
					blocks.push(formatted);
				}
			}
		} else {
			const formatted = formatEditBlock(record);
			if (formatted !== undefined) {
				blocks.push(formatted);
			}
		}
		if (blocks.length > 0) {
			return blocks.join("\n@@\n");
		}
	}
	if (typeof details === "object" && details !== null) {
		const diff = (details as { diff?: unknown }).diff;
		if (typeof diff === "string" && diff.trim().length > 0) {
			return diff.trimEnd();
		}
	}
	return undefined;
}

/** `ask_user_question` 展开卡片中的单条问答记录。 */
export interface AskAnswerItem {
	/** 题目标签（来自调用参数的 `header`） */
	header?: string;
	/** 题目原文 */
	question: string;
	/** 格式化后的用户作答文本 */
	answer: string;
	/** 针对该题的补充备注 */
	notes?: string;
}

/** `ask_user_question` 展开卡片的数据结构。 */
export interface AskCardData {
	/** 已作答的问答条目列表 */
	items: readonly AskAnswerItem[];
	/** 全局补充备注 */
	globalNote?: string;
}

/** 从 `ask_user_question` 的 `details` 与 `input` 中提取可供用户直接阅读的问答数据。 */
export function askQuestionCardData(details: unknown, input: unknown): AskCardData | undefined {
	if (typeof details !== "object" || details === null) {
		return undefined;
	}
	const record = details as Record<string, unknown>;
	const rawQuestions =
		typeof input === "object" && input !== null && Array.isArray((input as { questions?: unknown }).questions)
			? ((input as { questions: unknown[] }).questions ?? [])
			: [];
	const items: AskAnswerItem[] = [];
	if (Array.isArray(record.answers)) {
		for (const entry of record.answers) {
			if (typeof entry !== "object" || entry === null) {
				continue;
			}
			const row = entry as Record<string, unknown>;
			if (typeof row.question !== "string" || row.question.trim().length === 0) {
				continue;
			}
			let answer = "";
			if (row.kind === "multi") {
				const selected = Array.isArray(row.selected)
					? row.selected.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
					: [];
				const extra =
					typeof row.answer === "string" && row.answer.trim().length > 0 ? [row.answer.trim()] : [];
				answer = [...selected, ...extra].join(", ");
			} else if (typeof row.answer === "string") {
				answer = row.answer.trim();
			}
			if (answer.length === 0) {
				continue;
			}
			const index = typeof row.questionIndex === "number" ? row.questionIndex : -1;
			const rawQuestion = index >= 0 ? rawQuestions[index] : undefined;
			const header =
				typeof rawQuestion === "object" &&
				rawQuestion !== null &&
				typeof (rawQuestion as { header?: unknown }).header === "string" &&
				(rawQuestion as { header: string }).header.trim().length > 0
					? (rawQuestion as { header: string }).header.trim()
					: undefined;
			const notes =
				typeof row.notes === "string" && row.notes.trim().length > 0 ? row.notes.trim() : undefined;
			items.push({
				question: row.question.trim(),
				answer,
				...(header === undefined ? {} : { header }),
				...(notes === undefined ? {} : { notes }),
			});
		}
	}
	const globalNote =
		typeof record.globalNote === "string" && record.globalNote.trim().length > 0
			? record.globalNote.trim()
			: undefined;
	if (items.length === 0 && globalNote === undefined) {
		return undefined;
	}
	return {
		items,
		...(globalNote === undefined ? {} : { globalNote }),
	};
}
