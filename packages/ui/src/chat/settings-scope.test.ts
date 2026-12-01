import { describe, expect, it } from "vitest";
import type { SettingsSection } from "./SettingsPage.tsx";
import { sectionScopeOf } from "./settings-scope.ts";

const ONLINE = { appearanceLocal: false, inputLocal: false, targetHostOnline: true };

/** 全部分节，加一项就在这里补一项（表本身由 `Record<SettingsSection, …>` 保证不缺档）。 */
const SECTIONS: readonly SettingsSection[] = [
	"general",
	"models",
	"agents",
	"appearance",
	"input",
	"terminal",
	"archived",
	"about",
];

describe("设置分节的取数要求", () => {
	it("归档分区的配置与清单都是主机的事", () => {
		// 这一档漏登记过一次：主机条与设置都不加载，保留天数控件整块不渲染
		expect(sectionScopeOf("archived", ONLINE)).toEqual({ hostScoped: true, needsHostSettings: true });
	});

	it("主机离线时不读设置，主机条照旧露出来", () => {
		expect(sectionScopeOf("archived", { ...ONLINE, targetHostOnline: false })).toEqual({
			hostScoped: true,
			needsHostSettings: false,
		});
	});

	it("端侧自己存着外观与输入时不必读主机", () => {
		expect(sectionScopeOf("appearance", { ...ONLINE, appearanceLocal: true })).toEqual({
			hostScoped: false,
			needsHostSettings: false,
		});
		expect(sectionScopeOf("input", { ...ONLINE, inputLocal: true })).toEqual({
			hostScoped: false,
			needsHostSettings: false,
		});
	});

	it("外观在主机上时输入仍然可以走端侧", () => {
		expect(sectionScopeOf("appearance", ONLINE)).toEqual({ hostScoped: false, needsHostSettings: true });
		expect(sectionScopeOf("input", { ...ONLINE, inputLocal: true }).needsHostSettings).toBe(false);
	});

	it("终端在外观走端侧时不必读主机", () => {
		expect(sectionScopeOf("terminal", ONLINE)).toEqual({ hostScoped: true, needsHostSettings: true });
		expect(sectionScopeOf("terminal", { ...ONLINE, appearanceLocal: true })).toEqual({
			hostScoped: false,
			needsHostSettings: false,
		});
	});

	it("总览与关于不碰主机", () => {
		for (const section of ["general", "about"] as const) {
			expect(sectionScopeOf(section, ONLINE)).toEqual({ hostScoped: false, needsHostSettings: false });
		}
	});

	it("任何分节在主机离线时都不读设置", () => {
		for (const section of SECTIONS) {
			expect(sectionScopeOf(section, { ...ONLINE, targetHostOnline: false }).needsHostSettings).toBe(false);
		}
	});
});
