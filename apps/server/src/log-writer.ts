/**
 * 有界异步批量写盘与按体积轮转的日志文件写入器。
 *
 * 常规写入先进入有界内存队列并在短批窗口后串行落盘，磁盘变慢时不会拖垮主事件循环；
 * 队列超限按最旧条淘汰并记下丢弃数，确保最新的致命错误始终能写入；退出或崩溃时提供
 * 同步刷盘入口。
 */
import { appendFileSync, chmodSync, mkdirSync } from "node:fs";
import { open, rename, stat } from "node:fs/promises";
import { dirname } from "node:path";

/** 默认单日志文件上限：5 MB。 */
export const DEFAULT_LOG_MAX_BYTES = 5 * 1024 * 1024;

/** 默认保留文件数（含当前活跃文件）：3 份。 */
export const DEFAULT_LOG_MAX_FILES = 3;

const DEFAULT_BATCH_WINDOW_MS = 80;
const DEFAULT_MAX_QUEUED_CHARS = 1024 * 1024;
const PRIVATE_DIR_MODE = 0o700;
const PRIVATE_FILE_MODE = 0o600;

/** 轮转文件写入器配置。 */
export interface RotatingLogWriterOptions {
	/** 目标日志文件路径 */
	readonly filePath: string;
	/** 单文件字节上限，超出后触发轮转，缺省 5 MB */
	readonly maxBytes?: number;
	/** 最多保留文件数（含当前文件），缺省 3 */
	readonly maxFiles?: number;
	/** 异步批量刷新窗口，毫秒，缺省 80 */
	readonly batchWindowMs?: number;
	/** 内存队列上限（UTF-16 字符数），缺省 1M */
	readonly maxQueuedChars?: number;
}

/** 轮转文件写入器实例。 */
export interface RotatingLogWriter {
	/** 写入文件路径 */
	readonly filePath: string;
	/** 非阻塞入队一行日志；队列满时淘汰最旧行 */
	write(line: string): void;
	/** 等待此前入队的日志全部落盘 */
	flush(): Promise<void>;
	/** 同步追加当前队列中的日志，用于崩溃或退出边界 */
	flushSync(): void;
	/** 停止接收新日志并同步刷出剩余队列 */
	close(): void;
}

type QueueItem = string | number;

function formatDroppedMarker(count: number): string {
	return `${new Date().toISOString()} [WARN] [log] Dropped ${count} log entries due to backpressure or write failure\n`;
}

function tightenPermissions(dir: string, filePath: string, maxFiles: number): void {
	try {
		mkdirSync(dir, { recursive: true, mode: PRIVATE_DIR_MODE });
		chmodSync(dir, PRIVATE_DIR_MODE);
		for (let index = 0; index < maxFiles; index += 1) {
			const candidate = index === 0 ? filePath : `${filePath}.${index}`;
			try {
				chmodSync(candidate, PRIVATE_FILE_MODE);
			} catch {
				// 文件尚不存在或系统不支持 chmod 时忽略
			}
		}
	} catch {
		// 权限加固失败不应阻断服务启动
	}
}

