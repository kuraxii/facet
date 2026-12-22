/**
 * @vitest-environment jsdom
 *
 * 工作区文档与只读降级：目录不存在时停止文件监听与 Git 探测 RPC。
 */
import type { SessionClient, SessionView } from "@facet/client-core";
import { PI_AGENT_CAPABILITIES, PI_AGENT_ID, workspaceChannelFor } from "@facet/protocol";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { useWorkspaceDocs, type WorkspaceDocs } from "./useWorkspaceDocs.ts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function createSessionView(cwd: string, cwdExists: boolean): SessionView {
	return {
		channel: `session:${cwd}/s1.jsonl` as SessionView["channel"],
		state: {
			agentId: PI_AGENT_ID,
			capabilities: PI_AGENT_CAPABILITIES,
			acpMode: undefined,
			acpConfigOptions: [],
			initialization: { kind: "ready" },
			extensionUi: { prompts: [] },
			file: `${cwd}/s1.jsonl`,
			cwd,
			cwdExists,
			sideSessionId: undefined,
			title: undefined,
			model: undefined,
			thinkingLevel: "off",
			availableThinkingLevels: [],
			activeToolNames: [],
			tools: [],
			extensionIssues: [],
			mcpServers: [],
			phase: "idle",
			maintenance: undefined,
			contextUsage: undefined,
			stats: undefined,
			queued: { steering: [], followUp: [] },
			reloadEpoch: 0,
			hasPendingSend: false,
		},
	};
}

function fakeDocsClient() {
	let missingChannel: string | undefined;
	const listeners = new Set<() => void>();
	const watchWorkspace = vi.fn(() => () => {});
	const gitStatus = vi.fn(async () => ({ isRepo: true, files: [] }));
	const gitCommits = vi.fn(async () => ({ isRepo: true, commits: [], hasMore: false }));
	const readFile = vi.fn(async () => ({
		path: "a.ts",
		content: "",
		binary: false,
		size: 0,
		truncated: false,
	}));

	const client = {
		watchWorkspace,
		gitStatus,
		gitCommits,
		readFile,
		store: {
			subscribe: (listener: () => void) => {
				listeners.add(listener);
				return () => {
					listeners.delete(listener);
				};
			},
			workspaceRevision: () => 0,
			workspaceHistoryRevision: () => 0,
			workspaceMissing: (channel: string) => missingChannel === channel,
		},
	} as unknown as SessionClient;

	return {
		client,
		watchWorkspace,
		gitStatus,
		gitCommits,
		readFile,
		markMissing: (cwd: string) => {
			missingChannel = workspaceChannelFor(cwd);
			for (const listener of [...listeners]) {
				listener();
			}
		},
	};
}

function DocsProbe({
	client,
	session,
	sink,
}: {
	client: SessionClient;
	session: SessionView;
	sink: (docs: WorkspaceDocs) => void;
}): null {
	sink(
		useWorkspaceDocs({
			client,
			session,
			sessionKey: session.state.file ?? "",
			isChangesVisible: true,
			isHistoryVisible: true,
		}),
	);
	return null;
}

describe("useWorkspaceDocs 目录缺失降级", () => {
	it("cwdExists 为 false 时跳过 watchWorkspace 与 gitStatus / gitCommits", async () => {
		const fake = fakeDocsClient();
		let current: WorkspaceDocs | undefined;
		const container = document.createElement("div");
		document.body.append(container);
		const root = createRoot(container);

		await act(async () => {
			root.render(
				createElement(DocsProbe, {
					client: fake.client,
					session: createSessionView("/deleted/wt", false),
					sink: (docs) => {
						current = docs;
					},
				}),
			);
			await Promise.resolve();
		});

		expect(current?.isDirectoryMissing).toBe(true);
		expect(fake.watchWorkspace).not.toHaveBeenCalled();
		expect(fake.gitStatus).not.toHaveBeenCalled();
		expect(fake.gitCommits).not.toHaveBeenCalled();

		await act(async () => {
			await current?.openFile("/deleted/wt", "README.md");
		});
		expect(fake.readFile).not.toHaveBeenCalled();

		await act(async () => {
			root.unmount();
		});
	});

	it("收到 workspace/missing 推送后立即切换到缺失态", async () => {
		const fake = fakeDocsClient();
		let current: WorkspaceDocs | undefined;
		const container = document.createElement("div");
		document.body.append(container);
		const root = createRoot(container);

		await act(async () => {
			root.render(
				createElement(DocsProbe, {
					client: fake.client,
					session: createSessionView("/live/wt", true),
					sink: (docs) => {
						current = docs;
					},
				}),
			);
			await Promise.resolve();
		});

		expect(current?.isDirectoryMissing).toBe(false);
		expect(fake.watchWorkspace).toHaveBeenCalledTimes(1);

		await act(async () => {
			fake.markMissing("/live/wt");
			await Promise.resolve();
		});

		expect(current?.isDirectoryMissing).toBe(true);
		const statusCallsBefore = fake.gitStatus.mock.calls.length;
		const commitCallsBefore = fake.gitCommits.mock.calls.length;
		await act(async () => {
			await current?.refreshChanges({ force: true });
			await current?.refreshCommits({ force: true });
			await current?.openFile("/live/wt", "a.ts");
		});
		expect(fake.gitStatus).toHaveBeenCalledTimes(statusCallsBefore);
		expect(fake.gitCommits).toHaveBeenCalledTimes(commitCallsBefore);
		expect(fake.readFile).not.toHaveBeenCalled();

		await act(async () => {
			root.unmount();
		});
	});
});
