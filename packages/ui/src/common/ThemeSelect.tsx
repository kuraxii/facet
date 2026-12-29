/**
 * 主题选择器：分组下拉、主题色片、输入过滤与键盘操作。
 *
 * 触发器与下拉层沿用设置页下拉的几何与层级约定；浮层 Portal 到 `document.body`，通过
 * `pageLayerStack` 参与 Escape 与外部点击的逐层收起。
 */
import { Check, ChevronDown, Search } from "@facet/ui-primitives/icons";
import {
	type CSSProperties,
	type ReactNode,
	useCallback,
	useEffect,
	useId,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { createPortal } from "react-dom";
import { mountPageLayer } from "../layer-dom.ts";
import { pageLayerStack, shouldHandleLayerEscape } from "../layer-stack.ts";
import { useModalDepth } from "../modal.tsx";
import { useOverlayPresence } from "../overlay-presence.ts";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import { Input } from "./Input.tsx";

/** 一个主题选项。 */
export interface ThemeSelectOption {
	/** 提交给 onChange 的值 */
	value: string;
	/** 显示名称 */
	label: string;
	/** 色片背景色，缺省时不画色片 */
	background?: string;
	/** 色片强调色 */
	accent?: string;
}

/** 一组主题选项。 */
export interface ThemeSelectGroup {
	/** 分组键 */
	key: string;
	/** 分组标题 */
	heading?: string;
	/** 组内选项 */
	options: readonly ThemeSelectOption[];
}

export interface ThemeSelectProps {
	/** 当前选中的值 */
	value: string;
	/** 分组选项 */
	groups: readonly ThemeSelectGroup[];
	/** 选中项变化 */
	onChange: (value: string) => void;
	/** 可访问名称 */
	ariaLabel: string;
	/** 搜索框占位文案 */
	searchPlaceholder: string;
	/** 无匹配结果文案 */
	emptyText: string;
	/** 是否禁用 */
	disabled?: boolean;
}

interface FlatOption {
	option: ThemeSelectOption;
	index: number;
}

function filterGroups(groups: readonly ThemeSelectGroup[], query: string): readonly ThemeSelectGroup[] {
	const keyword = query.trim().toLowerCase();
	if (keyword.length === 0) {
		return groups;
	}
	return groups
		.map((group) => ({
			...group,
			options: group.options.filter((option) => option.label.toLowerCase().includes(keyword)),
		}))
		.filter((group) => group.options.length > 0);
}

function flattenGroups(groups: readonly ThemeSelectGroup[]): readonly FlatOption[] {
	const result: FlatOption[] = [];
	for (const group of groups) {
		for (const option of group.options) {
			result.push({ option, index: result.length });
		}
	}
	return result;
}

function Swatch({ option }: { option: ThemeSelectOption }): ReactNode {
	if (option.background === undefined) {
		return null;
	}
	return (
		<span className="set-theme-swatch" style={{ background: option.background }} aria-hidden="true">
			<span className="set-theme-swatch-dot" style={{ background: option.accent ?? option.background }} />
		</span>
	);
}

export function ThemeSelect({
	value,
	groups,
	onChange,
	ariaLabel,
	searchPlaceholder,
	emptyText,
	disabled = false,
}: ThemeSelectProps): ReactNode {
	const rawId = useId();
	const cleanId = rawId.replace(/[^a-zA-Z0-9_-]/g, "");
	const listboxId = `theme-listbox-${cleanId}`;
	const anchorName = `--set-theme-anchor-${cleanId}`;
	const modalDepth = useModalDepth();

	const [open, setOpen] = useState(false);
	const presence = useOverlayPresence(open, "--dur-fast");
	const [query, setQuery] = useState("");
	const [highlightedIndex, setHighlightedIndex] = useState(-1);

	const triggerRef = useRef<HTMLButtonElement>(null);
	const menuRef = useRef<HTMLDivElement>(null);
	const listRef = useRef<HTMLDivElement>(null);
	const searchRef = useRef<HTMLInputElement>(null);
	const layerIdRef = useRef<symbol>(Symbol("theme-select"));
	const optionRefs = useRef<Map<number, HTMLButtonElement>>(new Map());

	const filteredGroups = useMemo(() => filterGroups(groups, query), [groups, query]);
	const flatOptions = useMemo(() => flattenGroups(filteredGroups), [filteredGroups]);
	const selected = useMemo(
		() => groups.flatMap((group) => group.options).find((option) => option.value === value),
		[groups, value],
	);

	const closeMenu = useCallback((restoreFocus: boolean): void => {
		setOpen(false);
		setQuery("");
		setHighlightedIndex(-1);
		if (restoreFocus) {
			triggerRef.current?.focus();
		}
	}, []);

	// 打开或过滤条件变化时把高亮放回当前选中项，没有选中项时落在第一项
	const [prevOpen, setPrevOpen] = useState(open);
	if (open !== prevOpen) {
		setPrevOpen(open);
		if (open) {
			const selectedIndex = flattenGroups(groups).findIndex((item) => item.option.value === value);
			setHighlightedIndex(Math.max(selectedIndex, 0));
		}
	}

	const [prevQuery, setPrevQuery] = useState(query);
	if (query !== prevQuery) {
		setPrevQuery(query);
		setHighlightedIndex(0);
	}

	useEffect(() => {
		if (!open) {
			return;
		}
		searchRef.current?.focus();
	}, [open]);

	useEffect(() => {
		if (!open || highlightedIndex < 0) {
			return;
		}
		optionRefs.current.get(highlightedIndex)?.scrollIntoView?.({ block: "nearest" });
	}, [highlightedIndex, open]);

	useLayoutEffect(() => {
		if (!open || disabled) {
			return;
		}
		const unmountLayer = mountPageLayer(
			{
				id: layerIdRef.current,
				kind: "popup",
				depth: modalDepth,
				onClose: () => closeMenu(true),
			},
			menuRef.current,
		);
		const onDocumentPointerDown = (event: PointerEvent): void => {
			if (!pageLayerStack.isTop(layerIdRef.current)) {
				return;
			}
			const target = event.target;
			if (!(target instanceof Node)) {
				return;
			}
			if (menuRef.current?.contains(target) === true || triggerRef.current?.contains(target) === true) {
				return;
			}
			closeMenu(false);
		};
		document.addEventListener("pointerdown", onDocumentPointerDown);
		return () => {
			document.removeEventListener("pointerdown", onDocumentPointerDown);
			unmountLayer();
		};
	}, [closeMenu, disabled, modalDepth, open]);

	if (disabled && open) {
		setOpen(false);
	}

	const pick = (nextValue: string): void => {
		closeMenu(true);
		if (nextValue !== value) {
			onChange(nextValue);
		}
	};

	const moveHighlight = (nextIndex: number): void => {
		if (nextIndex < 0 || nextIndex >= flatOptions.length) {
			return;
		}
		setHighlightedIndex(nextIndex);
	};

	const onMenuKeyDown = (event: React.KeyboardEvent<HTMLInputElement>): void => {
		if (event.key === "ArrowDown") {
			event.preventDefault();
			moveHighlight(highlightedIndex + 1);
			return;
		}
		if (event.key === "ArrowUp") {
			event.preventDefault();
			moveHighlight(highlightedIndex - 1);
			return;
		}
		if (event.key === "Home") {
			event.preventDefault();
			moveHighlight(0);
			return;
		}
		if (event.key === "End") {
			event.preventDefault();
			moveHighlight(flatOptions.length - 1);
			return;
		}
		if (event.key === "Enter") {
			event.preventDefault();
			const picked = flatOptions[highlightedIndex]?.option;
			if (picked !== undefined) {
				pick(picked.value);
			}
			return;
		}
		if (
			event.key === "Escape" &&
			shouldHandleLayerEscape(pageLayerStack, layerIdRef.current, event.defaultPrevented)
		) {
			event.preventDefault();
			event.stopPropagation();
			closeMenu(true);
		}
	};

	const activeOptionId =
		open && highlightedIndex >= 0 ? `${listboxId}-option-${highlightedIndex}` : undefined;

	const menuNode =
		presence.mounted && !disabled && typeof document !== "undefined"
			? createPortal(
					<div
						ref={menuRef}
						className="set-theme-menu menu-pop"
						data-closing={presence.closing ? "true" : undefined}
						style={{ positionAnchor: anchorName } as CSSProperties}
					>
						<div className="set-theme-search">
							<Search size={ICON_SIZE.md} className="set-theme-search-icon" aria-hidden="true" />
							<Input
								ref={searchRef}
								size="sm"
								variant="ghost"
								className="set-theme-search-input"
								value={query}
								placeholder={searchPlaceholder}
								aria-label={searchPlaceholder}
								onChange={(event) => setQuery(event.target.value)}
								onKeyDown={onMenuKeyDown}
							/>
						</div>
						<div
							ref={listRef}
							id={listboxId}
							role="listbox"
							aria-label={ariaLabel}
							className="set-theme-list"
						>
							{flatOptions.length === 0 ? (
								<p className="set-theme-empty">{emptyText}</p>
							) : (
								(() => {
									let optionIndex = 0;
									return filteredGroups.map((group) => (
										<div key={group.key} className="set-theme-group">
											{group.heading === undefined ? null : (
												<div className="set-theme-group-title">{group.heading}</div>
											)}
											{group.options.map((option) => {
												const index = optionIndex;
												optionIndex += 1;
												const isHighlighted = index === highlightedIndex;
												const isSelected = option.value === value;
												const classes = [
													"set-theme-option",
													isHighlighted ? "is-highlighted" : "",
													isSelected ? "is-selected" : "",
												]
													.filter(Boolean)
													.join(" ");
												return (
													<button
														key={option.value}
														ref={(element) => {
															if (element === null) {
																optionRefs.current.delete(index);
															} else {
																optionRefs.current.set(index, element);
															}
														}}
														type="button"
														id={`${listboxId}-option-${index}`}
														role="option"
														aria-selected={isSelected}
														className={classes}
														onMouseEnter={() => setHighlightedIndex(index)}
														onMouseDown={(event) => event.preventDefault()}
														onClick={() => pick(option.value)}
													>
														<Swatch option={option} />
														<span className="set-theme-option-label ell">{option.label}</span>
														{isSelected ? (
															<Check size={ICON_SIZE.md} className="set-theme-check" aria-hidden="true" />
														) : null}
													</button>
												);
											})}
										</div>
									));
								})()
							)}
						</div>
					</div>,
					document.body,
				)
			: null;

	return (
		<div className="set-theme-picker">
			<button
				ref={triggerRef}
				type="button"
				className="set-theme-trigger"
				style={{ anchorName } as CSSProperties}
				disabled={disabled}
				aria-label={ariaLabel}
				role="combobox"
				aria-haspopup="listbox"
				aria-expanded={open && !disabled}
				aria-controls={open && !disabled ? listboxId : undefined}
				aria-activedescendant={activeOptionId}
				onClick={() => {
					if (open) {
						closeMenu(false);
					} else {
						setOpen(true);
					}
				}}
				onKeyDown={(event) => {
					if (event.key === "Escape") {
						if (open) {
							event.preventDefault();
							closeMenu(true);
						}
						return;
					}
					if (event.key === "ArrowDown" || event.key === "ArrowUp") {
						event.preventDefault();
						if (!open) {
							setOpen(true);
							return;
						}
						moveHighlight(highlightedIndex + (event.key === "ArrowDown" ? 1 : -1));
					}
				}}
			>
				{selected === undefined ? null : <Swatch option={selected} />}
				<span className="set-theme-trigger-label ell">{selected?.label ?? value}</span>
				<ChevronDown size={ICON_SIZE.md} className="set-theme-trigger-icon" aria-hidden="true" />
			</button>
			{menuNode}
		</div>
	);
}
