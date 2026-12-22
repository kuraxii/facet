import { type ExtensionUIContext, type SessionEntry, SessionManager } from "@earendil-works/pi-coding-agent";
import type { ContextRef, SessionEvent } from "@facet/protocol";
import { describe, expect, it } from "vitest";
import { ExtensionUi } from "./extension-ui.ts";
import { cloneContextEntries, PiAgent, type PiAgentContext } from "./pi-agent.ts";
import { createTurnContextObserver, FACET_CONTEXT_ENTRY_TYPE } from "./pi-turn-context.ts";

interface FakeRun {
	/** 取会话给的回执回调,用例自己决定何时回执 */
	preflightResult?: (value: "handled" | "queued" | "started") => void;
	streamingBehavior?: "steer" | "followUp";
}

interface FakeAgentOptions {
	context?: Pick<PiAgentContext, "ui" | "initialize" | "extensionIssues" | "readExtensionIssues">;
	streaming?: boolean;
	tools?: Array<{ name: string; description: string }>;
	activeToolNames?: string[];
	reload?: () => Promise<void>;
	run?: (run: FakeRun) => Promise<void>;
	/** 中止的等待,用例自己决定何时结束 */
	abort?: () => Promise<void>;
	/** 回退时走的分支跳转,用例按需给出结果 */
	navigateTree?: (entryId: string) => Promise<{ cancelled: boolean; editorText?: string }>;
	/** 活动分支,用于验证分页缓存 */
	branch?: { leafId: string | null; entries: SessionEntry[] };
}

/** 只实现用到的部分,其余字段由构造期的少量调用凑齐。 */
function createAgent(options: FakeAgentOptions = {}) {
	let listener: ((event: unknown) => void) | undefined;
	const branchCalls: number[] = [];
	const steeringMessages: string[] = [];
	const followUpMessages: string[] = [];
	let currentActiveToolNames = [...(options.activeToolNames ?? [])];
	const registeredTools = options.tools ?? [];
	const session = {
		sessionId: "s1",
		sessionFile: "/tmp/s1.jsonl",
		isStreaming: options.streaming ?? false,
		isCompacting: false,
		sessionManager: {
			getCwd: () => "/tmp",
			getLeafId: () => options.branch?.leafId ?? null,
			getBranch: () => {
				branchCalls.push(branchCalls.length + 1);
				return options.branch?.entries ?? [];
			},
			getEntry: (id: string) => options.branch?.entries.find((entry) => entry.id === id),
		},
		subscribe: (next: (event: unknown) => void) => {
			listener = next;
			return () => {
				listener = undefined;
			};
		},
		prompt: async (_text: string, run: FakeRun) => {
			await (options.run?.(run) ?? Promise.resolve());
		},
		steer: async (text: string) => {
			steeringMessages.push(text);
			listener?.({ type: "queue_update", steering: [...steeringMessages], followUp: [...followUpMessages] });
		},
		followUp: async (text: string) => {
			followUpMessages.push(text);
			listener?.({ type: "queue_update", steering: [...steeringMessages], followUp: [...followUpMessages] });
		},
		clearQueue: () => {
			const steering = steeringMessages.splice(0);
			const followUp = followUpMessages.splice(0);
			return { steering, followUp };
		},
		getSteeringMessages: () => steeringMessages,
		getFollowUpMessages: () => followUpMessages,
		getAvailableThinkingLevels: () => ["off", "high"],
		getContextUsage: () => undefined,
		getSessionStats: () => ({
			sessionId: "s1",
			sessionFile: "/tmp/s1.jsonl",
			userMessages: 0,
			assistantMessages: 0,
			toolCalls: 0,
			toolResults: 0,
			totalMessages: 0,
			tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
			cost: 0,
			contextUsage: undefined,
		}),
		getAllTools: () => registeredTools,
		getActiveToolNames: () => [...currentActiveToolNames],
		setActiveToolsByName: (names: string[]) => {
			currentActiveToolNames = [...names];
		},
		reload: options.reload ?? (async () => {}),
		dispose: () => {},
		abort: options.abort ?? (async () => {}),
		navigateTree: options.navigateTree ?? (async () => ({ cancelled: false })),
	} as unknown as PiAgentContext["session"];
	const agent = new PiAgent({
		...options.context,
		session,
		modelRuntime: {} as PiAgentContext["modelRuntime"],
		modelFallbackMessage: undefined,
	});
	const events: SessionEvent[] = [];
	agent.subscribe((event) => {
		events.push(event);
	});
	/** 把一条 pi 事件喂给 agent,模拟 pi 侧推进 */
	const emitToAgent = (event: Record<string, unknown>): void => {
		listener?.(event);
	};
	return { agent, events, emitToAgent, branchCalls, steeringMessages };
}

