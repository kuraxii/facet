/**
 * 工作树的改动。
 *
 * 变更侧栏只看 git：工作树相对 HEAD 的差异，已暂存与未暂存合成一份。主机侧执行 git 命令，
 * 远端主机读的是它自己的仓库；非仓库、超时、输出超限都收成明确的结果，不往界面上抛原始报错。
 *
 * 所有子进程都走 `git-exec.ts` 那一个出口，这里只管「查什么、怎么解析」；并发与合并由
 * `git-refresh.ts` 按仓库调度。本文件中段的四个解析器都是纯函数，可以单独断言。
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type {
	GitCommit,
	GitCommitDetail,
	GitCommitStats,
	GitCommits,
	GitDiff,
	GitDiffScope,
	GitFileChange,
	GitFileStatus,
	GitRef,
	GitRefKind,
	GitStatus,
} from "@facet/protocol";
import { GIT_COMMIT_TIMEOUT_MS, gitExec } from "./git-exec.ts";

/** 单次查询的超时，毫秒：状态与单文件补丁都是界面同步等待的，超过就得让位。 */
const GIT_TIMEOUT_MS = 3000;

/** stdout 的上限，超出抛 `GitOutputLimitError`，避免一个巨大 diff 把内存吃满。 */
const MAX_BUFFER_BYTES = 8 * 1024 * 1024;

/** 全部提交历史的输出上限，比单次 diff 放宽。 */
const MAX_LOG_BYTES = 64 * 1024 * 1024;

/** 取提交历史时可以多等一会：带上改动规模之后每条提交都要算一次 diff。 */
const GIT_LOG_TIMEOUT_MS = 20_000;

/** 补丁内容的返回上限，超出截断。 */
const MAX_PATCH_BYTES = 400 * 1024;

/** 未跟踪文件统计行数时最多读这么多。 */
const MAX_UNTRACKED_BYTES = 1024 * 1024;

/**
 * 一次探测最多收多少条改动。
 *
 * 到这条数就停：再往下读既没人看得完，`diff --numstat` 与逐个未跟踪文件读行数的开销也
 * 会随着文件数线性涨。到上限的那次探测把已解析的部分交出去并标 `truncated`，界面据此
 * 停掉自动刷新，等用户聚焦或明说要刷新时再探一次。
 */
const STATUS_LIMIT = 5000;

/** 一次 git 调用的结果。 */
interface GitResult {
	/** 进程退出码；被信号结束时为 null */
	code: number | null;
	/** 标准输出 */
	stdout: string;
}

/** 一次查询的可选参数。 */
export interface GitOptions {
	/** 工作目录 */
	cwd: string;
	/** 超时，毫秒 */
	timeoutMs?: number;
	/** stdout 上限，缺省用单次 diff 的上限 */
	maxBuffer?: number;
	/** 取消信号：同一仓库来了更新的请求时，上层用它把这一条子进程收掉 */
	signal?: AbortSignal | undefined;
}

/** 跑一条只读 git 命令；环境、超时与取消都交给适配层。 */
async function runGit(args: readonly string[], options: GitOptions): Promise<GitResult> {
	const result = await gitExec.runRead(options.cwd, args, {
		timeoutMs: options.timeoutMs ?? GIT_TIMEOUT_MS,
		maxBuffer: options.maxBuffer ?? MAX_BUFFER_BYTES,
		signal: options.signal,
	});
	return { code: result.code, stdout: result.stdout };
}

/** 跑一条写入 git 命令；非零退出码时抛出最末错误原因。 */
async function runGitWrite(cwd: string, args: readonly string[], timeoutMs?: number): Promise<void> {
	const result = await gitExec.runWrite(cwd, args, timeoutMs === undefined ? undefined : { timeoutMs });
	if (result.code !== 0) {
		const message = result.stderr.trim() || result.stdout.trim();
		throw new Error(message || `git ${args[0] ?? ""} failed with exit code ${result.code}`);
	}
}

/** 当前仓库是否已有至少一条 HEAD 提交。 */
async function hasHeadCommit(cwd: string, signal?: AbortSignal): Promise<boolean> {
	try {
		const result = await runGit(["rev-parse", "--verify", "--quiet", "HEAD"], { cwd, signal });
		return result.code === 0;
	} catch {
		return false;
	}
}

/** 探测 origin 的主分支（依次看 `origin/HEAD`、`origin/main`、`origin/master`）及其与 HEAD 的共同祖先。 */
async function resolveOriginBase(
	cwd: string,
	signal?: AbortSignal,
): Promise<{ ref: string; branch: string; mergeBase: string } | undefined> {
	let ref: string | undefined;
	const headSym = await runGit(["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"], {
		cwd,
		signal,
	});
	if (headSym.code === 0 && headSym.stdout.trim().length > 0) {
		ref = headSym.stdout.trim();
	} else {
		for (const candidate of ["origin/main", "origin/master"] as const) {
			const verify = await runGit(["show-ref", "--verify", "--quiet", `refs/remotes/${candidate}`], {
				cwd,
				signal,
			});
			if (verify.code === 0) {
				ref = candidate;
				break;
			}
		}
	}
	if (ref === undefined) {
		return undefined;
	}
	const base = await runGit(["merge-base", ref, "HEAD"], { cwd, signal });
	const mergeBase = base.stdout.trim();
	if (base.code !== 0 || mergeBase.length === 0) {
		return undefined;
	}
	return {
		ref,
		branch: ref.startsWith("origin/") ? ref.slice("origin/".length) : ref,
		mergeBase,
	};
}

