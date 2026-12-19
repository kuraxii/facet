import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { hasPiConfig, piAgentsPromptFile, piConfigDir, writePiAgentsPrompt } from "./pi-sync.ts";

let home: string;

beforeEach(async () => {
	home = await mkdtemp(join(tmpdir(), "facet-pi-sync-"));
});

afterEach(async () => {
	await rm(home, { recursive: true, force: true });
});

describe("pi 全局指令同步", () => {
	it("以 ~/.pi 目录判断本机是否安装 pi", async () => {
		expect(hasPiConfig(home)).toBe(false);
		await expect(writePiAgentsPrompt("content", home)).rejects.toThrow("pi config directory not found");
		await mkdir(piConfigDir(home), { recursive: true });
		expect(hasPiConfig(home)).toBe(true);
	});

	it("把内容写入 ~/.pi/agent/AGENTS.md", async () => {
		await mkdir(piConfigDir(home), { recursive: true });
		const target = piAgentsPromptFile(home);
		expect(target).toBe(join(home, ".pi", "agent", "AGENTS.md"));
		await expect(writePiAgentsPrompt("GLOBAL_MARKER", home)).resolves.toBe(target);
		await expect(readFile(target, "utf8")).resolves.toBe("GLOBAL_MARKER");
	});
});
