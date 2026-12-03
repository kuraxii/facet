import { existsSync } from "node:fs";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import { resolveFacetHome } from "@facet/agent";
import { createI18n, readLanguageSetting, resolveLanguage, translate } from "@facet/i18n";
import { isAllowedBrowserUrl } from "@facet/ui/browser-url";
import { app, BrowserWindow, dialog, ipcMain, Notification, nativeTheme, screen, shell } from "electron";
import {
	buildBrowserPickerScript,
	computeCaptureCropRect,
	type RawBrowserPick,
	STOP_BROWSER_PICKER_SCRIPT,
} from "./browser-picker-script.ts";
import { registerExternalOpenIpc } from "./external-open.ts";
import { HostChannels, LOCAL_TARGET } from "./host-channel.ts";
import {
	findRunningHost,
	HostDaemon,
	hostSocketPath,
	type LocalHost,
	readDiscovery,
	resolveAgentDir,
	resolveConfigDir,
	resolveDataDir,
} from "./host-daemon.ts";
import { countBusySessions } from "./host-query.ts";
import {
	boundsVisibleOnScreen,
	DEFAULT_UI_SCALE,
	DEFAULT_WINDOW_HEIGHT,
	DEFAULT_WINDOW_WIDTH,
	readUiScale,
	type WindowBounds,
} from "./local-settings.ts";
import { createNotifier } from "./notify.ts";
import { acquireSingleInstance, focusWindow } from "./single-instance.ts";
import { SshHostError } from "./ssh-host.ts";
import { LocalStateStore } from "./state-store.ts";
import { guardWebviews, webviewGuestForWindow } from "./webview-guard.ts";

// 用户配置目录按应用名落到 facet 下；桌面包名带作用域，不改名会建出 @facet 这样的目录
app.setName("facet");

const isDev = !app.isPackaged;

// 开发实例的配置目录跟着数据目录一起带 -dev 后缀，`desktop.json` 与发布实例分开
if (isDev) {
	app.setPath("userData", `${app.getPath("userData")}-dev`);
}

/** `whenReady` 完成主进程状态与宿主准备并准备建窗后置为 true */
let appReady = false;

/** 抢占当前 `userData` 对应的单实例锁；必须在设置 `userData` 之后、`whenReady` 之前调用 */
const hasSingleInstanceLock = acquireSingleInstance({
	app,
	onSecondInstance: () => {
		const target = BrowserWindow.getAllWindows()[0];
		if (focusWindow(target)) {
			return;
		}
		// macOS 关闭所有窗口后进程仍在；再次拉起时若主进程已就绪则补开主窗口
		if (appReady) {
			createWindow();
		}
	},
});

/**
 * 默认打开的项目目录。
 *
 * 显式配置的 FACET_PROJECT_DIR 优先；开发态退回进程的工作目录（多半就是仓库根），打包之后
 * 不再退回 cwd——从桌面快捷方式起来时它是安装目录，Windows 上就是 `C:\Program Files\facet`，
 * 这条路径既不是用户的项目，远端主机上也根本不存在。
 */
const projectDir = process.env.FACET_PROJECT_DIR?.trim() || (isDev ? process.cwd() : "");

/**
 * 外部主机端点。
 *
 * 只有给出 `FACET_ENDPOINT` 时才连别处的主机。不给就按本机处理：数据目录里有本机的发现
 * 文件就接上（`npm run dev:host` 起的主机也是这个入口），没有就由主进程拉起一个。开发与
 * 打包走同一条路，差别只在数据目录带 `-dev` 后缀。
 */
const externalEndpoint = process.env.FACET_ENDPOINT?.trim() || undefined;

/** 等待主机就绪的上限，超时照样开窗口，界面会显示连不上并允许重试。 */
const READY_WAIT_MS = 20_000;

/** 主机数据目录，发现文件与主机日志都在这里；开发实例带 -dev 后缀，与发布实例分开 */
const dataDir = resolveDataDir(process.env, { isDev });

