/**
 * @vitest-environment jsdom
 *
 * 会话生命周期与启动挑选。
 *
 * - `pickStartupSession`：先看启动目录里最近更新的一条，一条都没有时退回全部会话里最近的一条；
 * - `useSessionLifecycle`：在初始页（`targetFile === undefined`）切换草稿主机时，不得自动打开新主机的历史或保活会话。
 */
import type { SessionClient } from "@facet/client-core";
import type { SessionSummary } from "@facet/protocol";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createWorkspaceSnapshot, type HostWorkspaceSnapshot } from "../workspace-state.ts";
import { pickStartupSession, type SessionLifecycle, useSessionLifecycle } from "./useSessionLifecycle.ts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;

afterEach(() => {
	act(() => root?.unmount());
	root = undefined;
	document.body.innerHTML = "";
});

function summary(path: string, cwd: string, modified: number): SessionSummary {
	return {
		id: path,
		path,
		cwd,
		name: undefined,
		parentSessionPath: undefined,
		created: 1,
		modified,
		firstMessage: "",
	};
}

function fakeClient(
	options: {
		sessions?: readonly SessionSummary[];
		currentFile?: string;
		cachedFiles?: readonly string[];
	} = {},
) {
	const sessions = options.sessions ?? [];
	let currentFile = options.currentFile;
	const cached = new Set(options.cachedFiles ?? []);
	const switchSession = vi.fn(async (path: string) => {
		currentFile = path;
	});
	const activateSession = vi.fn((path: string) => {
		currentFile = path;
		return { snapshot: { file: path } };
	});
	const release = vi.fn(async () => {
		currentFile = undefined;
	});
	const client = {
		get current() {
			return currentFile === undefined ? undefined : { snapshot: { file: currentFile } };
		},
		store: {
			subscribe: () => () => undefined,
			hasLoadedProjects: () => true,
			projectList: () => [],
			worktreeList: () => [],
			sessionList: () =>
				sessions.map((item) => ({
					summary: item,
					status: { activity: "idle" as const, pendingInput: false, seenAt: 0 },
				})),
		},
		onSessionReleased: () => () => undefined,
		hasSession: (path: string) => cached.has(path),
		listAgents: async () => ({ agents: [] }),
		refreshSessionList: async () => sessions,
		refreshProjects: async () => [],
		refreshWorktrees: async () => [],
		switchSession,
		activateSession,
		markSessionsSeen: async () => undefined,
		release,
	} as unknown as SessionClient;
	return { client, switchSession, activateSession, release };
}

function LifecycleProbe(props: {
	client: SessionClient;
	connectEpoch: number;
	targetFile: string | undefined;
	snapshot?: HostWorkspaceSnapshot;
	onActiveFileChange: (file: string | undefined) => void;
	sink: { current: SessionLifecycle | undefined };
}): null {
	props.sink.current = useSessionLifecycle({
		client: props.client,
		connectEpoch: props.connectEpoch,
		projectDir: undefined,
		snapshot: props.snapshot,
		targetFile: props.targetFile,
		onActiveFileChange: props.onActiveFileChange,
	});
	return null;
}

async function flushMicrotasks(): Promise<void> {
	await act(async () => {
		await Promise.resolve();
		await Promise.resolve();
		await Promise.resolve();
	});
}

describe("pickStartupSession", () => {
	it("优先启动目录里最近更新的一条", () => {
		const pool = [
			summary("/w/a1.jsonl", "/w", 3),
			summary("/w/a2.jsonl", "/w", 9),
			summary("/o/b.jsonl", "/o", 20),
		];
		expect(pickStartupSession(pool, "/w")?.path).toBe("/w/a2.jsonl");
	});

	it("启动目录里没有会话时取全部里最近的一条", () => {
		const pool = [summary("/o/b.jsonl", "/o", 20), summary("/o/c.jsonl", "/o", 7)];
		expect(pickStartupSession(pool, "/w")?.path).toBe("/o/b.jsonl");
	});

	it("一个会话都没有时为空", () => {
		expect(pickStartupSession([], "/w")).toBeUndefined();
	});

	it("目录尾部的斜杠不影响归属", () => {
		const pool = [summary("/w/a.jsonl", "/w/", 1), summary("/o/b.jsonl", "/o", 5)];
		expect(pickStartupSession(pool, "/w")?.path).toBe("/w/a.jsonl");
	});
});

