/**
 * 终端尺寸同步与回声过滤纯逻辑。
 *
 * 1. 容器尺寸有效变化时立即重算行列，隐藏（`0×0`）时跳过并在恢复可见时同步；
 * 2. 服务端在收到 `client.resize` 后会向同频道回推 `terminal/resized`，连续拖拽时早先发出的
 *    中间尺寸回声会晚到并把本地 xterm 拉回旧列数，这里记录在途请求以过滤自身回声与过期尺寸。
 */

/** 服务端回推 `terminal/resized` 的匹配窗口：超时后自动过期以免卡死远端同步。 */
const ECHO_TTL_MS = 2000;

/** 终端行列尺寸。 */
export interface TerminalGridSize {
	/** 列数（至少为 2） */
	readonly cols: number;
	/** 行数（至少为 2） */
	readonly rows: number;
}

/** 像素尺寸快照。 */
export interface ContainerPixelSize {
	/** 容器宽度，取整像素 */
	readonly width: number;
	/** 容器高度，取整像素 */
	readonly height: number;
}

/** 容器尺寸变化后的同步动作。 */
export type ResizeScheduleAction = "ignore" | "hidden" | "fit";

/** 根据前后像素尺寸判断本次 `ResizeObserver` 回调应忽略、标记隐藏还是立即重算。 */
export function classifyContainerResize(
	previous: ContainerPixelSize | undefined,
	next: ContainerPixelSize,
): ResizeScheduleAction {
	if (next.width <= 0 || next.height <= 0) {
		return "hidden";
	}
	if (previous !== undefined && previous.width === next.width && previous.height === next.height) {
		return "ignore";
	}
	return "fit";
}

interface PendingEcho {
	readonly cols: number;
	readonly rows: number;
	readonly at: number;
}

/** 归一化有效的终端行列数；无效或小于 2 的尺寸返回 `undefined`。 */
function normalizeGridSize(cols: number, rows: number): TerminalGridSize | undefined {
	if (!Number.isFinite(cols) || !Number.isFinite(rows)) {
		return undefined;
	}
	const normalizedCols = Math.round(cols);
	const normalizedRows = Math.round(rows);
	if (normalizedCols < 2 || normalizedRows < 2) {
		return undefined;
	}
	return { cols: normalizedCols, rows: normalizedRows };
}

/**
 * 终端尺寸发送记录与远端回声过滤器。
 *
 * 每个 `TerminalView` 实例持有一份：记录已同步给主机的最新尺寸与在途回声，确保只有真正来自
 * 其他客户端的尺寸变更才会反过来改写当前 xterm 网格。
 */
export class TerminalResizeGuard {
	private lastSent: TerminalGridSize | undefined = undefined;
	private pendingEchoes: PendingEcho[] = [];

	private pruneExpired(now: number): void {
		if (this.pendingEchoes.length === 0) {
			return;
		}
		this.pendingEchoes = this.pendingEchoes.filter((entry) => now - entry.at <= ECHO_TTL_MS);
	}

	/** 挂载拿到主机当前尺寸后写入基线，避免无变化时重复发 resize。 */
	seedKnownSize(cols: number, rows: number): void {
		const size = normalizeGridSize(cols, rows);
		if (size === undefined) {
			return;
		}
		this.lastSent = size;
	}

	/**
	 * 准备向主机发送尺寸变更时调用：尺寸合法且相对上次已同步尺寸确实变化时返回 `true` 并记账。
	 */
	shouldSendResize(cols: number, rows: number, now = Date.now()): boolean {
		const size = normalizeGridSize(cols, rows);
		if (size === undefined) {
			return false;
		}
		this.pruneExpired(now);
		if (this.lastSent !== undefined && this.lastSent.cols === size.cols && this.lastSent.rows === size.rows) {
			return false;
		}
		this.lastSent = size;
		this.pendingEchoes.push({ cols: size.cols, rows: size.rows, at: now });
		return true;
	}

	/**
	 * 收到主机广播的 `terminal/resized` 时调用：
	 * - 命中自身在途队列时消费对应条目（含更早条目）并忽略，防止过期回声拉回旧列数；
	 * - 在途队列仍有更新尺寸未回声时同样忽略旧事件；
	 * - 仅当确实来自其他客户端且尺寸有效时返回 `true`。
	 */
	shouldApplyRemoteResize(cols: number, rows: number, now = Date.now()): boolean {
		const size = normalizeGridSize(cols, rows);
		if (size === undefined) {
			return false;
		}
		this.pruneExpired(now);
		const matchedIndex = this.pendingEchoes.findIndex(
			(entry) => entry.cols === size.cols && entry.rows === size.rows,
		);
		if (matchedIndex >= 0) {
			this.pendingEchoes = this.pendingEchoes.slice(matchedIndex + 1);
			return false;
		}
		if (this.pendingEchoes.length > 0) {
			return false;
		}
		this.lastSent = size;
		return true;
	}
}
