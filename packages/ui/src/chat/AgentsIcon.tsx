/**
 * 代理后端图标分发组件。
 *
 * 内置 Pi 使用官方矢量图标；外部 ACP 后端渲染插件注册时声明的安全图片 data URL
 * 或线性图标 slug，缺失或非法时统一回退通用 `Bot` 图标。
 */
import { isAgentImageDataUrl } from "@facet/protocol";
import { Bot } from "@facet/ui-primitives/icons";
import type { ReactNode } from "react";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import { hasPluginIcon, PluginIcon } from "./plugin-icon.tsx";

/** Pi 官方彩色矢量图标。 */
export function PiIcon({ size = ICON_SIZE.md }: { size?: number }): ReactNode {
	return (
		<svg width={size} height={size} viewBox="105 105 590 590" fill="none" aria-hidden="true">
			<path fill="#F09082" d="M165.29 165.29H517.36V400H400V282.65H165.29Z" />
			<path fill="#4D9ABF" d="M165.29 282.65H282.65V400H400V517.36H282.65V634.72H165.29Z" />
			<path fill="#F1BE58" d="M517.36 400H634.72V634.72H517.36Z" />
		</svg>
	);
}

/** 按 Agent 标识与插件声明图标渲染对应图标（缺失或未通过安全校验时回退 `Bot`）。 */
export function BackendIcon({
	agentId,
	icon,
	size = ICON_SIZE.md,
}: {
	/** 代理标识 */
	agentId: string;
	/** 插件注册时声明的图标（安全图片 data URL 或内置线性图标 slug） */
	icon?: string;
	/** 图标尺寸，取自 `ICON_SIZE` */
	size?: number;
}): ReactNode {
	if (agentId === "pi") {
		return <PiIcon size={size} />;
	}
	if (isAgentImageDataUrl(icon)) {
		return (
			<svg width={size} height={size} viewBox="0 0 128 128" fill="none" aria-hidden="true">
				<image href={icon} width="128" height="128" />
			</svg>
		);
	}
	if (hasPluginIcon(icon)) {
		return <PluginIcon name={icon} size={size} />;
	}
	return <Bot size={size} />;
}