describe("useSessionLifecycle 初始页切换 Host", () => {
	it("在初始页切换已就绪且带历史/保活会话的 Host 时，停留在无会话引导态不跳转", async () => {
		const local = fakeClient({ sessions: [] });
		const remote = fakeClient({
			sessions: [summary("/remote/s1.jsonl", "/remote", 10)],
			currentFile: "/remote/s1.jsonl",
		});
		const remoteSnapshot: HostWorkspaceSnapshot = {
			...createWorkspaceSnapshot(),
			activeSessionFile: "/remote/s1.jsonl",
		};
		const onActiveFileChange = vi.fn();
		const sink: { current: SessionLifecycle | undefined } = { current: undefined };

		const host = document.createElement("div");
		document.body.append(host);
		root = createRoot(host);

		act(() => {
			root?.render(
				createElement(LifecycleProbe, {
					client: local.client,
					connectEpoch: 1,
					targetFile: undefined,
					onActiveFileChange,
					sink,
				}),
			);
		});
		await flushMicrotasks();
		expect(sink.current?.activeFile).toBeUndefined();
		onActiveFileChange.mockClear();

		// 从初始页切换草稿主机到已连接且有历史会话的 remote
		act(() => {
			root?.render(
				createElement(LifecycleProbe, {
					client: remote.client,
					connectEpoch: 1,
					targetFile: undefined,
					snapshot: remoteSnapshot,
					onActiveFileChange,
					sink,
				}),
			);
		});
		await flushMicrotasks();

		expect(sink.current?.activeFile).toBeUndefined();
		expect(remote.switchSession).not.toHaveBeenCalled();
		expect(remote.activateSession).not.toHaveBeenCalled();
		expect(onActiveFileChange).not.toHaveBeenCalled();
	});

	it("在初始页切换尚未连接的 Host，待其异步连上后仍停留在引导态", async () => {
		const local = fakeClient({ sessions: [] });
		const remote = fakeClient({
			sessions: [summary("/remote/s2.jsonl", "/remote", 20)],
		});
		const onActiveFileChange = vi.fn();
		const sink: { current: SessionLifecycle | undefined } = { current: undefined };

		const host = document.createElement("div");
		document.body.append(host);
		root = createRoot(host);

		act(() => {
			root?.render(
				createElement(LifecycleProbe, {
					client: local.client,
					connectEpoch: 1,
					targetFile: undefined,
					onActiveFileChange,
					sink,
				}),
			);
		});
		await flushMicrotasks();
		onActiveFileChange.mockClear();

		// 先切换到还在连接中的远端主机（connectEpoch = 0）
		act(() => {
			root?.render(
				createElement(LifecycleProbe, {
					client: remote.client,
					connectEpoch: 0,
					targetFile: undefined,
					onActiveFileChange,
					sink,
				}),
			);
		});
		await flushMicrotasks();

		// 远端随后就绪（connectEpoch = 1），仍不应自动跳进远端会话
		act(() => {
			root?.render(
				createElement(LifecycleProbe, {
					client: remote.client,
					connectEpoch: 1,
					targetFile: undefined,
					onActiveFileChange,
					sink,
				}),
			);
		});
		await flushMicrotasks();

		expect(sink.current?.activeFile).toBeUndefined();
		expect(remote.switchSession).not.toHaveBeenCalled();
		expect(onActiveFileChange).not.toHaveBeenCalled();
	});

	it("明确选中远端会话（targetFile 非空）时正常切换并打开目标会话", async () => {
		const local = fakeClient({ sessions: [] });
		const remote = fakeClient({
			sessions: [summary("/remote/s3.jsonl", "/remote", 30)],
		});
		const onActiveFileChange = vi.fn();
		const sink: { current: SessionLifecycle | undefined } = { current: undefined };

		const host = document.createElement("div");
		document.body.append(host);
		root = createRoot(host);

		act(() => {
			root?.render(
				createElement(LifecycleProbe, {
					client: local.client,
					connectEpoch: 1,
					targetFile: undefined,
					onActiveFileChange,
					sink,
				}),
			);
		});
		await flushMicrotasks();
		onActiveFileChange.mockClear();

		act(() => {
			root?.render(
				createElement(LifecycleProbe, {
					client: remote.client,
					connectEpoch: 1,
					targetFile: "/remote/s3.jsonl",
					onActiveFileChange,
					sink,
				}),
			);
		});
		await flushMicrotasks();

		expect(remote.switchSession).toHaveBeenCalledWith("/remote/s3.jsonl");
		expect(sink.current?.activeFile).toBe("/remote/s3.jsonl");
		expect(onActiveFileChange).toHaveBeenCalledWith("/remote/s3.jsonl");
	});
});
