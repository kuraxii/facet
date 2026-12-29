/**
 * 语法高亮。
 *
 * 浏览器环境优先把 Shiki 分词交给独立 Web Worker（`shiki.worker.ts`），首屏行优先分块回传，
 * 避免长代码块阻塞主线程滚动与输入；Node / jsdom 或 Worker 初始化失败时自动退回主线程共享实例。
 * 分词结果按「语言 + 主题 + 代码」做真 LRU 缓存（400 条），避免满额整表清空导致集体闪回纯文本。
 */
import type { AppThemeId } from "@facet/protocol";
import { type BundledTheme, createHighlighter, type Highlighter } from "shiki";
import { editorThemeDescriptor } from "../theme/editor-themes.ts";

/** shiki 自带主题名的类型，用于把运行时算出的名字交给 loadTheme。 */
type KnownThemeName = BundledTheme;

/** 缺省的深色主题名，高亮器初始化时先加载它。 */
export const CODE_DARK_THEME = "github-dark";

/** 缺省的浅色主题名。 */
export const CODE_LIGHT_THEME = "github-light";

/** 预热语言。表外的语言第一次用到时再加载,加载期间按纯文本显示。 */
const PRELOAD_LANGS = [
	"shellscript",
	"typescript",
	"javascript",
	"tsx",
	"json",
	"yaml",
	"markdown",
	"python",
	"rust",
	"go",
	"diff",
	"html",
	"css",
	"sql",
];

/** 一个高亮片段。 */
export interface HighlightToken {
	/** 文本内容 */
	text: string;
	/** 该片段的颜色,主题没有给色时为空 */
	color: string | undefined;
}

/** 一行高亮结果。 */
export interface HighlightLine {
	tokens: readonly HighlightToken[];
}

/** 分词 LRU 缓存上限。 */
const MAX_CACHE = 400;

/** 超过此字符数的超大代码块直接跳过语法高亮，避免内存与分词开销失控。 */
const MAX_HIGHLIGHT_CHARS = 512_000;

/** Worker 首屏优先回传的行数。 */
const PRIORITY_LINES = 60;

const cache = new Map<string, readonly HighlightLine[]>();
let highlighter: Promise<Highlighter> | undefined;

function cacheKeyOf(code: string, language: string, themeOrId: string): string {
	return `${language}\0${themeOrId}\0${code}`;
}

function readLru(key: string): readonly HighlightLine[] | undefined {
	const hit = cache.get(key);
	if (hit === undefined) {
		return undefined;
	}
	// 命中后移到末尾维持 LRU 顺序
	cache.delete(key);
	cache.set(key, hit);
	return hit;
}

function writeLru(key: string, value: readonly HighlightLine[]): void {
	if (cache.has(key)) {
		cache.delete(key);
	} else if (cache.size >= MAX_CACHE) {
		const oldest = cache.keys().next().value;
		if (oldest !== undefined) {
			cache.delete(oldest);
		}
	}
	cache.set(key, value);
}

/** 取共享的高亮器,不存在时创建。 */
export function getHighlighter(): Promise<Highlighter> {
	highlighter ??= createHighlighter({
		themes: [CODE_DARK_THEME, CODE_LIGHT_THEME],
		langs: PRELOAD_LANGS,
	});
	return highlighter;
}

/**
 * 取指定编辑器主题下的高亮器。
 *
 * 内置主题的两套自带主题在初始化时就加载好了，Orca 主题第一次用到时把原始 TextMate 主题
 * 注册进共享高亮器；加载期间调用方退回纯文本。
 */
export async function getHighlighterFor(
	editorThemeId: AppThemeId,
): Promise<{ instance: Highlighter; themeName: string }> {
	const descriptor = editorThemeDescriptor(editorThemeId);
	const instance = await getHighlighter();
	if (
		descriptor.rawShikiTheme !== undefined &&
		!instance.getLoadedThemes().includes(descriptor.shikiName as KnownThemeName)
	) {
		await instance.loadTheme(descriptor.rawShikiTheme as unknown as KnownThemeName);
	}
	return { instance, themeName: descriptor.shikiName };
}

/**
 * 把代码分词成按行的颜色片段。
 *
 * 高亮器还没就绪、语言不认识、超长或分词抛错时返回 undefined,调用方退回纯文本显示,
 * 保证流式期间任何时刻都有内容可看。
 */
export function highlightLines(
	instance: Highlighter,
	code: string,
	language: string,
	theme: string,
): readonly HighlightLine[] | undefined {
	if (code.length > MAX_HIGHLIGHT_CHARS) {
		return undefined;
	}
	const key = cacheKeyOf(code, language, theme);
	const cached = readLru(key);
	if (cached !== undefined) {
		return cached;
	}
	if (!instance.getLoadedLanguages().includes(language)) {
		return undefined;
	}
	try {
		const result = instance.codeToTokens(code, {
			lang: language as Parameters<Highlighter["codeToTokens"]>[1]["lang"],
			theme: theme as KnownThemeName,
		});
		const lines: HighlightLine[] = result.tokens.map((line) => ({
			tokens: line.map((token) => ({
				text: token.content,
				color: token.color,
			})),
		}));
		writeLru(key, lines);
		return lines;
	} catch {
		return undefined;
	}
}

