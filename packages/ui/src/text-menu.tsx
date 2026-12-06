/**
 * 选中文字的右键菜单。
 *
 * 在文档上收一次未拦截的 `contextmenu`：有选区时贴光标弹出 `FloatingActionMenu`，
 * 「复制」把选中的原文交给调用方；给了 `onQuote` 且选区落在可引用区域内时多一项「引用」，
 * 从选区最近的 `[data-quote-source]` 与 `[data-quote-composer]` 提取来源元数据与目标输入区。
 *
 * 已经自带右键菜单的区域（侧栏、编辑器、Diff、终端）会先 `preventDefault()`，
 * 这里见到就退出，不会弹出第二份菜单。
 */
import { type ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { extractQuoteSourceFromElement, type QuoteTargetSelection } from "./chat/quote.ts";
import { type FloatingActionItem, FloatingActionMenu } from "./common/FloatingActionMenu.tsx";
import { useI18n } from "./i18n/I18nProvider.tsx";

/** 一段选区：要拿走的文字，以及提取到的引用来源。 */
interface PickedSelection {
	/** 选中的原文 */
	readonly text: string;
	/** 选区落在可引用容器内时的结构化来源信息 */
	readonly quote: Omit<QuoteTargetSelection, "text"> | undefined;
}

/** 弹出中的菜单状态。 */
interface OpenMenu {
	/** 光标横坐标 */
	readonly x: number;
	/** 光标纵坐标 */
	readonly y: number;
	/** 打开那一刻读取到的选区快照 */
	readonly picked: PickedSelection;
}

/**
 * 读出现在选中的文字与引用来源；没有有效选区时为空。
 *
 * 输入框与文本域的选区存在元素自己的 selectionStart 上，不在 `window.getSelection()` 里，
 * 要分开取；它们不属于可引用正文，不提取引用来源。
 */
function readSelection(target: EventTarget | null, quoteScope: string): PickedSelection | undefined {
	if (target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement) {
		const start = target.selectionStart;
		const end = target.selectionEnd;
		if (start === null || end === null || start === end) {
			return undefined;
		}
		return { text: target.value.slice(start, end), quote: undefined };
	}
	const selection = window.getSelection();
	if (selection === null || selection.isCollapsed) {
		return undefined;
	}
	const text = selection.toString();
	if (text.trim().length === 0) {
		return undefined;
	}
	const anchor = selection.anchorNode;
	const element = anchor instanceof Element ? anchor : (anchor?.parentElement ?? null);
	return {
		text,
		quote: extractQuoteSourceFromElement(element, quoteScope),
	};
}

/** `TextMenu` 组件参数。 */
export interface TextMenuProps {
	/** 点击「复制」时收到选中的文本 */
	onCopy: (text: string) => void;
	/** 点击「引用」时收到提取到的来源与目标输入区 */
	onQuote?: ((quote: QuoteTargetSelection) => void) | undefined;
	/** 可引用区域选择器，缺省 `[data-quote-source]` */
	quoteScope?: string | undefined;
}

/** 文档级选中文字右键菜单。 */
export function TextMenu({ onCopy, onQuote, quoteScope = "[data-quote-source]" }: TextMenuProps): ReactNode {
	const { t } = useI18n();
	const [menu, setMenu] = useState<OpenMenu | undefined>(undefined);

	useEffect(() => {
		const onContextMenu = (event: MouseEvent): void => {
			if (event.defaultPrevented) {
				return;
			}
			const picked = readSelection(event.target, quoteScope);
			if (picked === undefined) {
				setMenu(undefined);
				return;
			}
			event.preventDefault();
			setMenu({ x: event.clientX, y: event.clientY, picked });
		};
		document.addEventListener("contextmenu", onContextMenu);
		return () => document.removeEventListener("contextmenu", onContextMenu);
	}, [quoteScope]);

	const close = useCallback((): void => setMenu(undefined), []);

	const items = useMemo<FloatingActionItem[]>(() => {
		if (menu === undefined) {
			return [];
		}
		const { text, quote } = menu.picked;
		const list: FloatingActionItem[] = [
			{
				id: "copy",
				label: t("textMenu.copy"),
				onSelect: () => onCopy(text),
			},
		];
		if (onQuote !== undefined && quote !== undefined) {
			list.push({
				id: "quote",
				label: t("textMenu.quote"),
				onSelect: () => onQuote({ ...quote, text }),
			});
		}
		return list;
	}, [menu, onCopy, onQuote, t]);

	return (
		<FloatingActionMenu
			open={menu !== undefined}
			x={menu?.x ?? 0}
			y={menu?.y ?? 0}
			items={items}
			onClose={close}
		/>
	);
}
