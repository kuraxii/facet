/**
 * 右侧栏浏览器标签：用一个 `<webview>` 承载页面。
 *
 * 换成 `webview` 之后定位、裁剪与层叠全跟着 DOM 走：它就是右栏布局里的一块，右栏宽度、
 * 窗口缩放与面板开合都不需要再向主进程推坐标，弹层与浮层也不用临时把页面藏起来。
 *
 * 页面参数与地址白名单不在这里兜：`main/webview-guard.ts` 会在附件那一刻覆盖掉偏好并拦住
 * 非法协议；这里只负责把导航状态接上界面、把地址栏的动作转成 webview 的方法调用。
 */
import { BrowserPane, type BrowserPaneState } from "@facet/ui";
import { isAllowedBrowserUrl } from "@facet/ui/browser-url";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { bridge } from "../../bridge.ts";

/** 内嵌页面的分区：与主界面隔离，登录态留在盘上。 */
const BROWSER_PARTITION = "persist:facet-browser";
/** 初始地址：空白页，等地址栏或外部打开来导航。 */
const BLANK_URL = "about:blank";

/** `<webview>` 上用到的部分（Electron 自带类型没有暴露到渲染层）。 */
interface ElectronWebview extends HTMLElement {
	getURL: () => string;
	getTitle: () => string;
	canGoBack: () => boolean;
	canGoForward: () => boolean;
	isLoading: () => boolean;
	loadURL: (url: string) => Promise<void>;
	goBack: () => void;
	goForward: () => void;
	reload: () => void;
	stop: () => void;
}

/** 导航类事件里能读到目标地址。 */
interface WebviewNavigationEvent extends Event {
	url?: string;
}

/**
 * 调一次 webview 的方法。
 *
 * 附件（dom-ready）之前调它的方法会同步抛错，这里一并接住：地址栏在最开始那几个毫秒里
 * 被点到也不该把界面打崩。
 */
function callView(view: ElectronWebview | null, action: (target: ElectronWebview) => unknown): void {
	if (view === null) {
		return;
	}
	try {
		void action(view);
	} catch {
		// 附件尚未完成，忽略这次调用
	}
}

const INITIAL_STATE: BrowserPaneState = {
	url: BLANK_URL,
	title: "",
	canGoBack: false,
	canGoForward: false,
	isLoading: false,
};

/** 把 react 认不出的 `<webview>` 建出来；附件前必须先定 `partition`。 */
function createWebview(): ElectronWebview {
	const view = document.createElement("webview") as ElectronWebview;
	view.setAttribute("partition", BROWSER_PARTITION);
	// 允许页面的 `window.open` / `target=_blank` 走到主进程：那边一律不开新窗口，
	// 安全的地址在同一格里接着打开（见 `main/webview-guard.ts`）；不给这个属性则链接直接失效
	view.setAttribute("allowpopups", "");
	view.setAttribute("src", BLANK_URL);
	view.className = "browser-webview";
	return view;
}

/** 读一次 webview 现在的导航状态；附件完成之前这些方法不可用。 */
function readState(view: ElectronWebview): BrowserPaneState {
	try {
		return {
			url: view.getURL() || BLANK_URL,
			title: view.getTitle(),
			canGoBack: view.canGoBack(),
			canGoForward: view.canGoForward(),
			isLoading: view.isLoading(),
		};
	} catch {
		return INITIAL_STATE;
	}
}

export function BrowserTab(): ReactNode {
	const slotRef = useRef<HTMLDivElement>(null);
	const viewRef = useRef<ElectronWebview | null>(null);
	const [state, setState] = useState<BrowserPaneState>(INITIAL_STATE);

	// 建一次 webview 并订上导航事件：切到别的标签只是 display:none，页面与登录态都留着
	useEffect(() => {
		const slot = slotRef.current;
		if (slot === null) {
			return;
		}
		const view = createWebview();
		viewRef.current = view;
		slot.append(view);

		const sync = (): void => setState(readState(view));
		const onNavigation = (event: WebviewNavigationEvent): void => {
			// 页面自己发起的导航：只放行 http(s) 与空白页，剩下的拦在这里不等主进程兜
			if (event.url !== undefined && !isAllowedBrowserUrl(event.url)) {
				event.preventDefault();
			}
			sync();
		};
		view.addEventListener("dom-ready", sync);
		view.addEventListener("did-start-loading", sync);
		view.addEventListener("did-stop-loading", sync);
		view.addEventListener("did-navigate", onNavigation as EventListener);
		view.addEventListener("did-navigate-in-page", onNavigation as EventListener);
		view.addEventListener("will-navigate", onNavigation as EventListener);
		view.addEventListener("page-title-updated", sync);

		return () => {
			view.removeEventListener("dom-ready", sync);
			view.removeEventListener("did-start-loading", sync);
			view.removeEventListener("did-stop-loading", sync);
			view.removeEventListener("did-navigate", onNavigation as EventListener);
			view.removeEventListener("did-navigate-in-page", onNavigation as EventListener);
			view.removeEventListener("will-navigate", onNavigation as EventListener);
			view.removeEventListener("page-title-updated", sync);
			view.remove();
			viewRef.current = null;
		};
	}, []);

	const navigate = useCallback((url: string): void => {
		// 地址栏已经归一化过一道，这里只做最后的白名单判定
		if (!isAllowedBrowserUrl(url)) {
			return;
		}
		setState((prev) => ({ ...prev, url }));
		callView(viewRef.current, (view) => view.loadURL(url).catch(() => undefined));
	}, []);

	return (
		<BrowserPane
			state={state}
			onNavigate={navigate}
			onBack={() => callView(viewRef.current, (view) => view.goBack())}
			onForward={() => callView(viewRef.current, (view) => view.goForward())}
			onReload={() => callView(viewRef.current, (view) => view.reload())}
			onStop={() => callView(viewRef.current, (view) => view.stop())}
			onOpenExternal={(url) => {
				if (isAllowedBrowserUrl(url) && url !== BLANK_URL) {
					void bridge.openUrl?.(url);
				}
			}}
		>
			<div className="browser-webview-slot" ref={slotRef} />
		</BrowserPane>
	);
}