describe("PiAgent.prompt", () => {
	it("运行一开始就返回,不等整轮结束", async () => {
		let releaseRun!: () => void;
		const runGate = new Promise<void>((resolve) => {
			releaseRun = resolve;
		});
		const { agent } = createAgent({
			run: async (run) => {
				run.preflightResult?.("started");
				await runGate;
			},
		});
		await expect(agent.prompt("你好")).resolves.toBe("started");
		releaseRun();
	});

	it("启动之前的失败回给调用方", async () => {
		const { agent } = createAgent({
			run: async () => {
				throw new Error("No API key for p/m");
			},
		});
		await expect(agent.prompt("你好")).rejects.toThrow("No API key");
	});

	it("运行开始之后的失败转成提示", async () => {
		let failRun!: () => void;
		const failGate = new Promise<void>((_resolve, reject) => {
			failRun = () => reject(new Error("连接中断"));
		});
		const { agent, events } = createAgent({
			run: async (run) => {
				run.preflightResult?.("started");
				await failGate;
			},
		});
		await expect(agent.prompt("你好")).resolves.toBe("started");
		failRun();
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(events).toContainEqual({ type: "notice", level: "error", message: "连接中断" });
	});

	it("扩展消费掉输入时按实际去向返回", async () => {
		const { agent } = createAgent({
			run: async (run) => {
				run.preflightResult?.("handled");
			},
		});
		await expect(agent.prompt("/help")).resolves.toBe("handled");
	});

	it("会话正在运行又没有给投递方式时直接拒绝", async () => {
		const { agent } = createAgent({ streaming: true });
		await expect(agent.prompt("你好")).rejects.toThrow("the session is streaming");
	});

	it("启动失败回到空闲", async () => {
		const { agent } = createAgent({
			run: async () => {
				throw new Error("No API key for p/m");
			},
		});
		await expect(agent.prompt("你好")).rejects.toThrow("No API key");
		expect(agent.currentPhase).toBe("idle");
	});
});

describe("扩展初始化", () => {
	it("初始化只执行一次，等待交互期间会话保持忙碌", async () => {
		const ui = new ExtensionUi({} as ExtensionUIContext);
		let calls = 0;
		const { agent, events } = createAgent({
			context: {
				ui,
				initialize: async () => {
					calls += 1;
					await ui.context.input("启动输入");
				},
			},
		});
		expect(agent.isBusy).toBe(true);
		const first = agent.initialize();
		expect(agent.initialize()).toBe(first);
		const id = ui.snapshot().prompts[0]?.requestId ?? "";
		expect(agent.respondUi(id, { kind: "input", value: "内容" })).toBe(true);
		await first;
		expect(calls).toBe(1);
		expect(agent.isBusy).toBe(false);
		expect(events).toContainEqual({ type: "initialized", initialization: { kind: "ready" } });
		agent.dispose();
	});

	it("初始化错误发布具体原因并清理未完成的 UI", async () => {
		const ui = new ExtensionUi({} as ExtensionUIContext);
		let input: Promise<string | undefined> | undefined;
		const { agent, events } = createAgent({
			context: {
				ui,
				initialize: async () => {
					input = ui.context.input("启动输入");
					throw new Error("资源不可读");
				},
			},
		});
		await expect(agent.initialize()).rejects.toThrow("资源不可读");
		await expect(agent.initialize()).rejects.toThrow("资源不可读");
		await expect(input).resolves.toBeUndefined();
		expect(ui.snapshot().prompts).toEqual([]);
		expect(agent.isBusy).toBe(false);
		expect(events).toContainEqual({
			type: "initialized",
			initialization: { kind: "failed", message: "资源不可读" },
		});
		agent.dispose();
	});

	it("释放期间解除启动询问，不再发布就绪事件", async () => {
		const ui = new ExtensionUi({} as ExtensionUIContext);
		const { agent, events } = createAgent({
			context: {
				ui,
				initialize: async () => {
					await ui.context.input("启动输入");
				},
			},
		});
		const initializing = agent.initialize();
		agent.dispose();
		await initializing;
		expect(events.filter((event) => event.type === "initialized")).toEqual([]);
		expect(() => agent.respondUi("u1", { kind: "cancel" })).toThrow("disposed");
	});

	it("运行期间执行扩展命令保留运行阶段", async () => {
		const { agent, emitToAgent } = createAgent({
			streaming: true,
			run: async (run) => {
				run.preflightResult?.("handled");
			},
		});
		emitToAgent({ type: "agent_start" });
		await expect(agent.prompt("/ask", { streamingBehavior: "steer" })).resolves.toBe("handled");
		expect(agent.currentPhase).toBe("running");
	});

	it("input hook 等待时的停止会在模型运行开始前再次传递", async () => {
		const ui = new ExtensionUi({} as ExtensionUIContext);
		let aborts = 0;
		const { agent } = createAgent({
			context: { ui },
			abort: async () => {
				aborts += 1;
			},
			run: async (run) => {
				await ui.context.input("输入处理");
				run.preflightResult?.("started");
			},
		});
		const running = agent.prompt("内容");
		await Promise.resolve();
		await agent.abort();
		await running;
		expect(aborts).toBe(2);
		agent.dispose();
	});
});

