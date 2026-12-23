/**
 * xterm 视图。
 *
 * 一个组件对应一个终端：挂载时取回滚写进去，之后主机推来的输出直接写；键盘输入按字符流
 * 送回主机；优先接入 WebGL 渲染器避免 DOM 渲染器靠 `letter-spacing` 凑网格时在换字/粗体下
 * 产生叠字，WebGL 不可用或上下文丢失时退回 DOM 渲染器。
 *
 * 容器尺寸变化时立即重算行列，并通过 `TerminalResizeGuard` 过滤服务端回推的自身过期尺寸，
 * 避免拖拽或布局动画期间早先发出的旧尺寸回声把提示符刷乱。
 */

import type { TerminalClient } from "@facet/client-core";
import { useI18n } from "@facet/ui/i18n";
import {
	type FloatingActionItem,
	FloatingActionMenu,
	type QuoteSelectionInput,
	useElementContextMenu,
} from "@facet/ui/selection";
import { FitAddon } from "@xterm/addon-fit";
import { WebglAddon } from "@xterm/addon-webgl";
import { type ITheme, Terminal } from "@xterm/xterm";
import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import {
	areTerminalFontsLoaded,
	ensureCanvasFontLeadingSpaceCompat,
	preloadTerminalFonts,
	TERMINAL_FONT_WEIGHT,
	TERMINAL_FONT_WEIGHT_BOLD,
} from "./canvas-font-compat.ts";
import type { TerminalAnsiPalette } from "./terminal-palette.ts";
import { type ContainerPixelSize, classifyContainerResize, TerminalResizeGuard } from "./terminal-resize.ts";
import "@xterm/xterm/css/xterm.css";

/** 通知同页面其余可见终端重建各自 WebGL 模型，避免共享图集被清空后残留过期纹理坐标。 */
const sharedAtlasRebuildListeners = new Set<() => void>();

function notifyOtherTerminalsAtlasReset(self: () => void): void {
	for (const listener of sharedAtlasRebuildListeners) {
		if (listener !== self) {
			listener();
		}
	}
}

/**
 * 构造 xterm 6 主题配置：画布铺不透明底色，避免透明图集把浅色底上的字形边缘稀释；
 * ANSI 16 色按明暗基底切换；overviewRuler 描边设为透明避免右缘出现常驻白线。
 */
export function buildXtermTheme(appearance: TerminalAppearance): ITheme {
	return {
		background: appearance.background,
		foreground: appearance.foreground,
		...appearance.ansi,
		cursor: appearance.cursor,
		cursorAccent: appearance.cursorAccent,
		selectionBackground: appearance.selection,
		// overviewRuler 启用宽度后默认用 #ffffff 画 1px 左边线，显式置透明避免右缘出现常驻白线
		overviewRulerBorder: "rgba(0,0,0,0)",
		// xterm 把滑块色写进自己注入的样式表，因此这里只接受解析得出的具体颜色
		scrollbarSliderBackground: appearance.scrollbarThumb,
		scrollbarSliderHoverBackground: appearance.scrollbarThumbHover,
		scrollbarSliderActiveBackground: appearance.scrollbarThumbHover,
	};
}

/** 终端外观。跟着界面配色与设置走。 */
/** 终端分屏方向：horizontal 左右并排，vertical 上下排列。 */
export type TerminalSplitDirection = "horizontal" | "vertical";

export interface TerminalAppearance {
	/** 字体族 */
	fontFamily: string;
	/** 字号 */
	fontSize: number;
	/** 行高倍数 */
	lineHeight: number;
	/** 光标形状，缺省为方块 */
	cursorStyle?: "block" | "underline" | "bar";
	/** 光标是否闪烁 */
	cursorBlink: boolean;
	/** 回滚行数 */
	scrollback: number;
	/** 终端画布的不透明底色 */
	background: string;
	/** 16 色 ANSI 调色板，取自当前主题的 `--term-ansi-*` 变量 */
	ansi: TerminalAnsiPalette;
	/** 前景色 */
	foreground: string;
	/** 光标色 */
	cursor: string;
	/** 光标内部字符的前景色 */
	cursorAccent?: string;
	/** 选区底色 */
	selection: string;
	/** 滚动条占的宽度，像素 */
	scrollbarWidth: number;
	/** 滚动条滑块的颜色 */
	scrollbarThumb: string;
	/** 指针落在滚动条或拖动时的颜色 */
	scrollbarThumbHover: string;
}

