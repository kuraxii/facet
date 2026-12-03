/**
 * 引导页顶部的「项目选择器」胶囊与三段式弹出菜单。
 *
 * 菜单自上而下分为三段：
 * 1. 已登记项目列表（支持滚动、别名展示、选中对勾与悬停改名/移除）
 * 2. 新建项目入口（本地弹原生选目录，远端或无原生框时行内输入路径）
 * 3. 无项目（对应 `cwd = undefined`，发消息后落入主机 `scratchDir`）
 */
import { Check, Folder, FolderPlus, FolderX, Pencil, Trash2, X } from "lucide-react";
import { type KeyboardEvent, type ReactNode, type RefObject, useEffect, useState } from "react";
import { IconButton } from "../common/IconButton.tsx";
import { Input } from "../common/Input.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { isComposingKey } from "../keys.ts";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import { ChevronIcon } from "../transcript/chevron.tsx";
import type { DraftProjectOption } from "./draft-project-options.ts";
import { baseName, samePath } from "./sidebar-model.ts";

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
	/** 修改项目展示名 */
	onRenameProject?: (path: string, name: string | undefined) => Promise<void> | void;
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
	onRenameProject,
	onRemoveProject,
}: DraftProjectMenuProps): ReactNode {
	const { t } = useI18n();
	const [editingPath, setEditingPath] = useState<string | undefined>(undefined);
	const [renameDraft, setRenameDraft] = useState("");
	const [isAddingPath, setIsAddingPath] = useState(false);
	const [pathDraft, setPathDraft] = useState("");
	const [isBusy, setIsBusy] = useState(false);
	const [menuError, setMenuError] = useState<string | undefined>(undefined);

	useEffect(() => {
		if (!isOpen) {
			setEditingPath(undefined);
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

	const submitRename = async (): Promise<void> => {
		if (editingPath === undefined || onRenameProject === undefined) {
			return;
		}
		const target = editingPath;
		const trimmed = renameDraft.trim();
		const ok = await runMutation(
			async () => await onRenameProject(target, trimmed.length > 0 ? trimmed : undefined),
		);
		if (ok) {
			setEditingPath(undefined);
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
				className={cwdLabel !== undefined ? "chip is-selected" : "chip"}
				aria-label={t("empty.selectFolder")}
				aria-expanded={isOpen}
				onClick={onToggle}
			>
				{cwdLabel !== undefined ? <Folder size={ICON_SIZE.sm} /> : <FolderX size={ICON_SIZE.sm} />}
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
									if (editingPath !== undefined && samePath(editingPath, project.path)) {
										return (
											<form
												key={project.path}
												className="chip-pop-inline"
												onSubmit={(event) => {
													event.preventDefault();
													void submitRename();
												}}
											>
												<Input
													size="sm"
													className="chip-pop-inline-input"
													value={renameDraft}
													autoFocus
													placeholder={baseName(project.path) || project.path}
													aria-label={t("empty.projectName")}
													disabled={isBusy}
													onChange={(event) => setRenameDraft(event.target.value)}
													onKeyDown={(event) => {
														if (event.key === "Escape" && !isComposingKey(event)) {
															event.preventDefault();
															event.stopPropagation();
															setEditingPath(undefined);
														}
													}}
												/>
												<IconButton size="xs" type="submit" aria-label={t("common.save")} disabled={isBusy}>
													<Check size={ICON_SIZE.sm} />
												</IconButton>
												<IconButton
													size="xs"
													aria-label={t("common.cancel")}
													onClick={() => setEditingPath(undefined)}
												>
													<X size={ICON_SIZE.sm} />
												</IconButton>
											</form>
										);
									}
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
												{isSelected ? <Check size={ICON_SIZE.sm} aria-hidden="true" /> : null}
											</button>
											{onRenameProject !== undefined || onRemoveProject !== undefined ? (
												<div className="chip-pop-row-actions">
													{onRenameProject === undefined ? null : (
														<IconButton
															size="xs"
															aria-label={t("common.rename")}
															disabled={isBusy}
															onClick={(event) => {
																event.stopPropagation();
																setMenuError(undefined);
																setEditingPath(project.path);
																setRenameDraft(project.name ?? "");
															}}
														>
															<Pencil size={ICON_SIZE.sm} />
														</IconButton>
													)}
													{onRemoveProject === undefined ? null : (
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
													)}
												</div>
											) : null}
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
									<FolderPlus size={ICON_SIZE.sm} aria-hidden="true" />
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
								<FolderX size={ICON_SIZE.sm} aria-hidden="true" />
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
