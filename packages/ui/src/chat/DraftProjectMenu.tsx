/**
 * 引导页顶部的「项目选择器」胶囊与三段式弹出菜单。
 *
 * 菜单自上而下分为三段：
 * 1. 已登记项目列表（支持滚动、别名展示、选中对勾与悬停改名/移除）
 * 2. 新建项目入口（本地弹原生选目录，远端或无原生框时行内输入路径）
 * 3. 无项目（对应 `cwd = undefined`，发消息后落入主机 `scratchDir`）
 */
import { Check, createLucideIcon, Folder, Trash2, X } from "lucide-react";
import { type KeyboardEvent, type ReactNode, type RefObject, useEffect, useState } from "react";
import { IconButton } from "../common/IconButton.tsx";
import { Input } from "../common/Input.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { isComposingKey } from "../keys.ts";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import { ChevronIcon } from "../transcript/chevron.tsx";
import type { DraftProjectOption } from "./draft-project-options.ts";
import { baseName, samePath } from "./sidebar-model.ts";

/** 按 Lucide 24x24 栅格构造右下角带角标的文件夹图标，统一文件夹外框几何。 */
function createCornerFolderIcon(
	name: string,
	cutoff: { readonly rightEnd: number; readonly bottomWidth: number },
	corner: readonly (readonly [string, Record<string, string>])[],
) {
	return createLucideIcon(name, [
		[
			"path",
			{
				d: `M22 ${cutoff.rightEnd}V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h${cutoff.bottomWidth}`,
				key: "folder-outline",
			},
		],
		...corner.map(([tag, attrs]) => [tag, attrs] as ["path", Record<string, string>]),
	]);
}

/** `folder-plus-corner` 图标（当前 `lucide-react` 1.72 尚未导出，按 Lucide 官方路径构造）。 */
const FolderPlusCorner = createCornerFolderIcon(
	"folder-plus-corner",
	{ rightEnd: 11.354, bottomWidth: 9.354 },
	[
		["path", { d: "M16 17h6", key: "1ook5g" }],
		["path", { d: "M19 14v6", key: "1ckrd5" }],
	],
);

/** `folder-x-corner` 图标：与 `FolderPlusCorner` 对齐的右下角 `×` 变体，用于「无项目」。 */
const FolderXCorner = createCornerFolderIcon("folder-x-corner", { rightEnd: 11, bottomWidth: 9 }, [
	["path", { d: "m17 15 5 5", key: "1w2j8r" }],
	["path", { d: "m22 15-5 5", key: "1x9k3p" }],
]);

export interface DraftProjectMenuProps {
	/** 弹出层容器引用，交给外层接入 `pageLayerStack` */
	popRef: RefObject<HTMLDivElement | null>;
	/** 是否处于展开状态 */
	isOpen: boolean;
	/** 当前选中的项目路径；缺省表示「无项目」 */
	cwd: string | undefined;
	/** 展示在胶囊上的项目名；缺省表示未关联项目 */
	cwdLabel: string | undefined;
	/** 归一化后的项目清单 */
	projects: readonly DraftProjectOption[];
	/** 当前主机是否本机（本机触发原生文件夹选择，远端触发行内路径输入） */
	isLocalHost: boolean;
	/** 切换展开或关闭 */
	onToggle: () => void;
	/** 关闭弹出菜单 */
	onClose: () => void;
	/** 统一键盘逃生键处理 */
	onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void;
	/** 选择项目或无项目 */
	onSelectCwd: (cwd: string | undefined) => void;
	/** 本机弹出目录选择 */
	onPickFolder: () => void;
	/** 手动输入路径新增项目 */
	onAddProjectPath?: (path: string) => Promise<void> | void;
	/** 从项目清单移除 */
	onRemoveProject?: (path: string) => Promise<void> | void;
}

