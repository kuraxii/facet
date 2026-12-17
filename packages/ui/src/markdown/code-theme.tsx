/**
 * 代码高亮配色的传递。
 *
 * 编辑器主题在设置里选，正文与代码块都要用，中间隔着好几层组件，用上下文一次给到位；
 * 没有宿主时按缺省的内置深色编辑器主题渲染，单独渲染一段正文也能工作。
 */
import type { AppThemeId, ThemeBase } from "@facet/protocol";
import { createContext, type ReactNode, useContext } from "react";

/** 当前生效的代码编辑器主题。 */
export interface CodeThemeValue {
	/** 设置里解析出的编辑器主题 */
	editorThemeId: AppThemeId;
	/** 编辑器主题的明暗基底 */
	base: ThemeBase;
}

/** 缺省编辑器主题。 */
const DEFAULT_CODE_THEME: CodeThemeValue = { editorThemeId: "builtin-dark", base: "dark" };

const CodeThemeContext = createContext<CodeThemeValue>(DEFAULT_CODE_THEME);

/** 向子树提供代码编辑器主题。 */
export function CodeThemeProvider({
	value,
	children,
}: {
	value: CodeThemeValue;
	children: ReactNode;
}): ReactNode {
	return <CodeThemeContext.Provider value={value}>{children}</CodeThemeContext.Provider>;
}

/** 读当前代码编辑器主题。 */
export function useCodeTheme(): CodeThemeValue {
	return useContext(CodeThemeContext);
}