/** 建立一个按大小自动轮转的异步日志文件写入器。 */
export function createRotatingLogWriter(options: RotatingLogWriterOptions): RotatingLogWriter {
	const filePath = options.filePath;
	const maxBytes = options.maxBytes ?? DEFAULT_LOG_MAX_BYTES;
	const maxFiles = Math.max(1, options.maxFiles ?? DEFAULT_LOG_MAX_FILES);
	const batchWindowMs = options.batchWindowMs ?? DEFAULT_BATCH_WINDOW_MS;
	const maxQueuedChars = options.maxQueuedChars ?? DEFAULT_MAX_QUEUED_CHARS;

	tightenPermissions(dirname(filePath), filePath, maxFiles);

	const queue: QueueItem[] = [];
	let headIndex = 0;
	let queuedChars = 0;
	let droppedEntries = 0;
	let inFlight: { start: number; done: Promise<void> } | undefined;
	let timer: NodeJS.Timeout | undefined;
	let closed = false;

	function nextIndex(): number {
		return headIndex + queue.length;
	}

	function oldestUnsettled(): number {
		return inFlight?.start ?? (queue.length > 0 ? headIndex : Number.POSITIVE_INFINITY);
	}

	function queueDroppedMarker(): void {
		if (droppedEntries > 0) {
			queue.push(droppedEntries);
			droppedEntries = 0;
		}
	}

	function renderBatch(items: readonly QueueItem[]): string {
		return items.map((item) => (typeof item === "number" ? formatDroppedMarker(item) : item)).join("");
	}

	function countDropped(items: readonly QueueItem[]): void {
		for (const item of items) {
			droppedEntries += typeof item === "number" ? item : 1;
		}
	}

	function dequeueAll(): QueueItem[] {
		headIndex += queue.length;
		queuedChars = 0;
		return queue.splice(0);
	}

	function evictOldestFor(incomingChars: number): void {
		let evicted = 0;
		while (queue.length > 0 && queuedChars + incomingChars > maxQueuedChars) {
			const item = queue.shift();
			if (item === undefined) {
				break;
			}
			headIndex += 1;
			evicted += typeof item === "number" ? item : 1;
			queuedChars -= typeof item === "number" ? 0 : item.length;
		}
		if (evicted > 0) {
			headIndex -= 1;
			queue.unshift(evicted);
		}
	}

	async function rotateFiles(): Promise<void> {
		// 从最老的一代开始改名，保证每次重命名目标位已腾空
		for (let index = maxFiles - 1; index >= 1; index -= 1) {
			const source = index === 1 ? filePath : `${filePath}.${index - 1}`;
			await rename(source, `${filePath}.${index}`).catch(() => undefined);
		}
	}

	async function appendChunk(text: string): Promise<void> {
		await open(filePath, "a", PRIVATE_FILE_MODE).then(async (handle) => {
			try {
				const data = Buffer.from(text, "utf8");
				let offset = 0;
				while (offset < data.length) {
					offset += (await handle.write(data, offset)).bytesWritten;
				}
			} finally {
				await handle.close();
			}
		});
	}

	async function writeBatch(items: readonly QueueItem[]): Promise<void> {
		let succeeded = true;
		try {
			const text = renderBatch(items);
			const currentSize = await stat(filePath).then(
				(info) => info.size,
				() => 0,
			);
			if (maxFiles > 1 && currentSize > 0 && currentSize + Buffer.byteLength(text, "utf8") > maxBytes) {
				await rotateFiles();
			}
			if (text.length > 0) {
				await appendChunk(text);
			}
		} catch {
			succeeded = false;
		}
		inFlight = undefined;
		if (!succeeded) {
			countDropped(items);
		} else if (!closed) {
			queueDroppedMarker();
		}
		if (queue.length > 0) {
			scheduleDrain();
		}
	}

	function startDrain(): Promise<void> {
		if (timer !== undefined) {
			clearTimeout(timer);
			timer = undefined;
		}
		if (inFlight !== undefined) {
			return inFlight.done;
		}
		const start = headIndex;
		inFlight = { start, done: writeBatch(dequeueAll()) };
		return inFlight.done;
	}

	function scheduleDrain(): void {
		if (timer !== undefined || inFlight !== undefined || closed) {
			return;
		}
		timer = setTimeout(() => {
			void startDrain();
		}, batchWindowMs);
		timer.unref?.();
	}

	function flushSync(): void {
		queueDroppedMarker();
		if (queue.length === 0) {
			return;
		}
		const items = dequeueAll();
		try {
			mkdirSync(dirname(filePath), { recursive: true, mode: PRIVATE_DIR_MODE });
			appendFileSync(filePath, renderBatch(items), { encoding: "utf8", mode: PRIVATE_FILE_MODE });
		} catch {
			countDropped(items);
		}
	}

	return {
		filePath,
		write(line: string): void {
			if (closed) {
				return;
			}
			if (line.length > maxQueuedChars) {
				droppedEntries += 1;
				return;
			}
			queueDroppedMarker();
			evictOldestFor(line.length);
			queue.push(line);
			queuedChars += line.length;
			scheduleDrain();
		},
		async flush(): Promise<void> {
			queueDroppedMarker();
			const target = nextIndex();
			while (oldestUnsettled() < target) {
				await startDrain();
			}
		},
		flushSync,
		close(): void {
			if (closed) {
				return;
			}
			closed = true;
			if (timer !== undefined) {
				clearTimeout(timer);
				timer = undefined;
			}
			flushSync();
		},
	};
}
