/**
 * 主进程与 Plugin Host 子进程之间的对称双向 IPC RPC 协议。
 *
 * 两侧共用 `IpcRpcEndpoint`：
 * - `request` / `response`：带单调请求 ID 与超时保护的异步调用；
 * - `event`：单向推送（心跳就绪、会话流帧、日志与角标广播）；
 * - `rejectAll`：子进程断连或异常退出时立即失败所有在途请求，防止调用方悬挂。
 */

/** IPC 请求帧。 */
export interface IpcRequestFrame {
	readonly kind: "request";
	readonly id: number;
	readonly method: string;
	readonly params?: unknown;
}

/** IPC 响应帧。 */
export interface IpcResponseFrame {
	readonly kind: "response";
	readonly id: number;
	readonly ok: boolean;
	readonly result?: unknown;
	readonly error?: string;
}

/** IPC 单向事件帧。 */
export interface IpcEventFrame {
	readonly kind: "event";
	readonly event: string;
	readonly payload?: unknown;
}

/** 主进程与 Plugin Host 子进程间传输的全部帧联合类型。 */
export type IpcFrame = IpcRequestFrame | IpcResponseFrame | IpcEventFrame;

/** IPC 发送能力抽象（兼容 `ChildProcess` 与 `process`）。 */
export interface IpcTransport {
	send(frame: IpcFrame): boolean;
}

interface PendingCall {
	resolve: (value: unknown) => void;
	reject: (error: Error) => void;
	timer: ReturnType<typeof setTimeout>;
}

/** 默认单次跨进程 RPC 超时（30 秒）。 */
export const DEFAULT_IPC_TIMEOUT_MS = 30_000;

/** 判断未知消息是否为合法 IPC 帧。 */
export function isIpcFrame(value: unknown): value is IpcFrame {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		return false;
	}
	const kind = (value as Record<string, unknown>).kind;
	return kind === "request" || kind === "response" || kind === "event";
}

/** 对称双向 IPC RPC 端点。 */
export class IpcRpcEndpoint {
	private nextId = 1;
	private readonly pending = new Map<number, PendingCall>();
	private requestHandler: ((method: string, params: unknown) => Promise<unknown> | unknown) | undefined;
	private eventHandler: ((event: string, payload: unknown) => void) | undefined;
	private readonly transport: IpcTransport;

	constructor(transport: IpcTransport) {
		this.transport = transport;
	}

	/** 注册入站请求处理器。 */
	onRequest(handler: (method: string, params: unknown) => Promise<unknown> | unknown): void {
		this.requestHandler = handler;
	}

	/** 注册入站事件处理器。 */
	onEvent(handler: (event: string, payload: unknown) => void): void {
		this.eventHandler = handler;
	}

	/** 发起异步跨进程 RPC 调用。 */
	request<T = unknown>(method: string, params?: unknown, timeoutMs = DEFAULT_IPC_TIMEOUT_MS): Promise<T> {
		const id = this.nextId++;
		return new Promise<T>((resolve, reject) => {
			const timer = setTimeout(() => {
				this.pending.delete(id);
				reject(new Error(`Plugin IPC request timed out: ${method}`));
			}, timeoutMs);
			this.pending.set(id, {
				resolve: (value) => resolve(value as T),
				reject,
				timer,
			});
			const sent = this.transport.send({ kind: "request", id, method, params });
			if (!sent) {
				clearTimeout(timer);
				this.pending.delete(id);
				reject(new Error(`Plugin IPC channel is closed: ${method}`));
			}
		});
	}

	/** 发送单向事件通知（不等待应答）。 */
	emit(event: string, payload?: unknown): void {
		this.transport.send({ kind: "event", event, payload });
	}

	/** 处理来自对端的单条消息。 */
	handleMessage(raw: unknown): void {
		if (!isIpcFrame(raw)) {
			return;
		}
		if (raw.kind === "response") {
			const entry = this.pending.get(raw.id);
			if (entry === undefined) {
				return;
			}
			clearTimeout(entry.timer);
			this.pending.delete(raw.id);
			if (raw.ok) {
				entry.resolve(raw.result);
			} else {
				entry.reject(new Error(raw.error ?? "Plugin IPC call failed"));
			}
			return;
		}
		if (raw.kind === "event") {
			this.eventHandler?.(raw.event, raw.payload);
			return;
		}
		// 入站 request
		void this.dispatchRequest(raw);
	}

	/** 立即拒绝所有在途请求（子进程退出或断连时调用）。 */
	rejectAll(reason: string): void {
		const err = new Error(reason);
		for (const [id, entry] of this.pending.entries()) {
			clearTimeout(entry.timer);
			this.pending.delete(id);
			entry.reject(err);
		}
	}

	private async dispatchRequest(frame: IpcRequestFrame): Promise<void> {
		const handler = this.requestHandler;
		if (handler === undefined) {
			this.transport.send({
				kind: "response",
				id: frame.id,
				ok: false,
				error: `No IPC handler registered for ${frame.method}`,
			});
			return;
		}
		try {
			const result = await handler(frame.method, frame.params);
			this.transport.send({ kind: "response", id: frame.id, ok: true, result });
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			this.transport.send({ kind: "response", id: frame.id, ok: false, error: message });
		}
	}
}
