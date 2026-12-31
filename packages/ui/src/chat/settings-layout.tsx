/**
 * 设置页的分组卡片与表单控件原语。
 *
 * 参考 Orca 设置面板的分层与行分割设计：组标题与右侧动作置于卡片外部上方，卡片内各行
 * 之间用 1px 细线分隔；并补充分段控件以承载少量互斥选项。
 */
import type { ReactNode } from "react";
import { Button } from "../common/Button.tsx";
import { Segmented } from "../common/Segmented.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";

export interface SettingsGroupProps {
	/** 锚点标识，用于定位滚动与高亮 */
	id?: string;
	/** 组标题，省略时只有卡片 */
	label?: ReactNode;
	/** 标题行右侧操作（例如添加主机或提供商） */
	action?: ReactNode;
	/** 组内的行 */
	children: ReactNode;
}

export function SettingsGroup({ id, label, action, children }: SettingsGroupProps): React.JSX.Element {
	return (
		<section id={id} className="set-group">
			{label === undefined && action === undefined ? null : (
				<div className="set-group-head">
					{label === undefined ? <span /> : <h3 className="set-group-title">{label}</h3>}
					{action === undefined ? null : <div className="set-group-action">{action}</div>}
				</div>
			)}
			<div className="set-card">{children}</div>
		</section>
	);
}

export interface SettingsRowProps {
	/** 锚点标识 */
	id?: string;
	/** 附加类名（仅用于局部交互态，不覆盖行几何） */
	className?: string;
	/** 行首图标等前置装饰 */
	leading?: ReactNode;
	/** 行标题 */
	title: string;
	/** 标题右侧紧跟的轻量操作（例如单项恢复默认） */
	titleAction?: ReactNode;
	/** 标题下方的说明文字 */
	description?: ReactNode;
	/** 右侧控件 */
	children?: ReactNode;
	/** 控件换行放到标题下面，适合色块、长列表这类需要整行宽度的控件 */
	isStacked?: boolean;
}

export function SettingsRow({
	id,
	className,
	leading,
	title,
	titleAction,
	description,
	children,
	isStacked = false,
}: SettingsRowProps): React.JSX.Element {
	const classes = ["set-item", isStacked ? "is-stacked" : undefined, className]
		.filter((item): item is string => item !== undefined && item.length > 0)
		.join(" ");
	return (
		<div id={id} className={classes}>
			<div className="set-item-text">
				<span className="set-item-title-row">
					{leading === undefined ? null : <span className="set-item-leading">{leading}</span>}
					<span className="set-item-title">{title}</span>
					{titleAction === undefined ? null : titleAction}
				</span>
				{description === undefined ? null : <span className="set-item-description">{description}</span>}
			</div>
			{children === undefined ? null : <div className="set-item-control">{children}</div>}
		</div>
	);
}

export interface SegmentedOption<T extends string> {
	readonly value: T;
	readonly label: string;
}

export interface SettingsSegmentedControlProps<T extends string> {
	value: T;
	options: readonly SegmentedOption<T>[];
	onChange: (value: T) => void;
	ariaLabel: string;
	disabled?: boolean;
}

/** 分段切换控件：用于 2～4 项高频互斥设置，委托 `Segmented` 原语实现方向键 roving focus。 */
export function SettingsSegmentedControl<T extends string>({
	value,
	options,
	onChange,
	ariaLabel,
	disabled = false,
}: SettingsSegmentedControlProps<T>): React.JSX.Element {
	return (
		<Segmented
			value={value}
			options={options}
			onChange={onChange}
			ariaLabel={ariaLabel}
			disabled={disabled}
			className="set-seg"
			itemClassName="set-seg-btn"
			activeItemClassName="is-active"
		/>
	);
}

/** 一段读取、保存或连接的状态提示，可选带重试按钮。 */
export interface StatusNoteProps {
	/** 要显示的那句话，只写事实内容 */
	message: string;
	/** 语义档位，缺省 `error` */
	tone?: "error" | "info";
	/** 重试；省略时不显示按钮 */
	onRetry?: () => void;
}

export function StatusNote({ message, tone = "error", onRetry }: StatusNoteProps): React.JSX.Element {
	const { t } = useI18n();
	return (
		<div className={tone === "error" ? "set-note is-error" : "set-note"}>
			<span>{message}</span>
			{onRetry === undefined ? null : (
				<Button variant="ghost" size="xs" className="set-note-action" onClick={onRetry}>
					{t("common.retry")}
				</Button>
			)}
		</div>
	);
}
