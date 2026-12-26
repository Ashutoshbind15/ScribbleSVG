import assert from "node:assert/strict";
import { test } from "node:test";
import type { RectangleElement } from "@scribblesvg/core";
import {
  PASTE_OFFSET,
  clipboardWriteNotice,
  cloneElementsForPaste,
  nextPaste,
  parseClipboard,
  serializeClipboard,
  type PasteRun,
} from "../packages/react-utils/src/editor/clipboard.ts";

const rect: RectangleElement = { type: "rectangle", id: "r", seed: 1, x: 0, y: 0, width: 100, height: 50 };
const copied = serializeClipboard([rect]);

function pasteX(offset: { x: number; y: number }) {
  return (cloneElementsForPaste([rect], offset)[0] as RectangleElement).x;
}

test("pasting the same clipboard text again steps each copy diagonally further", () => {
  let run: PasteRun | null = null;
  const xs: number[] = [];
  for (let i = 0; i < 3; i++) {
    const paste = nextPaste(run, copied);
    assert.equal(paste.offset.x, paste.offset.y);
    xs.push(pasteX(paste.offset));
    run = paste.run;
  }
  assert.deepEqual(xs, [PASTE_OFFSET, PASTE_OFFSET * 2, PASTE_OFFSET * 3]);
});

test("different clipboard text starts again at one step", () => {
  const first = nextPaste(null, copied);
  const second = nextPaste(first.run, copied);
  const other = serializeClipboard([{ ...rect, id: "other" }]);
  assert.deepEqual(nextPaste(second.run, other).offset, first.offset);
});

test("copied elements round-trip through clipboard text", () => {
  assert.deepEqual(parseClipboard(copied), [rect]);
});

test("clipboard text that isn't copied elements pastes nothing", () => {
  for (const text of [
    "",
    "hello",
    "https://example.com/diagram",
    "{",
    "null",
    "[]",
    JSON.stringify({ type: "other", version: 1, elements: [rect] }),
    JSON.stringify({ type: "scribblesvg/clipboard", version: 2, elements: [rect] }),
    JSON.stringify({ type: "scribblesvg/clipboard", version: 1, elements: rect }),
    JSON.stringify({ type: "scribblesvg/clipboard", version: 1, elements: [rect, { ...rect, width: "wide" }] }),
  ]) {
    assert.equal(parseClipboard(text), null, text);
  }
});

test("a clipboard write the browser accepted shows no notice", () => {
  assert.equal(clipboardWriteNotice("copy", true), null);
  assert.equal(clipboardWriteNotice("cut", true), null);
});

test("a refused cut points to Undo, a refused copy doesn't", () => {
  const copy = clipboardWriteNotice("copy", false);
  const cut = clipboardWriteNotice("cut", false);
  assert.ok(copy && cut);
  assert.doesNotMatch(copy, /undo/i);
  assert.match(cut, /undo/i);
});
