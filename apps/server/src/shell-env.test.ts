import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
	buildShellProbeCommand,
	hydrateShellEnv,
	listShellCandidates,
	mergePathValues,
	mergeShellEnv,
	parseShellEnvOutput,
	RESOLVING_ENV_VAR,
	SKIP_SHELL_ENV_VAR,
} from "./shell-env.ts";

describe("listShellCandidates", () => {
	it("Windows 上返回空列表", () => {
		expect(listShellCandidates("win32", { SHELL: "/bin/bash" }, "/bin/zsh")).toEqual([]);
	});

	it("按 env.SHELL → userShell → 平台默认排序并去重", () => {
		expect(listShellCandidates("linux", { SHELL: "/bin/zsh" }, "/bin/bash")).toEqual([
			"/bin/zsh",
			"/bin/bash",
		]);
		expect(listShellCandidates("darwin", { SHELL: "/opt/homebrew/bin/fish" }, "/bin/zsh")).toEqual([
			"/opt/homebrew/bin/fish",
			"/bin/zsh",
		]);
		expect(listShellCandidates("linux", { SHELL: "/bin/bash" }, "/bin/bash")).toEqual(["/bin/bash"]);
	});

	it("忽略不可登录与非法 shell，并在 env.SHELL 为 /bin/sh 时优先尝试更丰富的交互 shell", () => {
		expect(listShellCandidates("linux", { SHELL: "/sbin/nologin" }, "/bin/false")).toEqual(["/bin/bash"]);
		expect(listShellCandidates("linux", { SHELL: "bash" }, "/usr/bin/zsh")).toEqual([
			"/usr/bin/zsh",
			"/bin/bash",
		]);
		expect(listShellCandidates("linux", { SHELL: "/bin/sh" }, "/bin/zsh")).toEqual([
			"/bin/zsh",
			"/bin/bash",
			"/bin/sh",
		]);
	});
});

describe("buildShellProbeCommand", () => {
	it("为常见 shell 方言生成正确的参数与引号转义", () => {
		const zsh = buildShellProbeCommand("/bin/zsh", "/opt/Facet/bin/node", "__M__");
		expect(zsh.args).toEqual(["-i", "-l", "-c"]);
		expect(zsh.command).toContain("'/opt/Facet/bin/node' -p");

		const quoted = buildShellProbeCommand("/bin/bash", "/tmp/it's/node", "__M__");
		expect(quoted.command).toContain("'/tmp/it'\\''s/node' -p");

		expect(buildShellProbeCommand("/bin/sh", "/usr/bin/node", "__M__").args).toEqual(["-l", "-c"]);
		expect(buildShellProbeCommand("/bin/tcsh", "/usr/bin/node", "__M__").args).toEqual(["-ic"]);

		const nu = buildShellProbeCommand("/usr/bin/nu", "/usr/bin/node", "__M__");
		expect(nu.args).toEqual(["-i", "-l", "-c"]);
		expect(nu.command.startsWith("^'/usr/bin/node'")).toBe(true);

		const pwsh = buildShellProbeCommand("/usr/bin/pwsh", "/usr/bin/node", "__M__");
		expect(pwsh.args).toEqual(["-Login", "-Command"]);
		expect(pwsh.command.startsWith("& '/usr/bin/node'")).toBe(true);
	});
});

describe("parseShellEnvOutput", () => {
	it("能在前后存在横幅噪音与多行变量时准确提取 JSON", () => {
		const marker = "__FACET_ENV_TEST__";
		const payload = JSON.stringify({
			PATH: "/home/u/.nvm/versions/node/v26.13.1/bin:/usr/bin",
			MULTI: "line1\nline2",
			NUM: 123,
		});
		const raw = `\x1b[32mWelcome!\x1b[0m\n${marker}${payload}${marker}\nbye\n`;
		expect(parseShellEnvOutput(raw, marker)).toEqual({
			PATH: "/home/u/.nvm/versions/node/v26.13.1/bin:/usr/bin",
			MULTI: "line1\nline2",
		});
	});

	it("标记缺失或 JSON 非法时返回 undefined", () => {
		expect(parseShellEnvOutput("no marker", "__M__")).toBeUndefined();
		expect(parseShellEnvOutput("__M__{broken", "__M__")).toBeUndefined();
		expect(parseShellEnvOutput("__M__{bad}__M__", "__M__")).toBeUndefined();
		expect(parseShellEnvOutput("__M__[1,2]__M__", "__M__")).toBeUndefined();
	});
});

