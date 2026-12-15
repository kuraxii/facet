/**
 * 桌面主进程的存活 PID 标记。
 *
 * 远端 SSH 安装前需要确认目标机器上没有正在运行的同级 Facet 桌面端（正式版对正式版、开发版对开发版）：
 * 主进程拿到单实例锁并在 `startDesktop` 启动时写入 `<dataDir>/desktop.pid`，正常退出时按 PID 校验后删除。
 * 崩溃残留的 PID 文件由远端探针用 `kill -0` 自动识别为死进程并忽略。
 */
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

/** 桌面主进程 PID 文件名，与远端探针脚本保持同一契约。 */
export const DESKTOP_PID_FILE = "desktop.pid";

/** 推导桌面主进程 PID 文件的完整路径。 */
export function desktopPidPath(dataDir: string): string {
	return join(dataDir, DESKTOP_PID_FILE);
}

/** 写入当前桌面主进程的 PID 文件。 */
export async function writeDesktopPid(dataDir: string, pid: number = process.pid): Promise<void> {
	await mkdir(dataDir, { recursive: true });
	await writeFile(desktopPidPath(dataDir), `${pid}\n`, "utf8");
}

/**
 * 仅在 PID 文件里记录的仍是本进程时删除它。
 *
 * 防止异常延迟退出的旧进程误删新启动实例刚写下的 PID 文件。
 */
export async function removeDesktopPid(dataDir: string, pid: number = process.pid): Promise<void> {
	const file = desktopPidPath(dataDir);
	try {
		const raw = (await readFile(file, "utf8")).trim();
		if (raw !== String(pid)) {
			return;
		}
		await rm(file, { force: true });
	} catch {
		// 文件不存在或已不可读时静默跳过
	}
}