describe("阶段与维护动作", () => {
	it("发出消息即进入 starting,pi 开始运行后转 running,收尾转 idle", async () => {
		const { agent, events, emitToAgent } = createAgent({
			run: async (run) => {
				run.preflightResult?.("started");
			},
		});
		await agent.prompt("你好");
		expect(agent.currentPhase).toBe("starting");
		emitToAgent({ type: "agent_start" });
		expect(agent.currentPhase).toBe("running");
		emitToAgent({ type: "agent_settled", aborted: false });
		expect(agent.currentPhase).toBe("idle");
		expect(events.filter((event) => event.type === "phase")).toEqual([
			{ type: "phase", phase: "starting", maintenance: undefined },
			{ type: "phase", phase: "running", maintenance: undefined },
			{ type: "phase", phase: "idle", maintenance: undefined },
		]);
	});

	it("settled 到达时这一轮已经收回 idle", async () => {
		const { agent, events, emitToAgent } = createAgent({
			run: async (run) => {
				run.preflightResult?.("started");
			},
		});
		await agent.prompt("你好");
		emitToAgent({ type: "agent_start" });
		// 收尾那一刻的 isBusy 决定主机怎么判这一轮：仍为 true 的话，刚记下的收尾会被清掉
		const busyAtSettled: boolean[] = [];
		agent.subscribe((event) => {
			if (event.type === "turnFinished") {
				busyAtSettled.push(agent.isBusy);
			}
		});
		emitToAgent({ type: "agent_settled", aborted: false });
		expect(busyAtSettled).toEqual([false]);
		// 阶段先转 idle，再发 settled
		const tail = events.slice(-2);
		expect(tail[0]).toMatchObject({ type: "phase", phase: "idle" });
		expect(tail[1]).toMatchObject({ type: "turnFinished" });
	});

	it("被扩展消费的输入不留下 starting", async () => {
		const { agent } = createAgent({
			run: async (run) => {
				run.preflightResult?.("handled");
			},
		});
		await agent.prompt("/help");
		expect(agent.currentPhase).toBe("idle");
	});

	it("压缩与重试记在维护动作上,结束时清掉", () => {
		const { agent, emitToAgent } = createAgent();
		emitToAgent({ type: "compaction_start", reason: "threshold" });
		expect(agent.currentMaintenance).toEqual({
			kind: "compaction",
			reason: "threshold",
			tokensBefore: undefined,
			estimatedTokensAfter: undefined,
		});
		emitToAgent({ type: "compaction_end", reason: "threshold", aborted: false, willRetry: false });
		expect(agent.currentMaintenance).toBeUndefined();
		emitToAgent({ type: "auto_retry_start", attempt: 2, maxAttempts: 3, delayMs: 500 });
		expect(agent.currentMaintenance).toEqual({ kind: "retry", attempt: 2, maxAttempts: 3, delayMs: 500 });
		emitToAgent({ type: "auto_retry_end", success: true, attempt: 2 });
		expect(agent.currentMaintenance).toBeUndefined();
	});

	it("摘要请求重试期间保持压缩动作，收到结束事件才清除", () => {
		const { agent, emitToAgent } = createAgent();
		emitToAgent({ type: "compaction_start", reason: "manual" });
		emitToAgent({ type: "summarization_retry_scheduled", attempt: 1, maxAttempts: 3, delayMs: 1000 });
		expect(agent.currentMaintenance?.kind).toBe("compaction");
		emitToAgent({
			type: "summarization_retry_attempt_start",
			source: "compaction",
			reason: "manual",
			willRetry: false,
		});
		expect(agent.currentMaintenance?.kind).toBe("compaction");
		emitToAgent({ type: "summarization_retry_finished" });
		expect(agent.currentMaintenance?.kind).toBe("compaction");
		emitToAgent({ type: "compaction_end", reason: "manual", aborted: false, willRetry: false });
		expect(agent.currentMaintenance).toBeUndefined();
	});

	it("分支摘要重试使用 SDK 给出的等待时长", () => {
		const { agent, emitToAgent } = createAgent();
		emitToAgent({ type: "summarization_retry_scheduled", attempt: 2, maxAttempts: 3, delayMs: 1500 });
		expect(agent.currentMaintenance).toEqual({ kind: "retry", attempt: 2, maxAttempts: 3, delayMs: 1500 });
		emitToAgent({ type: "summarization_retry_finished" });
		expect(agent.currentMaintenance).toBeUndefined();
	});

	it("维护动作期间算忙,空闲回收不会动手", () => {
		const { agent, emitToAgent } = createAgent();
		expect(agent.isBusy).toBe(false);
		emitToAgent({ type: "compaction_start", reason: "manual" });
		expect(agent.isBusy).toBe(true);
		emitToAgent({ type: "compaction_end", reason: "manual", aborted: true, willRetry: false });
		expect(agent.isBusy).toBe(false);
	});

	it("中止期间进入 stopping,pi 收尾后回到 idle", async () => {
		let release!: () => void;
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		const { agent, emitToAgent } = createAgent({ abort: () => gate });
		emitToAgent({ type: "agent_start" });
		const aborting = agent.abort();
		await Promise.resolve();
		expect(agent.currentPhase).toBe("stopping");
		release();
		await aborting;
		expect(agent.currentPhase).toBe("idle");
	});

	it("没有运行时的中止不改动阶段", async () => {
		const { agent } = createAgent();
		await agent.abort();
		expect(agent.currentPhase).toBe("idle");
	});

	it("demoteSteering 将全部待插话消息（含图片）退回 followUp 队列头部", async () => {
		const { agent } = createAgent({ streaming: true });
		const img = { type: "image" as const, data: "abc", mimeType: "image/png" };
		await agent.followUp("第一条后续", [img]);
		await agent.followUp("第二条后续");
		await agent.promoteFollowUp(0);
		expect(agent.queued()).toEqual({ steering: ["第一条后续"], followUp: ["第二条后续"] });

		agent.demoteSteering();
		expect(agent.queued()).toEqual({ steering: [], followUp: ["第一条后续", "第二条后续"] });
		// 再次中止应能连同原图一起回收
		await expect(agent.abort()).resolves.toEqual([
			{ text: "第一条后续", images: [img] },
			{ text: "第二条后续" },
		]);
		expect(agent.queued()).toEqual({ steering: [], followUp: [] });
	});
});

