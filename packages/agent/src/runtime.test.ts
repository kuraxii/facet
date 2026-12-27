import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { builtinSkillPaths } from "./builtin-skills.ts";
import { cloneContextEntries } from "./pi-agent.ts";
import { normalizeProjectPath } from "./projects.ts";
import { PiAgentFactory, thinkingLevelForModel } from "./runtime.ts";
import { DEFAULT_AGENTS_PROMPT, DEFAULT_APPEND_SYSTEM_PROMPT } from "./system-prompt.ts";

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
	await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

/** 目录里放一份项目级扩展，用来验证项目级资源会被加载。 */
async function projectWithExtension(name: string): Promise<string> {
	const cwd = join(root, name);
	await mkdir(join(cwd, ".pi", "extensions"), { recursive: true });
	await writeFile(join(cwd, ".pi", "extensions", "probe.ts"), "export default () => {};\n", "utf8");
	return cwd;
}

describe("内置插件", () => {
	it("项目里的同名用户扩展不覆盖内置 ask_user_question", async () => {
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
				pi.registerTool({
					name: "project_only_tool",
					label: "Project Tool",
					description: "from project",
					parameters: { type: "object", properties: {} },
				});
			};`,
			"utf8",
		);
		const agent = await factory.create({ cwd });
		try {
			expect(agent.tools().some((tool) => tool.name === "project_only_tool")).toBe(true);
			expect(agent.tools().find((tool) => tool.name === "ask_user_question")?.description).toContain(
				"structured questions",
			);
			expect(agent.issues).toEqual([]);
		} finally {
			agent.dispose();
		}
	});

	it("会话快照列出 mcp.json 的服务器状态与暴露策略", async () => {
		const cwd = join(root, "mcp-status");
		await mkdir(cwd);
		await mkdir(join(root, "agent"), { recursive: true });
		await writeFile(
			join(root, "agent", "mcp.json"),
			JSON.stringify({
				mcpServers: {
					off: { command: "node", enabled: false },
					docs: { command: join(root, "missing-mcp-binary"), exposure: "direct" },
				},
			}),
			"utf8",
		);
		const agent = await factory.create({ cwd });
		try {
			const servers = agent.snapshot().mcpServers ?? [];
			expect(servers.find((item) => item.name === "off")).toMatchObject({
				state: "disabled",
				toolCount: 0,
				hasResources: false,
			});
			const docs = servers.find((item) => item.name === "docs");
			expect(docs?.exposure).toBe("direct");
			expect(["connecting", "failed"]).toContain(docs?.state);
		} finally {
			agent.dispose();
		}
	});

	it("会话命令清单不包含内置 /mcp 命令，其它扩展命令照常出现", async () => {
		const cwd = await projectWithExtension("mcp-command");
		await writeFile(
			join(cwd, ".pi", "extensions", "probe.ts"),
			`export default (pi) => {
				pi.registerCommand("hello", { description: "Hello", handler: async () => {} });
			};`,
			"utf8",
		);
		await mkdir(join(root, "agent"), { recursive: true });
		await writeFile(
			join(root, "agent", "mcp.json"),
			JSON.stringify({ mcpServers: { docs: { command: join(root, "missing-mcp-binary") } } }),
			"utf8",
		);
		const agent = await factory.create({ cwd });
		try {
			const names = agent.commands().map((command) => command.name);
			expect(names).not.toContain("mcp");
			expect(names).toContain("hello");
			expect(
				agent
					.commands()
					.filter((command) => command.handler === "facet")
					.map((command) => command.name),
			).toEqual(["compact"]);
		} finally {
			agent.dispose();
		}
	});

	it("内置 skill 出现在命令列表里并标为内置，用户装的同名 skill 不算", async () => {
		const cwd = join(root, "builtin-skills");
		await mkdir(join(cwd, ".pi", "skills", "docx"), { recursive: true });
		// 用户同名 skill 覆盖内置版本，也不带内置标记
		await writeFile(
			join(cwd, ".pi", "skills", "docx", "SKILL.md"),
			"---\nname: docx\ndescription: user copy\n---\n",
			"utf8",
		);
		const agent = await factory.create({ cwd });
		try {
			const skills = agent.commands().filter((command) => command.name.startsWith("skill:"));
			const manifest = JSON.parse(await readFile(join(builtinSkillPaths()[0] ?? "", "sources.json"), "utf8"));
			const expected = Object.keys(manifest.skills)
				.filter((name) => name !== "docx")
				.map((name) => `skill:${name}`)
				.sort();
			expect(
				skills
					.filter((command) => command.builtin === true)
					.map((command) => command.name)
					.sort(),
			).toEqual(expected);
			const docx = skills.find((command) => command.name === "skill:docx");
			expect(docx?.builtin).toBeUndefined();
			expect(docx?.description).toBe("user copy");
		} finally {
			agent.dispose();
		}
	});

	it("保留 pi 默认提示词并按 APPEND_SYSTEM.md 追加 facet 段落，AGENTS.md 作为用户可编辑指令进入上下文", async () => {
		const cwd = join(root, "system-prompt");
		await mkdir(cwd);
		await writeFile(join(cwd, "AGENTS.md"), "PROJECT_RULES_MARKER", "utf8");
		const agent = await factory.create({ cwd });
		try {
			expect(agent.systemPrompt).toContain("running inside Facet");
			expect(agent.systemPrompt).toContain("running inside pi");
			expect(agent.systemPrompt).toContain("PROJECT_RULES_MARKER");
			// pi 自动生成的 tools/rules 段仍在，ask_user_question 的使用说明不会丢
			expect(agent.systemPrompt).toContain("Ask the user up to 4 structured questions");
		} finally {
			agent.dispose();
		}
	});

	it("系统提示词存放在 APPEND_SYSTEM.md，可读写并在新会话加载", async () => {
		const cwd = join(root, "append-prompt");
		await mkdir(cwd);
		expect(factory.appendPromptFile).toBe(join(root, "agent", "APPEND_SYSTEM.md"));
		await expect(factory.readAppendPrompt()).resolves.toBe(
			"You are running inside Facet, a desktop coding workspace with a graphical interface; the user is chatting with you there.",
		);
		await expect(factory.saveAppendPrompt("CUSTOM_APPEND_MARKER")).resolves.toBe("CUSTOM_APPEND_MARKER");
		await expect(factory.readAppendPrompt()).resolves.toBe("CUSTOM_APPEND_MARKER");
		const agent = await factory.create({ cwd });
		try {
			expect(agent.systemPrompt).toContain("CUSTOM_APPEND_MARKER");
			expect(agent.systemPrompt).not.toContain("running inside Facet");
		} finally {
			agent.dispose();
		}
		await expect(factory.saveAppendPrompt("")).resolves.toBe("");
		await expect(factory.readAppendPrompt()).resolves.toBe("");
	});

	it("读写用户级 AGENTS.md，默认写入内置指令，清空后不覆盖且不注入空指令块", async () => {
		const cwd = join(root, "global-agents");
		await mkdir(cwd);
		expect(factory.agentsPromptFile).toBe(join(root, "agent", "AGENTS.md"));
		expect(factory.defaultAgentsPrompt).toBe(DEFAULT_AGENTS_PROMPT);
		expect(factory.defaultAppendPrompt).toBe(DEFAULT_APPEND_SYSTEM_PROMPT);
		await expect(factory.readAgentsPrompt()).resolves.toBe(DEFAULT_AGENTS_PROMPT);
		const defaultAgent = await factory.create({ cwd });
		try {
			expect(defaultAgent.systemPrompt).toContain("# Personal Instructions");
		} finally {
			defaultAgent.dispose();
		}
		await expect(factory.saveAgentsPrompt("GLOBAL_RULES_MARKER")).resolves.toBe("GLOBAL_RULES_MARKER");
		await expect(factory.readAgentsPrompt()).resolves.toBe("GLOBAL_RULES_MARKER");
		const agent = await factory.create({ cwd });
		try {
			expect(agent.systemPrompt).toContain("GLOBAL_RULES_MARKER");
		} finally {
			agent.dispose();
		}
		await expect(factory.saveAgentsPrompt("  ")).resolves.toBe("");
		await expect(factory.readAgentsPrompt()).resolves.toBe("");
		expect(existsSync(factory.agentsPromptFile)).toBe(true);
		const emptyAgent = await factory.create({ cwd });
		try {
			expect(emptyAgent.systemPrompt).not.toContain(`path="${factory.agentsPromptFile}"`);
		} finally {
			emptyAgent.dispose();
		}
	});

	it("已有 APPEND_SYSTEM.md 与 AGENTS.md（含用户修改或清空）时重启不覆盖", async () => {
		const agentDir = join(root, "existing-agent");
		await mkdir(agentDir);
		await writeFile(join(agentDir, "APPEND_SYSTEM.md"), "USER_CUSTOM_APPEND", "utf8");
		await writeFile(join(agentDir, "AGENTS.md"), "", "utf8");
		// applyAgentDir 优先读 PI_CODING_AGENT_DIR，需切到目标目录以模拟重启加载
		process.env.PI_CODING_AGENT_DIR = agentDir;
		const second = await PiAgentFactory.create({ agentDir });
		try {
			await expect(second.readAppendPrompt()).resolves.toBe("USER_CUSTOM_APPEND");
			await expect(second.readAgentsPrompt()).resolves.toBe("");
		} finally {
			second.dispose();
		}
		await writeFile(join(agentDir, "AGENTS.md"), "USER_CUSTOM_AGENTS", "utf8");
		const third = await PiAgentFactory.create({ agentDir });
		try {
			await expect(third.readAgentsPrompt()).resolves.toBe("USER_CUSTOM_AGENTS");
		} finally {
			third.dispose();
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

	it("自动化会话剔除交互类工具，保留内置读写与命令工具", async () => {
		const cwd = join(root, "automation-session");
		await mkdir(cwd);
		const agent = await factory.create({ cwd, automation: true });
		try {
			const active = agent.activeToolNames();
			expect(active).not.toContain("ask_user_question");
			expect(active).toContain("bash");
		} finally {
			agent.dispose();
		}
	});

	it("按自动化规则打开已有会话时同样剔除交互类工具，保留内置读写与命令工具", async () => {
		const cwd = join(root, "automation-open");
		await mkdir(cwd);
		const first = await factory.create({ cwd });
		const file = first.file;
		expect(file).toBeDefined();
		first.dispose();
		const reopened = await factory.open({ sessionFile: file as string, cwd, automation: true });
		try {
			const active = reopened.activeToolNames();
			expect(active).not.toContain("ask_user_question");
			expect(active).toContain("bash");
		} finally {
			reopened.dispose();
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

describe("新建会话的默认设置", () => {
	/** 造一份带凭证的提供方配置并建出工厂；模型每个提供方只有一个，都是会思考的。 */
	async function factoryWith(
		name: string,
		options: {
			providers: string[];
			default?: { provider: string; model: string; thinkingLevel?: string };
		},
	): Promise<PiAgentFactory> {
		const agentDir = join(root, name);
		await mkdir(agentDir, { recursive: true });
		const providers = Object.fromEntries(
			options.providers.map((id) => [
				id,
				{
					name: id,
					baseUrl: "https://gateway.example.com/v1",
					api: "openai-completions",
					models: [{ id: `${id}-chat`, name: `${id} chat`, reasoning: true }],
				},
			]),
		);
		await writeFile(join(agentDir, "models.json"), JSON.stringify({ providers }), "utf8");
		// 只有第一个提供方配了凭证，其余的在目录里但用不了
		const [first] = options.providers;
		if (first === undefined) {
			throw new Error("用例至少要给一个提供方");
		}
		await writeFile(
			join(agentDir, "auth.json"),
			JSON.stringify({ [first]: { type: "api_key", key: "sk-test" } }),
			"utf8",
		);
		if (options.default !== undefined) {
			await writeFile(
				join(agentDir, "settings.json"),
				JSON.stringify({
					defaultProvider: options.default.provider,
					defaultModel: options.default.model,
					...(options.default.thinkingLevel === undefined
						? {}
						: { defaultThinkingLevel: options.default.thinkingLevel }),
				}),
				"utf8",
			);
		}
		// pi 的目录环境变量优先于传进来的参数，不跟着改会读到上一层建的那个空目录
		process.env.PI_CODING_AGENT_DIR = agentDir;
		return await PiAgentFactory.create();
	}

	it("设置里没写默认模型时给出第一个有凭证的模型", async () => {
		const scoped = await factoryWith("defaults-empty", { providers: ["probe"] });
		try {
			expect(scoped.agentDefaults().initialModel).toEqual({ provider: "probe", id: "probe-chat" });
		} finally {
			scoped.dispose();
		}
	});

	it("设置的默认模型没有凭证时退回有凭证的那个", async () => {
		const scoped = await factoryWith("defaults-no-auth", {
			providers: ["probe", "idle"],
			default: { provider: "idle", model: "idle-chat" },
		});
		try {
			const defaults = scoped.agentDefaults();
			// 设置里存着的模型照旧回报给设置页，新建面板用的那一份落到有凭证的模型上
			expect(defaults.model).toEqual({ provider: "idle", id: "idle-chat" });
			expect(defaults.initialModel).toEqual({ provider: "probe", id: "probe-chat" });
		} finally {
			scoped.dispose();
		}
	});

	it("设置的默认模型有凭证时就用它", async () => {
		const scoped = await factoryWith("defaults-ok", {
			providers: ["probe", "idle"],
			default: { provider: "probe", model: "probe-chat" },
		});
		try {
			expect(scoped.agentDefaults().initialModel).toEqual({ provider: "probe", id: "probe-chat" });
		} finally {
			scoped.dispose();
		}
	});

	it("没设默认档位时给出具体一档", async () => {
		const scoped = await factoryWith("defaults-level", { providers: ["probe"] });
		try {
			expect(scoped.agentDefaults().initialThinkingLevel).toBe("medium");
		} finally {
			scoped.dispose();
		}
	});

	it("模型不支持的档位夹到它支持的上限", async () => {
		const scoped = await factoryWith("defaults-level-clamp", {
			providers: ["probe"],
			default: { provider: "probe", model: "probe-chat", thinkingLevel: "max" },
		});
		try {
			// 没写档位映射的会思考模型只到 high，max 与 xhigh 要显式写出来才算
			expect(scoped.agentDefaults().initialThinkingLevel).toBe("high");
		} finally {
			scoped.dispose();
		}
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

	it("扩展命令上下文支持 waitForIdle / reload / setStatus / setWidget", async () => {
		const cwd = join(root, "ext-cmd-ctx");
		await mkdir(cwd);
		let captured:
			| {
					waitForIdle: boolean;
					newSessionCancelled: boolean;
					reloadCompleted: boolean;
			  }
			| undefined;
		const agent = await factory.create({
			cwd,
			deferInitialization: true,
			extensionFactories: [
				(pi) => {
					pi.registerCommand("probe-ctx", {
						description: "测试命令上下文动作",
						handler: async (_args, ctx) => {
							await ctx.waitForIdle();
							ctx.ui.setStatus("probe", "ready");
							ctx.ui.setWidget("probe-box", ["line-a"]);
							const res = await ctx.newSession();
							await ctx.reload();
							captured = {
								waitForIdle: true,
								newSessionCancelled: res.cancelled,
								reloadCompleted: true,
							};
						},
					});
				},
			],
		});
		try {
			await agent.initialize();
			await agent.prompt("/probe-ctx");
			expect(captured).toEqual({
				waitForIdle: true,
				newSessionCancelled: true,
				reloadCompleted: true,
			});
			expect(agent.snapshot().extensionUi?.statuses).toEqual({ probe: "ready" });
			expect(agent.snapshot().extensionUi?.widgets).toEqual([{ key: "probe-box", lines: ["line-a"] }]);
		} finally {
			agent.dispose();
		}
	});

	it("disabledSkills 会从会话命令中过滤指定技能，清空后新建会话恢复可见", async () => {
		const cwd = join(root, "skills-filter");
		const skillDir = join(root, "agent", "skills", "toggle-probe");
		await mkdir(cwd, { recursive: true });
		await mkdir(skillDir, { recursive: true });
		await writeFile(
			join(skillDir, "SKILL.md"),
			"---\nname: toggle-probe\ndescription: Probe skill\n---\n\nbody\n",
			"utf8",
		);
		let disabled: string[] = ["toggle-probe"];
		const customFactory = await PiAgentFactory.create({
			agentDir: join(root, "agent"),
			disabledSkills: () => disabled,
		});
		try {
			const hiddenAgent = await customFactory.create({ cwd });
			try {
				expect(hiddenAgent.commands().some((command) => command.name === "skill:toggle-probe")).toBe(false);
			} finally {
				hiddenAgent.dispose();
			}
			disabled = [];
			const visibleAgent = await customFactory.create({ cwd });
			try {
				expect(visibleAgent.commands().some((command) => command.name === "skill:toggle-probe")).toBe(true);
			} finally {
				visibleAgent.dispose();
			}
		} finally {
			customFactory.dispose();
		}
	});

	it("系统上下文配置写入按作用域发出变更事件，reload 发出 reloaded 并生效新提示词与技能", async () => {
		const cwd = join(root, "ctx-reload-project");
		const skillDir = join(root, "agent", "skills", "reload-probe");
		await mkdir(cwd, { recursive: true });
		await mkdir(skillDir, { recursive: true });
		await writeFile(
			join(skillDir, "SKILL.md"),
			"---\nname: reload-probe\ndescription: Reload probe\n---\n\nbody\n",
			"utf8",
		);
		let disabled: string[] = [];
		const events: Array<{ kind: string; cwd?: string }> = [];
		const customFactory = await PiAgentFactory.create({
			agentDir: join(root, "agent"),
			disabledSkills: () => disabled,
		});
		const unsubscribe = customFactory.onSystemContextChanged((scope) => {
			events.push(scope);
		});
		try {
			await customFactory.saveAppendPrompt("custom append rule");
			await customFactory.saveAgentsPrompt("custom agents rule");
			await customFactory.saveMcpServer({ name: "global_s", config: { command: "node" } });
			await customFactory.saveMcpServer({
				name: "proj_s",
				config: { command: "node" },
				scope: "project",
				cwd,
			});
			await customFactory.setMcpProjectOverride({
				cwd,
				name: "global_s",
				patch: { enabled: false },
			});
			await customFactory.importMcpServers({
				jsonText: JSON.stringify({ mcpServers: { global_s: { command: "node" } } }),
				overwrite: false,
			});
			await customFactory.removeMcpServer({ name: "proj_s", scope: "project", cwd });
			expect(events).toEqual([
				{ kind: "global" },
				{ kind: "global" },
				{ kind: "global" },
				{ kind: "project", cwd: normalizeProjectPath(cwd) },
				{ kind: "project", cwd: normalizeProjectPath(cwd) },
				{ kind: "project", cwd: normalizeProjectPath(cwd) },
			]);

			const agent = await customFactory.create({ cwd });
			const sessionEvents: string[] = [];
			agent.subscribe((event) => {
				sessionEvents.push(event.type);
			});
			try {
				expect(agent.commands().some((command) => command.name === "skill:reload-probe")).toBe(true);
				disabled = ["reload-probe"];
				await customFactory.saveAppendPrompt("reloaded append marker");
				await agent.reload();
				expect(sessionEvents).toContain("reloaded");
				expect(agent.commands().some((command) => command.name === "skill:reload-probe")).toBe(false);
				expect(agent.systemPrompt).toContain("reloaded append marker");
			} finally {
				agent.dispose();
			}
		} finally {
			unsubscribe();
			customFactory.dispose();
		}
	});
});
