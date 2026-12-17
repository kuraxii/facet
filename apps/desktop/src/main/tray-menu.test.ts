/**
 * 托盘菜单条目：顺序、文案与回调绑定。
 */
import { describe, expect, it, vi } from "vitest";
import { trayClickAction, trayMenuTemplate } from "./tray-menu.ts";

describe("托盘菜单", () => {
	it("依次给出显示窗口、分隔线与退出，点击分别落到对应回调", () => {
		const onShow = vi.fn();
		const onQuit = vi.fn();
		const items = trayMenuTemplate({ show: "显示窗口", quit: "退出 Facet" }, { onShow, onQuit });
		expect(items.map((item) => item.type)).toEqual(["normal", "separator", "normal"]);
		expect(items[0]).toMatchObject({ type: "normal", label: "显示窗口" });
		expect(items[2]).toMatchObject({ type: "normal", label: "退出 Facet" });
		const first = items[0];
		const last = items[2];
		if (first?.type === "normal") {
			first.click();
		}
		if (last?.type === "normal") {
			last.click();
		}
		expect(onShow).toHaveBeenCalledTimes(1);
		expect(onQuit).toHaveBeenCalledTimes(1);
	});
});

describe("托盘图标点击", () => {
	it("窗口可见且聚焦时隐藏，其余情况拉回前台", () => {
		expect(trayClickAction({ visible: true, focused: true, minimized: false })).toBe("hide");
		expect(trayClickAction({ visible: false, focused: false, minimized: false })).toBe("show");
		expect(trayClickAction({ visible: true, focused: false, minimized: false })).toBe("show");
		expect(trayClickAction({ visible: true, focused: true, minimized: true })).toBe("show");
	});
});
