import { describe, expect, it } from "vitest";
import { isSupportedImageFile, partitionDroppedFiles, resolveComposerFilePath } from "./file-drag.ts";

describe("file-drag helpers", () => {
	it("按 MIME 与扩展名拆分图片和普通文件", () => {
		const png = { name: "shot.png", type: "image/png" };
		const noMimeJpg = { name: "PHOTO.JPG", type: "" };
		const svg = { name: "diagram.svg", type: "image/svg+xml" };
		const yaml = { name: "app-update.yml", type: "text/yaml" };

		expect(isSupportedImageFile(png)).toBe(true);
		expect(isSupportedImageFile(noMimeJpg)).toBe(true);
		expect(isSupportedImageFile(svg)).toBe(false);
		expect(isSupportedImageFile(yaml)).toBe(false);

		expect(partitionDroppedFiles([png, svg, noMimeJpg, yaml])).toEqual({
			images: [png, noMimeJpg],
			otherFiles: [svg, yaml],
		});
	});

	it("工作区内的本地路径转为相对路径，工作区外保留规范化完整路径", () => {
		expect(resolveComposerFilePath("/repo/facet/src/app.ts", "/repo/facet")).toBe("src/app.ts");
		expect(resolveComposerFilePath("/repo/facet/src/app.ts", "/repo/facet/")).toBe("src/app.ts");
		expect(resolveComposerFilePath("/etc/app-update.yml", "/repo/facet")).toBe("/etc/app-update.yml");
		expect(resolveComposerFilePath("/repo/facet-other/a.ts", "/repo/facet")).toBe("/repo/facet-other/a.ts");
		expect(resolveComposerFilePath("C:\\Work\\Proj\\src\\main.ts", "c:\\work\\proj")).toBe("src/main.ts");
	});
});
