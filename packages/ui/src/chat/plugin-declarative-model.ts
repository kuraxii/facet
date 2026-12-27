/**
 * 声明式原生插件页的纯逻辑工具。
 *
 * 包含 SVG 安全 data URL 转换、模型选项构造（与 `AutomationEditor` 同格式）以及 RPC 返回值
 * 反馈提取；不依赖 React 与 DOM，供组件与单测共用。
 */
import { isSafeExternalUrl, type ModelInfo, type PluginViewModelRef } from "@facet/protocol";
import type { SelectOption } from "../common/select.tsx";

/** 从模型引用构造 `Select` 的稳定字符串键。 */
export function modelKeyFromRef(ref: PluginViewModelRef | null | undefined): string {
	if (ref === null || ref === undefined) return "";
	return `${ref.provider}/${ref.id}`;
}

/** 将 `Select` 字符串键还原为模型引用或 `null`。 */
export function modelRefFromKey(key: string): PluginViewModelRef | null {
	const trimmed = key.trim();
	if (trimmed.length === 0) return null;
	const slash = trimmed.indexOf("/");
	if (slash <= 0 || slash >= trimmed.length - 1) return null;
	return { provider: trimmed.slice(0, slash), id: trimmed.slice(slash + 1) };
}

/**
 * 构造模型下拉候选项，格式对齐 `AutomationEditor`：`${name} (${provider})`。
 * 已保存模型若不在当前可用清单中，仍追加保留以免下拉错位。
 */
export function buildDeclarativeModelOptions(
	models: readonly ModelInfo[],
	currentValue: PluginViewModelRef | null | undefined,
	defaultLabel: string,
): SelectOption[] {
	const options: SelectOption[] = [
		{ value: "", label: defaultLabel },
		...models.map((model) => ({
			value: `${model.provider}/${model.id}`,
			label: `${model.name || model.id} (${model.provider})`,
		})),
	];
	const currentKey = modelKeyFromRef(currentValue);
	if (currentKey.length > 0 && !options.some((item) => item.value === currentKey)) {
		options.push({
			value: currentKey,
			label: `${currentValue?.id ?? currentKey} (${currentValue?.provider ?? ""})`,
		});
	}
	return options;
}

/**
 * 校验并把 SVG 字符串转为安全的 `data:image/svg+xml` URL，供 `<img src>` 展示。
 * 拒绝任何含脚本、外部对象、`javascript:` 或内联事件处理器的内容，绝不使用 `dangerouslySetInnerHTML`。
 */
export function toSafeSvgImageSrc(svg: string): string | undefined {
	const trimmed = svg.trim();
	if (!/^<svg\b/i.test(trimmed) || !/<\/svg>\s*$/i.test(trimmed)) {
		return undefined;
	}
	if (
		/<script\b/i.test(trimmed) ||
		/<foreignobject\b/i.test(trimmed) ||
		/javascript\s*:/i.test(trimmed) ||
		/\bon[a-z]+\s*=/i.test(trimmed)
	) {
		return undefined;
	}
	return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(trimmed)}`;
}

/** 从插件 RPC 返回值中提取的可选宿主反馈。 */
export interface RpcActionFeedback {
	/** 若包含 `{ toast: { message, tone? } }` 则弹出宿主轻提示 */
	toast?: {
		message: string;
		tone?: "info" | "ok" | "warn" | "err";
	};
	/** 若包含 `{ openSessionFile: "..." }` 则切换主栏打开该会话 */
	openSessionFile?: string;
	/** 若包含安全的 HTTP(S) `{ openUrl: "..." }` 则在浏览器打开 */
	openUrl?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 解析插件 RPC 返回值里可选的轻提示、打开会话与打开外链指令。 */
export function extractRpcActionFeedback(result: unknown): RpcActionFeedback {
	if (!isRecord(result)) return {};
	const feedback: RpcActionFeedback = {};
	if (isRecord(result.toast) && typeof result.toast.message === "string") {
		const message = result.toast.message.trim();
		if (message.length > 0) {
			const tone =
				result.toast.tone === "info" ||
				result.toast.tone === "ok" ||
				result.toast.tone === "warn" ||
				result.toast.tone === "err"
					? result.toast.tone
					: undefined;
			feedback.toast = { message, ...(tone === undefined ? {} : { tone }) };
		}
	}
	if (typeof result.openSessionFile === "string" && result.openSessionFile.trim().length > 0) {
		feedback.openSessionFile = result.openSessionFile.trim();
	}
	if (typeof result.openUrl === "string" && isSafeExternalUrl(result.openUrl)) {
		feedback.openUrl = result.openUrl.trim();
	}
	return feedback;
}
