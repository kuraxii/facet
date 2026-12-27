/**
 * POSIX 宿主启动时的登录/交互 shell 环境变量补全。
 *
 * 桌面端、systemd --user 与 SSH 远端非交互启动时，server.mjs 继承不到用户写在
 * `~/.bashrc` / `~/.zshrc` 里的工具链路径（如 nvm、pyenv、cargo、Homebrew）。
 * 本模块作为服务端启动期的唯一 shell 探测入口，在进程初始化时抓取一次并合并进
 * `process.env`，之后 pi 的 `bash` 工具、git hooks、MCP 与 ACP 子进程直接复用。
 */
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { userInfo } from "node:os";
import { basename, delimiter } from "node:path";
import { debugLog, infoLog, warnLog } from "./log.ts";

/** 单次 shell 探测的超时上限（毫秒），须远小于桌面/SSH 的就绪等待上限。 */
export const SHELL_ENV_TIMEOUT_MS = 3_500;

/** 显式关闭启动期 shell 探测的开关，值为 "1" 或 "true" 时跳过。 */
export const SKIP_SHELL_ENV_VAR = "FACET_SKIP_SHELL_ENV";

/** 传给探测子 shell 的防递归哨兵，用户的 rc 脚本可据此跳过耗时或交互逻辑。 */
export const RESOLVING_ENV_VAR = "FACET_RESOLVING_ENVIRONMENT";

/** 探测命令输出 JSON 的前缀标记。 */
const MARKER_PREFIX = "__FACET_SHELL_ENV_";

/** 不可作为交互登录环境来源的壳可执行文件名。 */
const UNUSABLE_SHELL_NAMES = new Set(["false", "nologin"]);

/** 只属于探测子 shell 自身、不得写回宿主进程的内部变量。 */
const SHELL_INTERNAL_KEYS = new Set([
	"SHLVL",
	"_",
	"PWD",
	"OLDPWD",
	"PS1",
	"PROMPT_COMMAND",
	RESOLVING_ENV_VAR,
]);

/** 必须以启动环境为准、禁止被 shell rc 覆盖的变量名（精确匹配）。 */
const PROTECTED_EXACT_KEYS = new Set(["XDG_RUNTIME_DIR"]);

/** 必须以启动环境为准、禁止被 shell rc 覆盖的变量前缀。 */
const PROTECTED_PREFIXES = ["FACET_", "PI_"] as const;

/** 探测命令描述：目标 shell 可执行路径、参数列表与待执行命令。 */
export interface ShellProbeCommand {
	/** shell 可执行文件路径 */
	readonly shell: string;
	/** 传给 shell 的参数（含 `-ilc` 等） */
	readonly args: readonly string[];
	/** 由 shell 执行的环境变量导出命令 */
	readonly command: string;
	/** 包裹 JSON 输出的随机标记 */
	readonly marker: string;
}

/** 环境变量合并结果。 */
export interface MergeShellEnvResult {
	/** 合并后的新环境对象 */
	readonly env: NodeJS.ProcessEnv;
	/** 本次合并是否实际更新了 `PATH` 或新增了变量 */
	readonly changed: boolean;
}

/** 单次 shell 探测的返回状态。 */
export type ShellProbeOutcome =
	| { readonly status: "captured"; readonly shell: string; readonly env: Record<string, string> }
	| { readonly status: "timeout"; readonly shell: string }
	| { readonly status: "error"; readonly shell: string; readonly reason: string };

/** 整体补全流程的执行摘要。 */
export interface HydrateShellEnvResult {
	/** 最终状态：跳过、成功捕获或降级保留原环境 */
	readonly status: "skipped" | "hydrated" | "fallback";
	/** 实际采用的 shell 路径（仅 hydrated 时存在） */
	readonly shell?: string;
	/** `PATH` 或其他环境变量是否发生变化 */
	readonly changed: boolean;
}

/** 判断开关环境变量是否开启。 */
function isTruthyFlag(value: string | undefined): boolean {
	const normalized = value?.trim().toLowerCase();
	return normalized === "1" || normalized === "true";
}

/** 安全读取 `/etc/passwd` 中的当前用户登录 shell。 */
function readUserInfoShell(): string | undefined {
	try {
		return userInfo().shell ?? undefined;
	} catch {
		return undefined;
	}
}

