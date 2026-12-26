/**
 * 宿主插件声明的线性图标映射。
 *
 * 将插件清单里的字符串图标名映射到 `lucide-react` 图标；未识别时统一回退 `Puzzle`，
 * 尺寸强制取自 `ICON_SIZE`。
 */
import {
	Blocks,
	Bot,
	Globe,
	type LucideIcon,
	MessageSquare,
	Plug,
	Puzzle,
	Radio,
	Sparkles,
	Terminal,
	Webhook,
	Wrench,
} from "lucide-react";
import type { ReactNode } from "react";
import { ICON_SIZE } from "../styles/visual-contract.ts";

const ICON_MAP: Readonly<Record<string, LucideIcon>> = {
	puzzle: Puzzle,
	"message-square": MessageSquare,
	bot: Bot,
	globe: Globe,
	blocks: Blocks,
	sparkles: Sparkles,
	plug: Plug,
	webhook: Webhook,
	radio: Radio,
	terminal: Terminal,
	wrench: Wrench,
};

/** 渲染单个插件的线性图标。 */
export function PluginIcon({
	name,
	size = ICON_SIZE.md,
	className,
}: {
	/** 插件清单声明的图标名 */
	name?: string;
	/** 图标尺寸，取自 `ICON_SIZE` */
	size?: number;
	className?: string;
}): ReactNode {
	const Icon = (name === undefined ? undefined : ICON_MAP[name.toLowerCase()]) ?? Puzzle;
	return <Icon size={size} className={className} />;
}