/** 项目根是不是 git 仓库。 */
export async function isGitRepository(cwd: string, signal?: AbortSignal): Promise<boolean> {
	try {
		const result = await runGit(["rev-parse", "--is-inside-work-tree"], { cwd, signal });
		return result.code === 0 && result.stdout.trim() === "true";
	} catch {
		return false;
	}
}

/** 两条状态字母合成一个对外状态。 */
function statusOf(index: string, worktree: string): GitFileStatus {
	if (
		index === "U" ||
		worktree === "U" ||
		(index === "A" && worktree === "A") ||
		(index === "D" && worktree === "D")
	) {
		return "conflicted";
	}
	if (index === "R" || index === "C") {
		return "renamed";
	}
	if (index === "D" || worktree === "D") {
		return "deleted";
	}
	if (index === "A") {
		return "added";
	}
	return "modified";
}

/** 一条 `--porcelain=v2 -z` 记录。 */
interface StatusRecord {
	/** 对外状态 */
	status: GitFileStatus;
	/** 相对路径 */
	path: string;
	/** 重命名前的路径 */
	oldPath?: string;
	/** 是否已有暂存区改动 */
	staged?: boolean;
}

/**
 * 流式解析 `git status --porcelain=v2 --branch -z` 的输出。
 *
 * 记录按 NUL 分隔：普通改动是 `1 <XY> … <path>`，重命名是 `2 <XY> … <path>` 后面再跟一个
 * NUL 分隔的旧路径，未跟踪是 `? <path>`，冲突是 `u …`；`# branch.*` 是分支信息，在 `-z`
 * 下同样以 NUL 结尾。
 *
 * 按块喂进来，凑够一条才解析，所以 `git status` 可以边产出边消费：到上限就能立刻停，
 * 不必等整段输出落进内存。
 */
export class StatusParser {
	/** 已经解析出来的改动记录，按 git 的输出顺序 */
	readonly records: StatusRecord[] = [];
	/** 当前分支；游离 HEAD 时是 `(detached)` */
	branch: string | undefined;
	/** 上游分支与领先落后 */
	upstream: GitStatus["upstream"] = undefined;
	/** 还没凑成一条的尾巴 */
	private buffer = "";
	/** 上一条是重命名，下一段是它的旧路径 */
	private expectsOldPath = false;
	/** 已经多出来一条，说明超过上限了 */
	private overflowed = false;

	/** 到多少条就停 */
	private readonly limit: number;

	constructor(limit: number) {
		this.limit = limit;
	}

	/** 已经超过上限：调用方据此中止 `git status`，不再往下解析。 */
	get isFull(): boolean {
		return this.overflowed;
	}

	/**
	 * 喂一段输出，返回到上限了没有。
	 *
	 * 到上限之后剩下的片段直接丢掉：那一批已经不该再往界面上带。
	 */
	push(chunk: string): boolean {
		if (this.overflowed) {
			return true;
		}
		this.buffer += chunk;
		let separator = this.buffer.indexOf("\u0000");
		while (separator >= 0) {
			const token = this.buffer.slice(0, separator);
			this.buffer = this.buffer.slice(separator + 1);
			this.apply(token);
			if (this.overflowed) {
				return true;
			}
			separator = this.buffer.indexOf("\u0000");
		}
		return false;
	}

	/** 解析一条完整的 NUL 分隔记录。 */
	private apply(token: string): void {
		if (this.expectsOldPath) {
			this.expectsOldPath = false;
			const last = this.records[this.records.length - 1];
			if (last !== undefined) {
				last.oldPath = token;
			}
			return;
		}
		if (token.length === 0) {
			return;
		}
		if (token.startsWith("# ")) {
			this.applyBranch(token);
			return;
		}
		const record = parseRecordToken(token);
		if (record === undefined) {
			return;
		}
		this.records.push(record.record);
		this.expectsOldPath = record.expectsOldPath;
		// 上限是「最多这么多条」：多出来的那一条不留下，只用来标记超过了
		if (this.records.length > this.limit) {
			this.records.pop();
			this.overflowed = true;
			this.expectsOldPath = false;
		}
	}

	/** 把一行 `# branch.*` 合进分支信息。 */
	private applyBranch(line: string): void {
		const fields = line.slice(2).split(" ");
		if (fields[0] === "branch.head") {
			this.branch = fields[1] === "(detached)" ? "(detached)" : fields[1];
			return;
		}
		if (fields[0] === "branch.upstream") {
			this.upstream = { name: fields.slice(1).join(" "), ahead: 0, behind: 0 };
			return;
		}
		if (fields[0] === "branch.ab") {
			const ahead = Number.parseInt((fields[1] ?? "+0").replace("+", ""), 10) || 0;
			const behind = Number.parseInt((fields[2] ?? "-0").replace("-", ""), 10) || 0;
			this.upstream = { name: this.upstream?.name ?? "", ahead, behind };
		}
	}
}

