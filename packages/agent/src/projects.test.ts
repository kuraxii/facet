import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, parse, sep } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { listSessionFiles, normalizeProjectPath } from "./projects.ts";

/**
 * 样本路径在主机上的写法。
 *
 * 会话头里的 cwd 由主机清理成本平台的写法，用例里统一用 POSIX 写法的样本，期望那一侧走
 * 同一个函数：Linux 上还是 `/work/a`，Windows 上是 `\work\a`。
 */
function at(path: string): string {
	return normalizeProjectPath(path);
}

let root: string;
let sessionsDir: string;

beforeEach(async () => {
	root = await mkdtemp(join(tmpdir(), "facet-projects-"));
	sessionsDir = join(root, "sessions");
	await mkdir(sessionsDir, { recursive: true });
});

afterEach(async () => {
	await rm(root, { recursive: true, force: true });
});

describe("列出会话文件", () => {
	it("一层项目目录与直接铺在根上的文件都收进来", async () => {
		const folder = join(sessionsDir, "--a--");
		await mkdir(folder, { recursive: true });
		await writeFile(join(folder, "s1.jsonl"), "{}\n", "utf8");
		await writeFile(join(sessionsDir, "loose.jsonl"), "{}\n", "utf8");
		// 伴生目录与散落的非会话文件不算
		await mkdir(join(sessionsDir, "--a--", "traces"), { recursive: true });
		await writeFile(join(sessionsDir, "notes.txt"), "x", "utf8");

		const files = await listSessionFiles(sessionsDir);
		expect(files.sort()).toEqual([join(folder, "s1.jsonl"), join(sessionsDir, "loose.jsonl")].sort());
	});

	it("会话根目录不存在时返回空", async () => {
		expect(await listSessionFiles(join(root, "missing"))).toEqual([]);
	});

	it("路径清理收拢重复斜杠与点段，末尾分隔符一并收掉", () => {
		expect(normalizeProjectPath("/work//a/./")).toBe(at("/work/a"));
		expect(normalizeProjectPath("/work/a/../b")).toBe(at("/work/b"));
		// 末尾分隔符本平台怎么写都收掉，根本身不动
		expect(normalizeProjectPath(`/work/a${sep}`)).toBe(at("/work/a"));
		const root = parse(process.cwd()).root;
		expect(normalizeProjectPath(root)).toBe(root);
		expect(normalizeProjectPath("")).toBe("");
	});
});
