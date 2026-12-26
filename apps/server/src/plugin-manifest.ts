/**
 * 宿主插件清单解析、安全路径校验与页面 HTML 资源内联。
 *
 * 这里只处理纯解析与只读文件组装，不管理插件进程状态或注册表写入。
 */
import { readFile, stat } from "node:fs/promises";
import { dirname, isAbsolute, normalize, relative, resolve } from "node:path";
import {
	isValidPluginId,
	isValidPluginPageId,
	type PluginPageContribution,
	type PluginPageMode,
} from "@facet/protocol";

/** 插件清单文件名。 */
export const PLUGIN_MANIFEST_FILENAME = "facet-plugin.json";

/** 内联 HTML + CSS + JS 后的默认总大小上限（2 MiB）。 */
export const DEFAULT_PLUGIN_HTML_MAX_BYTES = 2 * 1024 * 1024;

/** 校验并解析后的插件清单。 */
export interface ParsedPluginManifest {
	/** 插件唯一标识 */
	id: string;
	/** 插件展示名称 */
	name: string;
	/** 插件版本号 */
	version: string;
	/** 插件简介 */
	description: string;
	/** 图标名（缺省使用默认插件图标） */
	icon?: string;
	/** 可选的 Node ESM 后端入口相对路径 */
	entry?: string;
	/** README 相对路径，缺省 `README.md` */
	readme: string;
	/** 声明的权限标识列表 */
	permissions: string[];
	/** 声明的 UI 页面贡献 */
	pages: PluginPageContribution[];
}

/** 解析清单的结果。 */
export type ParseManifestResult = { ok: true; manifest: ParsedPluginManifest } | { ok: false; error: string };

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asNonEmptyString(value: unknown): string | undefined {
	if (typeof value !== "string") {
		return undefined;
	}
	const trimmed = value.trim();
	return trimmed.length > 0 ? trimmed : undefined;
}

/** 判断相对路径是否安全（不含盘符、绝对前缀或上级逃逸）。 */
function isSafeRelativeAssetPath(input: string): boolean {
	const trimmed = input.trim();
	if (trimmed.length === 0 || isAbsolute(trimmed) || /^[a-zA-Z]:[\\/]/.test(trimmed)) {
		return false;
	}
	if (trimmed.startsWith("/") || trimmed.startsWith("\\")) {
		return false;
	}
	const normalized = normalize(trimmed).replaceAll("\\", "/");
	return normalized !== ".." && !normalized.startsWith("../") && !normalized.includes("/../");
}

/**
 * 将插件目录内的相对路径解析为绝对路径，拒绝任何越界逃逸。
 */
export function resolveSafePluginPath(rootDir: string, relativePath: string): string {
	if (!isSafeRelativeAssetPath(relativePath)) {
		throw new Error(`Unsafe plugin path: ${relativePath}`);
	}
	const resolvedRoot = resolve(rootDir);
	const resolvedTarget = resolve(resolvedRoot, relativePath);
	const rel = relative(resolvedRoot, resolvedTarget);
	if (rel.startsWith("..") || isAbsolute(rel)) {
		throw new Error(`Plugin path escapes root directory: ${relativePath}`);
	}
	return resolvedTarget;
}

/**
 * 校验原始 JSON 对象是否符合 `facet-plugin.json` 清单契约。
 */
