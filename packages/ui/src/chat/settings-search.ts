/**
 * 设置页的纯逻辑搜索索引与排序。
 *
 * 覆盖全部 12 个分节及核心设置项，不依赖 React 或 DOM，供左侧搜索框与单元测共用。
 */
import type { TranslationKey } from "@facet/i18n";
import type { SettingsSection } from "./settings-nav.tsx";

/** 单条可搜索的设置索引项。 */
export interface SettingsSearchItem {
	/** 唯一键，用于 React key 与高亮锚定 */
	readonly id: string;
	/** 所属设置分节 */
	readonly section: SettingsSection;
	/** 分节标题的文案键 */
	readonly sectionLabelKey: TranslationKey;
	/** 设置项或分组标题的文案键 */
	readonly labelKey: TranslationKey;
	/** 额外搜索词（缩写、英文原词、常见别名等） */
	readonly keywords: readonly string[];
}

/** 命中排序后的搜索结果。 */
export interface SettingsSearchMatch {
	readonly id: string;
	readonly section: SettingsSection;
	readonly sectionTitle: string;
	readonly label: string;
	readonly score: number;
}

/** 全量设置搜索目录，与界面中各分节的展示结构保持同步。 */
export const SETTINGS_SEARCH_CATALOG: readonly SettingsSearchItem[] = [
	{
		id: "general.language",
		section: "general",
		sectionLabelKey: "settings.general",
		labelKey: "settings.language",
		keywords: ["language", "zh", "en", "语言", "中英文"],
	},
	{
		id: "general.uiScale",
		section: "general",
		sectionLabelKey: "settings.general",
		labelKey: "settings.uiScale",
		keywords: ["scale", "zoom", "dpi", "缩放", "比例"],
	},
	{
		id: "general.notifications",
		section: "general",
		sectionLabelKey: "settings.general",
		labelKey: "settings.generalPage.notifyEnabled",
		keywords: ["notification", "desktop", "alert", "桌面通知", "提醒"],
	},
	{
		id: "appearance.theme",
		section: "appearance",
		sectionLabelKey: "settings.appearance",
		labelKey: "settings.appearancePage.theme",
		keywords: [
			"theme",
			"dark",
			"light",
			"system",
			"claude",
			"github",
			"vscode",
			"主题",
			"深色",
			"浅色",
			"系统",
		],
	},
	{
		id: "appearance.lightTheme",
		section: "appearance",
		sectionLabelKey: "settings.appearance",
		labelKey: "settings.appearancePage.lightTheme",
		keywords: ["light theme", "github", "vscode", "浅色主题", "浅色配色", "主题"],
	},
	{
		id: "appearance.darkTheme",
		section: "appearance",
		sectionLabelKey: "settings.appearance",
		labelKey: "settings.appearancePage.darkTheme",
		keywords: ["dark theme", "github", "vscode", "claude", "深色主题", "深色配色", "主题"],
	},
	{
		id: "appearance.lightEditorTheme",
		section: "appearance",
		sectionLabelKey: "settings.appearance",
		labelKey: "settings.appearancePage.lightEditorTheme",
		keywords: ["editor theme", "syntax", "highlight", "浅色编辑器主题", "编辑器主题", "代码配色", "高亮"],
	},
	{
		id: "appearance.darkEditorTheme",
		section: "appearance",
		sectionLabelKey: "settings.appearance",
		labelKey: "settings.appearancePage.darkEditorTheme",
		keywords: ["editor theme", "syntax", "highlight", "深色编辑器主题", "编辑器主题", "代码配色", "高亮"],
	},
	{
		id: "appearance.reduceMotion",
		section: "appearance",
		sectionLabelKey: "settings.appearance",
		labelKey: "settings.appearancePage.reduceMotion",
		keywords: ["motion", "animation", "reduce", "动画", "减少动画", "呼吸"],
	},
	{
		id: "appearance.fonts",
		section: "appearance",
		sectionLabelKey: "settings.appearance",
		labelKey: "settings.appearancePage.fonts",
		keywords: ["font", "mono", "code", "editor", "字体", "字号", "代码字体", "终端字体"],
	},
	{
		id: "input.sendKey",
		section: "input",
		sectionLabelKey: "settings.input",
		labelKey: "settings.inputPage.sendKey",
		keywords: ["send", "enter", "shift+enter", "发送", "回车", "快捷键"],
	},
	{
		id: "input.shortcuts",
		section: "input",
		sectionLabelKey: "settings.input",
		labelKey: "settings.inputPage.shortcuts",
		keywords: ["shortcut", "keybinding", "ctrl+k", "esc", "快捷键"],
	},
	{
		id: "terminal.cursorStyle",
		section: "terminal",
		sectionLabelKey: "settings.terminal",
		labelKey: "settings.terminalPage.cursorStyle",
		keywords: ["cursor", "style", "block", "bar", "underline", "terminal", "光标", "样式"],
	},
	{
		id: "terminal.cursorBlink",
		section: "terminal",
		sectionLabelKey: "settings.terminal",
		labelKey: "settings.terminalPage.cursorBlink",
		keywords: ["cursor", "blink", "terminal", "光标", "闪烁"],
	},
	{
		id: "terminal.scrollback",
		section: "terminal",
		sectionLabelKey: "settings.terminal",
		labelKey: "settings.terminalPage.scrollback",
		keywords: ["scrollback", "buffer", "lines", "回滚", "缓冲区"],
	},
	{
		id: "sshHosts.list",
		section: "sshHosts",
		sectionLabelKey: "settings.sshHosts",
		labelKey: "host.list",
		keywords: ["ssh", "host", "remote", "主机", "远程"],
	},
	{
		id: "remoteServers.list",
		section: "remoteServers",
		sectionLabelKey: "settings.remoteServers",
		labelKey: "settings.hostsPage.remoteServersList",
		keywords: ["remote", "server", "facet", "pair", "服务器", "远程", "配对"],
	},
	{
		id: "remoteServers.remoteAccess",
		section: "remoteServers",
		sectionLabelKey: "settings.remoteServers",
		labelKey: "settings.hostsPage.remoteAccessTitle",
		keywords: ["token", "port", "pairing", "remote access", "远程接入", "端口", "配对"],
	},
	{
		id: "about.version",
		section: "about",
		sectionLabelKey: "settings.about",
		labelKey: "settings.aboutPage.appVersion",
		keywords: ["version", "runtime", "endpoint", "about", "版本", "关于"],
	},
	{
		id: "about.diagnostics",
		section: "about",
		sectionLabelKey: "settings.about",
		labelKey: "settings.aboutPage.diagnostics",
		keywords: ["diagnostic", "export", "debug", "log", "诊断", "导出"],
	},
	{
		id: "models.defaults",
		section: "models",
		sectionLabelKey: "settings.models",
		labelKey: "settings.modelsPage.defaultModel",
		keywords: ["model", "thinking", "compact", "模型", "思考", "自动压缩"],
	},
	{
		id: "models.autoName",
		section: "models",
		sectionLabelKey: "settings.models",
		labelKey: "settings.modelsPage.autoNameGroup",
		keywords: ["auto name", "session name", "rename", "title", "自动命名", "重命名", "标题"],
	},
	{
		id: "models.providers",
		section: "models",
		sectionLabelKey: "settings.models",
		labelKey: "providers.configured",
		keywords: ["provider", "api key", "oauth", "baseUrl", "提供方", "提供商", "密钥"],
	},
	{
		id: "prompt.append",
		section: "prompt",
		sectionLabelKey: "settings.prompt",
		labelKey: "settings.promptPage.appendTitle",
		keywords: [
			"append_system.md",
			"append system prompt",
			"system prompt",
			"prompt",
			"系统提示词",
			"提示词",
			"追加",
		],
	},
	{
		id: "prompt.agents",
		section: "prompt",
		sectionLabelKey: "settings.prompt",
		labelKey: "settings.promptPage.globalTitle",
		keywords: ["agents.md", "agents", "instructions", "全局指令", "用户指令", "指令"],
	},
	{
		id: "mcp.servers",
		section: "mcp",
		sectionLabelKey: "settings.mcp",
		labelKey: "settings.mcpPage.serversTitle",
		keywords: [
			"mcp",
			"stdio",
			"http",
			"oauth",
			"codemode",
			"tool search",
			"code execution",
			"load on demand",
			"服务器",
			"工具",
			"授权",
			"加载",
		],
	},
	{
		id: "skills.packages",
		section: "skills",
		sectionLabelKey: "settings.skills",
		labelKey: "settings.skillsPage.packages",
		keywords: [
			"package",
			"packages",
			"extension",
			"extensions",
			"install",
			"npm",
			"git",
			"扩展",
			"包",
			"安装",
			"卸载",
		],
	},
	{
		id: "skills.list",
		section: "skills",
		sectionLabelKey: "settings.skills",
		labelKey: "settings.skillsPage.builtin",
		keywords: ["skill", "skills", "技能", "内置技能", "开关", "disable"],
	},
	{
		id: "hostTerminal.shell",
		section: "hostTerminal",
		sectionLabelKey: "settings.terminal",
		labelKey: "settings.terminalPage.defaultShell",
		keywords: ["shell", "bash", "zsh", "pwsh", "wsl", "终端", "默认 shell"],
	},
	{
		id: "archived.retention",
		section: "archived",
		sectionLabelKey: "settings.archived",
		labelKey: "settings.retention",
		keywords: ["archive", "retention", "restore", "归档", "保留", "恢复"],
	},
];

/** 按关键词查询并按匹配度排序（精确前缀 > 标题包含 > 分节标题包含 > 关键词包含）。 */
export function filterSettingsSearch(
	query: string,
	translate: (key: TranslationKey) => string,
): SettingsSearchMatch[] {
	const needle = query.trim().toLowerCase();
	if (needle.length === 0) {
		return [];
	}
	const matches: SettingsSearchMatch[] = [];
	for (const item of SETTINGS_SEARCH_CATALOG) {
		const label = translate(item.labelKey);
		const sectionTitle = translate(item.sectionLabelKey);
		const labelLower = label.toLowerCase();
		const sectionLower = sectionTitle.toLowerCase();
		let score = 0;
		if (labelLower.startsWith(needle)) {
			score = 40;
		} else if (labelLower.includes(needle)) {
			score = 30;
		} else if (sectionLower.includes(needle)) {
			score = 20;
		} else if (item.keywords.some((kw) => kw.toLowerCase().includes(needle))) {
			score = 10;
		}
		if (score > 0) {
			matches.push({ id: item.id, section: item.section, sectionTitle, label, score });
		}
	}
	matches.sort((a, b) => b.score - a.score || a.label.localeCompare(b.label));
	return matches;
}
