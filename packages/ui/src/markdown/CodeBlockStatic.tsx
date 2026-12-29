/**
 * 代码块渲染。
 *
 * 自绘卡片：shiki 经 Web Worker 分词、按行输出，首帧命中 LRU 缓存时直接上色，
 * 未命中时先以纯文本立即上屏再渐进回填，长行折行不横向滚动。
 * 标题栏常态隐身，悬浮或聚焦时才出现复制按钮。
 */

import { Check, Copy } from "@facet/ui-primitives/icons";
import { type ReactNode, useEffect, useState } from "react";
import { IconButton } from "../common/IconButton.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import { shouldShowCodeBlock } from "./code-block-state.ts";
import { resolveCodeLang } from "./code-lang.ts";
import { useCodeTheme } from "./code-theme.tsx";
import { getCachedHighlight, type HighlightLine, requestHighlight } from "./highlighter.ts";

/** 代码块节点形状（兼容直接传入或由解析器构造）。 */
export interface CodeBlockNodeLike {
	readonly code?: string | undefined;
	readonly raw?: string | undefined;
	readonly language?: string | undefined;
	readonly diff?: boolean | undefined;
	readonly loading?: boolean | undefined;
}

/** 外部调用参数。 */
export interface CodeBlockStaticProps {
	/** 解析出来的代码块节点 */
	node: CodeBlockNodeLike;
	/** 是否仍在流式写入 */
	stream?: boolean;
}

/** 去掉结尾那一个换行:围栏里的代码以换行收尾,拆行后会多出一个空行。 */
function trimTrailingNewline(code: string): string {
	return code.endsWith("\n") ? code.slice(0, -1) : code;
}

/** 纯文本按行拆开,高亮就绪前与分词失败时使用。 */
function plainLines(code: string): readonly HighlightLine[] {
	return trimTrailingNewline(code)
		.split("\n")
		.map((line) => ({ tokens: [{ text: line, color: undefined }] }));
}

/** 行首的增删标记,diff 围栏按行上红绿。 */
function lineMark(line: HighlightLine): string {
	const first = line.tokens[0]?.text ?? "";
	if (first.startsWith("+")) {
		return "is-add";
	}
	if (first.startsWith("-")) {
		return "is-del";
	}
	return "";
}

/** 行内片段。键用累计字符偏移,流式追加时不会因为下标移动而重建整行。 */
function tokenSpans(line: HighlightLine): ReactNode[] {
	const spans: ReactNode[] = [];
	let offset = 0;
	for (const token of line.tokens) {
		spans.push(
			<span key={`at-${offset}`} style={token.color === undefined ? undefined : { color: token.color }}>
				{token.text}
			</span>,
		);
		offset += token.text.length;
	}
	return spans;
}

/** 一行代码。 */
function CodeLine({ line }: { line: HighlightLine }) {
	const mark = lineMark(line);
	return (
		<span className={`code-card-line${mark.length > 0 ? ` ${mark}` : ""}`}>
			{tokenSpans(line)}
			{"\n"}
		</span>
	);
}

/** 复制按钮。 */
function CopyButton({ code }: { code: string }) {
	const { t } = useI18n();
	const [copied, setCopied] = useState(false);
	useEffect(() => {
		if (!copied) {
			return;
		}
		const timer = setTimeout(() => setCopied(false), 1600);
		return () => clearTimeout(timer);
	}, [copied]);
	return (
		<IconButton
			size="xs"
			className="code-copy"
			aria-label={copied ? t("markdown.copied") : t("markdown.copyCode")}
			onClick={() => {
				void navigator.clipboard?.writeText(code).then(
					() => setCopied(true),
					() => setCopied(false),
				);
			}}
		>
			{copied ? <Check size={ICON_SIZE.md} /> : <Copy size={ICON_SIZE.md} />}
		</IconButton>
	);
}

/** 代码行。键用行内容与位置组合,内容变化时自然重建这一行。 */
function lineRows(lines: readonly HighlightLine[]): ReactNode[] {
	const rows: ReactNode[] = [];
	let offset = 0;
	for (const line of lines) {
		const text = line.tokens.map((token) => token.text).join("");
		rows.push(<CodeLine key={`line-${offset}`} line={line} />);
		offset += text.length + 1;
	}
	return rows;
}

/** 代码块卡片。 */
export function CodeCard({ code, language }: { code: string; language: string }): ReactNode {
	const codeTheme = useCodeTheme();
	const source = trimTrailingNewline(code);
	const [lines, setLines] = useState<readonly HighlightLine[] | undefined>(() =>
		getCachedHighlight(source, language, codeTheme.editorThemeId),
	);

	useEffect(() => {
		const cached = getCachedHighlight(source, language, codeTheme.editorThemeId);
		if (cached !== undefined) {
			setLines(cached);
			return;
		}
		setLines(undefined);
		return requestHighlight({
			code: source,
			language,
			editorThemeId: codeTheme.editorThemeId,
			onUpdate: (next) => setLines(next),
		});
	}, [source, language, codeTheme.editorThemeId]);

	const body = lines ?? plainLines(code);
	return (
		<div className="code-card">
			<div className="code-card-head">
				<span className="code-lang">{language}</span>
				<CopyButton code={code} />
			</div>
			<pre className="code-card-body">{lineRows(body)}</pre>
		</div>
	);
}

/**
 * 代码块入口。围栏未写完且无正文时不出卡片,diff 围栏固定用 diff 语法。
 */
export function CodeBlockStatic({ node }: CodeBlockStaticProps): ReactNode {
	const isDiff = node.diff === true;
	const code = (isDiff ? node.raw : node.code) ?? "";
	if (!shouldShowCodeBlock({ loading: node.loading, code })) {
		return null;
	}
	return <CodeCard code={code} language={isDiff ? "diff" : resolveCodeLang(node.language)} />;
}
