/**
 * `@` 补全用的文件清单。
 *
 * 目录树是惰性的：点开哪层才取哪层，输入区却要一份能立刻过滤的列表。所以这里按预算把
 * 项目走一遍：跳过依赖与构建目录，最多收这么多条、最深这么几层——够 `@` 用，也不至于
 * 让主机去翻整棵树。取不到的那一层直接跳过，不因为一个目录失败就让整份清单消失。
 */
import type { SessionClient } from "@facet/client-core";
import type { FileEntry } from "@facet/protocol";
import { type MentionDirEntry, resolveRelativeDirectory } from "@facet/ui";
import { useCallback, useEffect, useRef, useState } from "react";

/** 清单最多收多少条文件路径。 */
export const MENTION_FILE_LIMIT = 400;

/** 最多往下走几层目录（根目录算第 0 层）。 */
export const MENTION_MAX_DEPTH = 3;

/** 不往里走的目录名：依赖、构建产物、虚拟环境与缓存，`@` 用不上它们。 */
export const MENTION_SKIP_DIRS: readonly string[] = [
	".git",
	".next",
	".turbo",
	".venv",
	"build",
	"coverage",
	"dist",
	"node_modules",
	"out",
	"target",
];

/** 目录名的最后一段。 */
function dirName(path: string): string {
	const cut = path.lastIndexOf("/");
	return cut < 0 ? path : path.slice(cut + 1);
}

/** 这一层还要不要继续往下走：太深或命中跳过表都不走。 */
export function shouldWalkMentionDir(path: string, depth: number): boolean {
	return depth < MENTION_MAX_DEPTH && !MENTION_SKIP_DIRS.includes(dirName(path));
}

/** 取一层目录；失败时给空表，让调用方照常往下走。 */
async function listSafely(
	client: Pick<SessionClient, "listDirectory">,
	cwd: string,
	path: string,
): Promise<FileEntry[]> {
	try {
		return await client.listDirectory(cwd, path);
	} catch {
		return [];
	}
}

/**
 * 按预算走一遍项目根，收文件路径。
 *
 * 广度优先：先收根目录这一层的文件，再逐层往下，所以预算用完时手里是「浅层的全部 + 深层的
 * 一部分」，比一头扎进某个深层目录更有用。
 */
export async function collectMentionFiles(
	client: Pick<SessionClient, "listDirectory">,
	cwd: string,
): Promise<string[]> {
	const files: string[] = [];
	const queue: { path: string; depth: number }[] = [{ path: "", depth: 0 }];
	while (queue.length > 0 && files.length < MENTION_FILE_LIMIT) {
		const next = queue.shift();
		if (next === undefined) {
			break;
		}
		for (const entry of await listSafely(client, cwd, next.path)) {
			if (files.length >= MENTION_FILE_LIMIT) {
				break;
			}
			if (entry.kind === "directory") {
				if (shouldWalkMentionDir(entry.path, next.depth + 1)) {
					queue.push({ path: entry.path, depth: next.depth + 1 });
				}
				continue;
			}
			files.push(entry.path);
		}
	}
	return files;
}

export interface UseMentionFilesOptions {
	/** 主机连接是否已就绪；未就绪时跳过请求并在就绪后自动拉取 */
	readonly enabled?: boolean;
	/** 重连代次，重连后主动刷新文件清单 */
	readonly epoch?: number;
}

/** `useMentionFiles` 的返回值。 */
export interface UseMentionFilesResult {
	/** 当前会话目录下的文件路径，`@` 菜单按它过滤 */
	readonly files: readonly string[];
	/** 重新走一遍目录并写回新结果；文件在磁盘上变动后由输入区在 `@` 菜单打开时调用 */
	readonly refresh: () => void;
}

/**
 * 当前会话目录下的文件清单。
 *
 * 跟着目录与主机连接就绪状态走：启动时目录先于握手到达、或断线重连后都会在就绪那一刻
 * 自动补拉，`@` 打开菜单时读的是现成的那份。清单只在挂载、目录、就绪状态与重连代次变化时
 * 自动重取，磁盘上改名或新增的文件由 `refresh` 按需补拉。
 */
export function useMentionFiles(
	client: Pick<SessionClient, "listDirectory">,
	cwd: string | undefined,
	options: UseMentionFilesOptions = {},
): UseMentionFilesResult {
	const { enabled = true, epoch = 0 } = options;
	const [files, setFiles] = useState<readonly string[]>([]);
	const inputRef = useRef({ client, cwd, enabled });
	inputRef.current = { client, cwd, enabled };
	/** 最近一次发出的请求编号，用来判断回来的结果是不是当前这次要的 */
	const requestRef = useRef(0);

	const load = useCallback(
		(
			targetClient: Pick<SessionClient, "listDirectory">,
			targetCwd: string | undefined,
			targetEnabled: boolean,
		): void => {
			requestRef.current += 1;
			const request = requestRef.current;
			if (targetCwd === undefined || !targetEnabled) {
				return;
			}
			void collectMentionFiles(targetClient, targetCwd).then((next) => {
				if (requestRef.current === request) {
					setFiles(next);
				}
			});
		},
		[],
	);

	const refresh = useCallback(() => {
		const current = inputRef.current;
		load(current.client, current.cwd, current.enabled);
	}, [load]);

	useEffect(() => {
		if (cwd === undefined) {
			setFiles([]);
		}
		void epoch;
		load(client, cwd, enabled);
		return () => {
			// 目录、就绪状态或连接换掉之后，还在路上的结果不再写入
			requestRef.current += 1;
		};
	}, [client, cwd, enabled, epoch, load]);

	return { files, refresh };
}

/**
 * 为 `@../`、`@./` 相对路径补全提供按目录动态列举函数（带同会话目录内存缓存）。
 *
 * 将相对目录前缀解析成绝对路径后直接复用 `client.listDirectory(targetDir, "")`，不放宽
 * 服务端单次列举的路径穿越边界，同时支持访问上级及兄弟目录。
 */
export function useMentionDirectoryLister(
	client: Pick<SessionClient, "listDirectory">,
	cwd: string | undefined,
	options: UseMentionFilesOptions = {},
): ((dirPrefix: string) => Promise<readonly MentionDirEntry[]>) | undefined {
	const { enabled = true, epoch = 0 } = options;
	const cacheRef = useRef(new Map<string, readonly MentionDirEntry[]>());

	useEffect(() => {
		void cwd;
		void epoch;
		cacheRef.current.clear();
	}, [cwd, epoch]);

	const listDir = useCallback(
		async (dirPrefix: string): Promise<readonly MentionDirEntry[]> => {
			if (cwd === undefined || !enabled) {
				return [];
			}
			const targetDir = resolveRelativeDirectory(cwd, dirPrefix);
			if (targetDir === undefined) {
				return [];
			}
			const cached = cacheRef.current.get(targetDir);
			if (cached !== undefined) {
				return cached;
			}
			const entries = (await listSafely(client, targetDir, "")).map(
				(entry): MentionDirEntry => ({
					name: entry.name,
					kind: entry.kind,
				}),
			);
			cacheRef.current.set(targetDir, entries);
			return entries;
		},
		[client, cwd, enabled],
	);

	return cwd === undefined ? undefined : listDir;
}
