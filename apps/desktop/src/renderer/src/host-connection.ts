/**
 * 界面到主机的连接。
 *
 * 渲染进程跑在沙箱里，打不开 socket，所以连接由主进程代理：这里把主进程的通道收成一条
 * 按行收发的字节流，传输层（StreamTransport）在它上面跑同一套协议。本机与远程的差别只在
 * 目标字符串上，令牌每次都向主进程取最新的——本机重启后旧令牌就失效了。
 */
import type { ClientEntry } from "@facet/protocol";
import { StreamTransport } from "@facet/transport";

/** 本机目标的标识，与主进程约定一致。 */
export const LOCAL_TARGET = "local";

/** 远端主机配对结果（由主进程保存设备 Token，不传回渲染层）。 */
export type PairHostResult =
	| { ok: true; endpoint: string; hostName: string }
	| { ok: false; message: string };

/** 主进程暴露的通道接口，来自 preload。 */
export interface HostChannelBridge {
	getLocalHost: () => Promise<{ target: string; address: string; token: string | undefined } | undefined>;
	onLocalHostChanged: (listener: () => void) => () => void;
	/** 订阅本机受管主机异常退出事件；浏览器端未提供时省略 */
	onLocalHostCrashed?: (listener: (info: { code: number | null; restarting: boolean }) => void) => () => void;
	/** 请求主进程重启本机受管主机；浏览器端未提供时省略 */
	restartLocalHost?: () => Promise<boolean>;
	/** 订阅远程主机连接阶段进度（探测 / 安装 / 启动）；浏览器端未提供时省略 */
	onHostProgress?: (listener: (target: string, stage: string) => void) => () => void;
	/** 通过一次性配对码配对远端直连主机；浏览器端未提供时省略 */
	pairHost?: (endpoint: string, code: string) => Promise<PairHostResult>;
	/** 删除远端直连主机的本地设备 Token；浏览器端未提供时省略 */
	deleteHostToken?: (endpoint: string) => Promise<void>;
	openHostChannel: (
		target: string,
		handlers: { onData: (chunk: string) => void; onClose: (reason: string) => void },
		password?: string,
	) => Promise<
		| {
				ok: true;
				id: number;
				token: string | undefined;
				role: "operator" | "viewer" | undefined;
				/** 连接从哪来：桌面主进程打开的通道，或浏览器页面 */
				entry: ClientEntry;
				write: (text: string) => void;
				close: () => void;
		  }
		| { ok: false; code: string; message: string }
	>;
}

/**
 * 去掉 IPC 包装，只留主进程给的说明。
 *
 * Electron 把 ipcMain 抛出的错误包成 `Error invoking remote method 'x': Error: 说明`，
 * 界面上直接显示这串前缀看不懂。
 */
export function cleanHostError(error: unknown): Error {
	const text = error instanceof Error ? error.message : String(error);
	const stripped = text.replace(/^Error invoking remote method '[^']*': (?:\w*Error: )?/, "");
	const code = (error as { code?: unknown } | undefined)?.code;
	// 分类码要跟着走：界面靠它分辨「要密码」与「连不上」
	return Object.assign(new Error(stripped), typeof code === "string" ? { code } : {});
}

/** 建一个走主进程通道的传输。一个实例只连一台主机：端点固定在这份闭包里。 */
export function makeTransport(
	bridge: HostChannelBridge,
	endpoint: string,
	/** 本次连接要用的 SSH 密码，用户刚在弹窗里填过才有 */
	readPassword: () => string | undefined = () => undefined,
): StreamTransport {
	let dataListener: ((chunk: string) => void) | undefined;
	let closeListener: ((reason: string) => void) | undefined;

	const transport = new StreamTransport({
		createStream: async () => {
			const channel = await bridge.openHostChannel(
				endpoint,
				{
					onData: (chunk) => dataListener?.(chunk),
					onClose: (reason) => closeListener?.(reason),
				},
				readPassword(),
			);
			if (!channel.ok) {
				// 分类码在界面这一侧是普通字段，弹密码框靠它判断
				throw Object.assign(new Error(channel.message), { code: channel.code });
			}
			// 令牌、权限档与入口由桥给出：桌面通道不声明档位即管理档，浏览器页面声明 web
			transport.setToken(channel.token, channel.role, channel.entry);
			return {
				write: (text) => channel.write(text),
				onData: (listener) => {
					dataListener = listener;
					return () => {
						dataListener = undefined;
					};
				},
				onClose: (listener) => {
					closeListener = listener;
					return () => {
						closeListener = undefined;
					};
				},
				close: () => channel.close(),
			};
		},
	});

	// createStream 的失败会带着 IPC 前缀进到传输层，这里换成干净的说明
	const connect = transport.connect.bind(transport);
	transport.connect = async () => {
		try {
			return await connect();
		} catch (error) {
			throw cleanHostError(error);
		}
	};
	return transport;
}
