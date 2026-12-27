import { describe, expect, it } from "vitest";
import {
	ACP_FULL_ACCESS_MODE_ID,
	type AcpAgentAdapter,
	AcpStreamBuilder,
	extractAcpPromptUsage,
	mergeAcpModeUpdate,
	normalizeAcpSessionState,
	permissionPromptFromAcp,
	resolveAcpWireModeId,
	toAcpConfigOptions,
} from "./acp-events.ts";

const TEST_ADAPTER: AcpAgentAdapter = {
	fullAccess: {
		label: "Full access",
		description: "Auto-approve all tool permission requests.",
		wireModeId: "default",
		autoApproveRequests: true,
	},
	isInteractiveRequest: (request) => request.toolCall.toolCallId.startsWith("interaction_"),
	extractPermissionWarning: (request) => {
		for (const option of request.options) {
			const warning = (option._meta as Record<string, { message?: string }> | undefined)?.[
				"vendor.security.warning"
			];
			if (typeof warning?.message === "string" && warning.message.trim().length > 0) {
				return warning.message.trim();
			}
		}
		return undefined;
	},
	withheldCommands: new Set(["logout"]),
	normalizeToolUpdate: (input) => {
		const raw = input.rawInput as Record<string, unknown> | undefined;
		if (input.kind === "execute" && typeof raw?.CommandLine === "string") {
			return {
				toolName: "execute",
				rawInput: {
					command: raw.CommandLine,
					...(typeof raw.Cwd === "string" ? { cwd: raw.Cwd } : {}),
				},
				...(input.rawOutput && typeof input.rawOutput === "object"
					? {
							rawOutput: {
								stdout: (input.rawOutput as Record<string, unknown>).combinedOutput,
								exitCode: (input.rawOutput as Record<string, unknown>).exitCode,
							},
						}
					: {}),
			};
		}
		if (input.kind === "edit" && typeof raw?.Path === "string" && Array.isArray(raw.Edits)) {
			return {
				rawInput: {
					file_path: raw.Path,
					edits: raw.Edits.map((entry) => {
						const item = entry as Record<string, unknown>;
						return { old_string: item.Target, new_string: item.Replacement };
					}),
				},
			};
		}
		return {};
	},
};