/** facet 根目录；socket 文件名取自它的目录名（`facet.sock` / `facet-dev.sock`） */
const facetHome = resolveFacetHome(process.env, isDev);

/** 本机 pi 数据目录：发布版与 pi 共用，开发态用独立的 agent-dev */
const agentDir = resolveAgentDir(process.env, { isDev });

/** server 怎么起：用独立产物里自带的 Node；没有产物时为空，界面会显示连不上并能重试 */
const hostLaunch = hasSingleInstanceLock ? resolveHostLaunch() : undefined;

/** 本机当前连着的主机，界面通过主进程的通道访问它 */
let localHost: LocalHost | undefined;
let hostChannels: HostChannels | undefined;
let host: HostDaemon | undefined;
if (hasSingleInstanceLock) {
	registerExternalOpenIpc();
}
let localSettingsFile = "";
let stateStore: LocalStateStore | undefined;
/** 主进程侧的语言实例，原生弹窗与渲染进程共用同一份资源 */
let mainI18n = createI18n("en");
/** 主进程侧的轻量翻译函数，语言实例更换时一起重建 */
let mainT = translate(mainI18n);
/** 退出确认已通过，之后的关闭与退出不再询问 */
let quitConfirmed = false;
/** 正在确认退出，避免关闭事件与 before-quit 各弹一次对话框 */
let quitting = false;

/** 等待主机就绪的兑现函数，就绪或超时时清掉。 */
let resolveReady: ((info: LocalHost | undefined) => void) | undefined;

/**
 * 由窗口记录得到创建参数。
 *
 * 上次的位置可能已经在拔掉的显示器上，落在所有屏幕之外时只给尺寸、让系统居中。
 */
function windowOptions(bounds: WindowBounds | undefined): {
	width: number;
	height: number;
	x?: number;
	y?: number;
} {
	if (bounds === undefined) {
		return { width: DEFAULT_WINDOW_WIDTH, height: DEFAULT_WINDOW_HEIGHT };
	}
	const size = { width: bounds.width, height: bounds.height };
	const workAreas = screen.getAllDisplays().map((display) => display.workArea);
	if (!boundsVisibleOnScreen(bounds, workAreas)) {
		return size;
	}
	return { ...size, x: bounds.x, y: bounds.y };
}

/** 记下窗口位置与尺寸（经防抖队列写入，关闭退出时统一冲刷落盘）。 */
function saveWindowBounds(window: BrowserWindow): void {
	if (window.isDestroyed() || stateStore === undefined) {
		return;
	}
	const isMaximized = window.isMaximized();
	// 最大化时记的是还原后的尺寸，否则再打开会一直停在最大化
	const bounds = isMaximized ? window.getNormalBounds() : window.getBounds();
	stateStore.update((current) => ({
		...current,
		window: {
			width: bounds.width,
			height: bounds.height,
			x: bounds.x,
			y: bounds.y,
			maximized: isMaximized,
		},
	}));
}

/**
 * 真正退出。
 *
 * 主机一直留在后台：桌面退出只是断开自己那条通道，会话与运行中的任务都不受影响，下次
 * 启动按发现文件接上。退出前必须等待本机状态冲刷完成，避免 `app.exit(0)` 抢跑丢失状态。
 */
async function finishQuit(window: BrowserWindow | undefined): Promise<void> {
	if (window !== undefined && !window.isDestroyed()) {
		saveWindowBounds(window);
	}
	await stateStore?.close().catch((error: unknown) => {
		console.log(`[main] Failed to flush desktop state: ${String(error)}`);
	});
	hostChannels?.dispose();
	quitConfirmed = true;
	app.exit(0);
}

/** 退出前确认：有正在跑的会话时问一句，别把任务带走。 */
async function confirmQuit(window: BrowserWindow | undefined): Promise<boolean> {
	const local = localHost;
	if (local === undefined) {
		return true;
	}
	const busy = await countBusySessions(local);
	if (busy === 0) {
		return true;
	}
	const options = {
		type: "warning",
		buttons: [mainT("dialog.quit.cancel"), mainT("dialog.quit.close")],
		defaultId: 0,
		cancelId: 0,
		message: mainT("dialog.quit.title"),
		detail: mainT("dialog.quit.detail", { count: busy }),
	} as const;
	const choice =
		window === undefined
			? dialog.showMessageBoxSync({ ...options, buttons: [...options.buttons] })
			: dialog.showMessageBoxSync(window, { ...options, buttons: [...options.buttons] });
	return choice === 1;
}

