/**
 * 全局多主机终端域。
 *
 * 挂在 `HostRegistry` 这一层（不随当前会话或目标主机卸载）：
 * - 为本机及所有已配置的远程主机同步存活终端清单，合并进同一个有序终端池；
 * - 支持在指定主机（本地或远程）上新建终端——若远程主机尚未连上，先在后台发起连接，就绪后自动建出；
 * - 关掉单个终端标签时只终止对应主机上的那一个进程，切走或关掉外层工作区标签继续保活；
 * - 切进空白终端页时，自动在当前主机拉起首个默认终端。
 */
import { DEFAULT_TERMINAL_LOCAL_SETTINGS, type TerminalLocalSettings } from "@facet/protocol";
import { type TerminalHostChoice, type ToastInput, useI18n } from "@facet/ui";
import {
	TERMINAL_ANSI_CSS_VARS,
	TERMINAL_ANSI_SLOTS,
	TERMINAL_SURFACE_CSS_VARS,
	type TerminalAnsiPalette,
	type TerminalAppearance,
	type TerminalSplitDirection,
} from "@facet/ui-terminal";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LOCAL_TARGET } from "../host-connection.ts";
import {
	reconcileTerminalLayout,
	splitTerminalPane,
	type TerminalLayout,
	terminalNodeContains,
	terminalNodeKey,
	terminalNodeKeys,
	terminalRootContaining,
} from "../terminal-layout.ts";
import {
	type GlobalTerminalEntry,
	markTerminalExited,
	nextActiveKeyOnRemove,
	removeHostTerminals,
	removeTerminalEntry,
	resolveActiveTerminalKey,
	shouldAutoOpenGlobalTerminal,
	syncHostTerminals,
	terminalEntryKey,
	upsertHostTerminal,
} from "../terminal-tabs.ts";
import type { Hosts } from "./useHosts.ts";

/**
 * 读一份终端外观。
 *
 * 字体与字号是 CSS 变量，xterm 只吃具体值，所以每次外观变化都要重新读一次计算样式；
 * 主题切换时前景、光标与选区色也跟着变，一并重读。
 */
function readTerminalAppearance(local: TerminalLocalSettings): TerminalAppearance {
	const styles = getComputedStyle(document.documentElement);
	const read = (name: string, fallback: string): string => styles.getPropertyValue(name).trim() || fallback;
	const resolve = (value: string): string => {
		const probe = document.createElement("span");
		probe.style.color = value;
		probe.style.display = "none";
		document.body.appendChild(probe);
		const resolved = getComputedStyle(probe).color;
		probe.remove();
		return resolved;
	};
	const background = resolve(read("--ui-surface-1", "#ffffff"));
	const ansi = Object.fromEntries(
		TERMINAL_ANSI_SLOTS.map((slot) => [slot, resolve(read(TERMINAL_ANSI_CSS_VARS[slot], "#000000"))]),
	) as TerminalAnsiPalette;
	return {
		fontFamily: read("--font-terminal", "ui-monospace, monospace"),
		fontSize: Number.parseFloat(read("--terminal-size", "12px")),
		lineHeight: 1.35,
		cursorStyle: local.cursorStyle,
		cursorBlink: local.cursorBlink,
		scrollback: local.scrollback,
		background,
		ansi,
		foreground: resolve(read(TERMINAL_SURFACE_CSS_VARS.foreground, "#1a1a1e")),
		cursor: resolve(read(TERMINAL_SURFACE_CSS_VARS.cursor, "#1a1a1e")),
		cursorAccent: background,
		selection: resolve(read(TERMINAL_SURFACE_CSS_VARS.selection, "#accef7")),
		scrollbarWidth: Number.parseFloat(read("--scrollbar-width", "8")),
		scrollbarThumb: resolve(read("--scrollbar-thumb-color", "rgba(161,161,170,0.4)")),
		scrollbarThumbHover: resolve(read("--scrollbar-thumb-color-hover", "#71717a")),
	};
}

export interface GlobalTerminalsOptions {
	/** 全局主机注册表与连接管理 */
	readonly hosts: Hosts;
	/** 本机终端交互偏好 */
	readonly localTerminal?: TerminalLocalSettings;
	/** 轻提示 */
	readonly showToast: (input: Omit<ToastInput, "now">) => void;
}

