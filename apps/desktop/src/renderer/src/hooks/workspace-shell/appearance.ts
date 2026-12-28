/**
 * 外观设置写到根节点。
 *
 * 界面主题通过根节点的 `data-theme` / `data-theme-base` 选中生成好的样式块；编辑器主题另外
 * 把语法色与显式选择的编辑器表面写到根节点，代码块与代码编辑器跟着同一组变量取色。
 *
 * 切换主题时挂 `data-theme-switching` 冻结四档过渡时长，避免无过渡画布与带过渡控件不同步
 * 造成的闪烁撕裂；强制提交样式后于下一帧摘掉。
 */
import type { FacetSettings } from "@facet/protocol";
import {
	buildMonoFontFamily,
	editorSurfaceColors,
	editorSyntaxColors,
	resolveAppearance,
	SYNTAX_ROLES,
} from "@facet/ui";

/** 主题切换解锁过渡的 rAF 句柄；连续快速切换时取消上一帧回调。 */
let themeSwitchRaf: number | undefined;

/** 系统是否偏浅色。 */
export function prefersLight(): boolean {
	return window.matchMedia("(prefers-color-scheme: light)").matches;
}

/** 取消尚未执行的主题解锁回调。 */
function cancelPendingUnlock(): void {
	if (themeSwitchRaf !== undefined && typeof window.cancelAnimationFrame === "function") {
		window.cancelAnimationFrame(themeSwitchRaf);
		themeSwitchRaf = undefined;
	}
}

/** 将解析后的外观属性与 CSS 变量写入根节点并通知编辑器/终端重取。 */
function writeAppearance(
	root: HTMLElement,
	appearance: FacetSettings["appearance"],
	resolved: ReturnType<typeof resolveAppearance>,
): void {
	root.dataset.theme = resolved.appThemeId;
	root.dataset.themeBase = resolved.base;
	root.dataset.editorThemeBase = resolved.editorBase;
	if (appearance.reduceMotion) {
		root.dataset.reduceMotion = "true";
	} else {
		delete root.dataset.reduceMotion;
	}
	// 界面字体与正文字号固定；整体大小由窗口缩放控制。
	// 空串表示用样式表里的缺省栈：这里把内联值去掉，`:root` 的默认值就生效；
	// 编辑器与终端的字体在样式表里默认跟着代码字体走
	const applyFont = (name: string, value: string): void => {
		const trimmed = value.trim();
		if (trimmed.length > 0) {
			root.style.setProperty(name, buildMonoFontFamily(trimmed));
			return;
		}
		root.style.removeProperty(name);
	};
	applyFont("--font-mono", appearance.codeFont);
	applyFont("--font-editor", appearance.editorFont);
	applyFont("--font-terminal", appearance.terminalFont);
	root.style.setProperty("--editor-size", `${appearance.editorFontSize}px`);
	root.style.setProperty("--terminal-size", `${appearance.terminalFontSize}px`);

	if (resolved.editorThemeId === resolved.appThemeId) {
		root.style.removeProperty("--editor-surface");
		root.style.removeProperty("--editor-fg");
		root.style.removeProperty("--code-block-bg");
		root.style.removeProperty("--code-block-fg");
	} else {
		const surface = editorSurfaceColors(resolved.editorThemeId);
		root.style.setProperty("--editor-surface", surface.background);
		root.style.setProperty("--editor-fg", surface.foreground);
		root.style.setProperty("--code-block-bg", surface.background);
		root.style.setProperty("--code-block-fg", surface.foreground);
	}
	const syntax = editorSyntaxColors(resolved.editorThemeId);
	for (const role of SYNTAX_ROLES) {
		const value = syntax?.[role];
		if (value === undefined) {
			root.style.removeProperty(`--syntax-${role}`);
		} else {
			root.style.setProperty(`--syntax-${role}`, value);
		}
	}

	// 编辑器与终端读的是计算后的变量值，换外观时要显式告诉它们重新取
	window.dispatchEvent(new Event("facet:appearance-changed"));
}

export function applyAppearance(appearance: FacetSettings["appearance"]): void {
	const root = document.documentElement;
	const resolved = resolveAppearance(appearance, prefersLight());
	const hasPreviousTheme = root.dataset.theme !== undefined;
	const themeChanged =
		hasPreviousTheme &&
		(root.dataset.theme !== resolved.appThemeId ||
			root.dataset.themeBase !== resolved.base ||
			root.dataset.editorThemeBase !== resolved.editorBase);

	if (!themeChanged) {
		writeAppearance(root, appearance, resolved);
		return;
	}

	cancelPendingUnlock();
	// 在 0ms 过渡时长下提交新主题样式，下一帧再恢复过渡时长
	root.dataset.themeSwitching = "true";
	writeAppearance(root, appearance, resolved);
	void root.offsetHeight;
	if (typeof window.requestAnimationFrame === "function") {
		themeSwitchRaf = window.requestAnimationFrame(() => {
			themeSwitchRaf = undefined;
			delete root.dataset.themeSwitching;
		});
	} else {
		delete root.dataset.themeSwitching;
	}
}