function createWindow(): BrowserWindow {
	const currentSettings = stateStore?.snapshot() ?? { version: 1 };
	const uiScale = currentSettings.uiScale ?? DEFAULT_UI_SCALE;
	const window = new BrowserWindow({
		...windowOptions(currentSettings.window),
		minWidth: 640,
		minHeight: 480,
		show: false,
		autoHideMenuBar: true,
		backgroundColor: stateStore?.backgroundColor(nativeTheme.shouldUseDarkColors) ?? "#0d1117",
		title: "facet",
		// 标题栏由界面自己画：最小化、最大化、关闭三个按钮走 IPC，拖动区由 CSS 指定
		frame: false,
		titleBarStyle: "hidden",
		webPreferences: {
			preload: join(app.getAppPath(), "out/preload/index.cjs"),
			contextIsolation: true,
			sandbox: true,
			// 右栏内嵌浏览器用 `<webview>`：页面是布局里的一块，位置/裁剪/层叠跟着 DOM 走。
			// 附件参数与地址白名单由 `guardWebviews` 在 main 侧兜住，渲染层说了不算。
			webviewTag: true,
			// 界面里的输入都是路径、标识符与名字，不是自然语言段落：开着浏览器拼写检查只会给 URL
			// 片段、驼峰标识符画红线，右键菜单也会多出拼写项。这个开关只管本窗口；右栏内嵌浏览器的
			// 页面是另一个 webContents，那里是被浏览的网站本身，保持浏览器默认。
			spellcheck: false,
			zoomFactor: uiScale / 100,
			additionalArguments: [
				`--facet-host-mode=${externalEndpoint === undefined ? "local" : "external"}`,
				...(projectDir.length === 0 ? [] : [`--facet-project=${projectDir}`]),
				`--facet-platform=${process.platform}`,
				`--facet-version=${app.getVersion()}`,
				`--facet-ui-scale=${uiScale}`,
				`--facet-language-setting=${currentSettings.language ?? "auto"}`,
				`--facet-language=${mainI18n.language}`,
			],
		},
	});

	// webview 的附件参数与地址白名单在这里落地（见 `webview-guard.ts`）
	guardWebviews(window);

	let boundsReady = false;
	window.once("ready-to-show", () => {
		if (stateStore?.snapshot().window?.maximized === true) {
			window.maximize();
		}
		window.show();
		boundsReady = true;
	});

	// 退出时 app.exit 会同步销毁窗口，`closed` 里再读 webContents 已经拿不到，先把 id 取出来
	const contentsId = window.webContents.id;
	window.on("closed", () => {
		hostChannels?.closeFor(contentsId);
	});

	// 最大化状态由主进程推给界面，界面据此在两个图标之间切换
	const pushWindowState = (): void => {
		if (!window.isDestroyed()) {
			window.webContents.send("facet:window-state", window.isMaximized());
		}
	};
	window.on("maximize", () => {
		pushWindowState();
		if (boundsReady) {
			saveWindowBounds(window);
		}
	});
	window.on("unmaximize", () => {
		pushWindowState();
		if (boundsReady) {
			saveWindowBounds(window);
		}
	});
	window.on("resize", () => {
		if (boundsReady) {
			saveWindowBounds(window);
		}
	});
	window.on("move", () => {
		if (boundsReady) {
			saveWindowBounds(window);
		}
	});
	window.on("blur", () => {
		if (boundsReady) {
			saveWindowBounds(window);
		}
	});
	window.webContents.on("did-finish-load", pushWindowState);

	window.on("close", (event) => {
		if (quitConfirmed) {
			saveWindowBounds(window);
			return;
		}
		event.preventDefault();
		if (quitting) {
			return;
		}
		quitting = true;
		void (async () => {
			const allowed = await confirmQuit(window);
			quitting = false;
			if (!allowed) {
				return;
			}
			await finishQuit(window);
		})();
	});

	window.webContents.setWindowOpenHandler(({ url }) => {
		void shell.openExternal(url);
		return { action: "deny" };
	});

	if (isDev) {
		// 渲染进程的日志默认只在开发者工具里,开发时转一分到终端便于排查
		window.webContents.on("console-message", (event) => {
			const message = (event as unknown as { message?: unknown }).message;
			if (typeof message === "string") {
				console.log(`[renderer] ${message}`);
			}
		});
		window.webContents.on("did-fail-load", (_event, code, description, url) => {
			console.log(`[renderer] Failed to load ${code} ${description} ${url}`);
		});
	}

	const rendererUrl = process.env.ELECTRON_RENDERER_URL;
	if (isDev && rendererUrl) {
		void window.loadURL(rendererUrl);
	} else {
		void window.loadFile(join(app.getAppPath(), "out/renderer/index.html"));
	}

	return window;
}

