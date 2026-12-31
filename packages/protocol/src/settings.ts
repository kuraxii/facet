/**
 * 界面与新建会话的偏好设置。
 *
 * 这些设置存在主机的应用数据目录里，与 pi 的模型配置、凭证分开：pi 管的是运行时怎么调模型、
 * 新建会话默认用哪个模型，这里管的是界面怎么显示与其它会话偏好。整份设置作为一个对象读写，
 * 避免逐字段合并带来的半新半旧。
 */
import type { ThinkingLevel } from "./model.ts";
import type { ShortcutOverrides } from "./shortcuts.ts";
import { APP_THEME_META, type AppThemeId, type ThemeBase } from "./theme-meta.ts";

/** 主题应用模式。system 跟随系统深浅色。 */
export const THEME_MODES = ["system", "light", "dark"] as const;

/** 界面主题的应用模式。 */
export type ThemeMode = (typeof THEME_MODES)[number];

/** 编辑器主题选择：same 表示跟随应用主题。 */
export type EditorThemeChoice = "same" | AppThemeId;

/** 发送键位。enter 为回车发送，shiftEnter 为回车换行、⌘/Ctrl+回车发送。 */
export type SendKey = "enter" | "shiftEnter";

/** 外观设置。 */
export interface AppearanceSettings {
	/** 界面主题的应用模式 */
	theme: ThemeMode;
	/** 浅色模式下使用的界面主题 */
	lightTheme: AppThemeId;
	/** 深色模式下使用的界面主题 */
	darkTheme: AppThemeId;
	/** 浅色模式下的编辑器主题 */
	lightEditorTheme: EditorThemeChoice;
	/** 深色模式下的编辑器主题 */
	darkEditorTheme: EditorThemeChoice;
	/** 聊天里代码块与补丁用的等宽字体，空串表示用内置的 Maple Mono NF */
	codeFont: string;
	/** 编辑器字体，空串表示跟代码字体走同一个字体栈 */
	editorFont: string;
	/** 编辑器字号，单位 px */
	editorFontSize: number;
	/** 终端字体，空串表示跟代码字体 */
	terminalFont: string;
	/** 终端字号，单位 px */
	terminalFontSize: number;
	/** 是否减少动画：开启后停用过渡与连续位移动效 */
	reduceMotion: boolean;
}

/** 输入设置。 */
export interface InputSettings {
	/** 发送键位 */
	sendKey: SendKey;
	/** 本机自定义快捷键覆盖表（空缺时全量使用默认键位） */
	shortcuts?: ShortcutOverrides | undefined;
}

/** 界面布局设置。 */
export interface LayoutSettings {
	/** 侧栏宽度，单位 px */
	sidebarWidth: number;
}

/** 终端设置。 */
export interface TerminalSettings {
	/**
	 * 新建终端用哪种 shell。
	 *
	 * 空串表示「自动」：主机按探测顺序取第一个（Windows 上 pwsh 7 → Windows PowerShell →
	 * Git Bash → WSL → cmd，POSIX 上是 `$SHELL`）。取值是主机上报的 profile 标识，主机那边
	 * 认不出来时同样回落到「自动」。
	 */
	profile: string;
}

/** 终端光标样式。 */
export const TERMINAL_CURSOR_STYLES = ["block", "underline", "bar"] as const;

/** 终端光标形状。 */
export type TerminalCursorStyle = (typeof TERMINAL_CURSOR_STYLES)[number];

/** 终端展示位置：右侧栏标签页或主栏底部抽屉。 */
export const TERMINAL_PLACEMENTS = ["panel", "bottom"] as const;

/** 终端展示位置取值。 */
export type TerminalPlacement = (typeof TERMINAL_PLACEMENTS)[number];

/** 本机终端交互偏好，不随主机切换而改变。 */
export interface TerminalLocalSettings {
	/** 光标形状：方块、下划线或竖线 */
	cursorStyle: TerminalCursorStyle;
	/** 光标是否闪烁 */
	cursorBlink: boolean;
	/** 终端回滚缓冲行数，取值 500 到 50000 */
	scrollback: number;
	/** 终端展示位置：右侧栏（panel）或主栏底部（bottom） */
	placement: TerminalPlacement;
}

/** 缺省的本机终端交互偏好。 */
export const DEFAULT_TERMINAL_LOCAL_SETTINGS: TerminalLocalSettings = {
	cursorStyle: "block",
	cursorBlink: true,
	scrollback: 5000,
	placement: "bottom",
};

/** 桌面通知偏好，只在桌面端生效。 */
export interface NotificationSettings {
	/** 窗口未聚焦时是否发送系统通知 */
	enabled: boolean;
	/** 任务完成或出错时通知 */
	onSettled: boolean;
	/** 需要用户审批或输入时通知 */
	onNeedsInput: boolean;
}

/** 缺省的桌面通知偏好。 */
export const DEFAULT_NOTIFICATION_SETTINGS: NotificationSettings = {
	enabled: true,
	onSettled: true,
	onNeedsInput: true,
};

/** 会话自动命名的最大长度取值范围。 */
export const SESSION_AUTO_NAME_LENGTH = { min: 10, max: 100 } as const;