/**
 * 解析一条文件记录。
 *
 * 重命名与复制（`2`）的旧路径是后面单独一段，这里只标出「下一条是旧路径」，由调用方接。
 */
function parseRecordToken(token: string): { record: StatusRecord; expectsOldPath: boolean } | undefined {
	const kind = token[0];
	if (kind === "!") {
		return undefined;
	}
	if (kind === "?") {
		const path = token.slice(2);
		return path.length === 0
			? undefined
			: { record: { status: "untracked", path, staged: false }, expectsOldPath: false };
	}
	if (kind === "u") {
		// 冲突记录的路径是第 11 段
		const path = token.split(" ").slice(10).join(" ");
		return path.length === 0
			? undefined
			: { record: { status: "conflicted", path, staged: false }, expectsOldPath: false };
	}
	if (kind !== "1" && kind !== "2") {
		return undefined;
	}
	const fields = token.split(" ");
	const xy = fields[1] ?? "..";
	// 重命名记录在路径前多一段 `<X><score>`（例如 R100）
	const path = fields.slice(kind === "2" ? 9 : 8).join(" ");
	if (path.length === 0) {
		return undefined;
	}
	return {
		record: { status: statusOf(xy[0] ?? ".", xy[1] ?? "."), path, staged: (xy[0] ?? ".") !== "." },
		expectsOldPath: kind === "2",
	};
}

/** 一次性解析整段输出：先攒齐再交给 `StatusParser`，测试与短输出用得上。 */
export function parseStatusRecords(output: string): StatusRecord[] {
	const parser = new StatusParser(Number.POSITIVE_INFINITY);
	parser.push(output);
	return parser.records;
}

/** 一个文件的增删行数。 */
interface NumstatEntry {
	added: number;
	removed: number;
	binary: boolean;
}

/**
 * 解析 `git diff --numstat -z HEAD` 的输出。
 *
 * 普通记录是 `增\t删\t路径`；重命名的路径段为空，后面两个 NUL 字段分别是旧路径与新路径。
 * 二进制文件的增删位是 `-`。
 */
export function parseNumstat(output: string): Map<string, NumstatEntry> {
	const tokens = output.split("\u0000");
	const entries = new Map<string, NumstatEntry>();
	for (let index = 0; index < tokens.length; index += 1) {
		const token = tokens[index];
		if (token === undefined || token.length === 0) {
			continue;
		}
		const firstTab = token.indexOf("\t");
		const secondTab = token.indexOf("\t", firstTab + 1);
		if (firstTab < 0 || secondTab < 0) {
			continue;
		}
		const addedText = token.slice(0, firstTab);
		const removedText = token.slice(firstTab + 1, secondTab);
		let path = token.slice(secondTab + 1);
		if (path.length === 0) {
			index += 2;
			path = tokens[index] ?? "";
		}
		if (path.length === 0) {
			continue;
		}
		const binary = addedText === "-" || removedText === "-";
		entries.set(path, {
			added: binary ? 0 : Number.parseInt(addedText, 10) || 0,
			removed: binary ? 0 : Number.parseInt(removedText, 10) || 0,
			binary,
		});
	}
	return entries;
}

/** 文本的行数，末尾换行不额外算一行。 */
function countLines(text: string): number {
	if (text.length === 0) {
		return 0;
	}
	return text.endsWith("\n") ? text.split("\n").length - 1 : text.split("\n").length;
}

/** 未跟踪文件的行数；二进制给 0 并标成二进制。 */
async function countUntracked(cwd: string, path: string): Promise<NumstatEntry> {
	try {
		const buffer = await readFile(join(cwd, path));
		const slice = buffer.subarray(0, MAX_UNTRACKED_BYTES);
		if (slice.includes(0)) {
			return { added: 0, removed: 0, binary: true };
		}
		return { added: countLines(slice.toString("utf8")), removed: 0, binary: false };
	} catch {
		return { added: 0, removed: 0, binary: false };
	}
}

/** 一次探测的结果。 */
interface StatusProbe extends Pick<GitStatus, "branch" | "upstream"> {
	/** 这个目录是不是 git 仓库 */
	isRepo: boolean;
	/** 解析出来的改动记录，可能被截断 */
	records: StatusRecord[];
	/** 到上限就停了，记录只是前一批 */
	truncated: boolean;
}

/**
 * 流式跑一条 git 命令。
 *
 * `onChunk` 返回真表示不用再读了：这里会把它 kill 掉，函数照样等到进程收尾再返回，调用方
 * 拿到的 `aborted` 就是那一刻的状态。输出多的场景（`git status` 在大仓里）只能这么做：
 * 等全量 buffer 再截断的话，进程仍然要把整棵树走完。
 */
async function runGitStreaming(
	args: readonly string[],
	options: { cwd: string; timeoutMs?: number; signal?: AbortSignal | undefined },
	onChunk: (chunk: string) => boolean,
): Promise<{ code: number | null; stderr: string; aborted: boolean }> {
	const result = await gitExec.runReadStreaming(options.cwd, args, {
		timeoutMs: options.timeoutMs ?? GIT_TIMEOUT_MS,
		signal: options.signal,
		onStdout: onChunk,
	});
	return { code: result.code, stderr: result.stderr, aborted: result.stopped !== null };
}