/**
 * 本机主机换了新的一份（重启或重新拉起），通知已开的窗口重连。
 *
 * 新主机的端口与令牌都可能变，界面通过主进程的通道重新连，只需要知道「本机换了」。
 */
function broadcastLocalHost(): void {
	for (const window of BrowserWindow.getAllWindows()) {
		window.webContents.send("facet:host-changed");
	}
}

/** 等嵌入主机就绪，超时返回 undefined。 */
async function waitForHostReady(): Promise<LocalHost | undefined> {
	if (host === undefined) {
		return undefined;
	}
	return new Promise<LocalHost | undefined>((resolve) => {
		const timer = setTimeout(() => {
			resolveReady = undefined;
			console.log("[main] Timed out waiting for the host; opening the window first");
			resolve(undefined);
		}, READY_WAIT_MS);
		resolveReady = (info) => {
			clearTimeout(timer);
			resolveReady = undefined;
			resolve(info);
		};
	});
}

ipcMain.handle("facet:pick-directory", async (event) => {
	const window = BrowserWindow.fromWebContents(event.sender);
	const options = {
		title: mainT("dialog.pickDirectory.title"),
		properties: ["openDirectory", "createDirectory"],
	} as const;
	const result = window
		? await dialog.showOpenDialog(window, { ...options, properties: [...options.properties] })
		: await dialog.showOpenDialog({ ...options, properties: [...options.properties] });
	return result.canceled ? undefined : result.filePaths[0];
});

/** 选图窗口接受的扩展名。只做光栅图，矢量图与动图之外的格式交给会话自己判断。 */
const IMAGE_EXTENSIONS = ["png", "jpg", "jpeg", "webp", "gif"];

/** 扩展名到媒体类型。选中的文件可能没有正确扩展名，这里只按扩展名给。 */
const IMAGE_MIME_TYPES: Record<string, string> = {
	png: "image/png",
	jpg: "image/jpeg",
	jpeg: "image/jpeg",
	webp: "image/webp",
	gif: "image/gif",
};

/** 一张选中的图片。字节以 base64 交给界面，界面侧不必再碰文件系统。 */
interface PickedImage {
	name: string;
	mimeType: string;
	data: string;
	byteSize: number;
}

ipcMain.handle("facet:pick-images", async (event): Promise<PickedImage[]> => {
	const window = BrowserWindow.fromWebContents(event.sender);
	const options = {
		title: mainT("dialog.pickImages.title"),
		properties: ["openFile", "multiSelections"] as const,
		filters: [{ name: "Images", extensions: IMAGE_EXTENSIONS }],
	};
	const mutable = { ...options, properties: [...options.properties] };
	const result = window ? await dialog.showOpenDialog(window, mutable) : await dialog.showOpenDialog(mutable);
	if (result.canceled) {
		return [];
	}
	const picked: PickedImage[] = [];
	for (const path of result.filePaths) {
		const mimeType = IMAGE_MIME_TYPES[extname(path).slice(1).toLowerCase()];
		if (mimeType === undefined) {
			continue;
		}
		// 读之前先看大小：整张图要经 IPC 传成 base64，几十兆的文件不该往这条路上塞
		const info = await stat(path);
		if (!info.isFile()) {
			continue;
		}
		const bytes = await readFile(path);
		picked.push({
			name: basename(path),
			mimeType,
			data: bytes.toString("base64"),
			byteSize: info.size,
		});
	}
	return picked;
});