/** 会话自动命名的思考档位合法集合（空串表示跟随 Facet 默认思考档位）。 */
const SESSION_AUTO_NAME_THINKING_LEVELS: readonly (ThinkingLevel | "")[] = [
	"",
	"off",
	"minimal",
	"low",
	"medium",
	"high",
	"xhigh",
	"max",
];

/** 会话自动命名设置。 */
export interface SessionAutoNameSettings {
	/** 新会话首条用户消息发出后自动生成短名字 */
	enabled: boolean;
	/** 指定命名模型，格式 `provider/modelId`；空串表示跟随 Facet 默认模型 */
	model: string;
	/** 指定命名思考档位；空串表示跟随 Facet 默认思考档位 */
	thinkingLevel: ThinkingLevel | "";
	/** 命名系统提示词；空串表示使用内置默认提示词 */
	summaryPrompt: string;
	/** 名字清理后的长度上限 */
	maxNameLength: number;
}

/** 缺省的会话自动命名设置：开箱即用，模型与思考均跟随 Facet 默认值。 */
export const DEFAULT_SESSION_AUTO_NAME_SETTINGS: SessionAutoNameSettings = {
	enabled: true,
	model: "",
	thinkingLevel: "",
	summaryPrompt: "",
	maxNameLength: 30,
};

/** 会话相关的偏好。 */
export interface SessionSettings {
	/**
	 * 保留天数：已收起的会话放多少天后自动归档。
	 *
	 * 收起本身只由用户手动触发，这里不涉及活跃区；取值 1 至 90 天。超期归档与手动归档等价，
	 * 归档后只能从设置的归档分区恢复，不删任何文件。
	 */
	retentionDays: number;
	/** 新会话自动命名设置；缺省时按 `DEFAULT_SESSION_AUTO_NAME_SETTINGS` 生效，保持 v3 出站兼容 */
	autoName?: SessionAutoNameSettings;
}

/** 保留天数的取值范围，主机与端读设置时都按它夹紧。 */
export const SESSION_RETENTION_DAYS = { min: 1, max: 90 } as const;

/** 主机侧技能启停设置。 */
export interface SkillsSettings {
	/** 禁用的技能名清单；未列出的技能默认全部启用 */
	disabled: string[];
}

/** 一整份设置。 */
export interface FacetSettings {
	/** 文件格式版本 */
	version: 1;
	/** 外观 */
	appearance: AppearanceSettings;
	/** 输入 */
	input: InputSettings;
	/** 界面布局 */
	layout: LayoutSettings;
	/** 终端 */
	terminal: TerminalSettings;
	/** 会话 */
	session: SessionSettings;
	/** 技能启停；缺省时全部启用，保持 v3 出站兼容 */
	skills?: SkillsSettings;
}

/** 缺省设置。 */
export const DEFAULT_SETTINGS: FacetSettings = {
	version: 1,
	appearance: {
		theme: "dark",
		lightTheme: "builtin-light",
		darkTheme: "builtin-dark",
		lightEditorTheme: "same",
		darkEditorTheme: "same",
		codeFont: "",
		editorFont: "",
		editorFontSize: 13,
		terminalFont: "",
		terminalFontSize: 12,
		reduceMotion: false,
	},
	input: { sendKey: "enter" },
	layout: { sidebarWidth: 272 },
	terminal: { profile: "" },
	session: { retentionDays: 7, autoName: { ...DEFAULT_SESSION_AUTO_NAME_SETTINGS } },
	skills: { disabled: [] },
};

/** 外观字段的取值范围。 */
const MIN_FONT_SIZE = 11;
const MAX_FONT_SIZE = 20;

/** 判断一个值是否是普通对象。 */
function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 取一个受限字符串，不在允许集合里时回落。 */
function readChoice<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
	return typeof value === "string" && (allowed as readonly string[]).includes(value)
		? (value as T)
		: fallback;
}

/** 取一个带步长的数字并夹紧到范围内。 */
function readSteppedNumber(value: unknown, fallback: number, min: number, max: number, step: number): number {
	if (typeof value !== "number" || !Number.isFinite(value)) {
		return fallback;
	}
	const stepped = Math.round(value / step) * step;
	return Math.min(max, Math.max(min, stepped));
}

/** 判断一个值是否是已登记的主题标识。 */
export function isAppThemeId(value: unknown): value is AppThemeId {
	return typeof value === "string" && Object.hasOwn(APP_THEME_META, value);
}

/** 读取某明暗基底对应的主题，基底不匹配或标识无效时回落内置主题。 */
function readThemeSlot(value: unknown, base: ThemeBase): AppThemeId {
	const fallback: AppThemeId = base === "light" ? "builtin-light" : "builtin-dark";
	if (!isAppThemeId(value)) {
		return fallback;
	}
	return APP_THEME_META[value].base === base ? value : fallback;
}

/** 读取编辑器主题选择，允许 same 或任意已登记主题。 */
function readEditorThemeChoice(value: unknown): EditorThemeChoice {
	if (value === "same" || isAppThemeId(value)) {
		return value;
	}
	return "same";
}

