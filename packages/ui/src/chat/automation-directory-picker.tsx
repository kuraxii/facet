/**
 * 自动化编辑器的目标目录选择器。
 *
 * 触发器显示当前项目名或路径；弹出菜单支持搜索项目清单、点选项目、在菜单底部「添加项目」
 * （本机弹原生目录选择并登记，缺选择器时行内输入路径）；菜单外的「选择路径」按钮在编辑器里，
 * 只挑目录不改项目清单。
 */
import { Check, Folder, Plus, Search } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useCallback, useLayoutEffect, useRef, useState } from "react";
import { IconButton } from "../common/IconButton.tsx";
import { Input } from "../common/Input.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { isComposingKey } from "../keys.ts";
import { mountPageLayer } from "../layer-dom.ts";
import { pageLayerStack, shouldHandleLayerEscape } from "../layer-stack.ts";
import { useModalDepth } from "../modal.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import { ChevronIcon } from "../transcript/chevron.tsx";
import type { DraftProjectOption } from "./draft-project-options.ts";
import { samePath } from "./sidebar-model.ts";

/** 目标目录选择器参数。 */
export interface AutomationDirectoryPickerProps {
	/** 当前目录路径；空串表示还没选 */
	value: string;
	/** 已登记项目清单 */
	projects: readonly DraftProjectOption[];
	/** 提交中或不可改动 */
	disabled?: boolean;
	/** 选中项目或路径 */
	onChange: (path: string) => void;
	/** 本机弹出目录选择；取消返回 undefined */
	pickFolder?: () => Promise<string | undefined>;
	/** 把目录登记为项目并返回规范化路径 */
	addProject?: (path: string) => Promise<string>;
	/** 新增项目后重新读取项目清单 */
	onProjectsChanged?: () => void | Promise<void>;
}

