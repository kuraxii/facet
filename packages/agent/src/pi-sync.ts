/**
 * 本机 pi 的用户级指令路径与同步。
 *
 * pi 的默认配置根目录是 `~/.pi`，用户级 AGENTS.md 落在 `<配置根目录>/agent/AGENTS.md`。
 * 是否存在 `~/.pi` 目录用作「本机安装了 pi」的判据；同步前先校验它，避免在未安装的机器上
 * 凭空建出 pi 的目录结构。
 */
import { statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { writeFileAtomic } from "./atomic-write.ts";

/** pi 的配置根目录（`~/.pi`）。 */
export function piConfigDir(home = homedir()): string {
	return join(home, ".pi");
}

/** pi 的用户级 AGENTS.md 路径（`~/.pi/agent/AGENTS.md`）。 */
export function piAgentsPromptFile(home = homedir()): string {
	return join(piConfigDir(home), "agent", "AGENTS.md");
}

/** 本机是否存在 pi 的配置目录（`~/.pi` 且是目录）。 */
export function hasPiConfig(home = homedir()): boolean {
	try {
		return statSync(piConfigDir(home)).isDirectory();
	} catch {
		return false;
	}
}

/** 把全局指令内容写入 pi 的用户级 AGENTS.md；`~/.pi` 不存在时拒绝写入。 */
export async function writePiAgentsPrompt(content: string, home = homedir()): Promise<string> {
	const dir = piConfigDir(home);
	if (!hasPiConfig(home)) {
		throw new Error(`pi config directory not found: ${dir}`);
	}
	const file = piAgentsPromptFile(home);
	await writeFileAtomic(file, content);
	return file;
}
