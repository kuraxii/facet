import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	type BuiltinMcpServerRegistration,
	createBuiltinMcpInlineExtension,
	readBuiltinMcpPrefs,
	resolveBuiltinMcpSettings,
	toAcpBuiltinMcpServer,
	toProbeBuiltinMcpRecord,
	toPublicBuiltinMcpRecord,
	writeBuiltinMcpPrefs,
} from "./builtin-mcp.ts";

const SAMPLE_REG: BuiltinMcpServerRegistration = {
	name: "facet",
	description: "Manage Facet automations and MCP servers.",
	url: "http://127.0.0.1:43210/mcp",
	readonlyUrl: "http://127.0.0.1:43210/mcp/readonly",
	headers: { Authorization: "Bearer secret-token" },
	defaultExposure: "direct",
};

const dirs: string[] = [];

function makeTempDir(): string {
	const dir = mkdtempSync(join(tmpdir(), "facet-builtin-mcp-"));
	dirs.push(dir);
	return dir;
}

afterEach(() => {
	for (const dir of dirs.splice(0)) {
		rmSync(dir, { recursive: true, force: true });
	}
});

describe("builtin-mcp", () => {
	it("defaults to enabled=true and exposure=direct, and persists updates", async () => {
		const dir = makeTempDir();
		expect(readBuiltinMcpPrefs(dir, "facet")).toEqual({});
		expect(resolveBuiltinMcpSettings(dir, SAMPLE_REG)).toEqual({
			enabled: true,
			exposure: "direct",
		});

		await writeBuiltinMcpPrefs(dir, "facet", { exposure: "deferred" });
		expect(resolveBuiltinMcpSettings(dir, SAMPLE_REG)).toEqual({
			enabled: true,
			exposure: "deferred",
		});

		await writeBuiltinMcpPrefs(dir, "facet", { enabled: false });
		expect(resolveBuiltinMcpSettings(dir, SAMPLE_REG)).toEqual({
			enabled: false,
			exposure: "deferred",
		});
	});

	it("omits auth headers in public record but keeps them in probe record", () => {
		const dir = makeTempDir();
		const pub = toPublicBuiltinMcpRecord(dir, SAMPLE_REG);
		expect(pub.builtin).toBe(true);
		expect(pub.config.headers).toBeUndefined();
		expect(pub.config.exposure).toBe("direct");

		const probe = toProbeBuiltinMcpRecord(dir, SAMPLE_REG);
		expect(probe.config.headers).toEqual({ Authorization: "Bearer secret-token" });
	});

	it("builds ACP MCP entry respecting supportsHttp, enabled, and automation mode", async () => {
		const dir = makeTempDir();
		expect(toAcpBuiltinMcpServer(dir, SAMPLE_REG, { supportsHttp: false })).toBeUndefined();

		const normal = toAcpBuiltinMcpServer(dir, SAMPLE_REG, { supportsHttp: true });
		expect(normal).toEqual({
			type: "http",
			name: "facet",
			url: SAMPLE_REG.url,
			headers: [{ name: "Authorization", value: "Bearer secret-token" }],
		});

		const auto = toAcpBuiltinMcpServer(dir, SAMPLE_REG, { supportsHttp: true, automation: true });
		expect(auto !== undefined && "type" in auto && auto.type === "http").toBe(true);
		if (auto !== undefined && "type" in auto && auto.type === "http") {
			expect(auto.url).toBe(SAMPLE_REG.readonlyUrl);
		}

		await writeBuiltinMcpPrefs(dir, "facet", { enabled: false });
		expect(toAcpBuiltinMcpServer(dir, SAMPLE_REG, { supportsHttp: true })).toBeUndefined();
	});

	it("registers dynamically on each extension load using latest preferences", async () => {
		const dir = makeTempDir();
		const ext = createBuiltinMcpInlineExtension(dir, SAMPLE_REG, false);
		const registerMcpServer = vi.fn();
		const fakePi = { registerMcpServer } as unknown as ExtensionAPI;

		ext.factory(fakePi);
		expect(registerMcpServer).toHaveBeenCalledWith("facet", {
			url: SAMPLE_REG.url,
			headers: { Authorization: "Bearer secret-token" },
			exposure: "direct",
			description: SAMPLE_REG.description,
		});

		registerMcpServer.mockClear();
		await writeBuiltinMcpPrefs(dir, "facet", { enabled: false });
		ext.factory(fakePi);
		expect(registerMcpServer).not.toHaveBeenCalled();

		const autoExt = createBuiltinMcpInlineExtension(dir, SAMPLE_REG, true);
		await writeBuiltinMcpPrefs(dir, "facet", { enabled: true, exposure: "codemode" });
		autoExt.factory(fakePi);
		expect(registerMcpServer).toHaveBeenCalledWith("facet", {
			url: SAMPLE_REG.readonlyUrl,
			headers: { Authorization: "Bearer secret-token" },
			exposure: "codemode",
			description: SAMPLE_REG.description,
		});
	});
});
