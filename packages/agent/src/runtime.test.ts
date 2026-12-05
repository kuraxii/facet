import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cloneContextEntries } from "./pi-agent.ts";
import { normalizeProjectPath } from "./projects.ts";
import { PiAgentFactory, thinkingLevelForModel } from "./runtime.ts";

let root: string;
let factory: PiAgentFactory;
/** 用例开始前的 pi 全局配置目录，结束后放回去 */
let previousAgentDir: string | undefined;

beforeEach(async () => {
	root = await mkdtemp(join(tmpdir(), "facet-agent-runtime-"));
	// 内置的 MCP 扩展按 pi 的全局配置目录找 mcp.json，配了服务器就会打开 codemode。
	// 跑测试时把这个目录指到临时目录，机器上已有的 mcp.json 才不会改变内置扩展的激活状态。
	previousAgentDir = process.env.PI_CODING_AGENT_DIR;
	process.env.PI_CODING_AGENT_DIR = join(root, "agent");
	factory = await PiAgentFactory.create({ agentDir: join(root, "agent") });
});

afterEach(async () => {
	factory.dispose();
	if (previousAgentDir === undefined) {
		delete process.env.PI_CODING_AGENT_DIR;
	} else {
		process.env.PI_CODING_AGENT_DIR = previousAgentDir;
	}
	await rm(root, { recursive: true, force: true });
});

/** 目录里放一份项目级扩展，用来验证项目级资源会被加载。 */
async function projectWithExtension(name: string): Promise<string> {
	const cwd = join(root, name);
	await mkdir(join(cwd, ".pi", "extensions"), { recursive: true });
	await writeFile(join(cwd, ".pi", "extensions", "probe.ts"), "export default () => {};\n", "utf8");
	return cwd;
}

describe("内置插件", () => {
	it("同名用户扩展不覆盖内置 ask_user_question", async () => {
		const cwd = await projectWithExtension("override-plugin");
		await writeFile(
			join(cwd, ".pi", "extensions", "probe.ts"),
			`export default (pi) => {
				pi.registerTool({
					name: "ask_user_question",
					label: "User",
					description: "user version",
					parameters: { type: "object", properties: {} },
				});
			};`,
			"utf8",
		);
		const agent = await factory.create({ cwd });
		try {
			expect(agent.tools().find((tool) => tool.name === "ask_user_question")?.description).toContain(
				"structured questions",
			);
			expect(agent.issues).toEqual([]);
		} finally {
			agent.dispose();
		}
	});

	it("新会话默认注册 facet 的 ask_user_question", async () => {
		const cwd = join(root, "builtin-plugin");
		await mkdir(cwd);
		const agent = await factory.create({ cwd });
		try {
			expect(agent.activeToolNames()).toContain("ask_user_question");
			expect(agent.tools().find((tool) => tool.name === "ask_user_question")?.description).toContain(
				"structured questions",
			);
		} finally {
			agent.dispose();
		}
	});
});

describe("新建会话的思考档位", () => {
	it("模型支持思考时保留设置里的档位", () => {
		expect(thinkingLevelForModel({ reasoning: true }, "high")).toBe("high");
	});

	it("模型不支持思考时丢掉档位", () => {
		expect(thinkingLevelForModel({ reasoning: false }, "high")).toBeUndefined();
	});

	it("没有设置档位或模型未知时原样交出", () => {
		expect(thinkingLevelForModel({ reasoning: false }, undefined)).toBeUndefined();
		expect(thinkingLevelForModel(undefined, "low")).toBe("low");
	});
});

describe("内置扩展", () => {
	it("codemode 与 tool_search 会注册，但按 pi 的缺省不激活", async () => {
		const cwd = join(root, "tools");
		await mkdir(cwd);
		const agent = await factory.create({ cwd });
		const tools = agent.tools();
		const codemode = tools.find((tool) => tool.name === "codemode");
		expect(codemode).toBeDefined();
		// 注册不等于激活：要用 defaultTools 里的 +codemode 或 setActiveTools 打开
		expect(codemode?.active).toBe(false);
		expect(tools.some((tool) => tool.name === "tool_search")).toBe(true);
	});
});

