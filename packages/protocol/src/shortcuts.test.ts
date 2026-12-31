/**
 * 全局快捷键纯函数的单元测试：归一化、匹配（含中文输入法物理键码）、录制提取、格式化与冲突检测。
 */
import { describe, expect, it } from "vitest";
import {
	bindingFromKeyboardEvent,
	DEFAULT_SHORTCUTS,
	findShortcutConflict,
	formatShortcutBinding,
	hasCustomShortcuts,
	matchesShortcut,
	matchShortcutAction,
	normalizeShortcutOverrides,
	resolveShortcuts,
	type ShortcutKeyEventLike,
} from "./shortcuts.ts";

function ev(
	key: string,
	opts: { code?: string; ctrl?: boolean; meta?: boolean; shift?: boolean; alt?: boolean } = {},
): ShortcutKeyEventLike {
	return {
		key,
		code: opts.code,
		ctrlKey: opts.ctrl === true,
		metaKey: opts.meta === true,
		shiftKey: opts.shift === true,
		altKey: opts.alt === true,
	};
}

describe("shortcuts", () => {
	it("按默认键位表匹配快捷键，且在中文输入法下用物理键码兜底", () => {
		expect(matchShortcutAction(ev("k", { ctrl: true }), DEFAULT_SHORTCUTS)).toBe("searchSessions");
		expect(matchShortcutAction(ev("·", { ctrl: true, code: "Backquote" }), DEFAULT_SHORTCUTS)).toBe(
			"toggleTerminal",
		);
		expect(
			matchShortcutAction(ev("Process", { ctrl: true, shift: true, code: "KeyE" }), DEFAULT_SHORTCUTS),
		).toBe("openFiles");
		const zoomIn = DEFAULT_SHORTCUTS.zoomIn[0];
		expect(zoomIn).toBeDefined();
		if (zoomIn !== undefined) {
			expect(matchesShortcut(ev("+", { ctrl: true }), zoomIn)).toBe(true);
		}
	});

	it("支持自定义多组绑定与显式禁用（空数组）", () => {
		const overrides = normalizeShortcutOverrides({
			toggleTerminal: [
				{ key: "j", code: "KeyJ", mod: true },
				{ key: "`", code: "Backquote", mod: true },
			],
			searchSessions: [],
			unknownAction: [{ key: "x", mod: true }],
		});
		const resolved = resolveShortcuts(overrides);
		expect(matchShortcutAction(ev("j", { ctrl: true }), resolved)).toBe("toggleTerminal");
		expect(matchShortcutAction(ev("`", { ctrl: true }), resolved)).toBe("toggleTerminal");
		expect(matchShortcutAction(ev("k", { ctrl: true }), resolved)).toBeUndefined();
		expect(hasCustomShortcuts(overrides)).toBe(true);
	});

	it("录制时拒绝单独修饰键与普通字母，接受带修饰键的组合或功能键", () => {
		expect(bindingFromKeyboardEvent(ev("Control", { ctrl: true }))).toBeUndefined();
		expect(bindingFromKeyboardEvent(ev("a"))).toBeUndefined();
		expect(bindingFromKeyboardEvent(ev("a", { shift: true }))).toBeUndefined();
		expect(bindingFromKeyboardEvent(ev("J", { ctrl: true, code: "KeyJ" }))).toEqual({
			key: "j",
			code: "KeyJ",
			mod: true,
		});
		expect(bindingFromKeyboardEvent(ev("Process", { ctrl: true, code: "Backquote" }))).toEqual({
			key: "`",
			code: "Backquote",
			mod: true,
		});
		expect(bindingFromKeyboardEvent(ev("F2", { code: "F2" }))).toEqual({ key: "F2", code: "F2" });
	});

	it("格式化展示与冲突检测准确", () => {
		expect(formatShortcutBinding({ key: "k", mod: true }, false)).toBe("Ctrl + K");
		expect(formatShortcutBinding({ key: "k", mod: true, shift: true }, true)).toBe("⌘⇧K");
		expect(findShortcutConflict(DEFAULT_SHORTCUTS, "newSession", { key: "k", mod: true })).toBe(
			"searchSessions",
		);
		expect(
			findShortcutConflict(DEFAULT_SHORTCUTS, "searchSessions", { key: "k", mod: true }),
		).toBeUndefined();
	});
});
