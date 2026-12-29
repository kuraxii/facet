/**
 * 顶部两端的开关。
 *
 * 左右两枚开关各自固定锚在顶带左上角与窗口按钮簇左侧：无论对应侧栏展开、收起、
 * 拖拽调宽还是右栏宽展开，都保持坐标不变、共用同一个外框并仅对内部竖线做平滑形变，
 * 支持原地连续点击。它们各自标 `no-drag`，中间空白可拖动窗口。
 */
import type { ReactNode } from "react";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import { ChromeIconButton } from "./chrome-icon-button.tsx";

/**
 * 侧栏开合线框图标：`panel-left / panel-right`（展开）与 `square-padding-left /
/**
 * 顶栏侧栏开关共用字形：20x20 宽屏圆角矩形（`17×13.5` 居中，占比饱满），
 * 外框为实心环（`evenodd`），内部竖线为独立圆角矩形，由 CSS 纯 GPU `transform` 平移与收短。
 */
export function PanelEdgeGlyph({ side, isOpen }: { side: "left" | "right"; isOpen: boolean }): ReactNode {
	const x = side === "left" ? 6.25 : 12.25;
	return (
		<svg
			className="ui-icon panel-toggle-icon"
			width={ICON_SIZE.lg}
			height={ICON_SIZE.lg}
			viewBox="0 0 20 20"
			fill="currentColor"
			data-side={side}
			data-open={isOpen}
			aria-hidden="true"
		>
			<path
				fillRule="evenodd"
				clipRule="evenodd"
				d="M4.5 3.25h11a3 3 0 0 1 3 3v7.5a3 3 0 0 1-3 3h-11a3 3 0 0 1-3-3v-7.5a3 3 0 0 1 3-3Zm0 1.5a1.5 1.5 0 0 0-1.5 1.5v7.5a1.5 1.5 0 0 0 1.5 1.5h11a1.5 1.5 0 0 0 1.5-1.5v-7.5a1.5 1.5 0 0 0-1.5-1.5h-11Z"
			/>
			<rect className="panel-toggle-bar" x={x} y="4.25" width="1.5" height="11.5" rx="0.75" />
		</svg>
	);
}

/** 左栏开关：固定锚在顶带左上角，随开合态在 `panel-left` 与 `square-padding-left` 间平滑过渡。 */
export function SidebarToggle({ isOpen, onToggle }: { isOpen: boolean; onToggle: () => void }) {
	const { t } = useI18n();
	const label = isOpen ? t("panel.collapseSidebar") : t("panel.expandSidebar");
	return (
		<ChromeIconButton className="is-sidebar" aria-label={label} aria-expanded={isOpen} onClick={onToggle}>
			<PanelEdgeGlyph side="left" isOpen={isOpen} />
		</ChromeIconButton>
	);
}

/** 右栏开关：固定锚在窗口按钮簇左侧，随开合态在 `panel-right` 与 `square-padding-right` 间平滑过渡。 */
export function PanelToggle({ isOpen, onToggle }: { isOpen: boolean; onToggle: () => void }): ReactNode {
	const { t } = useI18n();
	const label = isOpen ? t("panel.collapsePanel") : t("panel.expandPanel");
	return (
		<ChromeIconButton className="is-panel" aria-label={label} aria-expanded={isOpen} onClick={onToggle}>
			<PanelEdgeGlyph side="right" isOpen={isOpen} />
		</ChromeIconButton>
	);
}
