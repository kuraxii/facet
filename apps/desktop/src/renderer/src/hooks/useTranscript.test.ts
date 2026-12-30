/**
 * @vitest-environment jsdom
 *
 * 竖轨顶端「补一页」的可用状态。
 *
 * `client.hasMore` 是运行期游标上的取值：首屏那一页回来之前是 `false`，补完最后一页又归零，
 * 这两种变化都不会投影到 chat view。这一组只关心一件事——游标变了，交出去给竖轨用的
 * `hasMore` 也跟着变，不会停在挂载那一刻的取值上（那样「…」会一直灰着点不动）。
 */
import { type ChatView, createChatView, type SessionClient } from "@facet/client-core";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Transcript, useTranscript } from "./useTranscript.ts";

// React 19 的 act 只在测试环境里开关作批处理，这个开关是 React 的约定
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;

beforeEach(() => {
	vi.stubGlobal(
		"ResizeObserver",
		class {
			observe(): void {}
			disconnect(): void {}
			unobserve(): void {}
		},
	);
	vi.stubGlobal("requestAnimationFrame", () => 1);
	vi.stubGlobal("cancelAnimationFrame", () => undefined);
});

afterEach(() => {
	act(() => root?.unmount());
	root = undefined;
	document.body.innerHTML = "";
	vi.unstubAllGlobals();
});

/** 一台只记账的客户端：游标可以随时改，`loadOlder` 按排好的结果收场。 */
function fakeClient(): {
	client: SessionClient;
	setHasMore: (value: boolean) => void;
	queuePage: (page: { loaded: number; hasMore: boolean }) => void;
} {
	let hasMore = false;
	const queued: Array<{ loaded: number; hasMore: boolean }> = [];
	const client = {
		get hasMore() {
			return hasMore;
		},
		loadOlder: async () => {
			const page = queued.shift() ?? { loaded: 0, hasMore: false };
			hasMore = page.hasMore;
			return page;
		},
		chatView: () => undefined,
	} as unknown as SessionClient;
	return {
		client,
		setHasMore: (value: boolean) => {
			hasMore = value;
		},
		queuePage: (page) => queued.push(page),
	};
}

/**
 * 把 hook 的返回值抬出来给断言用。
 *
 * 组件放在模块层：每次渲染换一个组件类型会让 React 卸载重挂、状态被重置，
 * 那样根本测不到"游标变了以后要不要跟着对齐"。
 */
function TranscriptProbe(props: {
	client: SessionClient;
	activeFile: string;
	sink: { current: Transcript | undefined };
}): null {
	props.sink.current = useTranscript({
		client: props.client,
		chat: undefined,
		activeFile: props.activeFile,
		openedSessionId: "s1",
	});
	return null;
}

/** 挂一次宿主，返回把结果抬出来的 sink */
function mount(): {
	sink: { current: Transcript | undefined };
	render: (client: SessionClient, activeFile: string) => void;
} {
	const sink: { current: Transcript | undefined } = { current: undefined };
	const host = document.createElement("div");
	document.body.append(host);
	root = createRoot(host);
	return {
		sink,
		render: (client, activeFile) => {
			act(() => root?.render(createElement(TranscriptProbe, { client, activeFile, sink })));
		},
	};
}

/** 带一块可测滚动容器的探针：再挂一次渲染就能模拟分支历史重载。 */
function ScrollProbe(props: {
	client: SessionClient;
	chat: ChatView;
	activeFile: string;
	sink: { current: Transcript | undefined };
}): ReturnType<typeof createElement> {
	const transcript = useTranscript({
		client: props.client,
		chat: props.chat,
		activeFile: props.activeFile,
		openedSessionId: "s1",
	});
	props.sink.current = transcript;
	return createElement("div", {
		ref: (node: HTMLDivElement | null) => {
			if (node !== null) {
				Object.defineProperty(node, "scrollHeight", { configurable: true, value: 1200 });
				Object.defineProperty(node, "clientHeight", { configurable: true, value: 400 });
				Object.defineProperty(node, "clientWidth", { configurable: true, value: 600 });
			}
			transcript.scrollRef(node);
		},
	});
}

