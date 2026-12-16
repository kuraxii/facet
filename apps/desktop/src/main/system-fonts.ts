/**
 * 读取本机系统已安装的字体族名称列表。
 *
 * 按操作系统分流：macOS 优先调 AppKit（毫秒级），超时或失败回退到 `system_profiler`；
 * Linux 调 `fc-list` 并还原反斜杠转义；Windows 通过 PowerShell 读 `InstalledFontCollection`
 *（渲染层在 Windows 上还会优先尝试 Chromium `queryLocalFonts()`）。读取结果在进程内缓存。
 */
import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";
import { warnLog } from "./log.ts";

const execFileAsync = promisify(execFile);

const SYSTEM_FONT_LIST_TIMEOUT_MS = 15_000;
const MAC_APPKIT_FONT_LIST_TIMEOUT_MS = 5_000;
const MAC_SYSTEM_FONT_LIST_TIMEOUT_MS = 45_000;
const DEFAULT_MAX_BUFFER_BYTES = 8 * 1024 * 1024;
const MAC_PROFILER_MAX_BUFFER_BYTES = 32 * 1024 * 1024;

const MAC_APPKIT_FONT_FAMILIES_SCRIPT =
	'ObjC.import("AppKit"); JSON.stringify(ObjC.deepUnwrap($.NSFontManager.sharedFontManager.availableFontFamilies))';

let cachedFonts: string[] | undefined;
let fontsPromise: Promise<string[]> | undefined;

/** 解析 `fc-list : family` 输出中的字体族名（兼容 `\`、`-`、`:`、`,` 转义）。 */
export function parseFcListFamilies(output: string): string[] {
	return output
		.split("\n")
		.flatMap((line) => line.match(/(?:\\.|[^,\\])+/g) ?? [])
		.map((name) => name.replace(/\\(.)/g, "$1").trim())
		.filter((name) => name.length > 0);
}

/** 清理、去重并按区域字母序排列字体族名，剔除 `.` 开头的系统私有字体。 */
export function normalizeSystemFontFamilies(values: readonly (string | undefined)[]): string[] {
	return Array.from(
		new Set(
			values
				.map((value) => value?.trim() ?? "")
				.filter((value) => value.length > 0 && !value.startsWith(".")),
		),
	).sort((a, b) => a.localeCompare(b));
}

async function execFileText(
	command: string,
	args: readonly string[],
	maxBuffer = DEFAULT_MAX_BUFFER_BYTES,
	timeout = SYSTEM_FONT_LIST_TIMEOUT_MS,
): Promise<string> {
	const { stdout } = await execFileAsync(command, [...args], {
		encoding: "utf8",
		maxBuffer,
		timeout,
		windowsHide: true,
	});
	return stdout;
}

async function listMacFonts(): Promise<string[]> {
	try {
		const output = await execFileText(
			"/usr/bin/osascript",
			["-l", "JavaScript", "-e", MAC_APPKIT_FONT_FAMILIES_SCRIPT],
			DEFAULT_MAX_BUFFER_BYTES,
			MAC_APPKIT_FONT_LIST_TIMEOUT_MS,
		);
		const parsed: unknown = JSON.parse(output);
		const families =
			Array.isArray(parsed) && parsed.every((item): item is string => typeof item === "string")
				? normalizeSystemFontFamilies(parsed)
				: [];
		if (families.length > 0) {
			return families;
		}
	} catch (error) {
		warnLog("system-fonts", "Failed to list installed fonts via AppKit", { error });
	}

	const output = await execFileText(
		"system_profiler",
		["SPFontsDataType", "-json"],
		MAC_PROFILER_MAX_BUFFER_BYTES,
		MAC_SYSTEM_FONT_LIST_TIMEOUT_MS,
	);
	const parsed = JSON.parse(output) as {
		SPFontsDataType?: Array<{
			typefaces?: Array<{ family?: string }>;
		}>;
	};
	return normalizeSystemFontFamilies(
		(parsed.SPFontsDataType ?? []).flatMap((font) =>
			(font.typefaces ?? []).map((typeface) => typeface.family),
		),
	);
}

async function listLinuxFonts(): Promise<string[]> {
	const output = await execFileText("fc-list", [":", "family"]);
	return normalizeSystemFontFamilies(parseFcListFamilies(output));
}

function windowsPowerShellPath(): string {
	const systemRoot = process.env.SystemRoot;
	return systemRoot
		? join(systemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
		: "powershell.exe";
}

async function listWindowsFonts(): Promise<string[]> {
	const script = [
		"[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)",
		"Add-Type -AssemblyName System.Drawing",
		"$fonts = New-Object System.Drawing.Text.InstalledFontCollection",
		"$fonts.Families | ForEach-Object { $_.Name }",
	].join("\n");
	const output = await execFileText(windowsPowerShellPath(), [
		"-NoProfile",
		"-NonInteractive",
		"-Command",
		script,
	]);
	return normalizeSystemFontFamilies(output.split(/\r?\n/));
}

function loadSystemFontFamilies(): Promise<string[]> {
	if (process.platform === "darwin") {
		return listMacFonts();
	}
	if (process.platform === "win32") {
		return listWindowsFonts();
	}
	return listLinuxFonts();
}

/** 列出当前系统可用的字体族名称（失败返回空数组并记录警告，不阻塞设置界面）。 */
export async function listSystemFontFamilies(): Promise<string[]> {
	if (cachedFonts !== undefined) {
		return cachedFonts;
	}
	if (fontsPromise !== undefined) {
		return fontsPromise;
	}
	fontsPromise = loadSystemFontFamilies()
		.catch((error: unknown) => {
			warnLog("system-fonts", "Failed to list system fonts", { error });
			return [];
		})
		.then((fonts) => {
			cachedFonts = fonts;
			return fonts;
		})
		.finally(() => {
			fontsPromise = undefined;
		});
	return fontsPromise;
}