/**
 * git 说「这里不是一个有工作树的仓库」时的两种说法。
 *
 * 前者是目录根本不在仓库里，后者是裸仓库——裸仓库没有工作树可看，对变更页来说和不是仓库
 * 是一回事。
 */
function isNotRepository(stderr: string): boolean {
	return /not a git repository/i.test(stderr) || /must be run in a work tree/i.test(stderr);
}

/**
 * 探一次工作树状态。
 *
 * 一条 `git status --porcelain=v2 --branch -z -uall` 同时给分支与改动：`-z` 下 `# branch.*`
 * 头同样是 NUL 结尾，所以分支信息与文件条目一次读完，不必再单跑一条带 `-b` 的命令。
 * 到上限就 kill，并把已经解析出来的交回去。
 */
async function probeStatus(cwd: string, limit: number, signal?: AbortSignal): Promise<StatusProbe> {
	const parser = new StatusParser(limit);
	const result = await runGitStreaming(
		["status", "--porcelain=v2", "--branch", "-z", "--untracked-files=all"],
		{ cwd, signal },
		(chunk) => parser.push(chunk),
	);
	if (result.aborted && !parser.isFull) {
		throw new Error(`git status timed out after ${GIT_TIMEOUT_MS}ms`);
	}
	if (!result.aborted && result.code !== 0) {
		if (isNotRepository(result.stderr)) {
			return { isRepo: false, records: [], truncated: false };
		}
		throw new Error(result.stderr.trim() || `git status failed with exit code ${result.code}`);
	}
	return {
		isRepo: true,
		records: parser.records,
		truncated: parser.isFull,
		...(parser.branch === undefined ? {} : { branch: parser.branch }),
		...(parser.upstream === undefined ? {} : { upstream: parser.upstream }),
	};
}

/**
 * 读工作树相对 HEAD 的改动。
 *
 * 一条流式的 `git status --porcelain=v2 --branch -z -uall` 拿分支与改动，一条
 * `git diff --numstat -z HEAD` 拿增删行数；未跟踪文件不在 numstat 里，单独读文件数行。
 * 非 git 仓库返回 `isRepo: false`。
 *
 * 改动条数超过上限时就在那里停下：不再跑 numstat，也不逐个读未跟踪文件的行数，只把前一批
 * 交给界面并标 `truncated`——那种仓库每次刷新都是纯浪费，界面会据此停掉自动刷新。
 */
/** 把工作区状态记录与 numstat 统计合成排好序的 `GitFileChange[]`。 */
async function collectUncommittedFiles(
	cwd: string,
	records: readonly StatusRecord[],
	hasHead: boolean,
	truncated: boolean,
	signal?: AbortSignal,
): Promise<GitFileChange[]> {
	if (truncated) {
		return records.map((record) => ({
			path: record.path,
			status: record.status,
			...(record.oldPath === undefined ? {} : { oldPath: record.oldPath }),
			...(record.staged === undefined ? {} : { staged: record.staged }),
			added: 0,
			removed: 0,
			binary: false,
		}));
	}
	const numstatTarget = hasHead ? "HEAD" : "--cached";
	const numstat = await runGit(["diff", "--numstat", "-z", numstatTarget, "--"], { cwd, signal });
	const counts = parseNumstat(numstat.code === 0 ? numstat.stdout : "");
	const files: GitFileChange[] = [];
	for (const record of records) {
		const fileCounts =
			record.status === "untracked"
				? await countUntracked(cwd, record.path)
				: (counts.get(record.path) ?? { added: 0, removed: 0, binary: false });
		files.push({
			path: record.path,
			status: record.status,
			...(record.oldPath === undefined ? {} : { oldPath: record.oldPath }),
			...(record.staged === undefined ? {} : { staged: record.staged }),
			added: fileCounts.added,
			removed: fileCounts.removed,
			binary: fileCounts.binary,
		});
	}
	files.sort((left, right) => left.path.localeCompare(right.path));
	return files;
}

/** 读相对 origin 主分支合并基的全部改动（含当前分支已提交与工作区未提交/未跟踪文件）。 */
async function collectBranchFiles(
	cwd: string,
	mergeBase: string,
	uncommittedFiles: readonly GitFileChange[],
	signal?: AbortSignal,
): Promise<GitFileChange[]> {
	const [statusResult, numstatResult] = await Promise.all([
		runGit(["diff", "--name-status", "-M", "-z", mergeBase, "--"], { cwd, signal }),
		runGit(["diff", "--numstat", "-z", mergeBase, "--"], { cwd, signal }),
	]);
	const statuses = parseCommitNameStatus(statusResult.code === 0 ? statusResult.stdout : "");
	const counts = parseNumstat(numstatResult.code === 0 ? numstatResult.stdout : "");
	const files: GitFileChange[] = [];
	for (const [path, entry] of statuses) {
		const count = counts.get(path) ?? { added: 0, removed: 0, binary: false };
		files.push({
			path,
			status: entry.status,
			...(entry.oldPath === undefined ? {} : { oldPath: entry.oldPath }),
			...count,
		});
	}
	for (const extra of uncommittedFiles) {
		if (extra.status === "untracked" && !statuses.has(extra.path)) {
			files.push(extra);
		}
	}
	files.sort((left, right) => left.path.localeCompare(right.path));
	return files;
}

