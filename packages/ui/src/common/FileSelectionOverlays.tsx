/**
 * 文件与补丁选区的公共动作协调器（动作条 + 右键菜单 + 行内评论浮层）。
 *
 * 供 `GitPatch` 与 `CodeSurface` 复用：把「选中即出现 Comment/Quote 动作条、右键弹出
 * Copy/Quote/Comment 菜单、点击后打开评论输入框并产成 `FileCommentRef`」收成一份状态流。
 */
import type { FileCommentRef } from "@facet/protocol";
import { type ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import type { QuoteSelectionInput } from "../chat/quote.ts";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { FileCommentPopover, type FileCommentTarget } from "./FileCommentPopover.tsx";
import { type FloatingActionItem, FloatingActionMenu } from "./FloatingActionMenu.tsx";
import type { FloatingPoint } from "./floating-position.ts";
import { SelectionActionPill, type SelectionActionPillItem } from "./SelectionActionPill.tsx";

/** 代码编辑器或补丁视图当前处于活跃状态的选区描述。 */
export interface FileSelectionSpan {
	/** 选中的文本内容 */
	readonly text: string;
	/** 起始行号（1-based，可选） */
	readonly start?: number | undefined;
	/** 结束行号（1-based，可选） */
	readonly end?: number | undefined;
	/** 选区动作条的参考坐标（视口坐标） */
	readonly anchor: FloatingPoint;
}

/** 构造文件右键菜单时的目标行/选区上下文。 */
export interface FileMenuContext {
	/** 选中的文本；若仅为无选区右键某行则为空串 */
	readonly text: string;
	/** 起始行号（1-based，可选） */
	readonly start?: number | undefined;
	/** 结束行号（1-based，可选） */
	readonly end?: number | undefined;
}

/** `FileSelectionOverlays` 的参数。 */
export interface FileSelectionOverlaysProps {
	/** 当前文件相对或绝对路径；缺省时不产生文件引用/评论 */
	readonly path?: string | undefined;
	/** 当前活跃选区；为 `undefined` 时收起动作条 */
	readonly selection: FileSelectionSpan | undefined;
	/** 复制选中文本回调 */
	readonly onCopy?: ((text: string) => void) | undefined;
	/** 引用选中内容为结构化 `QuoteRef` 回调 */
	readonly onQuoteFile?: ((quote: QuoteSelectionInput) => void) | undefined;
	/** 提交结构化行内评论 `FileCommentRef` 回调 */
	readonly onAddFileComment?: ((ref: FileCommentRef) => void) | undefined;
	/** 对外暴露控制与渲染状态的子渲染或结合组件 */
	readonly children?: ((api: FileSelectionOverlayController) => ReactNode) | undefined;
}

/** `FileSelectionOverlays` 暴露给宿主容器的控制句柄。 */
export interface FileSelectionOverlayController {
	/** 尝试在 `(x, y)` 打开右键菜单；没有任何可用条目时返回 `false` */
	readonly openContextMenu: (x: number, y: number, context: FileMenuContext) => boolean;
}

interface MenuState {
	readonly x: number;
	readonly y: number;
	readonly context: FileMenuContext;
}

function fileBasename(path: string): string {
	const cut = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
	return cut < 0 ? path : path.slice(cut + 1);
}

/**
 * 为文件视图 / 补丁视图提供统一的选区动作条、右键菜单与行内评论浮层。
 */
export function FileSelectionOverlays({
	path,
	selection,
	onCopy,
	onQuoteFile,
	onAddFileComment,
	children,
}: FileSelectionOverlaysProps): ReactNode {
	const { t } = useI18n();
	const [menu, setMenu] = useState<MenuState | undefined>(undefined);
	const [commentTarget, setCommentTarget] = useState<FileCommentTarget | undefined>(undefined);
	const [dismissedSelection, setDismissedSelection] = useState<FileSelectionSpan | undefined>(undefined);

	// 选区对象变化时自动恢复动作条可见性
	useEffect(() => {
		if (selection === undefined) {
			setDismissedSelection(undefined);
		}
	}, [selection]);

	const openCommentFor = useCallback(
		(x: number, y: number, start?: number, end?: number): void => {
			if (path === undefined || onAddFileComment === undefined) {
				return;
			}
			setCommentTarget({ path, start, end, x, y });
		},
		[onAddFileComment, path],
	);

	const emitQuote = useCallback(
		(text: string): void => {
			if (path === undefined || onQuoteFile === undefined || text.trim().length === 0) {
				return;
			}
			const base = fileBasename(path);
			onQuoteFile({
				text,
				source: "file",
				ref: path,
				label: base.length > 0 ? base : path,
			});
		},
		[onQuoteFile, path],
	);

	const openContextMenu = useCallback(
		(x: number, y: number, context: FileMenuContext): boolean => {
			const canCopy = onCopy !== undefined && context.text.length > 0;
			const canQuote = path !== undefined && onQuoteFile !== undefined && context.text.trim().length > 0;
			const canComment = path !== undefined && onAddFileComment !== undefined && context.start !== undefined;
			if (!canCopy && !canQuote && !canComment) {
				return false;
			}
			setMenu({ x, y, context });
			return true;
		},
		[onAddFileComment, onCopy, onQuoteFile, path],
	);

	const menuItems = useMemo<FloatingActionItem[]>(() => {
		if (menu === undefined) {
			return [];
		}
		const { text, start, end } = menu.context;
		const list: FloatingActionItem[] = [];
		if (onCopy !== undefined && text.length > 0) {
			list.push({
				id: "copy",
				label: t("textMenu.copy"),
				onSelect: () => onCopy(text),
			});
		}
		if (path !== undefined && onQuoteFile !== undefined && text.trim().length > 0) {
			list.push({
				id: "quote",
				label: t("textMenu.quote"),
				onSelect: () => emitQuote(text),
			});
		}
		if (path !== undefined && onAddFileComment !== undefined && start !== undefined) {
			list.push({
				id: "comment",
				label: t("textMenu.comment"),
				onSelect: () => openCommentFor(menu.x, menu.y, start, end),
			});
		}
		return list;
	}, [emitQuote, menu, onAddFileComment, onCopy, onQuoteFile, openCommentFor, path, t]);

	const pillItems = useMemo<SelectionActionPillItem[]>(() => {
		if (selection === undefined || path === undefined) {
			return [];
		}
		const list: SelectionActionPillItem[] = [];
		if (onAddFileComment !== undefined && selection.start !== undefined) {
			list.push({
				id: "comment",
				label: t("textMenu.comment"),
				onSelect: () => {
					setDismissedSelection(selection);
					openCommentFor(selection.anchor.x, selection.anchor.y, selection.start, selection.end);
				},
			});
		}
		if (onQuoteFile !== undefined && selection.text.trim().length > 0) {
			list.push({
				id: "quote",
				label: t("textMenu.quote"),
				onSelect: () => {
					setDismissedSelection(selection);
					emitQuote(selection.text);
				},
			});
		}
		return list;
	}, [emitQuote, onAddFileComment, onQuoteFile, openCommentFor, path, selection, t]);

	const controller = useMemo<FileSelectionOverlayController>(() => ({ openContextMenu }), [openContextMenu]);

	const showPill =
		selection !== undefined &&
		dismissedSelection !== selection &&
		menu === undefined &&
		commentTarget === undefined &&
		pillItems.length > 0;

	return (
		<>
			{children?.(controller)}
			<SelectionActionPill anchor={showPill ? selection.anchor : undefined} items={pillItems} />
			<FloatingActionMenu
				open={menu !== undefined}
				x={menu?.x ?? 0}
				y={menu?.y ?? 0}
				items={menuItems}
				onClose={() => setMenu(undefined)}
			/>
			<FileCommentPopover
				target={commentTarget}
				onSubmit={(ref) => onAddFileComment?.(ref)}
				onClose={() => setCommentTarget(undefined)}
			/>
		</>
	);
}