/**
 * 把读入的外观配置收成完整结构。
 *
 * 缺失字段与列表外取值回落到缺省值，旧字段直接忽略；字体与字号按外观设置的范围校验。
 */
export function normalizeAppearanceSettings(value: unknown): AppearanceSettings {
	const record = isRecord(value) ? value : {};
	const def = DEFAULT_SETTINGS.appearance;
	return {
		theme: readChoice<ThemeMode>(record.theme, THEME_MODES, def.theme),
		lightTheme: readThemeSlot(record.lightTheme, "light"),
		darkTheme: readThemeSlot(record.darkTheme, "dark"),
		lightEditorTheme: readEditorThemeChoice(record.lightEditorTheme),
		darkEditorTheme: readEditorThemeChoice(record.darkEditorTheme),
		codeFont: typeof record.codeFont === "string" ? record.codeFont : def.codeFont,
		editorFont: typeof record.editorFont === "string" ? record.editorFont : def.editorFont,
		editorFontSize: readSteppedNumber(
			record.editorFontSize,
			def.editorFontSize,
			MIN_FONT_SIZE,
			MAX_FONT_SIZE,
			0.5,
		),
		terminalFont: typeof record.terminalFont === "string" ? record.terminalFont : def.terminalFont,
		terminalFontSize: readSteppedNumber(
			record.terminalFontSize,
			def.terminalFontSize,
			MIN_FONT_SIZE,
			MAX_FONT_SIZE,
			0.5,
		),
		reduceMotion: typeof record.reduceMotion === "boolean" ? record.reduceMotion : def.reduceMotion,
	};
}

/**
 * 把读入的会话自动命名设置收成完整结构。
 *
 * 缺失或非法字段回落到缺省值；模型与提示词去掉首尾空白，长度夹紧在允许范围内。
 */
export function normalizeSessionAutoNameSettings(value: unknown): SessionAutoNameSettings {
	const record = isRecord(value) ? value : {};
	const def = DEFAULT_SESSION_AUTO_NAME_SETTINGS;
	return {
		enabled: typeof record.enabled === "boolean" ? record.enabled : def.enabled,
		model: typeof record.model === "string" ? record.model.trim() : def.model,
		thinkingLevel: readChoice<ThinkingLevel | "">(
			record.thinkingLevel,
			SESSION_AUTO_NAME_THINKING_LEVELS,
			def.thinkingLevel,
		),
		summaryPrompt: typeof record.summaryPrompt === "string" ? record.summaryPrompt.trim() : def.summaryPrompt,
		maxNameLength: readSteppedNumber(
			record.maxNameLength,
			def.maxNameLength,
			SESSION_AUTO_NAME_LENGTH.min,
			SESSION_AUTO_NAME_LENGTH.max,
			1,
		),
	};
}

/**
 * 把读入的技能启停设置收成完整结构。
 *
 * 过滤非字符串与空白条目、去除首尾空格并按原顺序去重；缺省或非法时回落为空禁用清单。
 */
export function normalizeSkillsSettings(value: unknown): SkillsSettings {
	if (!isRecord(value) || !Array.isArray(value.disabled)) {
		return { disabled: [] };
	}
	const seen = new Set<string>();
	const disabled: string[] = [];
	for (const item of value.disabled) {
		if (typeof item !== "string") {
			continue;
		}
		const name = item.trim();
		if (name.length === 0 || seen.has(name)) {
			continue;
		}
		seen.add(name);
		disabled.push(name);
	}
	return { disabled };
}

/** 解析后的外观结果。 */
export interface ResolvedAppearance {
	/** 当前生效的界面主题标识 */
	appThemeId: AppThemeId;
	/** 当前生效的明暗基底 */
	base: ThemeBase;
	/** 窗口初始底色 */
	canvas: string;
	/** 当前生效的编辑器主题标识 */
	editorThemeId: AppThemeId;
	/** 编辑器主题的明暗基底 */
	editorBase: ThemeBase;
}

/**
 * 把外观设置解析成当前生效的主题。
 *
 * system 按系统的深浅偏好选择浅色或深色一侧；主题基底与所在槽位不匹配时回落内置主题。
 */
export function resolveAppearance(appearance: AppearanceSettings, prefersLight: boolean): ResolvedAppearance {
	const mode: ThemeMode = THEME_MODES.includes(appearance.theme) ? appearance.theme : "dark";
	const base: ThemeBase = mode === "system" ? (prefersLight ? "light" : "dark") : mode;
	const slot = readThemeSlot(base === "light" ? appearance.lightTheme : appearance.darkTheme, base);
	const meta = APP_THEME_META[slot];
	const requestedEditor = base === "light" ? appearance.lightEditorTheme : appearance.darkEditorTheme;
	const editorThemeId: AppThemeId =
		requestedEditor === "same" || !isAppThemeId(requestedEditor) ? slot : requestedEditor;
	return {
		appThemeId: slot,
		base,
		canvas: meta.canvas,
		editorThemeId,
		editorBase: APP_THEME_META[editorThemeId].base,
	};
}