export async function gitStatus(
	cwd: string,
	options: { limit?: number; scope?: GitDiffScope; signal?: AbortSignal } = {},
): Promise<GitStatus> {
	const probe = await probeStatus(cwd, options.limit ?? STATUS_LIMIT, options.signal);
	if (!probe.isRepo) {
		return { isRepo: false, files: [] };
	}
	const branch: Pick<GitStatus, "branch" | "upstream"> = {
		...(probe.branch === undefined ? {} : { branch: probe.branch }),
		...(probe.upstream === undefined ? {} : { upstream: probe.upstream }),
	};
	const [hasHead, originBase] = await Promise.all([
		hasHeadCommit(cwd, options.signal),
		resolveOriginBase(cwd, options.signal),
	]);
	const uncommittedFiles = await collectUncommittedFiles(
		cwd,
		probe.records,
		hasHead,
		probe.truncated,
		options.signal,
	);
	const uncommittedSummary = {
		files: uncommittedFiles.length,
		stagedFiles: uncommittedFiles.filter((file) => file.staged === true).length,
		added: uncommittedFiles.reduce((sum, file) => sum + file.added, 0),
		removed: uncommittedFiles.reduce((sum, file) => sum + file.removed, 0),
	};
	const activeScope: GitDiffScope =
		options.scope === "branch" && originBase !== undefined ? "branch" : "uncommitted";
	const files =
		activeScope === "branch" && originBase !== undefined && !probe.truncated
			? await collectBranchFiles(cwd, originBase.mergeBase, uncommittedFiles, options.signal)
			: uncommittedFiles;
	return {
		isRepo: true,
		scope: activeScope,
		...branch,
		...(originBase === undefined ? {} : { originBase: { branch: originBase.branch, ref: originBase.ref } }),
		hasHead,
		hasUncommitted: uncommittedFiles.length > 0,
		uncommittedSummary,
		files,
		...(probe.truncated ? { truncated: true } : {}),
	};
}

/**
 * 取提交历史的格式。
 *
 * 记录之间用 `0x1e` 分隔，字段用 NUL 分隔；末尾的 `0x1f` 把正文与 git 随后追加的
 * `--shortstat` 统计块分开——统计块由 git 自己输出，排版不固定，只能靠这个标记切开。
 */
const COMMIT_FORMAT = "%x1e%H%x00%h%x00%P%x00%D%x00%an%x00%ae%x00%aI%x00%s%x00%b%x1f";

/** 一次最多交回多少条提交；图谱分页按页取，单页不放开到整段历史。 */
const MAX_COMMIT_PAGE = 500;

/** `--shortstat` 那一行里的文件数与增删行数；只改一行时后面的小句缺省。 */
const SHORT_STAT = /(\d+) files? changed(?:, (\d+) insertions?\(\+\))?(?:, (\d+) deletions?\(-\))?/;

/** 解析 `--shortstat` 输出的统计块；合并提交没有自己的差异，给不出数字。 */
function parseShortStat(text: string): GitCommitStats | undefined {
	const match = SHORT_STAT.exec(text);
	if (match === null) {
		return undefined;
	}
	return {
		filesChanged: Number.parseInt(match[1] ?? "0", 10) || 0,
		insertions: Number.parseInt(match[2] ?? "0", 10) || 0,
		deletions: Number.parseInt(match[3] ?? "0", 10) || 0,
	};
}

/**
 * 把 `--decorate=full` 的输出拆成引用清单。
 *
 * 全名才好分种类：`refs/heads/...` 是本地分支、`refs/remotes/...` 是远端分支、
 * `refs/tags/...` 是 Tag，`HEAD` 单独一种。其它命名空间（notes、stash 之类）不展示。
 */
export function parseDecorations(raw: string): GitRef[] {
	const refs: GitRef[] = [];
	const push = (ref: GitRef | undefined): void => {
		if (ref !== undefined && !refs.some((item) => item.name === ref.name && item.kind === ref.kind)) {
			refs.push(ref);
		}
	};
	for (const token of raw.split(", ")) {
		const text = token.trim();
		if (text.length === 0) {
			continue;
		}
		if (text === "HEAD") {
			push({ name: "HEAD", kind: "head" });
			continue;
		}
		const arrow = text.indexOf(" -> ");
		if (arrow >= 0) {
			if (text.slice(0, arrow) === "HEAD") {
				push({ name: "HEAD", kind: "head" });
			}
			push(refOfFullName(text.slice(arrow + 4)));
			continue;
		}
		push(refOfFullName(text.startsWith("tag: ") ? text.slice(5) : text));
	}
	return refs;
}

