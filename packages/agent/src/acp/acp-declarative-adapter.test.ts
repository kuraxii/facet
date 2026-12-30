import type { RequestPermissionRequest } from "@agentclientprotocol/sdk";
import { describe, expect, it } from "vitest";
import { compileDeclarativeAcpAdapter } from "./acp-declarative-adapter.ts";

describe("compileDeclarativeAcpAdapter", () => {
	it("compiles declarative rules into a full AcpAgentAdapter", () => {
		const adapter = compileDeclarativeAcpAdapter({
			fullAccess: {
				label: "Full access",
				wireModeId: "default",
				autoApproveRequests: true,
			},
			interactiveToolCallIdPrefixes: ["interaction_"],
			permissionWarningPaths: ["security.warning", "warning"],
			withheldCommands: ["logout"],
			toolNormalization: [
				{
					kind: "execute",
					toolName: "bash",
					inputKeyAliases: { cmd: "command" },
					outputKeyAliases: { out: "stdout" },
				},
			],
			fallbackPaths: ["/opt/demo/bin/demo-cli"],
			auth: {
				methodId: "oauth-personal",
				loginArgs: ["--login"],
				unsetEnv: ["NOISY_FLAG"],
				setEnv: { DISABLE_AUTO_UPDATE: "1" },
				authUrlPattern: "Open\\s+(https://\\S+)",
			},
		});

		expect(adapter.fullAccess?.autoApproveRequests).toBe(true);
		expect(adapter.withheldCommands?.has("logout")).toBe(true);

		const interactiveReq = {
			sessionId: "s1",
			toolCall: { toolCallId: "interaction_42", rawInput: {} },
			options: [],
		} as unknown as RequestPermissionRequest;
		const execReq = {
			sessionId: "s1",
			toolCall: { toolCallId: "call_1", rawInput: { security: { warning: "Runs shell command" } } },
			options: [],
		} as unknown as RequestPermissionRequest;
		expect(adapter.isInteractiveRequest?.(interactiveReq)).toBe(true);
		expect(adapter.isInteractiveRequest?.(execReq)).toBe(false);
		expect(adapter.extractPermissionWarning?.(execReq)).toBe("Runs shell command");

		const norm = adapter.normalizeToolUpdate?.({
			kind: "execute",
			rawInput: { cmd: "ls -la" },
			rawOutput: { out: "README.md" },
		});
		expect(norm).toEqual({
			toolName: "bash",
			rawInput: { command: "ls -la" },
			rawOutput: { stdout: "README.md" },
		});

		expect(adapter.resolveCommand?.("demo-cli", (p) => p === "/opt/demo/bin/demo-cli")).toBe(
			"/opt/demo/bin/demo-cli",
		);
		expect(adapter.resolveCommand?.("demo-cli", () => false)).toBeUndefined();

		const env = adapter.auth?.prepareEnv?.({ PATH: "/usr/bin", NOISY_FLAG: "1" });
		expect(env).toEqual({ PATH: "/usr/bin", DISABLE_AUTO_UPDATE: "1" });
		expect(adapter.auth?.extractAuthUrl?.("Please Open https://example.com/auth?k=1 now")).toBe(
			"https://example.com/auth?k=1",
		);
	});
});
