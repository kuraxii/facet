/**
 * 跨边界的类型契约。
 *
 * 主机侧、端点层与界面层共用这里的结构，因此包内只允许类型与常量，
 * 不引入任何运行时依赖。任何一端都不得在本包之外另立同名结构。
 */
export type * from "./action.ts";
export * from "./agent.ts";
export * from "./automation.ts";
export * from "./automation-transfer.ts";
export * from "./channel.ts";
export type * from "./command.ts";
export type * from "./content.ts";
export * from "./context.ts";
export type * from "./contract.ts";
export * from "./discovery.ts";
export type * from "./event.ts";
export type * from "./extension-ui.ts";
export type * from "./file.ts";
export * from "./framing.ts";
export * from "./generated/checks.ts";
export type * from "./git.ts";
export * from "./mcp.ts";
export type * from "./message.ts";
export type * from "./model.ts";
export type * from "./package.ts";
export * from "./plugin.ts";
export * from "./plugin-view.ts";
export type * from "./project.ts";
export * from "./remote-access.ts";
export type * from "./request.ts";
export type * from "./session.ts";
export * from "./settings.ts";
export * from "./shortcuts.ts";
export * from "./terminal.ts";
export * from "./theme-meta.ts";
export * from "./wire.ts";
