import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
	DEFAULT_SUMMARY_PROMPT,
	loadSessionNamesConfig,
	normalizeSessionName,
	parseSessionNameModelSpec,
	SessionAutoNamer,
	type SessionAutoNamerOptions,
	sessionNamesConfigPath,
} from "./session-auto-name.ts";

const roots: string[] = [];

async function tempDir(): Promise<string> {
	const root = await mkdtemp(join(tmpdir(), "facet-session-auto-name-"));
	roots.push(root);
	return root;
}

/** 在临时 agentDir 里写一份命名配置。 */
async function writeConfig(agentDir: string, body: Record<string, unknown>): Promise<void> {
	await mkdir(agentDir, { recursive: true });
	await writeFile(sessionNamesConfigPath(agentDir), JSON.stringify(body), "utf8");
}

/** 写一份最小会话文件：头部 + 可选分叉来源 + 一条用户消息。 */
async function writeSessionFile(
	dir: string,
	options: { parentSession?: string; sessionName?: string; userText?: string } = {},
): Promise<string> {
	const file = join(dir, "s1.jsonl");
	const header: Record<string, unknown> = {
		type: "session",
		id: "s1",
		cwd: "/work",
		timestamp: "2026-01-01T00:00:00.000Z",
	};
	if (options.parentSession !== undefined) {
		header.parentSession = options.parentSession;
	}
	const lines = [JSON.stringify(header)];
	if (options.sessionName !== undefined) {
		lines.push(JSON.stringify({ type: "session_info", id: "si1", name: options.sessionName }));
	}
	lines.push(
		JSON.stringify({
			type: "message",
			id: "m1",
			message: {
				role: "user",
				content: [{ type: "text", text: options.userText ?? "Fix login" }],
			},
		}),
	);
	await writeFile(file, `${lines.join("\n")}\n`, "utf8");
	return file;
}

afterEach(async () => {
	await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("session names 配置", () => {
	it("首次读取创建默认配置", async () => {
		const path = sessionNamesConfigPath(await tempDir());
		expect(loadSessionNamesConfig(path)).toEqual({
			model: null,
			autoNameNewSessions: true,
			summaryPrompt: DEFAULT_SUMMARY_PROMPT,
			maxNameLength: 30,
		});
		const written = JSON.parse(await readFile(path, "utf8")) as { autoNameNewSessions: boolean };
		expect(written.autoNameNewSessions).toBe(true);
	});

	it("旧 overwrite 值按开启处理，非法长度截到 100，模型按第一个斜杠解析", async () => {
		const agentDir = await tempDir();
		await mkdir(agentDir, { recursive: true });
		const path = sessionNamesConfigPath(agentDir);
		await writeFile(
			path,
			JSON.stringify({
				model: " provider/model/with/slash ",
				autoNameNewSessions: "overwrite",
				summaryPrompt: " Use Chinese. ",
				maxNameLength: 500,
			}),
			"utf8",
		);
		const config = loadSessionNamesConfig(path);
		expect(config).toMatchObject({
			model: "provider/model/with/slash",
			autoNameNewSessions: true,
			summaryPrompt: " Use Chinese. ",
			maxNameLength: 100,
		});
		expect(parseSessionNameModelSpec(config.model)).toEqual({
			provider: "provider",
			id: "model/with/slash",
		});
		expect(parseSessionNameModelSpec("bad")).toBeUndefined();
		expect(parseSessionNameModelSpec(null)).toBeUndefined();
	});

	it("清理名字的引号、列表符号、换行并截断", () => {
		expect(normalizeSessionName('  "  Fix login  "  ', 30)).toBe("Fix login");
		expect(normalizeSessionName("- first line\nsecond line", 30)).toBe("first line second line");
		expect(normalizeSessionName("   ", 30)).toBeUndefined();
		expect(normalizeSessionName("abcdefgh", 5)).toBe("abcde");
	});
});

describe("SessionAutoNamer", () => {
	it("普通新会话首轮后生成并写回名字，同时带上配置模型与当前模型候选", async () => {
		const dir = await tempDir();
		const agentDir = join(dir, "agent");
		await writeConfig(agentDir, { model: "p/m", autoNameNewSessions: true });
		const file = await writeSessionFile(dir);
		const requests: Parameters<SessionAutoNamerOptions["generate"]>[0][] = [];
		const renames: Array<{ file: string; name: string }> = [];
		const namer = new SessionAutoNamer({
			agentDir,
			generate: async (input) => {
				requests.push(input);
				return '  "Fix login"  ';
			},
			modelOf: () => ({ provider: "s", id: "m" }),
			nameOf: () => undefined,
			skip: () => false,
			rename: async (target, name) => void renames.push({ file: target, name }),
		});
		await namer.noteTurnFinished(file);
		expect(requests).toHaveLength(1);
		expect(requests[0]?.source).toBe("Fix login");
		expect(requests[0]?.models).toEqual([
			{ provider: "p", id: "m" },
			{ provider: "s", id: "m" },
		]);
		expect(renames).toEqual([{ file, name: "Fix login" }]);
	});

	it("分叉会话、已有名字、关闭配置与自动化会话都跳过", async () => {
		const dir = await tempDir();
		const agentDir = join(dir, "agent");
		await writeConfig(agentDir, { autoNameNewSessions: true });
		let generated = 0;
		const base = {
			agentDir,
			generate: async () => {
				generated += 1;
				return "Name";
			},
			modelOf: () => ({ provider: "s", id: "m" }),
			nameOf: () => undefined,
			skip: () => false,
			rename: async () => {},
		} satisfies SessionAutoNamerOptions;
		const forkFile = await writeSessionFile(dir, { parentSession: join(dir, "parent.jsonl") });
		await new SessionAutoNamer(base).noteTurnFinished(forkFile);
		expect(generated).toBe(0);

		const namedFile = await writeSessionFile(dir, { sessionName: "Existing" });
		await new SessionAutoNamer(base).noteTurnFinished(namedFile);
		expect(generated).toBe(0);

		const plainFile = await writeSessionFile(dir);
		await new SessionAutoNamer({ ...base, skip: () => true }).noteTurnFinished(plainFile);
		expect(generated).toBe(0);

		const disabledDir = join(dir, "disabled");
		await writeConfig(disabledDir, { autoNameNewSessions: false });
		await new SessionAutoNamer({ ...base, agentDir: disabledDir }).noteTurnFinished(plainFile);
		expect(generated).toBe(0);
	});

	it("生成期间用户手动改名时不覆盖", async () => {
		const dir = await tempDir();
		const agentDir = join(dir, "agent");
		await writeConfig(agentDir, { autoNameNewSessions: true });
		const file = await writeSessionFile(dir);
		let nameChecks = 0;
		let renamed = 0;
		const namer = new SessionAutoNamer({
			agentDir,
			generate: async () => "Generated",
			modelOf: () => ({ provider: "s", id: "m" }),
			nameOf: () => {
				nameChecks += 1;
				return nameChecks >= 2 ? "Manual name" : undefined;
			},
			skip: () => false,
			rename: async () => {
				renamed += 1;
			},
		});
		await namer.noteTurnFinished(file);
		expect(renamed).toBe(0);
	});
});
