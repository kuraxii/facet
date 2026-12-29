/**
 * 宿主插件声明的线性图标映射。
 *
 * 将插件清单或声明式视图里的字符串图标名映射到自绘 20x20 图标；未识别时统一回退 `Puzzle`，
 * 尺寸强制取自 `ICON_SIZE`。
 */
import {
	Activity,
	Blocks,
	Bot,
	Briefcase,
	Check,
	Copy,
	ExternalLink,
	FolderOpen,
	Globe,
	Hash,
	Headphones,
	type IconComponent,
	Layers,
	Link,
	Mail,
	MessageCircle,
	MessageSquare,
	Phone,
	Plug,
	Plus,
	Puzzle,
	QrCode,
	Radio,
	RefreshCw,
	Send,
	Settings,
	Shield,
	Sparkles,
	Terminal,
	Trash2,
	Webhook,
	Wrench,
	Zap,
} from "@facet/ui-primitives/icons";
import type { ReactNode } from "react";
import { ICON_SIZE } from "../styles/visual-contract.ts";

const ICON_MAP: Readonly<Record<string, IconComponent>> = {
	puzzle: Puzzle,
	"message-square": MessageSquare,
	"message-circle": MessageCircle,
	bot: Bot,
	globe: Globe,
	blocks: Blocks,
	sparkles: Sparkles,
	plug: Plug,
	webhook: Webhook,
	radio: Radio,
	terminal: Terminal,
	wrench: Wrench,
	send: Send,
	plus: Plus,
	"refresh-cw": RefreshCw,
	"trash-2": Trash2,
	"folder-open": FolderOpen,
	check: Check,
	copy: Copy,
	"external-link": ExternalLink,
	settings: Settings,
	link: Link,
	activity: Activity,
	shield: Shield,
	"qr-code": QrCode,
	layers: Layers,
	mail: Mail,
	phone: Phone,
	hash: Hash,
	briefcase: Briefcase,
	zap: Zap,
	headphones: Headphones,
};

/** 判断给定图标名是否存在于内置线性图标映射表中。 */
export function hasPluginIcon(name: string | undefined): boolean {
	return name !== undefined && ICON_MAP[name.toLowerCase()] !== undefined;
}

/** 渲染单个插件的线性图标。 */
export function PluginIcon({
	name,
	size = ICON_SIZE.md,
	className,
}: {
	/** 插件清单或视图声明的图标名 */
	name?: string;
	/** 图标尺寸，取自 `ICON_SIZE` */
	size?: number;
	className?: string;
}): ReactNode {
	const Icon = (name === undefined ? undefined : ICON_MAP[name.toLowerCase()]) ?? Puzzle;
	return <Icon size={size} className={className} />;
}
