/**
 * 纯 Node 流式多架构 `tar.gz` 服务端归档生成器。
 *
 * 将「1 份公共代码 + N 份平台运行时（`targets/<platform>-<arch>/`）」的本地 server 目录，
 * 按远端目标平台/架构实时拼装成标准 POSIX ustar（含 PAX 长路径扩展头）+ gzip 字节流：
 * - 不把其它架构的 `targets/` 传给远端；
 * - 大文件（如 `bin/node`）流式读入，不占峰值内存；
 * - 显式写入 POSIX 权限位（`bin/node` 与 `spawn-helper` 固定 `0o755`），彻底消除 Windows NTFS
 *   向 Linux 推送时丢失可执行位以及宿主机 `tar` 参数差异的问题。
 */
import { createReadStream, existsSync } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { basename, join } from "node:path";
import type { Readable } from "node:stream";
import { createGzip } from "node:zlib";

const TAR_BLOCK_SIZE = 512;
const ZERO_BLOCK = Buffer.alloc(TAR_BLOCK_SIZE);
const EOF_BLOCKS = Buffer.alloc(TAR_BLOCK_SIZE * 2);

/** 目标平台与架构。 */
export interface ServerArchiveTarget {
	/** 目标平台（如 `linux` / `darwin`） */
	readonly platform: string;
	/** 目标架构（如 `x64` / `arm64`） */
	readonly arch: string;
}

/** 拼装归档时所需的本机清单最小子集。 */
export interface ServerArchiveManifest {
	/** 版本目录标识 */
	readonly buildId: string;
	/** 本机构建平台 */
	readonly platform: string;
	/** 本机构建架构 */
	readonly arch: string;
}

/** 待写入 tar 归档的单条记录。 */
export type TarArchiveEntry =
	| {
			readonly kind: "file";
			/** 归档内 POSIX 相对路径（不带前导 `/`） */
			readonly archivePath: string;
			/** 磁盘源文件路径 */
			readonly diskPath: string;
			/** 文件字节数 */
			readonly size: number;
			/** POSIX 权限位 */
			readonly mode: number;
			/** 修改时间（秒） */
			readonly mtimeSec: number;
	  }
	| {
			readonly kind: "buffer";
			/** 归档内 POSIX 相对路径 */
			readonly archivePath: string;
			/** 内存内容 */
			readonly data: Buffer;
			/** POSIX 权限位 */
			readonly mode: number;
			/** 修改时间（秒） */
			readonly mtimeSec: number;
	  };

function writeOctal(buf: Buffer, offset: number, length: number, value: number): void {
	const octal = Math.max(0, Math.floor(value))
		.toString(8)
		.padStart(length - 1, "0");
	buf.write(octal.slice(-(length - 1)), offset, length - 1, "ascii");
	buf[offset + length - 1] = 0;
}

/** 构造单个 512 字节 POSIX ustar header 块。 */
function buildUstarHeader(options: {
	name: string;
	mode: number;
	size: number;
	mtimeSec: number;
	typeflag: string;
}): Buffer {
	const header = Buffer.alloc(TAR_BLOCK_SIZE);
	// 仅填短名（长路径由前置 PAX 扩展头提供完整 path）
	const nameBytes = Buffer.from(options.name, "utf8");
	nameBytes.copy(header, 0, 0, Math.min(nameBytes.length, 100));
	writeOctal(header, 100, 8, options.mode & 0o7777);
	writeOctal(header, 108, 8, 0);
	writeOctal(header, 116, 8, 0);
	writeOctal(header, 124, 12, options.size);
	writeOctal(header, 136, 12, options.mtimeSec);
	// checksum 占位先填 8 个空格
	header.fill(0x20, 148, 156);
	header.write(options.typeflag, 156, 1, "ascii");
	header.write("ustar\0", 257, 6, "ascii");
	header.write("00", 263, 2, "ascii");

	let sum = 0;
	for (let i = 0; i < TAR_BLOCK_SIZE; i += 1) {
		sum += header[i] ?? 0;
	}
	const checksum = sum.toString(8).padStart(6, "0");
	header.write(checksum, 148, 6, "ascii");
	header[154] = 0;
	header[155] = 0x20;
	return header;
}

