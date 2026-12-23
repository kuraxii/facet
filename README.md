# Facet

[![Release](https://img.shields.io/github/v/release/kuraxii/facet?style=flat-square)](https://github.com/kuraxii/facet/releases)
[![CI](https://img.shields.io/github/actions/workflow/status/kuraxii/facet/pr.yml?style=flat-square)](https://github.com/kuraxii/facet/actions/workflows/pr.yml)
![Node >=26](https://img.shields.io/badge/node-%3E%3D26-339933?logo=nodedotjs&style=flat-square)
![Linux | Windows](https://img.shields.io/badge/platform-Linux%20%7C%20Windows-blue?style=flat-square)

面向 [Pi coding agent](https://www.npmjs.com/package/@earendil-works/pi-coding-agent) 的桌面与 Web 工作台。主机作为独立后台进程运行，界面通过本机 socket、SSH 隧道、配对直连或浏览器接入，关闭窗口不中断任务。

## 特性

| 维度 | 说明 |
| :--- | :--- |
| **主机与多端** | 主机与界面分进程；支持本机、SSH 远程主机、Token 配对直连与同端口 Web 接入 |
| **Pi 引擎与配置互通** | 直接嵌入官方 Pi SDK，共用 `~/.pi/agent` 下的凭证、模型、会话、扩展、Skills 与 Prompt 模板 |
| **模型、MCP 与 ACP** | 内置及自定义提供方（API Key / OAuth / 中转站）、全局与项目级 MCP 管理、外部 ACP 代理后端 |
| **会话与分支** | 项目/会话三级生命周期（活跃 / 收起 / 归档）、全文搜索、分支分叉、Worktree 隔离、右栏旁路问答 |
| **工作区工具** | 文件树与 CodeMirror 编辑器、Git Diff 审查与提交图谱、行内批注引用、内置终端（xterm + `node-pty`） |
| **阅读与自动化** | 流式 Markdown / Mermaid / KaTeX、图片预览、斜杠命令、上下文用量与压缩、定时自动化任务 |
| **外观与语言** | 浅色 / 深色 / 跟随系统、8 套界面与编辑器主题、简体中文与英文 |

## 安装

从 [Releases](https://github.com/kuraxii/facet/releases) 下载对应平台的安装包（同时提供每日滚动更新的 `nightly` 预发布）：

- **Linux (`x86_64` / `arm64`)**：`.rpm`、`.deb`、`.tar.gz`（安装至 `/opt/Facet`，远程机器安装后可直接经 SSH 按需拉起主机）
- **Windows (`x64`)**：`facet-<version>-x64-setup.exe`

## 开发

需要 **Node.js >= 26**（版本见 [`.node-version`](.node-version)），在仓库根目录安装依赖：

```bash
npm install
npm run dev
```

常用命令：

```bash
npm run typecheck   # 全仓类型检查
npm run lint        # Biome 格式与静态检查
npm run test        # 运行各包单元测试
npm run check:deps  # 校验包依赖方向
npm run build       # 构建全部工作区
npm run dist        # 打包独立主机与当前平台安装包
```

## 结构与文档

仓库采用 npm workspaces，依赖方向单向（`protocol ← agent / client-core / transport / services ← ui ← apps`）：

- `apps/` — `desktop`（Electron 桌面端）、`server`（独立主机服务）、`web`（浏览器端）
- `packages/` — `protocol`、`agent`、`client-core`、`transport`、`i18n`、`ui`、`ui-editor`、`ui-terminal`、`services`

进一步了解架构、视觉规范与测试流程，见 [`docs/architecture.md`](docs/architecture.md)、[`docs/visual-system.md`](docs/visual-system.md) 与 [`docs/testing.md`](docs/testing.md)。
