/**
 * 窗口按钮。
 *
 * 系统标题栏已经去掉，但不再另做一条标题栏：三个按钮浮在窗口右上角，拖动区由页面顶部那条
 * 透明的 `.app-drag` 与侧栏头部承担。双击拖动区切换最大化由 Chromium 处理。浏览器里跑同一份
 * 界面时桥上没有这些方法，这组按钮不渲染。
 */
import { ICON_SIZE, IconButton, useI18n } from "@facet/ui";
import { useEffect, useState } from "react";

/** 三个窗口按钮共用的统一字形，视觉包围盒都对齐到同一方块，避免 lucide 图标粗细/大小不一。 */
function WindowControlGlyph({ kind }: { kind: "minimize" | "maximize" | "restore" | "close" }) {
	return (
		<svg
			className="window-btn-icon"
			width={ICON_SIZE.sm}
			height={ICON_SIZE.sm}
			viewBox="0 0 14 14"
			aria-hidden="true"
		>
			{kind === "minimize" ? <path d="M3 7h8" /> : null}
			{kind === "maximize" ? <rect x="2.5" y="2.5" width="9" height="9" rx="1" /> : null}
			{kind === "restore" ? (
				<>
					<path d="M4.5 2.5h5a2 2 0 0 1 2 2v5" />
					<rect x="2.5" y="4.5" width="7" height="7" rx="1" />
				</>
			) : null}
			{kind === "close" ? <path d="m3 3 8 8M11 3l-8 8" /> : null}
		</svg>
	);
}

/** 标题栏需要的窗口动作，缺任一项就不渲染。 */
export interface WindowControls {
	minimize: () => void;
	toggleMaximize: () => void;
	close: () => void;
	onWindowState: (listener: (maximized: boolean) => void) => () => void;
}

/** 从宿主桥上取窗口动作；浏览器端没有，返回空。 */
export function readWindowControls(bridge: {
	minimize?: () => void;
	toggleMaximize?: () => void;
	close?: () => void;
	onWindowState?: (listener: (maximized: boolean) => void) => () => void;
}): WindowControls | undefined {
	const { minimize, toggleMaximize, close, onWindowState } = bridge;
	if (
		minimize === undefined ||
		toggleMaximize === undefined ||
		close === undefined ||
		onWindowState === undefined
	) {
		return undefined;
	}
	return { minimize, toggleMaximize, close, onWindowState };
}

export function WindowControls({ controls }: { controls: WindowControls }) {
	const { t } = useI18n();
	const [isMaximized, setIsMaximized] = useState(false);

	useEffect(() => controls.onWindowState(setIsMaximized), [controls]);

	return (
		<header className="window-controls">
			<div className="window-controls-group">
				<IconButton
					variant="ghost"
					size="xs"
					radius="pill"
					className="window-btn"
					aria-label={t("window.minimize")}
					onClick={() => controls.minimize()}
				>
					<WindowControlGlyph kind="minimize" />
				</IconButton>
				<IconButton
					variant="ghost"
					size="xs"
					radius="pill"
					className="window-btn"
					aria-label={isMaximized ? t("window.restore") : t("window.maximize")}
					onClick={() => controls.toggleMaximize()}
				>
					<WindowControlGlyph kind={isMaximized ? "restore" : "maximize"} />
				</IconButton>
				<IconButton
					variant="ghost"
					size="xs"
					radius="pill"
					className="window-btn is-close"
					aria-label={t("window.close")}
					onClick={() => controls.close()}
				>
					<WindowControlGlyph kind="close" />
				</IconButton>
			</div>
		</header>
	);
}
