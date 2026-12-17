import { DEFAULT_SETTINGS } from "@facet/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { I18nProvider } from "../i18n/I18nProvider.tsx";
import { PromptSection } from "./settings-prompt-section.tsx";

describe("系统提示词分节", () => {
	it("渲染带当前值的多行输入框", () => {
		const html = renderToStaticMarkup(
			<I18nProvider language="zh-CN">
				<PromptSection draft={{ ...DEFAULT_SETTINGS, prompt: { append: "只用中文回答" } }} patch={() => {}} />
			</I18nProvider>,
		);
		expect(html).toContain('class="ui-input set-textarea"');
		expect(html).toContain('aria-label="自定义系统提示词"');
		expect(html).toContain("只用中文回答");
	});
});
