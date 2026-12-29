/**
 * 窗口按钮。
 *
 * 系统标题栏已经去掉，但不再另做一条标题栏：三个按钮浮在窗口右上角，拖动区由页面顶部那条
 * 透明的 `.app-drag` 与侧栏头部承担。双击拖动区切换最大化由 Chromium 处理。浏览器里跑同一份
 * 界面时桥上没有这些方法，这组按钮不渲染。
 */
import { ICON_SIZE, IconButton, useI18n } from "@facet/ui";
import { useEffect, useState } from "react";

/** 三个窗口按钮共用的 20x20 实心路径字形，视觉线宽（1.5u）与顶栏图标完全一致。 */
function WindowControlGlyph({ kind }: { kind: "minimize" | "maximize" | "restore" | "close" }) {
	return (
		<svg
			className="window-btn-icon"
			width={ICON_SIZE.md}
			height={ICON_SIZE.md}
			viewBox="0 0 20 20"
			fill="currentColor"
			aria-hidden="true"
		>
			{kind === "minimize" ? (
				<path d="M5 10a.75.75 0 0 1 .75-.75h8.5a.75.75 0 0 1 0 1.5h-8.5A.75.75 0 0 1 5 10Z" />
			) : null}
			{kind === "maximize" ? (
				<path
					fillRule="evenodd"
					clipRule="evenodd"
					d="M6.5 4.75h7a1.75 1.75 0 0 1 1.75 1.75v7a1.75 1.75 0 0 1-1.75 1.75h-7A1.75 1.75 0 0 1 4.75 13.5v-7A1.75 1.75 0 0 1 6.5 4.75Zm0 1.5a.25.25 0 0 0-.25.25v7c0 .14.11.25.25.25h7a.25.25 0 0 0 .25-.25v-7a.25.25 0 0 0-.25-.25h-7Z"
				/>
			) : null}
			{kind === "restore" ? (
				<>
					<path d="M7.5 4.75h5.25A2.5 2.5 0 0 1 15.25 7.25v5.25a.75.75 0 0 1-1.5 0V7.25a1 1 0 0 0-1-1H7.5a.75.75 0 0 1 0-1.5Z" />
					<path
						fillRule="evenodd"
						clipRule="evenodd"
						d="M6.25 7.5h4.5a1.75 1.75 0 0 1 1.75 1.75v4.5a1.75 1.75 0 0 1-1.75 1.75h-4.5A1.75 1.75 0 0 1 4.5 13.75v-4.5A1.75 1.75 0 0 1 6.25 7.5Zm0 1.5a.25.25 0 0 0-.25.25v4.5c0 .14.11.25.25.25h4.5a.25.25 0 0 0 .25-.25v-4.5a.25.25 0 0 0-.25-.25h-4.5Z"
					/>
				</>
			) : null}
			{kind === "close" ? (
				<path d="M5.47 5.47a.75.75 0 0 1 1.06 0L10 8.94l3.47-3.47a.75.75 0 1 1 1.06 1.06L11.06 10l3.47 3.47a.75.75 0 1 1-1.06 1.06L10 11.06l-3.47 3.47a.75.75 0 0 1-1.06-1.06L8.94 10 5.47 6.53a.75.75 0 0 1 0-1.06Z" />
			) : null}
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
