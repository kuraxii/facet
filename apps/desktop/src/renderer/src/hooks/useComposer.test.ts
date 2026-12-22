/**
 * @vitest-environment jsdom
 *
 * 输入区的发送闸门。
 *
 * 慢回执期间输入区看起来仍然「有内容、可以发」：草稿要等主机确认才收。这一组用例只关心一件
 * 事——同一段时间里点多少下都只发一条，并且主机的三种收场（回执、被拒、断线重连）之后还能
 * 接着发。图片编码用假的顶掉，好数它被调了几次。
 */
import type { ReclaimedQueueItem, SendOptions, SessionClient, SessionView } from "@facet/client-core";
import { type ContextRef, PI_AGENT_CAPABILITIES, PI_AGENT_ID } from "@facet/protocol";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { encodeImage } from "../image-encode.ts";
import { type Composer, useComposer } from "./useComposer.ts";
import { IMAGE_NOTICE_DURATION_MS } from "./useComposerImages.ts";

// 编码这一步要数次数：真的读 Blob 既慢又和用例无关
vi.mock("../image-encode.ts", async (importOriginal) => {
	const actual = await importOriginal<typeof import("../image-encode.ts")>();
	return {
		...actual,
		encodeImage: vi.fn(async (image: { mimeType: string }) => ({
			type: "image" as const,
			data: "AA==",
			mimeType: image.mimeType,
		})),
	};
});

// React 19 的 act 只在测试环境里开关作批处理，这个开关是 React 的约定
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** 会话视图：只有这份用例用到的字段是真的，别的按空闲态填。 */
function sessionView(file: string, hasPendingSend: boolean): SessionView {
	return {
		channel: `session:/${file}` as SessionView["channel"],
		state: {
			agentId: PI_AGENT_ID,
			capabilities: PI_AGENT_CAPABILITIES,
			acpMode: undefined,
			acpConfigOptions: [],
			initialization: { kind: "ready" },
			extensionUi: { prompts: [] },
			file,
			cwd: "/w",
			cwdExists: true,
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
			hasPendingSend,
		},
	};
}

/** 一台只记账不发包的客户端。 */
function fakeClient() {
	const state = {
		pending: false,
		sent: [] as string[],
		sentCalls: [] as Array<{ text: string; options?: SendOptions }>,
		demoted: 0,
		reverted: [] as string[],
		forked: [] as string[],
		sentListeners: new Set<(text: string) => void>(),
		reclaimListeners: new Set<(items: ReclaimedQueueItem[], sessionId: string) => void>(),
	};
	const client = {
		hasPendingSend: () => state.pending,
		send: (text: string, options?: SendOptions) => {
			state.sent.push(text);
			state.sentCalls.push({ text, ...(options === undefined ? {} : { options }) });
			return state.sent.length;
		},
		demoteSteering: () => {
			state.demoted += 1;
			return state.demoted;
		},
		revert: (entryId: string) => {
			state.reverted.push(entryId);
		},
		fork: async (entryId: string) => {
			state.forked.push(entryId);
			return { file: "/w/forked.jsonl" };
		},
		listCommands: async () => [],
		onSent: (listener: (text: string) => void) => {
			state.sentListeners.add(listener);
			return () => {
				state.sentListeners.delete(listener);
			};
		},
		onQueueReclaimed: (listener: (items: ReclaimedQueueItem[], sessionId: string) => void) => {
			state.reclaimListeners.add(listener);
			return () => {
				state.reclaimListeners.delete(listener);
			};
		},
	} as unknown as SessionClient;
	return {
		client,
		state,
		emitSent: (text: string) => {
			for (const listener of [...state.sentListeners]) {
				listener(text);
			}
		},
		emitReclaimed: (items: ReclaimedQueueItem[], sessionId = "a") => {
			for (const listener of [...state.reclaimListeners]) {
				listener(items, sessionId);
			}
		},
	};
}

/** 一次渲染要用的那几样东西。 */
interface ProbeProps {
	/** 假的会话客户端 */
	client: SessionClient;
	/** 当时的会话视图 */
	view: { file: string; hasPendingSend: boolean; pending: boolean };
	/** 每次渲染把 Hook 的返回值交回来 */
	sink: (composer: Composer) => void;
	/** 发送派发前通知回调 */
	onWillSend?: () => void;
}

