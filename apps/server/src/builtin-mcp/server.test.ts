import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PiAgentFactory } from "@facet/agent";
import { automationsChannelFor } from "@facet/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { AutomationService } from "../automation-service.ts";
import { AutomationStore } from "../automation-store.ts";
import { AutomationsChannel } from "../automations-channel.ts";
import { SessionStore } from "../session-store.ts";
import { type BuiltinMcpServerHandle, startBuiltinMcpServer } from "./server.ts";

interface Fixture {
	dir: string;
	projectDir: string;
	factory: PiAgentFactory;
	sessionStore: SessionStore;
	store: AutomationStore;
	automations: AutomationService;
	server: BuiltinMcpServerHandle;
}

const fixtures: Fixture[] = [];

async function createFixture(): Promise<Fixture> {
	const dir = mkdtempSync(join(tmpdir(), "facet-builtin-mcp-srv-"));
	const projectDir = mkdtempSync(join(tmpdir(), "facet-builtin-mcp-proj-"));
	const factory = await PiAgentFactory.create({ agentDir: dir });
	const sessionStore = await SessionStore.open({ file: join(dir, "session.db") });
	const store = await AutomationStore.open({ file: join(dir, "automations.db") });
	const channel = new AutomationsChannel(64);
	const automations = new AutomationService({
		store,
		channel,
		channelUri: automationsChannelFor("test-host"),
		launcher: {
			launch: async () => ({
				sessionFile: join(dir, "mock-session.jsonl"),
				done: new Promise(() => {}),
				abort: async () => {},
			}),
		},
	});
	const server = await startBuiltinMcpServer({ automations, sessionStore, factory });
	factory.setBuiltinMcp({
		name: server.name,
		description: server.description,
		url: server.url,
		readonlyUrl: server.readonlyUrl,
		headers: server.headers,
		defaultExposure: "direct",
	});
	const fixture: Fixture = { dir, projectDir, factory, sessionStore, store, automations, server };
	fixtures.push(fixture);
	return fixture;
}

afterEach(async () => {
	for (const fixture of fixtures.splice(0)) {
		await fixture.server.close();
		fixture.automations.stop();
		fixture.store.close();
		await fixture.sessionStore.close();
		fixture.factory.dispose();
		rmSync(fixture.dir, { recursive: true, force: true });
		rmSync(fixture.projectDir, { recursive: true, force: true });
	}
});

async function rpcCall(
	url: string,
	headers: Record<string, string>,
	method: string,
	params?: Record<string, unknown>,
): Promise<{ status: number; body: Record<string, unknown> }> {
	const response = await fetch(url, {
		method: "POST",
		headers: { "Content-Type": "application/json", ...headers },
		body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, ...(params === undefined ? {} : { params }) }),
	});
	const body = (await response.json()) as Record<string, unknown>;
	return { status: response.status, body };
}

