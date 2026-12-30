/**
 * 内置 MCP 的项目登记与 Git worktree 管理工具集。
 *
 * 所有 Git 操作统一经 `git-worktree.ts`（底层走 `git-exec.ts`），并在登记或移除后
 * 触发 `publishProjects` / `publishWorktrees` 以保持侧栏 UI 实时同步。
 */
import { realpath } from "node:fs/promises";
import {
	gitCreateWorktree,
	gitListWorktrees,
	gitMainWorktreeRoot,
	gitRemoveWorktree,
} from "../git-worktree.ts";
import { resolveProjectDirectory } from "../rpc/helpers.ts";
import { isScratchDirectoryPath } from "../session-store.ts";
import {
	type BuiltinMcpTool,
	type BuiltinMcpToolDeps,
	errText,
	okJson,
	optionalBoolean,
	optionalNonEmptyString,
} from "./types.ts";

async function resolveExistingProjectPath(
	deps: BuiltinMcpToolDeps,
	rawPath: string,
): Promise<string | undefined> {
	if (deps.sessionStore === undefined) {
		return undefined;
	}
	if (deps.sessionStore.getProject(rawPath) !== undefined) {
		return rawPath;
	}
	const real = await realpath(rawPath).catch(() => undefined);
	if (real !== undefined && deps.sessionStore.getProject(real) !== undefined) {
		return real;
	}
	return undefined;
}

async function syncExternalWorktreesForProject(
	deps: BuiltinMcpToolDeps,
	projectPath: string,
): Promise<boolean> {
	if (deps.sessionStore === undefined) {
		return false;
	}
	const entries = await gitListWorktrees(projectPath);
	let changed = false;
	for (const entry of entries) {
		if (entry.bare || entry.prunable) {
			continue;
		}
		const canonical = (await realpath(entry.path).catch(() => undefined)) ?? entry.path;
		if (canonical === projectPath) {
			continue;
		}
		if (deps.sessionStore.getWorktreeByPath(canonical) !== undefined) {
			continue;
		}
		deps.sessionStore.upsertWorktree({
			projectPath,
			path: canonical,
			branch: entry.branch ?? "(detached)",
			baseRef: entry.branch ?? "HEAD",
			baseCommit: entry.head,
			managed: false,
		});
		changed = true;
	}
	return changed;
}

