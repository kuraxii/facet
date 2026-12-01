/**
 * CodeMirror 6 胶囊装饰器。
 *
 * 把文首已落定的 `/命令` 与由 `mentionsField` 精确锚定的内联引用渲染为原子胶囊
 * （`.composer-command` / `.composer-mention`），同时通过 `atomicRanges` 保证光标整块跳过、
 * 退格整块删除、输入法不切进胶囊；底层文档字符串始终保持人类可读纯文本。
 */
import {
	type EditorState,
	type Extension,
	RangeSetBuilder,
	StateEffect,
	StateField,
} from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, WidgetType } from "@codemirror/view";
import type { ContextRef } from "@facet/protocol";
import { displayMetaForRef, indexRefsById } from "../mention-refs.ts";
import { mentionsField } from "./composer-mentions.ts";
import { findCommandDecorations } from "./composer-triggers.ts";

/** 装饰器依赖的动态命令集合、结构化引用与工作区路径集。 */
export interface ComposerDecorationConfig {
	readonly knownCommands: ReadonlySet<string>;
	readonly refs?: readonly ContextRef[];
	readonly workspaceFiles?: ReadonlySet<string>;
}

/** 外部命令、引用清单或工作区文件变化时派发的更新信号。 */
export const setDecorationConfig = StateEffect.define<ComposerDecorationConfig>();

class InlineMentionWidget extends WidgetType {
	readonly refId: string;
	readonly label: string;
	readonly titleText: string;
	readonly filePath: string | undefined;
	readonly openable: boolean;

	constructor(
		refId: string,
		label: string,
		titleText: string,
		filePath: string | undefined,
		openable: boolean,
	) {
		super();
		this.refId = refId;
		this.label = label;
		this.titleText = titleText;
		this.filePath = filePath;
		this.openable = openable;
	}

	override eq(other: InlineMentionWidget): boolean {
		return (
			this.refId === other.refId &&
			this.label === other.label &&
			this.titleText === other.titleText &&
			this.filePath === other.filePath &&
			this.openable === other.openable
		);
	}

	override toDOM(): HTMLElement {
		const span = document.createElement("span");
		span.className = "composer-mention";
		span.title = this.titleText;
		span.dataset.refId = this.refId;
		if (this.filePath !== undefined) {
			span.dataset.filePath = this.filePath;
		}
		if (!this.openable) {
			span.dataset.openable = "0";
		}
		span.textContent = `@${this.label}`;
		return span;
	}

	override ignoreEvent(event: Event): boolean {
		// 点击由外层容器统一委托给 onOpenMentionFile，避免浏览器把点击吞成选区跳转
		return event.type !== "click";
	}
}

class SlashCommandWidget extends WidgetType {
	readonly commandName: string;

	constructor(commandName: string) {
		super();
		this.commandName = commandName;
	}

	override eq(other: SlashCommandWidget): boolean {
		return this.commandName === other.commandName;
	}

	override toDOM(): HTMLElement {
		const span = document.createElement("span");
		span.className = "composer-command";
		span.dataset.command = this.commandName;
		span.textContent = `/${this.commandName}`;
		return span;
	}
}

interface PendingDecoration {
	readonly from: number;
	readonly to: number;
	readonly widget: WidgetType;
}

function buildDecorations(state: EditorState, config: ComposerDecorationConfig): DecorationSet {
	const docText = state.doc.toString();
	const items: PendingDecoration[] = [];

	const commands = findCommandDecorations(docText, config.knownCommands);
	for (const cmd of commands) {
		items.push({ from: cmd.from, to: cmd.to, widget: new SlashCommandWidget(cmd.name) });
	}
	const commandEnd = commands[0]?.to ?? 0;

	const mentions = state.field(mentionsField, false) ?? [];
	if (mentions.length > 0 && config.refs !== undefined && config.refs.length > 0) {
		const refById = indexRefsById(config.refs);
		for (const mention of mentions) {
			if (mention.start < commandEnd || mention.end > docText.length || mention.start >= mention.end) {
				continue;
			}
			const ref = refById.get(mention.refId);
			if (ref === undefined) {
				continue;
			}
			const meta = displayMetaForRef(ref, config.workspaceFiles);
			const filePath = ref.kind === "file" || ref.kind === "file-comment" ? ref.path : undefined;
			items.push({
				from: mention.start,
				to: mention.end,
				widget: new InlineMentionWidget(
					mention.refId,
					meta.label,
					meta.title,
					filePath,
					meta.openablePath !== undefined,
				),
			});
		}
	}

	items.sort((left, right) => left.from - right.from || left.to - right.to);
	const builder = new RangeSetBuilder<Decoration>();
	let cursor = 0;
	for (const item of items) {
		if (item.from < cursor) {
			continue;
		}
		builder.add(item.from, item.to, Decoration.replace({ widget: item.widget }));
		cursor = item.to;
	}
	return builder.finish();
}

interface DecorationFieldState {
	readonly config: ComposerDecorationConfig;
	readonly set: DecorationSet;
}

const decorationStateField = StateField.define<DecorationFieldState>({
	create(state) {
		const config: ComposerDecorationConfig = { knownCommands: new Set() };
		return { config, set: buildDecorations(state, config) };
	},
	update(value, tr) {
		let nextConfig = value.config;
		let configChanged = false;
		for (const effect of tr.effects) {
			if (effect.is(setDecorationConfig)) {
				nextConfig = effect.value;
				configChanged = true;
			}
		}
		const mentionsChanged =
			tr.state.field(mentionsField, false) !== tr.startState.field(mentionsField, false);
		if (!tr.docChanged && !configChanged && !mentionsChanged) {
			return value;
		}
		return {
			config: nextConfig,
			set: buildDecorations(tr.state, nextConfig),
		};
	},
	provide: (field) => [
		EditorView.decorations.from(field, (value) => value.set),
		EditorView.atomicRanges.of((view) => view.state.field(field).set),
	],
});

/** 生成挂到 CM6 EditorState 上的胶囊装饰扩展（需挂在 `composerMentionsExtension` 之后）。 */
export function composerDecorationsExtension(initialConfig: ComposerDecorationConfig): Extension {
	return decorationStateField.init((state) => ({
		config: initialConfig,
		set: buildDecorations(state, initialConfig),
	}));
}
