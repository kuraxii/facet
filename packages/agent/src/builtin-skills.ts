/**
 * 随包分发的内置 skill。
 *
 * 源码里放在仓库的 `plugins/skills`，单测与源码运行从那里读；打包后的 server 产物把整份
 * 目录拷到 `dist-server/skills`，入口是 `dist-server/lib/server.mjs`。两个位置按运行形态
 * 各活在一种形态里，这里把存在的那个挑出来，缺目录时返回空数组而不是报错。
 */
import { existsSync } from "node:fs";
import { sep } from "node:path";
import { fileURLToPath } from "node:url";

/** 内置 skill 目录的候选位置，按源码运行、打包产物两种形态排列。 */
const SKILL_DIR_CANDIDATES = [
	fileURLToPath(new URL("../../../plugins/skills/", import.meta.url)),
	fileURLToPath(new URL("../skills/", import.meta.url)),
];

/** 存在的内置 skill 目录，交给 pi 资源加载器的 `additionalSkillPaths`。 */
export function builtinSkillPaths(): string[] {
	return SKILL_DIR_CANDIDATES.filter((dir) => existsSync(dir));
}

/** 这个 skill 文件是否来自内置目录，用来给命令面板打来源标记。 */
export function isBuiltinSkillFile(filePath: string): boolean {
	return builtinSkillPaths().some((dir) => filePath.startsWith(dir.endsWith(sep) ? dir : `${dir}${sep}`));
}