describe("PiAgent.revertTo", () => {
	it("返回这条消息的文本,供界面放回输入框", async () => {
		const { agent } = createAgent({
			navigateTree: async (entryId) => ({ cancelled: false, editorText: `回退到 ${entryId}` }),
		});
		await expect(agent.revertTo("e3")).resolves.toBe("回退到 e3");
	});

	it("扩展取消回退时报错", async () => {
		const { agent } = createAgent({ navigateTree: async () => ({ cancelled: true }) });
		await expect(agent.revertTo("e3")).rejects.toThrow("Revert was cancelled");
	});
});

describe("PiAgent 历史分页缓存", () => {
	/** 只用到 id、父条目与顺序。 */
	function entry(id: string, parentId: string | null): SessionEntry {
		return {
			type: "model_change",
			id,
			parentId,
			timestamp: "2026-11-08T00:00:00Z",
			provider: "p",
			modelId: "m",
		} as SessionEntry;
	}

	it("同一叶子的连续翻页只读取一次活动分支", () => {
		const entries = Array.from({ length: 5 }, (_, index) =>
			entry(`e${index + 1}`, index === 0 ? null : `e${index}`),
		);
		const branch = { leafId: "e5", entries };
		const { agent, branchCalls } = createAgent({ branch });
		const first = agent.entryPage(undefined, 2);
		const second = agent.entryPage(first.nextCursor, 2);
		expect(first.entries.map((item) => item.id)).toEqual(["e4", "e5"]);
		expect(second.entries.map((item) => item.id)).toEqual(["e2", "e3"]);
		expect(branchCalls).toHaveLength(1);
		branch.leafId = "e3";
		agent.entryPage(undefined, 2);
		expect(branchCalls).toHaveLength(2);
	});

	it("entriesAfter 使用同一份分支索引并保留边界后的条目", () => {
		const entries = Array.from({ length: 5 }, (_, index) =>
			entry(`e${index + 1}`, index === 0 ? null : `e${index}`),
		);
		const { agent, branchCalls } = createAgent({ branch: { leafId: "e5", entries } });
		agent.entryPage(undefined, 2);
		expect(agent.entriesAfter("e2")).toMatchObject({
			leafId: "e5",
			entries: [{ id: "e3" }, { id: "e4" }, { id: "e5" }],
		});
		expect(branchCalls).toHaveLength(1);
	});

	it("entriesAfter 超过回溯上限时拒绝整段返回", () => {
		const entries = Array.from({ length: 2001 }, (_, index) =>
			entry(`e${index + 1}`, index === 0 ? null : `e${index}`),
		);
		const { agent } = createAgent({ branch: { leafId: "e2001", entries } });
		expect(() => agent.entriesAfter(null)).toThrow("exceed 2000");
	});
});

