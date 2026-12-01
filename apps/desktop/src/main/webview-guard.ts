/**
 * 右栏内嵌浏览器（`<webview>`）的守卫。
 *
 * 页面由渲染层的 `<webview>` 标签承载，但**页面的参数只在这里定**：渲染层传上来的
 * `webPreferences` 一律被覆盖成隔离态、并且不允许带预加载脚本；地址只放行 `http:` /
 * `https:` / `about:blank`，页面自己发起的导航与重定向同样过这一道。
 *
 * 白名单与地址栏共用 `@facet/ui/browser-url` 那一份纯函数，判据只有一处。
 */
import { isAllowedBrowserUrl } from "@facet/ui/browser-url";
import type { BrowserWindow, WebContents } from "electron";

/** 记录每个桌面窗口当前附着的右栏 `<webview>` guest，供拾取脚本与截图定位。 */
const guestByWindowId = new Map<number, WebContents>();

/** 取出指定宿主窗口当前活跃的 `<webview>` guest。 */
export function webviewGuestForWindow(windowId: number): WebContents | undefined {
	const guest = guestByWindowId.get(windowId);
	if (guest === undefined || guest.isDestroyed()) {
		guestByWindowId.delete(windowId);
		return undefined;
	}
	return guest;
}

/** 给一个窗口挂上 webview 守卫：附件参数、弹窗与页面内部导航。 */
export function guardWebviews(window: BrowserWindow): void {
	const embedder = window.webContents;
	const windowId = window.id;

	// 附件（guest）的偏好以这里为准，渲染层写什么都盖掉：不注入预加载、不开 Node、保持隔离
	embedder.on("will-attach-webview", (event, webPreferences, params) => {
		const src = typeof params.src === "string" ? params.src : "";
		if (src.length > 0 && !isAllowedBrowserUrl(src)) {
			event.preventDefault();
			return;
		}
		webPreferences.preload = undefined;
		webPreferences.nodeIntegration = false;
		webPreferences.contextIsolation = true;
		webPreferences.sandbox = true;
	});

	embedder.on("did-attach-webview", (_event, guest) => {
		guestByWindowId.set(windowId, guest);
		guest.once("destroyed", () => {
			if (guestByWindowId.get(windowId) === guest) {
				guestByWindowId.delete(windowId);
			}
		});
		// 页面里开新窗口的写法（`target=_blank`、`window.open`）不开新窗口：安全地址就在同一格里
		// 接着打开，不安全的丢掉。右栏只有一个格子，多出来的窗口没有地方放。
		guest.setWindowOpenHandler(({ url }) => {
			if (isAllowedBrowserUrl(url)) {
				void guest.loadURL(url).catch(() => undefined);
			}
			return { action: "deny" };
		});
		guest.on("will-navigate", (event, url) => {
			if (!isAllowedBrowserUrl(url)) {
				event.preventDefault();
			}
		});
		guest.on("will-redirect", (event, url) => {
			if (!isAllowedBrowserUrl(url)) {
				event.preventDefault();
			}
		});
	});
}
