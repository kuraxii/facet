/**
 * 文件引用元信息探测（行数、体积与二进制检测）。
 *
 * 用于在发送前为 `<file>` / `<file-comment>` 条目补齐轻量的 `lines` / `size` / `binary`
 * 提示，帮助模型决定整读还是分段检索；大文件与二进制文件立即熔断，避免瞬间阻塞 I/O。
 */
import { open, stat } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";
import type { ContextRef } from "@facet/protocol";

/** 允许全量扫描统计行数的最大文件体积（2 MiB）。 */
export const FILE_LINE_COUNT_MAX_BYTES = 2 * 1024 * 1024;

/** 探测是否含空字节（二进制特征）的头部字节上限。 */
const BINARY_SNIFF_BYTES = 8192;

/** 单块流式读取大小（64 KiB）。 */
const READ_CHUNK_BYTES = 64 * 1024;

/** 单个文件引用的探测元信息。 */
export interface FileLineMeta {
	/** 总行数（仅在非二进制且体积未超阈值时给出） */
	readonly lines?: number;
	/** 文件总字节数 */
	readonly bytes?: number;
	/** 嗅探到二进制特征（空字节）时为 true */
	readonly binary?: boolean;
}

/** 探测选项，便于单测注入自定义阈值。 */
export interface InspectFileMetaOptions {
	/** 允许扫描行数的最大字节数，默认 {@link FILE_LINE_COUNT_MAX_BYTES} */
	readonly maxBytes?: number;
}

/**
 * 探测单个文件的行数或体积/二进制降级信息。
 *
 * 文件不存在、非普通文件（如目录）或读取失败时返回 `undefined`，绝不阻断发送主链路。
 */
export async function inspectFileLineMeta(
	rawPath: string,
	cwd: string,
	options: InspectFileMetaOptions = {},
): Promise<FileLineMeta | undefined> {
	const trimmed = rawPath.trim();
	if (trimmed.length === 0) {
		return undefined;
	}
	const maxBytes = options.maxBytes ?? FILE_LINE_COUNT_MAX_BYTES;
	const targetPath = isAbsolute(trimmed) ? trimmed : resolve(cwd, trimmed);

	let fileSize: number;
	try {
		const info = await stat(targetPath);
		if (!info.isFile()) {
			return undefined;
		}
		fileSize = info.size;
	} catch {
		return undefined;
	}

	if (fileSize === 0) {
		return { lines: 0, bytes: 0 };
	}

	let handle: Awaited<ReturnType<typeof open>> | undefined;
	try {
		handle = await open(targetPath, "r");
		const sniffLen = Math.min(fileSize, BINARY_SNIFF_BYTES);
		const sniffBuf = Buffer.allocUnsafe(sniffLen);
		const head = await handle.read(sniffBuf, 0, sniffLen, 0);
		const headSlice = sniffBuf.subarray(0, head.bytesRead);
		if (headSlice.includes(0)) {
			return { binary: true, bytes: fileSize };
		}

		if (fileSize > maxBytes) {
			return { bytes: fileSize };
		}

		let newlineCount = 0;
		let lastByte = 0;
		let totalRead = 0;
		for (let i = 0; i < headSlice.length; i += 1) {
			const b = headSlice[i];
			if (b === 10) {
				newlineCount += 1;
			}
			if (b !== undefined) {
				lastByte = b;
			}
		}
		totalRead += headSlice.length;

		if (totalRead < fileSize) {
			const chunk = Buffer.allocUnsafe(READ_CHUNK_BYTES);
			while (totalRead < fileSize) {
				const res = await handle.read(chunk, 0, chunk.length, totalRead);
				if (res.bytesRead === 0) {
					break;
				}
				for (let i = 0; i < res.bytesRead; i += 1) {
					const b = chunk[i];
					if (b === 10) {
						newlineCount += 1;
					}
					if (b !== undefined) {
						lastByte = b;
					}
				}
				totalRead += res.bytesRead;
			}
		}

		const lines = totalRead === 0 ? 0 : lastByte === 10 ? newlineCount : newlineCount + 1;
		return { lines, bytes: fileSize };
	} catch {
		return undefined;
	} finally {
		await handle?.close().catch(() => {});
	}
}

/**
 * 批量并发探测一组引用里涉及的文件元信息，键为原样的 `ref.path`。
 */
export async function collectFileStatsForRefs(
	refs: readonly ContextRef[],
	cwd: string,
	options?: InspectFileMetaOptions,
): Promise<ReadonlyMap<string, FileLineMeta>> {
	const paths = new Set<string>();
	for (const ref of refs) {
		if (ref.kind === "file" || ref.kind === "file-comment") {
			if (ref.path.trim().length > 0) {
				paths.add(ref.path);
			}
		}
	}
	if (paths.size === 0) {
		return new Map();
	}
	const results = await Promise.all(
		[...paths].map(
			async (filePath) => [filePath, await inspectFileLineMeta(filePath, cwd, options)] as const,
		),
	);
	const map = new Map<string, FileLineMeta>();
	for (const [filePath, meta] of results) {
		if (meta !== undefined) {
			map.set(filePath, meta);
		}
	}
	return map;
}
