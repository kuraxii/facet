/**
 * 主机侧配置。
 *
 * 全部来自环境变量，缺省值面向本机嵌入运行：只监听回环地址，端口由系统分配，
 * 数据写在 facet 自己的目录，与命令行工具的数据目录分开。
 */
import { createHash, randomBytes } from "node:crypto";
import { basename, isAbsolute, join } from "node:path";
import { resolveFacetHome } from "@facet/agent";

/** 主机的运行配置。 */
export interface ServerConfig {
	/** 监听地址，缺省 127.0.0.1；远程接入需要显式改动并配合 SSH 通道 */
	host: string;
	/** 监听端口，0 表示由系统分配；给出 socketPath 时不用它 */
	port: number;
	/**
	 * unix socket 路径或 Windows 命名管道名。
	 *
	 * 给出时不再监听 TCP：帧按行直接跑在字节流上，远端可以不开放任何端口。
	 */
	socketPath: string | undefined;
	/**
	 * Web 接入的端口，缺省关闭。
	 *
	 * 给出时同一个端口发页面也接 WebSocket；这是唯一需要接入开关的入口。
	 */
	webPort: number | undefined;
	/** Web 页面的构建产物目录，缺省不提供页面 */
	webRoot: string | undefined;
	/**
	 * 连接令牌，端点握手的第一帧带它，不匹配直接断开。
	 *
	 * 空表示不校验，只用于本机调试；独立运行入口缺省生成一个随机值写进发现文件。
	 */
	token: string | undefined;
	/** Pi 数据目录，内含凭证、模型配置与会话文件；缺省为 `<FACET_HOME>/pi` */
	agentDir: string | undefined;
	/** 会话文件目录，缺省按工作目录分组存放 */
	sessionDir: string | undefined;
	/** 宿主机运行态目录（socket、发现文件、审计日志），缺省为 `<FACET_HOME>/host` */
	dataDir: string;
	/** Facet 配置目录（settings.json、acp-agents.json），缺省为 `<FACET_HOME>/config` */
	configDir: string;
	/** ACP 会话索引与占位探针目录，缺省为 `<FACET_HOME>/acp` */
	acpDir: string;
	/** 无项目会话的临时工作目录，缺省为 `<FACET_HOME>/scratch` */
	scratchDir: string;
	/** Git worktree 托管目录，缺省为 `<FACET_HOME>/worktrees` */
	worktreeDir: string;
	/** 宿主插件托管目录与注册表根目录，缺省为 `<FACET_HOME>/plugins` */
	pluginsDir?: string;
	/**
	 * 远程连接的权限上限。
	 *
	 * 远程端在认证帧里声明要用只读还是操作档，主机按这里收窄：view 时一律只读，
	 * operate 时才允许它自称操作档。改设置、凭证、增删项目与结束主机只允许本机。
	 */
	remotePermission: "view" | "operate";
	/** 每个会话保留的事件条数，超出后丢弃最旧的，端点据此判断是否需要重新同步 */
	replayLimit: number;
	/** 没人订阅且不在运行后，等多久回收会话，毫秒 */
	sessionIdleMs: number;
	/** 主机展示名 */
	hostName: string;
	/** 是否输出开发期日志，由嵌入方在开发启动时打开 */
	debug: boolean;
}

const DEFAULT_HOST = "127.0.0.1";

/** 运行目录里的子目录名：发布实例与开发实例共用一个目录，靠文件名区分。 */
const RUNTIME_DIR_NAME = "facet";
const DEFAULT_PORT = 0;
const DEFAULT_REPLAY_LIMIT = 512;
const DEFAULT_SESSION_IDLE_MS = 5 * 60 * 1000;

/** 生成连接令牌，独立运行入口与桌面拉起的主机都用它。 */
export function generateToken(): string {
	return randomBytes(24).toString("base64url");
}

/** 读取布尔开关，未设置或为空按关闭处理。 */
function readFlag(value: string | undefined): boolean {
	const normalized = value?.trim().toLowerCase();
	return normalized === "1" || normalized === "true";
}

/**
 * 主机 socket 的文件名。
 *
 * 取 `FACET_HOME` 的目录名：发布实例 `~/.facet` 得到 `facet.sock`，开发实例
 * `~/.facet-dev` 得到 `facet-dev.sock`。两个实例共用运行目录，靠文件名分开。
 */
export function socketFileName(facetHome: string): string {
	// `~/.facet` 这类隐藏目录的基名带前导点，文件名里去掉它
	const name = basename(facetHome).replace(/^\.+/, "");
	return `${name.length > 0 ? name : "facet"}.sock`;
}

