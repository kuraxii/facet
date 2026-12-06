/**
 * 选区悬浮动作条、贴光标右键菜单与文件行内评论浮层的子包出口。
 *
 * 单独挂在 `@facet/ui/selection` 上供 `@facet/ui-editor` 与 `@facet/ui-terminal` 使用，
 * 避免轻量功能子包沿主入口拉入 CSS Modules 与会话流运行期依赖。
 */
export type { QuoteSelectionInput } from "../chat/quote.ts";
export type { FileCommentPopoverProps, FileCommentTarget } from "./FileCommentPopover.tsx";
export { FileCommentPopover } from "./FileCommentPopover.tsx";
export type {
	FileMenuContext,
	FileSelectionOverlayController,
	FileSelectionOverlaysProps,
	FileSelectionSpan,
} from "./FileSelectionOverlays.tsx";
export { FileSelectionOverlays } from "./FileSelectionOverlays.tsx";
export type { FloatingActionItem, FloatingActionMenuProps } from "./FloatingActionMenu.tsx";
export { FloatingActionMenu } from "./FloatingActionMenu.tsx";
export type { FloatingPoint, PlacedPosition } from "./floating-position.ts";
export { useElementContextMenu } from "./floating-position.ts";
export type { SelectionActionPillItem, SelectionActionPillProps } from "./SelectionActionPill.tsx";
export { SelectionActionPill } from "./SelectionActionPill.tsx";
