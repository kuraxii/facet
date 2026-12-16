/**
 * 渲染层获取本机可用字体族名的入口。
 *
 * Windows 桌面端优先尝试 Chromium 的 `queryLocalFonts()`（进程内直接枚举，避免 PowerShell 被
 * 策略拦截）；其余桌面平台走主进程 IPC `facet:system-fonts`。Web 客户端无权枚举系统字体时返回
 * 空数组，由界面使用预置字体候选与手动输入兜底。
 */
import { bridge } from "./bridge.ts";

interface LocalFontFace {
	readonly family?: string;
}

type WindowWithLocalFonts = Window & {
	queryLocalFonts?: () => Promise<readonly LocalFontFace[]>;
};

let cachedSystemFonts: readonly string[] | undefined;
let inFlightSystemFonts: Promise<readonly string[]> | undefined;

/** 枚举当前机器可用的字体族列表，并在渲染会话内缓存。 */
export function loadInstalledSystemFonts(): Promise<readonly string[]> {
	if (cachedSystemFonts !== undefined) {
		return Promise.resolve(cachedSystemFonts);
	}
	if (inFlightSystemFonts !== undefined) {
		return inFlightSystemFonts;
	}
	inFlightSystemFonts = fetchSystemFonts()
		.catch(() => [])
		.then((fonts) => {
			if (fonts.length > 0) {
				cachedSystemFonts = fonts;
			}
			return fonts;
		})
		.finally(() => {
			inFlightSystemFonts = undefined;
		});
	return inFlightSystemFonts;
}

async function fetchSystemFonts(): Promise<readonly string[]> {
	if (bridge.platform === "win32" && typeof window !== "undefined") {
		const queryLocalFonts = (window as WindowWithLocalFonts).queryLocalFonts;
		if (typeof queryLocalFonts === "function") {
			try {
				const fonts = await queryLocalFonts();
				const families = Array.from(
					new Set(fonts.map((font) => font.family?.trim() ?? "").filter((name) => name.length > 0)),
				).sort((a, b) => a.localeCompare(b));
				if (families.length > 0) {
					return families;
				}
			} catch {
				// 浏览器权限或策略拦截时回退到主进程 PowerShell 枚举
			}
		}
	}
	if (bridge.listSystemFonts === undefined) {
		return [];
	}
	return bridge.listSystemFonts();
}