ipcMain.handle("facet:pick-files", async (event, defaultPath?: string): Promise<string[]> => {
	const window = BrowserWindow.fromWebContents(event.sender);
	const options = {
		title: mainT("dialog.pickFiles.title"),
		...(defaultPath !== undefined && defaultPath.length > 0 ? { defaultPath } : {}),
		properties: ["openFile", "multiSelections"] as const,
	};
	const mutable = { ...options, properties: [...options.properties] };
	const result = window ? await dialog.showOpenDialog(window, mutable) : await dialog.showOpenDialog(mutable);
	return result.canceled ? [] : result.filePaths;
});

ipcMain.handle("facet:save-text", async (event, suggestedName: string, text: string) => {
	const window = BrowserWindow.fromWebContents(event.sender);
	const options = {
		title: mainT("dialog.saveFile.title"),
		defaultPath: suggestedName,
	};
	const result = window ? await dialog.showSaveDialog(window, options) : await dialog.showSaveDialog(options);
	if (result.canceled || result.filePath === undefined) {
		return false;
	}
	await writeFile(result.filePath, text, "utf8");
	return true;
});

ipcMain.handle("facet:browser-pick-start", async (event) => {
	const window = BrowserWindow.fromWebContents(event.sender);
	if (window === null) {
		return { kind: "cancelled" as const };
	}
	const guest = webviewGuestForWindow(window.id);
	if (guest === undefined) {
		return { kind: "cancelled" as const };
	}
	const currentUrl = guest.getURL();
	if (!isAllowedBrowserUrl(currentUrl) || currentUrl === "about:blank") {
		return { kind: "cancelled" as const };
	}
	const raw = (await guest
		.executeJavaScript(buildBrowserPickerScript(), true)
		.catch(() => null)) as RawBrowserPick | null;
	if (raw === null || typeof raw !== "object" || typeof raw.selector !== "string") {
		return { kind: "cancelled" as const };
	}
	const cropRect = computeCaptureCropRect(raw.rect, raw.devicePixelRatio, raw.viewport);
	let screenshot: { data: string; mimeType: string; width: number; height: number } | undefined;
	if (cropRect !== undefined && !guest.isDestroyed()) {
		try {
			const captured = await guest.capturePage(cropRect);
			const size = captured.getSize();
			if (size.width > 0 && size.height > 0) {
				screenshot = {
					data: captured.toPNG().toString("base64"),
					mimeType: "image/png",
					width: size.width,
					height: size.height,
				};
			}
		} catch {
			// 截图失败不阻断元素与评论回传，交由调用方按无图引用降级
		}
	}
	return {
		kind: "picked" as const,
		pageUrl: raw.pageUrl,
		pageTitle: raw.pageTitle,
		selector: raw.selector,
		...(raw.role === undefined ? {} : { role: raw.role }),
		...(raw.name === undefined ? {} : { name: raw.name }),
		...(raw.html === undefined ? {} : { html: raw.html }),
		...(screenshot === undefined ? {} : { screenshot }),
	};
});

ipcMain.handle("facet:browser-pick-cancel", async (event) => {
	const window = BrowserWindow.fromWebContents(event.sender);
	if (window === null) {
		return;
	}
	const guest = webviewGuestForWindow(window.id);
	if (guest === undefined || guest.isDestroyed()) {
		return;
	}
	await guest.executeJavaScript(STOP_BROWSER_PICKER_SCRIPT, true).catch(() => undefined);
});

/** 通知标题用的产品名，与 `electron-builder.yml` 的 `productName` 一致 */
const PRODUCT_NAME = "Facet";

