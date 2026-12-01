/**
 * 按键的共用判定。
 */

import type { KeyboardEvent as ReactKeyboardEvent } from "react";

/**
 * 这一下按键是不是输入法组词过程里的。
 *
 * 用拼音、日文这类输入法时，Enter 用来选候选词，浏览器照常发 `keydown`：Chrome 会带
 * `isComposing`，少数老路径只给 `keyCode === 229`，两个都要看。组词期间把 Enter 当成提交，
 * 会把还没选完的半截文本发出去。
 */
export function isComposingKey(event: ReactKeyboardEvent | KeyboardEvent): boolean {
	const native = "nativeEvent" in event ? event.nativeEvent : event;
	return native.isComposing || native.keyCode === 229;
}

/**
 * 这一下按键是不是落在自己要吃键的地方。
 *
 * 输入框、可编辑区与终端自己消化按键。全局快捷键在这些地方抢键会吃掉对方的编辑操作——
 * macOS 的 `Ctrl + E` 是行尾、终端里是别的控制序列，抢走之后用户没法再用。
 *
 * 只按事件目标判断，不读 DOM 全局：测试与主进程里没有 `HTMLElement` 也照样能判。
 */
export function isTypingTarget(event: ReactKeyboardEvent | KeyboardEvent): boolean {
	const native = "nativeEvent" in event ? event.nativeEvent : event;
	const target = native.target as {
		tagName?: unknown;
		isContentEditable?: unknown;
		closest?: (selector: string) => unknown;
	} | null;
	if (target === null || typeof target !== "object") {
		return false;
	}
	const tag = typeof target.tagName === "string" ? target.tagName.toUpperCase() : "";
	if (tag === "INPUT" || tag === "TEXTAREA" || target.isContentEditable === true) {
		return true;
	}
	// 终端里没有输入框：按键都落在 xterm 自己的 div 上
	return typeof target.closest === "function" && target.closest(".xterm") !== null;
}