describe("PiAgent 结构化上下文分离与排队", () => {
	const REF: ContextRef = {
		kind: "file-comment",
		path: "src/submit.tsx",
		start: 10,
		end: 20,
		body: "这个提交按钮没反应",
	};

	it("prompt 只给 SDK 传干净正文和去标识图片，落盘 custom 条目并在对外消息保留 refs", async () => {
		let listener: ((event: unknown) => void) | undefined;
		const promptCalls: Array<{ text: string; images?: unknown }> = [];
		const branchEntries: SessionEntry[] = [];
		let leafId: string | null = null;
		const turnContext = createTurnContextObserver();
		const session = {
			sessionId: "s1",
			sessionFile: "/tmp/s1.jsonl",
			isStreaming: false,
			isCompacting: false,
			sessionManager: {
				getCwd: () => "/tmp",
				getLeafId: () => leafId,
				getBranch: () => branchEntries,
				getEntry: (id: string) => branchEntries.find((entry) => entry.id === id),
				appendCustomEntry: (customType: string, data: unknown) => {
					const id = `c${branchEntries.length + 1}`;
					branchEntries.push({
						type: "custom",
						id,
						parentId: leafId,
						timestamp: "2026-12-01T00:00:00Z",
						customType,
						data,
					} as SessionEntry);
					leafId = id;
					return id;
				},
			},
			subscribe: (next: (event: unknown) => void) => {
				listener = next;
				return () => {
					listener = undefined;
				};
			},
			prompt: async (text: string, run: FakeRun & { images?: unknown }) => {
				promptCalls.push({ text, images: run.images });
				run.preflightResult?.("started");
				const userMessage = {
					role: "user" as const,
					content: [
						{ type: "text" as const, text },
						{ type: "image" as const, data: "AAAA", mimeType: "image/png" },
					],
					timestamp: 1234,
				};
				listener?.({ type: "message_start", message: userMessage });
				const userId = "u1";
				branchEntries.push({
					type: "message",
					id: userId,
					parentId: leafId,
					timestamp: "2026-12-01T00:00:00Z",
					message: userMessage,
				} as unknown as SessionEntry);
				leafId = userId;
				listener?.({ type: "message_end", message: userMessage });
			},
			clearQueue: () => ({ steering: [], followUp: [] }),
			getSteeringMessages: () => [],
			getFollowUpMessages: () => [],
			dispose: () => {},
			abort: async () => {},
		} as unknown as PiAgentContext["session"];

		const agent = new PiAgent({
			session,
			modelRuntime: {} as PiAgentContext["modelRuntime"],
			turnContext,
		});
		const events: SessionEvent[] = [];
		agent.subscribe((event) => events.push(event));

		await agent.prompt("/skill:debug 看按钮", {
			images: [{ type: "image", data: "AAAA", mimeType: "image/png", id: "img_1", name: "shot.png" }],
			refs: [REF],
		});
		await new Promise((resolve) => setTimeout(resolve, 0));

		// SDK 收到的正文没有被前置 XML，图片块已剥离 id/name
		expect(promptCalls).toEqual([
			{
				text: "/skill:debug 看按钮",
				images: [{ type: "image", data: "AAAA", mimeType: "image/png" }],
			},
		]);
		// 写入 custom 条目记录了 refs 与图片身份
		const customEntry = branchEntries.find((e) => e.type === "custom");
		expect(customEntry).toMatchObject({
			type: "custom",
			customType: FACET_CONTEXT_ENTRY_TYPE,
			data: {
				targetEntryId: "u1",
				refs: [REF],
				images: [{ id: "img_1", name: "shot.png" }],
			},
		});
		// 对外事件与分页恢复携带 refs 与图片身份
		const startedEvent = events.find((e) => e.type === "message_start");
		expect(
			startedEvent?.type === "message_start" &&
				startedEvent.message.role === "user" &&
				startedEvent.message.refs,
		).toEqual([REF]);
		const page = agent.entryPage(undefined, 10);
		const userEntry = page.entries.find((e) => e.id === "u1");
		expect(userEntry?.message?.role === "user" && userEntry.message.refs).toEqual([REF]);
		expect(
			userEntry?.message?.role === "user" && userEntry.message.content[1]?.type === "image"
				? userEntry.message.content[1]
				: undefined,
		).toEqual({ type: "image", data: "AAAA", mimeType: "image/png", id: "img_1", name: "shot.png" });
	});

	it("followUp 排队与中止回收原样保留未编译的 text、带 id 图片与 refs", async () => {
		const { agent, emitToAgent } = createAgent({ streaming: true });
		const img = { type: "image" as const, data: "AAA", mimeType: "image/png", id: "img_q1", name: "q.png" };
		await expect(
			agent.prompt("后续修这个", {
				streamingBehavior: "followUp",
				images: [img],
				refs: [REF],
			}),
		).resolves.toBe("queued");
		expect(agent.queued()).toEqual({ steering: [], followUp: ["后续修这个"] });

		// promote -> steer 再 demote -> followUp，refs 与图片始终保留
		await agent.promoteFollowUp(0);
		expect(agent.queued()).toEqual({ steering: ["后续修这个"], followUp: [] });
		agent.demoteSteering();
		expect(agent.queued()).toEqual({ steering: [], followUp: ["后续修这个"] });

		const reclaimed = await agent.abort();
		expect(reclaimed).toEqual([{ text: "后续修这个", images: [img], refs: [REF] }]);

		// 正常收尾合并发出 followUp
		await agent.prompt("一条排队", {
			streamingBehavior: "followUp",
			images: [img],
			refs: [REF],
		});
		emitToAgent({ type: "agent_settled", aborted: false });
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(agent.queued()).toEqual({ steering: [], followUp: [] });
	});

	it("真实 pi-coding-agent 时序：message_end 先于 appendMessage 落盘且 context 钩子使用 structuredClone 时仍保留模型信封与 entry_committed 胶囊元数据", async () => {
		let listener: ((event: unknown) => void) | undefined;
		let contextHandler:
			| ((
					event: { messages: unknown[] },
					ctx: { cwd: string; model?: { input: string[] }; sessionManager: { getBranch(): SessionEntry[] } },
			  ) => Promise<{ messages: unknown[] } | undefined>)
			| undefined;
		const turnContext = createTurnContextObserver();
		const registerPi = {
			on: (eventName: string, handler: unknown) => {
				if (eventName === "context") {
					contextHandler = handler as typeof contextHandler;
				}
			},
		} as never;
		if (typeof turnContext.extension === "function") {
			turnContext.extension(registerPi);
		} else {
			turnContext.extension.factory(registerPi);
		}

		// 模拟新会话默认已有的 model_change / thinking_level_change 叶子条目 t0
		const branchEntries: SessionEntry[] = [
			{
				type: "thinking_level_change",
				id: "t0",
				parentId: null,
				timestamp: "2026-12-01T00:00:00Z",
				thinkingLevel: "medium",
			} as unknown as SessionEntry,
		];
		let leafId: string | null = "t0";
		let llmMessages: unknown[] | undefined;

		const sessionManager = {
			getCwd: () => "/tmp",
			getLeafId: () => leafId,
			getBranch: () => branchEntries,
			getEntry: (id: string) => branchEntries.find((entry) => entry.id === id),
			appendCustomEntry: (customType: string, data: unknown) => {
				const id = `c${branchEntries.length + 1}`;
				branchEntries.push({
					type: "custom",
					id,
					parentId: leafId,
					timestamp: "2026-12-01T00:00:01Z",
					customType,
					data,
				} as SessionEntry);
				leafId = id;
				return id;
			},
		};

		const session = {
			sessionId: "s-real-order",
			sessionFile: "/tmp/s-real-order.jsonl",
			isStreaming: false,
			isCompacting: false,
			sessionManager,
			subscribe: (next: (event: unknown) => void) => {
				listener = next;
				return () => {
					listener = undefined;
				};
			},
			prompt: async (text: string, run: FakeRun) => {
				run.preflightResult?.("started");
				const userMessage = {
					role: "user" as const,
					content: [{ type: "text" as const, text }],
					timestamp: 5678,
				};
				listener?.({ type: "message_start", message: userMessage });
				// runner.js emitContext 先对 messages 做 structuredClone 再调 context 钩子
				const contextResult = await contextHandler?.(
					{ messages: structuredClone([userMessage]) },
					{ cwd: "/tmp", model: { input: ["text"] }, sessionManager },
				);
				llmMessages = contextResult?.messages;
				// agent-session.js 先通知 message_end 监听，随后在同一同步栈内 appendMessage 落盘
				listener?.({ type: "message_end", message: userMessage });
				branchEntries.push({
					type: "message",
					id: "u1",
					parentId: leafId,
					timestamp: "2026-12-01T00:00:00.500Z",
					message: userMessage,
				} as unknown as SessionEntry);
				leafId = "u1";
			},
			clearQueue: () => ({ steering: [], followUp: [] }),
			getSteeringMessages: () => [],
			getFollowUpMessages: () => [],
			dispose: () => {},
			abort: async () => {},
		} as unknown as PiAgentContext["session"];

		const agent = new PiAgent({
			session,
			modelRuntime: {} as PiAgentContext["modelRuntime"],
			turnContext,
		});
		const events: SessionEvent[] = [];
		agent.subscribe((event) => events.push(event));

		const inlineRef: ContextRef = {
			id: "r1",
			placement: "inline",
			kind: "file",
			path: "BaiduNetdisk_8.7.9.102_x64.exe",
		};
		const mentions = [{ start: 3, end: 3 + "BaiduNetdisk_8.7.9.102_x64.exe".length, refId: "r1" }];
		await agent.prompt("看看 BaiduNetdisk_8.7.9.102_x64.exe  朱", {
			refs: [inlineRef],
			mentions,
		});
		await new Promise((resolve) => setTimeout(resolve, 0));

		// 1. 送往模型的首轮消息必须已经编译出 <facet_context> 与句内 <facet-ref>
		const compiledText =
			(llmMessages?.[0] as { content: Array<{ type: string; text?: string }> } | undefined)?.content[0]
				?.text ?? "";
		expect(compiledText).toContain("<facet_context>");
		expect(compiledText).toContain('path="BaiduNetdisk_8.7.9.102_x64.exe"');
		expect(compiledText).toContain(
			'看看 <facet-ref kind="file" id="r1" path="BaiduNetdisk_8.7.9.102_x64.exe" />  朱',
		);

		// 2. 落盘 custom 条目的 targetEntryId 必须指向 u1（而非 t0）
		const customEntry = branchEntries.find(
			(e) => e.type === "custom" && e.customType === FACET_CONTEXT_ENTRY_TYPE,
		);
		expect(customEntry).toMatchObject({
			type: "custom",
			customType: FACET_CONTEXT_ENTRY_TYPE,
			data: {
				targetEntryId: "u1",
				refs: [inlineRef],
				mentions,
			},
		});

		// 3. entry_committed 事件同样携带 refs 与 mentions，不会把实时用户气泡覆写成纯文本
		const committedUser = events.find((e) => e.type === "entry_committed" && e.entry.id === "u1");
		expect(
			committedUser?.type === "entry_committed" &&
				committedUser.entry.message?.role === "user" && {
					refs: committedUser.entry.message.refs,
					mentions: committedUser.entry.message.mentions,
				},
		).toEqual({
			refs: [inlineRef],
			mentions,
		});
	});
});

