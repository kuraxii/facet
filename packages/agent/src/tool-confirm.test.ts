/**
 * 破坏性工具调用前的确认扩展：注解判定与确认分支。
 */
import type {
	ExtensionAPI,
	ExtensionContext,
	ToolCallEvent,
	ToolCallEventResult,
	ToolInfo,
} from "@earendil-works/pi-coding-agent";
import { describe, expect, it, vi } from "vitest";
import { facetToolConfirm, needsDestructiveConfirmation } from "./tool-confirm.ts";

type ToolCallHandler = (
	event: ToolCallEvent,
	ctx: ExtensionContext,
) => Promise<ToolCallEventResult | undefined> | ToolCallEventResult | undefined;

function makeHarness(tools: readonly ToolInfo[]) {
	let handler: ToolCallHandler | undefined;
	const pi = {
		on: (name: string, fn: ToolCallHandler) => {
			if (name === "tool_call") {
				handler = fn;
			}
			return () => undefined;
		},
		getAllTools: () => [...tools],
	} as unknown as ExtensionAPI;
	facetToolConfirm(pi);
	if (handler === undefined) {
		throw new Error("tool_call handler not registered");
	}
	const run = (event: ToolCallEvent, ctx: ExtensionContext) => Promise.resolve(handler?.(event, ctx));
	return { run };
}

function tool(name: string, annotations?: ToolInfo["annotations"]): ToolInfo {
	return {
		name,
		description: name,
		parameters: {},
		promptGuidelines: [],
		exposure: "direct",
		sourceInfo: {},
		...(annotations === undefined ? {} : { annotations }),
	} as unknown as ToolInfo;
}

function call(toolName: string, input: Record<string, unknown> = {}): ToolCallEvent {
	return { type: "tool_call", toolCallId: "c1", toolName, input } as unknown as ToolCallEvent;
}

function context(
	confirm: (title: string, message: string) => Promise<boolean>,
	hasUI = true,
): ExtensionContext {
	return { hasUI, ui: { confirm } } as unknown as ExtensionContext;
}

describe("破坏性工具确认", () => {
	it("只对 destructiveHint 且非只读的工具要求确认", () => {
		expect(needsDestructiveConfirmation(undefined)).toBe(false);
		expect(needsDestructiveConfirmation({})).toBe(false);
		expect(needsDestructiveConfirmation({ destructiveHint: false })).toBe(false);
		expect(needsDestructiveConfirmation({ destructiveHint: true, readOnlyHint: true })).toBe(false);
		expect(needsDestructiveConfirmation({ destructiveHint: true })).toBe(true);
		expect(needsDestructiveConfirmation({ destructiveHint: true, readOnlyHint: false })).toBe(true);
	});

	it("确认通过时放行，拒绝时拦下并说明原因", async () => {
		const destructive = tool("mcp__docs__delete", { destructiveHint: true });
		const accept = makeHarness([destructive]);
		const confirm = vi.fn(async () => true);
		expect(await accept.run(call("mcp__docs__delete", { id: 3 }), context(confirm))).toBeUndefined();
		expect(confirm).toHaveBeenCalledWith("Run mcp__docs__delete?", expect.stringContaining('{"id":3}'));

		const decline = makeHarness([destructive]);
		const denied = await decline.run(
			call("mcp__docs__delete"),
			context(async () => false),
		);
		expect(denied).toEqual({ block: true, reason: "User declined to run mcp__docs__delete." });
	});

	it("无界面时直接拦截，非破坏性工具不弹确认", async () => {
		const destructive = tool("mcp__docs__delete", { destructiveHint: true });
		const harness = makeHarness([destructive]);
		const confirm = vi.fn(async () => true);
		const blocked = await harness.run(call("mcp__docs__delete"), context(confirm, false));
		expect(blocked?.block).toBe(true);
		expect(confirm).not.toHaveBeenCalled();

		const readOnly = tool("mcp__docs__search", { readOnlyHint: true });
		const safe = makeHarness([readOnly]);
		expect(await safe.run(call("mcp__docs__search"), context(confirm))).toBeUndefined();
		expect(confirm).not.toHaveBeenCalled();
	});
});
