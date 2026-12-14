/**
 * `@` 相对路径浏览与上级目录（`../`、`./`）解析。
 *
 * 纯逻辑模块，不依赖 Node `path` 或网络：支持 POSIX 与 Windows 路径风格，将 `@../foo/bar`
 * 拆成待列举目录前缀与过滤词，并把选中的相对路径反解为可供 `listDirectory` / `readFile`
 * 调用的 `(cwd, path)` 目标。
 */
import type { MentionCandidate } from "./mention-refs.ts";
import { MAX_MENTION_OPTIONS } from "./rich-editor/composer-triggers.ts";

/** 目录动态列举返回的单条项。 */
export interface MentionDirEntry {
	/** 目录或文件名（不含路径前缀） */
	readonly name: string;
	/** 条目类型 */
	readonly kind: "file" | "directory";
}

/** 识别出的相对路径 `@` 查询。 */
export interface RelativeMentionQuery {
	/** 相对当前工作区的目录前缀（以 `/` 结尾，如 `../`、`../../foo/`、`./src/`；`..` 尚未跟斜杠时为空串） */
	readonly dirPrefix: string;
	/** 最后一个 `/` 之后的过滤词 */
	readonly filter: string;
	/** 仅输入了 `..` 尚未输入 `/` 时为 true，本地直接给出 `../` 导航项 */
	readonly isParentPrefixOnly: boolean;
}

/**
 * 判断 `@` 后的查询串是否处于相对路径浏览模式（`..`、`../...`、`./...`）。
 *
 * 普通关键词与工作区内子路径（如 `src/app`）返回 `null`，继续走原有全工作区模糊补全。
 */
export function parseRelativeMentionQuery(query: string): RelativeMentionQuery | null {
	if (query === "..") {
		return { dirPrefix: "", filter: "..", isParentPrefixOnly: true };
	}
	if (!query.startsWith("../") && !query.startsWith("./")) {
		return null;
	}
	const slash = query.lastIndexOf("/");
	return {
		dirPrefix: query.slice(0, slash + 1),
		filter: query.slice(slash + 1),
		isParentPrefixOnly: false,
	};
}

/** 拆出绝对路径的根前缀（POSIX `/` 或 Windows `C:/` / `//host/share/`）与各段目录。 */
function splitAbsolutePath(absPath: string):
	| {
			readonly root: string;
			readonly sep: "/" | "\\";
			readonly segments: string[];
	  }
	| undefined {
	const trimmed = absPath.trim();
	if (trimmed.length === 0) {
		return undefined;
	}
	const useBackslash = trimmed.includes("\\") && !trimmed.includes("/");
	const normalized = trimmed.replaceAll("\\", "/");
	const winDrive = /^([A-Za-z]:)(\/.*)?$/.exec(normalized);
	if (winDrive !== null) {
		const drive = winDrive[1] as string;
		const rest = winDrive[2] ?? "/";
		const segments = rest.split("/").filter((part) => part.length > 0 && part !== ".");
		return { root: `${drive}/`, sep: useBackslash ? "\\" : "/", segments };
	}
	if (normalized.startsWith("/")) {
		const segments = normalized.split("/").filter((part) => part.length > 0 && part !== ".");
		return { root: "/", sep: "/", segments };
	}
	return undefined;
}

function joinAbsolutePath(root: string, sep: "/" | "\\", segments: readonly string[]): string {
	if (segments.length === 0) {
		return sep === "\\" ? root.replaceAll("/", "\\") : root;
	}
	const joined = `${root}${segments.join("/")}`;
	return sep === "\\" ? joined.replaceAll("/", "\\") : joined;
}

/**
 * 基于当前会话目录 `cwd` 解析相对目录前缀（如 `../`、`../../repo/src/`），返回绝对目录路径。
 *
 * 向上越过文件系统根时停在根目录自身。`cwd` 非绝对路径时返回 `undefined`。
 */
export function resolveRelativeDirectory(cwd: string, dirPrefix: string): string | undefined {
	const base = splitAbsolutePath(cwd);
	if (base === undefined) {
		return undefined;
	}
	const stack = [...base.segments];
	const parts = dirPrefix.replaceAll("\\", "/").split("/");
	for (const part of parts) {
		if (part.length === 0 || part === ".") {
			continue;
		}
		if (part === "..") {
			if (stack.length > 0) {
				stack.pop();
			}
			continue;
		}
		stack.push(part);
	}
	return joinAbsolutePath(base.root, base.sep, stack);
}

/**
 * 基于当前会话目录 `cwd` 解析相对文件路径（如 `../website/package.json`），返回规范化后的绝对路径。
 *
 * 仅对向上越出工作区的 `../` 路径转绝对路径；`cwd` 缺失或非绝对路径时原样返回。
 */