export function parsePluginManifest(raw: unknown): ParseManifestResult {
	if (!isRecord(raw)) {
		return { ok: false, error: "Manifest must be a JSON object" };
	}
	const id = asNonEmptyString(raw.id);
	if (id === undefined || !isValidPluginId(id)) {
		return { ok: false, error: "Manifest field 'id' is missing or invalid" };
	}
	const name = asNonEmptyString(raw.name);
	if (name === undefined) {
		return { ok: false, error: "Manifest field 'name' must be a non-empty string" };
	}
	const version = asNonEmptyString(raw.version);
	if (version === undefined) {
		return { ok: false, error: "Manifest field 'version' must be a non-empty string" };
	}
	const description = typeof raw.description === "string" ? raw.description.trim() : "";
	const icon = asNonEmptyString(raw.icon);

	let entry: string | undefined;
	if (raw.entry !== undefined) {
		const rawEntry = asNonEmptyString(raw.entry);
		if (rawEntry === undefined || !isSafeRelativeAssetPath(rawEntry)) {
			return { ok: false, error: "Manifest field 'entry' must be a safe relative path" };
		}
		entry = rawEntry;
	}

	let readme = "README.md";
	if (raw.readme !== undefined) {
		const rawReadme = asNonEmptyString(raw.readme);
		if (rawReadme === undefined || !isSafeRelativeAssetPath(rawReadme)) {
			return { ok: false, error: "Manifest field 'readme' must be a safe relative path" };
		}
		readme = rawReadme;
	}

	const permissions: string[] = [];
	if (raw.permissions !== undefined) {
		if (!Array.isArray(raw.permissions) || !raw.permissions.every((item) => typeof item === "string")) {
			return { ok: false, error: "Manifest field 'permissions' must be a string array" };
		}
		for (const perm of raw.permissions) {
			const trimmed = perm.trim();
			if (trimmed.length > 0 && !permissions.includes(trimmed)) {
				permissions.push(trimmed);
			}
		}
	}

	const pages: PluginPageContribution[] = [];
	if (raw.ui !== undefined) {
		if (!isRecord(raw.ui)) {
			return { ok: false, error: "Manifest field 'ui' must be an object" };
		}
		if (raw.ui.pages !== undefined) {
			if (!Array.isArray(raw.ui.pages)) {
				return { ok: false, error: "Manifest field 'ui.pages' must be an array" };
			}
			const seenPageIds = new Set<string>();
			for (const page of raw.ui.pages) {
				if (!isRecord(page)) {
					return { ok: false, error: "Each item in 'ui.pages' must be an object" };
				}
				const pageId = asNonEmptyString(page.id);
				if (pageId === undefined || !isValidPluginPageId(pageId)) {
					return { ok: false, error: "Invalid page 'id' in 'ui.pages'" };
				}
				if (seenPageIds.has(pageId)) {
					return { ok: false, error: `Duplicate page id: ${pageId}` };
				}
				seenPageIds.add(pageId);
				const title = asNonEmptyString(page.title);
				if (title === undefined) {
					return { ok: false, error: `Page '${pageId}' must have a non-empty 'title'` };
				}
				let mode: PluginPageMode | undefined;
				if (page.mode !== undefined) {
					if (page.mode !== "webview" && page.mode !== "declarative") {
						return { ok: false, error: `Page '${pageId}' has an invalid 'mode'` };
					}
					mode = page.mode;
				}
				const viewRpc = asNonEmptyString(page.viewRpc);
				let pageEntry = "";
				if (mode === "declarative") {
					if (page.entry !== undefined) {
						const rawPageEntry = asNonEmptyString(page.entry);
						if (rawPageEntry === undefined || !isSafeRelativeAssetPath(rawPageEntry)) {
							return { ok: false, error: `Page '${pageId}' has an invalid 'entry' path` };
						}
						pageEntry = rawPageEntry;
					}
				} else {
					const rawPageEntry = asNonEmptyString(page.entry);
					if (rawPageEntry === undefined || !isSafeRelativeAssetPath(rawPageEntry)) {
						return { ok: false, error: `Page '${pageId}' has an invalid 'entry' path` };
					}
					pageEntry = rawPageEntry;
				}
				const pageIcon = asNonEmptyString(page.icon);
				const sidebarDefault = page.sidebarDefault === true;
				pages.push({
					id: pageId,
					title,
					...(pageIcon === undefined ? {} : { icon: pageIcon }),
					...(mode === undefined ? {} : { mode }),
					...(viewRpc === undefined ? {} : { viewRpc }),
					entry: pageEntry,
					...(sidebarDefault ? { sidebarDefault: true } : {}),
				});
			}
		}
	}

	return {
		ok: true,
		manifest: {
			id,
			name,
			version,
			description,
			...(icon === undefined ? {} : { icon }),
			...(entry === undefined ? {} : { entry }),
			readme,
			permissions,
			pages,
		},
	};
}

/** 忽略外链、数据 URI 与协议相对链接，仅内联插件目录内的相对静态资源。 */
function isLocalRelativeAssetRef(ref: string): boolean {
	const trimmed = ref.trim();
	if (trimmed.length === 0) {
		return false;
	}
	if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(trimmed)) {
		return false;
	}
	return true;
}

/** 将 HTML 中的相对属性解析为相对插件根目录的路径，并拒绝越界。 */
function resolveAssetFromHtml(pluginDir: string, htmlDir: string, ref: string): string {
	const cleanRef = ref.split("?")[0]?.split("#")[0] ?? ref;
	const resolvedRoot = resolve(pluginDir);
	const resolvedAsset = resolve(htmlDir, cleanRef);
	const rel = relative(resolvedRoot, resolvedAsset);
	if (rel.startsWith("..") || isAbsolute(rel)) {
		throw new Error(`Plugin asset escapes plugin root: ${ref}`);
	}
	return resolvedAsset;
}