/** 完整引用名到短名字 + 种类；认不出的命名空间返回空。 */
function refOfFullName(full: string): GitRef | undefined {
	const table: readonly (readonly [string, GitRefKind])[] = [
		["refs/heads/", "branch"],
		["refs/remotes/", "remote"],
		["refs/tags/", "tag"],
	];
	for (const [prefix, kind] of table) {
		if (full.startsWith(prefix)) {
			return { name: full.slice(prefix.length), kind };
		}
	}
	return undefined;
}

/**
 * 解析 `git log` 按 `COMMIT_FORMAT` 输出的记录。
 *
 * 每条记录依次是完整哈希、短哈希、父提交、装饰、作者名、作者邮箱、作者时间、说明第一行、
 * 正文与统计块；说明里不会出现 NUL 与这两个分隔符，空记录直接跳过。
 */
export function parseCommitLog(output: string): GitCommit[] {
	const commits: GitCommit[] = [];
	for (const record of output.split("\u001e")) {
		if (record.length === 0) {
			continue;
		}
		const fields = record.split("\u0000");
		const [sha, shortSha, parentsRaw, refsRaw, authorName, authorEmail, authorDate, subject, rest] = fields;
		if (
			sha === undefined ||
			shortSha === undefined ||
			parentsRaw === undefined ||
			refsRaw === undefined ||
			authorName === undefined ||
			authorEmail === undefined ||
			authorDate === undefined ||
			subject === undefined ||
			rest === undefined
		) {
			continue;
		}
		// 正文与统计块之间是 `0x1f`，正文尾部 git 会留一个换行，显示前去掉
		const cut = rest.indexOf("\u001f");
		const body = (cut < 0 ? rest : rest.slice(0, cut)).replace(/\n+$/, "");
		const stats = cut < 0 ? undefined : parseShortStat(rest.slice(cut + 1));
		const parents = parentsRaw.split(" ").filter((parent) => parent.length > 0);
		const refs = parseDecorations(refsRaw);
		commits.push({
			sha,
			shortSha,
			parents,
			...(refs.length === 0 ? {} : { refs }),
			subject,
			body,
			authorName,
			authorEmail,
			authorDate,
			...(stats === undefined ? {} : { stats }),
		});
	}
	return commits;
}

/** 提交里一个文件的状态。 */
export interface CommitStatusEntry {
	/** 改动状态 */
	status: GitFileStatus;
	/** 重命名前的路径 */
	oldPath?: string;
}

/** 提交的 name-status 字母对应的对外状态。 */
function commitStatusOf(letter: string): GitFileStatus {
	if (letter === "A") {
		return "added";
	}
	if (letter === "D") {
		return "deleted";
	}
	if (letter === "R" || letter === "C") {
		return "renamed";
	}
	return "modified";
}

/**
 * 解析 `git diff-tree --name-status -z`。
 *
 * 普通记录是 `状态\0路径\0`，重命名是 `R100\0旧路径\0新路径\0`；返回以新路径为键的表。
 */
export function parseCommitNameStatus(output: string): Map<string, CommitStatusEntry> {
	const tokens = output.split("\u0000");
	const entries = new Map<string, CommitStatusEntry>();
	for (let index = 0; index < tokens.length; index += 1) {
		const statusToken = tokens[index];
		if (statusToken === undefined || statusToken.length === 0) {
			continue;
		}
		const letter = statusToken[0] ?? "M";
		if (letter === "R" || letter === "C") {
			const oldPath = tokens[index + 1];
			const path = tokens[index + 2];
			index += 2;
			if (path !== undefined && path.length > 0) {
				entries.set(path, {
					status: "renamed",
					...(oldPath === undefined ? {} : { oldPath }),
				});
			}
			continue;
		}
		const path = tokens[index + 1];
		index += 1;
		if (path !== undefined && path.length > 0) {
			entries.set(path, { status: commitStatusOf(letter) });
		}
	}
	return entries;
}

/**
 * 远端仓库在浏览器里的地址。
 *
 * 只看 `remote.origin.url` 这一项：`https://host/owner/repo.git`、`git@host:owner/repo.git`
 * 与 `ssh://git@host/owner/repo.git` 都折成 `https://host/owner/repo`，去掉用户名与末尾的
 * `.git`；ssh 与 git 协议里的端口是那个协议的，浏览器打不开，一并去掉。本地路径与认不出来
 * 的形状不给地址。
 */
export function remoteWebUrl(remote: string): string | undefined {
	const text = remote.trim();
	if (text.length === 0) {
		return undefined;
	}
	let host: string | undefined;
	let path: string | undefined;
	if (/^(?:https?|ssh|git|git\+ssh):\/\//i.test(text)) {
		try {
			const url = new URL(text);
			// 只有网页协议保留端口，其余协议的端口换成 https 之后没有意义
			host = url.protocol === "http:" || url.protocol === "https:" ? url.host : url.hostname;
			path = url.pathname;
		} catch {
			return undefined;
		}
	} else {
		// scp 形状：`[user@]host:path`
		const match = /^(?:[^@/\s]+@)?([^:/\s]+):(.+)$/.exec(text);
		if (match === null) {
			return undefined;
		}
		host = match[1];
		path = match[2];
	}
	const trimmed = (path ?? "").replace(/^\/+/, "").replace(/\.git$/, "");
	if (host === undefined || trimmed.length === 0) {
		return undefined;
	}
	return `https://${host.toLowerCase()}/${trimmed}`;
}