/** 过滤空路径、相对路径及不可登录的占位 shell（如 `/bin/false`、`/sbin/nologin`）。 */
function normalizeUsableShell(candidate: string | undefined): string | undefined {
	const trimmed = candidate?.trim();
	if (trimmed === undefined || trimmed.length === 0 || !trimmed.startsWith("/")) {
		return undefined;
	}
	const name = basename(trimmed).toLowerCase();
	if (UNUSABLE_SHELL_NAMES.has(name)) {
		return undefined;
	}
	return trimmed;
}

/**
 * 列出 Unix 平台探测用户登录环境的候选 shell，按优先级去重排列。
 *
 * 顺序：`env.SHELL`（排除纯 `/bin/sh` 被包装脚本误设的情况）→ `/etc/passwd` 记录的
 * 登录 shell → 平台默认兜底（macOS `/bin/zsh`，其余 POSIX `/bin/bash`）。
 */
export function listShellCandidates(
	platform: NodeJS.Platform = process.platform,
	env: Record<string, string | undefined> = process.env,
	userShell: string | undefined = readUserInfoShell(),
): string[] {
	if (platform === "win32") {
		return [];
	}
	const envShell = normalizeUsableShell(env.SHELL);
	const passwdShell = normalizeUsableShell(userShell);
	const platformFallback = platform === "darwin" ? "/bin/zsh" : "/bin/bash";
	// 若外层启动脚本把 SHELL 改成了极简 /bin/sh，优先尝试 passwd 里真正的交互 shell
	const rawOrder =
		envShell !== undefined && basename(envShell) === "sh"
			? [passwdShell, platformFallback, envShell]
			: [envShell, passwdShell, platformFallback];
	const candidates: string[] = [];
	const seen = new Set<string>();
	for (const entry of rawOrder) {
		if (entry === undefined || seen.has(entry)) {
			continue;
		}
		seen.add(entry);
		candidates.push(entry);
	}
	return candidates;
}

/** 生成随机输出边界标记，避免受 `.bashrc` / `.zshrc` 打印的横幅或提示干扰。 */
export function createEnvMarker(): string {
	return `${MARKER_PREFIX}${randomBytes(12).toString("hex")}__`;
}

