import { mkdir, mkdtemp, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SessionSummary } from "@facet/protocol";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SessionBackfill } from "./session-backfill.ts";
import { SessionStore } from "./session-store.ts";

let dir: string;
let sessionsDir: string;
let store: SessionStore;
/** 每个会话文件对应的摘要，用例直接喂给补行任务 */
let summaries: Map<string, SessionSummary>;

beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), "facet-backfill-"));
	sessionsDir = join(dir, "sessions");
	await mkdir(sessionsDir);
	store = await SessionStore.open({ file: join(dir, "session.db") });
	summaries = new Map();
});

afterEach(async () => {
	await store.close();
	await rm(dir, { recursive: true, force: true });
});

/** 写一个会话文件，并把它的摘要登记进去。 */
async function session(folder: string, id: string, overrides: Partial<SessionSummary> = {}): Promise<string> {
	const target = join(sessionsDir, folder);
	await mkdir(target, { recursive: true });
	const file = join(target, `${id}.jsonl`);
	await writeFile(file, `${JSON.stringify({ type: "session", id })}\n`, "utf8");
	summaries.set(file, {
		id,
		path: file,
		cwd: "/work/a",
		name: `名字 ${id}`,
		parentSessionPath: undefined,
		created: 10,
		modified: 20,
		firstMessage: "首条消息",
		...overrides,
	});
	return file;
}

/** 建一个补行任务，批小一点顺便覆盖跨批推进。 */
function backfill(): SessionBackfill {
	return new SessionBackfill({
		sessionsDir,
		store,
		summaryOf: async (file) => summaries.get(file),
		batchSize: 2,
		pauseMs: 0,
	});
}

describe("迁移补行", () => {
	it("给每个会话补一行事件组", async () => {
		const first = await session("--a--", "s1");
		const second = await session("--b--", "s2", { cwd: "/work/b" });

		const result = await backfill().run();
		expect(result).toEqual({ total: 2, skipped: 0, written: 2, unreadable: 0 });
		expect(store.get("s1")?.path).toBe(first);
		expect(store.get("s1")?.name).toBe("名字 s1");
		expect(store.get("s1")?.lastActivityAt).toBe(20);
		expect(store.get("s2")?.cwd).toBe("/work/b");
		expect(store.get("s2")?.path).toBe(second);
		// 校正令牌按磁盘上的真实大小与写入时间记
		const info = await stat(first);
		expect(store.get("s1")?.size).toBe(info.size);
	});

	it("重跑跳过没变过的文件", async () => {
		await session("--a--", "s1");
		await backfill().run();
		const second = await backfill().run();
		expect(second).toEqual({ total: 1, skipped: 1, written: 0, unreadable: 0 });
	});

	it("文件改过只补那一个", async () => {
		const first = await session("--a--", "s1");
		await session("--b--", "s2");
		await backfill().run();
		await writeFile(first, `${JSON.stringify({ type: "session", id: "s1" })}\n{"more":1}\n`, "utf8");
		await utimes(first, new Date(), new Date(Date.now() + 5000));

		const result = await backfill().run();
		expect(result).toEqual({ total: 2, skipped: 1, written: 1, unreadable: 0 });
	});

	it("不覆盖已读水位这类用户意图", async () => {
		await session("--a--", "s1");
		store.write("s1", 640);
		await backfill().run();
		expect(store.get("s1")?.seenAt).toBe(640);
		expect(store.get("s1")?.name).toBe("名字 s1");
	});

	it("读不出摘要的文件跳过并记数", async () => {
		await session("--a--", "s1");
		const orphan = join(sessionsDir, "--a--", "broken.jsonl");
		await writeFile(orphan, "", "utf8");
		const result = await backfill().run();
		expect(result.total).toBe(2);
		expect(result.written).toBe(1);
		expect(result.unreadable).toBe(1);
	});

	it("停下来之后不再继续扫", async () => {
		await session("--a--", "s1");
		await session("--b--", "s2");
		const task = backfill();
		task.stop();
		const result = await task.run();
		expect(result.written).toBe(0);
	});
});