/**
 * 系统通知：界面只发「哪个会话、什么状态词」，标题与「窗口在前台就不弹」的判断留在这里。
 * 点通知先把窗口拉回前台（最小化的先还原），再把会话文件发回界面切过去。
 */
const notifier = createNotifier({
	// Linux 上没装通知守护进程时 isSupported() 为假，那一类桌面就当没有这个能力
	createNotification: Notification.isSupported() ? (options) => new Notification(options) : undefined,
	onClick: (file) => {
		// facet 只有一扇窗口，取第一扇即可；窗口已经关掉时什么都不做
		const target = BrowserWindow.getAllWindows()[0];
		if (!focusWindow(target)) {
			return;
		}
		target.webContents.send("facet:notify-click", file);
	},
	title: PRODUCT_NAME,
});

ipcMain.handle("facet:notify", (event, request: unknown) => {
	const window = BrowserWindow.fromWebContents(event.sender);
	if (window === null) {
		return false;
	}
	// 入站按不可信处理：只认这两个字符串字段，别的形状一律当没发
	if (typeof request !== "object" || request === null) {
		return false;
	}
	const { file, body } = request as { file?: unknown; body?: unknown };
	if (typeof file !== "string" || typeof body !== "string") {
		return false;
	}
	return notifier.show({ file, body }, { focused: window.isFocused() });
});

/** 自绘标题栏的三个按钮：界面只管发指令，窗口动作留在主进程。 */
ipcMain.on("facet:window-minimize", (event) => {
	BrowserWindow.fromWebContents(event.sender)?.minimize();
});

ipcMain.on("facet:window-toggle-maximize", (event) => {
	const window = BrowserWindow.fromWebContents(event.sender);
	if (window === null) {
		return;
	}
	if (window.isMaximized()) {
		window.unmaximize();
	} else {
		window.maximize();
	}
});

ipcMain.on("facet:window-close", (event) => {
	BrowserWindow.fromWebContents(event.sender)?.close();
});

/** 界面缩放只改当前窗口，同时记进本机桌面设置。 */
ipcMain.on("facet:ui-scale", (event, value: unknown) => {
	const window = BrowserWindow.fromWebContents(event.sender);
	if (window === null || window.isDestroyed()) {
		return;
	}
	const uiScale = readUiScale(value) ?? DEFAULT_UI_SCALE;
	window.webContents.setZoomFactor(uiScale / 100);
	stateStore?.update((current) => ({ ...current, uiScale }));
});

/** 切换界面语言；用户选择写进本机设置，系统语言与自动识别的结果由主进程返回。 */
ipcMain.handle("facet:language", async (_event, value: unknown) => {
	const setting = readLanguageSetting(value) ?? "auto";
	stateStore?.update((current) => ({ ...current, language: setting }));
	await stateStore?.flushNow();
	const language = resolveLanguage(setting, app.getLocale());
	await mainI18n.changeLanguage(language);
	return language;
});

/** 预加载同步读取本机初始快照，避免渲染首帧异步等状态闪烁。 */
ipcMain.on("facet:local-state-init", (event) => {
	event.returnValue = stateStore?.snapshot() ?? { version: 1 };
});

/** 写入或移除指定作用域下的本机持久化键值。 */
ipcMain.on("facet:storage-set", (_event, scope: unknown, key: unknown, value: unknown) => {
	if (typeof scope === "string" && typeof key === "string" && (typeof value === "string" || value === null)) {
		stateStore?.setScopedItem(scope, key, value);
	}
});

/** 更新本机优先的外观配置，并同步更新窗口背景色防止拖边或启动闪色。 */
ipcMain.on("facet:local-appearance", (event, raw: unknown) => {
	if (stateStore === undefined) {
		return;
	}
	stateStore.setAppearance(raw);
	const bg = stateStore.backgroundColor(nativeTheme.shouldUseDarkColors);
	const window = BrowserWindow.fromWebContents(event.sender);
	if (window !== null && !window.isDestroyed()) {
		window.setBackgroundColor(bg);
	}
});