/**
 * 本机 socket 的固定位置。
 *
 * 契约：Linux 与 macOS 上优先 `$XDG_RUNTIME_DIR/facet/<实例名>.sock`（运行目录随登录会话
 * 创建、退出即清理），没有运行目录时退回数据目录。实例名取自 `FACET_HOME` 的目录名，
 * 开发实例与发布实例因此不会抢同一个 socket。
 *
 * Windows 没有 unix socket，改用具名管道：管道名在整台机器上共用一个命名空间，所以取数据
 * 目录的摘要做名字，既让开发实例与发布实例分开，也不让不同用户的主机撞在一起。桌面端按同一
 * 规则推导，两端算出来必须是同一个名字。
 *
 * `FACET_DATA_DIR` / `FACET_SOCKET` 可以覆盖，覆盖之后两端得自己对齐。
 */
export function defaultSocketPath(
	env: Record<string, string | undefined>,
	facetHome: string,
	dataDir: string,
	platform: NodeJS.Platform = process.platform,
): string {
	if (platform === "win32") {
		return namedPipePath(dataDir);
	}
	const name = socketFileName(facetHome);
	const runtime = env.XDG_RUNTIME_DIR?.trim();
	if (runtime !== undefined && runtime.length > 0 && isAbsolute(runtime)) {
		return join(runtime, RUNTIME_DIR_NAME, name);
	}
	return join(dataDir, name);
}

/**
 * 数据目录对应的命名管道名。
 *
 * 摘要只取路径的前 12 位十六进制：够用来区分同一台机器上的几个数据目录，又不把用户路径
 * 直接写进进程命令行。
 */
export function namedPipePath(dataDir: string): string {
	// 只统一分隔符、去掉尾部的斜杠：管子两端可能在不同工作目录、也可能是不同的盘符写法，
	// 摘要里不能混进任何与进程环境有关的东西，否则两边算出的名字会不一样。
	const normalized = dataDir.replaceAll("\\", "/").replace(/\/+$/, "");
	const digest = createHash("sha256").update(normalized).digest("hex").slice(0, 12);
	return `\\\\.\\pipe\\facet-${digest}`;
}

function readInt(value: string | undefined, fallback: number): number {
	if (value === undefined || value.trim() === "") {
		return fallback;
	}
	const parsed = Number.parseInt(value, 10);
	return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

/** 从环境变量读取配置。platform 只用来决定本机 socket 的形态，测试里可以指定。 */
export function loadServerConfig(
	env: Record<string, string | undefined> = process.env,
	platform: NodeJS.Platform = process.platform,
): ServerConfig {
	const hostName = env.FACET_HOST_NAME?.trim();
	const facetHome = resolveFacetHome(env);
	const dataDir = env.FACET_DATA_DIR?.trim() || join(facetHome, "host");
	const configDir = env.FACET_CONFIG_DIR?.trim() || join(facetHome, "config");
	const acpDir = env.FACET_ACP_DIR?.trim() || join(facetHome, "acp");
	const scratchDir = env.FACET_SCRATCH_DIR?.trim() || join(facetHome, "scratch");
	const worktreeDir = env.FACET_WORKTREE_DIR?.trim() || join(facetHome, "worktrees");
	const pluginsDir = env.FACET_PLUGINS_DIR?.trim() || join(facetHome, "plugins");
	// 显式给了监听地址或端口就按 TCP 走；其余情况本机只开本地 socket，不占任何端口
	const wantsTcp = (env.FACET_HOST?.trim() ?? "") !== "" || (env.FACET_PORT?.trim() ?? "") !== "";
	return {
		host: env.FACET_HOST?.trim() || DEFAULT_HOST,
		port: readInt(env.FACET_PORT, DEFAULT_PORT),
		agentDir: env.FACET_AGENT_DIR?.trim() || join(facetHome, "pi"),
		sessionDir: env.FACET_SESSION_DIR?.trim() || undefined,
		dataDir,
		configDir,
		acpDir,
		scratchDir,
		worktreeDir,
		pluginsDir,
		socketPath:
			env.FACET_SOCKET?.trim() ||
			(wantsTcp ? undefined : defaultSocketPath(env, facetHome, dataDir, platform)),
		remotePermission: env.FACET_REMOTE_PERMISSION?.trim() === "operate" ? "operate" : "view",
		webPort: env.FACET_WEB_PORT === undefined ? undefined : readInt(env.FACET_WEB_PORT, 0) || undefined,
		webRoot: env.FACET_WEB_ROOT?.trim() || undefined,
		token: env.FACET_NO_TOKEN === "1" ? undefined : env.FACET_TOKEN?.trim() || generateToken(),
		replayLimit: readInt(env.FACET_REPLAY_LIMIT, DEFAULT_REPLAY_LIMIT) || DEFAULT_REPLAY_LIMIT,
		sessionIdleMs: readInt(env.FACET_SESSION_IDLE_MS, DEFAULT_SESSION_IDLE_MS),
		hostName: hostName && hostName.length > 0 ? hostName : "facet",
		debug: readFlag(env.FACET_DEBUG),
	};
}
