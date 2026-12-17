/**
 * 输入区底栏的 `…` 溢出菜单。
 *
 * 底栏窄到放不下左侧工具时替换附件、模型/模式与思考档位芯片：根菜单列出可用动作，
 * 模型与选项在同一个浮层内切到子页选择，选中后直接回写并关闭。
 */
import type { AcpConfigOption, AcpModeState, ModelInfo, ThinkingLevel } from "@facet/protocol";
import { ChevronLeft, ChevronRight, FilePlus, ImagePlus, MoreHorizontal } from "lucide-react";
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { IconButton } from "../common/IconButton.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import { groupConfigChoices } from "./agents-model.ts";
import { composerModelKey, composerModelLabel, THINKING_LEVEL_LABELS } from "./ComposerModelBar.tsx";
import { useDismiss } from "./useDismiss.ts";

export interface ComposerOverflowMenuProps {
	/** 菜单是否展开 */
	isOpen: boolean;
	/** 切换展开态 */
	onToggle: () => void;
	/** 关闭菜单 */
	onClose: () => void;
	/** 能否添加图片 */
	canAddImages: boolean;
	/** 打开系统选图 */
	onPickImages?: (() => void) | undefined;
	/** 能否添加本地文件引用 */
	canAddFiles: boolean;
	/** 打开系统选文件 */
	onPickFiles?: (() => Promise<readonly string[]> | readonly string[]) | undefined;
	/** 把选中的文件路径插入输入区 */
	onInsertFilePaths: (paths: readonly string[]) => void;
	/** 是否 ACP 会话（底栏显示模式与动态配置项而不是模型/档位） */
	isAcp: boolean;
	model?: ModelInfo | undefined;
	models?: readonly ModelInfo[];
	providerAuth?: Readonly<Record<string, boolean>>;
	onModelChange?: ((model: ModelInfo) => void) | undefined;
	thinkingLevel?: ThinkingLevel | undefined;
	thinkingLevels?: readonly ThinkingLevel[];
	onThinkingLevelChange?: ((level: ThinkingLevel) => void) | undefined;
	acpMode?: AcpModeState | undefined;
	acpConfigOptions?: readonly AcpConfigOption[];
	onAcpModeChange?: ((modeId: string) => void) | undefined;
	onAcpConfigOptionChange?: ((configId: string, value: string) => void) | undefined;
}

type MenuPanel = "root" | "model" | "level" | "acp-mode" | `acp-opt:${string}`;

