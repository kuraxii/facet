/**
 * 右栏内嵌浏览器的元素拾取脚本、CSS selector 生成与截图裁切计算。
 *
 * `computeCaptureCropRect` 与 `uniqueCssSelector` 为纯函数，供桌面主进程调用与 Vitest 单测复用；
 * `buildBrowserPickerScript` 把同一份 `uniqueCssSelector` 注入 guest 页面执行，保证行为一致。
 */

/** 元素在 CSS 像素坐标系中的外接矩形。 */
export interface CssRect {
	readonly x: number;
	readonly y: number;
	readonly width: number;
	readonly height: number;
}

/** `guest.capturePage(rect)` 所需的整数裁剪矩形。 */
export interface CaptureCropRect {
	readonly x: number;
	readonly y: number;
	readonly width: number;
	readonly height: number;
}

/** 注入脚本采集回来的原始页面元素快照（不含图片字节）。 */
export interface RawBrowserPick {
	readonly pageUrl: string;
	readonly pageTitle: string;
	readonly selector: string;
	readonly role?: string;
	readonly name?: string;
	readonly html?: string;
	readonly rect: CssRect;
	readonly devicePixelRatio: number;
	readonly viewport: { readonly width: number; readonly height: number };
}

/** 限制外层 HTML 采集上限，避免整颗子树经 IPC 传回。 */
const MAX_CAPTURE_HTML_CHARS = 4000;

/**
 * 按元素 CSS 矩形与设备像素比计算 `capturePage` 的裁切区域。
 *
 * 左上 `floor`、右下 `ceil`（不外扩半像素会漏边），再裁剪到当前视口内；目标完全滚出视口
 * 或面积为零时返回 `undefined`（由调用方降级为无截图，不强行裁一块错误区域）。
 */
export function computeCaptureCropRect(
	rect: CssRect,
	devicePixelRatio: number,
	viewport: { readonly width: number; readonly height: number },
): CaptureCropRect | undefined {
	if (rect.width <= 0 || rect.height <= 0 || viewport.width <= 0 || viewport.height <= 0) {
		return undefined;
	}
	const right = rect.x + rect.width;
	const bottom = rect.y + rect.height;
	if (right <= 0 || bottom <= 0 || rect.x >= viewport.width || rect.y >= viewport.height) {
		return undefined;
	}
	const scale = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
	const clampedLeft = Math.max(0, rect.x);
	const clampedTop = Math.max(0, rect.y);
	const clampedRight = Math.min(viewport.width, right);
	const clampedBottom = Math.min(viewport.height, bottom);
	const x = Math.floor(clampedLeft * scale);
	const y = Math.floor(clampedTop * scale);
	const scaledRight = Math.ceil(clampedRight * scale);
	const scaledBottom = Math.ceil(clampedBottom * scale);
	const width = scaledRight - x;
	const height = scaledBottom - y;
	if (width <= 0 || height <= 0) {
		return undefined;
	}
	return { x, y, width, height };
}

/**
 * 供注入目标页执行的 `uniqueCssSelector` 使用的最小 DOM 结构约定。
 *
 * 主进程 `tsconfig.node.json` 不引入 `DOM` 库；函数在运行时以源码字符串形式注入到
 * `<webview>` 页面与 jsdom 单测里执行，这里只声明实际访问的字段以免把浏览器全局类型
 * 泄漏进 Node 构建。
 */
export interface PickableRoot {
	querySelectorAll(selector: string): ArrayLike<unknown>;
	host?: PickableElement | null;
}

export interface PickableElement {
	id: string;
	tagName: string;
	parentElement: PickableElement | null;
	children: ArrayLike<PickableElement>;
	ownerDocument: PickableRoot;
	getRootNode(): PickableRoot;
}

/**
 * 为目标 DOM 元素生成稳定的唯一 CSS 选择器；穿透 Shadow DOM 时用 `" >>> "` 连接。
 *
 * 优先级：先尝试 `#id` 是否在所属根节点内唯一，否则沿父节点向上拼 `tag:nth-of-type(n)`
 * 并在每一步检查 `querySelectorAll(candidate).length === 1`，尽早停在最短唯一路径。
 */
export function uniqueCssSelector(target: PickableElement): string {
	const hostGlobal = globalThis as {
		CSS?: { escape?: (ident: string) => string };
		ShadowRoot?: abstract new (...args: unknown[]) => PickableRoot;
	};
	const escapeIdent = (ident: string): string => {
		const escapeFn = hostGlobal.CSS?.escape;
		if (typeof escapeFn === "function") {
			return escapeFn(ident);
		}
		return ident.replace(/([^\w-])/g, "\\$1");
	};

	const segmentInRoot = (el: PickableElement, root: PickableRoot): string => {
		const parts: string[] = [];
		let current: PickableElement | null = el;
		while (current !== null) {
			if (current.id.length > 0) {
				const idSelector = `#${escapeIdent(current.id)}`;
				if (root.querySelectorAll(idSelector).length === 1) {
					parts.unshift(idSelector);
					return parts.join(" > ");
				}
			}
			const tag = current.tagName.toLowerCase();
			let step = tag;
			const parent: PickableElement | null = current.parentElement;
			if (parent !== null) {
				const siblings = Array.from(parent.children).filter((child) => child.tagName === current?.tagName);
				if (siblings.length > 1) {
					const index = siblings.indexOf(current) + 1;
					step = `${tag}:nth-of-type(${index})`;
				}
			}
			parts.unshift(step);
			const candidate = parts.join(" > ");
			if (root.querySelectorAll(candidate).length === 1) {
				return candidate;
			}
			current = current.parentElement;
		}
		return parts.join(" > ");
	};

	const segments: string[] = [];
	let currentEl: PickableElement | null = target;
	while (currentEl !== null) {
		const rootNode: PickableRoot = currentEl.getRootNode();
		const isShadow: boolean =
			hostGlobal.ShadowRoot !== undefined && rootNode instanceof hostGlobal.ShadowRoot;
		const queryRoot = isShadow ? rootNode : currentEl.ownerDocument;
		segments.unshift(segmentInRoot(currentEl, queryRoot));
		currentEl = isShadow ? (rootNode.host ?? null) : null;
	}
	return segments.join(" >>> ");
}

