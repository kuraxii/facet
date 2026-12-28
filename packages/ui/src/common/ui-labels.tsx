/**
 * 通用 UI 原语所需的最小文案上下文。
 *
 * 让 `ConfirmDialog` 等可复用原语不再硬依赖宿主应用的 `@facet/i18n`：
 * 外部项目可直接渲染（缺省回退英文），也可以包一层 `UiLabelsProvider` 注入任意语言的文案。
 */
import { createContext, type ReactNode, useContext } from "react";

/** 通用 UI 原语用到的文案集合。 */
export interface UiLabels {
	/** 取消按钮缺省文案 */
	cancel: string;
	/** 轻提示关闭按钮可访问名 */
	dismiss: string;
}

/** 无 Provider 时的缺省文案。 */
export const DEFAULT_UI_LABELS: Readonly<UiLabels> = {
	cancel: "Cancel",
	dismiss: "Dismiss",
};

const UiLabelsContext = createContext<Readonly<UiLabels>>(DEFAULT_UI_LABELS);

/** `UiLabelsProvider` 的参数。 */
export interface UiLabelsProviderProps {
	/** 要覆盖的文案集合 */
	labels: Partial<UiLabels>;
	/** 子树 */
	children: ReactNode;
}

/** 为通用 UI 原语提供本地化文案。 */
export function UiLabelsProvider({ labels, children }: UiLabelsProviderProps): ReactNode {
	const parent = useContext(UiLabelsContext);
	const merged: Readonly<UiLabels> = {
		cancel: labels.cancel ?? parent.cancel,
		dismiss: labels.dismiss ?? parent.dismiss,
	};
	return <UiLabelsContext.Provider value={merged}>{children}</UiLabelsContext.Provider>;
}

/** 读取当前生效的通用 UI 文案。 */
export function useUiLabels(): Readonly<UiLabels> {
	return useContext(UiLabelsContext);
}
