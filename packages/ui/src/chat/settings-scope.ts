/**
 * 设置页每个分节的作用域与主机取数规则。
 *
 * 左侧分「应用 / 主机」两组，这里是单一真值表：按 `SettingsSection` 声明式记录每节属于
 * 哪一组、是否跟随侧栏选中的目标主机，以及哪些分节被客户端本地配置接管后不再请求主机。
 */
import {
	DEFAULT_SETTINGS,
	type FacetSettings,
	normalizeAppearanceSettings,
	normalizeSessionAutoNameSettings,
	normalizeSkillsSettings,
} from "@facet/protocol";
import type { HostNodeState } from "./host-node-dot.ts";
import type { SettingsSection } from "./settings-nav.tsx";

/** 设置页主机下拉里的单个主机选项。 */
export interface SettingsHostOption {
	/** 端点标识 */
	endpoint: string;
	/** 显示名 */
	label: string;
	/** 链路是否就绪 */
	isOnline: boolean;
	/** 完整连接态（存在时用于渲染四态圆点） */
	state?: HostNodeState;
}

/** 计算分节作用域所需的端侧事实。 */
export interface SectionScopeFacts {
	/** 外观由客户端本地保存 */
	appearanceLocal: boolean;
	/** 输入由客户端本地保存 */
	inputLocal: boolean;
	/** 终端显示由客户端本地保存 */
	terminalLocal: boolean;
	/** 当前选中的目标主机是否在线 */
	targetHostOnline: boolean;
}

/** 一个分节在当前端侧下的行为约束。 */
export interface SectionScope {
	/** 属于「主机」分组，遵循侧栏主机选择与离线连接兜底 */
	hostScoped: boolean;
	/** 需要且可以向选中主机拉取配置 */
	needsHostSettings: boolean;
}

interface SectionScopeRule {
	hostScoped: boolean;
	needsHostSettings: boolean;
	localOverride?: "appearance" | "input" | "terminal";
}

const RULES: Readonly<Record<SettingsSection, SectionScopeRule>> = {
	general: { hostScoped: false, needsHostSettings: false },
	appearance: { hostScoped: false, needsHostSettings: true, localOverride: "appearance" },
	input: { hostScoped: false, needsHostSettings: true, localOverride: "input" },
	terminal: { hostScoped: false, needsHostSettings: true, localOverride: "terminal" },
	sshHosts: { hostScoped: false, needsHostSettings: false },
	remoteServers: { hostScoped: false, needsHostSettings: false },
	about: { hostScoped: false, needsHostSettings: false },
	models: { hostScoped: true, needsHostSettings: true },
	mcp: { hostScoped: true, needsHostSettings: false },
	skills: { hostScoped: true, needsHostSettings: true },
	prompt: { hostScoped: true, needsHostSettings: false },
	hostTerminal: { hostScoped: true, needsHostSettings: true },
	archived: { hostScoped: true, needsHostSettings: true },
};

/** 由分节与端侧事实算出取数要求。 */
export function sectionScopeOf(section: SettingsSection, facts: SectionScopeFacts): SectionScope {
	const rule = RULES[section];
	const local =
		(rule.localOverride === "appearance" && facts.appearanceLocal) ||
		(rule.localOverride === "input" && facts.inputLocal) ||
		(rule.localOverride === "terminal" && facts.terminalLocal);
	if (local) {
		return { hostScoped: false, needsHostSettings: false };
	}
	return {
		hostScoped: rule.hostScoped,
		needsHostSettings: rule.needsHostSettings && facts.targetHostOnline,
	};
}

/** 把远端或旧版本主机返回的设置补齐到完整结构，防止缺字段引起渲染异常。 */
export function normalizeLoadedSettings(loaded: Partial<FacetSettings> | undefined): FacetSettings {
	return {
		version: 1,
		appearance: normalizeAppearanceSettings(loaded?.appearance),
		input: { ...DEFAULT_SETTINGS.input, ...loaded?.input },
		layout: { ...DEFAULT_SETTINGS.layout, ...loaded?.layout },
		terminal: { ...DEFAULT_SETTINGS.terminal, ...loaded?.terminal },
		session: {
			...DEFAULT_SETTINGS.session,
			...loaded?.session,
			autoName: normalizeSessionAutoNameSettings(loaded?.session?.autoName),
		},
		skills: normalizeSkillsSettings(loaded?.skills),
	};
}