export interface GlobalTerminals {
	/** 全局全部存活终端（跨主机） */
	readonly entries: readonly GlobalTerminalEntry[];
	/** 当前选中的终端全局键 */
	readonly activeKey: string | undefined;
	/** `+` 菜单与标题前缀所用的可选主机列表 */
	readonly hostChoices: readonly TerminalHostChoice[];
	/** 是否存在至少一台允许开终端的主机 */
	readonly canOpenAny: boolean;
	/** xterm 渲染外观 */
	readonly appearance: TerminalAppearance;
	/** 终端分屏布局 */
	readonly layout: TerminalLayout;
	/** 选中指定终端 */
	selectTerminal: (key: string) => void;
	/** 选中某个终端分屏组（标签） */
	selectTerminalGroup: (groupKey: string) => void;
	/** 以指定终端为基准新建终端并分屏 */
	splitTerminal: (
		sourceKey: string,
		direction: TerminalSplitDirection,
	) => Promise<GlobalTerminalEntry | undefined>;
	/** 在指定主机新建一个终端（未连接时先连接并在就绪后自动创建） */
	createTerminal: (endpoint: string, cwdHint?: string) => Promise<GlobalTerminalEntry | undefined>;
	/** 关闭并终止指定的单个终端 */
	closeTerminal: (key: string) => Promise<void>;
	/** 关闭一个分屏组里的全部终端 */
	closeTerminalGroup: (groupKey: string) => Promise<void>;
	/** 记录终端进程已退出 */
	markExited: (key: string, exitCode: number) => void;
	/** 远端已销毁该终端时从列表移除 */
	handleClosed: (key: string) => void;
	/** 切入空终端页时按当前主机自动拉起一个（每轮停留至多触发一次） */
	syncAutoOpen: (params: {
		isTerminalTabActive: boolean;
		targetEndpoint: string;
		targetCwd: string | undefined;
		targetCanUseTerminal: boolean;
	}) => void;
}

