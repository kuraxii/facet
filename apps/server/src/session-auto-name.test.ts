import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	type AgentDefaults,
	DEFAULT_SESSION_AUTO_NAME_SETTINGS,
	normalizeSessionAutoNameSettings,
	type SessionAutoNameSettings,
} from "@facet/protocol";
import { afterEach, describe, expect, it } from "vitest";
import {
	DEFAULT_MANUAL_RENAME_PROMPT,
	DEFAULT_SUMMARY_PROMPT,
	normalizeSessionName,
	parseSessionNameModelSpec,
	SessionAutoNamer,
	type SessionAutoNamerOptions,
} from "./session-auto-name.ts";

const roots: string[] = [];

async function tempDir(): Promise<string> {
	const root = await mkdtemp(join(tmpdir(), "facet-session-auto-name-"));
	roots.push(root);
	return root;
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

const DEFAULT_AGENT_DEFAULTS: AgentDefaults = {
	initialModel: { provider: "facet-default", id: "m-default" },
	initialThinkingLevel: "medium",
	autoCompaction: true,
};

function makeConfig(patch: Partial<SessionAutoNameSettings> = {}): SessionAutoNameSettings {
	return { ...DEFAULT_SESSION_AUTO_NAME_SETTINGS, ...patch };
}

afterEach(async () => {
	await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("session autoName 设置与规范化", () => {
	it("缺省设置默认开启，模型与思考均跟随 Facet 默认值", () => {
		expect(normalizeSessionAutoNameSettings(undefined)).toEqual({
			enabled: true,
			model: "",
			thinkingLevel: "",
			summaryPrompt: "",
			maxNameLength: 30,
		});
	});

	it("校验模型解析、非法思考档位与长度边界", () => {
		expect(
			normalizeSessionAutoNameSettings({
				enabled: false,
				model: " provider/model/with/slash ",
				thinkingLevel: "invalid",
				summaryPrompt: " Use Chinese. ",
				maxNameLength: 500,
			}),
		).toEqual({
			enabled: false,
			model: "provider/model/with/slash",
			thinkingLevel: "",
			summaryPrompt: "Use Chinese.",
			maxNameLength: 100,
		});
		expect(normalizeSessionAutoNameSettings({ maxNameLength: 2 }).maxNameLength).toBe(10);
		expect(parseSessionNameModelSpec("provider/model/with/slash")).toEqual({
			provider: "provider",
			id: "model/with/slash",
		});
		expect(parseSessionNameModelSpec("bad")).toBeUndefined();
		expect(parseSessionNameModelSpec("")).toBeUndefined();
	});

	it("清理名字的引号、列表符号、换行并截断", () => {
		expect(normalizeSessionName('  "  Fix login  "  ', 30)).toBe("Fix login");
		expect(normalizeSessionName("- first line\nsecond line", 30)).toBe("first line second line");
		expect(normalizeSessionName("   ", 30)).toBeUndefined();
		expect(normalizeSessionName("abcdefgh", 5)).toBe("abcde");
	});
});

describe("SessionAutoNamer", () => {
	it("默认模型与思考跟随 Facet 默认值，显式配置时优先采用", async () => {
		const dir = await tempDir();
		const file = await writeSessionFile(dir);
		const requests: Parameters<SessionAutoNamerOptions["generate"]>[0][] = [];
		const renames: Array<{ file: string; name: string }> = [];
		const namer = new SessionAutoNamer({
			configOf: () => makeConfig(),
			defaultsOf: () => DEFAULT_AGENT_DEFAULTS,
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
		expect(requests[0]).toMatchObject({
			source: "Fix login",
			summaryPrompt: DEFAULT_SUMMARY_PROMPT,
			thinkingLevel: "medium",
			models: [
				{ provider: "facet-default", id: "m-default" },
				{ provider: "s", id: "m" },
			],
		});
		expect(renames).toEqual([{ file, name: "Fix login" }]);

		// 显式指定模型、思考与提示词时优先覆盖默认
		const explicitRequests: Parameters<SessionAutoNamerOptions["generate"]>[0][] = [];
		const explicitNamer = new SessionAutoNamer({
			configOf: () =>
				makeConfig({
					model: "custom/fast",
					thinkingLevel: "off",
					summaryPrompt: "用中文起名",
				}),
			defaultsOf: () => DEFAULT_AGENT_DEFAULTS,
			generate: async (input) => {
				explicitRequests.push(input);
				return "修复登录";
			},
			modelOf: () => ({ provider: "s", id: "m" }),
			nameOf: () => undefined,
			skip: () => false,
			rename: async () => {},
		});
		await explicitNamer.noteTurnFinished(file);
		expect(explicitRequests[0]).toMatchObject({
			summaryPrompt: "用中文起名",
			thinkingLevel: "off",
			models: [
				{ provider: "custom", id: "fast" },
				{ provider: "facet-default", id: "m-default" },
				{ provider: "s", id: "m" },
			],
		});
	});

	it("分叉会话、已有名字、关闭配置与自动化会话都跳过", async () => {
		const dir = await tempDir();
		let generated = 0;
		const base = {
			configOf: () => makeConfig(),
			defaultsOf: () => DEFAULT_AGENT_DEFAULTS,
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

		await new SessionAutoNamer({ ...base, configOf: () => makeConfig({ enabled: false }) }).noteTurnFinished(
			plainFile,
		);
		expect(generated).toBe(0);
	});

	it("生成期间用户手动改名时不覆盖", async () => {
		const dir = await tempDir();
		const file = await writeSessionFile(dir);
		let nameChecks = 0;
		let renamed = 0;
		const namer = new SessionAutoNamer({
			configOf: () => makeConfig(),
			defaultsOf: () => DEFAULT_AGENT_DEFAULTS,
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

	it("首条用户消息发出时即使会话文件尚未落盘也能并行命名，且与回合结束兜底去重", async () => {
		const dir = await tempDir();
		const pendingFile = join(dir, "not-yet-flushed.jsonl");
		const requests: Parameters<SessionAutoNamerOptions["generate"]>[0][] = [];
		const renames: Array<{ file: string; name: string }> = [];
		let markStarted!: () => void;
		const started = new Promise<void>((resolve) => {
			markStarted = resolve;
		});
		let releaseGenerate!: () => void;
		const gate = new Promise<void>((resolve) => {
			releaseGenerate = resolve;
		});
		const namer = new SessionAutoNamer({
			configOf: () => makeConfig(),
			defaultsOf: () => DEFAULT_AGENT_DEFAULTS,
			generate: async (input) => {
				requests.push(input);
				markStarted();
				await gate;
				return "排查构建超时";
			},
			modelOf: () => ({ provider: "s", id: "m" }),
			nameOf: () => undefined,
			skip: () => false,
			rename: async (target, name) => void renames.push({ file: target, name }),
		});

		const first = namer.noteUserMessage(pendingFile, "  帮我排查构建超时  ");
		await started;
		// 生成在途时再触发 noteTurnFinished 不重复调用模型
		await namer.noteTurnFinished(pendingFile);
		releaseGenerate();
		await first;

		expect(requests).toHaveLength(1);
		expect(requests[0]?.source).toBe("帮我排查构建超时");
		expect(renames).toEqual([{ file: pendingFile, name: "排查构建超时" }]);
	});

	it("分叉会话即使经首条用户消息触发也会跳过", async () => {
		const dir = await tempDir();
		const forkFile = await writeSessionFile(dir, { parentSession: join(dir, "parent.jsonl") });
		let generated = 0;
		const namer = new SessionAutoNamer({
			configOf: () => makeConfig(),
			defaultsOf: () => DEFAULT_AGENT_DEFAULTS,
			generate: async () => {
				generated += 1;
				return "Should not rename";
			},
			modelOf: () => ({ provider: "s", id: "m" }),
			nameOf: () => undefined,
			skip: () => false,
			rename: async () => {},
		});
		await namer.noteUserMessage(forkFile, "继续调试");
		expect(generated).toBe(0);
	});

	it("手动 renameNow 附带最新 5 条用户消息并使用手动重命名提示词，支持已有名字、分叉与 ACP 会话", async () => {
		const dir = await tempDir();
		const multiFile = join(dir, "multi.jsonl");
		const lines = [
			JSON.stringify({
				type: "session",
				id: "s1",
				cwd: "/work",
				timestamp: "2026-01-01T00:00:00.000Z",
				parentSession: join(dir, "parent.jsonl"),
			}),
			JSON.stringify({ type: "session_info", id: "si1", name: "旧名字" }),
			...["消息1", "消息2", "消息3", "消息4", "消息5", "消息6"].map((text, index) =>
				JSON.stringify({
					type: "message",
					id: `m${index}`,
					message: { role: "user", content: [{ type: "text", text }] },
				}),
			),
		];
		await writeFile(multiFile, `${lines.join("\n")}\n`, "utf8");

		const requests: Parameters<SessionAutoNamerOptions["generate"]>[0][] = [];
		const renames: Array<{ file: string; name: string }> = [];
		const namer = new SessionAutoNamer({
			// 即使关闭自动命名开关，手动触发也应生效
			configOf: () => makeConfig({ enabled: false }),
			defaultsOf: () => DEFAULT_AGENT_DEFAULTS,
			generate: async (input) => {
				requests.push(input);
				return `自动:${input.recentMessages?.at(-1) ?? ""}`;
			},
			modelOf: () => undefined,
			nameOf: () => "旧名字",
			recentUserMessagesOf: (file) => (file.startsWith("acp://") ? ["第一句", "排查 ACP 权限模式"] : []),
			skip: () => true,
			rename: async (target, name) => void renames.push({ file: target, name }),
		});

		const nextPi = await namer.renameNow(multiFile);
		expect(nextPi).toBe("自动:消息6");
		expect(requests[0]).toMatchObject({
			summaryPrompt: DEFAULT_MANUAL_RENAME_PROMPT,
			recentMessages: ["消息2", "消息3", "消息4", "消息5", "消息6"],
		});

		const nextAcp = await namer.renameNow("acp://antigravity/s-1");
		expect(nextAcp).toBe("自动:排查 ACP 权限模式");
		expect(requests[1]).toMatchObject({
			summaryPrompt: DEFAULT_MANUAL_RENAME_PROMPT,
			recentMessages: ["第一句", "排查 ACP 权限模式"],
		});
		expect(renames).toEqual([
			{ file: multiFile, name: "自动:消息6" },
			{ file: "acp://antigravity/s-1", name: "自动:排查 ACP 权限模式" },
		]);

		await expect(namer.renameNow(join(dir, "empty.jsonl"))).rejects.toThrow("No user message found");
	});
});