/** 对 POSIX/fish 单引号字符串里的单引号做安全转义。 */
function quoteSingle(value: string): string {
	return `'${value.replaceAll("'", `'\\''`)}'`;
}

/**
 * 构造不同 shell 方言对应的探测参数与命令。
 *
 * 直接调用宿主自带的 Node 可执行文件输出 `JSON.stringify(process.env)`，避免依赖
 * 外部工具并保留多行环境变量的完整性。
 */
export function buildShellProbeCommand(
	shell: string,
	nodeExecPath: string = process.execPath,
	marker: string = createEnvMarker(),
): ShellProbeCommand {
	const name = basename(shell).toLowerCase();
	const jsExpr = `${JSON.stringify(marker)} + JSON.stringify(process.env) + ${JSON.stringify(marker)}`;
	if (name === "pwsh" || name === "pwsh-preview") {
		const psSingle = nodeExecPath.replaceAll("'", "''");
		const psExpr = jsExpr.replaceAll("'", "''");
		return {
			shell,
			args: ["-Login", "-Command"],
			command: `& '${psSingle}' -p '${psExpr}'`,
			marker,
		};
	}
	const quotedNode = quoteSingle(nodeExecPath);
	const quotedExpr = quoteSingle(jsExpr);
	if (name === "nu") {
		return {
			shell,
			args: ["-i", "-l", "-c"],
			command: `^${quotedNode} -p ${quotedExpr}`,
			marker,
		};
	}
	if (name === "tcsh" || name === "csh") {
		return {
			shell,
			args: ["-ic"],
			command: `${quotedNode} -p ${quotedExpr}`,
			marker,
		};
	}
	// bash / zsh / fish / ksh / sh 等均支持 `-i -l -c`（或 `-ic`）同时加载登录与交互配置
	const args = name === "sh" || name === "dash" ? ["-l", "-c"] : ["-i", "-l", "-c"];
	return {
		shell,
		args,
		command: `${quotedNode} -p ${quotedExpr}`,
		marker,
	};
}

/**
 * 从探测子进程的 stdout 中按边界标记提取并解析环境变量字典。
 *
 * 只保留值为字符串的条目；缺失成对标记或 JSON 非普通对象时返回 `undefined`。
 */
export function parseShellEnvOutput(raw: string, marker: string): Record<string, string> | undefined {
	const start = raw.indexOf(marker);
	if (start === -1) {
		return undefined;
	}
	const bodyStart = start + marker.length;
	const end = raw.indexOf(marker, bodyStart);
	if (end === -1) {
		return undefined;
	}
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw.slice(bodyStart, end));
	} catch {
		return undefined;
	}
	if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
		return undefined;
	}
	const env: Record<string, string> = {};
	for (const [key, value] of Object.entries(parsed)) {
		if (typeof value === "string") {
			env[key] = value;
		}
	}
	return env;
}

/** 判断变量名是否属于必须以宿主机原值为准的保护键。 */
function isProtectedKey(key: string): boolean {
	if (SHELL_INTERNAL_KEYS.has(key) || PROTECTED_EXACT_KEYS.has(key)) {
		return true;
	}
	return PROTECTED_PREFIXES.some((prefix) => key.startsWith(prefix));
}

/** 按分隔符合并两条 `PATH`，去重并保持前者（shell 环境）优先级在前。 */
export function mergePathValues(
	preferredPath: string | undefined,
	inheritedPath: string | undefined,
	pathDelimiter: string = delimiter,
): string | undefined {
	const merged: string[] = [];
	const seen = new Set<string>();
	for (const rawPath of [preferredPath, inheritedPath]) {
		if (rawPath === undefined || rawPath.length === 0) {
			continue;
		}
		for (const segment of rawPath.split(pathDelimiter)) {
			if (segment.length === 0 || seen.has(segment)) {
				continue;
			}
			seen.add(segment);
			merged.push(segment);
		}
	}
	return merged.length > 0 ? merged.join(pathDelimiter) : undefined;
}

/**
 * 将探测到的用户 shell 环境安全合并到当前宿主环境。
 *
 * - `PATH`：以探测结果排前、原宿主条目排后去重合并，保证用户工具链优先且不丢失已有路径。
 * - 受保护键（`FACET_*`、`PI_*`、`XDG_RUNTIME_DIR` 与探测内部变量）：绝不写入或覆盖。
 * - 其余变量：仅补充当前宿主环境中未定义的键，不覆盖启动时显式传入的环境变量。
 */
export function mergeShellEnv(
	baseEnv: Readonly<NodeJS.ProcessEnv>,
	capturedEnv: Readonly<Record<string, string>>,
	pathDelimiter: string = delimiter,
): MergeShellEnvResult {
	const next: NodeJS.ProcessEnv = { ...baseEnv };
	let changed = false;

	const mergedPath = mergePathValues(capturedEnv.PATH, baseEnv.PATH, pathDelimiter);
	if (mergedPath !== undefined && mergedPath !== baseEnv.PATH) {
		next.PATH = mergedPath;
		changed = true;
	}

	for (const [key, value] of Object.entries(capturedEnv)) {
		if (key === "PATH" || isProtectedKey(key)) {
			continue;
		}
		if (baseEnv[key] !== undefined) {
			continue;
		}
		next[key] = value;
		changed = true;
	}

	return { env: next, changed };
}

/** 杀掉脱离终端的探测子进程整棵进程组，防止后台子进程拖住 pipe。 */
function killProbeTree(pid: number | undefined): void {
	if (pid === undefined) {
		return;
	}
	try {
		process.kill(-pid, "SIGKILL");
	} catch {
		try {
			process.kill(pid, "SIGKILL");
		} catch {
			// 进程已退出
		}
	}
}

/** 启动单个候选 shell 并在超时预算内捕获环境变量。 */
function probeSingleShell(
	spec: ShellProbeCommand,
	baseEnv: NodeJS.ProcessEnv,
	timeoutMs: number,
): Promise<ShellProbeOutcome> {
	return new Promise((resolve) => {
		let settled = false;
		const stdoutChunks: Buffer[] = [];
		const child = spawn(spec.shell, [...spec.args, spec.command], {
			detached: true,
			stdio: ["ignore", "pipe", "ignore"],
			env: {
				...baseEnv,
				[RESOLVING_ENV_VAR]: "1",
			},
		});

		const finish = (outcome: ShellProbeOutcome): void => {
			if (settled) {
				return;
			}
			settled = true;
			clearTimeout(timer);
			resolve(outcome);
		};

		const timer = setTimeout(() => {
			killProbeTree(child.pid);
			finish({ status: "timeout", shell: spec.shell });
		}, timeoutMs);
		timer.unref?.();

		child.stdout?.on("data", (chunk: Buffer) => {
			stdoutChunks.push(chunk);
		});
		child.once("error", (error: Error) => {
			finish({ status: "error", shell: spec.shell, reason: error.message });
		});
		child.once("close", (code, signal) => {
			if (settled) {
				return;
			}
			if (code !== 0 || signal !== null) {
				finish({
					status: "error",
					shell: spec.shell,
					reason: `exited with code=${String(code)} signal=${String(signal)}`,
				});
				return;
			}
			const parsed = parseShellEnvOutput(Buffer.concat(stdoutChunks).toString("utf8"), spec.marker);
			if (parsed === undefined) {
				finish({ status: "error", shell: spec.shell, reason: "missing or invalid env marker" });
				return;
			}
			finish({ status: "captured", shell: spec.shell, env: parsed });
		});
	});
}

/**
 * 在 Unix 宿主启动时探测一次用户登录/交互 shell 环境并原地写回 `process.env`。
 *
 * Windows、显式关闭（`FACET_SKIP_SHELL_ENV=1`）或已处于探测子进程中时直接跳过；
 * 探测超时或失败时保留原 `process.env` 降级启动，绝不阻断服务就绪。
 */
export async function hydrateShellEnv(
	options: {
		platform?: NodeJS.Platform;
		targetEnv?: NodeJS.ProcessEnv;
		userShell?: string;
		nodeExecPath?: string;
		timeoutMs?: number;
		probe?: (
			spec: ShellProbeCommand,
			env: NodeJS.ProcessEnv,
			timeoutMs: number,
		) => Promise<ShellProbeOutcome>;
	} = {},
): Promise<HydrateShellEnvResult> {
	const platform = options.platform ?? process.platform;
	const targetEnv = options.targetEnv ?? process.env;
	if (platform === "win32") {
		return { status: "skipped", changed: false };
	}
	if (isTruthyFlag(targetEnv[SKIP_SHELL_ENV_VAR]) || isTruthyFlag(targetEnv[RESOLVING_ENV_VAR])) {
		debugLog("shell-env", "Skipped shell environment hydration by env flag");
		return { status: "skipped", changed: false };
	}

	const candidates = listShellCandidates(platform, targetEnv, options.userShell);
	if (candidates.length === 0) {
		return { status: "fallback", changed: false };
	}

	const timeoutMs = options.timeoutMs ?? SHELL_ENV_TIMEOUT_MS;
	const nodeExecPath = options.nodeExecPath ?? process.execPath;
	const runProbe = options.probe ?? probeSingleShell;
	const deadline = Date.now() + timeoutMs;

	for (const shell of candidates) {
		const remainingMs = deadline - Date.now();
		if (remainingMs <= 0) {
			warnLog("shell-env", "Shell environment hydration exceeded total budget");
			return { status: "fallback", changed: false };
		}
		const spec = buildShellProbeCommand(shell, nodeExecPath);
		const startedAt = Date.now();
		const outcome = await runProbe(spec, targetEnv, remainingMs);
		if (outcome.status === "captured") {
			const merged = mergeShellEnv(targetEnv, outcome.env, ":");
			if (merged.env.PATH !== undefined) {
				targetEnv.PATH = merged.env.PATH;
			}
			for (const [key, value] of Object.entries(merged.env)) {
				if (key !== "PATH" && targetEnv[key] === undefined && value !== undefined) {
					targetEnv[key] = value;
				}
			}
			infoLog("shell-env", "Hydrated shell environment", {
				shell: outcome.shell,
				elapsedMs: Date.now() - startedAt,
				changed: merged.changed,
			});
			return { status: "hydrated", shell: outcome.shell, changed: merged.changed };
		}
		warnLog("shell-env", "Shell probe did not succeed", {
			shell: outcome.shell,
			status: outcome.status,
			...(outcome.status === "error" ? { reason: outcome.reason } : {}),
		});
		// 超时不继续顺延下一个候选，避免把整体启动延迟放大成倍
		if (outcome.status === "timeout") {
			return { status: "fallback", changed: false };
		}
	}

	return { status: "fallback", changed: false };
}
