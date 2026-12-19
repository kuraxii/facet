import type { LanguageSetting, SupportedLanguage } from "@facet/i18n";
import type { AppearanceSettings, ClientEntry, InputSettings } from "@facet/protocol";
import { contextBridge, ipcRenderer, webUtils } from "electron";

/** 渲染层在预加载阶段拿到的本机持久化快照。 */
export interface InitialLocalState {
	readonly appearance?: AppearanceSettings;
	readonly input?: InputSettings;
	readonly storage?: {
		readonly app?: Record<string, string>;
		readonly workspaces?: Record<string, Record<string, string>>;
	};
}

const initialLocalState = ipcRenderer.sendSync("facet:local-state-init") as InitialLocalState | undefined;

/** 一张选中的图片，字节以 base64 交回界面。 */
export interface PickedImageFile {
	readonly name: string;
	readonly mimeType: string;
	readonly data: string;
	readonly byteSize: number;
}

/** 从主进程传进来的启动参数,预加载脚本读命令行拿到后再交给界面 */
function readArgument(name: string): string {
	const prefix = `--${name}=`;
	const found = process.argv.find((argument) => argument.startsWith(prefix));
	return found === undefined ? "" : found.slice(prefix.length);
}

/** 去掉 Electron 给 IPC 失败加的前缀，界面只看到自己的说明。 */
function cleanIpcError(error: unknown): Error {
	const text = error instanceof Error ? error.message : String(error);
	return new Error(text.replace(/^Error invoking remote method '[^']*': (?:\w*Error: )?/, ""));
}

/** 开通道的结果：成功给通道本身，失败给分类码与说明。 */
export type HostChannelResult =
	| {
			ok: true;
			id: number;
			token: string | undefined;
			role: "operator" | "viewer" | undefined;
			entry: ClientEntry;
			write: (text: string) => void;
			close: () => void;
	  }
	| { ok: false; code: string; message: string };

/** 远端主机配对结果：设备 Token 留在主进程持久化，不暴露给渲染层。 */
export type PairHostResult =
	| { ok: true; endpoint: string; hostName: string }
	| { ok: false; message: string };

const api = {
	/** 主机是本机管的（local），还是外面跑着、这里只当客户端（external） */
	hostMode: readArgument("facet-host-mode") || "local",
	/** 关掉窗口后本机主机是否继续运行，来自桌面本地设置 */
	/**
	 * 本机主机的连接信息：目标、展示地址与连接令牌。
	 *
	 * 界面不自己解析发现文件，也不直连主机——所有帧都经主进程的通道转。
	 */
	getLocalHost: (): Promise<{ target: string; address: string; token: string | undefined } | undefined> =>
		ipcRenderer.invoke("facet:local-host"),
	/** 订阅本机主机变化（重启或重新拉起），界面据此重连 */
	onLocalHostChanged: (listener: () => void): (() => void) => {
		const handler = (): void => listener();
		ipcRenderer.on("facet:host-changed", handler);
		return () => {
			ipcRenderer.off("facet:host-changed", handler);
		};
	},
	/** 订阅本机受管主机异常退出事件（`restarting: false` 表示命中熔断停止自动拉起） */
	onLocalHostCrashed: (
		listener: (info: { code: number | null; restarting: boolean }) => void,
	): (() => void) => {
		const handler = (_event: unknown, info: { code: number | null; restarting: boolean }): void =>
			listener(info);
		ipcRenderer.on("facet:host-crashed", handler);
		return () => {
			ipcRenderer.off("facet:host-crashed", handler);
		};
	},
	/** 请求主进程重置熔断并重新拉起本机受管主机 */
	restartLocalHost: (): Promise<boolean> => ipcRenderer.invoke("facet:host-restart"),
	/** 订阅远程主机连接阶段进度（探测 / 安装 / 启动） */
	onHostProgress: (listener: (target: string, stage: string) => void): (() => void) => {
		const handler = (_event: unknown, target: string, stage: string): void => listener(target, stage);
		ipcRenderer.on("facet:host-progress", handler);
		return () => {
			ipcRenderer.off("facet:host-progress", handler);
		};
	},
	/** 通过一次性配对码与远端直连主机配对，并在主进程保存设备 Token */
	pairHost: (endpoint: string, code: string): Promise<PairHostResult> =>
		ipcRenderer.invoke("facet:host-pair", endpoint, code),
	/** 删除本机为某远端主机保存的设备 Token */
	deleteHostToken: (endpoint: string): Promise<void> =>
		ipcRenderer.invoke("facet:host-token-delete", endpoint),
	/**
	 * 打开一条到主机的字节流。
	 *
	 * 主进程负责真正的连接（本机 unix socket 或 TCP、远程 TCP），这里只按帧搬运。
	 */
	openHostChannel: async (
		target: string,
		handlers: { onData: (chunk: string) => void; onClose: (reason: string) => void },
		/** SSH 登录密码；主进程会留着供重连使用 */
		password?: string,
	): Promise<HostChannelResult> => {
		const opened = (await ipcRenderer.invoke("facet:host-open", target, password).catch((error: unknown) => {
			throw cleanIpcError(error);
		})) as HostChannelResult;
		// 失败原因按值交回界面：跨 contextBridge 抛错误会把自定义的分类码丢掉
		if (!opened.ok) {
			return opened;
		}
		const id = opened.id;
		const onData = (_event: unknown, channel: number, chunk: string): void => {
			if (channel === id) {
				handlers.onData(chunk);
			}
		};
		const onClose = (_event: unknown, channel: number, reason: string): void => {
			if (channel === id) {
				stop();
				handlers.onClose(reason);
			}
		};
		const stop = (): void => {
			ipcRenderer.off("facet:host-data", onData);
			ipcRenderer.off("facet:host-close", onClose);
		};
		ipcRenderer.on("facet:host-data", onData);
		ipcRenderer.on("facet:host-close", onClose);
		return {
			ok: true,
			id,
			token: opened.token,
			role: opened.role,
			// 桌面主进程开的通道，本机 socket 与 SSH 隧道都是这个入口
			entry: "desktop",
			write: (text: string) => ipcRenderer.send("facet:host-write", id, text),
			close: () => {
				ipcRenderer.send("facet:host-close", id);
				stop();
			},
		};
	},
	/** 最小化窗口 */
	minimize: (): void => ipcRenderer.send("facet:window-minimize"),
	/** 最大化与还原之间切换 */
	toggleMaximize: (): void => ipcRenderer.send("facet:window-toggle-maximize"),
	/** 关闭窗口 */
	close: (): void => ipcRenderer.send("facet:window-close"),
	/** 订阅最大化状态，界面据此切换按钮图标；返回取消订阅的函数 */
	onWindowState: (listener: (maximized: boolean) => void): (() => void) => {
		const handler = (_event: unknown, maximized: boolean): void => listener(maximized);
		ipcRenderer.on("facet:window-state", handler);
		return () => {
			ipcRenderer.off("facet:window-state", handler);
		};
	},
	/** 默认打开的项目目录 */
	projectDir: readArgument("facet-project"),
	platform: readArgument("facet-platform") || process.platform,
	/** 应用版本，关于页展示用 */
	appVersion: readArgument("facet-version"),
	/** 当前窗口的界面缩放百分比，由主进程在创建窗口时写入 */
	uiScale: Number.parseInt(readArgument("facet-ui-scale"), 10) || 100,
	/** 设置界面缩放；主进程同步窗口 zoom 并写入本机设置 */
	setUiScale: (scale: number): void => ipcRenderer.send("facet:ui-scale", scale),
	/** 同步当前可见分栏所需的窗口最小宽度（CSS px） */
	setMinWidth: (minWidth: number): void => ipcRenderer.send("facet:window-min-width", minWidth),
	/** 本机保存的语言设置，由主进程在创建窗口时写入 */
	languageSetting: (readArgument("facet-language-setting") || "auto") as LanguageSetting,
	/** 主进程解析后的实际语言，首帧直接用它 */
	language: (readArgument("facet-language") || "en") as SupportedLanguage,
	/** 修改语言；主进程按本机设置解析并返回实际语言 */
	setLanguage: async (setting: LanguageSetting): Promise<SupportedLanguage> => {
		return (await ipcRenderer.invoke("facet:language", setting)) as SupportedLanguage;
	},
	/** 读取本机已安装的系统字体族名列表 */
	listSystemFonts: (): Promise<string[]> => ipcRenderer.invoke("facet:system-fonts"),
	/** 启动时主进程注入的本机状态与分作用域存储快照 */
	localState: initialLocalState ?? {},
	/** 写入或删除本机持久化作用域键值 */
	setScopedStorage: (scope: string, key: string, value: string | null): void => {
		ipcRenderer.send("facet:storage-set", scope, key, value);
	},
	/** 保存本机优先的外观配置并同步窗口背景色 */
	setLocalAppearance: (appearance: AppearanceSettings): void => {
		ipcRenderer.send("facet:local-appearance", appearance);
	},
	/** 保存本机优先的输入偏好 */
	setLocalInput: (input: InputSettings): void => {
		ipcRenderer.send("facet:local-input", input);
	},
	/** 打开系统的目录选择窗口,取消时返回空 */
	pickDirectory: (): Promise<string | undefined> => ipcRenderer.invoke("facet:pick-directory"),
	/** 打开系统的选图窗口，取消时返回空数组；给了内容的图片以 base64 交回 */
	pickImages: (): Promise<readonly PickedImageFile[]> => ipcRenderer.invoke("facet:pick-images"),
	/** 打开系统的选文件窗口，取消时返回空数组；返回选中的本机文件路径 */
	pickFiles: (defaultPath?: string): Promise<readonly string[]> =>
		ipcRenderer.invoke("facet:pick-files", defaultPath),
	/** 解析拖入渲染层的本机 `File` 对象对应的文件系统路径 */
	getPathForFile: (file: File): string => webUtils.getPathForFile(file),
	/** 用系统的保存窗口把一段文本写到文件,取消时返回 false */
	saveText: (suggestedName: string, text: string): Promise<boolean> =>
		ipcRenderer.invoke("facet:save-text", suggestedName, text),
	/** 弹一条系统通知；窗口在前台时主进程直接丢掉，返回 false */
	notify: (request: { file: string; body: string }): Promise<boolean> =>
		ipcRenderer.invoke("facet:notify", request) as Promise<boolean>,
	/** 订阅「点了某条系统通知」：参数是会话文件，界面据此切过去 */
	onNotifyClick: (listener: (file: string) => void): (() => void) => {
		const handler = (_event: unknown, file: string): void => listener(file);
		ipcRenderer.on("facet:notify-click", handler);
		return () => {
			ipcRenderer.off("facet:notify-click", handler);
		};
	},
	/** 这个运行时能不能内嵌浏览器视图：右栏用它决定要不要给出浏览器标签 */
	embedBrowser: true,
	/** 在系统默认浏览器里打开一个地址；右栏内嵌浏览器的外链按钮用它 */
	openUrl: (url: string): Promise<void> => ipcRenderer.invoke("facet:open-url", url) as Promise<void>,
	/** 外部打开本地文件或目录（VS Code / 系统文件管理器） */
	externalOpen: {
		capabilities: (): Promise<{ vscode: boolean }> =>
			ipcRenderer.invoke("facet:external-open-capabilities") as Promise<{ vscode: boolean }>,
		vscode: (targetPath: string): Promise<void> =>
			ipcRenderer.invoke("facet:external-open-vscode", targetPath),
		reveal: (targetPath: string): Promise<void> =>
			ipcRenderer.invoke("facet:external-open-reveal", targetPath),
	},
};

contextBridge.exposeInMainWorld("facet", api);

export type FacetApi = typeof api;
