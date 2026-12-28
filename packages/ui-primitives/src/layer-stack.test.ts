import { describe, expect, it, vi } from "vitest";
import { canCloseOnScrim, createLayerStack, shouldHandleLayerEscape } from "./layer-stack.ts";

describe("页面层级栈", () => {
	it("按打开顺序入栈出栈，top 与 topModal 分别指向栈顶层与最上层模态", () => {
		const stack = createLayerStack();
		const settings = Symbol("settings");
		const provider = Symbol("provider");
		const menu = Symbol("menu");

		const popSettings = stack.push({ id: settings, kind: "modal", onClose: () => {} });
		expect(stack.top()?.id).toBe(settings);
		expect(stack.topModal()?.id).toBe(settings);
		expect(stack.hasModal()).toBe(true);

		const popProvider = stack.push({ id: provider, kind: "modal", onClose: () => {} });
		expect(stack.top()?.id).toBe(provider);
		expect(stack.topModal()?.id).toBe(provider);

		const popMenu = stack.push({ id: menu, kind: "popup", onClose: () => {} });
		expect(stack.top()?.id).toBe(menu);
		expect(stack.topModal()?.id).toBe(provider);

		popMenu();
		expect(stack.top()?.id).toBe(provider);
		expect(stack.topModal()?.id).toBe(provider);

		popProvider();
		expect(stack.top()?.id).toBe(settings);
		expect(stack.topModal()?.id).toBe(settings);

		popSettings();
		expect(stack.top()).toBeUndefined();
		expect(stack.topModal()).toBeUndefined();
		expect(stack.hasModal()).toBe(false);
	});

	it("上方有悬浮菜单或内层弹窗时，下层模态不可直接被点遮罩或 Escape 关掉", () => {
		const stack = createLayerStack();
		const modal = Symbol("modal");
		const popup = Symbol("popup");

		stack.push({ id: modal, kind: "modal", onClose: () => {} });
		expect(canCloseOnScrim(stack, modal)).toBe(true);
		expect(shouldHandleLayerEscape(stack, modal, false)).toBe(true);

		const popPopup = stack.push({ id: popup, kind: "popup", onClose: () => {} });
		expect(canCloseOnScrim(stack, modal)).toBe(false);
		expect(shouldHandleLayerEscape(stack, modal, false)).toBe(false);
		expect(shouldHandleLayerEscape(stack, popup, false)).toBe(true);
		expect(shouldHandleLayerEscape(stack, popup, true)).toBe(false);

		popPopup();
		expect(canCloseOnScrim(stack, modal)).toBe(true);
		expect(shouldHandleLayerEscape(stack, modal, false)).toBe(true);
	});

	it("订阅者只在栈实际变化时收到通知", () => {
		const stack = createLayerStack();
		const listener = vi.fn();
		const unsubscribe = stack.subscribe(listener);

		const id = Symbol("modal");
		const pop = stack.push({ id, kind: "modal", onClose: () => {} });
		expect(listener).toHaveBeenCalledTimes(1);

		// 重复移除不存在的标识不触发多余通知
		stack.remove(Symbol("other"));
		expect(listener).toHaveBeenCalledTimes(1);

		pop();
		expect(listener).toHaveBeenCalledTimes(2);

		unsubscribe();
		stack.push({ id, kind: "modal", onClose: () => {} });
		expect(listener).toHaveBeenCalledTimes(2);
	});

	it("子模态比父模态先注册时，仍按深度保持内层在栈顶", () => {
		const stack = createLayerStack();
		const outer = Symbol("outer");
		const inner = Symbol("inner");
		const popup = Symbol("popup");

		stack.push({ id: inner, kind: "modal", depth: 1, onClose: () => {} });
		stack.push({ id: outer, kind: "modal", depth: 0, onClose: () => {} });
		stack.push({ id: popup, kind: "popup", depth: 2, onClose: () => {} });

		expect(stack.list().map((item) => item.id)).toEqual([outer, inner, popup]);
		expect(stack.topModal()?.id).toBe(inner);
		expect(stack.top()?.id).toBe(popup);
	});
});
