/**
 * 控件原语的门面。
 *
 * 五个原语与它们的类型从这里一起出去，包外（`@facet/ui/primitives`）与包内都走这一份，
 * 免得每加一个原语就要在几个地方各加一行。样式在 `styles/primitives.css`。
 */
export type { ActionMenuItem, ActionMenuProps } from "./ActionMenu.tsx";
export { ActionMenu } from "./ActionMenu.tsx";
export type { BadgeProps, BadgeShape, BadgeVariant } from "./Badge.tsx";
export { Badge } from "./Badge.tsx";
export type { ButtonProps, ButtonSize, ButtonVariant } from "./Button.tsx";
export { Button } from "./Button.tsx";
export type { CheckboxProps } from "./Checkbox.tsx";
export { Checkbox } from "./Checkbox.tsx";
export type { ChipButtonProps } from "./ChipButton.tsx";
export { ChipButton } from "./ChipButton.tsx";
export type { DisclosureProps, DisclosureSize } from "./Disclosure.tsx";
export { Disclosure } from "./Disclosure.tsx";
export type { IconButtonProps, IconButtonSize, IconButtonVariant } from "./IconButton.tsx";
export { IconButton } from "./IconButton.tsx";
export type { InputProps, InputSize, InputVariant } from "./Input.tsx";
export { Input } from "./Input.tsx";
export type {
	ListRowAs,
	ListRowButtonProps,
	ListRowDivProps,
	ListRowItemProps,
	ListRowProps,
	ListRowSize,
	ListRowVariant,
} from "./ListRow.tsx";
export { ListRow } from "./ListRow.tsx";
export type { LoadingBarProps } from "./LoadingBar.tsx";
export { DEFAULT_BUSY_DELAY_MS, LoadingBar, useDelayedBusy } from "./LoadingBar.tsx";
export type { MenuItemProps, MenuItemTone } from "./MenuItem.tsx";
export { MenuItem } from "./MenuItem.tsx";
export type { PopoverProps } from "./Popover.tsx";
export { Popover } from "./Popover.tsx";
export type { PressButtonProps } from "./PressButton.tsx";
export { PressButton } from "./PressButton.tsx";
export type { SegmentedOption, SegmentedProps, SegmentedSize, SegmentedVariant } from "./Segmented.tsx";
export { Segmented } from "./Segmented.tsx";
export type {
	SplitButtonProps,
	SplitButtonRadius,
	SplitButtonSize,
	SplitButtonVariant,
} from "./SplitButton.tsx";
export { SplitButton } from "./SplitButton.tsx";
export type { StateNoteAlign, StateNoteProps, StateNoteTone } from "./StateNote.tsx";
export { StateNote } from "./StateNote.tsx";
export type { StatusDotProps, StatusDotTone } from "./StatusDot.tsx";
export { StatusDot } from "./StatusDot.tsx";
export type { SwitchProps } from "./Switch.tsx";
export { Switch } from "./Switch.tsx";
export type { ScrollAreaAxis, ScrollAreaProps, ScrollAreaScrollbar } from "./scroll-area.tsx";
export { ScrollArea, ScrollRow } from "./scroll-area.tsx";
export type { TabButtonProps } from "./TabButton.tsx";
export { TabButton } from "./TabButton.tsx";
export type { TextareaProps } from "./Textarea.tsx";
export { Textarea } from "./Textarea.tsx";
export type { UiLabels, UiLabelsProviderProps } from "./ui-labels.tsx";
export { DEFAULT_UI_LABELS, UiLabelsProvider, useUiLabels } from "./ui-labels.tsx";
export type { VirtualScrollAreaHandle, VirtualScrollAreaProps } from "./virtual-scroll-area.tsx";
export { VirtualScrollArea } from "./virtual-scroll-area.tsx";
