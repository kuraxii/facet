// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { isEditableTarget, shouldPreventSelectAll } from "./select-all-guard.ts";

function selectAllEvent(
	target: EventTarget | null,
	init: KeyboardEventInit = { key: "a", ctrlKey: true },
): KeyboardEvent {
	const event = new KeyboardEvent("keydown", { cancelable: true, ...init });
	Object.defineProperty(event, "target", { value: target });
	return event;
}

describe("select-all-guard", () => {
	it("allows text inputs, textareas, contenteditable, CodeMirror, and xterm", () => {
		const textInput = document.createElement("input");
		textInput.type = "text";
		expect(isEditableTarget(textInput)).toBe(true);

		const searchInput = document.createElement("input");
		searchInput.type = "search";
		expect(isEditableTarget(searchInput)).toBe(true);

		const textarea = document.createElement("textarea");
		expect(isEditableTarget(textarea)).toBe(true);

		const editor = document.createElement("div");
		editor.setAttribute("contenteditable", "true");
		const innerSpan = document.createElement("span");
		editor.append(innerSpan);
		expect(isEditableTarget(innerSpan)).toBe(true);

		const cm = document.createElement("div");
		cm.className = "cm-editor";
		const cmLine = document.createElement("div");
		cm.append(cmLine);
		expect(isEditableTarget(cmLine)).toBe(true);

		const xterm = document.createElement("div");
		xterm.className = "xterm";
		const xtermChild = document.createElement("div");
		xterm.append(xtermChild);
		expect(isEditableTarget(xtermChild)).toBe(true);
	});

	it("blocks non-editable elements and non-text inputs", () => {
		const div = document.createElement("div");
		expect(isEditableTarget(div)).toBe(false);
		expect(isEditableTarget(document.body)).toBe(false);
		expect(isEditableTarget(null)).toBe(false);

		const checkbox = document.createElement("input");
		checkbox.type = "checkbox";
		expect(isEditableTarget(checkbox)).toBe(false);

		const button = document.createElement("button");
		expect(isEditableTarget(button)).toBe(false);
	});

	it("prevents Ctrl+A and Cmd+A outside editable controls only", () => {
		const div = document.createElement("div");
		const input = document.createElement("input");

		expect(shouldPreventSelectAll(selectAllEvent(div, { key: "a", ctrlKey: true }))).toBe(true);
		expect(shouldPreventSelectAll(selectAllEvent(div, { key: "A", metaKey: true }))).toBe(true);
		expect(shouldPreventSelectAll(selectAllEvent(input, { key: "a", ctrlKey: true }))).toBe(false);
		expect(shouldPreventSelectAll(selectAllEvent(div, { key: "a", ctrlKey: true, shiftKey: true }))).toBe(
			false,
		);
		expect(shouldPreventSelectAll(selectAllEvent(div, { key: "a", ctrlKey: true, altKey: true }))).toBe(
			false,
		);
		expect(shouldPreventSelectAll(selectAllEvent(div, { key: "c", ctrlKey: true }))).toBe(false);
		expect(shouldPreventSelectAll(selectAllEvent(div, { key: "a" }))).toBe(false);
	});
});
