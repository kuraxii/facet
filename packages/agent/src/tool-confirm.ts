/**
 * 破坏性工具调用前的确认扩展。
 *
 * 带 `destructiveHint` 注解（且未标记只读）的工具在执行前必须经界面确认；没有可用界面时
 * 直接拦截，避免在无人确认的情况下执行删除或覆盖操作。
 */
import type {
	ExtensionAPI,
	ExtensionContext,
	ToolAnnotations,
	ToolCallEventResult,
} from "@earendil-works/pi-coding-agent";

/** 确认提示里展示的入参预览长度上限。 */
const MAX_PREVIEW_CHARS = 300;

/** 该工具注解是否要求在调用前确认。 */
export function needsDestructiveConfirmation(annotations: ToolAnnotations | undefined): boolean {
	return annotations?.destructiveHint === true && annotations.readOnlyHint !== true;
}

/** 把调用入参压成一行预览，过长时截断。 */
function previewInput(input: Record<string, unknown>): string {
	let text: string;
	try {
		text = JSON.stringify(input) ?? "";
	} catch {
		return "";
	}
	if (text.length === 0 || text === "{}") {
		return "";
	}
	const clipped = text.length > MAX_PREVIEW_CHARS ? `${text.slice(0, MAX_PREVIEW_CHARS)}…` : text;
	return `\n${clipped}`;
}

/** 在工具执行前按注解确认破坏性操作的内置扩展。 */
export function facetToolConfirm(pi: ExtensionAPI): void {
	pi.on("tool_call", async (event, ctx): Promise<ToolCallEventResult | undefined> => {
		const tool = pi.getAllTools().find((item) => item.name === event.toolName);
		if (!needsDestructiveConfirmation(tool?.annotations)) {
			return;
		}
		if (!hasConfirmUi(ctx)) {
			return {
				block: true,
				reason: `Tool "${event.toolName}" may change or delete data and cannot be confirmed without UI.`,
			};
		}
		const confirmed = await ctx.ui.confirm(
			`Run ${event.toolName}?`,
			`${event.toolName} may change or delete data.${previewInput(event.input)}`,
		);
		if (!confirmed) {
			return { block: true, reason: `User declined to run ${event.toolName}.` };
		}
		return;
	});
}

function hasConfirmUi(ctx: ExtensionContext): boolean {
	return ctx.hasUI && typeof ctx.ui?.confirm === "function";
}