/** 分页参数：不给 `limit` 就是整段历史，给 `skip` 表示跳过最新的多少条。 */
export interface CommitPage {
	/** 这一次最多要几条 */
	limit?: number;
	/** 跳过最新的多少条 */
	skip?: number;
	/** 取消信号：同源列表来了新的刷新时，上层用它把这一条子进程收掉 */
	signal?: AbortSignal;
}

/** 当前分支的提交，从新到旧；不是仓库时 isRepo 为假。 */
export async function gitCommits(cwd: string, page: CommitPage = {}): Promise<GitCommits> {
	if (!(await isGitRepository(cwd, page.signal))) {
		return { isRepo: false, commits: [] };
	}
	const limit =
		page.limit === undefined ? undefined : Math.min(Math.max(Math.trunc(page.limit), 1), MAX_COMMIT_PAGE);
	const skip = page.skip === undefined ? 0 : Math.max(Math.trunc(page.skip), 0);
	// 多取一条：看到它就说明后面还有，界面据此决定要不要给「加载更多」
	const args = ["log", `--format=${COMMIT_FORMAT}`, "--decorate=full", "--shortstat"];
	if (skip > 0) {
		args.push(`--skip=${skip}`);
	}
	if (limit !== undefined) {
		args.push("-n", String(limit + 1));
	}
	const [logResult, remoteResult] = await Promise.all([
		// 这两个覆盖不能丢：适配层默认 15s / 8MB，大仓整段历史会被判超时或超上限
		runGit(args, {
			cwd,
			timeoutMs: GIT_LOG_TIMEOUT_MS,
			maxBuffer: MAX_LOG_BYTES,
			signal: page.signal,
		}),
		runGit(["config", "--get", "remote.origin.url"], { cwd, signal: page.signal }),
	]);
	if (logResult.code !== 0) {
		return { isRepo: true, commits: [] };
	}
	const webUrl = remoteResult.code === 0 ? remoteWebUrl(remoteResult.stdout) : undefined;
	const parsed = parseCommitLog(logResult.stdout);
	const hasMore = limit !== undefined && parsed.length > limit;
	return {
		isRepo: true,
		commits: hasMore ? parsed.slice(0, limit) : parsed,
		...(hasMore ? { hasMore } : {}),
		...(webUrl === undefined ? {} : { webUrl }),
	};
}

/** 校验客户端给来的提交哈希，避免把它当成另一个 git 选项。 */
function requireCommitSha(sha: string): string {
	if (!/^[0-9a-f]{4,40}$/i.test(sha)) {
		throw new Error("invalid commit sha");
	}
	return sha;
}

/** 取一次提交相对第一父提交的改动；根提交按空树比较。 */
export async function gitCommit(cwd: string, sha: string, signal?: AbortSignal): Promise<GitCommitDetail> {
	const safeSha = requireCommitSha(sha);
	if (!(await isGitRepository(cwd, signal))) {
		throw new Error("not a git repository");
	}
	const [metaResult, statusResult, numstatResult] = await Promise.all([
		runGit(["show", "-s", "--shortstat", `--format=${COMMIT_FORMAT}`, safeSha], { cwd, signal }),
		runGit(
			["diff-tree", "--no-commit-id", "--name-status", "-r", "--root", "--first-parent", "-M", "-z", safeSha],
			{ cwd, signal },
		),
		runGit(
			["diff-tree", "--no-commit-id", "--numstat", "-r", "--root", "--first-parent", "-M", "-z", safeSha],
			{ cwd, signal },
		),
	]);
	const commit = parseCommitLog(metaResult.stdout)[0];
	if (metaResult.code !== 0 || commit === undefined) {
		throw new Error("commit not found");
	}
	const statuses = parseCommitNameStatus(statusResult.code === 0 ? statusResult.stdout : "");
	const counts = parseNumstat(numstatResult.code === 0 ? numstatResult.stdout : "");
	const files: GitFileChange[] = [];
	for (const [path, entry] of statuses) {
		const count = counts.get(path) ?? { added: 0, removed: 0, binary: false };
		files.push({
			path,
			status: entry.status,
			...(entry.oldPath === undefined ? {} : { oldPath: entry.oldPath }),
			...count,
		});
	}
	files.sort((left, right) => left.path.localeCompare(right.path));
	return { commit, files };
}

/** 取一次提交里某个文件的补丁；根提交按空树比较。 */
export async function gitCommitDiff(
	cwd: string,
	sha: string,
	path: string,
	oldPath?: string,
	signal?: AbortSignal,
): Promise<GitDiff> {
	const safeSha = requireCommitSha(sha);
	if (!(await isGitRepository(cwd, signal))) {
		return { patch: "", truncated: false, binary: false };
	}
	const paths = oldPath === undefined ? [path] : [path, oldPath];
	const result = await runGit(
		["diff-tree", "--no-commit-id", "--root", "--first-parent", "-p", "-M", safeSha, "--", ...paths],
		{ cwd, signal },
	);
	if (result.code !== 0 && result.stdout.length === 0) {
		return { patch: "", truncated: false, binary: false };
	}
	const binary = /^Binary files .* differ$/m.test(result.stdout);
	const truncated = Buffer.byteLength(result.stdout, "utf8") > MAX_PATCH_BYTES;
	return {
		patch: truncated ? result.stdout.slice(0, MAX_PATCH_BYTES) : result.stdout,
		truncated,
		binary,
	};
}