/** 更新本机优先的输入偏好（如发送键位）。 */
ipcMain.on("facet:local-input", (_event, raw: unknown) => {
	stateStore?.setInput(raw);
});

/** 本机主机的连接信息：界面只知道「本机」这个目标与展示地址，具体端口与令牌在主进程。 */
ipcMain.handle("facet:local-host", () => {
	if (externalEndpoint !== undefined) {
		return { target: externalEndpoint, address: externalEndpoint, token: undefined };
	}
	// 本机是固定路径上的 unix socket：身份由文件权限保证，界面不需要令牌
	return {
		target: LOCAL_TARGET,
		address: hostSocketPath(facetHome, dataDir),
		token: undefined,
	};
});

/**
 * 这一轮运行里问过的 SSH 密码。
 *
 * 只放在主进程内存里，退出即丢：认证过一次之后重连不必再问，也不把密码写进任何清单。
 */
const sshPasswords = new Map<string, string>();

ipcMain.handle("facet:host-open", async (event, target: string, password?: string) => {
	const channels = hostChannels;
	if (channels === undefined) {
		return { ok: false, code: "not_ready", message: mainT("host.notReady") };
	}
	const secret = password ?? sshPasswords.get(target);
	try {
		const opened = await channels.open(event.sender, target, secret);
		if (password !== undefined && password.length > 0) {
			sshPasswords.set(target, password);
		}
		return { ok: true, ...opened };
	} catch (error) {
		return {
			ok: false,
			code: error instanceof SshHostError ? error.code : "connect_failed",
			message: error instanceof Error ? error.message : String(error),
		};
	}
});

ipcMain.on("facet:host-write", (_event, id: number, text: string) => {
	hostChannels?.write(id, text);
});

ipcMain.on("facet:host-close", (_event, id: number) => {
	hostChannels?.close(id);
});

/**
 * server 的启动方式。
 *
 * 打包后是随包的独立产物 `resources/server`，开发时是同一份产物的构建结果
 * `apps/desktop/dist-server`。两边都用官方 Node 跑 `lib/server.mjs`：原生模块（`node-pty`）
 * 只针对 Node ABI 构建一次，不必再为 Electron 的 ABI 编一遍。
 *
 * 开发态没打过产物时直接报错，而不是悄悄换成别的运行时——那会把两种 ABI 混在一起。
 */
function resolveHostLaunch(): { command: string; args: string[]; env: NodeJS.ProcessEnv } | undefined {
	const bundled = app.isPackaged
		? join(process.resourcesPath, "server")
		: join(app.getAppPath(), "dist-server");
	// Windows 的运行时可执行文件带 .exe，与 scripts/build-server.mjs 的产物布局一致
	const node = join(bundled, "bin", process.platform === "win32" ? "node.exe" : "node");
	if (!existsSync(node)) {
		console.error(`Cannot find the server build: ${bundled}. Run npm run build:server first.`);
		return undefined;
	}
	return { command: node, args: [join(bundled, "lib", "server.mjs")], env: {} };
}

/** `host:port` 写法拆成 TCP 目标，拆不出来时返回 undefined。 */
function parseTcpTarget(text: string): { host: string; port: number } | undefined {
	const matched = /^([^:]+):(\d+)$/.exec(text);
	return matched === null ? undefined : { host: matched[1] as string, port: Number(matched[2]) };
}

