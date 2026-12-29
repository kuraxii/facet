/**
 * 系统字体只读选择器（combobox 按钮 + 可滚动字体预览下拉）。
 *
 * - 不可编辑输入，点击或按键盘展开列表选择；
 * - 首项始终展示默认文案（如「默认」），对应空串配置；默认值在触发按钮上直接以常规前景色显示，不虚化；
 * - 每一行以其自身字体渲染名称（默认项与纯符号字体除外），右侧用对勾标出当前选中项；
 * - 支持上下键、首字母跳选（只滚菜单容器，不连带滚动设置页）、Enter/Space 确认、Escape 仅收起浮层；
 * - 下拉层 Portal 到 `document.body`，使用 CSS 锚点定位并接入 `pageLayerStack`。
 */
import { Check, ChevronDown } from "@facet/ui-primitives/icons";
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
import { buildUiFontFamily } from "../styles/font-families.ts";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import { findTypeaheadFontIndex, isSymbolFontFamily } from "./font-suggestions.ts";
import { scrollChildIntoView } from "./scroll-reveal.ts";

/** 字体选择器参数。 */
export interface FontAutocompleteProps {
	/** 当前已选字体值（空串表示默认/继承） */
	readonly value: string;
	/** 可选字体族名列表 */
	readonly suggestions: readonly string[];
	/** 选中项变化回调 */
	readonly onChange: (value: string) => void;
	/** 列表首项及触发器默认态展示文案 */
	readonly defaultOptionLabel: string;
	/** 可访问名称 */
	readonly ariaLabel?: string;
	/** 是否禁用 */
	readonly disabled?: boolean;
	/** 展开前触发按需拉取系统字体 */
	readonly onRequestSuggestions?: () => void;
	/** 高亮某项时实时预览（关闭或取消时传入 `null` 恢复） */
	readonly onPreviewFontFamily?: (font: string | null) => void;
}

function fontPreviewStyle(font: string): CSSProperties | undefined {
	if (font.length === 0 || isSymbolFontFamily(font)) {
		return undefined;
	}
	return { fontFamily: buildUiFontFamily(font) };
}