/** 构造 PAX 扩展头（`typeflag = 'x'`），用于超过 100 字节的 UTF-8 路径。 */
function buildPaxPathBlocks(archivePath: string): Buffer {
	const suffix = ` path=${archivePath}\n`;
	// PAX 记录格式：`<total_bytes> key=value\n`，长度字段自身计入 total_bytes
	const suffixLen = Buffer.byteLength(suffix, "utf8");
	let totalLen = suffixLen + String(suffixLen).length;
	while (Buffer.byteLength(`${totalLen}${suffix}`, "utf8") !== totalLen) {
		totalLen = Buffer.byteLength(`${totalLen}${suffix}`, "utf8");
	}
	const payload = Buffer.from(`${totalLen}${suffix}`, "utf8");
	const paxHeader = buildUstarHeader({
		name: `PaxHeaders/${basename(archivePath).slice(0, 80)}`,
		mode: 0o644,
		size: payload.length,
		mtimeSec: 0,
		typeflag: "x",
	});
	const padLen = (TAR_BLOCK_SIZE - (payload.length % TAR_BLOCK_SIZE)) % TAR_BLOCK_SIZE;
	return padLen === 0
		? Buffer.concat([paxHeader, payload])
		: Buffer.concat([paxHeader, payload, ZERO_BLOCK.subarray(0, padLen)]);
}

/** 根据归档内目标路径决定 POSIX 文件权限位（屏蔽 Windows NTFS 缺失可执行位的问题）。 */
export function resolveArchiveFileMode(archivePath: string, sourceMode: number): number {
	if (archivePath === "bin/node") {
		return 0o755;
	}
	const base = basename(archivePath);
	if (
		archivePath.startsWith("lib/node_modules/node-pty/") &&
		(base === "spawn-helper" || base.endsWith(".sh"))
	) {
		return 0o755;
	}
	return (sourceMode & 0o111) !== 0 ? 0o755 : 0o644;
}

async function collectDirectoryFiles(
	diskDir: string,
	archivePrefix: string,
	out: TarArchiveEntry[],
	skipDir?: (relArchivePath: string) => boolean,
): Promise<void> {
	const items = await readdir(diskDir, { withFileTypes: true });
	items.sort((a, b) => a.name.localeCompare(b.name));
	for (const item of items) {
		const archivePath = archivePrefix.length === 0 ? item.name : `${archivePrefix}/${item.name}`;
		if (skipDir?.(archivePath) === true) {
			continue;
		}
		const diskPath = join(diskDir, item.name);
		if (item.isDirectory()) {
			await collectDirectoryFiles(diskPath, archivePath, out, skipDir);
		} else if (item.isFile()) {
			const info = await stat(diskPath);
			out.push({
				kind: "file",
				archivePath,
				diskPath,
				size: info.size,
				mode: resolveArchiveFileMode(archivePath, info.mode),
				mtimeSec: Math.floor(info.mtimeMs / 1000),
			});
		}
	}
}

/**
 * 规划指定目标平台/架构需要打包的全部归档条目。
 *
 * - 同平台同架构：取本机 `bin/node` 与 `lib/node_modules/node-pty`（跳过 `targets/`）；
 * - 跨平台/跨架构：用 `targets/<platform>-<arch>/{bin/node, node-pty}` 替换平台专属二进制，
 *   并动态写入目标平台的 `manifest.json`。
 */
export async function planServerArchiveEntries(
	serverDir: string,
	target: ServerArchiveTarget,
	manifest: ServerArchiveManifest,
): Promise<TarArchiveEntry[]> {
	const entries: TarArchiveEntry[] = [];
	// 1. 收集平台无关的公共文件（跳过 targets/、bin/、manifest.json 与本机 node-pty）
	await collectDirectoryFiles(serverDir, "", entries, (rel) => {
		return (
			rel === "targets" || rel === "bin" || rel === "manifest.json" || rel === "lib/node_modules/node-pty"
		);
	});

	// 2. 注入目标平台的 bin/node 与 lib/node_modules/node-pty
	const isHostTarget = target.platform === manifest.platform && target.arch === manifest.arch;
	const nodeFileName = target.platform === "win32" ? "node.exe" : "node";
	const targetKey = `${target.platform}-${target.arch}`;
	const nodeDiskPath = isHostTarget
		? join(serverDir, "bin", nodeFileName)
		: join(serverDir, "targets", targetKey, "bin", nodeFileName);
	const ptyDiskDir = isHostTarget
		? join(serverDir, "lib", "node_modules", "node-pty")
		: join(serverDir, "targets", targetKey, "node-pty");

	if (!existsSync(nodeDiskPath)) {
		throw new Error(`Missing bundled Node binary for ${targetKey}: ${nodeDiskPath}`);
	}
	const nodeInfo = await stat(nodeDiskPath);
	entries.push({
		kind: "file",
		archivePath: `bin/${nodeFileName}`,
		diskPath: nodeDiskPath,
		size: nodeInfo.size,
		mode: resolveArchiveFileMode(`bin/${nodeFileName}`, nodeInfo.mode),
		mtimeSec: Math.floor(nodeInfo.mtimeMs / 1000),
	});

	if (existsSync(ptyDiskDir)) {
		await collectDirectoryFiles(ptyDiskDir, "lib/node_modules/node-pty", entries);
	}

	// 3. 写入面向目标平台的 manifest.json
	const targetManifestBuf = Buffer.from(
		`${JSON.stringify(
			{
				buildId: manifest.buildId,
				platform: target.platform,
				arch: target.arch,
			},
			null,
			2,
		)}\n`,
		"utf8",
	);
	entries.push({
		kind: "buffer",
		archivePath: "manifest.json",
		data: targetManifestBuf,
		mode: 0o644,
		mtimeSec: Math.floor(Date.now() / 1000),
	});

	return entries;
}

