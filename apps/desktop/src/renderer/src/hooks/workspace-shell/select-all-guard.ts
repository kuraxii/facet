/**
 * 全局全选快捷键（`Ctrl+A` / `⌘A`）的拦截判定。
 *
 * 界面正文、代码卡片与终端输出启用了 `user-select: text` 以便局部划选复制；焦点落在非编辑区时
 * 浏览器默认会把整页所有可选文字一起选中。把 `Mod+A` 限定在输入控件、富文本编辑器与终端内，
 * 避免误触全页选中。
 */

/** 不支持文本全选的 `<input>` 类型。 */
const NON_TEXT_INPUT_TYPES = new Set([
	"button",
	"checkbox",
	"color",
	"file",
	"hidden",
	"image",
	"radio",
	"range",
	"reset",
	"submit",
]);

/** 自行处理全选或承载原生输入行为的编辑区选择器。 */
const EDITABLE_CONTAINER_SELECTOR =
	'[contenteditable="true"], [contenteditable=""], [contenteditable="plaintext-only"], .cm-editor, .xterm';

/** 判断事件目标是否位于可编辑或自行接管全选的控件内。 */
export function isEditableTarget(target: EventTarget | null): boolean {
	if (target === null) {
		return false;
	}
	const element = target instanceof Element ? target : target instanceof Node ? target.parentElement : null;
	if (element === null) {
		return false;
	}
	if (element instanceof HTMLTextAreaElement) {
		return true;
	}
	if (element instanceof HTMLInputElement) {
		return !NON_TEXT_INPUT_TYPES.has(element.type.toLowerCase());
	}
	if (element instanceof HTMLElement && element.isContentEditable) {
		return true;
	}
	return element.closest(EDITABLE_CONTAINER_SELECTOR) !== null;
}

/** 判断一次按键是否应拦下浏览器默认的全页选中。 */
export function shouldPreventSelectAll(event: KeyboardEvent): boolean {
	if (event.defaultPrevented) {
		return false;
	}
	if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) {
		return false;
	}
	if (event.key.toLowerCase() !== "a") {
		return false;
	}
	return !isEditableTarget(event.target);
}