describe("继承条目", () => {
	it("取压缩后的活动路径，压缩前的历史不跟着走", () => {
		const manager = SessionManager.inMemory("/tmp/facet-inherit");
		const droppedId = manager.appendMessage({
			role: "user",
			content: [{ type: "text", text: "Q1" }],
			timestamp: 1,
		});
		const keptId = manager.appendMessage({
			role: "user",
			content: [{ type: "text", text: "Q2" }],
			timestamp: 2,
		});
		const compactionId = manager.appendCompaction("摘要", keptId, 10);
		const latestId = manager.appendMessage({
			role: "user",
			content: [{ type: "text", text: "Q3" }],
			timestamp: 3,
		});

		const entries = cloneContextEntries(manager);
		expect(entries.map((entry) => entry.id)).toEqual([compactionId, keptId, latestId]);
		expect(entries.some((entry) => entry.id === droppedId)).toBe(false);
		// 不带 SessionHeader：接收方按这批条目重建时会拿到新的 sessionId
		const receiver = SessionManager.inMemory("/tmp/facet-inherit-receiver", undefined, entries);
		expect(receiver.getSessionId()).not.toBe(manager.getSessionId());
	});

	it("交出的是副本，改动它不影响来源会话", () => {
		const manager = SessionManager.inMemory("/tmp/facet-inherit-copy");
		manager.appendMessage({ role: "user", content: [{ type: "text", text: "Q1" }], timestamp: 1 });
		const sourceIds = manager.getEntries().map((entry) => entry.id);

		const entries = cloneContextEntries(manager);
		const first = entries[0];
		if (first === undefined) {
			throw new Error("inherit copy is empty");
		}
		first.id = "改过的";
		expect(manager.getEntries().map((entry) => entry.id)).toEqual(sourceIds);
	});
});

