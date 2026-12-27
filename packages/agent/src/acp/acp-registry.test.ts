import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AcpAgentProfile } from "@facet/protocol";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	AcpRegistryStore,
	BUILTIN_ACP_PROFILES,
	inspectAcpAvailability,
	mergeAcpProfiles,
	normalizeAcpProfile,
	resolveCommandPath,
} from "./acp-registry.ts";

const SAMPLE_PROFILE: AcpAgentProfile = {
	id: "sample-acp",
	name: "Sample ACP",
	icon: "sparkles",
	command: "sample-acp",
	args: ["acp"],
	enabled: true,
	loginHint: "sample-acp login",
};

describe("ACP 后端注册表", () => {
	let dir: string;

	beforeEach(async () => {
		dir = await mkdtemp(join(tmpdir(), "facet-acp-reg-"));
	});

	afterEach(async () => {
		await rm(dir, { recursive: true, force: true });
	});

	it("核心默认不内置具体厂商 ACP 预设", () => {
		expect(BUILTIN_ACP_PROFILES).toEqual([]);
	});

	it("解析 PATH 上的可执行命令与探测状态（含 icon 透传与 fallback）", () => {
		const env = {
			pathEnv: "/usr/local/bin:/usr/bin",
			platform: "linux" as const,
			isExecutable: (p: string) => p === "/usr/local/bin/sample-acp",
		};
		expect(resolveCommandPath("sample-acp", env)).toBe("/usr/local/bin/sample-acp");
		expect(resolveCommandPath("missing", env)).toBeUndefined();
		expect(
			resolveCommandPath("fallback-cli", {}, (cmd) => (cmd === "fallback-cli" ? "/opt/fb" : undefined)),
		).toBe("/opt/fb");

		expect(inspectAcpAvailability(SAMPLE_PROFILE, env)).toMatchObject({
			id: "sample-acp",
			kind: "acp",
			icon: "sparkles",
			available: true,
			binaryPath: "/usr/local/bin/sample-acp",
			loginHint: "sample-acp login",
		});
		expect(inspectAcpAvailability({ ...SAMPLE_PROFILE, command: "missing" }, env)).toMatchObject({
			available: false,
			icon: "sparkles",
			issue: "Executable not found: missing",
		});
	});

	it("拒绝保留的 pi 标识与空字段，并保留动态/基础预设缺失的 icon 与 loginHint", () => {
		const builtInIds = new Set(["sample-acp"]);
		expect(normalizeAcpProfile({ id: "pi", name: "x", command: "x" }, builtInIds)).toBeUndefined();
		expect(normalizeAcpProfile({ id: " ", name: "x", command: "x" }, builtInIds)).toBeUndefined();

		const merged = mergeAcpProfiles(
			[
				{ id: "sample-acp", name: "Sample ACP", command: "/opt/sample-acp", args: ["acp"], enabled: false },
				{ id: "claude", name: "Claude Code", command: "claude-acp", args: [], enabled: true },
			],
			[SAMPLE_PROFILE],
		);
		expect(merged.find((item) => item.id === "sample-acp")).toMatchObject({
			command: "/opt/sample-acp",
			icon: "sparkles",
			enabled: false,
			loginHint: "sample-acp login",
		});
		expect(merged.find((item) => item.id === "claude")).toBeDefined();
	});

	it("动态注册强制要求合法 icon，支持防冲突、更新、注销与握手失败缓存", async () => {
		const store = new AcpRegistryStore({
			agentDir: dir,
			probeEnv: {
				pathEnv: "/bin",
				platform: "linux",
				isExecutable: (p) => p === "/bin/sample-acp" || p === "/bin/codex-acp",
			},
		});

		expect(store.listAvailability().map((item) => item.id)).toEqual(["pi"]);

		expect(() =>
			store.registerDynamic({
				id: "no-icon",
				name: "No Icon",
				command: "sample-acp",
				args: [],
				enabled: true,
			}),
		).toThrow(/icon/i);
		expect(() =>
			store.registerDynamic({
				id: "bad-icon",
				name: "Bad Icon",
				icon: "javascript:alert(1)",
				command: "sample-acp",
				args: [],
				enabled: true,
			}),
		).toThrow(/icon/i);
		expect(() =>
			store.registerDynamic({
				id: "pi",
				name: "Fake Pi",
				icon: "bot",
				command: "sample-acp",
				args: [],
				enabled: true,
			}),
		).toThrow(/Invalid ACP agent id/);

		store.registerDynamic(SAMPLE_PROFILE);
		expect(() => store.registerDynamic(SAMPLE_PROFILE)).toThrow(/already registered/);

		expect(store.listAvailability().find((item) => item.id === "sample-acp")).toMatchObject({
			id: "sample-acp",
			icon: "sparkles",
			available: true,
		});

		const failed = await store.probe("sample-acp", async () => ({
			ok: false,
			issue: "Not authenticated",
		}));
		expect(failed.available).toBe(false);
		expect(failed.issue).toBe("Not authenticated");

		store.updateDynamic("sample-acp", { name: "Sample v2", icon: "terminal" });
		expect(store.listAvailability().find((item) => item.id === "sample-acp")).toMatchObject({
			name: "Sample v2",
			icon: "terminal",
			available: true,
		});
		expect(() => store.updateDynamic("sample-acp", { icon: "" })).toThrow(/icon/i);

		expect(store.unregisterDynamic("sample-acp")).toBe(true);
		expect(store.listAvailability().map((item) => item.id)).toEqual(["pi"]);
	});

	it("支持自定义配置持久化与删除", async () => {
		const store = new AcpRegistryStore({
			agentDir: dir,
			probeEnv: {
				pathEnv: "/bin",
				platform: "linux",
				isExecutable: (p) => p === "/bin/codex-acp",
			},
		});

		await store.saveProfile({
			id: "codex",
			name: "Codex",
			icon: "bot",
			command: "codex-acp",
			args: [],
			enabled: true,
		});
		expect(store.listProfiles().map((p) => p.id)).toEqual(["codex"]);

		await store.removeProfile("codex");
		expect(store.listProfiles()).toEqual([]);
	});
});