export function DraftProjectMenu({
	popRef,
	isOpen,
	cwd,
	cwdLabel,
	projects,
	isLocalHost,
	onToggle,
	onClose,
	onKeyDown,
	onSelectCwd,
	onPickFolder,
	onAddProjectPath,
	onRemoveProject,
}: DraftProjectMenuProps): ReactNode {
	const { t } = useI18n();
	const [isAddingPath, setIsAddingPath] = useState(false);
	const [pathDraft, setPathDraft] = useState("");
	const [isBusy, setIsBusy] = useState(false);
	const [menuError, setMenuError] = useState<string | undefined>(undefined);

	useEffect(() => {
		if (!isOpen) {
			setIsAddingPath(false);
			setPathDraft("");
			setMenuError(undefined);
		}
	}, [isOpen]);

	const runMutation = async (work: () => Promise<void> | void): Promise<boolean> => {
		setIsBusy(true);
		setMenuError(undefined);
		try {
			await work();
			return true;
		} catch (failure) {
			setMenuError(failure instanceof Error ? failure.message : String(failure));
			return false;
		} finally {
			setIsBusy(false);
		}
	};

	const submitAddPath = async (): Promise<void> => {
		if (onAddProjectPath === undefined) {
			return;
		}
		const trimmed = pathDraft.trim();
		if (trimmed.length === 0) {
			return;
		}
		const ok = await runMutation(async () => await onAddProjectPath(trimmed));
		if (ok) {
			onClose();
		}
	};

	return (
		<div className="chip-wrap">
			<button
				type="button"
				className="chip"
				aria-label={t("empty.selectFolder")}
				aria-expanded={isOpen}
				onClick={onToggle}
			>
				{cwdLabel !== undefined ? <Folder size={ICON_SIZE.sm} /> : <FolderXCorner size={ICON_SIZE.sm} />}
				<span className="ell">{cwdLabel ?? t("empty.noProject")}</span>
				<ChevronIcon isOpen={isOpen} />
			</button>
			{isOpen ? (
				// biome-ignore lint/a11y/useSemanticElements: 三段式项目管理弹出菜单
				<div
					ref={popRef}
					className="chip-pop is-project"
					role="group"
					aria-label={t("empty.selectFolder")}
					onKeyDown={onKeyDown}
				>
					{projects.length > 0 ? (
						<>
							<div className="chip-pop-section chip-pop-list">
								{projects.map((project) => {
									const isSelected = cwd !== undefined && samePath(project.path, cwd);
									const label = project.name ?? (baseName(project.path) || project.path);
									return (
										<div key={project.path} className="chip-pop-row-wrap">
											<button
												type="button"
												title={project.path}
												className={isSelected ? "chip-pop-item is-on" : "chip-pop-item"}
												onClick={() => {
													onSelectCwd(project.path);
													onClose();
												}}
											>
												<span className="chip-pop-row">
													<Folder size={ICON_SIZE.sm} aria-hidden="true" />
													<span className="ell">{label}</span>
												</span>
											</button>
											{onRemoveProject === undefined ? null : (
												<div className="chip-pop-row-actions">
													<IconButton
														size="xs"
														aria-label={t("common.remove")}
														disabled={isBusy}
														onClick={(event) => {
															event.stopPropagation();
															void runMutation(async () => await onRemoveProject(project.path));
														}}
													>
														<Trash2 size={ICON_SIZE.sm} />
													</IconButton>
												</div>
											)}
										</div>
									);
								})}
							</div>
							<hr className="chip-pop-divider" />
						</>
					) : null}

					<div className="chip-pop-section">
						{isAddingPath && onAddProjectPath !== undefined ? (
							<form
								className="chip-pop-inline"
								onSubmit={(event) => {
									event.preventDefault();
									void submitAddPath();
								}}
							>
								<Input
									size="sm"
									className="chip-pop-inline-input"
									value={pathDraft}
									autoFocus
									placeholder={t("empty.projectPathPlaceholder")}
									aria-label={t("empty.newProject")}
									disabled={isBusy}
									onChange={(event) => setPathDraft(event.target.value)}
									onKeyDown={(event) => {
										if (event.key === "Escape" && !isComposingKey(event)) {
											event.preventDefault();
											event.stopPropagation();
											setIsAddingPath(false);
											setPathDraft("");
										}
									}}
								/>
								<IconButton size="xs" type="submit" aria-label={t("common.save")} disabled={isBusy}>
									<Check size={ICON_SIZE.sm} />
								</IconButton>
								<IconButton
									size="xs"
									aria-label={t("common.cancel")}
									onClick={() => {
										setIsAddingPath(false);
										setPathDraft("");
									}}
								>
									<X size={ICON_SIZE.sm} />
								</IconButton>
							</form>
						) : (
							<button
								type="button"
								className="chip-pop-item"
								onClick={() => {
									if (!isLocalHost && onAddProjectPath !== undefined) {
										setMenuError(undefined);
										setIsAddingPath(true);
										return;
									}
									onClose();
									onPickFolder();
								}}
							>
								<span className="chip-pop-row">
									<FolderPlusCorner size={ICON_SIZE.sm} aria-hidden="true" />
									<span className="ell">{t("empty.newProject")}</span>
								</span>
							</button>
						)}
					</div>

					<hr className="chip-pop-divider" />

					<div className="chip-pop-section">
						<button
							type="button"
							className={cwd === undefined ? "chip-pop-item is-on" : "chip-pop-item"}
							onClick={() => {
								onSelectCwd(undefined);
								onClose();
							}}
						>
							<span className="chip-pop-row">
								<FolderXCorner size={ICON_SIZE.sm} aria-hidden="true" />
								<span className="ell">{t("empty.noProject")}</span>
							</span>
							{cwd === undefined ? <Check size={ICON_SIZE.sm} aria-hidden="true" /> : null}
						</button>
					</div>

					{menuError === undefined ? null : <p className="chip-pop-error">{menuError}</p>}
				</div>
			) : null}
		</div>
	);
}
