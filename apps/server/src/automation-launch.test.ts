// @vitest-environment node
/**
 * 启动器的用例：用假会话中枢覆盖建会话参数、提示词投递、完成 / 失败 / 取消三种收尾与输出快照。
 */
import {
	type ActionFrame,
	type AutomationDefinition,
	type AutomationRun,
	assistantTextOf,
	clipRunOutput,
	type Message,
	makeChannel,
} from "@facet/protocol";
import { describe, expect, it, vi } from "vitest";
import { automationRunSessionName, createAutomationLauncher } from "./automation-launch.ts";
import type { AutomationWorktreeManager } from "./automation-worktree.ts";
import type { ActionSink, SessionHub } from "./session-hub.ts";

function automation(overrides: Partial<AutomationDefinition> = {}): AutomationDefinition {
	return {
		id: "a1",
		name: "Nightly",
		prompt: "Check things",
		schedule: { rrule: "FREQ=DAILY;BYHOUR=9;BYMINUTE=0", dtstart: 1_000 },
		enabled: true,
		nextRunAt: 5_000,
		cwd: "/work",
		createdAt: 1_000,
		updatedAt: 1_000,
		...overrides,
	};
}

function run(overrides: Partial<AutomationRun> = {}): AutomationRun {
	return {
		id: "r1",
		automationId: "a1",
		trigger: "scheduled",
		status: "pending",
		scheduledFor: new Date(2026, 0, 5, 9, 0, 0, 0).getTime(),
		createdAt: 5_000,
		...overrides,
	};
}

interface FakeHub {
	hub: SessionHub;
	createSession: ReturnType<typeof vi.fn>;
	openSession: ReturnType<typeof vi.fn>;
	prompt: ReturnType<typeof vi.fn>;
	release: ReturnType<typeof vi.fn>;
	emit(action: Parameters<ActionSink["send"]>[0]["action"]): void;
	setOutcome(outcome: { outcome: "completed" | "failed"; message?: string } | undefined): void;
	setPromptError(error: Error): void;
}

function fakeHub(options: { file?: string | undefined } = {}): FakeHub {
	const sinks = new Set<ActionSink>();
	let outcome: { outcome: "completed" | "failed"; message?: string } | undefined;
	const release = vi.fn();
	const createSession = vi.fn(async () => ({
		id: "s1",
		file: options.file === undefined ? "/sessions/s1.jsonl" : options.file,
		cwd: "/work",
	}));
	const openSession = vi.fn(async (file: string) => ({ id: "s1", file, cwd: "/work" }));
	const prompt = vi.fn(async () => undefined);
	let promptError: Error | undefined;
	const chatChannel = makeChannel("chat", "s1");
	const hub = {
		createSession,
		openSession,
		hold: () => ({ release }),
		subscribe: async (channel: string, _since: unknown, sink: ActionSink) => {
			if (channel === chatChannel) {
				sinks.add(sink);
			}
			return { seq: 1, resync: false, session: undefined };
		},
		unsubscribe: (channel: string, sink: ActionSink) => {
			if (channel === chatChannel) {
				sinks.delete(sink);
			}
		},
		turnTicket: () => ({ cancelled: () => false }),
		withSession: async (_sessionId: string, work: (agent: { prompt: typeof prompt }) => Promise<void>) => {
			if (promptError !== undefined) {
				throw promptError;
			}
			await work({ prompt });
		},
		statusOf: () => ({
			activity: "idle" as const,
			turnOutcome:
				outcome === undefined ? undefined : { at: 1, outcome: outcome.outcome, message: outcome.message },
			pendingInput: 0,
			seenAt: 0,
		}),
		cancelPendingTurns: vi.fn(),
		agent: () => ({ abort: vi.fn(async () => undefined) }),
	} as unknown as SessionHub;
	return {
		hub,
		createSession,
		openSession,
		prompt,
		release,
		emit: (action) => {
			const frame: ActionFrame = {
				type: "action",
				channel: chatChannel,
				action,
				serverSeq: 1,
				origin: undefined,
			};
			for (const sink of [...sinks]) {
				sink.send(frame);
			}
		},
		setOutcome: (next) => {
			outcome = next;
		},
		setPromptError: (error) => {
			promptError = error;
		},
	};
}