/** 只读系统字体选择器（支持自身字体渲染、键盘导航与实时预览）。 */
export function FontAutocomplete({
	value,
	suggestions,
	onChange,
	defaultOptionLabel,
	ariaLabel,
	disabled = false,
	onRequestSuggestions,
	onPreviewFontFamily,
}: FontAutocompleteProps): ReactNode {
	const rawId = useId();
	const cleanId = rawId.replace(/[^a-zA-Z0-9_-]/g, "");
	const listboxId = `font-listbox-${cleanId}`;
	const anchorName = `--set-font-anchor-${cleanId}`;
	const modalDepth = useModalDepth();

	const [open, setOpen] = useState(false);
	const presence = useOverlayPresence(open, "--dur-fast");
	const [highlightedIndex, setHighlightedIndex] = useState(-1);

	const triggerRef = useRef<HTMLButtonElement>(null);
	const menuRef = useRef<HTMLDivElement>(null);
	const listRef = useRef<HTMLDivElement>(null);
	const layerIdRef = useRef<symbol>(Symbol("font-autocomplete"));
	const previewRef = useRef(onPreviewFontFamily);
	const hasActivePreviewRef = useRef(false);
	const pendingKeyboardScrollRef = useRef(false);

	useEffect(() => {
		previewRef.current = onPreviewFontFamily;
	}, [onPreviewFontFamily]);

	// 组件卸载时确保清理残留的实时预览
	useEffect(
		() => () => {
			if (hasActivePreviewRef.current) {
				hasActivePreviewRef.current = false;
				previewRef.current?.(null);
			}
		},
		[],
	);

	if (disabled && open) {
		setOpen(false);
	}

	const allSuggestions = useMemo(() => ["", ...suggestions.filter((font) => font.length > 0)], [suggestions]);

	const trimmedValue = value.trim();
	const selectedIndex = useMemo(() => {
		return Math.max(allSuggestions.indexOf(trimmedValue), 0);
	}, [allSuggestions, trimmedValue]);

	// 每次展开时将高亮定位到当前选中项
	const [prevOpen, setPrevOpen] = useState(open);
	if (open !== prevOpen) {
		setPrevOpen(open);
		if (!open) {
			setHighlightedIndex(-1);
		} else {
			setHighlightedIndex(selectedIndex);
			pendingKeyboardScrollRef.current = true;
		}
	}

	// 将键盘高亮或初始选中行带入列表可视区域，不滚动外层设置容器
	useEffect(() => {
		if (!open || !pendingKeyboardScrollRef.current || highlightedIndex < 0) {
			return;
		}
		pendingKeyboardScrollRef.current = false;
		scrollChildIntoView(listRef.current, highlightedIndex);
	}, [highlightedIndex, open]);

	// 打开并高亮某项时驱动预览，关掉或禁用时还原
	useEffect(() => {
		if (!open || disabled || highlightedIndex < 0) {
			if (hasActivePreviewRef.current) {
				hasActivePreviewRef.current = false;
				previewRef.current?.(null);
			}
			return;
		}
		const hoveredFont = allSuggestions[highlightedIndex];
		if (hoveredFont !== undefined) {
			hasActivePreviewRef.current = true;
			previewRef.current?.(hoveredFont);
		}
	}, [allSuggestions, disabled, highlightedIndex, open]);

	const closeMenu = useCallback((restoreFocus: boolean): void => {
		setOpen(false);
		if (restoreFocus) {
			triggerRef.current?.focus();
		}
	}, []);

	const pickOption = useCallback(
		(nextValue: string): void => {
			hasActivePreviewRef.current = false;
			setOpen(false);
			if (nextValue !== trimmedValue) {
				onChange(nextValue);
			}
			triggerRef.current?.focus();
		},
		[onChange, trimmedValue],
	);

	// 接入页面层级栈，协调弹窗内 Escape 逐层关闭与外部点击收起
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

	const openMenu = (): void => {
		if (disabled) {
			return;
		}
		onRequestSuggestions?.();
		setOpen(true);
	};

	const moveHighlight = (nextIndex: number): void => {
		if (nextIndex < 0 || nextIndex >= allSuggestions.length) {
			return;
		}
		pendingKeyboardScrollRef.current = true;
		setHighlightedIndex(nextIndex);
	};

	const triggerLabel = trimmedValue.length > 0 ? trimmedValue : defaultOptionLabel;
	const activeOptionId =
		open && highlightedIndex >= 0 ? `${listboxId}-option-${highlightedIndex}` : undefined;

	const menuNode =
		presence.mounted && !disabled && typeof document !== "undefined"
			? createPortal(
					<div
						ref={menuRef}
						className="set-font-menu menu-pop"
						data-closing={presence.closing ? "true" : undefined}
						style={{ positionAnchor: anchorName } as CSSProperties}
					>
						<div
							ref={listRef}
							id={listboxId}
							role="listbox"
							aria-label={ariaLabel}
							className="set-font-list"
							onKeyDown={(event) => {
								if (
									event.key === "Escape" &&
									shouldHandleLayerEscape(pageLayerStack, layerIdRef.current, event.defaultPrevented)
								) {
									event.preventDefault();
									closeMenu(true);
								}
							}}
						>
							{allSuggestions.map((font, index) => {
								const isDefaultOption = font.length === 0;
								const displayLabel = isDefaultOption ? defaultOptionLabel : font;
								const isHighlighted = index === highlightedIndex;
								const isSelected = index === selectedIndex;
								const optionClass = [
									"set-font-option",
									isHighlighted ? "is-highlighted" : "",
									isSelected ? "is-selected" : "",
								]
									.filter(Boolean)
									.join(" ");
								return (
									<button
										key={isDefaultOption ? "__default__" : font}
										type="button"
										id={`${listboxId}-option-${index}`}
										role="option"
										aria-selected={isHighlighted}
										className={optionClass}
										onMouseDown={(event) => event.preventDefault()}
										onMouseEnter={() => setHighlightedIndex(index)}
										onClick={() => pickOption(font)}
									>
										<span className="set-font-option-label ell" style={fontPreviewStyle(font)}>
											{displayLabel}
										</span>
										{isSelected ? (
											<Check size={ICON_SIZE.md} className="set-font-check" aria-hidden="true" />
										) : null}
									</button>
								);
							})}
						</div>
					</div>,
					document.body,
				)
			: null;

	return (
		<div className="set-font-picker">
			<button
				ref={triggerRef}
				type="button"
				className="set-font-trigger"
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
						openMenu();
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
					if (event.key === "ArrowDown") {
						event.preventDefault();
						if (!open) {
							openMenu();
							return;
						}
						moveHighlight(Math.min(highlightedIndex + 1, allSuggestions.length - 1));
						return;
					}
					if (event.key === "ArrowUp") {
						event.preventDefault();
						if (!open) {
							openMenu();
							return;
						}
						moveHighlight(Math.max(highlightedIndex - 1, 0));
						return;
					}
					if (event.key === "Home" && open) {
						event.preventDefault();
						moveHighlight(0);
						return;
					}
					if (event.key === "End" && open) {
						event.preventDefault();
						moveHighlight(allSuggestions.length - 1);
						return;
					}
					if (event.key === "Enter" || event.key === " ") {
						event.preventDefault();
						if (!open) {
							openMenu();
							return;
						}
						const picked = allSuggestions[highlightedIndex];
						if (picked !== undefined) {
							pickOption(picked);
						}
						return;
					}
					if (open && event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
						const matched = findTypeaheadFontIndex(
							allSuggestions,
							event.key,
							defaultOptionLabel,
							highlightedIndex,
						);
						if (matched >= 0) {
							event.preventDefault();
							moveHighlight(matched);
						}
					}
				}}
			>
				<span className="set-font-trigger-label ell">{triggerLabel}</span>
				<ChevronDown size={ICON_SIZE.md} className="set-font-trigger-icon" aria-hidden="true" />
			</button>
			{menuNode}
		</div>
	);
}
