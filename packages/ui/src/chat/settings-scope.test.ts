import { describe, expect, it } from "vitest";
import type { SettingsSection } from "./SettingsPage.tsx";
import { normalizeLoadedSettings, sectionScopeOf } from "./settings-scope.ts";

const ONLINE = { appearanceLocal: false, inputLocal: false, terminalLocal: false, targetHostOnline: true };

/** 全部分节，加一项就在这里补一项（表本身由 `Record<SettingsSection, …>` 保证不缺档）。 */
const SECTIONS: readonly SettingsSection[] = [
	"general",
	"appearance",
	"input",
	"terminal",
	"sshHosts",
	"remoteServers",
	"about",
	"models",
	"agents",
	"mcp",
	"prompt",
	"hostTerminal",
	"archived",
];

describe("设置分节的取数要求", () => {
	it("归档分区的配置与清单都是主机的事", () => {
		expect(sectionScopeOf("archived", ONLINE)).toEqual({ hostScoped: true, needsHostSettings: true });
	});

	it("主机离线时不读设置，保持归属主机分组", () => {
		expect(sectionScopeOf("archived", { ...ONLINE, targetHostOnline: false })).toEqual({
			hostScoped: true,
			needsHostSettings: false,
		});
		expect(sectionScopeOf("hostTerminal", { ...ONLINE, targetHostOnline: false })).toEqual({
			hostScoped: true,
			needsHostSettings: false,
		});
	});

	it("端侧自己存着外观、输入与终端显示时不必读主机", () => {
		expect(sectionScopeOf("appearance", { ...ONLINE, appearanceLocal: true })).toEqual({
			hostScoped: false,
			needsHostSettings: false,
		});
		expect(sectionScopeOf("input", { ...ONLINE, inputLocal: true })).toEqual({
			hostScoped: false,
			needsHostSettings: false,
		});
		expect(sectionScopeOf("terminal", { ...ONLINE, terminalLocal: true })).toEqual({
			hostScoped: false,
			needsHostSettings: false,
		});
	});

	it("应用侧终端显示与主机侧终端设置互相独立", () => {
		expect(sectionScopeOf("terminal", { ...ONLINE, terminalLocal: true })).toEqual({
			hostScoped: false,
			needsHostSettings: false,
		});
		expect(sectionScopeOf("hostTerminal", { ...ONLINE, terminalLocal: true })).toEqual({
			hostScoped: true,
			needsHostSettings: true,
		});
	});

	it("通用、远程主机与关于始终留在应用/远程管理侧不碰主机设置", () => {
		for (const section of ["general", "sshHosts", "remoteServers", "about"] as const) {
			expect(sectionScopeOf(section, ONLINE)).toEqual({ hostScoped: false, needsHostSettings: false });
		}
	});

	it("任何分节在主机离线时都不读设置", () => {
		for (const section of SECTIONS) {
			expect(sectionScopeOf(section, { ...ONLINE, targetHostOnline: false }).needsHostSettings).toBe(false);
		}
	});

	it("旧版本或远端主机缺少 session / terminal 字段时补齐默认值不抛错", () => {
		const normalized = normalizeLoadedSettings({ version: 1 });
		expect(normalized.session.retentionDays).toBe(7);
		expect(normalized.terminal.profile).toBe("");
		expect(normalized.prompt.append).toBe("");
	});
});