async function replaceAsync(
	input: string,
	pattern: RegExp,
	replacer: (match: string, ...args: string[]) => Promise<string>,
): Promise<string> {
	const matches: Array<{ start: number; end: number; replacement: string }> = [];
	for (const match of input.matchAll(pattern)) {
		const index = match.index ?? 0;
		const replacement = await replacer(match[0], ...match.slice(1).map((v) => v ?? ""));
		matches.push({ start: index, end: index + match[0].length, replacement });
	}
	if (matches.length === 0) {
		return input;
	}
	let cursor = 0;
	let out = "";
	for (const item of matches) {
		out += input.slice(cursor, item.start);
		out += item.replacement;
		cursor = item.end;
	}
	out += input.slice(cursor);
	return out;
}

function assertHtmlBudget(html: string, maxBytes: number): void {
	if (Buffer.byteLength(html, "utf8") > maxBytes) {
		throw new Error(`Plugin page exceeds size limit (${maxBytes} bytes)`);
	}
}

/** 防止内联脚本内容里出现字面量 `</script>` 提前闭合标签。 */
function escapeInlineScript(code: string): string {
	return code.replace(/<\/script/gi, "<\\/script");
}

/** 防止内联样式内容里出现字面量 `</style>` 提前闭合标签。 */
function escapeInlineStyle(css: string): string {
	return css.replace(/<\/style/gi, "<\\/style");
}

/**
 * 读取插件页面 HTML 并安全内联相对路径的样式表与脚本，方便通过 `srcDoc` 跨传输渲染。
 */
export async function inlinePluginPageHtml(
	pluginDir: string,
	entryRelPath: string,
	maxBytes: number = DEFAULT_PLUGIN_HTML_MAX_BYTES,
): Promise<string> {
	const entryPath = resolveSafePluginPath(pluginDir, entryRelPath);
	const info = await stat(entryPath).catch(() => undefined);
	if (info === undefined || !info.isFile()) {
		throw new Error(`Plugin page entry not found: ${entryRelPath}`);
	}
	if (info.size > maxBytes) {
		throw new Error(`Plugin page exceeds size limit (${maxBytes} bytes)`);
	}
	let html = await readFile(entryPath, "utf8");
	const htmlDir = dirname(entryPath);

	// 内联 `<link ... rel="stylesheet" ... href="...">`（不区分属性顺序）
	html = await replaceAsync(html, /<link\b([^>]*?)>/gi, async (fullMatch, attrs) => {
		if (!/\brel\s*=\s*["']?stylesheet["']?/i.test(attrs)) {
			return fullMatch;
		}
		const hrefMatch = /\bhref\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i.exec(attrs);
		const href = hrefMatch?.[1] ?? hrefMatch?.[2] ?? hrefMatch?.[3];
		if (href === undefined || !isLocalRelativeAssetRef(href)) {
			return fullMatch;
		}
		const assetPath = resolveAssetFromHtml(pluginDir, htmlDir, href);
		const css = await readFile(assetPath, "utf8");
		return `<style data-plugin-asset="${href}">\n${escapeInlineStyle(css)}\n</style>`;
	});
	assertHtmlBudget(html, maxBytes);

	// 内联 `<script ... src="..."></script>`，保留 `type="module"` 等其他属性
	html = await replaceAsync(
		html,
		/<script\b([^>]*?)\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))([^>]*)>\s*<\/script>/gi,
		async (fullMatch, beforeSrc, dQuote, sQuote, bare, afterSrc) => {
			const src = dQuote || sQuote || bare;
			if (!isLocalRelativeAssetRef(src)) {
				return fullMatch;
			}
			const assetPath = resolveAssetFromHtml(pluginDir, htmlDir, src);
			const js = await readFile(assetPath, "utf8");
			const mergedAttrs = `${beforeSrc} ${afterSrc}`.replace(/\s+/g, " ").trim();
			const attrPart = mergedAttrs.length > 0 ? ` ${mergedAttrs}` : "";
			return `<script${attrPart} data-plugin-asset="${src}">\n${escapeInlineScript(js)}\n</script>`;
		},
	);
	assertHtmlBudget(html, maxBytes);
	return html;
}