describe("分支指针移动后的滚动位置", () => {
	it("整段历史重载后即使原先停在中间也回到新历史末尾", () => {
		const { client } = fakeClient();
		const host = document.createElement("div");
		document.body.append(host);
		root = createRoot(host);
		const sink: { current: Transcript | undefined } = { current: undefined };
		const base = createChatView("chat:/s1");
		const render = (chat: ChatView): void => {
			act(() => root?.render(createElement(ScrollProbe, { client, chat, activeFile: "a.jsonl", sink })));
		};
		render(base);
		const element = sink.current?.scrollElement;
		expect(element).toBeDefined();
		if (element === undefined || element === null) {
			return;
		}
		expect(element.scrollTop).toBe(800);
		// 上滚离开底部
		element.scrollTop = 500;
		act(() => {
			element.dispatchEvent(new Event("scroll"));
		});
		expect(sink.current?.isPinned).toBe(false);
		// 分支指针移动：历史整段重载，代次递增
		render({ ...base, branchEpoch: 1 });
		expect(element.scrollTop).toBe(800);
		expect(sink.current?.isPinned).toBe(true);
	});
});

describe("补一页的可用状态", () => {
	it("首屏那一页回来之后跟着变可用", () => {
		const { client, setHasMore } = fakeClient();
		const view = mount();

		view.render(client, "a.jsonl");
		expect(view.sink.current?.hasMore).toBe(false);

		// 首页到达：游标有了值，但没有引起投影变化，只能靠一次渲染对齐
		setHasMore(true);
		view.render(client, "b.jsonl");
		expect(view.sink.current?.hasMore).toBe(true);
	});

	it("补到最后一页之后重新变回不可用", async () => {
		const { client, setHasMore, queuePage } = fakeClient();
		setHasMore(true);
		queuePage({ loaded: 42, hasMore: false });
		const view = mount();

		view.render(client, "a.jsonl");
		expect(view.sink.current?.hasMore).toBe(true);

		await act(async () => {
			view.sink.current?.loadOlderNow();
		});
		expect(view.sink.current?.hasMore).toBe(false);
	});
});

function SessionOutlineProbe(props: {
	client: SessionClient;
	openedSessionId: string;
	activeFile: string;
	sink: { current: Transcript | undefined };
}): ReturnType<typeof createElement> {
	const transcript = useTranscript({
		client: props.client,
		chat: createChatView(`chat:/${props.openedSessionId}`),
		activeFile: props.activeFile,
		openedSessionId: props.openedSessionId,
	});
	props.sink.current = transcript;
	return createElement("div");
}

describe("切换会话时的轻量大纲归属", () => {
	it("切到新会话的首帧立即丢弃旧会话大纲，避免小会话先闪现再消失", async () => {
		let resolveOutline: ((turns: readonly { entryId: string; prompt: string }[]) => void) | undefined;
		const { client } = fakeClient();
		(
			client as unknown as { loadOutline: () => Promise<readonly { entryId: string; prompt: string }[]> }
		).loadOutline = () =>
			new Promise((resolve) => {
				resolveOutline = resolve;
			});

		const host = document.createElement("div");
		document.body.append(host);
		root = createRoot(host);
		const sink: { current: Transcript | undefined } = { current: undefined };

		// 先打开会话 s1，拿到 2 条大纲
		act(() =>
			root?.render(
				createElement(SessionOutlineProbe, { client, openedSessionId: "s1", activeFile: "s1.jsonl", sink }),
			),
		);
		await act(async () => {
			resolveOutline?.([
				{ entryId: "e1", prompt: "第一句" },
				{ entryId: "e2", prompt: "第二句" },
			]);
			await Promise.resolve();
		});
		expect(sink.current?.outlineTurns).toHaveLength(2);

		// 切到小会话 s2：在 s2 的 loadOutline 尚未返回前，首帧大纲必须立刻为空，绝不残留 s1 的大纲
		act(() =>
			root?.render(
				createElement(SessionOutlineProbe, { client, openedSessionId: "s2", activeFile: "s2.jsonl", sink }),
			),
		);
		expect(sink.current?.outlineTurns).toEqual([]);

		// s2 的大纲返回后才生效
		await act(async () => {
			resolveOutline?.([{ entryId: "e-b1", prompt: "小会话一句" }]);
			await Promise.resolve();
		});
		expect(sink.current?.outlineTurns).toEqual([{ entryId: "e-b1", prompt: "小会话一句" }]);
	});
});