export function resolveRelativeFilePath(cwd: string | undefined, relPath: string): string {
	if (cwd === undefined || !relPath.startsWith("../")) {
		return relPath;
	}
	const normalized = relPath.replaceAll("\\", "/");
	const slash = normalized.lastIndexOf("/");
	const dirPrefix = slash < 0 ? "" : normalized.slice(0, slash + 1);
	const fileName = slash < 0 ? normalized : normalized.slice(slash + 1);
	if (fileName.length === 0) {
		return relPath;
	}
	const resolvedDir = resolveRelativeDirectory(cwd, dirPrefix);
	if (resolvedDir === undefined) {
		return relPath;
	}
	const sep = resolvedDir.includes("\\") && !resolvedDir.includes("/") ? "\\" : "/";
	return resolvedDir.endsWith(sep) ? `${resolvedDir}${fileName}` : `${resolvedDir}${sep}${fileName}`;
}

/**
 * 将 `@` 胶囊上的文件路径转为适合 `openFile(cwd, path)` 打开的 `(cwd, path)` 对。
 *
 * 工作区外的绝对路径与相对路径（`../...`、`./...`）按所在父目录拆开，使右栏预览仍能命中
 * `readFile` 边界校验；工作区内相对路径原样返回。
 */
export function resolveMentionOpenTarget(
	cwd: string,
	filePath: string,
): { readonly cwd: string; readonly path: string } {
	const isAbs = filePath.startsWith("/") || /^[A-Za-z]:[\\/]/.test(filePath);
	if (isAbs) {
		const base = splitAbsolutePath(filePath);
		if (base === undefined || base.segments.length === 0) {
			return { cwd, path: filePath };
		}
		const fileName = base.segments[base.segments.length - 1] as string;
		const parentDir = joinAbsolutePath(base.root, base.sep, base.segments.slice(0, -1));
		return { cwd: parentDir, path: fileName };
	}
	if (!filePath.startsWith("../") && !filePath.startsWith("./")) {
		return { cwd, path: filePath };
	}
	const normalized = filePath.replaceAll("\\", "/");
	const slash = normalized.lastIndexOf("/");
	const dirPrefix = slash < 0 ? "" : normalized.slice(0, slash + 1);
	const fileName = slash < 0 ? normalized : normalized.slice(slash + 1);
	if (fileName.length === 0) {
		return { cwd, path: filePath };
	}
	const resolvedDir = resolveRelativeDirectory(cwd, dirPrefix);
	if (resolvedDir === undefined) {
		return { cwd, path: filePath };
	}
	return { cwd: resolvedDir, path: fileName };
}

/** 构造「返回上一级目录」导航候选项。 */
export function parentDirectoryCandidate(dirPrefix: string): MentionCandidate {
	const insertText = `${dirPrefix}../`;
	return {
		key: `dir:${insertText}`,
		insertText,
		label: "../",
		detail: dirPrefix,
		title: insertText,
		source: "directory",
		isDirectory: true,
	};
}

/**
 * 将某层目录列举结果按过滤词组装成有序 `@` 候选项。
 *
 * 目录排在文件之前；过滤词为空或前缀命中 `..` 时把 `../` 置于最前，方便连续向上翻目录。
 * 当传入 `cwd` 且目录前缀为 `../` 向上路径时，文件项的 `insertText` 会解析为绝对路径，
 * 避免 worktree、切换目录或外部 ACP Agent 对相对 `../` 产生歧义。
 */
export function buildDirectoryMentionCandidates(
	dirPrefix: string,
	entries: readonly MentionDirEntry[],
	filter: string,
	cwd?: string,
): MentionCandidate[] {
	const needle = filter.trim().toLowerCase();
	const prefixDirs: MentionCandidate[] = [];
	const containsDirs: MentionCandidate[] = [];
	const prefixFiles: MentionCandidate[] = [];
	const containsFiles: MentionCandidate[] = [];

	if (needle.length === 0 || "..".startsWith(needle)) {
		prefixDirs.push(parentDirectoryCandidate(dirPrefix));
	}

	for (const entry of entries) {
		const lower = entry.name.toLowerCase();
		const isPrefix = needle.length === 0 || lower.startsWith(needle);
		const isContains = !isPrefix && lower.includes(needle);
		if (!isPrefix && !isContains) {
			continue;
		}
		if (entry.kind === "directory") {
			const insertText = `${dirPrefix}${entry.name}/`;
			const candidate: MentionCandidate = {
				key: `dir:${insertText}`,
				insertText,
				label: `${entry.name}/`,
				detail: dirPrefix,
				title: insertText,
				source: "directory",
				isDirectory: true,
			};
			(isPrefix ? prefixDirs : containsDirs).push(candidate);
		} else {
			const rawRelPath = `${dirPrefix}${entry.name}`;
			const resolvedPath = resolveRelativeFilePath(cwd, rawRelPath);
			const candidate: MentionCandidate = {
				key: `relfile:${resolvedPath}`,
				insertText: resolvedPath,
				label: entry.name,
				detail: dirPrefix,
				title: resolvedPath,
				source: "workspace",
				openablePath: resolvedPath,
			};
			(isPrefix ? prefixFiles : containsFiles).push(candidate);
		}
	}

	return [...prefixDirs, ...prefixFiles, ...containsDirs, ...containsFiles].slice(0, MAX_MENTION_OPTIONS);
}
