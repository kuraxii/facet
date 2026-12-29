// @vitest-environment node
// 这份用例直接读仓库里的 CSS 文件，要有真实的文件系统与 `file:` URL。
/**
 * 配色层与主题目录的测试。
 *
 * 覆盖设置规范化与解析、主题 CSS 的变量完整性、生成物同步和编辑器主题颜色提取。
 */
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { createI18n, translate } from "@facet/i18n";
import {
	APP_THEME_IDS,
	APP_THEME_META,
	DEFAULT_SETTINGS,
	normalizeAppearanceSettings,
	resolveAppearance,
} from "@facet/protocol";
import { describe, expect, it } from "vitest";
import { editorThemeDescriptor, extractSyntaxColors } from "./theme/editor-themes.ts";
import { APP_THEME_OPTIONS, appThemeLabel, appThemesForBase, defaultThemeForBase } from "./theme.ts";

describe("外观设置规范化与解析", () => {
	it("缺失字段与列表外取值回落缺省值", () => {
		const normalized = normalizeAppearanceSettings({
			theme: "midnight",
			lightTheme: "orca-github-dark-default",
			darkTheme: "orca-github-light-default",
			lightEditorTheme: "unknown",
			darkEditorTheme: "orca-github-dark-default",
			editorFontSize: 99,
		});
		expect(normalized.theme).toBe(DEFAULT_SETTINGS.appearance.theme);
		expect(normalized.lightTheme).toBe("builtin-light");
		expect(normalized.darkTheme).toBe("builtin-dark");
		expect(normalized.lightEditorTheme).toBe("same");
		expect(normalized.darkEditorTheme).toBe("orca-github-dark-default");
		expect(normalized.editorFontSize).toBe(20);
	});

	it("没有外观对象时返回完整默认外观", () => {
		expect(normalizeAppearanceSettings(undefined)).toEqual(DEFAULT_SETTINGS.appearance);
	});

	it("system 按系统深浅取对应槽位，显式模式忽略系统偏好", () => {
		const settings = normalizeAppearanceSettings({
			theme: "system",
			lightTheme: "orca-github-light-default",
			darkTheme: "orca-github-dark-default",
		});
		const light = resolveAppearance(settings, true);
		expect(light.appThemeId).toBe("orca-github-light-default");
		expect(light.base).toBe("light");
		expect(light.canvas).toBe(APP_THEME_META["orca-github-light-default"].canvas);
		const dark = resolveAppearance(settings, false);
		expect(dark.appThemeId).toBe("orca-github-dark-default");
		expect(dark.base).toBe("dark");

		const explicit = resolveAppearance({ ...settings, theme: "light" }, false);
		expect(explicit.base).toBe("light");
		expect(explicit.appThemeId).toBe("orca-github-light-default");
	});

	it("编辑器主题 same 跟随应用主题，显式选择允许与应用主题明暗不同", () => {
		const settings = normalizeAppearanceSettings({
			theme: "light",
			lightTheme: "orca-github-light-default",
			lightEditorTheme: "same",
			darkEditorTheme: "orca-vs-code-dark",
		});
		const same = resolveAppearance(settings, false);
		expect(same.editorThemeId).toBe("orca-github-light-default");
		expect(same.editorBase).toBe("light");

		const darkEditor = resolveAppearance({ ...settings, theme: "dark" }, true);
		expect(darkEditor.editorThemeId).toBe("orca-vs-code-dark");
		expect(darkEditor.editorBase).toBe("dark");
	});

	it("槽位里出现基底不匹配的主题时回落内置主题", () => {
		const settings = normalizeAppearanceSettings({
			theme: "light",
			lightTheme: "orca-github-dark-default",
			darkTheme: "orca-github-light-default",
		});
		expect(settings.lightTheme).toBe("builtin-light");
		expect(settings.darkTheme).toBe("builtin-dark");
	});
});

describe("主题清单", () => {
	const t = translate(createI18n("zh-CN"));

	it("展示清单覆盖 protocol 里的全部主题", () => {
		expect(APP_THEME_OPTIONS.map((option) => option.id)).toEqual([...APP_THEME_IDS]);
		expect(APP_THEME_OPTIONS.every((option) => option.canvas.startsWith("#"))).toBe(true);
	});

	it("按基底筛选时只留下对应主题，缺省值属于该基底", () => {
		expect(appThemesForBase("light").every((option) => option.base === "light")).toBe(true);
		expect(appThemesForBase("dark").every((option) => option.base === "dark")).toBe(true);
		expect(APP_THEME_META[defaultThemeForBase("light")].base).toBe("light");
		expect(APP_THEME_META[defaultThemeForBase("dark")].base).toBe("dark");
	});

	it("内置主题走界面文案，导入主题保留自身名称", () => {
		expect(appThemeLabel("builtin-light", t)).toBe("Default Light");
		expect(appThemeLabel("builtin-claude", t)).toBe("Claude");
		expect(appThemeLabel("orca-github-dark-default", t)).toBe("GitHub Dark Default");
	});
});

