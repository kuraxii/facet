import { agent, PROTOCOL_VERSION } from "@agentclientprotocol/sdk";
import type { AcpAgentProfile, SessionEvent } from "@facet/protocol";
import { describe, expect, it, vi } from "vitest";
import { AcpAgent } from "./acp-agent.ts";
import type { AcpAgentAdapter } from "./acp-events.ts";

const TEST_ADAPTER: AcpAgentAdapter = {
	fullAccess: {
		label: "Full access",
		description: "Auto-approve all tool permission requests.",
		wireModeId: "default",
		autoApproveRequests: true,
	},
	isInteractiveRequest: (request) => request.toolCall.toolCallId.startsWith("interaction_"),
	auth: { methodId: "oauth-personal" },
};

const TEST_PROFILE: AcpAgentProfile = {
	id: "sample-acp",
	name: "Sample ACP",
	icon: "sparkles",
	command: "sample-acp",
	args: ["acp"],
	enabled: true,
	loginHint: "sample-acp login",
};

describe("AcpAgent 进程内契约验证", () => {
	it("完整跑通初始化、流式回合、权限审批与动态配置切换", async () => {
		let cancelled = false;
		const app = agent({ name: "mock-agy" })
			.onRequest("initialize", () => ({
				protocolVersion: PROTOCOL_VERSION,
				agentCapabilities: {
					loadSession: true,
					promptCapabilities: { image: true },
				},
			}))
			.onRequest("session/new", () => ({
				sessionId: "ext-1",
				modes: {
					currentModeId: "default",
					availableModes: [
						{ id: "default", name: "Default" },
						{ id: "plan", name: "Plan" },
					],
				},
				configOptions: [
					{
						type: "select",
						id: "model",
						name: "Model",
						category: "model",
						currentValue: "gemini-2.5",
						options: [
							{ value: "gemini-2.5", name: "Gemini 2.5" },
							{ value: "claude-sonnet", name: "Claude Sonnet" },
						],
					},
				],
			}))
			.onRequest("session/set_mode", () => ({}))
			.onRequest("session/set_config_option", ({ params }) => ({
				configOptions: [
					{
						type: "select",
						id: params.configId,
						name: "Model",
						category: "model",
						currentValue: String(params.value),
						options: [
							{ value: "gemini-2.5", name: "Gemini 2.5" },
							{ value: "claude-sonnet", name: "Claude Sonnet" },
						],
					},
				],
			}))
			.onRequest("session/prompt", async ({ client, params }) => {
				const perm = await client.request("session/request_permission", {
					sessionId: params.sessionId,
					toolCall: { toolCallId: "tc1", title: "Write test.ts", kind: "edit" },
					options: [
						{ optionId: "allow_once", name: "Allow", kind: "allow_once" },
						{ optionId: "reject_once", name: "Reject", kind: "reject_once" },
					],
				});
				if (perm.outcome.outcome === "selected" && perm.outcome.optionId === "allow_once") {
					await client.notify("session/update", {
						sessionId: params.sessionId,
						update: {
							sessionUpdate: "agent_message_chunk",
							content: { type: "text", text: "已写入" },
						},
					});
				}
				return { stopReason: cancelled ? "cancelled" : "end_turn" };
			})
			.onNotification("session/cancel", () => {
				cancelled = true;
			});

		const indexed: unknown[] = [];
		const events: SessionEvent[] = [];
		const acpAgent = new AcpAgent({
			id: "local-1",
			profile: TEST_PROFILE,
			cwd: "/work/demo",
			transport: { kind: "in_process", app, profile: TEST_PROFILE, cwd: "/work/demo" },
			onIndexSync: (info) => indexed.push(info),
		});
		acpAgent.subscribe((evt) => events.push(evt));

		await acpAgent.initialize();
		expect(acpAgent.sessionExternalId).toBe("ext-1");
		expect(acpAgent.capabilities).toMatchObject({
			configStyle: "acp",
			supportsHistoryLoad: true,
			supportsImages: true,
			canFork: false,
			canRevert: false,
		});
		expect(acpAgent.snapshot().acpMode?.currentModeId).toBe("default");
		expect(indexed).toHaveLength(1);

		await acpAgent.setAcpMode("plan");
		expect(acpAgent.snapshot().acpMode?.currentModeId).toBe("plan");

		await acpAgent.setAcpConfigOption("model", "claude-sonnet");
		expect(acpAgent.snapshot().acpConfigOptions?.[0]?.currentValue).toBe("claude-sonnet");

		const turnPromise = acpAgent.prompt("修改文件");
		await vi.waitFor(() => {
			expect(acpAgent.snapshot().extensionUi?.prompts).toHaveLength(1);
		});
		const prompt = acpAgent.snapshot().extensionUi?.prompts[0];
		if (prompt === undefined) {
			throw new Error("Expected permission prompt");
		}
		expect(acpAgent.respondUi(prompt.requestId, { kind: "select", value: "Allow" })).toBe(true);

		expect(await turnPromise).toBe("started");
		expect(events.some((e) => e.type === "turnFinished" && !e.aborted)).toBe(true);
		expect(acpAgent.entryPage(undefined, 10).entries.map((e) => e.message?.role)).toEqual([
			"user",
			"assistant",
		]);
		acpAgent.dispose();
	});

	it("打开已有会话时通过 session/load 回放历史而不发射重复实时流", async () => {
		const app = agent()
			.onRequest("initialize", () => ({
				protocolVersion: PROTOCOL_VERSION,
				agentCapabilities: { loadSession: true },
			}))
			.onRequest("session/load", async ({ client, params }) => {
				await client.notify("session/update", {
					sessionId: params.sessionId,
					update: { sessionUpdate: "user_message_chunk", content: { type: "text", text: "旧问题" } },
				});
				await client.notify("session/update", {
					sessionId: params.sessionId,
					update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "旧回答" } },
				});
				return {};
			});

		const indexed: Array<{ modified?: number }> = [];
		const events: SessionEvent[] = [];
		const acpAgent = new AcpAgent({
			id: "ext-old",
			profile: TEST_PROFILE,
			cwd: "/work/demo",
			externalSessionId: "ext-old",
			transport: { kind: "in_process", app, profile: TEST_PROFILE, cwd: "/work/demo" },
			onIndexSync: (info) => indexed.push(info),
		});
		acpAgent.subscribe((evt) => events.push(evt));

		await acpAgent.initialize();
		expect(events.some((e) => e.type === "message_start")).toBe(false);
		expect(acpAgent.entryPage(undefined, 10).entries).toHaveLength(2);
		expect(indexed[0]?.modified).toBeUndefined();
		acpAgent.dispose();
	});

	it("ACP 发送时编入信封并剥离图片标识，本地条目与重放只保留干净正文", async () => {
		const receivedPrompts: unknown[] = [];
		const app = agent()
			.onRequest("initialize", () => ({
				protocolVersion: PROTOCOL_VERSION,
				agentCapabilities: { loadSession: true, promptCapabilities: { image: true } },
			}))
			.onRequest("session/new", () => ({ sessionId: "ext-ctx" }))
			.onRequest("session/prompt", async ({ client, params }) => {
				receivedPrompts.push(params.prompt);
				await client.notify("session/update", {
					sessionId: params.sessionId,
					update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "收到" } },
				});
				return { stopReason: "end_turn" as const };
			})
			.onRequest("session/load", async ({ client, params }) => {
				await client.notify("session/update", {
					sessionId: params.sessionId,
					update: {
						sessionUpdate: "user_message_chunk",
						content: {
							type: "text",
							text: '<facet_context>\n<file path="a.ts" />\n</facet_context>\n\n历史问题',
						},
					},
				});
				await client.notify("session/update", {
					sessionId: params.sessionId,
					update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "历史回答" } },
				});
				return {};
			});

		const acpAgent = new AcpAgent({
			id: "ext-ctx",
			profile: TEST_PROFILE,
			cwd: "/work/demo",
			transport: { kind: "in_process", app, profile: TEST_PROFILE, cwd: "/work/demo" },
		});
		await acpAgent.initialize();

		const ref = {
			kind: "file-comment" as const,
			path: "src/ok.tsx",
			start: 4,
			end: 8,
			body: "点不了",
		};
		await acpAgent.prompt("修这个按钮", {
			images: [{ type: "image", data: "AAAA", mimeType: "image/png", id: "img_1", name: "shot.png" }],
			refs: [ref],
		});

		// 发给外部 ACP 的载荷包含编译信封，图片块已剥离 id/name
		const sent = receivedPrompts[0] as Array<Record<string, unknown>>;
		expect(sent[0]?.type).toBe("text");
		expect(String(sent[0]?.text)).toContain("<facet_context>");
		expect(String(sent[0]?.text)).not.toContain("<image ");
		expect(String(sent[0]?.text)).not.toContain("image-id=");
		expect(String(sent[0]?.text)).toContain("<file-comment ");
		expect(String(sent[0]?.text).endsWith("修这个按钮")).toBe(true);
		expect(sent[1]).toEqual({ type: "image", data: "AAAA", mimeType: "image/png" });

		// 本地记录的用户条目保留干净正文与 refs
		const userEntry = acpAgent.entryPage(undefined, 10).entries[0];
		expect(userEntry?.message?.role).toBe("user");
		if (userEntry?.message?.role === "user") {
			expect(userEntry.message.content[0]).toEqual({ type: "text", text: "修这个按钮" });
			expect(userEntry.message.refs).toEqual([ref]);
		}
		acpAgent.dispose();

		// 重放 session/load 时剥掉 <facet_context> 信封
		const replayed = new AcpAgent({
			id: "ext-ctx-replay",
			profile: TEST_PROFILE,
			cwd: "/work/demo",
			externalSessionId: "ext-ctx",
			transport: { kind: "in_process", app, profile: TEST_PROFILE, cwd: "/work/demo" },
		});
		await replayed.initialize();
		const replayedUser = replayed.entryPage(undefined, 10).entries[0];
		if (replayedUser?.message?.role === "user") {
			expect(replayedUser.message.content).toEqual([{ type: "text", text: "历史问题" }]);
		}
		replayed.dispose();
	});

	it("初始化后按后端 mcpCapabilities.http 能力透传 mcpServers 到 session/new", async () => {
		let receivedServers: unknown[] | undefined;
		const app = agent({ name: "mock-acp-mcp" })
			.onRequest("initialize", () => ({
				protocolVersion: PROTOCOL_VERSION,
				agentCapabilities: {
					mcpCapabilities: { http: true },
				},
			}))
			.onRequest("session/new", ({ params }) => {
				receivedServers = params.mcpServers;
				return { sessionId: "ext-mcp" };
			});

		const acpAgent = new AcpAgent({
			id: "ext-mcp",
			profile: TEST_PROFILE,
			cwd: "/work/demo",
			transport: { kind: "in_process", app, profile: TEST_PROFILE, cwd: "/work/demo" },
			resolveMcpServers: ({ supportsHttp }) =>
				supportsHttp
					? [
							{ name: "fs", command: "npx", args: ["-y", "fs-mcp"], env: [] },
							{ type: "http", name: "docs", url: "https://example.com/mcp", headers: [] },
						]
					: [],
		});
		await acpAgent.initialize();
		expect(receivedServers).toEqual([
			{ name: "fs", command: "npx", args: ["-y", "fs-mcp"], env: [] },
			{ type: "http", name: "docs", url: "https://example.com/mcp", headers: [] },
		]);
		acpAgent.dispose();
	});

	it("适配器启用 full-access 后不被 default 冲回、自动放行权限且不误批准 interaction 提问", async () => {
		let currentWireMode = "default";
		let currentModel = "gemini-4-neon";
		let currentThought = "high";
		const buildConfigOptions = () => [
			{
				type: "select" as const,
				id: "model",
				name: "Model",
				category: "model",
				currentValue: currentModel,
				options: [
					{ value: "gemini-4-neon", name: "Gemini Neon" },
					{ value: "claude-opus-5-5", name: "Claude Opus 5.5" },
				],
			},
			{
				type: "select" as const,
				id: "thought_level",
				name: "Thinking Level",
				category: "thought_level",
				currentValue: currentThought,
				options: [
					{ value: "low", name: "Low" },
					{ value: "high", name: "High" },
				],
			},
			{
				type: "select" as const,
				id: "mode",
				name: "Mode",
				category: "mode",
				currentValue: currentWireMode,
				options: [
					{ value: "default", name: "Default" },
					{ value: "accept-edits", name: "Accept edits" },
				],
			},
		];

		let permissionOutcome: unknown;
		let questionOutcome: unknown;
		const app = agent({ name: "mock-agy-full-access" })
			.onRequest("initialize", () => ({
				protocolVersion: PROTOCOL_VERSION,
				agentCapabilities: { loadSession: true },
			}))
			.onRequest("authenticate", () => ({}))
			.onRequest("session/new", () => ({
				sessionId: "ext-fa",
				modes: {
					currentModeId: currentWireMode,
					availableModes: [
						{ id: "default", name: "Default" },
						{ id: "accept-edits", name: "Accept edits" },
					],
				},
				configOptions: buildConfigOptions(),
			}))
			.onRequest("session/set_config_option", async ({ client, params }) => {
				if (params.configId === "mode") {
					currentWireMode = String(params.value);
				} else if (params.configId === "model") {
					currentModel = String(params.value);
				} else if (params.configId === "thought_level") {
					currentThought = String(params.value);
				}
				const configOptions = buildConfigOptions();
				// 复现 agy acp 真实行为：每次 set_config_option 都会异步推送 config_option_update
				await client.notify("session/update", {
					sessionId: params.sessionId,
					update: { sessionUpdate: "config_option_update", configOptions },
				});
				return { configOptions };
			})
			.onRequest("session/prompt", async ({ client, params }) => {
				permissionOutcome = await client.request("session/request_permission", {
					sessionId: params.sessionId,
					toolCall: { toolCallId: "tc-exec", title: "Run command", kind: "execute" },
					options: [
						{ optionId: "allow_once", name: "Allow", kind: "allow_once" },
						{ optionId: "reject_once", name: "Reject", kind: "reject_once" },
					],
				});
				questionOutcome = await client.request("session/request_permission", {
					sessionId: params.sessionId,
					toolCall: { toolCallId: "interaction_1", title: "Pick framework" },
					options: [
						{ optionId: "opt_a", name: "React", kind: "allow_once" },
						{ optionId: "opt_b", name: "Vue", kind: "allow_once" },
					],
				});
				return { stopReason: "end_turn" as const };
			});

		const acpAgent = new AcpAgent({
			id: "local-fa",
			profile: TEST_PROFILE,
			cwd: "/work/demo",
			adapter: TEST_ADAPTER,
			transport: { kind: "in_process", app, profile: TEST_PROFILE, cwd: "/work/demo" },
		});
		await acpAgent.initialize();
		expect(acpAgent.snapshot().acpMode?.currentModeId).toBe("default");

		await acpAgent.setAcpMode("full-access");
		expect(acpAgent.snapshot().acpMode?.currentModeId).toBe("full-access");

		await acpAgent.setAcpConfigOption("model", "claude-opus-5-5");
		expect(acpAgent.snapshot().acpMode?.currentModeId).toBe("full-access");

		await acpAgent.setAcpConfigOption("thought_level", "low");
		expect(acpAgent.snapshot().acpMode?.currentModeId).toBe("full-access");
		expect(
			acpAgent.snapshot().acpConfigOptions?.find((opt) => opt.id === "thought_level")?.currentValue,
		).toBe("low");

		// full-access 下普通权限请求应自动放行，但 interaction_* 提问必须弹出 UI 等用户选
		const turn = acpAgent.prompt("执行命令并提问");
		await vi.waitFor(() => {
			expect(acpAgent.snapshot().extensionUi?.prompts).toHaveLength(1);
		});
		const questionPrompt = acpAgent.snapshot().extensionUi?.prompts[0];
		expect(questionPrompt?.title).toBe("Pick framework");
		if (questionPrompt !== undefined) {
			expect(acpAgent.respondUi(questionPrompt.requestId, { kind: "select", value: "Vue" })).toBe(true);
		}
		await turn;
		expect(permissionOutcome).toEqual({ outcome: { outcome: "selected", optionId: "allow_once" } });
		expect(questionOutcome).toEqual({ outcome: { outcome: "selected", optionId: "opt_b" } });

		// 显式切回 default 时应正常切换
		await acpAgent.setAcpMode("default");
		expect(acpAgent.snapshot().acpMode?.currentModeId).toBe("default");
		acpAgent.dispose();
	});
});
