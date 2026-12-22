import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { join, sep } from "node:path";
import { loadSkills } from "@earendil-works/pi-coding-agent";
import { describe, expect, it } from "vitest";
import { builtinSkillPaths, isBuiltinSkillFile } from "./builtin-skills.ts";

/**
 * 内置 skill 的名字取自子模块的 sources.json，测试不另存一份名单，增减 skill 时不用改这里。
 * @returns {Promise<string[]>} 排好序的 skill 名字
 */
async function manifestSkillNames() {
	const dir = builtinSkillPaths()[0] ?? "";
	const manifest = JSON.parse(await readFile(join(dir, "sources.json"), "utf8"));
	return Object.keys(manifest.skills ?? {}).sort();
}

describe("builtinSkillPaths", () => {
	it("源码形态下指向仓库的 plugins/skills", () => {
		const paths = builtinSkillPaths();
		expect(paths.length).toBeGreaterThan(0);
		expect(paths[0]?.endsWith(`${join("plugins", "skills")}${sep}`)).toBe(true);
	});

	it("清单里的 skill 都在目录里、目录里的 skill 都已登记，且 frontmatter 带 name 与 description", async () => {
		const dir = builtinSkillPaths()[0];
		expect(dir).toBeDefined();
		const names = await manifestSkillNames();
		expect(names.length).toBeGreaterThan(0);
		for (const name of names) {
			const text = await readFile(join(dir ?? "", name, "SKILL.md"), "utf8");
			const frontmatter = text.split("---")[1] ?? "";
			expect(frontmatter).toContain(`name: ${name}`);
			expect(frontmatter).toContain("description:");
		}
		const entries = await readdir(dir ?? "", { withFileTypes: true });
		const untracked = entries
			.filter((entry) => entry.isDirectory() && existsSync(join(dir ?? "", entry.name, "SKILL.md")))
			.map((entry) => entry.name)
			.filter((name) => !names.includes(name));
		expect(untracked).toEqual([]);
	});

	it("pi 的技能加载器能无告警地读出清单里的全部内置 skill", async () => {
		const result = loadSkills({
			cwd: builtinSkillPaths()[0] ?? "",
			agentDir: builtinSkillPaths()[0] ?? "",
			skillPaths: builtinSkillPaths(),
			includeDefaults: false,
		});
		expect(result.diagnostics).toEqual([]);
		expect(result.skills.map((skill) => skill.name).sort()).toEqual(await manifestSkillNames());
	});

	it("认得出内置目录里的 skill 文件，用户目录里的不算", async () => {
		const dir = builtinSkillPaths()[0] ?? "";
		const [name] = await manifestSkillNames();
		expect(isBuiltinSkillFile(join(dir, name ?? "", "SKILL.md"))).toBe(true);
		expect(isBuiltinSkillFile(join("/home/someone/.pi/agent/skills", name ?? "", "SKILL.md"))).toBe(false);
	});
});