/** 主进程就绪后的完整初始化：加载本地设置、连接或拉起本机宿主并打开主窗口。 */
async function startDesktop(): Promise<void> {
	// 桌面端本地偏好收拢在 `<FACET_HOME>/config/desktop.json`，与主机侧应用设置同目录
	localSettingsFile = join(resolveConfigDir(process.env, { isDev }), "desktop.json");
	stateStore = new LocalStateStore({ file: localSettingsFile });
	const initialSettings = await stateStore.init();
	mainI18n = createI18n(resolveLanguage(initialSettings.language, app.getLocale()));
	mainT = translate(mainI18n);

	nativeTheme.on("updated", () => {
		if (stateStore === undefined) {
			return;
		}
		const theme = stateStore.snapshot().appearance?.theme;
		if (theme !== undefined && theme !== "system") {
			return;
		}
		const bg = stateStore.backgroundColor(nativeTheme.shouldUseDarkColors);
		for (const win of BrowserWindow.getAllWindows()) {
			if (!win.isDestroyed()) {
				win.setBackgroundColor(bg);
			}
		}
	});

	if (externalEndpoint === undefined) {
		await mkdir(dataDir, { recursive: true }).catch(() => undefined);
		// 上次留下的主机还在跑就直接接上，会话与运行中的任务都还在
		const running = await findRunningHost({ facetHome, dataDir });
		if (running !== undefined) {
			localHost = running;
			const info = await readDiscovery(dataDir).catch(() => undefined);
			console.log(`Connected to running host ${info?.hostId ?? "?"} at ${running.path}`);
			resolveReady = undefined;
		} else if (hostLaunch === undefined) {
			console.error("No server build is available; skipping startup");
		} else {
			host = new HostDaemon({
				...hostLaunch,
				facetHome,
				dataDir,
				// 开发启动打开主机侧调试日志，打包运行留给 FACET_DEBUG 手动开启
				env: {
					...hostLaunch.env,
					FACET_HOME: facetHome,
					FACET_AGENT_DIR: agentDir,
					// 开发态连 pi 的目录也一起钉住：继承来的 PI_CODING_AGENT_DIR 在主机侧优先级更高
					...(isDev ? { PI_CODING_AGENT_DIR: agentDir } : {}),
					...(isDev ? { FACET_DEBUG: "1" } : {}),
					// 开发态自己拉起的 server 跟着桌面一起退，免得留下一堆进程；打包后由主机自己管生命周期
					...(isDev ? { FACET_PARENT_PID: String(process.pid) } : {}),
				},
				onReady: (info) => {
					localHost = info;
					// 发现文件只用于日志：主机标识与 pi 数据目录在那里，不参与连接
					void readDiscovery(dataDir).then((record) => {
						console.log(`Host ${record?.hostId ?? "?"} listening at ${info.path}`);
						console.log(`Data directory ${record?.agentDir ?? "unknown"}`);
					});
					if (resolveReady !== undefined) {
						resolveReady(info);
						return;
					}
					// 已经是第二份主机：界面按新的发现记录重连
					broadcastLocalHost();
				},
				onExit: (code, restarting) => {
					console.log(
						restarting
							? `[main] Host process exited with ${code}; restarting shortly`
							: `[main] Host process exited with ${code}`,
					);
				},
				log: (line) => console.log(`[host] ${line}`),
			});
			host.start();
			await waitForHostReady();
		}
	} else {
		console.log(`Connecting to external host ${externalEndpoint}`);
	}

	// 界面不直连主机：主进程按目标建通道，本机走固定 socket，远程按 host:port
	hostChannels = new HostChannels(async (target) => {
		if (target === LOCAL_TARGET) {
			return externalEndpoint === undefined
				? { path: hostSocketPath(facetHome, dataDir) }
				: parseTcpTarget(externalEndpoint);
		}
		return parseTcpTarget(target);
	});

	console.log(`Project directory ${projectDir}`);
	console.log(`Local settings ${localSettingsFile}`);
	appReady = true;
	createWindow();

	app.on("activate", () => {
		if (BrowserWindow.getAllWindows().length === 0) createWindow();
	});
}

if (hasSingleInstanceLock) {
	void app.whenReady().then(startDesktop);

	app.on("window-all-closed", () => {
		if (process.platform !== "darwin") app.quit();
	});

	app.on("before-quit", (event) => {
		if (quitConfirmed) {
			return;
		}
		const window = BrowserWindow.getAllWindows()[0];
		event.preventDefault();
		if (quitting) {
			return;
		}
		quitting = true;
		void (async () => {
			const allowed = await confirmQuit(window);
			quitting = false;
			if (!allowed) {
				return;
			}
			await finishQuit(window);
		})();
	});
}
