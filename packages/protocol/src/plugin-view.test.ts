/**
 * 声明式原生插件视图文档校验单测。
 */
import { describe, expect, it } from "vitest";
import { parsePluginViewDocument } from "./plugin-view.ts";

describe("parsePluginViewDocument", () => {
	it("解析包含双栏导航、卡片、表单弹窗、二维码与轮询的完整文档", () => {
		const doc = parsePluginViewDocument({
			title: "IM 机器人",
			subtitle: "v0.1.0",
			nav: [
				{ id: "weixin", label: "微信", icon: "message-square", count: 1, statusTone: "ok" },
				{ id: "feishu", label: "飞书", icon: "send", count: 0 },
			],
			activeNavId: "weixin",
			headerActions: [
				{
					id: "add",
					label: "添加",
					variant: "primary",
					openModal: {
						title: "添加机器人",
						fields: [
							{ kind: "text", name: "name", label: "名称", required: true },
							{ kind: "password", name: "secret", label: "Secret", columns: 2 },
						],
						submitLabel: "保存",
						rpc: { method: "feishu.addBot" },
					},
				},
			],
			pollIntervalMs: 2000,
			pollRpc: { method: "weixin.qrPoll", params: { qrcode: "abc" } },
			blocks: [
				{
					type: "qr",
					id: "qr",
					qrSvg: "<svg></svg>",
					hint: "扫码授权",
					actions: [{ id: "cancel", label: "取消", rpc: { method: "weixin.qrCancel" } }],
				},
				{
					type: "card",
					id: "bot-1",
					header: {
						title: "微信机器人",
						subtitle: "wx-1",
						statusTone: "ok",
						toggle: { checked: true, rpc: { method: "bot.toggle", params: { botId: "b1" } } },
					},
					rows: [
						{ id: "name", kind: "text", label: "名称", value: "微信", rpc: { method: "bot.update" } },
						{ id: "dir", kind: "directory", label: "目录", value: "/tmp", rpc: { method: "bot.update" } },
						{
							id: "model",
							kind: "model",
							label: "模型",
							value: { provider: "openai", id: "gpt-4o" },
							rpc: { method: "bot.update" },
						},
						{ id: "thinking", kind: "thinking", label: "思考", value: "high", rpc: { method: "bot.update" } },
					],
					footer: {
						leading: [{ id: "sessions", label: "会话 (1)", rpc: { method: "ui.toggleSessions" } }],
						trailing: [
							{
								id: "remove",
								label: "移除",
								variant: "danger",
								confirm: { title: "移除", description: "确认？", tone: "danger" },
								rpc: { method: "bot.remove" },
							},
						],
					},
					subList: {
						items: [
							{
								id: "s1",
								title: "会话 A",
								mono: true,
								actions: [{ id: "open", label: "打开", openSessionFile: "/tmp/a.jsonl" }],
							},
						],
					},
				},
			],
		});
		expect(doc).toBeDefined();
		expect(doc?.nav).toHaveLength(2);
		expect(doc?.blocks).toHaveLength(2);
		expect(doc?.pollIntervalMs).toBe(2000);
	});

	it("解析 openUrl 与 copyText 并拒绝不安全的外部链接协议", () => {
		const valid = parsePluginViewDocument({
			title: "OAuth",
			blocks: [
				{
					type: "card",
					id: "c1",
					footer: {
						trailing: [
							{ id: "open", label: "打开浏览器", openUrl: "https://accounts.google.com/o/oauth2/auth" },
							{ id: "copy", label: "复制链接", copyText: "https://accounts.google.com/o/oauth2/auth" },
						],
					},
				},
			],
		});
		expect(valid?.blocks[0]).toMatchObject({
			footer: {
				trailing: [
					{ id: "open", openUrl: "https://accounts.google.com/o/oauth2/auth" },
					{ id: "copy", copyText: "https://accounts.google.com/o/oauth2/auth" },
				],
			},
		});

		expect(
			parsePluginViewDocument({
				title: "OAuth",
				blocks: [
					{
						type: "card",
						id: "c1",
						footer: { trailing: [{ id: "bad", label: "坏链接", openUrl: "javascript:alert(1)" }] },
					},
				],
			}),
		).toBeUndefined();
		expect(
			parsePluginViewDocument({
				title: "OAuth",
				blocks: [
					{
						type: "card",
						id: "c1",
						footer: { trailing: [{ id: "bad", label: "坏文件", openUrl: "file:///etc/passwd" }] },
					},
				],
			}),
		).toBeUndefined();
	});

	it("拒绝缺少标题、非法区块类型或畸形字段的载荷", () => {
		expect(parsePluginViewDocument(null)).toBeUndefined();
		expect(parsePluginViewDocument({ blocks: [] })).toBeUndefined();
		expect(parsePluginViewDocument({ title: "x", blocks: [{ type: "unknown", id: "a" }] })).toBeUndefined();
		expect(
			parsePluginViewDocument({
				title: "x",
				blocks: [{ type: "card", id: "c", rows: [{ id: "r", kind: "switch", label: "L", checked: "yes" }] }],
			}),
		).toBeUndefined();
		expect(
			parsePluginViewDocument({
				title: "x",
				blocks: [
					{
						type: "form",
						id: "f",
						submitLabel: "go",
						fields: [{ kind: "select", name: "a", label: "A" }],
						rpc: { method: "m" },
					},
				],
			}),
		).toBeUndefined();
	});
});