/** 构造项目登记与 Git worktree 管理领域的全部内置 MCP 工具。 */
export function createProjectWorktreeTools(): readonly BuiltinMcpTool[] {
	return [
		{
			name: "register_project",
			description: "Register (or update the display name of) a local project directory on this Facet host.",
			inputSchema: {
				type: "object",
				properties: {
					cwd: { type: "string", description: "Absolute directory path on this host." },
					name: { type: "string", description: "Optional display name for the project." },
				},
				required: ["cwd"],
				additionalProperties: false,
			},
			annotations: {
				readOnlyHint: false,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
			async execute(args, deps) {
				if (deps.sessionStore === undefined) {
					return errText("Projects are not available on this host.");
				}
				const rawCwd = optionalNonEmptyString(args, "cwd");
				if (rawCwd === undefined) {
					return errText("cwd is required.");
				}
				try {
					const cwd = await resolveProjectDirectory(rawCwd);
					if (isScratchDirectoryPath(cwd, deps.scratchDir)) {
						return errText("Scratch directory cannot be added as a project.");
					}
					const name = optionalNonEmptyString(args, "name");
					const project = deps.sessionStore.upsertProject(cwd, {
						hasName: "name" in args,
						name,
					});
					deps.publishProjects?.();
					return okJson({ project });
				} catch (error) {
					return errText(error instanceof Error ? error.message : String(error));
				}
			},
		},
		{
			name: "unregister_project",
			description:
				"Remove a project directory from the Facet host registry (does not delete any files on disk).",
			inputSchema: {
				type: "object",
				properties: {
					path: { type: "string", description: "Registered project path to remove." },
				},
				required: ["path"],
				additionalProperties: false,
			},
			annotations: {
				readOnlyHint: false,
				destructiveHint: true,
				idempotentHint: true,
				openWorldHint: false,
			},
			async execute(args, deps) {
				if (deps.sessionStore === undefined) {
					return errText("Projects are not available on this host.");
				}
				const rawPath = optionalNonEmptyString(args, "path");
				if (rawPath === undefined) {
					return errText("path is required.");
				}
				const targetPath = await resolveExistingProjectPath(deps, rawPath);
				if (targetPath === undefined) {
					return errText(`Project not found: ${rawPath}`);
				}
				deps.sessionStore.removeProject(targetPath);
				deps.publishProjects?.();
				return okJson({ removed: targetPath });
			},
		},
		{
			name: "list_worktrees",
			description:
				"List recorded Git worktrees on this Facet host. When `projectPath` is given, also discovers linked external worktrees from Git.",
			inputSchema: {
				type: "object",
				properties: {
					projectPath: {
						type: "string",
						description: "Optional project directory to filter and sync linked Git worktrees.",
					},
				},
				additionalProperties: false,
			},
			annotations: {
				readOnlyHint: true,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
			async execute(args, deps) {
				if (deps.sessionStore === undefined) {
					return errText("Worktrees are not available on this host.");
				}
				const rawProject = optionalNonEmptyString(args, "projectPath");
				if (rawProject === undefined) {
					return okJson({ worktrees: deps.sessionStore.listWorktrees() });
				}
				try {
					const canonicalProject =
						deps.sessionStore.getProject(rawProject)?.path ?? (await resolveProjectDirectory(rawProject));
					const changed = await syncExternalWorktreesForProject(deps, canonicalProject);
					if (changed) {
						deps.publishWorktrees?.();
					}
					return okJson({ worktrees: deps.sessionStore.listWorktrees(canonicalProject) });
				} catch (error) {
					return errText(error instanceof Error ? error.message : String(error));
				}
			},
		},
		{
			name: "create_worktree",
			description:
				"Create a new Facet-managed detached Git worktree for a project repository and register it in the host store.",
			inputSchema: {
				type: "object",
				properties: {
					projectPath: { type: "string", description: "Absolute path to the Git project directory." },
					baseRef: {
						type: "string",
						description: "Optional Git ref (branch, tag, or commit) to base the worktree on (default HEAD).",
					},
				},
				required: ["projectPath"],
				additionalProperties: false,
			},
			annotations: {
				readOnlyHint: false,
				destructiveHint: false,
				idempotentHint: false,
				openWorldHint: false,
			},
			async execute(args, deps) {
				if (deps.sessionStore === undefined) {
					return errText("Worktrees are not available on this host.");
				}
				if (deps.worktreeDir === undefined || deps.worktreeDir.length === 0) {
					return errText("Worktree directory is not configured on this host.");
				}
				const rawProject = optionalNonEmptyString(args, "projectPath");
				if (rawProject === undefined) {
					return errText("projectPath is required.");
				}
				const baseRef = optionalNonEmptyString(args, "baseRef");
				try {
					const resolvedDir = await resolveProjectDirectory(rawProject);
					if (isScratchDirectoryPath(resolvedDir, deps.scratchDir)) {
						return errText("Worktree requires a project directory, not the scratch directory.");
					}
					const mainRoot = (await gitMainWorktreeRoot(resolvedDir)) ?? resolvedDir;
					const created = await gitCreateWorktree({
						projectPath: mainRoot,
						worktreeDir: deps.worktreeDir,
						baseRef,
						isPathTaken: (candidate) => deps.sessionStore?.getWorktreeByPath(candidate) !== undefined,
					});
					const worktree = deps.sessionStore.upsertWorktree({
						projectPath: mainRoot,
						path: created.path,
						branch: created.branch,
						baseRef: created.baseRef,
						baseCommit: created.baseCommit,
						managed: true,
					});
					deps.sessionStore.upsertProject(mainRoot);
					deps.publishProjects?.();
					deps.publishWorktrees?.();
					return okJson({ worktree });
				} catch (error) {
					return errText(error instanceof Error ? error.message : String(error));
				}
			},
		},
		{
			name: "remove_worktree",
			description:
				"Remove a Git worktree (refuses if a session is currently running in it or if it is the main checkout). " +
				"Requires user confirmation.",
			inputSchema: {
				type: "object",
				properties: {
					path: { type: "string", description: "Absolute worktree directory path to remove." },
					force: {
						type: "boolean",
						description: "Force removal even if the worktree has uncommitted changes (default false).",
					},
					deleteBranch: {
						type: "boolean",
						description: "Also delete the checked-out local branch when removing (default false).",
					},
				},
				required: ["path"],
				additionalProperties: false,
			},
			annotations: {
				readOnlyHint: false,
				destructiveHint: true,
				idempotentHint: true,
				openWorldHint: false,
			},
			async execute(args, deps) {
				if (deps.sessionStore === undefined) {
					return errText("Worktrees are not available on this host.");
				}
				const rawPath = optionalNonEmptyString(args, "path");
				if (rawPath === undefined) {
					return errText("path is required.");
				}
				const force = optionalBoolean(args, "force") ?? false;
				const deleteBranch = optionalBoolean(args, "deleteBranch") ?? false;

				const real = await realpath(rawPath).catch(() => undefined);
				const existing =
					deps.sessionStore.getWorktreeByPath(rawPath) ??
					(real !== undefined ? deps.sessionStore.getWorktreeByPath(real) : undefined);
				const targetPath = existing?.path ?? real ?? rawPath;

				if (deps.hub !== undefined && deps.hub.holdsInCwd(targetPath).length > 0) {
					return errText(`Worktree has a running session: ${targetPath}`);
				}
				const mainRoot =
					existing?.projectPath ?? (await gitMainWorktreeRoot(targetPath).catch(() => undefined));
				if (existing === undefined && mainRoot === undefined) {
					return errText(`Worktree not found: ${rawPath}`);
				}
				if (mainRoot !== undefined && mainRoot === targetPath) {
					return errText(`Cannot remove the main project checkout: ${targetPath}`);
				}
				try {
					const branchToDelete =
						deleteBranch &&
						existing?.branch !== undefined &&
						existing.branch.length > 0 &&
						existing.branch !== "(detached)"
							? existing.branch
							: undefined;
					const result = await gitRemoveWorktree({
						path: targetPath,
						projectPath: mainRoot,
						force,
						...(branchToDelete === undefined ? {} : { deleteBranch: branchToDelete }),
					});
					deps.sessionStore.markWorktreeRemoved(targetPath);
					deps.publishWorktrees?.();
					return okJson({
						removed: targetPath,
						...(result.removedBranch === undefined ? {} : { removedBranch: result.removedBranch }),
					});
				} catch (error) {
					return errText(error instanceof Error ? error.message : String(error));
				}
			},
		},
	];
}
