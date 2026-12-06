/**
 * 旁路会话池：服务端权威归属下的本地连接与订阅缓存。
 *
 * 服务端 `SessionHub` 持有「主会话 id → 旁路会话 id」的权威映射，这里按 `parentSessionId`
 * 缓存对应的 `SideSessionClient` 实例：
 * - `ensure(parentSessionId)` 向服务端幂等获取/创建旁路（同主会话已有活跃旁路则直接复用，多端共享同一会话）；
 * - `detach()` / `detachAll()` 只在本地退订、**不**销毁服务端实例，用于切页面、客户端断开、或被另一端/服务端回收后本地对齐；
 * - `destroy()` 由用户显式点关闭标签触发，退订并发 `releaseSession` 通知服务端立即回收且广播给其它端。
 */
import type { SessionTransport } from "@facet/client-core";
import { SideSessionClient } from "@facet/client-core";
import type { SessionSnapshot } from "@facet/protocol";

/** 单个主会话对应旁路标签的对外状态快照（引用稳定，供 React 订阅消费）。 */
export interface SideSessionEntry {
	/** 当前状态：正在建连/订阅、已就绪可对话，或打开失败 */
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
	/** 向服务端按主会话 id 幂等获取或派生旁路内存会话 */
	readonly createSideSession: (parentSessionId: string, forceNew?: boolean) => Promise<SessionSnapshot>;
	/** 返回当前连接的端标识，供端内发送确认与队列取回核对 */
	readonly getClientId?: () => string | undefined;
}

interface InternalSlot {
	readonly parentSessionId: string;
	readonly epoch: number;
	status: "opening" | "ready" | "error";
	client: SideSessionClient | undefined;
	openedSessionId: string | undefined;
	error: string | undefined;
	/** 若关闭发生在 createSideSession 返回之前，决定响应回来后要不要发 releaseSession */
	releaseRemoteOnCancel: boolean;
}

