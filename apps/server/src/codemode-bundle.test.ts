/**
 * `scripts/build-server.mjs` 的 codemode worker 打包契约与冒烟测试。
 *
 * 确保升级 `@earendil-works/pi-coding-agent` 后，入口路径、文件名约定以及
 * `data:` URL Worker 加载兼容性不会静默漂移。
 */
import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import { describe, expect, it } from "vitest";
import {
	bundleCodemodeWorker,
	CODEMODE_WORKER_ENTRY,
	CODEMODE_WORKER_FILENAME,
	// @ts-expect-error build-server.mjs 是仓库根打包脚本，不单独提供 .d.ts
} from "../../../scripts/build-server.mjs";

const repoRoot = fileURLToPath(new URL("../../..", import.meta.url));

describe("codemode worker 打包契约", () => {
	it("pi-coding-agent bundled-node 约定与打包脚本一致", () => {
		expect(existsSync(CODEMODE_WORKER_ENTRY)).toBe(true);
		const configSource = readFileSync(
			join(repoRoot, "node_modules", "@earendil-works", "pi-coding-agent", "dist", "config.js"),
			"utf8",
		);
		expect(configSource).toContain(`./${CODEMODE_WORKER_FILENAME}`);
	});

	it("产出的单文件无 import.meta 与 createRequire，且能以 data URL 启动 Worker", async () => {
		const dir = await mkdtemp(join(tmpdir(), "facet-codemode-worker-"));
		const outfile = join(dir, CODEMODE_WORKER_FILENAME);
		try {
			await bundleCodemodeWorker(CODEMODE_WORKER_ENTRY, outfile);
			const code = await readFile(outfile, "utf8");
			expect(code.length).toBeGreaterThan(0);
			expect(code).not.toContain("import.meta");
			expect(code).not.toContain("createRequire");

			const imports = [...code.matchAll(/^import\b.*$/gm)].map((match) => match[0]);
			expect(imports.length).toBeGreaterThan(0);
			for (const line of imports) {
				expect(line).toContain('"node:worker_threads"');
			}

			const dataUrl = new URL(`data:text/javascript;base64,${Buffer.from(code).toString("base64")}`);
			const worker = new Worker(dataUrl, {
				workerData: { interrupt: new SharedArrayBuffer(4), wasm: new Uint8Array() },
			});
			try {
				const message = await new Promise<unknown>((resolve, reject) => {
					worker.once("message", resolve);
					worker.once("error", reject);
				});
				expect(message).toBeDefined();
			} finally {
				await worker.terminate();
			}
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	});
});
