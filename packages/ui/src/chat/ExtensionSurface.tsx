/** 扩展通过 `setStatus` / `setWidget` 注入的纯文本状态条与小部件卡片。 */
import type { ExtensionUiWidget } from "@facet/protocol";

export interface ExtensionStatusBarProps {
	/** 扩展按 key 注册的状态文本映射。 */
	statuses?: Readonly<Record<string, string>>;
}

/** 渲染扩展注册的只读状态条；无有效条目时不占布局空间。 */
export function ExtensionStatusBar({ statuses }: ExtensionStatusBarProps) {
	const entries = statuses ? Object.entries(statuses).filter(([, value]) => value.trim().length > 0) : [];
	if (entries.length === 0) {
		return null;
	}
	return (
		<div className="extension-status-bar" aria-live="polite">
			{entries.map(([key, value]) => (
				<span key={key} className="extension-status-chip" data-status-key={key}>
					{value}
				</span>
			))}
		</div>
	);
}

export interface ExtensionWidgetListProps {
	/** 扩展注册的纯文本展示块列表。 */
	widgets?: readonly ExtensionUiWidget[];
}

/** 按位置渲染扩展小部件列表；列表为空时返回 null。 */
export function ExtensionWidgetList({ widgets }: ExtensionWidgetListProps) {
	if (widgets === undefined || widgets.length === 0) {
		return null;
	}
	return (
		<div className="extension-widget-list">
			{widgets.map((widget) => (
				<div key={widget.key} className="extension-widget-card" data-widget-key={widget.key}>
					<div className="extension-widget-line">{widget.lines.join("\n")}</div>
				</div>
			))}
		</div>
	);
}
