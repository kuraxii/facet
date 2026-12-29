/**
 * Markdown 正文渲染。
 *
 * 采用 Antigravity 同款分块架构：纯函数将整篇原文线性切分为顶层块（`splitMarkdownBlocks`），
 * 每个块由独立的 `React.memo` 组件通过 `react-markdown` 渲染。流式输出时只有末尾正在增长的
 * 块重新解析，前面的稳定段落、代码块与表格完全命中 memo；不含数学符号的块按需裁剪
 * `remark-math` / `rehype-katex`，避免无效 AST 遍历。
 */
import "katex/dist/katex.min.css";
import { type ComponentPropsWithoutRef, memo, type ReactNode, useMemo } from "react";
import ReactMarkdown, { type Components, type Options as ReactMarkdownOptions } from "react-markdown";
import rehypeKatex from "rehype-katex";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import { CodeCard } from "./CodeBlockStatic.tsx";
import { shouldShowCodeBlock } from "./code-block-state.ts";
import { resolveCodeLang } from "./code-lang.ts";
import { MermaidBlock } from "./MermaidBlock.tsx";
import { blockMayContainMath, closeStreamingMarkdown, splitMarkdownBlocks } from "./markdown-blocks.ts";
import { MarkdownImage, MarkdownImagesProvider } from "./markdown-image.tsx";
import { markdownImages } from "./markdown-images.ts";

/** 不含公式时的插件表（引用稳定，避免触发子组件重算）。 */
const REMARK_PLUGINS_PLAIN: NonNullable<ReactMarkdownOptions["remarkPlugins"]> = [remarkGfm];
const REHYPE_PLUGINS_PLAIN: NonNullable<ReactMarkdownOptions["rehypePlugins"]> = [];

/** 含公式时的插件表。 */
const REMARK_PLUGINS_MATH: NonNullable<ReactMarkdownOptions["remarkPlugins"]> = [remarkGfm, remarkMath];
const REHYPE_PLUGINS_MATH: NonNullable<ReactMarkdownOptions["rehypePlugins"]> = [
	[rehypeKatex, { throwOnError: false, strict: false }],
];

const LANGUAGE_CLASS_RE = /language-([^\s]+)/;

/** 正文渲染参数。 */
export interface MarkdownProps {
	/** Markdown 原文 */
	text: string;
	/** 是否仍在流式写入,决定进行中外观 */
	isStreaming: boolean;
	/** 一段正文在列表里的序号,用于让代码块的 DOM id 保持唯一 */
	indexKey?: number | string;
}

function extractText(children: ReactNode): string {
	if (typeof children === "string") {
		return children;
	}
	if (Array.isArray(children)) {
		return children.map((child) => (typeof child === "string" ? child : "")).join("");
	}
	return "";
}

function createComponents(isStreaming: boolean): Components {
	return {
		pre({ children }) {
			return <>{children}</>;
		},
		code({ className, children, node, ...rest }: ComponentPropsWithoutRef<"code"> & { node?: unknown }) {
			const match = LANGUAGE_CLASS_RE.exec(className ?? "");
			const language = match?.[1] ?? "";
			const rawCode = extractText(children);
			const pos = (node as { position?: { start?: { line?: number }; end?: { line?: number } } } | undefined)
				?.position;
			const isMultilineNode =
				pos?.start?.line !== undefined && pos?.end?.line !== undefined && pos.end.line > pos.start.line;
			const isBlock = language.length > 0 || rawCode.includes("\n") || isMultilineNode;
			if (!isBlock) {
				return (
					<code className={className} {...rest}>
						{children}
					</code>
				);
			}
			if (language === "mermaid") {
				return <MermaidBlock node={{ code: rawCode, raw: rawCode, loading: isStreaming }} />;
			}
			if (!shouldShowCodeBlock({ loading: isStreaming, code: rawCode })) {
				return null;
			}
			return <CodeCard code={rawCode} language={language === "diff" ? "diff" : resolveCodeLang(language)} />;
		},
		img({ src, alt, title }) {
			return <MarkdownImage node={{ src, alt, title }} />;
		},
		table({ children }) {
			return (
				<div className="md-table-wrap scroll-x">
					<table>{children}</table>
				</div>
			);
		},
		a({ children, ...rest }) {
			return (
				<a {...rest} target="_blank" rel="noopener noreferrer">
					{children}
				</a>
			);
		},
	};
}

const STATIC_COMPONENTS = createComponents(false);
const STREAMING_COMPONENTS = createComponents(true);

const MarkdownBlockView = memo(function MarkdownBlockView({
	text,
	isStreamingTail,
}: {
	readonly text: string;
	readonly isStreamingTail: boolean;
}): ReactNode {
	const renderedText = isStreamingTail ? closeStreamingMarkdown(text) : text;
	const hasMath = blockMayContainMath(renderedText);
	return (
		<div className="md-block">
			<ReactMarkdown
				remarkPlugins={hasMath ? REMARK_PLUGINS_MATH : REMARK_PLUGINS_PLAIN}
				rehypePlugins={hasMath ? REHYPE_PLUGINS_MATH : REHYPE_PLUGINS_PLAIN}
				components={isStreamingTail ? STREAMING_COMPONENTS : STATIC_COMPONENTS}
			>
				{renderedText}
			</ReactMarkdown>
		</div>
	);
});

/**
 * Markdown 正文。
 *
 * 外层按原文记忆，内层按顶层块记忆：流式期间只有最后一块重新解析与渲染。
 */
export const Markdown = memo(function Markdown({ text, isStreaming, indexKey }: MarkdownProps) {
	const blocks = useMemo(() => splitMarkdownBlocks(text), [text]);
	// 正文里的图片地址先收一遍：预览要能在这段正文的几张图之间翻
	const images = useMemo(() => markdownImages(text), [text]);
	const lastIndex = blocks.length - 1;

	return (
		<div className="md" data-md-index={indexKey}>
			<MarkdownImagesProvider items={images}>
				{blocks.map((block, index) => (
					<MarkdownBlockView
						key={block.startLine}
						text={block.text}
						isStreamingTail={isStreaming && index === lastIndex}
					/>
				))}
			</MarkdownImagesProvider>
		</div>
	);
});
