/**
 * 会话内项目资源信任提示：待确认条件的判定、信任后会话重载与拒绝后的静默。
 */
// @vitest-environment jsdom
import type { SessionClient } from "@facet/client-core";
import type { McpProjectTrustStatus } from "@facet/protocol";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import {
	type ProjectTrustPrompt,
	type ProjectTrustPromptOptions,
	useProjectTrustPrompt,
} from "./useProjectTrustPrompt.ts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const CWD = "/work/project";

function makeStatus(patch: Partial<McpProjectTrustStatus> = {}): McpProjectTrustStatus {
	return {
		cwd: CWD,
		requiresTrust: true,
		hasProjectMcp: true,
		decision: null,
		...patch,
	};
}

function makeClient(status: McpProjectTrustStatus) {
	const setProjectTrust = vi.fn(async (_cwd: string, trusted: boolean | null) => ({
		...status,
		decision: trusted,
	}));
	const reloadSession = vi.fn(async () => undefined);
	const client = {
		getProjectTrust: vi.fn(async () => status),
		setProjectTrust,
		reloadSession,
	} as unknown as SessionClient;
	return { client, setProjectTrust, reloadSession };
}

function Harness(props: {
	options: ProjectTrustPromptOptions;
	onValue: (value: ProjectTrustPrompt) => void;
}): null {
	props.onValue(useProjectTrustPrompt(props.options));
	return null;
}

function mount(options: ProjectTrustPromptOptions) {
	let latest: ProjectTrustPrompt | undefined;
	const root = createRoot(document.createElement("div"));
	act(() => {
		root.render(
			createElement(Harness, {
				options,
				onValue: (value) => {
					latest = value;
				},
			}),
		);
	});
	const flush = async (): Promise<void> => {
		await act(async () => {
			await new Promise((resolve) => setTimeout(resolve, 0));
		});
	};
	return {
		flush,
		get current(): ProjectTrustPrompt {
			if (latest === undefined) {
				throw new Error("hook not mounted");
			}
			return latest;
		},
		unmount: () => {
			act(() => root.unmount());
		},
	};
}

describe("项目资源信任提示", () => {
	it("未决策且目录含项目资源时给出提示，信任后提交决定并重载会话", async () => {
		const { client, setProjectTrust, reloadSession } = makeClient(makeStatus());
		const view = mount({ client, cwd: CWD, enabled: true, canReload: true });
		await view.flush();
		expect(view.current.cwd).toBe(CWD);

		await act(async () => {
			await view.current.accept();
		});
		expect(setProjectTrust).toHaveBeenCalledWith(CWD, true);
		expect(reloadSession).toHaveBeenCalledTimes(1);
		expect(view.current.cwd).toBeUndefined();
		view.unmount();
	});

	it("拒绝时只记录决定，不重载会话", async () => {
		const { client, setProjectTrust, reloadSession } = makeClient(makeStatus());
		const view = mount({ client, cwd: CWD, enabled: true, canReload: true });
		await view.flush();

		await act(async () => {
			await view.current.decline();
		});
		expect(setProjectTrust).toHaveBeenCalledWith(CWD, false);
		expect(reloadSession).not.toHaveBeenCalled();
		expect(view.current.cwd).toBeUndefined();
		view.unmount();
	});

	it("已决策、目录不需要信任、scratch 目录或未启用时不提示", async () => {
		const decided = makeClient(makeStatus({ decision: true }));
		const decidedView = mount({ client: decided.client, cwd: CWD, enabled: true, canReload: true });
		await decidedView.flush();
		expect(decidedView.current.cwd).toBeUndefined();
		decidedView.unmount();

		const noResources = makeClient(makeStatus({ requiresTrust: false }));
		const noResourcesView = mount({ client: noResources.client, cwd: CWD, enabled: true, canReload: true });
		await noResourcesView.flush();
		expect(noResourcesView.current.cwd).toBeUndefined();
		noResourcesView.unmount();

		const scratchCwd = "/home/u/.facet/scratch";
		const scratch = makeClient(makeStatus({ cwd: scratchCwd }));
		const scratchView = mount({ client: scratch.client, cwd: scratchCwd, enabled: true, canReload: true });
		await scratchView.flush();
		expect(scratchView.current.cwd).toBeUndefined();
		scratchView.unmount();

		const disabled = makeClient(makeStatus());
		const disabledView = mount({ client: disabled.client, cwd: CWD, enabled: false, canReload: true });
		await disabledView.flush();
		expect(disabledView.current.cwd).toBeUndefined();
		expect(disabled.client.getProjectTrust).not.toHaveBeenCalled();
		disabledView.unmount();
	});
});
