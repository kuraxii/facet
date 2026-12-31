/**
 * 界面组件的对外出口。
 *
 * 组件只消费数据侧的投影结果，不接触连接与状态归约，Web 端与桌面端共用同一套。
 */

export type { ResolvedAppearance } from "@facet/protocol";
export { resolveAppearance } from "@facet/protocol";
export type { AcpConfigChipsProps } from "./chat/AcpConfigChips.tsx";
export { AcpConfigChips } from "./chat/AcpConfigChips.tsx";
export type { AgentsSwitcherProps } from "./chat/AgentsSwitcher.tsx";
export { AgentsSwitcher } from "./chat/AgentsSwitcher.tsx";
export {
	agentIdOf,
	capabilitiesOf,
	filterSessionsByAgent,
	groupConfigChoices,
	parseCommandArgs,
	resolveAgentSelection,
} from "./chat/agents-model.ts";
export { AutomationsPage } from "./chat/automations-page.tsx";
export { AutomationsSection } from "./chat/automations-section.tsx";
export type { ChatOutlineProps } from "./chat/ChatOutline.tsx";
export { ChatOutline } from "./chat/ChatOutline.tsx";
export type { ComposerAttachment, ComposerProps } from "./chat/Composer.tsx";
export { Composer } from "./chat/Composer.tsx";
export type { ContextPopoverProps } from "./chat/ContextPopover.tsx";
export { ContextPopover } from "./chat/ContextPopover.tsx";
export type { ContextRefChipsProps } from "./chat/ContextRefChips.tsx";
export { ContextRefChips } from "./chat/ContextRefChips.tsx";
export type { ContextRingProps, UsageLevel } from "./chat/ContextRing.tsx";
export { ContextRing, formatTokens, usageLabel, usageLevel } from "./chat/ContextRing.tsx";
export type { OutlinePrompt } from "./chat/chat-outline.ts";
export {
	mergeOutlineTurns,
	OUTLINE_GROUP_SIZE,
	OUTLINE_MIN_ITEMS,
	OUTLINE_RECENT_LIMIT,
	outlineIsActive,
	outlinePrompts,
} from "./chat/chat-outline.ts";
export {
	filterCommands,
	isFacetCommand,
	parseCommand,
	SOURCE_LABEL_KEYS,
	sourceLabelKey,
} from "./chat/command-palette.ts";
export type { ContextRefLabel } from "./chat/context-ref-label.ts";
export { formatContextRef } from "./chat/context-ref-label.ts";
export type { DraftHostOption, DraftProjectOption, DraftSelectorsProps } from "./chat/DraftSelectors.tsx";
export { DraftSelectors } from "./chat/DraftSelectors.tsx";
export type {
	DraftContextMemory,
	DraftContextStorage,
	DraftContextStore,
	DraftSelectionOptions,
	DraftSelectionTarget,
} from "./chat/draft-context.ts";
export {
	matchDraftContext,
	readDraftContextStore,
	updateEndpointDraftMemory,
	writeDraftContextStore,
} from "./chat/draft-context.ts";
export { resolveProjectDisplayName } from "./chat/draft-project-options.ts";
export {
	type DraftWorktreeIntent,
	type DraftWorktreeOption,
	deriveDraftWorktreeOptions,
	formatWorktreeShortLabel,
	resolveEffectiveWorktreeIntent,
	resolveSessionTargetFromIntent,
} from "./chat/draft-worktree-options.ts";
export type { EmptyComposerProps } from "./chat/EmptyComposer.tsx";
export { EmptyComposer } from "./chat/EmptyComposer.tsx";
export { ExtensionPromptCard } from "./chat/ExtensionPromptCard.tsx";
export {
	ExtensionStatusBar,
	type ExtensionStatusBarProps,
	ExtensionWidgetList,
	type ExtensionWidgetListProps,
} from "./chat/ExtensionSurface.tsx";
export type { HostListState, HostListStorage, SavedHost } from "./chat/host-list.ts";
export {
	endpointLabel,
	hasEndpoint,
	normalizeEndpoint,
	readHostList,
	writeHostList,
} from "./chat/host-list.ts";
export type { HostNodePhase, HostNodeState } from "./chat/host-node-dot.ts";
export type { InboxCardProps } from "./chat/InboxCard.tsx";
export { InboxCard } from "./chat/InboxCard.tsx";
export { PROJECT_BADGE_TONE_COUNT, projectBadgeTone, projectMonogram } from "./chat/inbox-badges.ts";
export type {
	CachedOfflineTask,
	HostSessionFeed,
	InboxBuildInput,
	InboxData,
	SessionKey,
	SidebarSettledItem,
	SidebarTaskCard,
	TaskAttentionState,
} from "./chat/inbox-model.ts";
export { buildInbox, deriveAttention, sessionKeyOf } from "./chat/inbox-model.ts";
export type { InboxSearchEntry, InboxSearchInput } from "./chat/inbox-search.ts";
export { collectInboxProjects, searchInboxEntries } from "./chat/inbox-search.ts";
export {
	type MentionDirEntry,
	resolveMentionOpenTarget,
	resolveRelativeDirectory,
} from "./chat/mention-path.ts";
export { createRefId, ensureContextRefId, sameTextMentions } from "./chat/mention-refs.ts";
export type { NewSessionViewProps } from "./chat/NewSessionView.tsx";
export { NewSessionView } from "./chat/NewSessionView.tsx";
export type { ProviderDialogProps } from "./chat/ProviderDialog.tsx";
export { ProviderDialog } from "./chat/ProviderDialog.tsx";
export type { ParsedPairingLink } from "./chat/pairing-link.ts";
export {
	formatPairingLink,
	PAIRING_LINK_SCHEME,
	parsePairingLink,
	parseRemotePort,
} from "./chat/pairing-link.ts";
export { PluginIcon } from "./chat/plugin-icon.tsx";
export { PluginPageView, type PluginPageViewProps } from "./chat/plugin-page-view.tsx";
export type { PluginsDataSource } from "./chat/plugins-data-source.ts";
export {
	buildPluginHostCss,
	injectPluginBridgeIntoHtml,
	MAX_PINNED_SIDEBAR_PLUGINS,
	PLUGIN_BRIDGE_PROTOCOL,
	PLUGIN_THEME_TOKEN_NAMES,
	parsePluginBridgeRequest,
	partitionSidebarPlugins,
	type SidebarPluginPageItem,
	type SidebarPluginPartition,
} from "./chat/plugins-model.ts";
export { PluginsPage, type PluginsPageProps } from "./chat/plugins-page.tsx";
export type { QueueStripProps } from "./chat/QueueStrip.tsx";
export { QueueStrip } from "./chat/QueueStrip.tsx";
export type {
	QuoteComposerTarget,
	QuoteSelectionInput,
	QuoteTargetSelection,
} from "./chat/quote.ts";
export {
	buildQuoteRef,
	extractQuoteSourceFromElement,
	normalizeQuoteText,
} from "./chat/quote.ts";
export type { RemoteAccessControllerProps } from "./chat/RemoteAccessSection.tsx";
export { RemoteAccessSection } from "./chat/RemoteAccessSection.tsx";
export type { ComposerHandle } from "./chat/rich-editor/ComposerEditor.tsx";
export type { SessionSearchProps } from "./chat/SessionSearch.tsx";
export { SessionSearch } from "./chat/SessionSearch.tsx";
export type { SessionSidebarProps } from "./chat/SessionSidebar.tsx";
export { SessionSidebar } from "./chat/SessionSidebar.tsx";
export type { SessionStatsChipProps } from "./chat/SessionStatsPopover.tsx";
export { SessionStatsChip } from "./chat/SessionStatsPopover.tsx";
export type { McpProjectChoice } from "./chat/SettingsMcpSection.tsx";
export type {
	AutomationsDataSource,
	SettingsDataSource,
	SettingsHostManager,
	SettingsHostOption,
	SettingsPageProps,
	SettingsSection,
} from "./chat/SettingsPage.tsx";
export { SettingsPage } from "./chat/SettingsPage.tsx";
export type { SettledDrawerProps } from "./chat/SettledDrawer.tsx";
export { SettledDrawer } from "./chat/SettledDrawer.tsx";
export type { SshPasswordDialogProps } from "./chat/SshPasswordDialog.tsx";
export { SshPasswordDialog } from "./chat/SshPasswordDialog.tsx";
export type { SteeringMessagesProps } from "./chat/SteeringMessages.tsx";
export { SteeringMessages } from "./chat/SteeringMessages.tsx";
export type {
	AlignedContextBreakdown,
	AlignedContextCategory,
	SessionTelemetry,
} from "./chat/session-telemetry.ts";
export {
	alignContextBreakdown,
	computeSessionTelemetry,
	estimateStreamingTps,
	formatTelemetryCost,
	formatTelemetryDuration,
	messageTps,
} from "./chat/session-telemetry.ts";
export type { ArchivedSectionProps, ArchivedSessionRow } from "./chat/settings-archived-section.tsx";
export { ArchivedSection } from "./chat/settings-archived-section.tsx";
export type { SidebarHeaderProps } from "./chat/sidebar-header.tsx";
export { SidebarHeader } from "./chat/sidebar-header.tsx";
export type { SidebarSession } from "./chat/sidebar-model.ts";
export {
	baseName,
	isScratchCwd,
	recentSessionCwds,
	samePath,
	sessionTitle,
	shortTime,
} from "./chat/sidebar-model.ts";
export type { ActivePluginPageRef } from "./chat/sidebar-plugin-actions.tsx";
export {
	clampSidebarWidth,
	normalizeSettledHeight,
	readSettledHeight,
	readSidebarCollapsed,
	readSidebarWidth,
	SIDEBAR_DEFAULT_WIDTH,
	SIDEBAR_MAX_WIDTH,
	SIDEBAR_MIN_WIDTH,
	SIDEBAR_WIDTH_BOUNDS,
	type SidebarStorage,
	writeSettledHeight,
	writeSidebarCollapsed,
	writeSidebarWidth,
} from "./chat/sidebar-state.ts";
export {
	DEFAULT_UI_SCALE,
	normalizeUiScale,
	stepUiScale,
	UI_SCALE_STEPS,
} from "./chat/ui-scale.ts";
export type { ScrollEdges, ScrollRestore, StickToBottom } from "./chat/use-stick-to-bottom.ts";
export { useStickToBottom } from "./chat/use-stick-to-bottom.ts";
export type { ActionMenuItem, ActionMenuProps } from "./common/ActionMenu.tsx";
export { ActionMenu } from "./common/ActionMenu.tsx";
export type { BadgeProps, BadgeShape, BadgeVariant } from "./common/Badge.tsx";
export { Badge } from "./common/Badge.tsx";
export type { ButtonProps, ButtonSize, ButtonVariant } from "./common/Button.tsx";
export { Button } from "./common/Button.tsx";
export type { CheckboxProps } from "./common/Checkbox.tsx";
export { Checkbox } from "./common/Checkbox.tsx";
export type { ConfirmDialogProps, ConfirmDialogTone } from "./common/ConfirmDialog.tsx";
export { ConfirmDialog } from "./common/ConfirmDialog.tsx";
export type { FileCommentPopoverProps, FileCommentTarget } from "./common/FileCommentPopover.tsx";
export { FileCommentPopover } from "./common/FileCommentPopover.tsx";
export type {
	FileMenuContext,
	FileSelectionOverlayController,
	FileSelectionOverlaysProps,
	FileSelectionSpan,
} from "./common/FileSelectionOverlays.tsx";
export { FileSelectionOverlays } from "./common/FileSelectionOverlays.tsx";
export type { FloatingActionItem, FloatingActionMenuProps } from "./common/FloatingActionMenu.tsx";
export { FloatingActionMenu } from "./common/FloatingActionMenu.tsx";
export type { FontAutocompleteProps } from "./common/FontAutocomplete.tsx";
export { FontAutocomplete } from "./common/FontAutocomplete.tsx";
export {
	FACET_FILE_DRAG_MIME,
	isSupportedImageFile,
	partitionDroppedFiles,
	resolveComposerFilePath,
} from "./common/file-drag.ts";
export type { FloatingPoint, PlacedPosition } from "./common/floating-position.ts";
export { useElementContextMenu } from "./common/floating-position.ts";
export type { IconButtonProps, IconButtonSize, IconButtonVariant } from "./common/IconButton.tsx";
export { IconButton } from "./common/IconButton.tsx";
export type { InputProps, InputSize, InputVariant } from "./common/Input.tsx";
export { Input } from "./common/Input.tsx";
export type {
	ListRowAs,
	ListRowButtonProps,
	ListRowDivProps,
	ListRowItemProps,
	ListRowProps,
	ListRowSize,
	ListRowVariant,
} from "./common/ListRow.tsx";
export { ListRow } from "./common/ListRow.tsx";
export type { LoadingBarProps } from "./common/LoadingBar.tsx";
export { DEFAULT_BUSY_DELAY_MS, LoadingBar, useDelayedBusy } from "./common/LoadingBar.tsx";
export type { MenuItemProps, MenuItemTone } from "./common/MenuItem.tsx";
export { MenuItem } from "./common/MenuItem.tsx";
export type { PopoverProps } from "./common/Popover.tsx";
export { Popover } from "./common/Popover.tsx";
export type { PromptDialogProps } from "./common/PromptDialog.tsx";
export { PromptDialog } from "./common/PromptDialog.tsx";
export type { SelectionActionPillItem, SelectionActionPillProps } from "./common/SelectionActionPill.tsx";
export { SelectionActionPill } from "./common/SelectionActionPill.tsx";
export type {
	SplitButtonProps,
	SplitButtonRadius,
	SplitButtonSize,
	SplitButtonVariant,
} from "./common/SplitButton.tsx";
export { SplitButton } from "./common/SplitButton.tsx";
export type { StateNoteAlign, StateNoteProps, StateNoteTone } from "./common/StateNote.tsx";
export { StateNote } from "./common/StateNote.tsx";
export type { StatusDotProps, StatusDotTone } from "./common/StatusDot.tsx";
export { StatusDot } from "./common/StatusDot.tsx";
export type { SwitchProps } from "./common/Switch.tsx";
export { Switch } from "./common/Switch.tsx";
export type { ScrollAreaAxis, ScrollAreaProps, ScrollAreaScrollbar } from "./common/scroll-area.tsx";
export { ScrollArea, ScrollRow } from "./common/scroll-area.tsx";
export type { SelectOption, SelectProps } from "./common/select.tsx";
export { Select } from "./common/select.tsx";
export type { TextareaProps } from "./common/Textarea.tsx";
export { Textarea } from "./common/Textarea.tsx";
export type { UiLabels, UiLabelsProviderProps } from "./common/ui-labels.tsx";
export { DEFAULT_UI_LABELS, UiLabelsProvider, useUiLabels } from "./common/ui-labels.tsx";
export type { VirtualScrollAreaHandle, VirtualScrollAreaProps } from "./common/virtual-scroll-area.tsx";
export { VirtualScrollArea } from "./common/virtual-scroll-area.tsx";
export { GitGraphLanes, GRAPH_ROW_HEIGHT, LANE_GAP } from "./git/git-graph-lanes.tsx";
export type {
	GitGraphCommit,
	GitGraphLayout,
	GitGraphLink,
	GitGraphRow,
} from "./git/git-graph-layout.ts";
export { layoutGitGraph } from "./git/git-graph-layout.ts";
export type { GitGraphListProps } from "./git/git-graph-list.tsx";
export { GitGraphList } from "./git/git-graph-list.tsx";
export type { GitPatchProps } from "./git/git-patch.tsx";
export { GitPatch } from "./git/git-patch.tsx";
export type { GitRefsProps } from "./git/git-refs.tsx";
export { GitRefs } from "./git/git-refs.tsx";
export type { ChangeMarkProps, ChangeStatusLabelKey } from "./git/git-status-mark.tsx";
export { ChangeMark, changeStatusLabelKey } from "./git/git-status-mark.tsx";
export type { I18nProviderProps, I18nValue } from "./i18n/I18nProvider.tsx";
export { I18nProvider, useI18n } from "./i18n/I18nProvider.tsx";
export { ImagePreviewProvider, useImagePreview } from "./image/image-preview.tsx";
export type { ImagePreviewItem, OpenImagePreview } from "./image/image-preview-types.ts";
export { isComposingKey, isTypingTarget } from "./keys.ts";
export { LAYOUT_PX, SHELL_DATA_ATTRS } from "./layout/layout-contract.ts";
export {
	PANEL_WIDTH_VAR,
	SIDEBAR_WIDTH_VAR,
	writePanelWidth,
	writeSidebarTrackWidth,
} from "./layout/panel-width.ts";
export type { CodeBlockShape } from "./markdown/code-block-state.ts";
export { shouldShowCodeBlock } from "./markdown/code-block-state.ts";
export { extractLangToken, PLAIN, resolveCodeLang } from "./markdown/code-lang.ts";
export type { CodeThemeValue } from "./markdown/code-theme.tsx";
export { CodeThemeProvider, useCodeTheme } from "./markdown/code-theme.tsx";
export type { MarkdownProps } from "./markdown/Markdown.tsx";
export { Markdown } from "./markdown/Markdown.tsx";
export { markdownImages } from "./markdown/markdown-images.ts";
export { useModalPresence } from "./modal.tsx";
export type { OverlayPresence } from "./overlay-presence.ts";
export { useOverlayPresence } from "./overlay-presence.ts";
export type { BottomTerminalSashProps } from "./panel/BottomTerminalSash.tsx";
export { BottomTerminalSash } from "./panel/BottomTerminalSash.tsx";
export type { BrowserPaneProps, BrowserPaneState } from "./panel/BrowserPane.tsx";
export { BrowserPane } from "./panel/BrowserPane.tsx";
export {
	BOTTOM_TERMINAL_DEFAULT_HEIGHT,
	BOTTOM_TERMINAL_MAX_RATIO,
	BOTTOM_TERMINAL_MIN_HEIGHT,
	BOTTOM_TERMINAL_MIN_MAIN_HEIGHT,
	clampBottomTerminalHeight,
	maxBottomTerminalHeight,
	shouldDragCollapseBottomTerminal,
} from "./panel/bottom-terminal-split.ts";
export { isAllowedBrowserUrl, normalizeBrowserUrl } from "./panel/browser-url.ts";
export type { CommitDialogProps } from "./panel/CommitDialog.tsx";
export { CommitDialog } from "./panel/CommitDialog.tsx";
export type { ChangesDocumentProps, ChangesGitControls } from "./panel/changes-document.tsx";
export { ChangesDocument } from "./panel/changes-document.tsx";
export type { CommitSummary, GitToolbarState, GitWriteAction } from "./panel/changes-git-controls.ts";
export {
	resolveCommitDialogStats,
	resolveEffectiveScope,
	resolveGitToolbarState,
} from "./panel/changes-git-controls.ts";
export type { ChromeIconButtonProps } from "./panel/chrome-icon-button.tsx";
export { ChromeIconButton } from "./panel/chrome-icon-button.tsx";
export type { FileTreeStorage } from "./panel/file-tree-state.ts";
export {
	clampFileTreeWidth,
	EDITOR_KEEP_WIDTH,
	FILE_TREE_DEFAULT_WIDTH,
	FILE_TREE_MAX_WIDTH,
	FILE_TREE_MIN_WIDTH,
	FILE_TREE_WIDTH_BOUNDS,
	fileTreeMaxWidth,
	readFileTreeOpen,
	readFileTreeWidth,
	readFileWordWrap,
	writeFileTreeOpen,
	writeFileTreeWidth,
	writeFileWordWrap,
} from "./panel/file-tree-state.ts";
export type { FilesPaneProps } from "./panel/files-pane.tsx";
export { FilesPane } from "./panel/files-pane.tsx";
export type { PaneResizerProps } from "./panel/pane-resizer.tsx";
export { PaneResizer } from "./panel/pane-resizer.tsx";
export type { PaneWidthBounds } from "./panel/pane-width.ts";
export { clampPaneWidth } from "./panel/pane-width.ts";
export type {
	PanelStorage,
	PanelTabState,
	PanelWidthState,
	RightPanelState,
	RightPanelTab,
} from "./panel/panel-state.ts";
export {
	clampPanelWidth,
	closePanelTab,
	DEFAULT_PANEL_STATE,
	DEFAULT_PANEL_TAB_STATE,
	normalizePanelState,
	openPanelTab,
	PANEL_DEFAULT_WIDTH,
	PANEL_MIN_WIDTH,
	PANEL_TABS,
	PANEL_WIDTH_BOUNDS,
	readStoredPanelWidth,
	reorderPanelTabs,
	writeStoredPanelWidth,
} from "./panel/panel-state.ts";
export type { RightPanelProps } from "./panel/right-panel.tsx";
export { RightPanel } from "./panel/right-panel.tsx";
export type { ShortcutChord } from "./panel/shortcuts.ts";
export { formatShortcut } from "./panel/shortcuts.ts";
export type { TerminalHostChoice, TerminalTabBarProps, TerminalTabItem } from "./panel/TerminalTabBar.tsx";
export { TerminalTabBar } from "./panel/TerminalTabBar.tsx";
export { PanelToggle, SidebarToggle } from "./panel/top-bar.tsx";
export type { WorkspaceLauncherProps } from "./panel/workspace-launcher.tsx";
export { WorkspaceLauncher } from "./panel/workspace-launcher.tsx";
export type { ReviewOverviewStats } from "./panel/workspace-overview.ts";
export {
	deriveReviewOverviewStats,
	hasReviewDiffStats,
	orderOverviewItems,
} from "./panel/workspace-overview.ts";
export type { WorkspaceOverviewButtonProps } from "./panel/workspace-overview-button.tsx";
export { WorkspaceOverviewButton } from "./panel/workspace-overview-button.tsx";
export type {
	WorkspaceTabBarProps,
	WorkspaceTabId,
	WorkspaceTabItem,
} from "./panel/workspace-tab-bar.tsx";
export { WorkspaceTabBar } from "./panel/workspace-tab-bar.tsx";
export type { WorkspaceTabMenuProps } from "./panel/workspace-tab-menu.tsx";
export { WorkspaceTabMenu } from "./panel/workspace-tab-menu.tsx";
export {
	buildMonoFontFamily,
	buildUiFontFamily,
	MONO_FONT_FAMILY,
	splitFontFamilyList,
} from "./styles/font-families.ts";
export { ICON_SIZE, VISUAL_PX, VISUAL_SCALE } from "./styles/visual-contract.ts";
export type { TextMenuProps } from "./text-menu.tsx";
export { TextMenu } from "./text-menu.tsx";
export type {
	EditorThemeDescriptor,
	RawShikiTheme,
	SyntaxColors,
	SyntaxRole,
} from "./theme/editor-themes.ts";
export {
	editorSurfaceColors,
	editorSyntaxColors,
	editorThemeDescriptor,
	extractSyntaxColors,
	SYNTAX_ROLES,
} from "./theme/editor-themes.ts";
export type { AppThemeOption } from "./theme.ts";
export {
	APP_THEME_OPTIONS,
	appThemeLabel,
	appThemesForBase,
	defaultThemeForBase,
} from "./theme.ts";
export { useHoverTip } from "./tip.tsx";
export type { Toast, ToastInput, ToastLevel } from "./toast.ts";
export {
	dismissToast,
	expireToasts,
	pushToast,
	shiftToastExpiry,
	TOAST_LIMIT,
	toastDuration,
} from "./toast.ts";
export type { ToastHostProps } from "./toast-host.tsx";
export { ToastHost } from "./toast-host.tsx";
export type { DisplayRow, ForkPoint, RowKind } from "./transcript/group.ts";
export { formatDuration, groupLabel, groupRows, turnDurationText } from "./transcript/group.ts";
export { ArrowDownIcon } from "./transcript/icons.tsx";
export type { ChatTranscriptProps, TranscriptReclaimOptions } from "./transcript/rows.tsx";
export { ChatTranscript } from "./transcript/rows.tsx";
export { isScrollSettling, markScrollSettling } from "./transcript/scroll-settle.ts";
export { foldOutput, toolStatusText, toolTarget } from "./transcript/tool-text.ts";
