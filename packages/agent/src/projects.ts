/**
 * 会话目录里的路径工具与文件列举。
 *
 * 会话目录名是工作目录编码后的结果，不能反推路径；这里不再扫描会话头把目录收集成项目清单，
 * 侧栏要的「打开过的目录」由端按会话摘要现算（见 `docs/session-lifecycle.md`）。剩下的只有
 * 比对目录时用的规范化与按目录列出会话文件。
 */
import type { Dirent } from "node:fs";
import { readdir } from "node:fs/promises";
import { join, normalize, parse } from "node:path";

/**
 * 清理目录路径:收拢重复斜杠以及 `.`、`..`,去掉末尾分隔符。空串原样返回。
 *
 * 末尾分隔符两种写法都去:POSIX 的 `/` 与 Windows 的反斜杠。`normalize()` 在 Windows 上把
 * 重复斜杠并成反斜杠、却保留末尾那一个,只判 `/` 的话 `C:/work/` 与 `C:/work` 会被算成两个
 * 目录,同一份清单里就能出现两条。两者各自的根(`/`、`C:/`)不动。
 */
export function normalizeProjectPath(cwd: string): string {
	if (cwd.length === 0) {
		return "";
	}
	const normalized = normalize(cwd);
	if (normalized.length <= parse(normalized).root.length) {
		return normalized;
	}
	return TRAILING_SEPARATOR.test(normalized) ? normalized.slice(0, -1) : normalized;
}

/** 末尾分隔符:POSIX 的斜杠或 Windows 的反斜杠。 */
const TRAILING_SEPARATOR = /[\\/]$/;

/**
 * 列出会话目录里的会话文件。
 *
 * 缺省布局是一层项目目录，会话文件在子目录里；指定了会话目录时文件可能直接铺在根
 * 上，两种都收进来。
 */
export async function listSessionFiles(sessionsDir: string): Promise<string[]> {
	let entries: Dirent[];
	try {
		entries = await readdir(sessionsDir, { withFileTypes: true });
	} catch {
		return [];
	}
	const files: string[] = [];
	for (const entry of entries) {
		if (entry.isFile() && entry.name.endsWith(".jsonl")) {
			files.push(join(sessionsDir, entry.name));
			continue;
		}
		// 会话目录是真实目录或指向它的符号链接，其余条目不是会话
		if (!entry.isDirectory() && !entry.isSymbolicLink()) {
			continue;
		}
		const dir = join(sessionsDir, entry.name);
		let names: string[];
		try {
			names = await readdir(dir);
		} catch {
			continue;
		}
		for (const name of names) {
			if (name.endsWith(".jsonl")) {
				files.push(join(dir, name));
			}
		}
	}
	return files;
}
