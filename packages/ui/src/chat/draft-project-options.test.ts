import { describe, expect, it } from "vitest";
import { resolveDraftProjects, resolveProjectDisplayName } from "./draft-project-options.ts";

describe("draft-project-options", () => {
	it("优先使用持久化的项目清单并去重与过滤 scratch 目录", () => {
		expect(
			resolveDraftProjects(
				[
					{ path: "/work/facet", name: "CLI Project" },
					{ path: "/work/facet/", name: "重复" },
					{ path: "/home/u/.facet/scratch" },
					{ path: "/work/empty", name: "   " },
				],
				["/work/fallback"],
			),
		).toEqual([
			{ path: "/work/facet", name: "CLI Project" },
			{ path: "/work/empty", name: undefined },
		]);
	});

	it("未传 projects 时回退到 directories", () => {
		expect(resolveDraftProjects(undefined, ["/work/a", "/home/u/.facet/scratch", "/work/b"])).toEqual([
			{ path: "/work/a", name: undefined },
			{ path: "/work/b", name: undefined },
		]);
	});

	it("解析展示名时优先自定义名称，其次目录末段，scratch 返回 undefined", () => {
		const projects = [{ path: "/work/a", name: "自定义名" }, { path: "/work/b" }];
		expect(resolveProjectDisplayName("/work/a", projects)).toBe("自定义名");
		expect(resolveProjectDisplayName("/work/b", projects)).toBe("b");
		expect(resolveProjectDisplayName("D:\\User\\Desktop\\ZTools", projects)).toBe("ZTools");
		expect(resolveProjectDisplayName("/home/u/.facet/scratch", projects)).toBeUndefined();
		expect(resolveProjectDisplayName(undefined, projects)).toBeUndefined();
	});
});