export function AutomationDirectoryPicker({
	value,
	projects,
	disabled = false,
	onChange,
	pickFolder,
	addProject,
	onProjectsChanged,
}: AutomationDirectoryPickerProps): ReactNode {
	const { t } = useI18n();
	const depth = useModalDepth();
	const [isOpen, setIsOpen] = useState(false);
	const [query, setQuery] = useState("");
	const [isAddingPath, setIsAddingPath] = useState(false);
	const [pathDraft, setPathDraft] = useState("");
	const [busy, setBusy] = useState(false);
	const [menuError, setMenuError] = useState<string | undefined>(undefined);
	const wrapRef = useRef<HTMLDivElement>(null);
	const popRef = useRef<HTMLDivElement>(null);
	const layerIdRef = useRef<symbol>(Symbol("automation-dir-pop"));

	const closeMenu = useCallback((): void => {
		setIsOpen(false);
		setQuery("");
		setIsAddingPath(false);
		setPathDraft("");
		setMenuError(undefined);
	}, []);

	useLayoutEffect(() => {
		if (!isOpen) {
			return;
		}
		const unmountLayer = mountPageLayer(
			{ id: layerIdRef.current, kind: "popup", depth, onClose: closeMenu },
			popRef.current,
		);
		const onPointerDown = (event: PointerEvent): void => {
			if (!pageLayerStack.isTop(layerIdRef.current)) {
				return;
			}
			if (event.target instanceof Node && wrapRef.current?.contains(event.target)) {
				return;
			}
			closeMenu();
		};
		document.addEventListener("pointerdown", onPointerDown);
		return () => {
			document.removeEventListener("pointerdown", onPointerDown);
			unmountLayer();
		};
	}, [closeMenu, depth, isOpen]);

	const normalized = value.trim();
	const currentProject = projects.find((item) => samePath(item.path, normalized));
	const label =
		normalized.length === 0
			? t("settings.automationsPage.selectDirectory")
			: (currentProject?.name ?? normalized);
	const keyword = query.trim().toLowerCase();
	const filtered = projects.filter((item) => {
		if (keyword.length === 0) {
			return true;
		}
		const name = item.name ?? "";
		return name.toLowerCase().includes(keyword) || item.path.toLowerCase().includes(keyword);
	});
	const hasCustomPath = normalized.length > 0 && currentProject === undefined;

	const pickProject = (path: string): void => {
		onChange(path);
		closeMenu();
	};

	const handleAddProject = async (): Promise<void> => {
		if (pickFolder === undefined) {
			setIsAddingPath(true);
			return;
		}
		setBusy(true);
		setMenuError(undefined);
		try {
			const picked = await pickFolder();
			if (picked === undefined) {
				return;
			}
			const registered = addProject === undefined ? picked : await addProject(picked);
			await onProjectsChanged?.();
			pickProject(registered);
		} catch (failure) {
			setMenuError(failure instanceof Error ? failure.message : String(failure));
		} finally {
			setBusy(false);
		}
	};

	const submitAddPath = async (): Promise<void> => {
		const trimmed = pathDraft.trim();
		if (trimmed.length === 0) {
			return;
		}
		setBusy(true);
		setMenuError(undefined);
		try {
			const registered = addProject === undefined ? trimmed : await addProject(trimmed);
			await onProjectsChanged?.();
			pickProject(registered);
		} catch (failure) {
			setMenuError(failure instanceof Error ? failure.message : String(failure));
		} finally {
			setBusy(false);
		}
	};

	const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
		if (
			event.key === "Escape" &&
			shouldHandleLayerEscape(pageLayerStack, layerIdRef.current, event.defaultPrevented)
		) {
			event.preventDefault();
			event.stopPropagation();
			closeMenu();
		}
	};

	return (
		<div className="auto-dir-field" ref={wrapRef}>
			<button
				type="button"
				className="auto-dir-trigger"
				aria-label={t("settings.automationsPage.directory")}
				aria-expanded={isOpen}
				disabled={disabled}
				onClick={() => {
					setIsOpen((open) => !open);
					setMenuError(undefined);
				}}
			>
				<Folder size={ICON_SIZE.sm} aria-hidden="true" />
				<span className={normalized.length === 0 ? "ell auto-dir-placeholder" : "ell"}>{label}</span>
				<ChevronIcon isOpen={isOpen} />
			</button>

			{isOpen ? (
				// biome-ignore lint/a11y/useSemanticElements: 项目与路径的搜索选择弹出菜单
				<div
					ref={popRef}
					className="chip-pop auto-dir-pop"
					role="group"
					aria-label={t("settings.automationsPage.directory")}
					onKeyDown={handleKeyDown}
				>
					<div className="auto-dir-search">
						<Search size={ICON_SIZE.sm} aria-hidden="true" />
						<Input
							variant="ghost"
							size="sm"
							value={query}
							autoFocus
							disabled={busy}
							aria-label={t("settings.automationsPage.searchProjects")}
							placeholder={t("settings.automationsPage.searchProjects")}
							onChange={(event) => setQuery(event.target.value)}
						/>
					</div>

					<div className="chip-pop-section chip-pop-list">
						{hasCustomPath ? (
							<button
								type="button"
								title={normalized}
								className="chip-pop-item is-on"
								onClick={() => pickProject(normalized)}
							>
								<span className="chip-pop-row">
									<Folder size={ICON_SIZE.sm} aria-hidden="true" />
									<span className="ell">{normalized}</span>
								</span>
								<Check size={ICON_SIZE.sm} aria-hidden="true" />
							</button>
						) : null}
						{filtered.map((project) => {
							const selected = normalized.length > 0 && samePath(project.path, normalized);
							return (
								<button
									key={project.path}
									type="button"
									title={project.path}
									className={selected ? "chip-pop-item is-on" : "chip-pop-item"}
									onClick={() => pickProject(project.path)}
								>
									<span className="chip-pop-row">
										<Folder size={ICON_SIZE.sm} aria-hidden="true" />
										<span className="ell">{project.name ?? project.path}</span>
									</span>
									{selected ? <Check size={ICON_SIZE.sm} aria-hidden="true" /> : null}
								</button>
							);
						})}
						{!hasCustomPath && filtered.length === 0 ? (
							<p className="chip-pop-empty">{t("settings.automationsPage.noProjects")}</p>
						) : null}
					</div>

					<hr className="chip-pop-divider" />

					<div className="chip-pop-section">
						{isAddingPath ? (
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
									disabled={busy}
									placeholder={t("empty.projectPathPlaceholder")}
									aria-label={t("settings.automationsPage.addProject")}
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
								<IconButton size="xs" type="submit" aria-label={t("common.save")} disabled={busy}>
									<Check size={ICON_SIZE.sm} />
								</IconButton>
							</form>
						) : (
							<button
								type="button"
								className="chip-pop-item"
								disabled={busy}
								onClick={() => void handleAddProject()}
							>
								<span className="chip-pop-row">
									<Plus size={ICON_SIZE.sm} aria-hidden="true" />
									<span className="ell">{t("settings.automationsPage.addProject")}</span>
								</span>
							</button>
						)}
					</div>

					{menuError === undefined ? null : <p className="chip-pop-error">{menuError}</p>}
				</div>
			) : null}
		</div>
	);
}