export interface TerminalViewProps {
	/** 终端标识 */
	terminalId: string;
	/** 终端客户端 */
	client: TerminalClient;
	/** 外观 */
	appearance: TerminalAppearance;
	/** 进程结束后要不要留在面板里；由宿主决定收起还是提示 */
	onExit?: (code: number) => void;
	/** 终端被别的端关掉 */
	onClosed?: () => void;
	/** 右键复制终端选区文本 */
	onCopy?: ((text: string) => void) | undefined;
	/** 右键把终端选区转为结构化引文 */
	onQuote?: ((quote: QuoteSelectionInput) => void) | undefined;
	/** 右键菜单：在该终端旁分屏 */
	onSplit?: ((direction: TerminalSplitDirection) => void) | undefined;
	/** 右键菜单：关闭这个终端 */
	onCloseTerminal?: (() => void) | undefined;
	/** 终端获得指针或键盘焦点时通知上层切换当前终端 */
	onActivate?: (() => void) | undefined;
	/** 上层拿这个 ref 把焦点要回去：点已经选中的标签时用 */
	ref?: React.Ref<TerminalViewHandle>;
}

/** 上层能对终端做的事。 */
export interface TerminalViewHandle {
	/** 把焦点交给终端，让键盘输入直接落到 shell 上 */
	focus(): void;
}