describe("编辑器主题", () => {
	it("Orca 主题带原始 Shiki 主题与提取出的语法色", () => {
		const descriptor = editorThemeDescriptor("orca-github-dark-default");
		expect(descriptor.shikiName).toBe("facet-orca-github-dark-default");
		expect(descriptor.rawShikiTheme?.type).toBe("dark");
		expect(descriptor.rawShikiTheme?.colors["editor.background"]).toBe("#0d1117");
		expect(descriptor.syntax?.keyword).toBeDefined();
		expect(descriptor.syntax?.comment).toBeDefined();
	});

	it("内置主题映射 shiki 自带主题，没有自定义语法色", () => {
		const descriptor = editorThemeDescriptor("builtin-light");
		expect(descriptor.shikiName).toBe("github-light");
		expect(descriptor.rawShikiTheme).toBeUndefined();
		expect(descriptor.syntax).toBeUndefined();
	});

	it("从 tokenColors 的 scope 列表中提取六个语法角色", () => {
		const syntax = extractSyntaxColors([
			{ scope: ["comment", "punctuation.definition.comment"], settings: { foreground: "#111111" } },
			{ scope: ["keyword", "storage"], settings: { foreground: "#222222" } },
			{ scope: "string", settings: { foreground: "#333333" } },
			{ scope: "constant", settings: { foreground: "#444444" } },
			{ scope: "entity.name.function", settings: { foreground: "#555555" } },
			{ scope: "entity.name.tag", settings: { foreground: "#666666" } },
		]);
		expect(syntax).toEqual({
			keyword: "#222222",
			string: "#333333",
			number: "#444444",
			comment: "#111111",
			function: "#555555",
			type: "#666666",
		});
	});
});

describe("theme.css", () => {
	const css = readFileSync(new URL("./styles/theme.css", import.meta.url), "utf8");

	function declarations(selector: string): Map<string, string> {
		const start = css.indexOf(`${selector} {`);
		expect(start, `缺少 ${selector}`).toBeGreaterThanOrEqual(0);
		const open = css.indexOf("{", start);
		const close = css.indexOf("\n}", open);
		const body = css.slice(open + 1, close);
		const result = new Map<string, string>();
		for (const line of body.split("\n")) {
			const match = /^\s*(--[a-z0-9-]+|color-scheme):\s*(.+);$/.exec(line);
			if (match?.[1] !== undefined && match[2] !== undefined) {
				result.set(match[1], match[2]);
			}
		}
		return result;
	}

	function variableNames(selector: string): string[] {
		return [...declarations(selector).keys()].filter((name) => name.startsWith("--")).sort();
	}

	it("根节点保留默认深色变量，两个明暗基底都有 color-scheme", () => {
		const root = declarations(":root");
		expect(root.size).toBeGreaterThan(30);
		expect(root.get("color-scheme")).toBe("dark");
		expect(declarations(':root[data-theme-base="light"]').get("color-scheme")).toBe("light");
		expect(declarations(':root[data-theme-base="dark"]').get("color-scheme")).toBe("dark");
	});

	it("每套主题都有样式块，和基底块合起来与默认变量集一致", () => {
		const reference = variableNames(":root");
		for (const theme of APP_THEME_IDS) {
			const base = APP_THEME_META[theme].base;
			const selector = `:root[data-theme="${theme}"]`;
			const combined = new Set([
				...variableNames(`:root[data-theme-base="${base}"]`),
				...variableNames(selector),
			]);
			expect([...combined].sort(), theme).toEqual(reference);
		}
	});

	it("每个色彩变量在全仓都有人读，没有死配置", () => {
		const externalReaders = sourceFiles().map((file) => readFileSync(file, "utf8"));
		for (const name of variableNames(":root")) {
			const externalPattern = new RegExp(`${name}(?![\\w-])`);
			// 中间层透明叠加阶梯（--ui-alpha-*）在 theme.css 内部被语义变量通过 var() 引用
			const internalPattern = new RegExp(`var\\(${name}(?![\\w-])`);
			expect(
				externalReaders.some((source) => externalPattern.test(source)) || internalPattern.test(css),
				`${name} 在全仓没有任何引用`,
			).toBe(true);
		}
	});

	it("生成脚本输出与仓库文件一致", () => {
		const script = join(import.meta.dirname, "..", "..", "..", "scripts", "gen-themes.mjs");
		const result = spawnSync(process.execPath, [script, "--check"], { encoding: "utf8" });
		expect(result.status, result.stderr).toBe(0);
	});
});

/** 仓库根：`packages/ui/src/theme.test.ts` 往上四层。 */
const REPO_ROOT = join(import.meta.dirname, "..", "..", "..");

/** 全仓的样式与脚本文件，`theme.css` 自己没有算进来。 */
function sourceFiles(): string[] {
	const found: string[] = [];
	const walk = (directory: string): void => {
		for (const entry of readdirSync(directory, { withFileTypes: true })) {
			if (entry.name === "node_modules" || entry.name === "dist" || entry.name === "out") {
				continue;
			}
			const full = join(directory, entry.name);
			if (entry.isDirectory()) {
				walk(full);
				continue;
			}
			if (!/\.(?:css|ts|tsx)$/.test(entry.name)) {
				continue;
			}
			const path = relative(REPO_ROOT, full).split(sep).join("/");
			if (path !== "packages/ui/src/styles/theme.css") {
				found.push(full);
			}
		}
	};
	for (const root of ["packages", "apps"]) {
		walk(join(REPO_ROOT, root));
	}
	return found;
}
