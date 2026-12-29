/**
 * 自动化的本地事件触发探测：git 提交、文件变更与命令失败。
 *
 * 用轮询代替文件监听：轮询只在主机的定时器里做，不引入平台各异的 watcher 生命周期。
 * 每个任务只记上一轮的签名（内存，不落盘）：进程重启后的第一次观察只建立基线，不触发。
 *   - `git-commit`：仓库 HEAD 哈希变化（新提交或切换分支）；
 *   - `file-change`：目标路径（缺省 `cwd`，只看一层）的目录项或文件 mtime/size 变化；
 *   - `command-failed`：命令由成功转为失败的那一次触发，持续失败不重复触发。
 */
import { readdir, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
	AUTOMATION_PRECHECK_OUTPUT_MAX_CHARS,
	AUTOMATION_PRECHECK_TIMEOUT_MS,
	type AutomationDefinition,
	type AutomationEventTrigger,
} from "@facet/protocol";
import { gitExec } from "./git-exec.ts";
import { runShellCommand } from "./shell-exec.ts";

/** 一次观察的结果。 */
export interface EventDetection {
	/** 当前签名，下一轮比较用 */
	key: string;
	/** 相对上一轮是否构成触发事件 */
	trigger: boolean;
}

/** 事件触发探测器；测试可注入假实现。 */
export interface AutomationEventProbe {
	/** 观察一次；还判断不了（目录不在等）时返回 undefined */
	observe: (
		automation: AutomationDefinition,
		previousKey: string | undefined,
		fallbackCwd?: string,
	) => Promise<EventDetection | undefined>;
}

/** git 提交签名：仓库 HEAD 哈希；不是仓库或读不到时 undefined。 */
async function gitCommitKey(cwd: string): Promise<string | undefined> {
	try {
		const result = await gitExec.runRead(cwd, ["rev-parse", "HEAD"], { timeoutMs: 5_000 });
		const head = result.stdout.trim();
		return result.code === 0 && head.length > 0 ? head : undefined;
	} catch {
		return undefined;
	}
}

/** 文件变更签名：单文件的 mtime/size 或目录顶层每项的 mtime/size。 */
async function fileChangeKey(cwd: string, relativePath: string | undefined): Promise<string | undefined> {
	const target = relativePath === undefined || relativePath.length === 0 ? cwd : resolve(cwd, relativePath);
	try {
		const info = await stat(target);
		if (!info.isDirectory()) {
			return `${info.mtimeMs}:${info.size}`;
		}
		const names = (await readdir(target)).sort();
		const parts: string[] = [];
		for (const name of names) {
			const entry = await stat(join(target, name)).catch(() => undefined);
			parts.push(entry === undefined ? name : `${name}:${entry.mtimeMs}:${entry.size}`);
		}
		return parts.join("|");
	} catch {
		return undefined;
	}
}

/** 命令失败签名：退出码 0 记 ok，否则（含超时）记 failed。 */
async function commandFailedKey(cwd: string, command: string): Promise<string | undefined> {
	try {
		const result = await runShellCommand(command, {
			cwd,
			timeoutMs: AUTOMATION_PRECHECK_TIMEOUT_MS,
			maxOutputChars: AUTOMATION_PRECHECK_OUTPUT_MAX_CHARS,
		});
		return !result.timedOut && result.exitCode === 0 ? "ok" : "failed";
	} catch {
		return undefined;
	}
}

/** 按触发源读当前签名。 */
async function readEventKey(
	event: AutomationEventTrigger,
	cwd: string,
	fallbackCwd: string | undefined,
): Promise<string | undefined> {
	switch (event.kind) {
		case "git-commit":
			return cwd.length === 0 ? undefined : await gitCommitKey(cwd);
		case "file-change":
			return cwd.length === 0 ? undefined : await fileChangeKey(cwd, event.path);
		case "command-failed": {
			const target = cwd.length > 0 ? cwd : fallbackCwd;
			return target === undefined || target.length === 0
				? undefined
				: await commandFailedKey(target, event.command);
		}
	}
}

/** 默认探测器：真实读盘 / 跑 git / 跑 shell。 */
export const defaultEventProbe: AutomationEventProbe = {
	async observe(automation, previousKey, fallbackCwd) {
		if (automation.event === undefined) {
			return undefined;
		}
		const key = await readEventKey(automation.event, automation.cwd, fallbackCwd);
		if (key === undefined) {
			return undefined;
		}
		if (previousKey === undefined) {
			// 第一次观察只立基线，不把进程启动前的状态当成刚发生的事件
			return { key, trigger: false };
		}
		const trigger =
			automation.event.kind === "command-failed"
				? previousKey === "ok" && key === "failed"
				: key !== previousKey;
		return { key, trigger };
	},
};