/**
 * 托管一台主机下当前端已订阅的旁路会话客户端。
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

	/** 取某个主会话对应的本地旁路状态快照；尚未接入或已关闭时返回 `undefined`。 */
	get(parentSessionId: string | undefined): SideSessionEntry | undefined {
		if (parentSessionId === undefined) {
			return undefined;
		}
		return this.snapshots.get(parentSessionId);
	}

	/**
	 * 确保本地已接上主会话对应的服务端旁路会话。
	 *
	 * 若服务端已经新建或换了新的 `expectedSideSessionId`，先本地 detach 旧客户端再接新的。
	 */
	ensure(parentSessionId: string, expectedSideSessionId?: string): void {
		if (this.disposed) {
			return;
		}
		const existing = this.slots.get(parentSessionId);
		if (existing !== undefined) {
			if (
				existing.status === "ready" &&
				expectedSideSessionId !== undefined &&
				existing.openedSessionId !== expectedSideSessionId
			) {
				void this.detach(parentSessionId);
			} else {
				return;
			}
		}
		const epoch = ++this.nextEpoch;
		const slot: InternalSlot = {
			parentSessionId,
			epoch,
			status: "opening",
			client: undefined,
			openedSessionId: expectedSideSessionId,
			error: undefined,
			releaseRemoteOnCancel: false,
		};
		this.slots.set(parentSessionId, slot);
		this.publish(parentSessionId, slot);
		void this.openSlot(slot, false);
	}

	/** 仅当当前条目停在 `error` 时清掉失败记录并重新尝试接入。 */
	retry(parentSessionId: string): void {
		if (this.disposed) {
			return;
		}
		const existing = this.slots.get(parentSessionId);
		if (existing !== undefined && existing.status !== "error") {
			return;
		}
		if (existing !== undefined) {
			this.slots.delete(parentSessionId);
			this.snapshots.delete(parentSessionId);
		}
		this.ensure(parentSessionId);
	}

	/**
	 * 同步主会话快照告知的旁路 id：
	 * - 服务端已变成 `undefined`（被另一端销毁/服务端回收）→ 仅本地退订丢弃，不再发 `releaseSession`；
	 * - 服务端换成了新 id（如别端强开新旁路）→ 仅本地退订旧实例，留空让视图重新接入新实例。
	 */
	syncFromParent(parentSessionId: string | undefined, serverSideSessionId: string | undefined): void {
		if (parentSessionId === undefined) {
			return;
		}
		const existing = this.slots.get(parentSessionId);
		if (existing === undefined) {
			return;
		}
		if (serverSideSessionId === undefined) {
			if (existing.status === "ready") {
				void this.detach(parentSessionId);
			}
			return;
		}
		if (existing.status === "ready" && existing.openedSessionId !== serverSideSessionId) {
			void this.detach(parentSessionId);
		}
	}

	/**
	 * 仅在本地退订与移除缓存，不销毁服务端旁路实例。
	 */
	async detach(parentSessionId: string | undefined): Promise<void> {
		if (parentSessionId === undefined) {
			return;
		}
		const slot = this.slots.get(parentSessionId);
		if (slot === undefined) {
			return;
		}
		slot.releaseRemoteOnCancel = false;
		this.slots.delete(parentSessionId);
		this.snapshots.delete(parentSessionId);
		this.notify();
		await slot.client?.detach();
	}

	/**
	 * 显式关闭并销毁指定主会话名下的旁路会话（向服务端发 `releaseSession`）。
	 *
	 * 若本地尚在 `createSideSession` 等待中，则标记响应回来后立即回收；若本地未接入但知晓服务端 id，也直接发送释放。
	 */
	async destroy(parentSessionId: string | undefined, knownSideSessionId?: string): Promise<void> {
		if (parentSessionId === undefined) {
			return;
		}
		const slot = this.slots.get(parentSessionId);
		if (slot === undefined) {
			if (knownSideSessionId !== undefined) {
				await this.releaseRemote(knownSideSessionId);
			}
			return;
		}
		slot.releaseRemoteOnCancel = true;
		this.slots.delete(parentSessionId);
		this.snapshots.delete(parentSessionId);
		this.notify();
		if (slot.client !== undefined) {
			await slot.client.dispose();
		}
	}

	/** 断开主机连接或卸载窗口时只退订本地，全部服务端会话保持存活供重连与其它端继续使用。 */
	async detachAll(): Promise<void> {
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
		await Promise.all(
			current.map((slot) => {
				slot.releaseRemoteOnCancel = false;
				return slot.client?.detach().catch(() => undefined);
			}),
		);
	}

	private async openSlot(slot: InternalSlot, forceNew: boolean): Promise<void> {
		let client: SideSessionClient | undefined;
		try {
			const snapshot = await this.deps.createSideSession(slot.parentSessionId, forceNew);
			if (this.isStale(slot)) {
				if (slot.releaseRemoteOnCancel) {
					await this.releaseRemote(snapshot.id);
				}
				return;
			}
			client = new SideSessionClient({
				transport: this.deps.transport,
				getClientId: this.deps.getClientId,
				onLost: () => {
					if (this.slots.get(slot.parentSessionId) !== slot) {
						return;
					}
					this.slots.delete(slot.parentSessionId);
					this.snapshots.delete(slot.parentSessionId);
					this.notify();
				},
			});
			slot.client = client;
			const opened = await client.open(snapshot);
			if (this.isStale(slot)) {
				if (slot.releaseRemoteOnCancel) {
					await client.dispose();
				} else {
					await client.detach();
				}
				return;
			}
			slot.status = "ready";
			slot.openedSessionId = opened.sessionId;
			slot.error = undefined;
			this.publish(slot.parentSessionId, slot);
		} catch (error) {
			if (slot.releaseRemoteOnCancel) {
				await client?.dispose().catch(() => undefined);
			} else {
				await client?.detach().catch(() => undefined);
			}
			if (this.isStale(slot)) {
				return;
			}
			slot.client = undefined;
			slot.status = "error";
			slot.error = error instanceof Error ? error.message : String(error);
			this.publish(slot.parentSessionId, slot);
		}
	}

	private isStale(slot: InternalSlot): boolean {
		return this.disposed || this.slots.get(slot.parentSessionId) !== slot;
	}

	private async releaseRemote(sessionId: string): Promise<void> {
		try {
			await this.deps.transport.request("releaseSession", { sessionId });
		} catch {
			// 主机断开或会话已消失时忽略回收失败
		}
	}

	private publish(parentSessionId: string, slot: InternalSlot): void {
		this.snapshots.set(parentSessionId, {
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
