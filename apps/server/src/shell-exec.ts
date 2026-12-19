/**
 * 通用 shell 命令的唯一出口。
 *
 * 不走 `git-exec` 的非 git 外部命令（目前是自动化的运行前校验）都从这里起：用系统 shell 跑一条
 * 命令字符串，stdin 直接关掉，不接交互输入；超时先杀进程树再收尾；输出只留尾部，不把服务进程
 * 拖垮。业务层不得再自己 `spawn` / `exec`。
 */
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { warnLog } from "./log.ts";

/** 中止时先 SIGTERM，等这么久还没退出再 SIGKILL。 */
const KILL_GRACE_MS = 250;

/** 一次 shell 命令的结果。 */
export interface ShellCommandResult {
	/** 退出码；被信号终止或起不来时为 null */
	exitCode: number | null;
	/** 合并后的输出尾部，最多 `maxOutputChars` 个字符 */
	output: string;
	/** 是否因为超过 `timeoutMs` 被杀 */
	timedOut: boolean;
}

/** 一次 shell 命令的参数。 */
export interface ShellCommandOptions {
	/** 工作目录 */
	cwd: string;
	/** 超时上限（毫秒） */
	timeoutMs: number;
	/** 保留的输出尾部字符数 */
	maxOutputChars: number;
}

/** 按平台拼出跑命令字符串的 shell 与参数。 */
function shellSpec(command: string): { shell: string; args: string[] } {
	if (process.platform === "win32") {
		return { shell: process.env.ComSpec ?? "cmd.exe", args: ["/d", "/s", "/c", command] };
	}
	return { shell: "/bin/sh", args: ["-c", command] };
}

/** 杀掉整棵进程树：shell 起的子进程还握着输出管道，只杀 shell 会让 close 迟迟不来。 */
function killTree(child: ChildProcess): void {
	const pid = child.pid;
	if (pid === undefined) {
		child.kill("SIGKILL");
		return;
	}
	if (process.platform === "win32") {
		const result = spawnSync("taskkill", ["/pid", String(pid), "/T", "/F"], { windowsHide: true });
		if (result.error !== undefined) {
			warnLog("shell", "taskkill failed", { error: result.error });
			child.kill("SIGKILL");
		}
		return;
	}
	// POSIX：子进程以独立进程组启动，给整组发信号
	try {
		process.kill(-pid, "SIGTERM");
	} catch {
		child.kill("SIGTERM");
	}
	const timer = setTimeout(() => {
		try {
			process.kill(-pid, "SIGKILL");
		} catch {
			child.kill("SIGKILL");
		}
	}, KILL_GRACE_MS);
	timer.unref?.();
}

/** 在 `cwd` 里用系统 shell 跑一条命令，超时杀进程树并只留输出尾部。 */
export function runShellCommand(command: string, options: ShellCommandOptions): Promise<ShellCommandResult> {
	return new Promise((resolve, reject) => {
		const { shell, args } = shellSpec(command);
		const child = spawn(shell, args, {
			cwd: options.cwd,
			env: process.env,
			stdio: ["ignore", "pipe", "pipe"],
			windowsHide: true,
			// POSIX 上单独开进程组，好让超时能连同它起的子进程一起收掉
			detached: process.platform !== "win32",
		});
		if (child.stdout === null || child.stderr === null) {
			child.kill("SIGKILL");
			reject(new Error("shell child process has no readable pipes"));
			return;
		}
		let output = "";
		let timedOut = false;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const append = (chunk: string): void => {
			output = (output + chunk).slice(-options.maxOutputChars);
		};
		child.stdout.setEncoding("utf8");
		child.stdout.on("data", append);
		child.stderr.setEncoding("utf8");
		child.stderr.on("data", append);
		const cleanup = (): void => {
			if (timer !== undefined) {
				clearTimeout(timer);
			}
		};
		timer = setTimeout(() => {
			timedOut = true;
			killTree(child);
		}, options.timeoutMs);
		timer.unref?.();
		child.on("error", (error) => {
			cleanup();
			reject(error);
		});
		child.on("close", (code) => {
			cleanup();
			resolve({ exitCode: code, output, timedOut });
		});
	});
}
