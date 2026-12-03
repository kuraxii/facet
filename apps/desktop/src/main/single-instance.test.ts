/**
 * 主进程单实例锁与已有窗口唤醒的单测。
 */
import { describe, expect, it, vi } from "vitest";
import {
	acquireSingleInstance,
	focusWindow,
	type SingleInstanceApp,
	type WindowLike,
} from "./single-instance.ts";

/** 构造一个可观测动作顺序的假窗口。 */
function fakeWindow(options: { destroyed?: boolean; minimized?: boolean } = {}): WindowLike & {
	readonly calls: string[];
} {
	const calls: string[] = [];
	return {
		calls,
		isDestroyed: () => options.destroyed === true,
		isMinimized: () => options.minimized === true,
		restore: () => {
			calls.push("restore");
		},
		show: () => {
			calls.push("show");
		},
		focus: () => {
			calls.push("focus");
		},
	};
}

/** 构造一个可模拟拿锁成功/失败的假 `app`。 */
function fakeApp(lockGranted: boolean): SingleInstanceApp & {
	readonly emitSecondInstance: () => void;
	readonly exitCalls: number[];
	readonly registeredListeners: number;
} {
	const listeners: Array<() => void> = [];
	const exitCalls: number[] = [];
	return {
		requestSingleInstanceLock: () => lockGranted,
		on: (_event, listener) => {
			listeners.push(listener);
		},
		exit: (code) => {
			exitCalls.push(code);
		},
		emitSecondInstance: () => {
			for (const listener of listeners) {
				listener();
			}
		},
		get exitCalls() {
			return exitCalls;
		},
		get registeredListeners() {
			return listeners.length;
		},
	};
}

describe("单实例锁与窗口唤醒", () => {
	it("拿到锁时注册 second-instance 并返回 true", () => {
		const app = fakeApp(true);
		const onSecondInstance = vi.fn();

		expect(acquireSingleInstance({ app, onSecondInstance })).toBe(true);
		expect(app.exitCalls).toEqual([]);
		expect(app.registeredListeners).toBe(1);

		app.emitSecondInstance();
		expect(onSecondInstance).toHaveBeenCalledTimes(1);
	});

	it("拿锁失败时不注册监听器、直接退出并返回 false", () => {
		const app = fakeApp(false);
		const onSecondInstance = vi.fn();

		expect(acquireSingleInstance({ app, onSecondInstance })).toBe(false);
		expect(app.exitCalls).toEqual([0]);
		expect(app.registeredListeners).toBe(0);
	});

	it("唤醒最小化窗口时先 restore 再 show 与 focus", () => {
		const win = fakeWindow({ minimized: true });
		expect(focusWindow(win)).toBe(true);
		expect(win.calls).toEqual(["restore", "show", "focus"]);
	});

	it("唤醒普通窗口时不调用 restore，直接 show 与 focus", () => {
		const win = fakeWindow({ minimized: false });
		expect(focusWindow(win)).toBe(true);
		expect(win.calls).toEqual(["show", "focus"]);
	});

	it("窗口缺失或已销毁时返回 false 且不执行显示动作", () => {
		const destroyed = fakeWindow({ destroyed: true, minimized: true });
		expect(focusWindow(undefined)).toBe(false);
		expect(focusWindow(destroyed)).toBe(false);
		expect(destroyed.calls).toEqual([]);
	});
});
