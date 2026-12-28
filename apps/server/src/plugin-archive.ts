/**
 * 宿主插件归档包（`.tar.gz` / `.tgz`）安全解压与 GitHub Release 解析。
 *
 * 零外部依赖：使用 Node 内置 `node:zlib` 与 POSIX ustar/PAX 解析器安全解压，
 * 拒绝符号链接、硬链接、绝对路径与 `..` 穿越，并限定压缩包与解压总体积上限。
 */
import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { gunzipSync } from "node:zlib";
import { resolveSafePluginPath } from "./plugin-manifest.ts";

/** tar 块大小（512 字节）。 */
const TAR_BLOCK_SIZE = 512;
/** 压缩包下载体积上限（50 MiB）。 */
export const DEFAULT_MAX_ARCHIVE_BYTES = 50 * 1024 * 1024;
/** 解压后总体积上限（100 MiB，防 zip bomb）。 */
export const DEFAULT_MAX_EXTRACTED_BYTES = 100 * 1024 * 1024;
/** GitHub API 查询超时（10s）。 */
const GITHUB_API_TIMEOUT_MS = 10_000;
/** 归档包下载超时（60s）。 */
const ARCHIVE_DOWNLOAD_TIMEOUT_MS = 60_000;

/** GitHub 仓库定位。 */
export interface GitHubRepoRef {
	/** 仓库所有者（组织或用户） */
	owner: string;
	/** 仓库名（不含 `.git`） */
	repo: string;
}

/** GitHub 最新 Release 中的插件压缩包资产信息。 */
export interface GitHubPluginRelease {
	/** Release 标签（如 `v0.2.0`） */
	tag: string;
	/** 规范化展示版本（去掉前导 `v`，如 `0.2.0`） */
	version: string;
	/** 选中的资产文件名 */
	assetName: string;
	/** 资产下载地址 */
	downloadUrl: string;
}

const VALID_SEGMENT = /^[A-Za-z0-9._-]+$/;

/**
 * 识别 `github:<owner>/<repo>`、`https://github.com/<owner>/<repo>(.git)` 与
 * `git:https://github.com/<owner>/<repo>(.git)` 格式。
 */
