/**
 * 页面层级栈的 DOM 协调层。
 *
 * 把 `layer-stack.ts` 的纯栈状态接到浏览器 DOM 上，统一承担三件事：
 * 1. 背景 `inert` 隔离：始终只让最顶层模态弹层与其上方的浮层、悬浮提示、轻提示可交互；
 * 2. 兜底 `Escape` 分发：若按键没有在具体层元素内被消费，交给当前栈顶层并 `preventDefault()`；
 * 3. 模态弹层内的焦点采集、Tab 环绕与还原。
 */
import { type LayerEntry, pageLayerStack, shouldHandleLayerEscape } from "./layer-stack.ts";

/** 已挂载模态层根节点（`.modal-layer`） */
const modalElements = new Map<symbol, HTMLElement>();
/** 已挂载弹层内浮窗根节点（如 `.prov-levels-menu`） */
const popupElements = new Map<symbol, HTMLElement>();
/** 由本模块设为 `inert` 的 `body` 直接子元素，关闭时只还原自己动过的节点 */
const inertManaged = new Set<HTMLElement>();

let keydownAttached = false;

/** 浮层以外、即使开着模态也不应被 `inert` 锁死的全局反馈宿主。 */
function isAlwaysInteractiveHost(element: Element): boolean {
	return element.classList.contains("toast-host") || element.classList.contains("pop-tip");
}

/**
 * 为指定嵌套深度的模态弹层提供 `document.body` 下的有序挂载槽位。
 *
 * React 嵌套组件的子效应会先于父效应执行，若直接往 `document.body` 追加 Portal，内层弹层
 * 会排在外层前面而被遮住。按 `depth` 预先插好槽位后，各层只在自己的槽位里渲染，DOM 与视觉
 * 叠放顺序永远与逻辑嵌套一致。
 */
export function ensureModalSlot(depth: number): HTMLElement {
	const existing = document.body.querySelector<HTMLElement>(
		`:scope > .modal-slot[data-layer-depth="${depth}"]`,
	);
	if (existing !== null) {
		return existing;
	}
	const slot = document.createElement("div");
	slot.className = "modal-slot";
	slot.dataset.layerDepth = String(depth);

	const siblings = Array.from(document.body.querySelectorAll<HTMLElement>(":scope > .modal-slot"));
	const before = siblings.find((item) => Number(item.dataset.layerDepth) > depth);
	document.body.insertBefore(slot, before ?? null);
	return slot;
}

/** 根据当前栈顶模态重新同步 `document.body` 直接子元素的 `inert` 状态。 */
export function syncLayerInert(): void {
	if (typeof document === "undefined") {
		return;
	}
	const topModal = pageLayerStack.topModal();
	if (topModal === undefined) {
		for (const element of inertManaged) {
			element.inert = false;
			element.removeAttribute("inert");
		}
		inertManaged.clear();
		return;
	}

	const activeModalElement = modalElements.get(topModal.id);
	const activeSlot = activeModalElement?.closest(".modal-slot") ?? activeModalElement;
	const interactiveSet = new Set<Element>(popupElements.values());
	if (activeSlot !== undefined) {
		interactiveSet.add(activeSlot);
	}

	for (const child of Array.from(document.body.children)) {
		if (!(child instanceof HTMLElement)) {
			continue;
		}
		const keepInteractive = interactiveSet.has(child) || isAlwaysInteractiveHost(child);
		if (keepInteractive) {
			if (inertManaged.has(child)) {
				child.inert = false;
				child.removeAttribute("inert");
				inertManaged.delete(child);
			}
			continue;
		}
		if (!child.inert && !child.hasAttribute("inert")) {
			child.inert = true;
			child.setAttribute("inert", "");
			inertManaged.add(child);
		}
	}

	for (const element of Array.from(inertManaged)) {
		if (!element.isConnected) {
			inertManaged.delete(element);
		}
	}
}

function onDocumentKeyDown(event: KeyboardEvent): void {
	if (event.key !== "Escape") {
		return;
	}
	const top = pageLayerStack.top();
	if (top === undefined || !shouldHandleLayerEscape(pageLayerStack, top.id, event.defaultPrevented)) {
		return;
	}
	event.preventDefault();
	top.onClose();
}

function syncEscapeListener(): void {
	if (typeof document === "undefined") {
		return;
	}
	const hasLayers = pageLayerStack.list().length > 0;
	if (hasLayers && !keydownAttached) {
		document.addEventListener("keydown", onDocumentKeyDown);
		keydownAttached = true;
	} else if (!hasLayers && keydownAttached) {
		document.removeEventListener("keydown", onDocumentKeyDown);
		keydownAttached = false;
	}
}

/** 注册一层到页面层级栈并关联它的 DOM 节点，返回注销函数。 */
export function mountPageLayer(entry: LayerEntry, element: HTMLElement | null): () => void {
	const unregister = pageLayerStack.push(entry);
	if (element !== null) {
		if (entry.kind === "modal") {
			modalElements.set(entry.id, element);
		} else {
			popupElements.set(entry.id, element);
		}
	}
	syncLayerInert();
	syncEscapeListener();

	return () => {
		modalElements.delete(entry.id);
		popupElements.delete(entry.id);
		unregister();
		syncLayerInert();
		syncEscapeListener();
	};
}

const FOCUSABLE_SELECTOR = [
	"a[href]",
	"button:not([disabled])",
	"input:not([disabled])",
	"select:not([disabled])",
	"textarea:not([disabled])",
	"[tabindex]:not([tabindex='-1'])",
].join(", ");

/** 返回容器内当前可按 Tab 聚焦的可见元素。 */
export function focusableElementsIn(container: HTMLElement): HTMLElement[] {
	const result: HTMLElement[] = [];
	for (const node of container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)) {
		if (node.closest("[hidden], [inert], [aria-hidden='true']") !== null) {
			continue;
		}
		result.push(node);
	}
	return result;
}

/** 把初始焦点落进弹层：优先 `[data-autofocus]`，否则第一个可聚焦控件或弹层容器自身。 */
export function focusModalEntry(dialog: HTMLElement): void {
	const preferred = dialog.querySelector<HTMLElement>("[data-autofocus]");
	if (preferred !== null) {
		preferred.focus();
		return;
	}
	const first = focusableElementsIn(dialog)[0];
	(first ?? dialog).focus();
}

/** 在模态弹层内拦截并环绕 `Tab` 键，防止焦点溜出当前层。 */
export function trapModalTab(event: KeyboardEvent, dialog: HTMLElement): void {
	if (event.key !== "Tab") {
		return;
	}
	const focusables = focusableElementsIn(dialog);
	if (focusables.length === 0) {
		event.preventDefault();
		dialog.focus();
		return;
	}
	const first = focusables[0];
	const last = focusables[focusables.length - 1];
	if (first === undefined || last === undefined) {
		return;
	}
	const active = document.activeElement;
	if (event.shiftKey) {
		if (active === first || active === dialog || !(active instanceof Node && dialog.contains(active))) {
			event.preventDefault();
			last.focus();
		}
		return;
	}
	if (active === last || !(active instanceof Node && dialog.contains(active))) {
		event.preventDefault();
		first.focus();
	}
}