describe("工具清单与重载诊断", () => {
	it("快照带出 tools 与 extensionIssues，切换工具与重载会推 tools 事件", async () => {
		let nextIssues = ["broken.ts: syntax error"];
		let reloaded = 0;
		const registeredTools = [
			{ name: "read", description: "Read file" },
			{ name: "mcp_search", description: "Search docs" },
		];
		const { agent, events } = createAgent({
			tools: registeredTools,
			activeToolNames: ["read", "mcp_search"],
			context: {
				extensionIssues: nextIssues,
				readExtensionIssues: () => nextIssues,
				initialize: async () => {},
			},
			reload: async () => {
				reloaded += 1;
				nextIssues = [];
			},
		});

		const snap = agent.snapshot();
		expect(snap.extensionIssues).toEqual(["broken.ts: syntax error"]);
		expect(snap.tools).toEqual([
			{ name: "read", description: "Read file", active: true },
			{ name: "mcp_search", description: "Search docs", active: true },
		]);

		await agent.initialize();
		expect(events.some((e) => e.type === "tools")).toBe(true);

		agent.setActiveTools(["read"]);
		expect(agent.snapshot().tools).toEqual([
			{ name: "read", description: "Read file", active: true },
			{ name: "mcp_search", description: "Search docs", active: false },
		]);
		expect(events.at(-1)).toEqual({
			type: "tools",
			tools: [
				{ name: "read", description: "Read file", active: true },
				{ name: "mcp_search", description: "Search docs", active: false },
			],
			activeToolNames: ["read"],
			extensionIssues: ["broken.ts: syntax error"],
		});

		await agent.reload();
		expect(reloaded).toBe(1);
		expect(agent.snapshot().extensionIssues).toBeUndefined();
		expect(events.at(-2)).toMatchObject({
			type: "tools",
			activeToolNames: ["read"],
			extensionIssues: [],
		});
		expect(events.at(-1)).toEqual({ type: "reloaded" });
		agent.dispose();
	});
});