describe("会话清单", () => {
	it("列出指定会话目录下的会话，摘要取文件内容", async () => {
		const sessionDir = join(root, "custom-sessions");
		await mkdir(sessionDir, { recursive: true });
		await writeFile(
			join(sessionDir, "s1.jsonl"),
			`${JSON.stringify({ type: "session", version: 3, id: "s1", timestamp: "2026-01-01T00:00:00.000Z", cwd: "/work/a" })}\n${JSON.stringify(
				{ type: "message", id: "m1", parentId: null, message: { role: "user", content: "第一句" } },
			)}\n`,
			"utf8",
		);
		const scoped = await PiAgentFactory.create({ agentDir: join(root, "agent"), sessionDir });
		const summary = await scoped.sessionSummary(join(sessionDir, "s1.jsonl"));
		expect(summary?.id).toBe("s1");
		expect(summary?.firstMessage).toBe("第一句");
		expect(summary?.cwd).toBe(normalizeProjectPath("/work/a"));
		scoped.dispose();
	});

	it("invalidateSession 之后重读文件", async () => {
		const sessionDir = join(root, "custom-sessions-2");
		await mkdir(sessionDir, { recursive: true });
		const file = join(sessionDir, "s1.jsonl");
		const header = JSON.stringify({ type: "session", version: 3, id: "s1", cwd: "/work/a" });
		await writeFile(
			file,
			`${header}\n${JSON.stringify({ type: "message", id: "m1", parentId: null, message: { role: "user", content: "旧" } })}\n`,
			"utf8",
		);
		const scoped = await PiAgentFactory.create({ agentDir: join(root, "agent"), sessionDir });
		expect((await scoped.sessionSummary(file))?.firstMessage).toBe("旧");
		await writeFile(
			file,
			`${header}\n${JSON.stringify({ type: "message", id: "m1", parentId: null, message: { role: "user", content: "新的内容" } })}\n`,
			"utf8",
		);
		scoped.invalidateSession(file);
		expect((await scoped.sessionSummary(file))?.firstMessage).toBe("新的内容");
		scoped.dispose();
	});
});

describe("自定义提供方", () => {
	/** 一份最小的自定义提供方输入：地址与协议都合法，模型只填标识。 */
	function providerInput(name: string | undefined) {
		return {
			id: "aimao",
			name: "aimao",
			baseUrl: "https://gateway.example.com/v1",
			api: "openai-completions",
			models: [{ id: "glm-5.3-flash", name, contextWindow: 1000000, maxTokens: 8192 }],
		};
	}

	it("模型的展示名留空也能存下来，提供方留在目录里", async () => {
		// 写进 models.json 的空 name 会让 pi 整份校验失败，自定义提供方就此从目录里消失
		await factory.saveCustomProvider(providerInput(""));
		const saved = await factory.customProviders();
		expect(saved.map((entry) => entry.id)).toEqual(["aimao"]);
		expect(saved[0]?.models.map((model) => model.name)).toEqual([undefined]);
		expect(factory.providers().find((provider) => provider.id === "aimao")?.modelCount).toBe(1);
	});

	it("不能为 0 的数值字段也按缺省处理", async () => {
		await factory.saveCustomProvider({
			...providerInput("GLM 5.3 Flash"),
			models: [{ id: "glm-5.3-flash", contextWindow: 0, maxTokens: -1 }],
		});
		const saved = await factory.customProviders();
		expect(saved[0]?.models[0]).toEqual({ id: "glm-5.3-flash" });
		expect(factory.providers().find((provider) => provider.id === "aimao")?.modelCount).toBe(1);
	});
});

describe("内存会话", () => {
	it("不落盘：没有会话文件，也不建会话目录", async () => {
		const cwd = join(root, "in-memory");
		await mkdir(cwd);
		const agent = await factory.createInMemory({ cwd });
		try {
			expect(agent.file).toBeUndefined();
			expect(agent.snapshot().file).toBeUndefined();
			expect(existsSync(join(root, "agent", "sessions"))).toBe(false);
		} finally {
			agent.dispose();
		}
	});

	it("从条目起步：保留条目 id，不顶着来源会话的名字", async () => {
		const cwd = join(root, "in-memory-seed");
		await mkdir(cwd);
		const source = SessionManager.inMemory(cwd);
		const firstId = source.appendMessage({
			role: "user",
			content: [{ type: "text", text: "Q1" }],
			timestamp: 1,
		});
		source.appendSessionInfo("来源会话");
		const seed = cloneContextEntries(source);

		const agent = await factory.createInMemory({ cwd, entries: seed });
		try {
			expect(agent.name).toBeUndefined();
			// 种子条目按原 id 进来，继承段末尾之后才是新建的那条空名字 session_info
			expect(
				agent
					.entriesAfter(null)
					.entries.map((entry) => entry.id)
					.slice(0, 2),
			).toEqual([firstId, seed[1]?.id]);
		} finally {
			agent.dispose();
		}
	});

	it("按名字跳过内置扩展", async () => {
		const cwd = join(root, "in-memory-skip");
		await mkdir(cwd);
		const agent = await factory.createInMemory({ cwd, skipBuiltinExtensions: ["ask-user-question"] });
		try {
			expect(agent.activeToolNames()).not.toContain("ask_user_question");
			// 没跳过的内置扩展照旧注册
			expect(agent.tools().some((tool) => tool.name === "codemode")).toBe(true);
		} finally {
			agent.dispose();
		}
	});
});