/** 撤销尚未完成的拾取状态与高亮遮罩。 */
export const STOP_BROWSER_PICKER_SCRIPT = `(() => {
	const api = window.__facetPickerCancel;
	if (typeof api === "function") api();
})();`;

/** 构造注入 guest `<webview>` 的拾取脚本；点击返回元素信息，按 Esc 或外部取消返回 null。 */
export function buildBrowserPickerScript(): string {
	return `(() => new Promise((resolve) => {
		if (typeof window.__facetPickerCancel === "function") {
			window.__facetPickerCancel();
		}
		const uniqueCssSelector = ${uniqueCssSelector.toString()};
		const overlay = document.createElement("div");
		overlay.style.cssText = [
			"position:fixed",
			"pointer-events:none",
			"z-index:2147483647",
			"border:2px solid #2f81f7",
			"background:rgba(47,129,247,0.14)",
			"border-radius:3px",
			"display:none",
		].join(";");
		(document.body || document.documentElement).appendChild(overlay);

		let currentTarget = null;
		const deepElementFromPoint = (x, y) => {
			let el = document.elementFromPoint(x, y);
			while (el && el.shadowRoot) {
				const inner = el.shadowRoot.elementFromPoint(x, y);
				if (!inner || inner === el) break;
				el = inner;
			}
			return el;
		};

		const cleanup = () => {
			window.removeEventListener("mousemove", onMove, true);
			window.removeEventListener("click", onClick, true);
			window.removeEventListener("keydown", onKey, true);
			overlay.remove();
			if (window.__facetPickerCancel === cancel) {
				delete window.__facetPickerCancel;
			}
		};

		const cancel = () => {
			cleanup();
			resolve(null);
		};
		window.__facetPickerCancel = cancel;

		const onMove = (event) => {
			const hit = deepElementFromPoint(event.clientX, event.clientY);
			currentTarget = hit;
			if (!hit) {
				overlay.style.display = "none";
				return;
			}
			const r = hit.getBoundingClientRect();
			overlay.style.display = "block";
			overlay.style.left = r.left + "px";
			overlay.style.top = r.top + "px";
			overlay.style.width = r.width + "px";
			overlay.style.height = r.height + "px";
		};

		const inferRole = (el) => {
			const explicit = el.getAttribute("role");
			if (explicit) return explicit;
			const tag = el.tagName.toLowerCase();
			if (tag === "button") return "button";
			if (tag === "a" && el.hasAttribute("href")) return "link";
			if (tag === "select") return "combobox";
			if (tag === "textarea") return "textbox";
			if (tag === "input") return el.getAttribute("type") || "textbox";
			return undefined;
		};

		const inferName = (el) => {
			const label = el.getAttribute("aria-label") || el.getAttribute("alt") || el.getAttribute("title") || el.getAttribute("placeholder");
			if (label && label.trim()) return label.trim().slice(0, 80);
			const text = (el.textContent || "").replace(/\\s+/g, " ").trim();
			return text ? text.slice(0, 80) : undefined;
		};

		const onClick = (event) => {
			event.preventDefault();
			event.stopPropagation();
			const hit = currentTarget || deepElementFromPoint(event.clientX, event.clientY);
			cleanup();
			if (!hit) {
				resolve(null);
				return;
			}
			const rect = hit.getBoundingClientRect();
			const role = inferRole(hit);
			const name = inferName(hit);
			const html = (hit.outerHTML || "").slice(0, ${MAX_CAPTURE_HTML_CHARS});
			requestAnimationFrame(() => requestAnimationFrame(() => {
				resolve({
					pageUrl: location.href,
					pageTitle: document.title || "",
					selector: uniqueCssSelector(hit),
					...(role ? { role } : {}),
					...(name ? { name } : {}),
					...(html ? { html } : {}),
					rect: { x: rect.left, y: rect.top, width: rect.width, height: rect.height },
					devicePixelRatio: window.devicePixelRatio || 1,
					viewport: { width: window.innerWidth, height: window.innerHeight },
				});
			}));
		};

		const onKey = (event) => {
			if (event.key === "Escape") {
				event.preventDefault();
				event.stopPropagation();
				cancel();
			}
		};

		window.addEventListener("mousemove", onMove, true);
		window.addEventListener("click", onClick, true);
		window.addEventListener("keydown", onKey, true);
	}))();`;
}