/** 未跟踪文件的补丁：整份文件都算新增。 */
async function untrackedPatch(cwd: string, path: string): Promise<GitDiff> {
	try {
		const buffer = await readFile(join(cwd, path));
		if (buffer.subarray(0, MAX_UNTRACKED_BYTES).includes(0)) {
			return { patch: "", truncated: false, binary: true };
		}
		const text = buffer.toString("utf8");
		const count = countLines(text);
		const body = text
			.split("\n")
			.slice(0, count)
			.map((line) => `+${line}`)
			.join("\n");
		const patch = `--- /dev/null\n+++ b/${path}\n@@ -0,0 +1,${count} @@\n${body}`;
		const truncated = Buffer.byteLength(patch, "utf8") > MAX_PATCH_BYTES;
		return {
			patch: truncated ? patch.slice(0, MAX_PATCH_BYTES) : patch,
			truncated,
			binary: false,
		};
	} catch {
		return { patch: "", truncated: false, binary: false };
	}
}

/** 把 `git diff` 子进程输出折算成补丁结构。 */
function toDiffResult(result: GitResult): GitDiff {
	if (result.code !== 0 && result.stdout.length === 0) {
		return { patch: "", truncated: false, binary: false };
	}
	const binary = /^Binary files .* differ$/m.test(result.stdout);
	const truncated = Buffer.byteLength(result.stdout, "utf8") > MAX_PATCH_BYTES;
	return {
		patch: truncated ? result.stdout.slice(0, MAX_PATCH_BYTES) : result.stdout,
		truncated,
		binary,
	};
}

/**
 * 取一个文件相对指定基准的补丁。
 *
 * - `uncommitted`：已跟踪的文件用 `git diff HEAD`（无 HEAD 时退回 `--cached`），未跟踪文件合成新增补丁；
 * - `branch`：用 `git diff <mergeBase>`，涵盖当前分支自 origin 主分支以来全部已提交与未提交变更。
 */
export async function gitDiff(
	cwd: string,
	path: string,
	untracked = false,
	signal?: AbortSignal,
	scope: GitDiffScope = "uncommitted",
): Promise<GitDiff> {
	if (!(await isGitRepository(cwd, signal))) {
		return { patch: "", truncated: false, binary: false };
	}
	if (untracked) {
		return await untrackedPatch(cwd, path);
	}
	if (scope === "branch") {
		const originBase = await resolveOriginBase(cwd, signal);
		if (originBase === undefined) {
			return { patch: "", truncated: false, binary: false };
		}
		return toDiffResult(await runGit(["diff", originBase.mergeBase, "--", path], { cwd, signal }));
	}
	const headExists = await hasHeadCommit(cwd, signal);
	const baseArgs = headExists ? ["diff", "HEAD", "--", path] : ["diff", "--cached", "--", path];
	return toDiffResult(await runGit(baseArgs, { cwd, signal }));
}

/** 创建一次提交；勾选 `includeUnstaged` 时先 `git add -A` 暂存全部变更。 */
export async function gitCreateCommit(cwd: string, message: string, includeUnstaged: boolean): Promise<void> {
	if (!(await isGitRepository(cwd))) {
		throw new Error("not a git repository");
	}
	if (includeUnstaged) {
		await runGitWrite(cwd, ["add", "-A"]);
	}
	await runGitWrite(cwd, ["commit", "-m", message], GIT_COMMIT_TIMEOUT_MS);
}

/** 暂存工作区全部变更并修补进最新一条提交（保留原提交说明）。 */
export async function gitAmendCommit(cwd: string): Promise<void> {
	if (!(await isGitRepository(cwd))) {
		throw new Error("not a git repository");
	}
	await runGitWrite(cwd, ["add", "-A"]);
	await runGitWrite(cwd, ["commit", "--amend", "--no-edit"], GIT_COMMIT_TIMEOUT_MS);
}

/** 推送当前分支；还没有上游跟踪分支时自动走 `push -u origin <branch>`。 */
export async function gitPush(cwd: string): Promise<void> {
	if (!(await isGitRepository(cwd))) {
		throw new Error("not a git repository");
	}
	const upstream = await runGit(["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"], { cwd });
	if (upstream.code === 0) {
		await runGitWrite(cwd, ["push"], GIT_COMMIT_TIMEOUT_MS);
		return;
	}
	const branchResult = await runGit(["symbolic-ref", "--quiet", "--short", "HEAD"], { cwd });
	const branch = branchResult.stdout.trim();
	if (branchResult.code !== 0 || branch.length === 0) {
		throw new Error("detached HEAD cannot be pushed without upstream");
	}
	await runGitWrite(cwd, ["push", "-u", "origin", branch], GIT_COMMIT_TIMEOUT_MS);
}