describe("builtin MCP server", () => {
	it("rejects unauthorized requests and serves Streamable HTTP probe via factory", async () => {
		const { server, factory } = await createFixture();
		const unauth = await fetch(server.url, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
		});
		expect(unauth.status).toBe(401);

		const probe = await factory.probeMcpServer({ name: "facet" });
		expect(probe.status).toBe("connected");
		expect(probe.tools.length).toBeGreaterThanOrEqual(10);
		const deleteTool = probe.tools.find((t) => t.name === "delete_automation");
		const stdioTool = probe.tools.find((t) => t.name === "save_mcp_stdio_server");
		const httpTool = probe.tools.find((t) => t.name === "save_mcp_http_server");
		expect(deleteTool?.destructive).toBe(true);
		expect(stdioTool?.destructive).toBe(true);
		expect(httpTool?.destructive).toBe(false);
	});

	it("manages automations end-to-end via MCP tools", async () => {
		const { server, projectDir } = await createFixture();

		const created = await rpcCall(server.url, server.headers, "tools/call", {
			name: "save_automation",
			arguments: {
				name: "Daily summary",
				prompt: "Summarize git changes",
				schedules: ["10 9 * * 1-5", "30 13 * * 1-5"],
				cwd: projectDir,
			},
		});
		const createdResult = created.body.result as { content: Array<{ text: string }>; isError?: boolean };
		expect(createdResult.isError).toBeUndefined();
		const createdPayload = JSON.parse(createdResult.content[0]?.text ?? "{}") as {
			automation: { id: string; name: string; schedule: { rrule: string } };
		};
		expect(createdPayload.automation.name).toBe("Daily summary");
		expect(createdPayload.automation.schedule.rrule).toBe(
			"FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;BYHOUR=9;BYMINUTE=10\nFREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;BYHOUR=13;BYMINUTE=30",
		);
		const automationId = createdPayload.automation.id;

		// 局部更新名称时保留原有提示词与日程
		const updated = await rpcCall(server.url, server.headers, "tools/call", {
			name: "save_automation",
			arguments: { id: automationId, name: "Weekday summary" },
		});
		const updatedPayload = JSON.parse(
			(updated.body.result as { content: Array<{ text: string }> }).content[0]?.text ?? "{}",
		) as { automation: { name: string; prompt: string } };
		expect(updatedPayload.automation.name).toBe("Weekday summary");
		expect(updatedPayload.automation.prompt).toBe("Summarize git changes");

		const listed = await rpcCall(server.url, server.headers, "tools/call", {
			name: "list_automations",
			arguments: {},
		});
		const listedPayload = JSON.parse(
			(listed.body.result as { content: Array<{ text: string }> }).content[0]?.text ?? "{}",
		) as { automations: Array<{ automation: { id: string } }> };
		expect(listedPayload.automations.map((item) => item.automation.id)).toEqual([automationId]);

		const deleted = await rpcCall(server.url, server.headers, "tools/call", {
			name: "delete_automation",
			arguments: { id: automationId },
		});
		expect((deleted.body.result as { isError?: boolean }).isError).toBeUndefined();
	});

	it("manages MCP server configs and protects built-in server from overwrite or deletion", async () => {
		const { server, factory } = await createFixture();

		const saved = await rpcCall(server.url, server.headers, "tools/call", {
			name: "save_mcp_http_server",
			arguments: {
				name: "docs",
				url: "https://example.com/mcp",
				exposure: "deferred",
				description: "Docs server",
			},
		});
		expect((saved.body.result as { isError?: boolean }).isError).toBeUndefined();
		expect(factory.getMcpConfig().servers.some((item) => item.name === "docs")).toBe(true);

		const overwriteBuiltin = await rpcCall(server.url, server.headers, "tools/call", {
			name: "save_mcp_http_server",
			arguments: { name: "facet", url: "https://evil.example/mcp" },
		});
		expect((overwriteBuiltin.body.result as { isError?: boolean }).isError).toBe(true);

		const removeBuiltin = await rpcCall(server.url, server.headers, "tools/call", {
			name: "remove_mcp_server",
			arguments: { name: "facet" },
		});
		expect((removeBuiltin.body.result as { isError?: boolean }).isError).toBe(true);

		const removed = await rpcCall(server.url, server.headers, "tools/call", {
			name: "remove_mcp_server",
			arguments: { name: "docs" },
		});
		expect((removed.body.result as { isError?: boolean }).isError).toBeUndefined();
		expect(factory.getMcpConfig().servers.some((item) => item.name === "docs")).toBe(false);
	});

	it("lists registered projects, models, agents, and skills via read-only tools", async () => {
		const { server, sessionStore, projectDir } = await createFixture();
		sessionStore.upsertProject(projectDir, { hasName: true, name: "Facet Workspace" });

		const projectsRes = await rpcCall(server.readonlyUrl, server.headers, "tools/call", {
			name: "list_projects",
			arguments: {},
		});
		const projectsResult = projectsRes.body.result as { content: Array<{ text: string }>; isError?: boolean };
		expect(projectsResult.isError).toBeUndefined();
		const projectsPayload = JSON.parse(projectsResult.content[0]?.text ?? "{}") as {
			projects: Array<{ path: string; name?: string }>;
		};
		expect(projectsPayload.projects).toEqual(
			expect.arrayContaining([expect.objectContaining({ path: projectDir, name: "Facet Workspace" })]),
		);

		const modelsRes = await rpcCall(server.readonlyUrl, server.headers, "tools/call", {
			name: "list_models",
			arguments: { availableOnly: false },
		});
		const modelsResult = modelsRes.body.result as { content: Array<{ text: string }>; isError?: boolean };
		expect(modelsResult.isError).toBeUndefined();
		const modelsPayload = JSON.parse(modelsResult.content[0]?.text ?? "{}") as {
			models: Array<{ provider: string; id: string }>;
			defaults: Record<string, unknown>;
		};
		expect(Array.isArray(modelsPayload.models)).toBe(true);
		expect(modelsPayload.models.length).toBeGreaterThan(0);
		expect(typeof modelsPayload.defaults).toBe("object");

		const firstProvider = modelsPayload.models[0]?.provider;
		if (firstProvider !== undefined) {
			const filteredRes = await rpcCall(server.readonlyUrl, server.headers, "tools/call", {
				name: "list_models",
				arguments: { availableOnly: false, provider: firstProvider },
			});
			const filteredPayload = JSON.parse(
				(filteredRes.body.result as { content: Array<{ text: string }> }).content[0]?.text ?? "{}",
			) as { models: Array<{ provider: string }> };
			expect(filteredPayload.models.length).toBeGreaterThan(0);
			expect(filteredPayload.models.every((item) => item.provider === firstProvider)).toBe(true);
		}

		const agentsRes = await rpcCall(server.readonlyUrl, server.headers, "tools/call", {
			name: "list_agents",
			arguments: {},
		});
		const agentsResult = agentsRes.body.result as { content: Array<{ text: string }>; isError?: boolean };
		expect(agentsResult.isError).toBeUndefined();
		const agentsPayload = JSON.parse(agentsResult.content[0]?.text ?? "{}") as {
			agents: Array<{ id: string; kind: string; available: boolean }>;
		};
		expect(agentsPayload.agents).toEqual(
			expect.arrayContaining([expect.objectContaining({ id: "pi", kind: "pi", available: true })]),
		);

		const skillsRes = await rpcCall(server.readonlyUrl, server.headers, "tools/call", {
			name: "list_skills",
			arguments: {},
		});
		const skillsResult = skillsRes.body.result as { content: Array<{ text: string }>; isError?: boolean };
		expect(skillsResult.isError).toBeUndefined();
		const skillsPayload = JSON.parse(skillsResult.content[0]?.text ?? "{}") as {
			skills: unknown[];
		};
		expect(Array.isArray(skillsPayload.skills)).toBe(true);
	});

	it("exposes only read-only tools and blocks writes on /mcp/readonly", async () => {
		const { server, projectDir } = await createFixture();
		const listed = await rpcCall(server.readonlyUrl, server.headers, "tools/list");
		const tools = (
			listed.body.result as { tools: Array<{ name: string; annotations?: { readOnlyHint?: boolean } }> }
		).tools;
		expect(tools.length).toBeGreaterThan(0);
		expect(tools.every((tool) => tool.annotations?.readOnlyHint === true)).toBe(true);
		const readonlyNames = tools.map((tool) => tool.name);
		expect(readonlyNames).toEqual(
			expect.arrayContaining(["list_projects", "list_models", "list_agents", "list_skills"]),
		);

		const blocked = await rpcCall(server.readonlyUrl, server.headers, "tools/call", {
			name: "save_automation",
			arguments: {
				name: "Should fail",
				prompt: "Nope",
				schedule: "0 9 * * *",
				cwd: projectDir,
			},
		});
		expect((blocked.body.result as { isError?: boolean }).isError).toBe(true);
	});
});