export function useGlobalTerminals(options: GlobalTerminalsOptions): GlobalTerminals {
	const { hosts, localTerminal = DEFAULT_TERMINAL_LOCAL_SETTINGS, showToast } = options;
	const { t } = useI18n();

	const [entries, setEntries] = useState<GlobalTerminalEntry[]>(() => []);
	const [preferredKey, setPreferredKey] = useState<string | undefined>(undefined);
	const [syncedEpochs, setSyncedEpochs] = useState<ReadonlyMap<string, number>>(() => new Map());
	const [appearance, setAppearance] = useState<TerminalAppearance>(() =>
		readTerminalAppearance(localTerminal),
	);
	const [layout, setLayout] = useState<TerminalLayout>([]);

	const entriesRef = useRef(entries);
	entriesRef.current = entries;
	const preferredKeyRef = useRef(preferredKey);
	preferredKeyRef.current = preferredKey;
	const syncedEpochsRef = useRef<Map<string, number>>(new Map());
	/** 等待某台远程主机握手就绪后立刻建终端的挂起请求 */
	const pendingCreateRef = useRef<Map<string, string | undefined>>(new Map());
	/** 防止并发双击或连按快捷键在同一台主机瞬间建出多余终端 */
	const inFlightEndpointsRef = useRef<Set<string>>(new Set());
	/** 用户停留在终端页期间主动关空了所有标签，等切走再回来才允许再次自动拉起 */
	const autoOpenSuppressedRef = useRef(false);
	const prevTabActiveRef = useRef(false);

	const hostChoices: TerminalHostChoice[] = useMemo(() => {
		const localState = hosts.hostStates.get(LOCAL_TARGET);
		const localReady = localState?.phase === "ready";
		const localCapable = localReady
			? (localState.handshake?.capabilities.includes("terminal") ?? false)
			: true;
		const list: TerminalHostChoice[] = [
			{
				endpoint: LOCAL_TARGET,
				label: t("app.localHost"),
				isLocal: true,
				disabled: !localCapable,
			},
		];
		for (const saved of hosts.hostList.hosts) {
			const state = hosts.hostStates.get(saved.endpoint);
			const ready = state?.phase === "ready";
			const capable = ready ? (state.handshake?.capabilities.includes("terminal") ?? false) : true;
			list.push({
				endpoint: saved.endpoint,
				label: saved.name,
				isLocal: false,
				disabled: !capable,
			});
		}
		return list;
	}, [hosts.hostList.hosts, hosts.hostStates, t]);

	const hostLabelOf = useCallback(
		(endpoint: string): string => {
			if (endpoint === LOCAL_TARGET) {
				return t("app.localHost");
			}
			return hosts.hostList.hosts.find((item) => item.endpoint === endpoint)?.name ?? endpoint;
		},
		[hosts.hostList.hosts, t],
	);

	const activeKey = useMemo(() => resolveActiveTerminalKey(entries, preferredKey), [entries, preferredKey]);

	// 外观变量更新同步
	useEffect(() => {
		setAppearance(readTerminalAppearance(localTerminal));
	}, [localTerminal]);

	useEffect(() => {
		const onAppearance = (): void => setAppearance(readTerminalAppearance(localTerminal));
		window.addEventListener("facet:appearance-changed", onAppearance);
		return () => window.removeEventListener("facet:appearance-changed", onAppearance);
	}, [localTerminal]);

	// 终端清单增删时同步分屏布局：新终端作为独立根节点追加，已删除的终端从树里摘掉
	useEffect(() => {
		setLayout((current) =>
			reconcileTerminalLayout(
				current,
				entries.map((entry) => entry.key),
			),
		);
	}, [entries]);

	const spawnOnReadyHost = useCallback(
		async (endpoint: string, cwdHint?: string): Promise<GlobalTerminalEntry | undefined> => {
			if (inFlightEndpointsRef.current.has(endpoint)) {
				return undefined;
			}
			const runtime = endpoint === LOCAL_TARGET ? hosts.localRuntime : hosts.registry.get(endpoint);
			if (runtime === undefined) {
				return undefined;
			}
			const snapshot = runtime.getSnapshot();
			if (snapshot.phase !== "ready") {
				return undefined;
			}
			const capable = snapshot.handshake?.capabilities.includes("terminal") ?? false;
			if (!capable) {
				return undefined;
			}
			inFlightEndpointsRef.current.add(endpoint);
			try {
				const cwd = cwdHint ?? runtime.workspace.createCwd;
				const info = await runtime.terminalClient.create(cwd, 100, 24);
				const meta = {
					endpoint,
					label: hostLabelOf(endpoint),
					isLocal: endpoint === LOCAL_TARGET,
				};
				const key = terminalEntryKey(endpoint, info.id);
				autoOpenSuppressedRef.current = false;
				setEntries((current) => upsertHostTerminal(current, meta, info));
				setPreferredKey(key);
				return {
					key,
					endpoint,
					hostLabel: meta.label,
					isLocal: meta.isLocal,
					info,
				};
			} catch (error) {
				showToast({ level: "error", message: error instanceof Error ? error.message : String(error) });
				return undefined;
			} finally {
				inFlightEndpointsRef.current.delete(endpoint);
			}
		},
		[hostLabelOf, hosts.localRuntime, hosts.registry, showToast],
	);

	// 跟踪所有主机运行时的连接代次变化：连上同步终端、断开清理终端、完成挂起的按需建终端
	useEffect(() => {
		let cancelled = false;
		const activeEndpoints = new Set<string>();

		for (const [endpoint, state] of hosts.hostStates.entries()) {
			activeEndpoints.add(endpoint);
			if (state.phase === "failed") {
				if (pendingCreateRef.current.has(endpoint)) {
					pendingCreateRef.current.delete(endpoint);
					if (state.failure !== undefined) {
						showToast({ level: "error", message: state.failure.message });
					}
				}
			}
			if (state.phase !== "ready" || state.connectEpoch === 0) {
				continue;
			}
			if (syncedEpochsRef.current.get(endpoint) === state.connectEpoch) {
				continue;
			}
			syncedEpochsRef.current.set(endpoint, state.connectEpoch);
			setSyncedEpochs(new Map(syncedEpochsRef.current));

			const runtime = endpoint === LOCAL_TARGET ? hosts.localRuntime : hosts.registry.get(endpoint);
			if (runtime === undefined) {
				continue;
			}
			const capable = state.handshake?.capabilities.includes("terminal") ?? false;
			if (!capable) {
				pendingCreateRef.current.delete(endpoint);
				setEntries((current) => removeHostTerminals(current, endpoint));
				continue;
			}
			const meta = {
				endpoint,
				label: hostLabelOf(endpoint),
				isLocal: endpoint === LOCAL_TARGET,
			};
			void runtime.terminalClient
				.list()
				.then((list) => {
					if (cancelled) {
						return;
					}
					setEntries((current) => syncHostTerminals(current, meta, list));
				})
				.catch(() => undefined)
				.finally(() => {
					if (cancelled) {
						return;
					}
					if (pendingCreateRef.current.has(endpoint)) {
						const cwdHint = pendingCreateRef.current.get(endpoint);
						pendingCreateRef.current.delete(endpoint);
						void spawnOnReadyHost(endpoint, cwdHint);
					}
				});
		}

		// 已被断开或删除的主机，清掉它的同步记录与终端列表
		for (const endpoint of Array.from(syncedEpochsRef.current.keys())) {
			if (!activeEndpoints.has(endpoint)) {
				syncedEpochsRef.current.delete(endpoint);
				pendingCreateRef.current.delete(endpoint);
				setSyncedEpochs(new Map(syncedEpochsRef.current));
				setEntries((current) => removeHostTerminals(current, endpoint));
			}
		}

		return () => {
			cancelled = true;
		};
	}, [hostLabelOf, hosts.hostStates, hosts.localRuntime, hosts.registry, showToast, spawnOnReadyHost]);

	// 主机改名时刷新已有标签上的主机显示名
	useEffect(() => {
		setEntries((current) =>
			current.map((entry) => {
				const nextLabel = hostLabelOf(entry.endpoint);
				return entry.hostLabel === nextLabel ? entry : { ...entry, hostLabel: nextLabel };
			}),
		);
	}, [hostLabelOf]);

	const createTerminal = useCallback(
		async (endpoint: string, cwdHint?: string): Promise<GlobalTerminalEntry | undefined> => {
			autoOpenSuppressedRef.current = false;
			const state = hosts.hostStates.get(endpoint);
			if (state?.phase === "ready") {
				return spawnOnReadyHost(endpoint, cwdHint);
			}
			pendingCreateRef.current.set(endpoint, cwdHint);
			hosts.connectHost(endpoint);
			return undefined;
		},
		[hosts, spawnOnReadyHost],
	);

	const layoutRef = useRef(layout);
	layoutRef.current = layout;
	const groupLeafRef = useRef<Map<string, string>>(new Map());

	const selectTerminal = useCallback((key: string): void => {
		setPreferredKey(key);
		const root = terminalRootContaining(layoutRef.current, key);
		if (root !== undefined) {
			groupLeafRef.current.set(terminalNodeKey(root), key);
			return;
		}
		const current = reconcileTerminalLayout(
			layoutRef.current,
			entriesRef.current.map((entry) => entry.key),
		);
		const fallbackRoot = terminalRootContaining(current, key);
		if (fallbackRoot !== undefined) {
			groupLeafRef.current.set(terminalNodeKey(fallbackRoot), key);
		}
	}, []);

	const selectTerminalGroup = useCallback((groupKey: string): void => {
		const current = reconcileTerminalLayout(
			layoutRef.current,
			entriesRef.current.map((entry) => entry.key),
		);
		const root = current.find((node) => terminalNodeKey(node) === groupKey);
		if (root === undefined) {
			return;
		}
		const remembered = groupLeafRef.current.get(groupKey);
		setPreferredKey(
			remembered !== undefined && terminalNodeContains(root, remembered) ? remembered : terminalNodeKey(root),
		);
	}, []);

	const splitTerminal = useCallback(
		async (
			sourceKey: string,
			direction: TerminalSplitDirection,
		): Promise<GlobalTerminalEntry | undefined> => {
			const source = entriesRef.current.find((item) => item.key === sourceKey);
			if (source === undefined) {
				return undefined;
			}
			const created = await spawnOnReadyHost(source.endpoint, source.info.cwd);
			if (created !== undefined) {
				setLayout((current) => {
					const next = splitTerminalPane(current, sourceKey, created.key, direction);
					const root = terminalRootContaining(next, created.key);
					if (root !== undefined) {
						groupLeafRef.current.set(terminalNodeKey(root), created.key);
					}
					return next;
				});
				setPreferredKey(created.key);
			}
			return created;
		},
		[spawnOnReadyHost],
	);

	const closeTerminal = useCallback(
		async (key: string): Promise<void> => {
			const target = entriesRef.current.find((item) => item.key === key);
			if (target === undefined) {
				return;
			}
			const remaining = removeTerminalEntry(entriesRef.current, key);
			if (remaining.length === 0 && prevTabActiveRef.current) {
				autoOpenSuppressedRef.current = true;
			}
			const nextKey = nextActiveKeyOnRemove(
				entriesRef.current,
				key,
				resolveActiveTerminalKey(entriesRef.current, preferredKeyRef.current),
			);
			setEntries(remaining);
			setPreferredKey(nextKey);

			const runtime =
				target.endpoint === LOCAL_TARGET ? hosts.localRuntime : hosts.registry.get(target.endpoint);
			await runtime?.terminalClient.kill(target.info.id).catch(() => undefined);
		},
		[hosts.localRuntime, hosts.registry],
	);

	const closeTerminalGroup = useCallback(
		async (groupKey: string): Promise<void> => {
			const current = reconcileTerminalLayout(
				layoutRef.current,
				entriesRef.current.map((entry) => entry.key),
			);
			const root = current.find((node) => terminalNodeKey(node) === groupKey);
			if (root === undefined) {
				return;
			}
			const keys = new Set(terminalNodeKeys(root));
			const targets = entriesRef.current.filter((entry) => keys.has(entry.key));
			if (targets.length === 0) {
				return;
			}
			const remaining = entriesRef.current.filter((entry) => !keys.has(entry.key));
			if (remaining.length === 0 && prevTabActiveRef.current) {
				autoOpenSuppressedRef.current = true;
			}
			const activeKey = resolveActiveTerminalKey(entriesRef.current, preferredKeyRef.current);
			const nextKey =
				activeKey !== undefined && keys.has(activeKey)
					? resolveActiveTerminalKey(remaining, undefined)
					: activeKey;
			setEntries(remaining);
			setPreferredKey(nextKey);
			groupLeafRef.current.delete(groupKey);
			await Promise.all(
				targets.map((target) => {
					const runtime =
						target.endpoint === LOCAL_TARGET ? hosts.localRuntime : hosts.registry.get(target.endpoint);
					return runtime?.terminalClient.kill(target.info.id).catch(() => undefined);
				}),
			);
		},
		[hosts.localRuntime, hosts.registry],
	);

	const markExited = useCallback((key: string, exitCode: number): void => {
		setEntries((current) => markTerminalExited(current, key, exitCode));
	}, []);

	const handleClosed = useCallback((key: string): void => {
		setEntries((current) => {
			if (!current.some((item) => item.key === key)) {
				return current;
			}
			const next = removeTerminalEntry(current, key);
			const nextKey = nextActiveKeyOnRemove(
				current,
				key,
				resolveActiveTerminalKey(current, preferredKeyRef.current),
			);
			setPreferredKey(nextKey);
			return next;
		});
	}, []);

	const syncAutoOpen = useCallback(
		(params: {
			isTerminalTabActive: boolean;
			targetEndpoint: string;
			targetCwd: string | undefined;
			targetCanUseTerminal: boolean;
		}): void => {
			if (!params.isTerminalTabActive) {
				autoOpenSuppressedRef.current = false;
			}
			prevTabActiveRef.current = params.isTerminalTabActive;
			const targetState = hosts.hostStates.get(params.targetEndpoint);
			const targetSynced =
				targetState !== undefined &&
				targetState.connectEpoch > 0 &&
				syncedEpochs.get(params.targetEndpoint) === targetState.connectEpoch;
			if (
				!shouldAutoOpenGlobalTerminal({
					isTerminalTabActive: params.isTerminalTabActive,
					entryCount: entries.length,
					targetCanUseTerminal: params.targetCanUseTerminal,
					targetSynced,
					suppressed: autoOpenSuppressedRef.current,
				})
			) {
				return;
			}
			void spawnOnReadyHost(params.targetEndpoint, params.targetCwd);
		},
		[entries.length, hosts.hostStates, spawnOnReadyHost, syncedEpochs],
	);

	return {
		entries,
		activeKey,
		hostChoices,
		canOpenAny: hostChoices.some((item) => item.disabled !== true),
		appearance,
		layout,
		selectTerminal,
		selectTerminalGroup,
		splitTerminal,
		createTerminal,
		closeTerminal,
		closeTerminalGroup,
		markExited,
		handleClosed,
		syncAutoOpen,
	};
}