export function parseGitHubRepo(rawSource: string): GitHubRepoRef | undefined {
	const trimmed = rawSource.trim();
	const shortMatch = /^github:([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?\/?$/i.exec(trimmed);
	if (shortMatch?.[1] && shortMatch[2]) {
		return { owner: shortMatch[1], repo: shortMatch[2] };
	}
	const stripped = trimmed.startsWith("git:") ? trimmed.slice(4).trim() : trimmed;
	let url: URL;
	try {
		url = new URL(stripped);
	} catch {
		return undefined;
	}
	if (url.hostname.toLowerCase() !== "github.com") {
		return undefined;
	}
	const parts = url.pathname
		.split("/")
		.map((part) => part.trim())
		.filter((part) => part.length > 0);
	if (parts.length !== 2) {
		return undefined;
	}
	const owner = parts[0] ?? "";
	const repo = (parts[1] ?? "").replace(/\.git$/i, "");
	if (!VALID_SEGMENT.test(owner) || !VALID_SEGMENT.test(repo)) {
		return undefined;
	}
	return { owner, repo };
}

/** 判断来源字符串是否为直接的 `.tar.gz` / `.tgz` 归档 URL。 */
export function isArchiveUrl(rawSource: string): boolean {
	const trimmed = rawSource.trim();
	if (trimmed.startsWith("archive:")) {
		return /^https?:\/\//i.test(trimmed.slice("archive:".length).trim());
	}
	if (!/^https?:\/\//i.test(trimmed)) {
		return false;
	}
	try {
		const url = new URL(trimmed);
		return /\.(?:tar\.gz|tgz)$/i.test(url.pathname);
	} catch {
		return false;
	}
}

/** 去除 `archive:` 前缀并返回规范化 HTTP(S) URL。 */
export function normalizeArchiveUrl(rawSource: string): string {
	const trimmed = rawSource.trim();
	return trimmed.startsWith("archive:") ? trimmed.slice("archive:".length).trim() : trimmed;
}

function readTarString(buf: Buffer, offset: number, length: number): string {
	const slice = buf.subarray(offset, offset + length);
	const nul = slice.indexOf(0);
	return slice.subarray(0, nul >= 0 ? nul : length).toString("utf8");
}

function readTarOctal(buf: Buffer, offset: number, length: number): number {
	const text = readTarString(buf, offset, length).trim();
	if (text.length === 0) return 0;
	const parsed = Number.parseInt(text, 8);
	return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

function parsePaxPath(payload: Buffer): string | undefined {
	let pos = 0;
	while (pos < payload.length) {
		const space = payload.indexOf(0x20, pos);
		if (space < 0) break;
		const lenStr = payload.subarray(pos, space).toString("ascii");
		const recordLen = Number.parseInt(lenStr, 10);
		if (!Number.isFinite(recordLen) || recordLen <= 0 || pos + recordLen > payload.length) {
			break;
		}
		const record = payload.subarray(space + 1, pos + recordLen - 1).toString("utf8");
		if (record.startsWith("path=")) {
			return record.slice("path=".length);
		}
		pos += recordLen;
	}
	return undefined;
}

function isZeroBlock(buf: Buffer, offset: number): boolean {
	for (let i = 0; i < TAR_BLOCK_SIZE; i += 1) {
		if ((buf[offset + i] ?? 0) !== 0) return false;
	}
	return true;
}

function normalizeArchiveEntryPath(rawPath: string): string {
	const posix = rawPath.replaceAll("\\", "/").replace(/^\.\//, "").trim();
	if (posix.length === 0) return "";
	if (posix.startsWith("/") || /^[a-zA-Z]:/.test(posix)) {
		throw new Error(`Unsafe absolute path in plugin archive: ${rawPath}`);
	}
	const parts = posix.split("/").filter((part) => part.length > 0 && part !== ".");
	if (parts.some((part) => part === "..")) {
		throw new Error(`Unsafe traversal path in plugin archive: ${rawPath}`);
	}
	return parts.join("/");
}

interface ParsedArchiveFile {
	path: string;
	data: Buffer;
}

/** 若全部文件位于同一顶层目录且该目录下存在 `facet-plugin.json`，自动剥离顶层包裹目录。 */
function stripSingleWrapperDir(files: ParsedArchiveFile[]): ParsedArchiveFile[] {
	if (files.length === 0) return files;
	if (files.some((file) => file.path === "facet-plugin.json")) {
		return files;
	}
	const topSegments = new Set(files.map((file) => file.path.split("/")[0] ?? ""));
	if (topSegments.size !== 1) return files;
	const prefix = `${[...topSegments][0]}/`;
	if (!files.some((file) => file.path === `${prefix}facet-plugin.json`)) {
		return files;
	}
	return files.map((file) => ({ path: file.path.slice(prefix.length), data: file.data }));
}

/**
 * 安全解压 `.tar.gz` 字节缓冲到目标目录。
 *
 * - 支持 POSIX ustar `prefix`、PAX (`x`) 与 GNU LongLink (`L`) 长路径；
 * - 拒绝符号链接、硬链接、绝对路径与 `..` 路径穿越；
 * - 强制总解压字节数不超过 `maxBytes`。
 */
export async function extractTarGz(
	archiveBuffer: Buffer,
	targetDir: string,
	options: { maxBytes?: number } = {},
): Promise<void> {
	const maxBytes = options.maxBytes ?? DEFAULT_MAX_EXTRACTED_BYTES;
	const tar = gunzipSync(archiveBuffer, { maxOutputLength: maxBytes + TAR_BLOCK_SIZE * 64 });
	const files: ParsedArchiveFile[] = [];
	let totalExtracted = 0;
	let pendingPaxPath: string | undefined;
	let pendingLongPath: string | undefined;
	let offset = 0;

	while (offset + TAR_BLOCK_SIZE <= tar.length) {
		if (isZeroBlock(tar, offset)) {
			break;
		}
		const name = readTarString(tar, offset, 100);
		const size = readTarOctal(tar, offset + 124, 12);
		const typeFlag = String.fromCharCode(tar[offset + 156] ?? 0);
		const prefix = readTarString(tar, offset + 345, 155);
		const dataStart = offset + TAR_BLOCK_SIZE;
		const dataEnd = dataStart + size;
		if (dataEnd > tar.length) {
			throw new Error("Truncated tar archive entry");
		}
		const nextOffset = dataStart + Math.ceil(size / TAR_BLOCK_SIZE) * TAR_BLOCK_SIZE;

		if (typeFlag === "x") {
			pendingPaxPath = parsePaxPath(tar.subarray(dataStart, dataEnd));
			offset = nextOffset;
			continue;
		}
		if (typeFlag === "L") {
			const rawLong = tar.subarray(dataStart, dataEnd).toString("utf8");
			const nul = rawLong.indexOf("\0");
			pendingLongPath = nul >= 0 ? rawLong.slice(0, nul) : rawLong;
			offset = nextOffset;
			continue;
		}
		if (typeFlag === "g") {
			offset = nextOffset;
			continue;
		}

		const combinedName =
			pendingPaxPath ?? pendingLongPath ?? (prefix.length > 0 ? `${prefix}/${name}` : name);
		pendingPaxPath = undefined;
		pendingLongPath = undefined;

		if (typeFlag === "1" || typeFlag === "2") {
			throw new Error(`Links are not allowed in plugin archive: ${combinedName}`);
		}
		if (typeFlag === "5" || combinedName.endsWith("/")) {
			offset = nextOffset;
			continue;
		}
		// 仅接受普通文件（'0' 或 NUL）
		if (typeFlag !== "0" && typeFlag !== "\0") {
			offset = nextOffset;
			continue;
		}

		const relPath = normalizeArchiveEntryPath(combinedName);
		if (relPath.length === 0) {
			offset = nextOffset;
			continue;
		}
		totalExtracted += size;
		if (totalExtracted > maxBytes) {
			throw new Error(`Plugin archive exceeds extracted size limit (${String(maxBytes)} bytes)`);
		}
		files.push({ path: relPath, data: tar.subarray(dataStart, dataEnd) });
		offset = nextOffset;
	}

	const normalizedFiles = stripSingleWrapperDir(files);
	await mkdir(targetDir, { recursive: true });
	for (const file of normalizedFiles) {
		const destPath = resolveSafePluginPath(targetDir, file.path);
		await mkdir(dirname(destPath), { recursive: true });
		await writeFile(destPath, file.data);
	}
}

interface GitHubReleaseApiPayload {
	tag_name?: string;
	assets?: Array<{
		name?: string;
		browser_download_url?: string;
	}>;
}

/**
 * 查询指定 GitHub 仓库的最新 Release 并挑选适合插件安装的 `.tar.gz` / `.tgz` 资产。
 * 仓库尚未发布 Release（404）或没有归档资产时返回 `undefined`。
 */
export async function fetchLatestGitHubPluginRelease(
	owner: string,
	repo: string,
	fetchImpl: typeof fetch = fetch,
): Promise<GitHubPluginRelease | undefined> {
	const headers: Record<string, string> = {
		accept: "application/vnd.github+json",
		"user-agent": "facet-plugin-host",
	};
	const token = process.env.GITHUB_TOKEN?.trim();
	if (token) {
		headers.authorization = `Bearer ${token}`;
	}
	const url = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/releases/latest`;
	const response = await fetchImpl(url, {
		headers,
		signal: AbortSignal.timeout(GITHUB_API_TIMEOUT_MS),
	});
	if (response.status === 404) {
		return undefined;
	}
	if (!response.ok) {
		throw new Error(`GitHub Release query failed (HTTP ${String(response.status)})`);
	}
	const payload = (await response.json()) as GitHubReleaseApiPayload;
	const tag = payload.tag_name?.trim();
	if (!tag || !Array.isArray(payload.assets)) {
		return undefined;
	}
	const archiveAssets = payload.assets.filter(
		(asset) =>
			typeof asset.name === "string" &&
			typeof asset.browser_download_url === "string" &&
			/\.(?:tar\.gz|tgz)$/i.test(asset.name),
	);
	if (archiveAssets.length === 0) {
		return undefined;
	}
	const repoLower = repo.toLowerCase();
	const picked =
		archiveAssets.find((asset) => asset.name?.toLowerCase().includes(repoLower)) ??
		archiveAssets.find((asset) => asset.name?.toLowerCase().includes("plugin")) ??
		archiveAssets[0];
	if (!picked?.name || !picked.browser_download_url) {
		return undefined;
	}
	return {
		tag,
		version: tag.replace(/^v/i, ""),
		assetName: picked.name,
		downloadUrl: picked.browser_download_url,
	};
}

/** 下载插件归档包并在流式读取过程中执行字节上限保护。 */
export async function downloadPluginArchive(
	url: string,
	fetchImpl: typeof fetch = fetch,
	maxBytes: number = DEFAULT_MAX_ARCHIVE_BYTES,
): Promise<Buffer> {
	const response = await fetchImpl(url, {
		headers: { "user-agent": "facet-plugin-host" },
		signal: AbortSignal.timeout(ARCHIVE_DOWNLOAD_TIMEOUT_MS),
	});
	if (!response.ok) {
		throw new Error(`Failed to download plugin archive (HTTP ${String(response.status)})`);
	}
	const declaredLength = Number(response.headers.get("content-length") ?? 0);
	if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
		throw new Error(`Plugin archive exceeds download size limit (${String(maxBytes)} bytes)`);
	}
	if (response.body === null) {
		const data = Buffer.from(await response.arrayBuffer());
		if (data.length > maxBytes) {
			throw new Error(`Plugin archive exceeds download size limit (${String(maxBytes)} bytes)`);
		}
		return data;
	}
	const reader = response.body.getReader();
	const chunks: Uint8Array[] = [];
	let totalBytes = 0;
	try {
		while (true) {
			const { done, value } = await reader.read();
			if (done) {
				break;
			}
			totalBytes += value.byteLength;
			if (totalBytes > maxBytes) {
				await reader.cancel().catch(() => undefined);
				throw new Error(`Plugin archive exceeds download size limit (${String(maxBytes)} bytes)`);
			}
			chunks.push(value);
		}
	} finally {
		reader.releaseLock();
	}
	return Buffer.concat(chunks, totalBytes);
}