async function writeChunk(
	stream: NodeJS.WritableStream,
	chunk: Buffer,
	isAborted: () => boolean,
): Promise<void> {
	if (isAborted()) {
		throw new Error("Server archive stream aborted");
	}
	if (stream.write(chunk)) {
		return;
	}
	await new Promise<void>((resolve, reject) => {
		const onDrain = (): void => {
			cleanup();
			resolve();
		};
		const onError = (error: Error): void => {
			cleanup();
			reject(error);
		};
		const onClose = (): void => {
			cleanup();
			reject(new Error("Server archive stream closed"));
		};
		const cleanup = (): void => {
			stream.off("drain", onDrain);
			stream.off("error", onError);
			stream.off("close", onClose);
		};
		stream.once("drain", onDrain);
		stream.once("error", onError);
		stream.once("close", onClose);
	});
}

async function writeFileStream(
	gzip: NodeJS.WritableStream,
	diskPath: string,
	expectedSize: number,
	isAborted: () => boolean,
): Promise<void> {
	const reader = createReadStream(diskPath);
	let written = 0;
	try {
		for await (const chunk of reader) {
			const buf = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : (chunk as Buffer);
			written += buf.length;
			await writeChunk(gzip, buf, isAborted);
		}
	} finally {
		reader.destroy();
	}
	if (written !== expectedSize) {
		throw new Error(
			`File size changed while archiving ${diskPath}: expected ${expectedSize}, got ${written}`,
		);
	}
}

/**
 * 为指定目标平台/架构创建流式 `tar.gz` 服务端归档，供直接通过 SSH 标准输入上传。
 */
export function createTargetServerArchiveStream(
	serverDir: string,
	target: ServerArchiveTarget,
	manifest: ServerArchiveManifest,
): {
	stream: Readable;
	done: Promise<void>;
	abort: () => void;
} {
	const gzip = createGzip({ level: 6 });
	let aborted = false;

	const abort = (): void => {
		if (aborted) {
			return;
		}
		aborted = true;
		gzip.destroy(new Error("Server archive stream aborted"));
	};

	const done = (async (): Promise<void> => {
		try {
			const entries = await planServerArchiveEntries(serverDir, target, manifest);
			for (const entry of entries) {
				if (aborted) {
					throw new Error("Server archive stream aborted");
				}
				const size = entry.kind === "file" ? entry.size : entry.data.length;
				const pathBytes = Buffer.byteLength(entry.archivePath, "utf8");
				if (pathBytes > 100) {
					await writeChunk(gzip, buildPaxPathBlocks(entry.archivePath), () => aborted);
				}
				const header = buildUstarHeader({
					name: entry.archivePath,
					mode: entry.mode,
					size,
					mtimeSec: entry.mtimeSec,
					typeflag: "0",
				});
				await writeChunk(gzip, header, () => aborted);
				if (entry.kind === "file") {
					await writeFileStream(gzip, entry.diskPath, entry.size, () => aborted);
				} else if (entry.data.length > 0) {
					await writeChunk(gzip, entry.data, () => aborted);
				}
				const padLen = (TAR_BLOCK_SIZE - (size % TAR_BLOCK_SIZE)) % TAR_BLOCK_SIZE;
				if (padLen > 0) {
					await writeChunk(gzip, ZERO_BLOCK.subarray(0, padLen), () => aborted);
				}
			}
			await writeChunk(gzip, EOF_BLOCKS, () => aborted);
			await new Promise<void>((resolve, reject) => {
				gzip.once("error", reject);
				gzip.end(() => resolve());
			});
		} catch (error) {
			if (!aborted) {
				gzip.destroy(error instanceof Error ? error : new Error(String(error)));
			}
			throw error;
		}
	})();

	// 防止调用方在 stream 报错后未立即 await done 触发 unhandledRejection
	done.catch(() => undefined);

	return { stream: gzip, done, abort };
}
