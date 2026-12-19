/**
 * 检测本机是否安装了 VS Code。
 *
 * 先看各平台的常见安装位置（界面渲染前不能靠尝试拉起协议来判断，那会真的打开编辑器），
 * 都没有时再探测 PATH 上的 `code` 命令兜底。路径拼接按目标平台各自的规则来，避免测试或
 * 跨平台调用时把分隔符混在一起。
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { posix, win32 } from "node:path";

/** 各平台常见的 VS Code 可执行文件或应用包位置。 */
export function vsCodeCandidatePaths(
	platform: NodeJS.Platform = process.platform,
	env: NodeJS.ProcessEnv = process.env,
	home: string = homedir(),
): string[] {
	if (platform === "win32") {
		const localAppData = env.LOCALAPPDATA ?? win32.join(home, "AppData", "Local");
		const programFiles = env.ProgramFiles ?? "C:\\Program Files";
		const programFilesX86 = env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)";
		return [
			win32.join(localAppData, "Programs", "Microsoft VS Code", "Code.exe"),
			win32.join(programFiles, "Microsoft VS Code", "Code.exe"),
			win32.join(programFilesX86, "Microsoft VS Code", "Code.exe"),
		];
	}
	if (platform === "darwin") {
		return [
			"/Applications/Visual Studio Code.app",
			posix.join(home, "Applications", "Visual Studio Code.app"),
		];
	}
	return [
		"/usr/bin/code",
		"/usr/share/code/code",
		"/snap/bin/code",
		"/var/lib/flatpak/exports/bin/com.visualstudio.code",
		posix.join(home, ".local", "share", "flatpak", "exports", "bin", "com.visualstudio.code"),
	];
}

async function probeCodeCommand(): Promise<boolean> {
	return await new Promise<boolean>((resolve) => {
		let settled = false;
		const finish = (found: boolean): void => {
			if (settled) {
				return;
			}
			settled = true;
			clearTimeout(timer);
			resolve(found);
		};
		const child = spawn("code", ["--version"], { stdio: "ignore", windowsHide: true });
		const timer = setTimeout(() => finish(false), 1500);
		child.once("error", () => finish(false));
		child.once("spawn", () => {
			child.unref();
			finish(true);
		});
	});
}

/** 检测参数，测试可注入平台、环境与探测函数。 */
export interface DetectVsCodeOptions {
	platform?: NodeJS.Platform;
	env?: NodeJS.ProcessEnv;
	home?: string;
	exists?: (path: string) => boolean;
	probe?: () => Promise<boolean>;
}

/** 本机是否可用 VS Code。 */
export async function detectVsCode(options: DetectVsCodeOptions = {}): Promise<boolean> {
	const exists = options.exists ?? existsSync;
	for (const candidate of vsCodeCandidatePaths(options.platform, options.env, options.home)) {
		if (exists(candidate)) {
			return true;
		}
	}
	return await (options.probe ?? probeCodeCommand)();
}