export function TerminalView({
	terminalId,
	client,
	appearance,
	onExit,
	onClosed,
	onCopy,
	onQuote,
	onSplit,
	onCloseTerminal,
	onActivate,
	ref,
}: TerminalViewProps): React.JSX.Element {
	const { t } = useI18n();
	const containerRef = useRef<HTMLDivElement | null>(null);
	const termRef = useRef<Terminal | null>(null);
	const fitRef = useRef<FitAddon | null>(null);
	const webglRef = useRef<WebglAddon | null>(null);
	const resizeGuardRef = useRef<TerminalResizeGuard>(new TerminalResizeGuard());
	const appearanceRef = useRef(appearance);
	const [contextMenu, setContextMenu] = useState<
		{ readonly x: number; readonly y: number; readonly text: string } | undefined
	>(undefined);
	const syncDisplayRef = useRef<
		((options?: { clearAtlas?: boolean; notifyServer?: boolean }) => void) | null
	>(null);
	const refreshFontsRef = useRef<((force?: boolean) => void) | null>(null);
	const callbacksRef = useRef({ onExit, onClosed });
	callbacksRef.current = { onExit, onClosed };

	useImperativeHandle(
		ref,
		() => ({
			focus: () => {
				termRef.current?.focus();
			},
		}),
		[],
	);

	// 实例只在换终端时重建：字体与配色改了就地更新，不动已有内容
	// biome-ignore lint/correctness/useExhaustiveDependencies: 外观走单独的 effect，重建实例会丢掉回滚
	useEffect(() => {
		const container = containerRef.current;
		if (container === null) {
			return;
		}
		const resizeGuard = new TerminalResizeGuard();
		resizeGuardRef.current = resizeGuard;
		ensureCanvasFontLeadingSpaceCompat();

		const terminal = new Terminal({
			fontFamily: appearance.fontFamily,
			fontSize: appearance.fontSize,
			fontWeight: TERMINAL_FONT_WEIGHT,
			fontWeightBold: TERMINAL_FONT_WEIGHT_BOLD,
			lineHeight: appearance.lineHeight,
			cursorStyle: appearance.cursorStyle ?? "block",
			cursorBlink: appearance.cursorBlink,
			scrollback: appearance.scrollback,
			// 图集按不透明底色绘制，字形边缘保留原有笔画厚度；浅色底上透明图集会让笔画显细
			allowTransparency: false,
			// 前景与底色对比不足时由 xterm 提亮或压暗字色，浅色底上的淡色 ANSI 字因此保持清晰
			minimumContrastRatio: 4.5,
			/*
			 * xterm 自己画滚动条（`.xterm-scrollable-element` 里的 `.slider`），宽度取自
			 * `overviewRuler.width`，缺省 14px——比界面那套 8px 宽，所以这里按界面的宽度给，
			 * 颜色也换成界面用的两个变量，两处观感才一致。原生 `::-webkit-scrollbar` 对它无效。
			 */
			overviewRuler: { width: appearance.scrollbarWidth },
			theme: buildXtermTheme(appearance),
			allowProposedApi: true,
			convertEol: false,
		});
		const fit = new FitAddon();
		terminal.loadAddon(fit);
		terminal.open(container);

		termRef.current = terminal;
		fitRef.current = fit;

		let disposed = false;
		let attachedDone = false;
		let webgl: WebglAddon | null = null;
		let webglDisabled = false;
		let pendingFontRefresh = false;

		const isContainerVisible = (): boolean => container.clientWidth > 0 && container.clientHeight > 0;

		const detachWebgl = (): void => {
			if (webgl === null) {
				return;
			}
			const current = webgl;
			webgl = null;
			if (webglRef.current === current) {
				webglRef.current = null;
			}
			try {
				current.dispose();
			} catch {
				// 渲染器已随终端销毁时忽略清理异常
			}
		};

		// WebGL 渲染器仅在容器可见时挂载，隐藏切走时释放以免积攒空转上下文或读取失效共享图集
		const attachWebgl = (): void => {
			if (disposed || webglDisabled || webgl !== null || !isContainerVisible()) {
				return;
			}
			try {
				const addon = new WebglAddon();
				addon.onContextLoss(() => {
					if (webgl === addon) {
						webglDisabled = true;
						detachWebgl();
					}
				});
				terminal.loadAddon(addon);
				webgl = addon;
				webglRef.current = addon;
			} catch {
				// 无 WebGL 环境或测试环境下静默退回 DOM 渲染器
				webglDisabled = true;
				webgl = null;
				webglRef.current = null;
			}
		};

		const rebuildWebglModel = (): void => {
			if (disposed || !isContainerVisible() || webgl === null) {
				return;
			}
			detachWebgl();
			attachWebgl();
		};
		sharedAtlasRebuildListeners.add(rebuildWebglModel);

		const fitAndSync = (notifyServer: boolean, clearAtlas = false): void => {
			if (disposed || !isContainerVisible()) {
				return;
			}
			attachWebgl();
			if (clearAtlas) {
				terminal.clearTextureAtlas();
				notifyOtherTerminalsAtlasReset(rebuildWebglModel);
			}
			try {
				fit.fit();
			} catch {
				return;
			}
			if (notifyServer && resizeGuard.shouldSendResize(terminal.cols, terminal.rows)) {
				client.resize(terminalId, terminal.cols, terminal.rows);
			}
		};
		syncDisplayRef.current = (options) => {
			fitAndSync(options?.notifyServer ?? attachedDone, options?.clearAtlas ?? false);
		};

		attachWebgl();
		fitAndSync(false);
		let lastBox: ContainerPixelSize | undefined = isContainerVisible()
			? { width: Math.round(container.clientWidth), height: Math.round(container.clientHeight) }
			: undefined;

		// 挂载即聚焦：打开面板与切标签都会走到这里
		terminal.focus();

		// 仅在首次字体未就绪（或用户切字族/字号）时触发一次重测与清图集，避免每次切/开标签打断共享图集
		const fontSet = typeof document !== "undefined" && "fonts" in document ? document.fonts : undefined;
		let awaitingFontLoad = !areTerminalFontsLoaded(fontSet, appearance.fontFamily, appearance.fontSize);

		const refreshFonts = (force = false): void => {
			if (disposed || (!force && !awaitingFontLoad)) {
				return;
			}
			const family = terminal.options.fontFamily ?? appearanceRef.current.fontFamily;
			const size = terminal.options.fontSize ?? appearanceRef.current.fontSize;
			if (!force && typeof fontSet?.check === "function" && !areTerminalFontsLoaded(fontSet, family, size)) {
				return;
			}
			awaitingFontLoad = false;
			if (!isContainerVisible()) {
				pendingFontRefresh = true;
				return;
			}
			pendingFontRefresh = false;
			terminal.options.fontFamily = "";
			terminal.options.fontFamily = family;
			fitAndSync(attachedDone, true);
		};
		const onFontLoadingDone = (): void => {
			refreshFonts(false);
		};
		refreshFontsRef.current = (force) => {
			if (force) {
				awaitingFontLoad = true;
			}
			refreshFonts(Boolean(force));
		};
		if (awaitingFontLoad) {
			fontSet?.addEventListener("loadingdone", onFontLoadingDone);
			void preloadTerminalFonts(fontSet, appearance.fontFamily, appearance.fontSize)?.then(() =>
				refreshFonts(false),
			);
			if (fontSet !== undefined && fontSet.status !== "loaded") {
				void fontSet.ready.then(() => refreshFonts(false));
			}
		}

		const input = terminal.onData((data) => {
			client.write(terminalId, data);
		});
		// 挂载：先按主机原尺寸写回滚再 fit，确保旧列数输出按原宽度排版后再随容器正确折行
		void client
			.attach(terminalId, {
				onData: (text) => {
					terminal.write(text);
				},
				onExit: (exit) => {
					terminal.write(`\r\n\x1b[2m[进程已退出，退出码 ${exit.exitCode}]\x1b[0m\r\n`);
					callbacksRef.current.onExit?.(exit.exitCode);
				},
				onResized: (cols, rows) => {
					if (
						resizeGuard.shouldApplyRemoteResize(cols, rows) &&
						(cols !== terminal.cols || rows !== terminal.rows)
					) {
						terminal.resize(cols, rows);
					}
				},
				onClosed: () => {
					callbacksRef.current.onClosed?.();
				},
			})
			.then((attached) => {
				if (disposed) {
					return;
				}
				attachedDone = true;
				resizeGuard.seedKnownSize(attached.info.cols, attached.info.rows);
				if (attached.text.length > 0) {
					if (
						attached.info.cols >= 2 &&
						attached.info.rows >= 2 &&
						(terminal.cols !== attached.info.cols || terminal.rows !== attached.info.rows)
					) {
						terminal.resize(attached.info.cols, attached.info.rows);
					}
					terminal.write(attached.text, () => {
						if (!disposed) {
							fitAndSync(true);
						}
					});
					return;
				}
				fitAndSync(true);
			})
			.catch((error: unknown) => {
				terminal.write(
					`\r\n\x1b[31m终端挂载失败：${error instanceof Error ? error.message : String(error)}\x1b[0m\r\n`,
				);
			});

		const observer = new ResizeObserver(() => {
			const nextBox: ContainerPixelSize = {
				width: Math.round(container.clientWidth),
				height: Math.round(container.clientHeight),
			};
			const action = classifyContainerResize(lastBox, nextBox);
			if (action === "hidden") {
				lastBox = { width: 0, height: 0 };
				detachWebgl();
				return;
			}
			if (action === "ignore") {
				return;
			}
			const wasHidden = lastBox === undefined || lastBox.width <= 0 || lastBox.height <= 0;
			lastBox = nextBox;
			attachWebgl();
			if (pendingFontRefresh) {
				refreshFonts(true);
				return;
			}
			fitAndSync(attachedDone);
			if (wasHidden && webgl === null) {
				terminal.refresh(0, terminal.rows - 1);
			}
		});
		observer.observe(container);

		return () => {
			disposed = true;
			sharedAtlasRebuildListeners.delete(rebuildWebglModel);
			fontSet?.removeEventListener("loadingdone", onFontLoadingDone);
			observer.disconnect();
			input.dispose();
			void client.detach(terminalId).catch(() => undefined);
			syncDisplayRef.current = null;
			refreshFontsRef.current = null;
			detachWebgl();
			terminal.dispose();
			termRef.current = null;
			fitRef.current = null;
		};
	}, [terminalId, client]);

	// 外观就地更新，不动已有内容（跳过首帧挂载：初始值已在实例创建时传入）
	useEffect(() => {
		const terminal = termRef.current;
		const previous = appearanceRef.current;
		if (terminal === null || previous === appearance) {
			return;
		}
		appearanceRef.current = appearance;
		terminal.options.fontFamily = appearance.fontFamily;
		terminal.options.fontSize = appearance.fontSize;
		terminal.options.fontWeight = TERMINAL_FONT_WEIGHT;
		terminal.options.fontWeightBold = TERMINAL_FONT_WEIGHT_BOLD;
		terminal.options.lineHeight = appearance.lineHeight;
		terminal.options.cursorStyle = appearance.cursorStyle ?? "block";
		terminal.options.cursorBlink = appearance.cursorBlink;
		terminal.options.scrollback = appearance.scrollback;
		terminal.options.overviewRuler = { width: appearance.scrollbarWidth };
		terminal.options.theme = buildXtermTheme(appearance);
		syncDisplayRef.current?.({ clearAtlas: true });
		if (previous.fontFamily !== appearance.fontFamily || previous.fontSize !== appearance.fontSize) {
			const fontSet = typeof document !== "undefined" && "fonts" in document ? document.fonts : undefined;
			if (!areTerminalFontsLoaded(fontSet, appearance.fontFamily, appearance.fontSize)) {
				void preloadTerminalFonts(fontSet, appearance.fontFamily, appearance.fontSize)?.then(() => {
					if (termRef.current === terminal) {
						refreshFontsRef.current?.(true);
					}
				});
			}
		}
	}, [appearance]);

	// 窗口 zoom 改变时字符网格的物理宽度会变，显式再 fit 一次并同步主机的行列数
	useEffect(() => {
		const onZoom = (): void => {
			syncDisplayRef.current?.({ clearAtlas: true });
		};
		window.addEventListener("facet:zoom-changed", onZoom);
		return () => window.removeEventListener("facet:zoom-changed", onZoom);
	}, []);

	const closeContextMenu = useCallback((): void => setContextMenu(undefined), []);

	const handleContextMenu = useCallback(
		(event: MouseEvent): void => {
			const terminal = termRef.current;
			if (terminal === null) {
				return;
			}
			const selected = terminal.hasSelection() ? terminal.getSelection() : "";
			const hasSelection = selected.trim().length > 0;
			const hasSelectionActions = hasSelection && (onCopy !== undefined || onQuote !== undefined);
			if (!hasSelectionActions && onSplit === undefined && onCloseTerminal === undefined) {
				return;
			}
			event.preventDefault();
			setContextMenu({ x: event.clientX, y: event.clientY, text: hasSelection ? selected : "" });
		},
		[onCopy, onCloseTerminal, onQuote, onSplit],
	);

	useElementContextMenu(containerRef, handleContextMenu);

	// 指针点进或键盘进入某个分屏时通知上层切换当前终端
	useEffect(() => {
		const container = containerRef.current;
		if (container === null || onActivate === undefined) {
			return;
		}
		const activate = (): void => onActivate();
		container.addEventListener("pointerdown", activate);
		container.addEventListener("keydown", activate);
		return () => {
			container.removeEventListener("pointerdown", activate);
			container.removeEventListener("keydown", activate);
		};
	}, [onActivate]);

	const menuItems = useMemo<FloatingActionItem[]>(() => {
		if (contextMenu === undefined) {
			return [];
		}
		const list: FloatingActionItem[] = [];
		if (contextMenu.text.trim().length > 0) {
			if (onCopy !== undefined) {
				list.push({
					id: "copy",
					label: t("textMenu.copy"),
					onSelect: () => onCopy(contextMenu.text),
				});
			}
			if (onQuote !== undefined) {
				list.push({
					id: "quote",
					label: t("textMenu.quote"),
					onSelect: () =>
						onQuote({
							text: contextMenu.text,
							source: "terminal",
							ref: terminalId,
						}),
				});
			}
		}
		if (onSplit !== undefined) {
			list.push({
				id: "split-horizontal",
				label: t("terminal.splitHorizontal"),
				onSelect: () => onSplit("horizontal"),
			});
			list.push({
				id: "split-vertical",
				label: t("terminal.splitVertical"),
				onSelect: () => onSplit("vertical"),
			});
		}
		if (onCloseTerminal !== undefined) {
			list.push({
				id: "close-terminal",
				label: t("terminal.closeTerminal"),
				onSelect: () => onCloseTerminal(),
			});
		}
		return list;
	}, [contextMenu, onCloseTerminal, onCopy, onQuote, onSplit, t, terminalId]);

	return (
		<>
			<div className="term-surface" ref={containerRef} />
			<FloatingActionMenu
				open={contextMenu !== undefined}
				x={contextMenu?.x ?? 0}
				y={contextMenu?.y ?? 0}
				items={menuItems}
				onClose={closeContextMenu}
			/>
		</>
	);
}
