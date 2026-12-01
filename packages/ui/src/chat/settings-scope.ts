/**
 * 每个设置分节从哪儿取数。
 *
 * 两件事必须一起说清楚：分节里要不要露主机选择条（它的配置只由主机给），以及进分节要不要先
 * 向主机读一次设置。以前这两条分别写在两处条件链里，新增一个分节就得记得改两处——归档分区
 * 漏改过一次，界面因此永远拿不到主机设置。
 *
 * 现在按分节写成一张表：`SettingsSection` 是联合类型，表的键是它的 `Record`，少一档就编译不过。
 */
import type { SettingsSection } from "./SettingsPage.tsx";

/** 一个分节的取数要求。 */
export interface SectionScopeRule {
	/** 分节里露出主机选择条：它呈现的配置只由主机给 */
	hostScoped: boolean;
	/** 进分节前先向目标主机读一次设置 */
	needsHostSettings: boolean;
	/** 端侧自己存着这一份配置时降级：不露主机条，也不必读主机 */
	localOverride?: "appearance" | "input" | "terminal";
}

/** 端侧事实。 */
export interface SectionScopeFacts {
	/** 外观改的是本机内存里的那一档 */
	appearanceLocal: boolean;
	/** 输入同上 */
	inputLocal: boolean;
	/** 当前目标主机是否在线 */
	targetHostOnline: boolean;
}

/** 算出来的取数要求。 */
export interface SectionScope {
	/** 露主机选择条 */
	hostScoped: boolean;
	/** 读主机设置 */
	needsHostSettings: boolean;
}

/**
 * 分节与取数要求。
 *
 * `agents` 露主机条但不读设置：它的可用性由 `listAgents` 单独取，与设置无关。
 */
const RULES: Readonly<Record<SettingsSection, SectionScopeRule>> = {
	general: { hostScoped: false, needsHostSettings: false },
	models: { hostScoped: true, needsHostSettings: true },
	agents: { hostScoped: true, needsHostSettings: false },
	appearance: { hostScoped: false, needsHostSettings: true, localOverride: "appearance" },
	input: { hostScoped: false, needsHostSettings: true, localOverride: "input" },
	terminal: { hostScoped: true, needsHostSettings: true, localOverride: "terminal" },
	archived: { hostScoped: true, needsHostSettings: true },
	about: { hostScoped: false, needsHostSettings: false },
};

/** 由分节与端侧事实算出取数要求。 */
export function sectionScopeOf(section: SettingsSection, facts: SectionScopeFacts): SectionScope {
	const rule = RULES[section];
	const local =
		(rule.localOverride === "appearance" && facts.appearanceLocal) ||
		(rule.localOverride === "input" && facts.inputLocal) ||
		(rule.localOverride === "terminal" && facts.appearanceLocal);
	if (local) {
		// 端侧有这一份配置：不必读主机，主机条也就不该出现
		return { hostScoped: false, needsHostSettings: false };
	}
	return {
		hostScoped: rule.hostScoped,
		// 主机离线时读不到，等它回来再读：留着重试入口比报一次失败更有意义
		needsHostSettings: rule.needsHostSettings && facts.targetHostOnline,
	};
}