const assistant = (text: string): Extract<Message, { role: "assistant" }> => ({
	role: "assistant",
	content: [{ type: "text", text }],
	provider: "openai",
	model: "gpt-5",
	usage: {
		input: 0,
		output: 0,
		cacheRead: 0,
		cacheWrite: 0,
		reasoning: 0,
		totalTokens: 0,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
	},
	stopReason: "stop",
	timestamp: 1,
});

describe("createAutomationLauncher", () => {
	it("建会话时带 automation 标记与任务名，发出提示词，完成时抓末条助手文本做快照", async () => {
		const fake = fakeHub();
		const launcher = createAutomationLauncher({ hub: fake.hub, maxOutputChars: 10 });
		const item = run();
		const launched = await launcher.launch({ automation: automation(), run: item });
		expect(fake.createSession).toHaveBeenCalledWith(
			expect.objectContaining({
				cwd: "/work",
				automation: true,
				automationId: "a1",
				name: automationRunSessionName("Nightly", item.scheduledFor),
			}),
		);
		expect(fake.prompt).toHaveBeenCalledWith("Check things", {});
		expect(launched.sessionFile).toBe("/sessions/s1.jsonl");

		fake.emit({ type: "chat/messageAppended", messageId: "m1", message: assistant("第一段回答") });
		fake.emit({ type: "chat/messageUpdated", messageId: "m1", message: assistant("最终回答内容超过十个字") });
		fake.emit({ type: "chat/turnFinished", aborted: false });
		const result = await launched.done;
		expect(result).toEqual({
			status: "completed",
			output: "最终回答内容超过十个…",
		});
		expect(fake.release).toHaveBeenCalledTimes(1);
	});

	it("配置了非 Pi 代理后端时建会话带上 agentId", async () => {
		const fake = fakeHub();
		await createAutomationLauncher({ hub: fake.hub }).launch({
			automation: automation({ agentId: "claude-code" }),
			run: run(),
		});
		expect(fake.createSession).toHaveBeenCalledWith(
			expect.objectContaining({ agentId: "claude-code", automation: true }),
		);
	});

	it("开启复用会话且有上次会话文件时打开旧会话继续，不再新建", async () => {
		const fake = fakeHub();
		const launcher = createAutomationLauncher({ hub: fake.hub });
		const launched = await launcher.launch({
			automation: automation({ reuseSession: true }),
			run: run(),
			previousSessionFile: "/sessions/old.jsonl",
		});
		expect(fake.openSession).toHaveBeenCalledWith("/sessions/old.jsonl", "/work", {
			automation: true,
			automationId: "a1",
		});
		expect(fake.createSession).not.toHaveBeenCalled();
		expect(launched.sessionFile).toBe("/sessions/old.jsonl");
		expect(fake.prompt).toHaveBeenCalledWith("Check things", {});
		fake.emit({ type: "chat/turnFinished", aborted: false });
		await expect(launched.done).resolves.toEqual({ status: "completed" });
	});

	it("任务代理换成另一类后端时不复用旧会话（Pi 与 ACP 定位符不混用）", async () => {
		const fake = fakeHub();
		await createAutomationLauncher({ hub: fake.hub }).launch({
			automation: automation({ reuseSession: true, agentId: "claude-code" }),
			run: run(),
			previousSessionFile: "/sessions/old.jsonl",
		});
		expect(fake.openSession).not.toHaveBeenCalled();
		expect(fake.createSession).toHaveBeenCalledWith(expect.objectContaining({ agentId: "claude-code" }));
	});

	it("复用会话打不开时退回新建会话；未开启复用时即使有旧会话也新建", async () => {
		const failingOpen = fakeHub();
		failingOpen.openSession.mockRejectedValueOnce(new Error("session archived"));
		const fallback = await createAutomationLauncher({ hub: failingOpen.hub }).launch({
			automation: automation({ reuseSession: true }),
			run: run(),
			previousSessionFile: "/sessions/old.jsonl",
		});
		expect(failingOpen.createSession).toHaveBeenCalledTimes(1);
		expect(fallback.sessionFile).toBe("/sessions/s1.jsonl");

		const fresh = fakeHub();
		await createAutomationLauncher({ hub: fresh.hub }).launch({
			automation: automation(),
			run: run(),
			previousSessionFile: "/sessions/old.jsonl",
		});
		expect(fresh.openSession).not.toHaveBeenCalled();
		expect(fresh.createSession).toHaveBeenCalledTimes(1);
	});

	it("开启 worktree 时先建 worktree，用它的目录建会话并登记", async () => {
		const fake = fakeHub();
		const create = vi.fn(async (projectPath: string) => ({
			projectPath,
			path: "/worktrees/automation-1",
			branch: "(detached)",
			baseRef: "main",
			baseCommit: "abc123",
		}));
		const record = vi.fn();
		const discard = vi.fn(async () => undefined);
		const manager: AutomationWorktreeManager = { create, record, discard };
		const launched = await createAutomationLauncher({ hub: fake.hub, worktree: manager }).launch({
			automation: automation({ worktree: true }),
			run: run(),
		});
		expect(create).toHaveBeenCalledWith("/work");
		expect(fake.createSession).toHaveBeenCalledWith(
			expect.objectContaining({ cwd: "/worktrees/automation-1", automation: true }),
		);
		expect(record).toHaveBeenCalledWith(
			expect.objectContaining({ path: "/worktrees/automation-1" }),
			expect.objectContaining({ id: "s1", file: "/sessions/s1.jsonl" }),
		);
		expect(discard).not.toHaveBeenCalled();
		expect(launched.sessionFile).toBe("/sessions/s1.jsonl");
	});

	it("worktree 建不出来记 failed；会话建不起来则丢弃刚建的 worktree；未配置托管目录也记 failed", async () => {
		const fake = fakeHub();
		const create = vi.fn(async (projectPath: string) => ({
			projectPath,
			path: "/worktrees/automation-2",
			branch: "(detached)",
			baseRef: "main",
			baseCommit: "abc123",
		}));
		const discard = vi.fn(async () => undefined);
		const manager: AutomationWorktreeManager = { create, record: vi.fn(), discard };

		const broken = fakeHub();
		broken.createSession.mockRejectedValueOnce(new Error("cwd missing"));
		const failedLaunch = await createAutomationLauncher({ hub: broken.hub, worktree: manager }).launch({
			automation: automation({ worktree: true }),
			run: run(),
		});
		expect(discard).toHaveBeenCalledTimes(1);
		await expect(failedLaunch.done).resolves.toEqual({ status: "failed", error: "cwd missing" });

		const noCreate = createAutomationLauncher({
			hub: fake.hub,
			worktree: {
				create: async () => {
					throw new Error("Project is not a Git repository");
				},
				record: vi.fn(),
				discard: vi.fn(),
			},
		});
		const notRepo = await noCreate.launch({ automation: automation({ worktree: true }), run: run() });
		await expect(notRepo.done).resolves.toEqual({
			status: "failed",
			error: "Project is not a Git repository",
		});
		expect(fake.createSession).not.toHaveBeenCalled();

		const unconfigured = await createAutomationLauncher({ hub: fake.hub }).launch({
			automation: automation({ worktree: true }),
			run: run(),
		});
		await expect(unconfigured.done).resolves.toEqual({
			status: "failed",
			error: "Worktree directory is not configured",
		});
	});

	it("复用会话时不建新 worktree，沿用旧会话", async () => {
		const fake = fakeHub();
		const create = vi.fn();
		const manager: AutomationWorktreeManager = { create, record: vi.fn(), discard: vi.fn() };
		await createAutomationLauncher({ hub: fake.hub, worktree: manager }).launch({
			automation: automation({ worktree: true, reuseSession: true }),
			run: run(),
			previousSessionFile: "/sessions/old.jsonl",
		});
		expect(create).not.toHaveBeenCalled();
		expect(fake.openSession).toHaveBeenCalledTimes(1);
		expect(fake.createSession).not.toHaveBeenCalled();
	});

	it("aborted 的轮次记 cancelled，不写输出", async () => {
		const fake = fakeHub();
		const launcher = createAutomationLauncher({ hub: fake.hub });
		const launched = await launcher.launch({ automation: automation(), run: run() });
		fake.emit({ type: "chat/messageAppended", messageId: "m1", message: assistant("半截") });
		fake.emit({ type: "chat/turnFinished", aborted: true });
		await expect(launched.done).resolves.toEqual({ status: "cancelled" });
	});

	it("会话收尾是 failed 时带原话失败", async () => {
		const fake = fakeHub();
		fake.setOutcome({ outcome: "failed", message: "provider error" });
		const launched = await createAutomationLauncher({ hub: fake.hub }).launch({
			automation: automation(),
			run: run(),
		});
		fake.emit({ type: "chat/turnFinished", aborted: false });
		await expect(launched.done).resolves.toEqual({ status: "failed", error: "provider error" });
	});

	it("建会话失败、发提示词失败都收尾成 failed 并释放租约；没有会话文件时缺省", async () => {
		const failingCreate = fakeHub();
		failingCreate.createSession.mockRejectedValueOnce(new Error("cwd missing"));
		const failedLaunch = await createAutomationLauncher({ hub: failingCreate.hub }).launch({
			automation: automation(),
			run: run(),
		});
		expect(failedLaunch.sessionFile).toBeUndefined();
		await expect(failedLaunch.done).resolves.toEqual({ status: "failed", error: "cwd missing" });

		const failingPrompt = fakeHub();
		failingPrompt.setPromptError(new Error("session busy"));
		const promptFailed = await createAutomationLauncher({ hub: failingPrompt.hub }).launch({
			automation: automation(),
			run: run(),
		});
		await expect(promptFailed.done).resolves.toEqual({ status: "failed", error: "session busy" });
		expect(failingPrompt.release).toHaveBeenCalledTimes(1);
	});

	it("无目录任务省略 createSession 的 cwd（交由 SessionHub 回落到 scratchDir），且不允许启用 worktree", async () => {
		const fake = fakeHub();
		await createAutomationLauncher({ hub: fake.hub }).launch({
			automation: automation({ cwd: "" }),
			run: run(),
		});
		expect(fake.createSession).toHaveBeenCalledTimes(1);
		expect(fake.createSession.mock.calls[0]?.[0]).not.toHaveProperty("cwd");

		const wtFake = fakeHub();
		const wtLaunched = await createAutomationLauncher({ hub: wtFake.hub }).launch({
			automation: automation({ cwd: "", worktree: true }),
			run: run(),
		});
		expect(wtFake.createSession).not.toHaveBeenCalled();
		await expect(wtLaunched.done).resolves.toEqual({
			status: "failed",
			error: "Worktree requires a target directory",
		});
	});

	it("会话展示名带上本地时间的触发时刻", () => {
		const moment = new Date(2026, 0, 5, 9, 5, 0, 0).getTime();
		expect(automationRunSessionName("Nightly", moment)).toBe("Nightly · 01-05 09:05");
	});
});

describe("输出快照纯函数", () => {
	it("取助手消息的文本块；只有工具调用块时缺省", () => {
		expect(assistantTextOf(assistant("回答"))).toBe("回答");
		const toolOnly: Message = {
			...assistant(""),
			content: [{ type: "toolCall", id: "c1", name: "bash", arguments: {} }],
		};
		expect(assistantTextOf(toolOnly)).toBeUndefined();
		expect(
			assistantTextOf({ role: "user", content: [{ type: "text", text: "hi" }], timestamp: 1 }),
		).toBeUndefined();
	});

	it("截断到上限字符数", () => {
		expect(clipRunOutput("abcdef", 4)).toBe("abcd…");
		expect(clipRunOutput("abc", 4)).toBe("abc");
	});
});
