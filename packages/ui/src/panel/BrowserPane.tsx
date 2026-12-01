/**
 * 右侧栏内嵌浏览器的界面壳。
 *
 * 只负责地址栏与前进/后退/刷新/外链打开控件，页面本身由调用方以子节点形式传进来：
 * 桌面端是 Electron 的 `<webview>`，Web 端没有就留空。面板不再测量坐标，也不再向宿主
 * 推视口几何：页面是布局里的一块，跟着右栏宽度、窗口缩放与面板开合自己动。
 */
import { ArrowLeft, ArrowRight, Crosshair, ExternalLink, RotateCw, X } from "lucide-react";
import { type FormEvent, type ReactNode, useEffect, useState } from "react";
import { IconButton } from "../common/IconButton.tsx";
import { Input } from "../common/Input.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { isComposingKey } from "../keys.ts";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import { isAllowedBrowserUrl, normalizeBrowserUrl } from "./browser-url.ts";

/** 浏览器视图的当前导航状态快照。 */
export interface BrowserPaneState {
	/** 当前页面地址 */
	url: string;
	/** 当前页面标题 */
	title: string;
	/** 是否可后退 */
	canGoBack: boolean;
	/** 是否可前进 */
	canGoForward: boolean;
	/** 是否正在加载 */
	isLoading: boolean;
}

/** 右侧栏浏览器面板的参数。 */
export interface BrowserPaneProps {
	/** 当前页面导航状态 */
	state: BrowserPaneState;
	/** 导航到新地址 */
	onNavigate: (url: string) => void;
	/** 后退 */
	onBack: () => void;
	/** 前进 */
	onForward: () => void;
	/** 刷新当前页 */
	onReload: () => void;
	/** 停止加载 */
	onStop: () => void;
	/** 在系统默认浏览器中打开 */
	onOpenExternal: (url: string) => void;
	/** 是否允许从当前页面拾取元素（非桌面环境或空白页/无视觉模型时置灰） */
	canPickElement?: boolean;
	/** 是否正处于元素拾取模式 */
	isPicking?: boolean;
	/** 切换元素拾取模式 */
	onTogglePick?: (() => void) | undefined;
	/** 叠加在页面视口上的浮层（例如拾取后的评论输入条） */
	overlay?: ReactNode;
	/** 页面的挂载位（桌面端是 `<webview>`）；不给时只剩地址栏 */
	children?: ReactNode;
}

export function BrowserPane({
	state,
	onNavigate,
	onBack,
	onForward,
	onReload,
	onStop,
	onOpenExternal,
	canPickElement = false,
	isPicking = false,
	onTogglePick,
	overlay,
	children,
}: BrowserPaneProps): ReactNode {
	const { t } = useI18n();
	const [inputUrl, setInputUrl] = useState(state.url);
	const [editing, setEditing] = useState(false);

	useEffect(() => {
		if (!editing) {
			setInputUrl(state.url);
		}
	}, [editing, state.url]);

	const handleSubmit = (event: FormEvent<HTMLFormElement>): void => {
		event.preventDefault();
		const target = normalizeBrowserUrl(inputUrl);
		if (target === undefined) {
			return;
		}
		setEditing(false);
		onNavigate(target);
	};

	const canOpenExternal = isAllowedBrowserUrl(state.url) && state.url !== "about:blank";

	return (
		<div className="browser-pane">
			<form className="browser-bar" onSubmit={handleSubmit}>
				<IconButton
					variant="ghost"
					size="sm"
					type="button"
					aria-label={t("browser.back")}
					disabled={!state.canGoBack}
					onClick={onBack}
				>
					<ArrowLeft size={ICON_SIZE.md} />
				</IconButton>
				<IconButton
					variant="ghost"
					size="sm"
					type="button"
					aria-label={t("browser.forward")}
					disabled={!state.canGoForward}
					onClick={onForward}
				>
					<ArrowRight size={ICON_SIZE.md} />
				</IconButton>
				<IconButton
					variant="ghost"
					size="sm"
					type="button"
					aria-label={state.isLoading ? t("browser.stop") : t("browser.reload")}
					onClick={state.isLoading ? onStop : onReload}
				>
					{state.isLoading ? <X size={ICON_SIZE.md} /> : <RotateCw size={ICON_SIZE.md} />}
				</IconButton>
				<Input
					size="sm"
					className="browser-url mono"
					value={inputUrl}
					placeholder={t("browser.urlPlaceholder")}
					aria-label={t("browser.urlPlaceholder")}
					onFocus={(event) => {
						setEditing(true);
						event.currentTarget.select();
					}}
					onBlur={() => setEditing(false)}
					onChange={(event) => setInputUrl(event.target.value)}
					onKeyDown={(event) => {
						if (event.key === "Escape" && !isComposingKey(event)) {
							setEditing(false);
							setInputUrl(state.url);
							event.currentTarget.blur();
						}
					}}
				/>
				{onTogglePick === undefined ? null : (
					<IconButton
						variant={isPicking ? "primary" : "ghost"}
						size="sm"
						type="button"
						aria-label={isPicking ? t("browser.cancelPick") : t("browser.pickElement")}
						aria-pressed={isPicking}
						disabled={!canPickElement}
						onClick={onTogglePick}
					>
						<Crosshair size={ICON_SIZE.md} />
					</IconButton>
				)}
				<IconButton
					variant="ghost"
					size="sm"
					type="button"
					aria-label={t("browser.openExternal")}
					disabled={!canOpenExternal}
					onClick={() => onOpenExternal(state.url)}
				>
					<ExternalLink size={ICON_SIZE.md} />
				</IconButton>
			</form>
			<div
				className={state.isLoading ? "browser-progress is-loading" : "browser-progress"}
				aria-hidden="true"
			/>
			<div className="browser-viewport">
				{children}
				{overlay}
			</div>
		</div>
	);
}
