/**
 * 设置页的输入分节。
 *
 * 上半区配置发送键位；下半区提供完整的全局快捷键清单与搜索、单动作多键位绑定、
 * 点击录制、删除与恢复默认，改动直接落入本机 `input.shortcuts`。
 */
import {
	bindingFromKeyboardEvent,
	DEFAULT_SHORTCUTS,
	type FacetSettings,
	findShortcutConflict,
	formatShortcutBinding,
	hasCustomShortcuts,
	resolveShortcuts,
	SHORTCUT_ACTIONS,
	type ShortcutActionId,
	type ShortcutBinding,
	type ShortcutCategory,
	type ShortcutOverrides,
	sameShortcutBinding,
} from "@facet/protocol";
import { Plus, RotateCcw, Search, Trash2 } from "@facet/ui-primitives/icons";
import { type ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { Button } from "../common/Button.tsx";
import { IconButton } from "../common/IconButton.tsx";
import { Input } from "../common/Input.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import { SettingsGroup, SettingsRow, SettingsSegmentedControl } from "./settings-layout.tsx";

/** 快捷键分组顺序。 */
const CATEGORIES: readonly ShortcutCategory[] = ["navigation", "layout", "view"];

/** 分组标题文案键。 */
const CATEGORY_LABEL_KEY = {
	navigation: "settings.inputPage.catNavigation",
	layout: "settings.inputPage.catLayout",
	view: "settings.inputPage.catView",
} as const;

/** 各快捷键动作对应的文案键。 */
const ACTION_LABEL_KEY = {
	searchSessions: "settings.inputPage.actSearchSessions",
	newSession: "settings.inputPage.actNewSession",
	settleSession: "settings.inputPage.actSettleSession",
	toggleSidebar: "settings.inputPage.actToggleSidebar",
	togglePanel: "settings.inputPage.actTogglePanel",
	togglePanelMaximize: "settings.inputPage.actTogglePanelMaximize",
	toggleTerminal: "settings.inputPage.actToggleTerminal",
	toggleBottomTerminalMaximize: "settings.inputPage.actToggleBottomTerminalMaximize",
	openFiles: "settings.inputPage.actOpenFiles",
	openChanges: "settings.inputPage.actOpenChanges",
	openGitGraph: "settings.inputPage.actOpenGitGraph",
	openBrowser: "settings.inputPage.actOpenBrowser",
	openSideQuestion: "settings.inputPage.actOpenSideQuestion",
	zoomIn: "settings.inputPage.actZoomIn",
	zoomOut: "settings.inputPage.actZoomOut",
	zoomReset: "settings.inputPage.actZoomReset",
} as const satisfies Record<ShortcutActionId, string>;

/** 当前正在录制的槽位：`index === null` 表示新增一条绑定。 */
interface RecordingSlot {
	readonly actionId: ShortcutActionId;
	readonly index: number | null;
}

/** 判断两个绑定列表是否完全一致（用于判定某项是否已偏离默认值）。 */
function sameBindingList(a: readonly ShortcutBinding[], b: readonly ShortcutBinding[]): boolean {
	if (a.length !== b.length) return false;
	return a.every((item, idx) => {
		const other = b[idx];
		return other !== undefined && sameShortcutBinding(item, other);
	});
}

/** 判断当前运行平台是否 macOS，用于展示 ⌘/⌥/⇧ 或 Ctrl/Alt/Shift。 */
function detectIsMac(): boolean {
	return typeof navigator !== "undefined" && /Mac|iPhone|iPad/i.test(navigator.platform);
}

/** 输入与快捷键设置。 */
export function InputSection({
	draft,
	patch,
}: {
	draft: FacetSettings;
	patch: (change: (current: FacetSettings) => FacetSettings) => void;
}): ReactNode {
	const { t } = useI18n();
	const isMac = useMemo(detectIsMac, []);
	const [query, setQuery] = useState("");
	const [recording, setRecording] = useState<RecordingSlot | null>(null);
	const [conflictAction, setConflictAction] = useState<ShortcutActionId | null>(null);

	const resolved = useMemo(() => resolveShortcuts(draft.input.shortcuts), [draft.input.shortcuts]);
	const hasCustomized = useMemo(() => hasCustomShortcuts(draft.input.shortcuts), [draft.input.shortcuts]);

	const commitActionBindings = useCallback(
		(actionId: ShortcutActionId, nextList: readonly ShortcutBinding[]) => {
			patch((current) => {
				const prevOverrides: Record<string, readonly ShortcutBinding[]> = {
					...(current.input.shortcuts ?? {}),
				};
				if (sameBindingList(nextList, DEFAULT_SHORTCUTS[actionId])) {
					delete prevOverrides[actionId];
				} else {
					prevOverrides[actionId] = nextList;
				}
				const nextOverrides: ShortcutOverrides | undefined =
					Object.keys(prevOverrides).length === 0 ? undefined : (prevOverrides as ShortcutOverrides);
				return {
					...current,
					input: {
						...current.input,
						...(nextOverrides === undefined ? { shortcuts: undefined } : { shortcuts: nextOverrides }),
					},
				};
			});
		},
		[patch],
	);

	// 录制期间在捕获阶段独占键盘事件：防止按下 Ctrl+K / Ctrl+` / Esc 触发全局快捷键或关闭设置弹窗
	useEffect(() => {
		if (recording === null) {
			return;
		}
		const onKeyDown = (event: KeyboardEvent): void => {
			event.preventDefault();
			event.stopPropagation();
			if (event.key === "Escape") {
				setRecording(null);
				setConflictAction(null);
				return;
			}
			const captured = bindingFromKeyboardEvent(event);
			if (captured === undefined) {
				return;
			}
			const conflict = findShortcutConflict(resolved, recording.actionId, captured);
			setConflictAction(conflict ?? null);
			const existing = resolved[recording.actionId];
			const nextList =
				recording.index === null
					? existing.some((item) => sameShortcutBinding(item, captured))
						? existing
						: [...existing, captured]
					: existing.map((item, idx) => (idx === recording.index ? captured : item));
			// 去重：编辑某条时若改成与同动作另一条重复，保留首次出现
			const deduped: ShortcutBinding[] = [];
			for (const item of nextList) {
				if (!deduped.some((prev) => sameShortcutBinding(prev, item))) {
					deduped.push(item);
				}
			}
			commitActionBindings(recording.actionId, deduped);
			setRecording(null);
		};
		window.addEventListener("keydown", onKeyDown, true);
		return () => window.removeEventListener("keydown", onKeyDown, true);
	}, [commitActionBindings, recording, resolved]);

	const handleRemoveBinding = useCallback(
		(actionId: ShortcutActionId, index: number) => {
			setConflictAction(null);
			const nextList = resolved[actionId].filter((_, idx) => idx !== index);
			commitActionBindings(actionId, nextList);
		},
		[commitActionBindings, resolved],
	);

	const handleResetAction = useCallback(
		(actionId: ShortcutActionId) => {
			setConflictAction(null);
			commitActionBindings(actionId, DEFAULT_SHORTCUTS[actionId]);
		},
		[commitActionBindings],
	);

	const handleResetAll = useCallback(() => {
		setRecording(null);
		setConflictAction(null);
		patch((current) => ({
			...current,
			input: { ...current.input, shortcuts: undefined },
		}));
	}, [patch]);

	const normalizedQuery = query.trim().toLowerCase();
	const showSending =
		normalizedQuery.length === 0 ||
		t("settings.inputPage.sending").toLowerCase().includes(normalizedQuery) ||
		t("settings.inputPage.sendKey").toLowerCase().includes(normalizedQuery) ||
		"enter".includes(normalizedQuery) ||
		"shift+enter".includes(normalizedQuery);
	const groupedActions = useMemo(() => {
		return CATEGORIES.map((category) => {
			const actions = SHORTCUT_ACTIONS.filter((meta) => {
				if (meta.category !== category) return false;
				if (normalizedQuery.length === 0) return true;
				const label = t(ACTION_LABEL_KEY[meta.id]).toLowerCase();
				if (label.includes(normalizedQuery)) return true;
				return resolved[meta.id].some((binding) =>
					formatShortcutBinding(binding, isMac).toLowerCase().includes(normalizedQuery),
				);
			});
			return { category, actions };
		}).filter((group) => group.actions.length > 0);
	}, [isMac, normalizedQuery, resolved, t]);

	return (
		<>
			<div className="shortcut-toolbar">
				<div className="shortcut-search">
					<Search className="shortcut-search-icon" size={ICON_SIZE.sm} aria-hidden="true" />
					<Input
						variant="ghost"
						size="sm"
						className="shortcut-search-input"
						value={query}
						placeholder={t("settings.inputPage.searchShortcuts")}
						aria-label={t("settings.inputPage.searchShortcuts")}
						onChange={(event) => {
							setQuery(event.target.value);
							setConflictAction(null);
						}}
					/>
				</div>
				{hasCustomized ? (
					<Button variant="ghost" size="xs" onClick={handleResetAll}>
						<RotateCcw size={ICON_SIZE.sm} aria-hidden="true" />
						{t("settings.inputPage.resetAll")}
					</Button>
				) : null}
			</div>

			{conflictAction === null ? null : (
				<p className="shortcut-conflict" role="status">
					{t("settings.inputPage.conflictHint", { action: t(ACTION_LABEL_KEY[conflictAction]) })}
				</p>
			)}

			{showSending ? (
				<SettingsGroup label={t("settings.inputPage.sending")}>
					<SettingsRow title={t("settings.inputPage.sendKey")}>
						<SettingsSegmentedControl
							value={draft.input.sendKey}
							options={[
								{ value: "enter", label: t("settings.inputPage.enter") },
								{ value: "shiftEnter", label: t("settings.inputPage.shiftEnter") },
							]}
							onChange={(value) =>
								patch((current) => ({
									...current,
									input: { ...current.input, sendKey: value as FacetSettings["input"]["sendKey"] },
								}))
							}
							ariaLabel={t("settings.inputPage.sendKey")}
						/>
					</SettingsRow>
				</SettingsGroup>
			) : null}

			{!showSending && groupedActions.length === 0 ? (
				<p className="set-hint set-pkg-empty">{t("settings.inputPage.noMatch")}</p>
			) : (
				groupedActions.map(({ category, actions }) => (
					<SettingsGroup key={category} label={t(CATEGORY_LABEL_KEY[category])}>
						{actions.map((action) => {
							const bindings = resolved[action.id];
							const isModified = !sameBindingList(bindings, action.defaults);
							const isAddingNew = recording?.actionId === action.id && recording.index === null;
							return (
								<SettingsRow
									key={action.id}
									className="shortcut-row"
									title={t(ACTION_LABEL_KEY[action.id])}
									titleAction={
										isModified ? (
											<IconButton
												variant="ghost"
												size="xs"
												className="shortcut-reset-btn"
												aria-label={t("settings.inputPage.resetOne")}
												onClick={() => handleResetAction(action.id)}
											>
												<RotateCcw size={ICON_SIZE.sm} />
											</IconButton>
										) : undefined
									}
								>
									<div className="shortcut-bindings">
										{bindings.map((binding, index) => {
											const isRecordingThis = recording?.actionId === action.id && recording.index === index;
											const formatted = formatShortcutBinding(binding, isMac);
											return (
												<div key={`${action.id}-${formatted}`} className="shortcut-binding-item">
													<Button
														variant="secondary"
														size="xs"
														className={isRecordingThis ? "shortcut-pill is-recording" : "shortcut-pill"}
														aria-label={t("settings.inputPage.editBinding")}
														onClick={() => {
															setConflictAction(null);
															setRecording(isRecordingThis ? null : { actionId: action.id, index });
														}}
													>
														{isRecordingThis ? t("settings.inputPage.pressKeys") : formatted}
													</Button>
													<IconButton
														variant="ghost"
														size="xs"
														className="shortcut-remove-btn"
														aria-label={t("settings.inputPage.removeBinding")}
														onClick={() => handleRemoveBinding(action.id, index)}
													>
														<Trash2 size={ICON_SIZE.sm} />
													</IconButton>
												</div>
											);
										})}
										{isAddingNew ? (
											<div className="shortcut-binding-item">
												<Button
													variant="secondary"
													size="xs"
													className="shortcut-pill is-recording"
													onClick={() => setRecording(null)}
												>
													{t("settings.inputPage.pressKeys")}
												</Button>
											</div>
										) : null}
									</div>
									<IconButton
										variant="ghost"
										size="xs"
										className="shortcut-add-btn"
										aria-label={t("settings.inputPage.addBinding")}
										onClick={() => {
											setConflictAction(null);
											setRecording({ actionId: action.id, index: null });
										}}
									>
										<Plus size={ICON_SIZE.sm} />
									</IconButton>
								</SettingsRow>
							);
						})}
					</SettingsGroup>
				))
			)}
		</>
	);
}