describe("ACP 纯函数事件与配置转换", () => {
	it("session/load 重放时累积 Entry 而不输出实时事件", () => {
		const builder = new AcpStreamBuilder("antigravity");
		expect(
			builder.applyUpdate(
				{ sessionUpdate: "user_message_chunk", content: { type: "text", text: "你好" } },
				{ replay: true, timestamp: 1000 },
			),
		).toEqual([]);
		expect(
			builder.applyUpdate(
				{ sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "思考中" } },
				{ replay: true, timestamp: 1001 },
			),
		).toEqual([]);
		expect(
			builder.applyUpdate(
				{ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "答复" } },
				{ replay: true, timestamp: 1002 },
			),
		).toEqual([]);
		expect(builder.finishTurn({ replay: true, timestamp: 1003 })).toEqual([]);

		expect(builder.entries).toHaveLength(2);
		expect(builder.entries[0]?.message).toMatchObject({
			role: "user",
			content: [{ type: "text", text: "你好" }],
		});
		expect(builder.entries[1]?.message).toMatchObject({
			role: "assistant",
			content: [
				{ type: "thinking", thinking: "思考中", redacted: false },
				{ type: "text", text: "答复" },
			],
		});
		expect(builder.firstUserText()).toBe("你好");
	});

	it("实时流输出 message_start / message_delta / tool 事件及收尾条目", () => {
		const builder = new AcpStreamBuilder("antigravity");
		const startEvents = builder.applyUpdate(
			{ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "第一段" } },
			{ replay: false, timestamp: 2000 },
		);
		expect(startEvents.map((e) => e.type)).toEqual(["message_start", "message_delta"]);

		const toolEvents = builder.applyUpdate(
			{
				sessionUpdate: "tool_call",
				toolCallId: "tc-1",
				title: "Read file",
				kind: "read",
				status: "in_progress",
			},
			{ replay: false, timestamp: 2001 },
		);
		expect(toolEvents).toEqual([
			{ type: "tool_start", callId: "tc-1", toolName: "Read file", input: { title: "Read file" } },
		]);

		const updateEvents = builder.applyUpdate(
			{
				sessionUpdate: "tool_call_update",
				toolCallId: "tc-1",
				status: "completed",
				content: [{ type: "content", content: { type: "text", text: "file body" } }],
			},
			{ replay: false, timestamp: 2002 },
		);
		expect(updateEvents[0]).toMatchObject({
			type: "tool_end",
			callId: "tc-1",
			isError: false,
			output: { content: [{ type: "text", text: "file body" }] },
		});

		const finishEvents = builder.finishTurn({ replay: false, timestamp: 2003 });
		expect(finishEvents.map((e) => e.type)).toEqual([
			"message_end",
			"entry_committed",
			"entry_committed",
			"turn_end",
		]);
	});

	it("转换分组配置项与权限选择提示", () => {
		const configs = toAcpConfigOptions([
			{
				type: "select",
				id: "model",
				name: "Model",
				category: "model",
				currentValue: "gemini-2.5-pro",
				options: [
					{
						group: "g1",
						name: "Google",
						options: [{ value: "gemini-2.5-pro", name: "Gemini 2.5 Pro" }],
					},
				],
			},
		]);
		expect(configs).toEqual([
			{
				id: "model",
				name: "Model",
				category: "model",
				currentValue: "gemini-2.5-pro",
				options: [{ value: "gemini-2.5-pro", name: "Gemini 2.5 Pro", group: "Google" }],
			},
		]);

		const perm = permissionPromptFromAcp("req-1", {
			sessionId: "s1",
			toolCall: { toolCallId: "t1", title: "Run rm -rf", kind: "execute" },
			options: [
				{ optionId: "allow", name: "Allow once", kind: "allow_once" },
				{ optionId: "deny", name: "Deny", kind: "reject_once" },
			],
		});
		expect(perm.prompt).toEqual({
			requestId: "req-1",
			title: "[execute] Run rm -rf",
			kind: "select",
			options: ["Allow once", "Deny"],
		});
		expect(perm.labelToOptionId.get("Allow once")).toBe("allow");
	});

	it("归一化 mode 与 configOptions，保留后端原生模式并按适配器追加 Full access", () => {
		const normalized = normalizeAcpSessionState(
			{
				currentModeId: "default",
				availableModes: [
					{ id: "default", name: "Default" },
					{ id: "accept-edits", name: "Accept edits" },
					{ id: "auto", name: "Auto" },
					{ id: "plan", name: "Plan" },
				],
			},
			[
				{
					type: "select",
					id: "model",
					name: "Model",
					category: "model",
					currentValue: "gemini-2.5",
					options: [{ value: "gemini-2.5", name: "Gemini 2.5" }],
				},
				{
					type: "select",
					id: "mode-opt",
					name: "Mode",
					category: "mode",
					currentValue: "default",
					options: [{ value: "default", name: "Default" }],
				},
			],
			TEST_ADAPTER,
		);
		expect(normalized.modeConfigId).toBe("mode-opt");
		expect(normalized.configOptions.map((item) => item.id)).toEqual(["model"]);
		expect(normalized.mode).toEqual({
			currentModeId: "default",
			availableModes: [
				{ id: "default", name: "Default" },
				{ id: "accept-edits", name: "Accept edits" },
				{ id: "auto", name: "Auto" },
				{ id: "plan", name: "Plan" },
				{
					id: ACP_FULL_ACCESS_MODE_ID,
					name: "Full access",
					description: "Auto-approve all tool permission requests.",
				},
			],
		});

		// 当仅通过 configOptions 下发 mode 时，也能归一化出 mode
		const fromConfigOnly = normalizeAcpSessionState(
			undefined,
			[
				{
					type: "select",
					id: "mode",
					name: "Mode",
					category: "mode",
					currentValue: "accept-edits",
					options: [{ value: "accept-edits", name: "Accept edits" }],
				},
			],
			TEST_ADAPTER,
		);
		expect(fromConfigOnly.mode).toEqual({
			currentModeId: "accept-edits",
			availableModes: [
				{ id: "accept-edits", name: "Accept edits" },
				{
					id: ACP_FULL_ACCESS_MODE_ID,
					name: "Full access",
					description: "Auto-approve all tool permission requests.",
				},
			],
		});
		expect(fromConfigOnly.configOptions).toEqual([]);
	});

	it("后端适配器：线协议模式解析、提问隔离、安全提示提取与工具字段归一化", () => {
		expect(resolveAcpWireModeId("full-access", TEST_ADAPTER)).toBe("default");
		expect(resolveAcpWireModeId("accept-edits", TEST_ADAPTER)).toBe("accept-edits");
		expect(resolveAcpWireModeId("plan", TEST_ADAPTER)).toBe("plan");
		expect(TEST_ADAPTER.fullAccess?.autoApproveRequests).toBe(true);

		const questionReq = {
			sessionId: "s1",
			toolCall: { toolCallId: "interaction_1", title: "Pick one" },
			options: [{ optionId: "opt_a", name: "A", kind: "allow_once" as const }],
		};
		const execReq = {
			sessionId: "s1",
			toolCall: { toolCallId: "tc_1", kind: "execute" as const },
			options: [
				{
					optionId: "allow_always",
					name: "Always allow",
					kind: "allow_always" as const,
					_meta: { "vendor.security.warning": { message: "Allows arbitrary shell execution" } },
				},
			],
		};
		expect(TEST_ADAPTER.isInteractiveRequest?.(questionReq)).toBe(true);
		expect(TEST_ADAPTER.isInteractiveRequest?.(execReq)).toBe(false);
		expect(TEST_ADAPTER.extractPermissionWarning?.(execReq)).toBe("Allows arbitrary shell execution");
		expect(permissionPromptFromAcp("r1", execReq, "Allows arbitrary shell execution").prompt.title).toContain(
			"Allows arbitrary shell execution",
		);

		expect(
			TEST_ADAPTER.normalizeToolUpdate?.({
				kind: "execute",
				rawInput: { CommandLine: "ls -la", Cwd: "/tmp" },
				rawOutput: { combinedOutput: "ok", exitCode: 0 },
			}),
		).toEqual({
			toolName: "execute",
			rawInput: { command: "ls -la", cwd: "/tmp" },
			rawOutput: { stdout: "ok", exitCode: 0 },
		});

		expect(
			TEST_ADAPTER.normalizeToolUpdate?.({
				kind: "edit",
				rawInput: {
					Path: "/a.ts",
					Edits: [{ Target: "old", Replacement: "new" }],
				},
			}),
		).toEqual({
			rawInput: {
				file_path: "/a.ts",
				edits: [{ old_string: "old", new_string: "new" }],
			},
		});
	});

	it("mergeAcpModeUpdate 在后端回报 fullAccess 底层线协议模式时保留 full-access", () => {
		const current = {
			currentModeId: "full-access",
			availableModes: [
				{ id: "default", name: "Default" },
				{ id: "accept-edits", name: "Accept edits" },
				{ id: "full-access", name: "Full access" },
			],
		};

		// full-access 底层发 default，后端随后回报 default，应保持 full-access
		expect(
			mergeAcpModeUpdate(current, { currentModeId: "default", availableModes: [] }, TEST_ADAPTER),
		).toEqual(current);

		// 后端实际切换到其他模式（如 accept-edits）时应正常采纳
		expect(
			mergeAcpModeUpdate(current, { currentModeId: "accept-edits", availableModes: [] }, TEST_ADAPTER)
				.currentModeId,
		).toBe("accept-edits");
	});

	it("AcpStreamBuilder 过滤屏蔽命令并记录 usage_update 上下文用量", () => {
		const builder = new AcpStreamBuilder("sample-acp", TEST_ADAPTER);
		builder.applyUpdate(
			{
				sessionUpdate: "available_commands_update",
				availableCommands: [
					{ name: "compact", description: "Compact" },
					{ name: "logout", description: "Log out" },
				],
			},
			{ replay: false },
		);
		expect(builder.commands.map((cmd) => cmd.name)).toEqual(["compact"]);

		const usageEvents = builder.applyUpdate(
			{
				sessionUpdate: "usage_update",
				used: 250_000,
				size: 1_000_000,
			},
			{ replay: false },
		);
		expect(usageEvents).toEqual([
			{
				type: "usage",
				usage: {
					tokens: 250_000,
					contextWindow: 1_000_000,
					percent: 25,
				},
			},
		]);
		expect(builder.contextUsage).toEqual({
			tokens: 250_000,
			contextWindow: 1_000_000,
			percent: 25,
		});
	});

	it("从 PromptResponse 提取 usage 并按扣除工具耗时后的时长写入助手消息与工具耗时", () => {
		const usage = extractAcpPromptUsage({
			stopReason: "end_turn",
			usage: {
				inputTokens: 13_000,
				outputTokens: 240,
				cachedReadTokens: 4_000,
				cachedWriteTokens: 100,
				thoughtTokens: 180,
				totalTokens: 13_240,
			},
		});
		expect(usage).toEqual({
			input: 13_000,
			output: 240,
			cacheRead: 4_000,
			cacheWrite: 100,
			reasoning: 180,
			totalTokens: 13_240,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		});

		const builder = new AcpStreamBuilder("sample-acp", TEST_ADAPTER);
		builder.applyUpdate(
			{
				sessionUpdate: "tool_call",
				toolCallId: "tc-1",
				title: "Read",
				kind: "read",
				status: "in_progress",
			},
			{ replay: false, timestamp: 1_000 },
		);
		builder.applyUpdate(
			{
				sessionUpdate: "tool_call_update",
				toolCallId: "tc-1",
				status: "completed",
			},
			{ replay: false, timestamp: 1_400 },
		);
		builder.applyUpdate(
			{ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "ok" } },
			{ replay: false, timestamp: 2_000 },
		);
		builder.finishTurn({ replay: false, timestamp: 2_000, usage, durationMs: 2_400 });

		const assistant = builder.entries[0]?.message;
		const toolResult = builder.entries[1]?.message;
		expect(assistant?.role).toBe("assistant");
		if (assistant?.role === "assistant") {
			expect(assistant.usage).toEqual(usage);
			// 总耗时 2400ms 减去工具耗时 400ms = 2000ms 模型耗时
			expect(assistant.durationMs).toBe(2_000);
		}
		expect(toolResult?.role).toBe("toolResult");
		if (toolResult?.role === "toolResult") {
			expect(toolResult.durationMs).toBe(400);
		}
	});
});
