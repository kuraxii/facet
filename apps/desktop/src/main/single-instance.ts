/**
 * 主进程单实例锁与已有窗口唤醒。
 *
 * 多个桌面进程并发复用同一个 Chromium `userData` 目录时，后起的渲染进程会在首次访问
 * `localStorage`（LevelDB `LOCK`）等存储时阻塞等待数秒；因此主进程在就绪前先抢单实例锁，
 * 抢不到时直接把焦点的交接请求发给主实例并退出，不再另起第二套 Chromium 实例。
 *
 * 与 `notify.ts` 同样抽离 Electron 接口依赖，便于在纯 Node 测试环境验证判定与退出语义。
 */

/** 能够被恢复并拉到前台的窗口对象。 */
export interface WindowLike {
	/** 窗口是否已经销毁；已销毁时不能再调用后续动作 */
	isDestroyed(): boolean;
	/** 窗口当前是否处于最小化状态 */
	isMinimized(): boolean;
	/** 从最小化恢复窗口 */
	restore(): void;
	/** 显示隐藏中的窗口 */
	show(): void;
	/** 将窗口拉到前台并获取焦点 */
	focus(): void;
}

/** `acquireSingleInstance` 对宿主 `app` 的最小依赖面。 */
export interface SingleInstanceApp {
	/** 尝试占住当前 `userData` 对应的单实例锁；已有实例时通知对方并同步返回 `false` */
	requestSingleInstanceLock(): boolean;
	/** 订阅第二个实例启动时发来的唤醒事件 */
	on(event: "second-instance", listener: () => void): void;
	/** 未拿到锁时立刻以指定退出码结束当前进程，不走异步退出确认 */
	exit(exitCode: number): void;
}

/** 抢占单实例锁的配置。 */
export interface AcquireSingleInstanceOptions {
	/** Electron `app` 实例 */
	readonly app: SingleInstanceApp;
	/** 已有实例收到第二个实例拉起通知时的唤醒动作 */
	readonly onSecondInstance: () => void;
}

/**
 * 将已有且未销毁的窗口恢复并拉到前台。
 *
 * 若窗口不存在或已经销毁则返回 `false`，交由调用方决定是否新建窗口。
 */
export function focusWindow<T extends WindowLike>(target: T | undefined): target is T {
	if (target === undefined || target.isDestroyed()) {
		return false;
	}
	if (target.isMinimized()) {
		target.restore();
	}
	target.show();
	target.focus();
	return true;
}

/**
 * 在当前 `userData` 上申请单实例锁。
 *
 * 成功拿锁后订阅 `second-instance` 事件并返回 `true`；若已有实例在运行则立刻 `app.exit(0)`
 * 并返回 `false`，避免第二个进程继续初始化宿主连接或抢占 Chromium 存储锁。
 */
export function acquireSingleInstance(options: AcquireSingleInstanceOptions): boolean {
	if (!options.app.requestSingleInstanceLock()) {
		options.app.exit(0);
		return false;
	}
	options.app.on("second-instance", options.onSecondInstance);
	return true;
}
