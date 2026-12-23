import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SettingsManager } from "@earendil-works/pi-coding-agent";
import { afterEach, describe, expect, it } from "vitest";
import {
	buildPackageListResult,
	installHostPackage,
	listHostPackages,
	removeHostPackage,
} from "./packages.ts";

const tempDirs: string[] = [];

function createTempDir(prefix: string): string {
	const dir = mkdtempSync(join(tmpdir(), prefix));
	tempDirs.push(dir);
	return dir;
}

afterEach(() => {
	for (const dir of tempDirs.splice(0)) {
		rmSync(dir, { recursive: true, force: true });
	}
});

describe("host package management", () => {
	it("aggregates resource counts and install failures per configured package", () => {
		const result = buildPackageListResult(
			[
				{ source: "npm:@demo/tools", scope: "user", filtered: false, installedPath: "/tmp/tools" },
				{ source: "git:https://example.com/broken.git", scope: "user", filtered: true },
			],
			{
				extensions: [
					{
						path: "/tmp/tools/ext.ts",
						enabled: true,
						metadata: { source: "npm:@demo/tools", scope: "user", origin: "package" },
					},
					{
						path: "/tmp/tools/disabled.ts",
						enabled: false,
						metadata: { source: "npm:@demo/tools", scope: "user", origin: "package" },
					},
				],
				skills: [
					{
						path: "/tmp/tools/skills/demo/SKILL.md",
						enabled: true,
						metadata: { source: "npm:@demo/tools", scope: "user", origin: "package" },
					},
				],
				prompts: [],
				themes: [],
				installFailures: [
					{
						source: "git:https://example.com/broken.git",
						scope: "user",
						message: "clone failed",
					},
				],
			},
		);

		expect(result.issues).toEqual(["git:https://example.com/broken.git: clone failed"]);
		expect(result.packages).toEqual([
			{
				source: "git:https://example.com/broken.git",
				scope: "user",
				installed: false,
				filtered: true,
				extensionCount: 0,
				skillCount: 0,
				promptCount: 0,
				themeCount: 0,
				issue: "clone failed",
			},
			{
				source: "npm:@demo/tools",
				scope: "user",
				installed: true,
				installedPath: "/tmp/tools",
				filtered: false,
				extensionCount: 1,
				skillCount: 1,
				promptCount: 0,
				themeCount: 0,
			},
		]);
	});

	it("installs, lists, and removes a local skill package", async () => {
		const agentDir = createTempDir("facet-pkg-agent-");
		const pkgDir = createTempDir("facet-pkg-local-");
		mkdirSync(join(pkgDir, "skills", "demo-skill"), { recursive: true });
		writeFileSync(
			join(pkgDir, "skills", "demo-skill", "SKILL.md"),
			"---\nname: demo-skill\ndescription: Demo skill\n---\n# Demo\n",
			"utf8",
		);
		const settings = SettingsManager.create(agentDir, agentDir);

		const installed = await installHostPackage(agentDir, settings, pkgDir);
		expect(installed.packages).toHaveLength(1);
		expect(installed.packages[0]?.installed).toBe(true);
		expect(installed.packages[0]?.skillCount).toBe(1);

		const listed = await listHostPackages(agentDir, settings);
		expect(listed.packages).toHaveLength(1);

		const removed = await removeHostPackage(agentDir, settings, pkgDir);
		expect(removed.packages).toEqual([]);
	});
});
