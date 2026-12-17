import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { EmptyComposer } from "./EmptyComposer.tsx";

describe("居中输入区外壳", () => {
	it("选择器排在输入框之前，并套在 empty-composer 容器里", () => {
		const html = renderToStaticMarkup(
			<EmptyComposer selectors={<span data-testid="selectors">选择器</span>}>
				<div data-testid="composer">输入框</div>
			</EmptyComposer>,
		);
		expect(html).toContain('class="empty-composer"');
		expect(html.indexOf('data-testid="selectors"')).toBeGreaterThan(-1);
		expect(html.indexOf('data-testid="composer"')).toBeGreaterThan(html.indexOf('data-testid="selectors"'));
	});

	it("没有选择器时只渲染输入框", () => {
		const html = renderToStaticMarkup(
			<EmptyComposer>
				<div data-testid="composer">输入框</div>
			</EmptyComposer>,
		);
		expect(html).toBe('<div class="empty-composer"><div data-testid="composer">输入框</div></div>');
	});
});