describe("mergePathValues & mergeShellEnv", () => {
	it("PATH 将探测结果排前、原值补后并去重", () => {
		expect(
			mergePathValues(
				"/home/u/.nvm/bin:/usr/local/bin:/usr/bin",
				"/usr/bin:/opt/facet/bin:/usr/local/bin",
				":",
			),
		).toBe("/home/u/.nvm/bin:/usr/local/bin:/usr/bin:/opt/facet/bin");
	});

	it("绝不覆盖受保护的 Facet/Pi/XDG 变量及已有显式环境变量", () => {
		const result = mergeShellEnv(
			{
				PATH: "/usr/bin",
				FACET_HOME: "/custom/facet",
				XDG_RUNTIME_DIR: "/run/user/1000",
				HTTP_PROXY: "http://127.0.0.1:7890",
			},
			{
				PATH: "/home/u/.nvm/bin:/usr/bin",
				FACET_HOME: "/stale/facet",
				FACET_DEBUG: "1",
				PI_CODING_AGENT_DIR: "/stale/pi",
				XDG_RUNTIME_DIR: "/stale/run",
				HTTP_PROXY: "http://stale:8080",
				NVM_DIR: "/home/u/.nvm",
				SHLVL: "2",
				PWD: "/",
				[RESOLVING_ENV_VAR]: "1",
			},
			":",
		);
		expect(result.changed).toBe(true);
		expect(result.env.PATH).toBe("/home/u/.nvm/bin:/usr/bin");
		expect(result.env.FACET_HOME).toBe("/custom/facet");
		expect(result.env.FACET_DEBUG).toBeUndefined();
		expect(result.env.PI_CODING_AGENT_DIR).toBeUndefined();
		expect(result.env.XDG_RUNTIME_DIR).toBe("/run/user/1000");
		expect(result.env.HTTP_PROXY).toBe("http://127.0.0.1:7890");
		expect(result.env.NVM_DIR).toBe("/home/u/.nvm");
		expect(result.env.SHLVL).toBeUndefined();
		expect(result.env.PWD).toBeUndefined();
		expect(result.env[RESOLVING_ENV_VAR]).toBeUndefined();
	});
});

describe("hydrateShellEnv", () => {
	it("在 Windows 或显式跳过开关存在时跳过探测", async () => {
		let calls = 0;
		const probe = async () => {
			calls += 1;
			return { status: "timeout" as const, shell: "/bin/bash" };
		};
		expect(await hydrateShellEnv({ platform: "win32", targetEnv: {}, probe })).toEqual({
			status: "skipped",
			changed: false,
		});
		expect(
			await hydrateShellEnv({
				platform: "linux",
				targetEnv: { [SKIP_SHELL_ENV_VAR]: "1" },
				probe,
			}),
		).toEqual({ status: "skipped", changed: false });
		expect(
			await hydrateShellEnv({
				platform: "linux",
				targetEnv: { [RESOLVING_ENV_VAR]: "1" },
				probe,
			}),
		).toEqual({ status: "skipped", changed: false });
		expect(calls).toBe(0);
	});

	it("首候选报错时顺延下一个候选，超时则立即降级", async () => {
		const attempted: string[] = [];
		const targetEnv: NodeJS.ProcessEnv = { SHELL: "/bin/zsh", PATH: "/usr/bin" };
		const result = await hydrateShellEnv({
			platform: "linux",
			targetEnv,
			userShell: "/bin/bash",
			probe: async (spec) => {
				attempted.push(spec.shell);
				if (spec.shell === "/bin/zsh") {
					return { status: "error", shell: spec.shell, reason: "broken zshrc" };
				}
				return {
					status: "captured",
					shell: spec.shell,
					env: { PATH: "/home/u/.nvm/bin:/usr/bin", NVM_DIR: "/home/u/.nvm" },
				};
			},
		});
		expect(attempted).toEqual(["/bin/zsh", "/bin/bash"]);
		expect(result).toEqual({ status: "hydrated", shell: "/bin/bash", changed: true });
		expect(targetEnv.PATH).toBe("/home/u/.nvm/bin:/usr/bin");
		expect(targetEnv.NVM_DIR).toBe("/home/u/.nvm");

		const timedOutAttempts: string[] = [];
		const timeoutResult = await hydrateShellEnv({
			platform: "linux",
			targetEnv: { SHELL: "/bin/zsh", PATH: "/usr/bin" },
			userShell: "/bin/bash",
			probe: async (spec) => {
				timedOutAttempts.push(spec.shell);
				return { status: "timeout", shell: spec.shell };
			},
		});
		expect(timedOutAttempts).toEqual(["/bin/zsh"]);
		expect(timeoutResult).toEqual({ status: "fallback", changed: false });
	});

	it("真实子进程端到端验证：从临时 HOME 的 ~/.bashrc 读取新增 PATH 与变量", async () => {
		if (process.platform === "win32") {
			return;
		}
		const fakeHome = await mkdtemp(join(tmpdir(), "facet-shell-env-"));
		try {
			await writeFile(
				join(fakeHome, ".bash_profile"),
				'[ -f "$HOME/.bashrc" ] && . "$HOME/.bashrc"\n',
				"utf8",
			);
			await writeFile(
				join(fakeHome, ".bashrc"),
				'case $- in *i*) export NVM_DIR="/tmp/fake-nvm"; export PATH="/tmp/fake-nvm/bin:$PATH";; esac\n',
				"utf8",
			);
			const targetEnv: NodeJS.ProcessEnv = {
				HOME: fakeHome,
				SHELL: "/bin/bash",
				PATH: "/usr/bin:/bin",
				XDG_RUNTIME_DIR: "/run/user/999",
			};
			const res = await hydrateShellEnv({
				platform: "linux",
				targetEnv,
				userShell: "/bin/bash",
				timeoutMs: 3_000,
			});
			expect(res.status).toBe("hydrated");
			expect(res.changed).toBe(true);
			expect(targetEnv.PATH?.startsWith("/tmp/fake-nvm/bin:")).toBe(true);
			expect(targetEnv.NVM_DIR).toBe("/tmp/fake-nvm");
			expect(targetEnv.XDG_RUNTIME_DIR).toBe("/run/user/999");
		} finally {
			await rm(fakeHome, { recursive: true, force: true });
		}
	});
});
