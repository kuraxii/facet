// @vitest-environment node
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { I18nProvider } from "../i18n/I18nProvider.tsx";
import { ExternalOpenButton } from "./external-open-button.tsx";

function render(props: { canOpenVsCode: boolean; canReveal: boolean }): string {
	return renderToStaticMarkup(
		<I18nProvider language="zh-CN">
			<ExternalOpenButton {...props} onOpen={() => {}} />
		</I18nProvider>,
	);
}

describe("ExternalOpenButton", () => {
	it("两种方式都可用时展示主按钮与下拉入口", () => {
		const markup = render({ canOpenVsCode: true, canReveal: true });
		expect(markup).toContain("chrome-open-btn is-main");
		expect(markup).toContain("chrome-open-btn is-caret");
	});

	it("只有一种方式可用时不渲染下拉入口", () => {
		const markup = render({ canOpenVsCode: false, canReveal: true });
		expect(markup).toContain("chrome-open-split is-single");
		expect(markup).toContain("chrome-open-btn is-main");
		expect(markup).not.toContain("chrome-open-btn is-caret");
	});
});
