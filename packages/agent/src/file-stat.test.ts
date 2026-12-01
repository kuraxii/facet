import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { collectFileStatsForRefs, inspectFileLineMeta } from "./file-stat.ts";

describe("文件行数与体积熔断探测", () => {
	let dir: string;

	beforeEach(async () => {
		dir = await mkdtemp(join(tmpdir(), "facet-file-stat-"));
	});

	afterEach(async () => {
		await rm(dir, { recursive: true, force: true });
	});

	it("精确统计空文件、有尾随换行和无尾随换行的文本行数", async () => {
		await writeFile(join(dir, "empty.txt"), "");
		await writeFile(join(dir, "trailing.txt"), "a\nb\nc\n");
		await writeFile(join(dir, "no-trailing.txt"), "a\nb\nc");

		expect(await inspectFileLineMeta("empty.txt", dir)).toEqual({ lines: 0, bytes: 0 });
		expect(await inspectFileLineMeta("trailing.txt", dir)).toEqual({ lines: 3, bytes: 6 });
		expect(await inspectFileLineMeta("no-trailing.txt", dir)).toEqual({ lines: 3, bytes: 5 });
	});

	it("超过阈值时不扫全文，退化为仅返回 bytes", async () => {
		const bigPath = join(dir, "big.log");
		await writeFile(bigPath, `${"line\n".repeat(100)}`);
		const meta = await inspectFileLineMeta(bigPath, dir, { maxBytes: 128 });
		expect(meta).toEqual({ bytes: 500 });
		expect(meta?.lines).toBeUndefined();
	});

	it("头部包含空字节的二进制文件直接标记 binary: true", async () => {
		const binPath = join(dir, "bin.dat");
		await writeFile(binPath, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01, 0x02]));
		const meta = await inspectFileLineMeta("bin.dat", dir);
		expect(meta).toEqual({ binary: true, bytes: 7 });
	});

	it("目录或不存在的文件安全返回 undefined，批量收集保留各自 path 键", async () => {
		await writeFile(join(dir, "ok.ts"), "export const x = 1;\n");
		expect(await inspectFileLineMeta(dir, dir)).toBeUndefined();
		expect(await inspectFileLineMeta("missing.ts", dir)).toBeUndefined();

		const stats = await collectFileStatsForRefs(
			[
				{ kind: "file", path: "ok.ts" },
				{ kind: "file-comment", path: "missing.ts", body: "ignored" },
				{ kind: "note", origin: "host", label: "x", subject: "y" },
			],
			dir,
		);
		expect(stats.get("ok.ts")).toEqual({ lines: 1, bytes: 20 });
		expect(stats.has("missing.ts")).toBe(false);
	});
});
