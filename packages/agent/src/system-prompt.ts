/**
 * 默认随包分发的系统提示词内容。
 *
 * 首次启动时写入 `<agentDir>/APPEND_SYSTEM.md`，之后由 pi 从 agent 目录发现并追加到系统
 * 提示词；受信任项目里的 `.pi/APPEND_SYSTEM.md` 按 pi 的规则优先于用户级文件。用户可在
 * 设置页直接编辑用户级文件。内容放在 TypeScript 里随 server 单文件产物一起打包，初始写入
 * 不依赖运行时读仓库文件。
 */
export const DEFAULT_APPEND_SYSTEM_PROMPT = `You are running inside Facet, a desktop coding workspace with a graphical interface; the user is chatting with you there.`;
