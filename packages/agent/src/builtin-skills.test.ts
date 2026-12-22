import { readFile } from "node:fs/promises";
import { join, sep } from "node:path";
import { loadSkills } from "@earendil-works/pi-coding-agent";
import { describe, expect, it } from "vitest";
import { builtinSkillPaths, isBuiltinSkillFile } from "./builtin-skills.ts";

describe("builtinSkillPaths", () => {
	it("源码形态下指向仓库的 plugins/skills", () => {
		const paths = builtinSkillPaths();
		expect(paths.length).toBeGreaterThan(0);
		expect(paths[0]?.endsWith(`${join("plugins", "skills")}${sep}`)).toBe(true);
	});

	it("内置 skill 都在目录里且 frontmatter 带 name 与 description", async () => {
		const dir = builtinSkillPaths()[0];
		expect(dir).toBeDefined();
		for (const name of [
			"code-review",
			"codebase-design",
			"docx",
			"grilling",
			"handoff",
			"pdf",
			"perfect-docs",
			"pptx",
			"prototype",
			"research",
			"retro",
			"scaffold-exercises",
			"software-factory",
			"wait-what",
			"wizard",
			"writing-for-agents",
			"xlsx",
		]) {
			const text = await readFile(join(dir ?? "", name, "SKILL.md"), "utf8");
			const frontmatter = text.split("---")[1] ?? "";
			expect(frontmatter).toContain(`name: ${name}`);
			expect(frontmatter).toContain("description:");
		}
	});

	it("pi 的技能加载器能无告警地读出全部内置 skill", () => {
		const result = loadSkills({
			cwd: builtinSkillPaths()[0] ?? "",
			agentDir: builtinSkillPaths()[0] ?? "",
			skillPaths: builtinSkillPaths(),
			includeDefaults: false,
		});
		expect(result.diagnostics).toEqual([]);
		expect(result.skills.map((skill) => skill.name).sort()).toEqual([
			"code-review",
			"codebase-design",
			"docx",
			"grilling",
			"handoff",
			"pdf",
			"perfect-docs",
			"pptx",
			"prototype",
			"research",
			"retro",
			"scaffold-exercises",
			"software-factory",
			"wait-what",
			"wizard",
			"writing-for-agents",
			"xlsx",
		]);
	});

	it("认得出内置目录里的 skill 文件，用户目录里的不算", () => {
		const dir = builtinSkillPaths()[0] ?? "";
		expect(isBuiltinSkillFile(join(dir, "docx", "SKILL.md"))).toBe(true);
		expect(isBuiltinSkillFile(join("/home/someone/.pi/agent/skills/docx/SKILL.md"))).toBe(false);
	});
});
