/**
 * 工具调用的轻量展开卡片（命令类 `Shell` / `Codemode`、写入 `Write`、编辑 `Edit`、提问 `Ask`）。
 *
 * 替代悬停浮窗与无信息量的成功回执，在贴右边缘的限高滚动区中直接展示完整内容或 diff，
 * 并附带右上角浮动复制按钮。
 */
import { Check, Copy } from "@facet/ui-primitives/icons";
import { useEffect, useState } from "react";
import { IconButton } from "../common/IconButton.tsx";
import { ScrollArea } from "../common/scroll-area.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import { lineClass, patchBodyLines } from "./diff-lines.ts";
import type { AskCardData } from "./tool-text.ts";

/** 复制成功后的图标高亮时长，毫秒。 */
const COPY_RESET_MS = 1600;

/** 卡片右上角浮动复制按钮。 */
function CardCopyButton({ text }: { text: string }) {
	const { t } = useI18n();
	const [copied, setCopied] = useState(false);

	useEffect(() => {
		if (!copied) {
			return;
		}
		const timer = setTimeout(() => setCopied(false), COPY_RESET_MS);
		return () => clearTimeout(timer);
	}, [copied]);

	return (
		<IconButton
			size="xs"
			className={copied ? "tr-card-copy is-done" : "tr-card-copy"}
			aria-label={copied ? t("transcript.copied") : t("transcript.copy")}
			onClick={() => {
				void navigator.clipboard?.writeText(text).then(
					() => setCopied(true),
					() => setCopied(false),
				);
			}}
		>
			{copied ? <Check size={ICON_SIZE.md} /> : <Copy size={ICON_SIZE.md} />}
		</IconButton>
	);
}

/** 命令类与写入类工具卡片的参数。 */
export interface CommandToolCardProps {
	/** 完整未截断的命令、脚本或写入正文 */
	command: string;
	/** 是否为 Shell 命令（`bash` / `exec`），为真时在命令前渲染 `$` 提示符 */
	isShell: boolean;
	/** 是否使用更高滚动限高（如 `write` 写入的文件正文） */
	isTall?: boolean;
	/** 工具原始输出文本；为空时不渲染输出区 */
	output: string;
}

/** 命令类 / 写入类工具的展开卡片：顶部为可复制正文区，底部按需在限高滚动区内显示输出。 */
export function CommandToolCard({ command, isShell, isTall = false, output }: CommandToolCardProps) {
	return (
		<div className="tr-card-wrap">
			<div className="tr-card">
				{command.length === 0 ? null : (
					<div className="tr-card-cmd">
						<ScrollArea
							className={isTall ? "tr-card-cmd-scroll is-tall" : "tr-card-cmd-scroll"}
							gutter={false}
						>
							<div className="tr-card-cmd-inner">
								{isShell ? (
									<span className="tr-card-prompt" aria-hidden="true">
										$
									</span>
								) : null}
								<pre className="tr-card-cmd-text">{command}</pre>
							</div>
						</ScrollArea>
						<CardCopyButton text={command} />
					</div>
				)}
				{output.length === 0 ? null : (
					<div className="tr-out tr-card-out">
						<ScrollArea className="tr-card-out-scroll" gutter={false}>
							<pre>{output}</pre>
						</ScrollArea>
					</div>
				)}
			</div>
		</div>
	);
}

/** 编辑类工具（`edit` / `multiedit`）diff 卡片的参数。 */
export interface EditToolCardProps {
	/** unified patch 或由编辑参数拼接的增删补丁文本 */
	patch: string;
	/** 失败时的错误信息；成功态传空串以隐藏无意义回执 */
	output: string;
}

/** 编辑类工具的展开卡片：以红绿行高亮渲染改动补丁，失败时在下方保留错误输出。 */
export function EditToolCard({ patch, output }: EditToolCardProps) {
	const lines = patchBodyLines(patch);
	return (
		<div className="tr-card-wrap">
			<div className="tr-card">
				<div className="tr-card-cmd">
					<ScrollArea className="tr-card-cmd-scroll is-tall" gutter={false}>
						<pre className="tr-card-diff">
							{lines.map((line) => (
								<span key={line.key} className={`tr-card-diff-line ${lineClass(line.line)}`}>
									{line.sign.length > 0 ? <span className="tr-card-diff-sign">{line.sign}</span> : null}
									{line.text}
									{"\n"}
								</span>
							))}
						</pre>
					</ScrollArea>
					<CardCopyButton text={patch} />
				</div>
				{output.length === 0 ? null : (
					<div className="tr-out tr-card-out">
						<ScrollArea className="tr-card-out-scroll" gutter={false}>
							<pre>{output}</pre>
						</ScrollArea>
					</div>
				)}
			</div>
		</div>
	);
}

/** 提问类工具（`ask_user_question`）问答卡片的参数。 */
export interface AskToolCardProps {
	/** 从工具 `details` 与 `input` 提取的结构化问答数据 */
	data: AskCardData;
}

/** 提问类工具的展开卡片：直接按问答结构展示题目与用户选择，去掉面向模型的英文信封。 */
export function AskToolCard({ data }: AskToolCardProps) {
	return (
		<div className="tr-card-wrap">
			<div className="tr-card">
				<ScrollArea className="tr-card-cmd-scroll is-tall" gutter={false}>
					<div className="tr-card-qa">
						{data.items.map((item) => (
							<div key={`${item.header ?? ""}:${item.question}`} className="tr-card-qa-item">
								<div className="tr-card-qa-q">{item.question}</div>
								<div className="tr-card-qa-a">{item.answer}</div>
								{item.notes === undefined ? null : <div className="tr-card-qa-note">{item.notes}</div>}
							</div>
						))}
						{data.globalNote === undefined ? null : (
							<div className="tr-card-qa-item">
								<div className="tr-card-qa-note">{data.globalNote}</div>
							</div>
						)}
					</div>
				</ScrollArea>
			</div>
		</div>
	);
}