export function ComposerOverflowMenu({
	isOpen,
	onToggle,
	onClose,
	canAddImages,
	onPickImages,
	canAddFiles,
	onPickFiles,
	onInsertFilePaths,
	isAcp,
	model,
	models,
	providerAuth,
	onModelChange,
	thinkingLevel,
	thinkingLevels,
	onThinkingLevelChange,
	acpMode,
	acpConfigOptions,
	onAcpModeChange,
	onAcpConfigOptionChange,
}: ComposerOverflowMenuProps): ReactNode {
	const { t } = useI18n();
	const [panel, setPanel] = useState<MenuPanel>("root");
	const menuRef = useDismiss(isOpen, onClose);
	const popRef = useRef<HTMLDivElement | null>(null);
	const [popShift, setPopShift] = useState(0);

	useEffect(() => {
		if (!isOpen) {
			setPanel("root");
		}
	}, [isOpen]);

	// 靠右的窄栏里若自然展开冲出视口右缘，就向左挪进视口内保证完整可见
	// biome-ignore lint/correctness/useExhaustiveDependencies: 子页切换时浮层内容宽度变化，需重新对齐右缘
	useLayoutEffect(() => {
		if (!isOpen) {
			setPopShift(0);
			return;
		}
		const updateShift = (): void => {
			const element = popRef.current;
			if (element === null) {
				return;
			}
			const rect = element.getBoundingClientRect();
			const margin = 12;
			const viewportWidth = document.documentElement.clientWidth;
			setPopShift((current) => {
				const naturalLeft = rect.left - current;
				const naturalRight = rect.right - current;
				const overflowRight = naturalRight - (viewportWidth - margin);
				if (overflowRight <= 0) {
					return 0;
				}
				return -Math.min(overflowRight, Math.max(0, naturalLeft - margin));
			});
		};
		updateShift();
		window.addEventListener("resize", updateShift);
		return () => window.removeEventListener("resize", updateShift);
	}, [isOpen, panel]);

	const grouped = useMemo(() => {
		const groups = new Map<string, ModelInfo[]>();
		for (const item of models ?? []) {
			const list = groups.get(item.provider);
			if (list === undefined) {
				groups.set(item.provider, [item]);
			} else {
				list.push(item);
			}
		}
		return [...groups.entries()];
	}, [models]);

	const levels =
		thinkingLevels === undefined || thinkingLevels.length === 0 ? (["off"] as const) : thinkingLevels;
	const canPickModel = models !== undefined && onModelChange !== undefined;
	const canPickLevel = onThinkingLevelChange !== undefined;
	const hasMode = acpMode !== undefined && acpMode.availableModes.length > 0;
	const currentMode = acpMode?.availableModes.find((item) => item.id === acpMode.currentModeId);
	const visibleConfigOptions = (acpConfigOptions ?? []).filter((option) => option.category !== "mode");
	const modelText = composerModelLabel(model, t("composer.noModel"));
	const levelText =
		thinkingLevel === undefined ? t("composer.defaultLevel") : THINKING_LEVEL_LABELS[thinkingLevel];

	const renderRoot = (): ReactNode => (
		<>
			{onPickImages !== undefined && canAddImages ? (
				<button
					type="button"
					className="chip-pop-item is-row"
					onClick={() => {
						onClose();
						onPickImages();
					}}
				>
					<ImagePlus size={ICON_SIZE.md} />
					<span className="ell">{t("composer.addImage")}</span>
				</button>
			) : null}
			{onPickFiles !== undefined && canAddFiles ? (
				<button
					type="button"
					className="chip-pop-item is-row"
					onClick={() => {
						onClose();
						void Promise.resolve(onPickFiles()).then((paths) => {
							onInsertFilePaths(paths);
						});
					}}
				>
					<FilePlus size={ICON_SIZE.md} />
					<span className="ell">{t("composer.addFile")}</span>
				</button>
			) : null}
			{isAcp ? (
				<>
					{hasMode ? (
						<button
							type="button"
							className="chip-pop-item is-row"
							disabled={onAcpModeChange === undefined}
							aria-label={t("composer.acpChooseMode")}
							onClick={() => setPanel("acp-mode")}
						>
							<span className="ell">
								{currentMode?.name ?? acpMode.currentModeId ?? t("composer.acpMode")}
							</span>
							<ChevronRight size={ICON_SIZE.md} />
						</button>
					) : null}
					{visibleConfigOptions.map((option) => {
						const activeChoice = option.options.find((choice) => choice.value === option.currentValue);
						const canEdit = onAcpConfigOptionChange !== undefined && option.options.length > 0;
						return (
							<button
								type="button"
								key={option.id}
								className="chip-pop-item is-row"
								disabled={!canEdit}
								aria-label={option.name}
								onClick={() => setPanel(`acp-opt:${option.id}`)}
							>
								<span className="ell">{activeChoice?.name ?? option.currentValue}</span>
								<ChevronRight size={ICON_SIZE.md} />
							</button>
						);
					})}
				</>
			) : (
				<>
					<button
						type="button"
						className="chip-pop-item is-row"
						disabled={!canPickModel}
						aria-label={t("composer.chooseModel")}
						onClick={() => setPanel("model")}
					>
						<span className="ell">{modelText}</span>
						<ChevronRight size={ICON_SIZE.md} />
					</button>
					<button
						type="button"
						className="chip-pop-item is-row"
						disabled={!canPickLevel}
						aria-label={t("composer.chooseThinking")}
						onClick={() => setPanel("level")}
					>
						<span className="ell">{levelText}</span>
						<ChevronRight size={ICON_SIZE.md} />
					</button>
				</>
			)}
		</>
	);

	const renderBack = (title: string): ReactNode => (
		<button type="button" className="chip-pop-item is-row" onClick={() => setPanel("root")}>
			<ChevronLeft size={ICON_SIZE.md} />
			<span className="ell">{title}</span>
		</button>
	);

	const renderModel = (): ReactNode => (
		<>
			{renderBack(t("composer.chooseModel"))}
			{grouped.map(([provider, items]) => (
				<div key={provider} className="chip-pop-group">
					<p className="chip-pop-head">
						<span>{provider}</span>
						{providerAuth?.[provider] === false ? (
							<span className="chip-pop-note">{t("composer.noCredentials")}</span>
						) : null}
					</p>
					{items.map((item) => {
						const usable = providerAuth?.[item.provider] !== false;
						const isCurrent = model !== undefined && composerModelKey(model) === composerModelKey(item);
						return (
							<button
								type="button"
								key={composerModelKey(item)}
								className={isCurrent ? "chip-pop-item is-on" : "chip-pop-item"}
								disabled={!usable}
								onClick={() => {
									onModelChange?.(item);
									onClose();
								}}
							>
								<span className="ell">{composerModelLabel(item, item.id)}</span>
							</button>
						);
					})}
				</div>
			))}
			{grouped.length === 0 ? <p className="chip-pop-empty">{t("composer.noModels")}</p> : null}
		</>
	);

	const renderLevel = (): ReactNode => (
		<>
			{renderBack(t("composer.chooseThinking"))}
			{levels.map((level) => (
				<button
					type="button"
					key={level}
					className={level === thinkingLevel ? "chip-pop-item is-on" : "chip-pop-item"}
					onClick={() => {
						onThinkingLevelChange?.(level);
						onClose();
					}}
				>
					<span>{THINKING_LEVEL_LABELS[level]}</span>
				</button>
			))}
		</>
	);

	const renderAcpMode = (): ReactNode => (
		<>
			{renderBack(t("composer.acpChooseMode"))}
			{acpMode?.availableModes.map((mode) => (
				<button
					type="button"
					key={mode.id}
					className={mode.id === acpMode.currentModeId ? "chip-pop-item is-on" : "chip-pop-item"}
					onClick={() => {
						onAcpModeChange?.(mode.id);
						onClose();
					}}
				>
					<span className="ell">{mode.name}</span>
				</button>
			))}
		</>
	);

	const renderAcpOption = (option: AcpConfigOption): ReactNode => (
		<>
			{renderBack(option.name)}
			{groupConfigChoices(option.options).map(([groupName, items]) => (
				<div key={groupName ?? "__default"} className="chip-pop-group">
					{groupName === undefined ? null : <p className="chip-pop-head">{groupName}</p>}
					{items.map((choice) => (
						<button
							type="button"
							key={choice.value}
							className={choice.value === option.currentValue ? "chip-pop-item is-on" : "chip-pop-item"}
							onClick={() => {
								onAcpConfigOptionChange?.(option.id, choice.value);
								onClose();
							}}
						>
							<span className="ell">{choice.name}</span>
						</button>
					))}
				</div>
			))}
			{option.options.length === 0 ? <p className="chip-pop-empty">{t("composer.acpNoOptions")}</p> : null}
		</>
	);

	const renderPanel = (): ReactNode => {
		if (panel === "model") {
			return renderModel();
		}
		if (panel === "level") {
			return renderLevel();
		}
		if (panel === "acp-mode") {
			return renderAcpMode();
		}
		if (panel.startsWith("acp-opt:")) {
			const optionId = panel.slice("acp-opt:".length);
			const option = visibleConfigOptions.find((item) => item.id === optionId);
			return option === undefined ? renderRoot() : renderAcpOption(option);
		}
		return renderRoot();
	};

	return (
		<div className="chip-wrap composer-overflow" ref={menuRef}>
			<IconButton
				variant="ghost"
				size="sm"
				className="ib"
				aria-label={t("composer.more")}
				aria-expanded={isOpen}
				onClick={onToggle}
			>
				<MoreHorizontal size={ICON_SIZE.md} />
			</IconButton>
			{isOpen ? (
				// biome-ignore lint/a11y/useSemanticElements: 浮层里是一组按钮，用不到 fieldset 的表单语义
				<div
					ref={popRef}
					className="chip-pop is-overflow"
					style={popShift === 0 ? undefined : { left: `${popShift}px` }}
					role="group"
					aria-label={t("composer.more")}
				>
					{renderPanel()}
				</div>
			) : null}
		</div>
	);
}
