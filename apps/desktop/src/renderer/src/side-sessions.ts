/**
 * 旁路会话池：按主会话键管理右侧栏 `SideSessionClient` 的整个生命周期。
 *
 * 与组件挂载解耦，归属 `HostRuntime`：
 * - 主会话在 A 与 B 之间切换或右侧栏折叠时，A 的旁路会话与固定继承点原样保留；
 * - 只有用户点掉旁路标签、主会话被服务端释放/删除，或整台主机断开时才真正销毁并回收服务端实例；
 * - 若关闭动作发生在 `createSideSession` 在途期间，响应回来后会立即发 `releaseSession`，不泄漏服务端行。
 */
import type { SessionTransport } from "@facet/client-core";
import { SideSessionClient } from "@facet/client-core";
import type { SessionSnapshot } from "@facet/protocol";

/** 单个主会话对应旁路标签的对外状态快照（引用稳定，供 React 订阅消费）。 */
export interface SideSessionEntry {
	/** 当前状态：正在创建/订阅、已就绪可对话，或打开失败 */
	readonly status: "opening" | "ready" | "error";
	/** 就绪后的旁路会话客户端（仅 `status === "ready"` 时可用） */
	readonly client: SideSessionClient | undefined;
	/** 已打开的旁路服务端会话标识 */
	readonly openedSessionId: string | undefined;
	/** 最近一次打开失败的错误原因 */
	readonly error: string | undefined;
}

/** 构造旁路会话池所需的传输与建连能力。 */
export interface SideSessionPoolDeps {
	/** 主机双向传输，用于订阅旁路通道与重连恢复 */
	readonly transport: SessionTransport;
	/** 向服务端为指定主会话建出一条隔离的内存旁路会话 */
	readonly createSideSession: (parentSessionId: string) => Promise<SessionSnapshot>;
	/** 返回当前连接的端标识，供端内发送确认与队列取回核对 */
	readonly getClientId?: () => string | undefined;
}

interface InternalSlot {
	readonly sessionKey: string;
	readonly epoch: number;
	status: "opening" | "ready" | "error";
	client: SideSessionClient | undefined;
	openedSessionId: string | undefined;
	error: string | undefined;
}

/**
 * 托管一台主机下全部主会话各自打开的旁路会话实例。
 */
export class SideSessionPool {
	private readonly deps: SideSessionPoolDeps;
	private readonly slots = new Map<string, InternalSlot>();
	private readonly snapshots = new Map<string, SideSessionEntry>();
	private readonly listeners = new Set<() => void>();
	private version = 0;
	private nextEpoch = 0;
	private disposed = false;

	constructor(deps: SideSessionPoolDeps) {
		this.deps = deps;
	}

	/** 订阅任意旁路会话状态变化。 */
	subscribe(listener: () => void): () => void {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	}

	/** 每次变更递增的单调版本号，配合 `useSyncExternalStore` 使用。 */
	getVersion(): number {
		return this.version;
	}

	/** 取某个主会话对应的旁路状态快照；尚未打开或已关闭时返回 `undefined`。 */
	get(sessionKey: string | undefined): SideSessionEntry | undefined {
		if (sessionKey === undefined) {
			return undefined;
		}
		return this.snapshots.get(sessionKey);
	}

	/**
	 * 确保指定主会话名下有一条存活的旁路会话。
	 *
	 * 若已处于 `opening`、`ready` 或 `error` 则保持现状不重复创建；出错后需显式调用 `retry`。
	 */
	ensure(sessionKey: string, parentSessionId: string): void {
		if (this.disposed || this.slots.has(sessionKey)) {
			return;
		}
		const epoch = ++this.nextEpoch;
		const slot: InternalSlot = {
			sessionKey,
			epoch,
			status: "opening",
			client: undefined,
			openedSessionId: undefined,
			error: undefined,
		};
		this.slots.set(sessionKey, slot);
		this.publish(sessionKey, slot);
		void this.openSlot(slot, parentSessionId);
	}

	/** 仅当当前条目停在 `error` 时清掉失败记录并重新尝试打开。 */
	retry(sessionKey: string, parentSessionId: string): void {
		if (this.disposed) {
			return;
		}
		const existing = this.slots.get(sessionKey);
		if (existing !== undefined && existing.status !== "error") {
			return;
		}
		if (existing !== undefined) {
			this.slots.delete(sessionKey);
			this.snapshots.delete(sessionKey);
		}
		this.ensure(sessionKey, parentSessionId);
	}

	/**
	 * 关闭并销毁指定主会话下的旁路会话。
	 *
	 * 若还在 `createSideSession` 等待中，先摘掉槽位标记作废，等建连响应返回后在异步链路里立刻回收。
	 */
	async close(sessionKey: string | undefined): Promise<void> {
		if (sessionKey === undefined) {
			return;
		}
		const slot = this.slots.get(sessionKey);
		if (slot === undefined) {
			return;
		}
		this.slots.delete(sessionKey);
		this.snapshots.delete(sessionKey);
		this.notify();
		await slot.client?.dispose();
	}

	/** 断开主机时销毁池里所有旁路会话。 */
	async disposeAll(): Promise<void> {
		if (this.disposed) {
			return;
		}
		this.disposed = true;
		const current = [...this.slots.values()];
		this.slots.clear();
		this.snapshots.clear();
		if (current.length > 0) {
			this.notify();
		}
		await Promise.all(current.map((slot) => slot.client?.dispose().catch(() => undefined)));
	}

	private async openSlot(slot: InternalSlot, parentSessionId: string): Promise<void> {
		let client: SideSessionClient | undefined;
		try {
			const snapshot = await this.deps.createSideSession(parentSessionId);
			if (this.isStale(slot)) {
				await this.releaseRemote(snapshot.id);
				return;
			}
			client = new SideSessionClient({
				transport: this.deps.transport,
				getClientId: this.deps.getClientId,
				onLost: () => {
					if (this.slots.get(slot.sessionKey) !== slot) {
						return;
					}
					this.slots.delete(slot.sessionKey);
					this.snapshots.delete(slot.sessionKey);
					this.notify();
				},
			});
			slot.client = client;
			const opened = await client.open(snapshot);
			if (this.isStale(slot)) {
				await client.dispose();
				return;
			}
			slot.status = "ready";
			slot.openedSessionId = opened.sessionId;
			slot.error = undefined;
			this.publish(slot.sessionKey, slot);
		} catch (error) {
			await client?.dispose().catch(() => undefined);
			if (this.isStale(slot)) {
				return;
			}
			slot.client = undefined;
			slot.status = "error";
			slot.error = error instanceof Error ? error.message : String(error);
			this.publish(slot.sessionKey, slot);
		}
	}

	private isStale(slot: InternalSlot): boolean {
		return this.disposed || this.slots.get(slot.sessionKey) !== slot;
	}

	private async releaseRemote(sessionId: string): Promise<void> {
		try {
			await this.deps.transport.request("releaseSession", { sessionId });
		} catch {
			// 主机断开或会话已消失时忽略回收失败
		}
	}

	private publish(sessionKey: string, slot: InternalSlot): void {
		this.snapshots.set(sessionKey, {
			status: slot.status,
			client: slot.status === "ready" ? slot.client : undefined,
			openedSessionId: slot.openedSessionId,
			error: slot.error,
		});
		this.notify();
	}

	private notify(): void {
		this.version += 1;
		for (const listener of [...this.listeners]) {
			listener();
		}
	}
}