/** 只负责把 Hook 挂起来的空组件：什么都不画，结果走 `sink`。 */
function Probe({ client, view, sink, onWillSend }: ProbeProps): null {
	sink(
		useComposer({
			client,
			session: sessionView(view.file, view.hasPendingSend),
			openedSessionId: "a",
			activeFile: view.file,
			activity: "idle",
			host: undefined,
			runSessionAction: (action, onDone) => void action().then(onDone),
			onWillSend,
		}),
	);
	return null;
}

/** 一份挂好的输入区：`current` 是最近一次渲染拿到的 Composer。 */
interface Harness {
	/** 最近一次渲染的返回值 */
	current: Composer;
	/** 交给客户端的那些文本，按派发顺序 */
	readonly sent: readonly string[];
	/** 改草稿并等渲染落定 */
	type(text: string): Promise<void>;
	/** 往当前草稿加一张待发图片 */
	addImage(): Promise<void>;
	/** 点一次发送（同一个事件循环里连点就是连点） */
	send(times?: number): Promise<void>;
	/** 换一份会话视图重渲染，模拟回执到达或切会话 */
	render(next: { file: string; hasPendingSend: boolean; pending: boolean }): Promise<void>;
	unmount(): void;
}

/** 把 Hook 挂进 jsdom。 */
async function mount(options?: { onWillSend?: () => void }): Promise<Harness> {
	const { client, state } = fakeClient();
	let current: Composer | undefined;
	let view = { file: "/w/a.jsonl", hasPendingSend: false, pending: false };
	const container = document.createElement("div");
	document.body.append(container);
	const root: Root = createRoot(container);

	const sink = (composer: Composer) => {
		current = composer;
	};

	await act(async () => {
		root.render(createElement(Probe, { client, view, sink, onWillSend: options?.onWillSend }));
	});

	const composer = (): Composer => {
		if (current === undefined) {
			throw new Error("Hook 没有渲染");
		}
		return current;
	};

	return {
		get current() {
			return composer();
		},
		get sent() {
			return state.sent;
		},
		async type(text) {
			await act(async () => {
				composer().updateDraft(text);
			});
		},
		async addImage() {
			await act(async () => {
				composer().addImages([new File([new Uint8Array([1, 2, 3])], "shot.png", { type: "image/png" })]);
			});
		},
		async send(times = 1) {
			await act(async () => {
				for (let index = 0; index < times; index += 1) {
					composer().send();
				}
				// 让编码那一小段异步跑完
				await Promise.resolve();
				await Promise.resolve();
			});
		},
		async render(next) {
			view = next;
			state.pending = next.pending;
			await act(async () => {
				root.render(createElement(Probe, { client, view, sink }));
			});
		},
		unmount() {
			act(() => {
				root.unmount();
			});
			container.remove();
		},
	} satisfies Harness;
}

/**
 * 内存里的 localStorage。
 *
 * 这个 jsdom 环境没带它（草稿落盘才用到），用例给它一份最小实现：能写能读能清就够。
 */
function installLocalStorage(): void {
	const store = new Map<string, string>();
	Object.defineProperty(globalThis, "localStorage", {
		configurable: true,
		value: {
			getItem: (key: string) => store.get(key) ?? null,
			setItem: (key: string, value: string) => void store.set(key, value),
			removeItem: (key: string) => void store.delete(key),
			clear: () => store.clear(),
		},
	});
}

beforeEach(() => {
	vi.mocked(encodeImage).mockClear();
	// jsdom 没有 objectURL：待发图片的预览地址只需要一个字符串
	(
		globalThis.URL as unknown as { createObjectURL: () => string; revokeObjectURL: () => void }
	).createObjectURL = () => "blob:preview";
	(globalThis.URL as unknown as { revokeObjectURL: () => void }).revokeObjectURL = () => {};
	installLocalStorage();
});

afterEach(() => {
	document.body.innerHTML = "";
});

