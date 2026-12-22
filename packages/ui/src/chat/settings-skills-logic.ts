/**
 * 设置页「技能」分节的纯逻辑：分组排序与禁用清单切换。
 */
import type { SkillInfo } from "@facet/protocol";

/**
 * 切换单个技能的启停状态，返回新的禁用清单。
 *
 * `enabled` 为真时从禁用清单移除该名称；为假时追加并去重，其余条目保持原顺序。
 */
export function toggleDisabledSkill(disabled: readonly string[], name: string, enabled: boolean): string[] {
	if (enabled) {
		return disabled.filter((item) => item !== name);
	}
	if (disabled.includes(name)) {
		return [...disabled];
	}
	return [...disabled, name];
}

/** 将技能按用户与内置分为两组，各组按名称字典序排序。 */
export function partitionSkills(skills: readonly SkillInfo[]): {
	user: SkillInfo[];
	builtin: SkillInfo[];
} {
	const user: SkillInfo[] = [];
	const builtin: SkillInfo[] = [];
	for (const skill of skills) {
		if (skill.builtin) {
			builtin.push(skill);
		} else {
			user.push(skill);
		}
	}
	user.sort((a, b) => a.name.localeCompare(b.name));
	builtin.sort((a, b) => a.name.localeCompare(b.name));
	return { user, builtin };
}
