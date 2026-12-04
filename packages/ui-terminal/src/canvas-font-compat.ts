/**
 * WebGL 终端画布字体兼容性与预加载辅助。
 *
 * `@xterm/addon-webgl` 的纹理图集缓存（`CharAtlas._drawToCache`）在绘制非斜体字形时按
 * `` `${italic} ${weight} ${fontSize * dpr}px ${fontFamily}` `` 拼接 `ctx.font`，会生成以空格
 * 开头的字符串（例如 `" 400 34.375px ..."`）。Chromium 148+ / Electron 45 的 Canvas 2D
 * `ctx.font` 解析器会拒绝带前导空白的字体串并静默退回默认的 `"10px sans-serif"`，导致高分屏或
 * 缩放场景下字号与字体家族全部失效（单元格按 2.75x 放大而字形停留在 10px）。
 *
 * 这里在写入前统一去掉前导空白，并在需要时显式触发等宽字重预加载，避免首次量测或粗体绘制
 * 停留在回退字体上。
 */

/** 随包分发的 `Maple Mono NF` 只有 400 / 600 两档，加粗显式对齐 600 避免合成粗体拉宽叠字。 */
export const TERMINAL_FONT_WEIGHT = 400;
export const TERMINAL_FONT_WEIGHT_BOLD = 600;

/** 抽象 `document.fonts` 子集接口，便于脱离浏览器环境单测。 */
export interface FontLoaderLike {
	/** 检查指定 CSS 字体串当前是否已全部就绪 */
	check?(font: string, text?: string): boolean;
	/** 触发指定 CSS 字体串的字体加载 */
	load(font: string, text?: string): Promise<unknown>;
}

const patchedSetters = new WeakSet<(this: unknown, value: string) => void>();

/** 生成常规与粗体两档 CSS 字体描述符。 */
function buildTerminalFontSpecs(fontFamily: string, fontSize: number): string[] {
	if (fontFamily.trim().length === 0 || !Number.isFinite(fontSize) || fontSize <= 0) {
		return [];
	}
	return [
		`${TERMINAL_FONT_WEIGHT} ${fontSize}px ${fontFamily}`,
		`${TERMINAL_FONT_WEIGHT_BOLD} ${fontSize}px ${fontFamily}`,
	];
}

/** 判断终端常规与粗体字重是否都已在 `fontSet` 中加载完成。 */
export function areTerminalFontsLoaded(
	fontSet: Pick<FontLoaderLike, "check"> | undefined,
	fontFamily: string,
	fontSize: number,
): boolean {
	if (typeof fontSet?.check !== "function") {
		return false;
	}
	const specs = buildTerminalFontSpecs(fontFamily, fontSize);
	if (specs.length === 0) {
		return true;
	}
	try {
		return specs.every((spec) => fontSet.check?.(spec) === true);
	} catch {
		return false;
	}
}

/** 去掉 Canvas 2D `font` 赋值前导空白，避免新版本 Chromium 拒绝解析整条字体串。 */
export function normalizeCanvasFontValue(value: string): string {
	return value.trimStart();
}

/**
 * 为指定画布上下文原型包装 `font` setter（幂等）。
 *
 * 仅在存在可写 setter 且未包装过时安装，返回本次是否新安装了包装。
 */
export function patchCanvasFontDescriptor(prototype: object): boolean {
	const descriptor = Object.getOwnPropertyDescriptor(prototype, "font");
	if (
		descriptor === undefined ||
		!descriptor.configurable ||
		typeof descriptor.get !== "function" ||
		typeof descriptor.set !== "function"
	) {
		return false;
	}
	const originalSet = descriptor.set as (this: unknown, value: string) => void;
	if (patchedSetters.has(originalSet)) {
		return false;
	}
	const originalGet = descriptor.get as (this: unknown) => string;
	const wrappedSet = function (this: unknown, value: string): void {
		originalSet.call(this, typeof value === "string" ? normalizeCanvasFontValue(value) : value);
	};
	patchedSetters.add(wrappedSet);
	Object.defineProperty(prototype, "font", {
		configurable: true,
		enumerable: descriptor.enumerable ?? false,
		get() {
			return originalGet.call(this);
		},
		set: wrappedSet,
	});
	return true;
}

/**
 * 在浏览器 / Electron 渲染进程中启用画布 `font` 前导空白兼容。
 */
export function ensureCanvasFontLeadingSpaceCompat(): void {
	const host = globalThis as {
		CanvasRenderingContext2D?: { prototype?: object };
		OffscreenCanvasRenderingContext2D?: { prototype?: object };
	};
	if (host.CanvasRenderingContext2D?.prototype !== undefined) {
		patchCanvasFontDescriptor(host.CanvasRenderingContext2D.prototype);
	}
	if (host.OffscreenCanvasRenderingContext2D?.prototype !== undefined) {
		patchCanvasFontDescriptor(host.OffscreenCanvasRenderingContext2D.prototype);
	}
}

/**
 * 主动触发终端主字体的常规与粗体字重加载，避免 `OffscreenCanvas` 量测与隐藏图集画布
 * 在首次绘制时卡在未下载的 `@font-face` 上而长期使用回退字体度量。
 */
export function preloadTerminalFonts(
	fontSet: FontLoaderLike | undefined,
	fontFamily: string,
	fontSize: number,
): Promise<void> | undefined {
	if (fontSet === undefined) {
		return undefined;
	}
	const specs = buildTerminalFontSpecs(fontFamily, fontSize);
	if (specs.length === 0) {
		return undefined;
	}
	return Promise.allSettled(specs.map((spec) => fontSet.load(spec))).then(() => undefined);
}