/** 同步读取已缓存的高亮结果（用于首帧零闪烁）。 */
export function getCachedHighlight(
	code: string,
	language: string,
	editorThemeId: AppThemeId,
): readonly HighlightLine[] | undefined {
	if (code.length === 0 || code.length > MAX_HIGHLIGHT_CHARS) {
		return undefined;
	}
	const themeName = editorThemeDescriptor(editorThemeId).shikiName;
	return readLru(cacheKeyOf(code, language, themeName));
}

type WorkerResponse =
	| {
			readonly id: number;
			readonly type: "priority" | "chunk";
			readonly startLine: number;
			readonly lines: readonly HighlightLine[];
	  }
	| {
			readonly id: number;
			readonly type: "done";
			readonly startLine?: number;
			readonly lines?: readonly HighlightLine[];
	  }
	| {
			readonly id: number;
			readonly type: "unsupported";
	  };

interface PendingWorkerJob {
	readonly cacheKey: string;
	readonly lines: HighlightLine[];
	readonly onUpdate: (lines: readonly HighlightLine[]) => void;
	readonly fallback: () => void;
}

let worker: Worker | null = null;
let workerFailed = false;
let nextJobId = 1;
const pendingJobs = new Map<number, PendingWorkerJob>();

function getWorker(): Worker | null {
	if (workerFailed || typeof Worker === "undefined") {
		return null;
	}
	if (worker !== null) {
		return worker;
	}
	try {
		const instance = new Worker(new URL("./shiki.worker.ts", import.meta.url), { type: "module" });
		instance.onmessage = (event: MessageEvent<WorkerResponse>) => {
			const data = event.data;
			const job = pendingJobs.get(data.id);
			if (job === undefined) {
				return;
			}
			if (data.type === "unsupported") {
				pendingJobs.delete(data.id);
				job.fallback();
				return;
			}
			if (data.lines !== undefined) {
				const start = data.startLine ?? 0;
				for (let index = 0; index < data.lines.length; index += 1) {
					const line = data.lines[index];
					if (line !== undefined) {
						job.lines[start + index] = line;
					}
				}
			}
			if (data.type === "done") {
				pendingJobs.delete(data.id);
				writeLru(job.cacheKey, job.lines);
				job.onUpdate(job.lines);
				return;
			}
			job.onUpdate(job.lines.slice());
		};
		instance.onerror = () => {
			workerFailed = true;
			instance.terminate();
			worker = null;
			const orphaned = [...pendingJobs.values()];
			pendingJobs.clear();
			for (const job of orphaned) {
				job.fallback();
			}
		};
		worker = instance;
		return instance;
	} catch {
		workerFailed = true;
		return null;
	}
}

function plainHighlightLines(code: string): HighlightLine[] {
	return code.split("\n").map((text) => ({ tokens: [{ text, color: undefined }] }));
}

/** 异步请求语法高亮；返回取消函数。 */
export function requestHighlight(params: {
	readonly code: string;
	readonly language: string;
	readonly editorThemeId: AppThemeId;
	readonly onUpdate: (lines: readonly HighlightLine[]) => void;
}): () => void {
	const { code, language, editorThemeId, onUpdate } = params;
	if (code.length === 0 || code.length > MAX_HIGHLIGHT_CHARS) {
		return () => {};
	}
	const themeName = editorThemeDescriptor(editorThemeId).shikiName;
	const key = cacheKeyOf(code, language, themeName);
	const cached = readLru(key);
	if (cached !== undefined) {
		onUpdate(cached);
		return () => {};
	}

	let cancelled = false;
	const fallback = (): void => {
		if (cancelled) {
			return;
		}
		void getHighlighterFor(editorThemeId).then(
			({ instance, themeName: resolvedTheme }) => {
				if (cancelled) {
					return;
				}
				const lines = highlightLines(instance, code, language, resolvedTheme);
				if (lines !== undefined) {
					onUpdate(lines);
				}
			},
			() => undefined,
		);
	};

	const activeWorker = getWorker();
	if (activeWorker === null) {
		fallback();
		return () => {
			cancelled = true;
		};
	}

	const id = nextJobId;
	nextJobId += 1;
	pendingJobs.set(id, {
		cacheKey: key,
		lines: plainHighlightLines(code),
		onUpdate: (lines) => {
			if (!cancelled) {
				onUpdate(lines);
			}
		},
		fallback,
	});
	activeWorker.postMessage({
		id,
		code,
		language,
		editorThemeId,
		priorityLines: PRIORITY_LINES,
	});
	return () => {
		cancelled = true;
		pendingJobs.delete(id);
	};
}
