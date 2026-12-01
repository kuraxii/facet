import type { AgentMessage } from "@earendil-works/pi-agent-core";
import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import type { ContextRef, Message } from "@facet/protocol";
import { describe, expect, it } from "vitest";
import {
	attachTurnContextToEntry,
	attachTurnContextToMessage,
	createTurnContextObserver,
	FACET_CONTEXT_ENTRY_TYPE,
	injectTurnContextMessages,
	readTurnContextByEntryId,
} from "./pi-turn-context.ts";

const REF: ContextRef = {
	kind: "browser-comment",
	pageUrl: "https://example.com",
	selector: "button.save",
	imageId: "img_1",
	body: "这个保存按钮点不了",
};

function userMsg(text: string, timestamp: number, hasImage = true): AgentMessage {
	return {
		role: "user",
		content: [
			{ type: "text", text },
			...(hasImage ? [{ type: "image" as const, data: "AAAA", mimeType: "image/png" }] : []),
		],
		timestamp,
	};
}

describe("pi-turn-context", () => {
	it("从分支 custom 条目解析出 targetEntryId 映射并合并到 UserMessage", () => {
		const msg = userMsg("帮我看下", 1000, true);
		const branch = [
			{
				type: "message",
				id: "u1",
				parentId: null,
				timestamp: "2026-12-01T00:00:01.000Z",
				message: msg,
			},
			{
				type: "custom",
				id: "c1",
				parentId: "u1",
				timestamp: "2026-12-01T00:00:01.001Z",
				customType: FACET_CONTEXT_ENTRY_TYPE,
				data: {
					targetEntryId: "u1",
					refs: [REF],
					images: [{ id: "img_1", name: "shot.png" }],
				},
			},
		] as unknown as SessionEntry[];

		const byId = readTurnContextByEntryId(branch);
		expect(byId.get("u1")).toEqual({
			targetEntryId: "u1",
			refs: [REF],
			images: [{ id: "img_1", name: "shot.png" }],
		});

		const protocolUser: Message = {
			role: "user",
			content: [
				{ type: "text", text: "帮我看下" },
				{ type: "image", data: "AAAA", mimeType: "image/png" },
			],
			timestamp: 1000,
		};
		const enriched = attachTurnContextToMessage(protocolUser, byId.get("u1"));
		expect(enriched).toEqual({
			role: "user",
			content: [
				{ type: "text", text: "帮我看下" },
				{ type: "image", data: "AAAA", mimeType: "image/png", id: "img_1", name: "shot.png" },
			],
			refs: [REF],
			timestamp: 1000,
		});
		const enrichedEntry = attachTurnContextToEntry(
			{
				id: "u1",
				parentId: null,
				kind: "message",
				timestamp: "2026-12-01T00:00:01.000Z",
				message: protocolUser,
			},
			byId,
		);
		expect((enrichedEntry.message as Extract<Message, { role: "user" }>).refs).toEqual([REF]);
	});

	it("injectTurnContextMessages 仅修改返回副本中的模型文本，不改原始消息，且支持无视觉降级", () => {
		const m1 = userMsg("修这个", 1000, true);
		const branch = [
			{
				type: "message",
				id: "u1",
				parentId: null,
				timestamp: "2026-12-01T00:00:01.000Z",
				message: m1,
			},
			{
				type: "custom",
				id: "c1",
				parentId: "u1",
				timestamp: "2026-12-01T00:00:01.001Z",
				customType: FACET_CONTEXT_ENTRY_TYPE,
				data: {
					targetEntryId: "u1",
					refs: [REF],
					images: [{ id: "img_1", name: "shot.png" }],
				},
			},
		] as unknown as SessionEntry[];

		const withVision = injectTurnContextMessages({
			messages: [m1],
			branch,
			supportsImages: true,
		});
		expect(withVision).toBeDefined();
		const textWithVision =
			(withVision?.[0] as { content: Array<{ type: string; text?: string }> } | undefined)?.content[0]
				?.text ?? "";
		expect(textWithVision).not.toContain("<image ");
		expect(textWithVision).not.toContain("image-id=");
		expect(textWithVision).not.toContain('image-status="missing"');
		expect(textWithVision.endsWith("修这个")).toBe(true);
		// 原消息与图片块都不被篡改
		expect((m1 as { content: Array<{ type: string; text?: string; id?: string }> }).content[0]?.text).toBe(
			"修这个",
		);
		expect(
			(m1 as { content: Array<{ type: string; text?: string; id?: string }> }).content[1]?.id,
		).toBeUndefined();

		// 切到不支持视觉的模型时，imageId 自动变成 image-status="missing"
		const withoutVision = injectTurnContextMessages({
			messages: [m1],
			branch,
			supportsImages: false,
		});
		const textWithoutVision =
			(withoutVision?.[0] as { content: Array<{ type: string; text?: string }> } | undefined)?.content[0]
				?.text ?? "";
		expect(textWithoutVision).toContain('image-status="missing"');
		expect(textWithoutVision).not.toContain('image-id="img_1"');
	});

	it("空正文 + refs 在注入模型上下文时变为非空信封，支持运行期 inFlight 映射", () => {
		const m1 = userMsg("", 2000, false);
		const inFlight = new WeakMap<object, { refs: readonly ContextRef[] }>();
		inFlight.set(m1, { refs: [{ kind: "file", path: "src/app.ts", start: 10, end: 20 }] });
		const injected = injectTurnContextMessages({
			messages: [m1],
			branch: [],
			supportsImages: true,
			inFlightByMessage: inFlight,
		});
		expect(injected).toBeDefined();
		const text =
			(injected?.[0] as { content: Array<{ type: string; text?: string }> } | undefined)?.content[0]?.text ??
			"";
		expect(text.startsWith("<facet_context>")).toBe(true);
		expect(text).toContain('<file path="src/app.ts" start="10" end="20" />');
	});

	it("持久化与重放时保留 mentions 偏移表并在注入模型时投影句内标签", () => {
		const fileRef: ContextRef = { id: "r1", placement: "inline", kind: "file", path: "src/app.ts" };
		const msg = userMsg("请看 app.ts 这里", 3000, false);
		const branch = [
			{
				type: "message",
				id: "u3",
				parentId: null,
				timestamp: "2026-12-01T00:00:03.000Z",
				message: msg,
			},
			{
				type: "custom",
				id: "c3",
				parentId: "u3",
				timestamp: "2026-12-01T00:00:03.001Z",
				customType: FACET_CONTEXT_ENTRY_TYPE,
				data: {
					targetEntryId: "u3",
					refs: [fileRef],
					mentions: [{ start: 3, end: 9, refId: "r1" }],
				},
			},
		] as unknown as SessionEntry[];

		const byId = readTurnContextByEntryId(branch);
		expect(byId.get("u3")?.mentions).toEqual([{ start: 3, end: 9, refId: "r1" }]);

		const protocolUser: Message = {
			role: "user",
			content: [{ type: "text", text: "请看 app.ts 这里" }],
			timestamp: 3000,
		};
		const enriched = attachTurnContextToMessage(protocolUser, byId.get("u3"));
		expect((enriched as Extract<Message, { role: "user" }>).mentions).toEqual([
			{ start: 3, end: 9, refId: "r1" },
		]);

		const injected = injectTurnContextMessages({
			messages: [msg],
			branch,
			supportsImages: true,
			fileStats: new Map([["src/app.ts", { lines: 42, bytes: 900 }]]),
		});
		const compiledText =
			(injected?.[0] as { content: Array<{ type: string; text?: string }> } | undefined)?.content[0]?.text ??
			"";
		expect(compiledText).toContain('<file id="r1" path="src/app.ts" lines="42" />');
		expect(compiledText.endsWith('请看 <facet-ref kind="file" id="r1" path="src/app.ts" /> 这里')).toBe(true);
	});

	it("context 钩子收到 structuredClone 后的在途消息时仍能命中 bindInFlight 并注入信封", async () => {
		const observer = createTurnContextObserver();
		let contextHandler:
			| ((
					event: { messages: AgentMessage[] },
					ctx: { cwd: string; model?: { input: string[] }; sessionManager: { getBranch(): SessionEntry[] } },
			  ) => Promise<{ messages: AgentMessage[] } | undefined>)
			| undefined;
		const registerPi = {
			on: (eventName: string, handler: unknown) => {
				if (eventName === "context") {
					contextHandler = handler as typeof contextHandler;
				}
			},
		} as never;
		if (typeof observer.extension === "function") {
			observer.extension(registerPi);
		} else {
			observer.extension.factory(registerPi);
		}

		const fileRef: ContextRef = {
			id: "r1",
			placement: "inline",
			kind: "file",
			path: "BaiduNetdisk_8.7.9.102_x64.exe",
		};
		const m1 = userMsg("看看 BaiduNetdisk_8.7.9.102_x64.exe  朱", 4000, false);
		observer.bindInFlight(m1, {
			refs: [fileRef],
			mentions: [{ start: 3, end: 3 + "BaiduNetdisk_8.7.9.102_x64.exe".length, refId: "r1" }],
		});

		const result = await contextHandler?.(
			{ messages: structuredClone([m1]) },
			{ cwd: "/tmp", model: { input: ["text"] }, sessionManager: { getBranch: () => [] } },
		);
		const injectedText =
			(result?.messages[0] as { content: Array<{ type: string; text?: string }> } | undefined)?.content[0]
				?.text ?? "";
		expect(injectedText).toContain("<facet_context>");
		expect(injectedText).toContain('path="BaiduNetdisk_8.7.9.102_x64.exe"');
		expect(injectedText).toContain(
			'看看 <facet-ref kind="file" id="r1" path="BaiduNetdisk_8.7.9.102_x64.exe" />  朱',
		);

		observer.unbindInFlight?.(m1);
	});
});