describe("输入区的发送闸门", () => {
	it("慢回执期间连点三次只发一条，也只编码一次", async () => {
		const harness = await mount();
		await harness.type("你好");
		await harness.addImage();
		// 主机还没确认：客户端那边随时可能变，但这一帧里三次调用是连着来的
		await harness.send(3);

		expect(encodeImage).toHaveBeenCalledTimes(1);
		expect(harness.sent).toEqual(["你好"]);
		harness.unmount();
	});

	it("纯文本连点同样只发一条", async () => {
		const harness = await mount();
		await harness.type("你好");
		await harness.send(3);
		// 没有图片时编码不会跑，闸门靠占位与在途状态挡住后两下
		expect(encodeImage).not.toHaveBeenCalled();
		expect(harness.sent).toEqual(["你好"]);
		harness.unmount();
	});

	it("回执到达之后能接着发下一条", async () => {
		const harness = await mount();
		await harness.type("第一条");
		await harness.send();
		// 主机确认：在途状态清掉，草稿也被收走
		await harness.render({ file: "/w/a.jsonl", hasPendingSend: false, pending: false });
		await harness.type("第二条");
		await harness.send();

		expect(harness.sent).toEqual(["第一条", "第二条"]);
		harness.unmount();
	});

	it("在途时再点也不发，解锁后才发", async () => {
		const harness = await mount();
		await harness.type("还在路上");
		await harness.render({ file: "/w/a.jsonl", hasPendingSend: true, pending: true });
		// 客户端那一侧说还有一条没确认：闸门直接放弃，连编码都不该开始
		await harness.addImage();
		await harness.send(2);
		expect(encodeImage).not.toHaveBeenCalled();
		expect(harness.sent).toEqual([]);

		await harness.render({ file: "/w/a.jsonl", hasPendingSend: false, pending: false });
		await harness.send();
		expect(encodeImage).toHaveBeenCalledTimes(1);
		expect(harness.sent).toEqual(["还在路上"]);
		harness.unmount();
	});

	it("会话 A 在途时切到会话 B，B 照常发得出去", async () => {
		const harness = await mount();
		await harness.type("发给 A 的");
		// A 有一条还没确认
		await harness.render({ file: "/w/a.jsonl", hasPendingSend: true, pending: true });
		expect(harness.current.isSending).toBe(true);

		// 切到 B：B 自己没有在途发送，客户端读的也是 B
		await harness.render({ file: "/w/b.jsonl", hasPendingSend: false, pending: false });
		expect(harness.current.isSending).toBe(false);
		expect(harness.current.draft).toBe("");
		await harness.type("发给 B 的");
		await harness.send(2);
		expect(harness.sent).toEqual(["发给 B 的"]);
		harness.unmount();
	});

	it("删除会话调用 forgetDraft 后清掉对应草稿", async () => {
		const harness = await mount();
		await harness.type("待清理的草稿");
		expect(harness.current.draft).toBe("待清理的草稿");
		await act(async () => {
			harness.current.forgetDraft("/w/a.jsonl");
		});
		expect(harness.current.draft).toBe("");
		harness.unmount();
	});

	it("demoteSteering 转发到客户端，收到本会话队列回收时按序还原文本与图片", async () => {
		const fake = fakeClient();
		let current!: Composer;
		const host = document.createElement("div");
		const root = createRoot(host);
		await act(async () => {
			root.render(
				createElement(Probe, {
					client: fake.client,
					view: { file: "/w/a.jsonl", hasPendingSend: false, pending: false },
					sink: (value) => {
						current = value;
					},
				}),
			);
		});

		await act(async () => {
			current.demoteSteering();
		});
		expect(fake.state.demoted).toBe(1);

		await act(async () => {
			current.updateDraft("正在输入的草稿");
		});
		// 其他会话的回收通知不会污染当前输入框
		await act(async () => {
			fake.emitReclaimed([{ text: "别的会话" }], "other-session");
		});
		expect(current.draft).toBe("正在输入的草稿");

		await act(async () => {
			fake.emitReclaimed([
				{ text: "插话一" },
				{ text: "后续二", images: [{ type: "image", data: "AA==", mimeType: "image/png" }] },
			]);
		});
		expect(current.draft).toBe("插话一\n\n后续二\n\n正在输入的草稿");
		expect(current.pendingImages).toHaveLength(1);
		expect(current.pendingImages[0]?.mimeType).toBe("image/png");

		await act(async () => {
			root.unmount();
		});
	});

	it("仅有结构化引用也能发送，且慢回执清草稿只清发出的那批快照", async () => {
		const fake = fakeClient();
		let current!: Composer;
		const host = document.createElement("div");
		const root = createRoot(host);
		await act(async () => {
			root.render(
				createElement(Probe, {
					client: fake.client,
					view: { file: "/w/a.jsonl", hasPendingSend: false, pending: false },
					sink: (value) => {
						current = value;
					},
				}),
			);
		});

		const firstRef: ContextRef = {
			kind: "note",
			origin: "host",
			label: "本机",
			subject: "当前主机说明",
		};
		const lateRef: ContextRef = {
			kind: "file",
			path: "src/app.ts",
			start: 10,
			end: 20,
		};

		await act(async () => {
			current.addRef(firstRef);
		});
		await act(async () => {
			current.send();
			await Promise.resolve();
			await Promise.resolve();
		});
		expect(fake.state.sentCalls).toEqual([
			{ text: "", options: { refs: [expect.objectContaining(firstRef)] } },
		]);

		// 回执还没回来前用户新加了一条引用
		await act(async () => {
			current.addRef(lateRef);
		});
		await act(async () => {
			fake.emitSent("");
		});
		expect(current.pendingRefs).toEqual([expect.objectContaining(lateRef)]);

		await act(async () => {
			root.unmount();
		});
	});

	it("队列回收与回退/重试保持图片标识与结构化引用不丢", async () => {
		const fake = fakeClient();
		let current!: Composer;
		const host = document.createElement("div");
		const root = createRoot(host);
		await act(async () => {
			root.render(
				createElement(Probe, {
					client: fake.client,
					view: { file: "/w/a.jsonl", hasPendingSend: false, pending: false },
					sink: (value) => {
						current = value;
					},
				}),
			);
		});

		const commentRef: ContextRef = {
			kind: "file-comment",
			path: "src/save.tsx",
			start: 10,
			end: 20,
			body: "对齐左边距",
		};
		await act(async () => {
			fake.emitReclaimed([
				{
					text: "修一下按钮",
					images: [{ type: "image", data: "AA==", mimeType: "image/png", id: "shot-1", name: "save.png" }],
					refs: [commentRef],
				},
			]);
		});
		expect(current.draft).toBe("修一下按钮");
		expect(current.pendingImages[0]).toMatchObject({ id: "shot-1", name: "save.png", mimeType: "image/png" });
		expect(current.pendingRefs).toEqual([expect.objectContaining(commentRef)]);

		await act(async () => {
			current.removeRef(0);
			current.removeImage("shot-1");
		});
		await act(async () => {
			current.revertTo(
				"entry-1",
				"回到这一步",
				[
					{ data: "BB==", mimeType: "image/png", id: "shot-2", name: "card.png" },
					{ data: "BC==", mimeType: "image/png", id: "shot-2b", name: "card-2.png" },
				],
				[
					{ id: "ref-readme", kind: "file", path: "README.md" },
					{ id: "ref-design", kind: "file", path: "docs/design.md" },
				],
			);
		});
		expect(fake.state.reverted).toEqual(["entry-1"]);
		expect(current.draft).toBe("回到这一步");
		expect(current.pendingImages.map((item) => ({ id: item.id, name: item.name }))).toEqual([
			{ id: "shot-2", name: "card.png" },
			{ id: "shot-2b", name: "card-2.png" },
		]);
		expect(current.pendingRefs).toEqual([
			expect.objectContaining({ id: "ref-readme", kind: "file", path: "README.md" }),
			expect.objectContaining({ id: "ref-design", kind: "file", path: "docs/design.md" }),
		]);

		// 重复回退同一批附件时按 id 去重，不重复堆积
		await act(async () => {
			current.revertTo(
				"entry-1",
				"回到这一步",
				[
					{ data: "BB==", mimeType: "image/png", id: "shot-2", name: "card.png" },
					{ data: "BD==", mimeType: "image/png", id: "shot-2c", name: "card-3.png" },
				],
				[
					{ id: "ref-readme", kind: "file", path: "README.md" },
					{ id: "ref-app", kind: "file", path: "src/app.ts" },
				],
			);
		});
		expect(current.pendingImages.map((item) => item.id)).toEqual(["shot-2", "shot-2b", "shot-2c"]);
		expect(current.pendingRefs.map((item) => item.id)).toEqual(["ref-app", "ref-readme", "ref-design"]);

		await act(async () => {
			current.retryTurn(
				"entry-2",
				"重试这轮",
				[{ data: "CC==", mimeType: "image/png", id: "shot-3", name: "retry.png" }],
				[commentRef],
			);
			await Promise.resolve();
			await Promise.resolve();
		});
		expect(fake.state.forked).toEqual(["entry-2"]);
		expect(fake.state.sentCalls).toEqual([
			{
				text: "重试这轮",
				options: {
					images: [{ type: "image", data: "CC==", mimeType: "image/png", id: "shot-3", name: "retry.png" }],
					refs: [commentRef],
				},
			},
		]);

		await act(async () => {
			root.unmount();
		});
	});

	it("不支持的图片提示可手动关掉、切会话隐藏、发送清掉并会定时消退", async () => {
		vi.useFakeTimers();
		try {
			const fake = fakeClient();
			let current!: Composer;
			const host = document.createElement("div");
			const root = createRoot(host);
			const renderView = async (file: string) => {
				await act(async () => {
					root.render(
						createElement(Probe, {
							client: fake.client,
							view: { file, hasPendingSend: false, pending: false },
							sink: (value) => {
								current = value;
							},
						}),
					);
				});
			};
			await renderView("/w/a.jsonl");

			const badFile = new File(["yaml"], "app-update.yml", { type: "text/yaml" });
			await act(async () => {
				current.addImages([badFile]);
			});
			expect(current.imageNotice).toContain("app-update.yml");

			// 切到另一个会话不再带着旧会话的提示，切回来再点关闭会消失
			await renderView("/w/b.jsonl");
			expect(current.imageNotice).toBeUndefined();
			await renderView("/w/a.jsonl");
			expect(current.imageNotice).toContain("app-update.yml");
			await act(async () => {
				current.dismissImageNotice();
			});
			expect(current.imageNotice).toBeUndefined();

			// 再次触发后发送回执会清掉提示
			await act(async () => {
				current.addImages([badFile]);
			});
			expect(current.imageNotice).toContain("app-update.yml");
			await act(async () => {
				fake.emitSent("");
			});
			expect(current.imageNotice).toBeUndefined();

			// 不做任何操作时也会在超时后自动消退
			await act(async () => {
				current.addImages([badFile]);
			});
			expect(current.imageNotice).toContain("app-update.yml");
			await act(async () => {
				vi.advanceTimersByTime(IMAGE_NOTICE_DURATION_MS);
			});
			expect(current.imageNotice).toBeUndefined();

			await act(async () => {
				root.unmount();
			});
		} finally {
			vi.useRealTimers();
		}
	});

	it("发送前自动清理孤儿 inline 引用，且删掉正文中仍在使用的 chip 芯片会降级为 inline 保留", async () => {
		const fake = fakeClient();
		let current!: Composer;
		const host = document.createElement("div");
		const root = createRoot(host);
		await act(async () => {
			root.render(
				createElement(Probe, {
					client: fake.client,
					view: { file: "/w/a.jsonl", hasPendingSend: false, pending: false },
					sink: (value) => {
						current = value;
					},
				}),
			);
		});

		let orphanInlineId = "";
		let activeInlineId = "";
		await act(async () => {
			orphanInlineId = current.ensureInlineFileRef("src/orphan.ts").id ?? "";
			activeInlineId = current.ensureInlineFileRef("src/active.ts").id ?? "";
			current.addRef({
				id: "chip_quoted",
				kind: "note",
				origin: "host",
				label: "提交",
				subject: "提交说明",
			});
			// 正文引用了 src/active.ts 和 #ok，同时包含首尾空格（验证发送时对齐偏移）
			const body = "  看 src/active.ts 和 提交  ";
			const s1 = body.indexOf("src/active.ts");
			const s2 = body.indexOf("提交");
			current.updateDraftContent(body, [
				{ start: s1, end: s1 + 13, refId: activeInlineId },
				{ start: s2, end: s2 + 2, refId: "chip_quoted" },
			]);
		});

		expect(orphanInlineId.length).toBeGreaterThan(0);

		// 删除顶部 chip_quoted：因为正文仍引用了它，所以改为 placement: "inline" 而非物理删除
		await act(async () => {
			const idx = current.pendingRefs.findIndex((item) => item.id === "chip_quoted");
			current.removeRef(idx);
		});
		expect(current.pendingRefs.find((item) => item.id === "chip_quoted")?.placement).toBe("inline");

		await act(async () => {
			current.send();
			await Promise.resolve();
			await Promise.resolve();
		});

		const call = fake.state.sentCalls[0];
		if (call === undefined) {
			throw new Error("未发出消息");
		}
		expect(call.text).toBe("看 src/active.ts 和 提交");
		expect(call.options?.mentions).toEqual([
			{ start: 2, end: 15, refId: activeInlineId },
			{ start: 18, end: 20, refId: "chip_quoted" },
		]);
		// 孤儿 inline 引用被清理，活跃的 activeInlineId 与降级为 inline 的 chip_quoted 被正常发出
		expect(call.options?.refs?.map((item) => item.id)).toEqual([activeInlineId, "chip_quoted"]);

		await act(async () => {
			root.unmount();
		});
	});

	it("peekPendingRefs 与 encodePendingImages 不清空草稿与待发附件，便于延迟建 worktree 失败后保留草稿", async () => {
		const h = await mount();
		await h.addImage();
		await act(async () => {
			h.current.addRef({ kind: "file", path: "src/app.ts" });
		});
		await act(async () => {
			const inlineRef = h.current.ensureInlineFileRef("src/inline.ts");
			h.current.ensureInlineFileRef("src/orphan.ts");
			const text = "看下 src/inline.ts";
			const start = text.indexOf("src/inline.ts");
			h.current.updateDraftContent(text, [
				{ start, end: start + "src/inline.ts".length, refId: inlineRef.id ?? "" },
			]);
		});

		const refs = h.current.peekPendingRefs();
		const images = await h.current.encodePendingImages(h.current.pendingImages);
		expect(refs.map((item) => (item.kind === "file" ? item.path : ""))).toEqual([
			"src/app.ts",
			"src/inline.ts",
		]);
		expect(images).toHaveLength(1);
		expect(h.current.draft).toBe("看下 src/inline.ts");
		expect(h.current.pendingImages).toHaveLength(1);
		expect(h.current.pendingRefs).toHaveLength(3);

		h.unmount();
	});

	it("发出真实消息时调用 onWillSend，空草稿不触发", async () => {
		const onWillSend = vi.fn();
		const h = await mount({ onWillSend });

		// 空草稿回车不触发回底
		await h.send();
		expect(onWillSend).not.toHaveBeenCalled();

		// 正常文本消息发出前立刻通知回底
		await h.type("你好");
		await h.send();
		expect(onWillSend).toHaveBeenCalledTimes(1);
		expect(h.sent).toEqual(["你好"]);

		h.unmount();
	});

	it("reloadEpoch 递增时重新拉取命令清单", async () => {
		const listCommands = vi.fn(async () => []);
		const { client } = fakeClient();
		(client as unknown as { listCommands: typeof listCommands }).listCommands = listCommands;
		const container = document.createElement("div");
		document.body.append(container);
		const root = createRoot(container);
		const viewFor = (reloadEpoch: number): SessionView => ({
			...sessionView("/w/reload.jsonl", false),
			state: { ...sessionView("/w/reload.jsonl", false).state, reloadEpoch },
		});
		const renderWith = async (reloadEpoch: number): Promise<void> => {
			await act(async () => {
				root.render(
					createElement(() => {
						useComposer({
							client,
							session: viewFor(reloadEpoch),
							openedSessionId: "s-reload",
							activeFile: "/w/reload.jsonl",
							activity: "idle",
							host: undefined,
							runSessionAction: (action, onDone) => void action().then(onDone),
						});
						return null;
					}),
				);
			});
		};
		try {
			await renderWith(0);
			expect(listCommands).toHaveBeenCalledTimes(1);
			await renderWith(1);
			expect(listCommands).toHaveBeenCalledTimes(2);
		} finally {
			await act(async () => {
				root.unmount();
			});
			container.remove();
		}
	});
});
