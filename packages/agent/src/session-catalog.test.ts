/**
 * 会话清单缓存的测试。
 *
 * 覆盖目录列举、按 cwd 过滤、未变化文件不重读、文件消失后丢弃缓存与并发去重。
 */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { SessionCatalog } from "./session-catalog.ts";

const roots: string[] = [];

async function tempSessions(): Promise<string> {
	const dir = await mkdtemp(join(tmpdir(), "facet-catalog-"));
	roots.push(dir);
	return dir;
}

afterEach(async () => {
	await Promise.all(roots.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

/** 写一个会话文件，返回路径。 */
async function writeSession(
	sessionsDir: string,
	group: string,
	name: string,
	options: { cwd?: string; title?: string; text?: string } = {},
): Promise<string> {
	const dir = join(sessionsDir, group);
	await mkdir(dir, { recursive: true });
	const file = join(dir, `${name}.jsonl`);
	const cwd = options.cwd ?? "/work/a";
	const lines = [
		JSON.stringify({ type: "session", version: 3, id: name, timestamp: "2026-01-01T00:00:00.000Z", cwd }),
		JSON.stringify({
			type: "message",
			id: "m1",
			parentId: null,
			message: { role: "user", content: options.text },
		}),
	];
	if (options.title !== undefined) {
		lines.push(JSON.stringify({ type: "session_info", id: "si", parentId: null, name: options.title }));
	}
	await writeFile(file, `${lines.join("\n")}\n`, "utf8");
	return file;
}

describe("SessionCatalog", () => {
	it("文件没变过时复用缓存，不再读盘", async () => {
		const sessionsDir = await tempSessions();
		const catalog = new SessionCatalog();
		const file = await writeSession(sessionsDir, "--a--", "s1", { text: "你好" });
		const first = await catalog.summaryOf(file);
		// 缓存命中后仍能拿到同一份摘要
		const second = await catalog.summaryOf(file);
		expect(second).toBe(first);
		expect(first?.firstMessage).toBe("你好");
	});

	it("文件变了以后重读", async () => {
		const sessionsDir = await tempSessions();
		const file = await writeSession(sessionsDir, "--a--", "s1", { text: "旧内容" });
		const catalog = new SessionCatalog();
		const before = await catalog.summaryOf(file);
		await new Promise((resolve) => setTimeout(resolve, 10));
		await writeFile(
			file,
			`${JSON.stringify({ type: "session", version: 3, id: "s1", cwd: "/work/a" })}\n${JSON.stringify({
				type: "message",
				id: "m1",
				parentId: null,
				message: { role: "user", content: "新内容" },
			})}\n`,
			"utf8",
		);
		const after = await catalog.summaryOf(file);
		expect(after?.firstMessage).toBe("新内容");
		expect(after).not.toBe(before);
	});

	it("invalidate 之后重读", async () => {
		const sessionsDir = await tempSessions();
		const file = await writeSession(sessionsDir, "--a--", "s1", { text: "旧内容" });
		const catalog = new SessionCatalog();
		const before = await catalog.summaryOf(file);
		await writeFile(file, "文件被截断\n", "utf8");
		catalog.invalidate(file);
		const after = await catalog.summaryOf(file);
		expect(after).toBeUndefined();
		expect(before).toBeDefined();
	});

	it("文件消失后丢弃缓存并返回空", async () => {
		const sessionsDir = await tempSessions();
		const file = await writeSession(sessionsDir, "--a--", "s1", { text: "内容" });
		const catalog = new SessionCatalog();
		expect(await catalog.summaryOf(file)).toBeDefined();
		await rm(file);
		expect(await catalog.summaryOf(file)).toBeUndefined();
	});

	it("同一个文件同时只读一次", async () => {
		const sessionsDir = await tempSessions();
		const file = await writeSession(sessionsDir, "--a--", "s1", { text: "内容" });
		const catalog = new SessionCatalog();
		const [left, right] = await Promise.all([catalog.summaryOf(file), catalog.summaryOf(file)]);
		expect(left).toBe(right);
	});

	it("文件直接铺在会话目录里时也能列出", async () => {
		const sessionsDir = await tempSessions();
		await writeFile(
			join(sessionsDir, "flat.jsonl"),
			`${JSON.stringify({ type: "session", version: 3, id: "flat", cwd: "/work/a" })}\n${JSON.stringify({
				type: "message",
				id: "m1",
				parentId: null,
				message: { role: "user", content: "平铺的会话" },
			})}\n`,
			"utf8",
		);
		const catalog = new SessionCatalog();
		expect((await catalog.summaryOf(join(sessionsDir, "flat.jsonl")))?.id).toBe("flat");
	});

	it("文件不在时读不出摘要", async () => {
		const catalog = new SessionCatalog();
		expect(await catalog.summaryOf("/nonexistent/sessions/s1.jsonl")).toBeUndefined();
	});

	it("坏文件不进清单", async () => {
		const sessionsDir = await tempSessions();
		await mkdir(join(sessionsDir, "--a--"), { recursive: true });
		await writeFile(join(sessionsDir, "--a--", "bad.jsonl"), "not json\n", "utf8");
		const catalog = new SessionCatalog();
		expect(await catalog.summaryOf(join(sessionsDir, "--a--", "bad.jsonl"))).toBeUndefined();
	});
});
