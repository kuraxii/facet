/**
 * 读取本机外部打开能力。
 *
 * 默认按不可用处理，等主进程探测结果回来再显示对应入口，避免未安装 VS Code 时先闪出
 * VS Code 按钮再消失。
 */
import { useEffect, useState } from "react";
import type { FacetBridge } from "../bridge.ts";

/** 外部打开能力。 */
export interface ExternalOpenCapabilities {
	/** 本机是否安装了 VS Code */
	vscode: boolean;
}

export function useExternalOpenCapabilities(
	bridge: Pick<FacetBridge, "externalOpen">,
): ExternalOpenCapabilities {
	const [capabilities, setCapabilities] = useState<ExternalOpenCapabilities>({ vscode: false });
	useEffect(() => {
		const externalOpen = bridge.externalOpen;
		if (externalOpen === undefined) {
			return;
		}
		let cancelled = false;
		void externalOpen
			.capabilities()
			.then((next) => {
				if (!cancelled) {
					setCapabilities(next);
				}
			})
			.catch(() => undefined);
		return () => {
			cancelled = true;
		};
	}, [bridge.externalOpen]);
	return capabilities;
}
