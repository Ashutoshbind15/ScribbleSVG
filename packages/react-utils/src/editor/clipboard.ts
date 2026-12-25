import {
  generateSeed,
  isConnector,
  isDiagramElement,
  type ConnectorElement,
  type DiagramElement,
} from "@scribblesvg/core";

/** Canvas-space nudge applied on each paste so clones don't stack exactly. */
export const PASTE_OFFSET = 20;

const CLIPBOARD_MIME = "scribblesvg/clipboard";

export interface ClipboardPayload {
  type: typeof CLIPBOARD_MIME;
  version: 1;
  elements: DiagramElement[];
}

/** Minimal clipboard surface so this module typechecks without DOM libs. */
type NavigatorClipboard = {
  writeText?: (text: string) => Promise<void>;
  readText?: () => Promise<string>;
};

/** The browser's async Clipboard API, if this page has one. */
export function getSystemClipboard(): NavigatorClipboard | undefined {
  const nav = (globalThis as { navigator?: { clipboard?: NavigatorClipboard } })
    .navigator;
  return nav?.clipboard;
}

let editorClipboard: DiagramElement[] | null = null;

/**
 * @deprecated The editor copies and pastes through the system clipboard only
 * and no longer reads or writes this in-memory clipboard.
 */
export function getEditorClipboard(): DiagramElement[] | null {
  return editorClipboard ? editorClipboard.map(cloneElement) : null;
}

/**
 * @deprecated The editor copies and pastes through the system clipboard only
 * and no longer reads or writes this in-memory clipboard.
 */
export function setEditorClipboard(elements: DiagramElement[]): void {
  editorClipboard = elements.map(cloneElement);
}

/**
 * @deprecated The editor copies and pastes through the system clipboard only
 * and no longer reads or writes this in-memory clipboard.
 */
export function clearEditorClipboard(): void {
  editorClipboard = null;
}

function cloneElement(el: DiagramElement): DiagramElement {
  return structuredClone(el);
}

/**
 * Elements to put on the clipboard for the current selection.
 * Includes selected elements, plus connectors whose both endpoints are selected
 * (so copying two linked shapes keeps the link).
 */
export function collectCopyElements(
  elements: DiagramElement[],
  selectedIds: Set<string>,
): DiagramElement[] {
  if (selectedIds.size === 0) return [];

  const result: DiagramElement[] = [];

  for (const el of elements) {
    if (selectedIds.has(el.id)) {
      result.push(cloneElement(el));
      continue;
    }

    if (
      isConnector(el) &&
      el.startBinding &&
      el.endBinding &&
      selectedIds.has(el.startBinding) &&
      selectedIds.has(el.endBinding)
    ) {
      result.push(cloneElement(el));
    }
  }

  return result;
}

/** Translate an element by (dx, dy) in canvas space. */
export function translateElement<T extends DiagramElement>(
  el: T,
  dx: number,
  dy: number,
): T {
  switch (el.type) {
    case "rectangle":
    case "cylinder":
    case "diamond":
    case "image":
    case "icon":
    case "text":
      return { ...el, x: el.x + dx, y: el.y + dy };
    case "circle":
      return { ...el, cx: el.cx + dx, cy: el.cy + dy };
    case "arrow":
    case "line":
      return {
        ...el,
        startX: el.startX + dx,
        startY: el.startY + dy,
        endX: el.endX + dx,
        endY: el.endY + dy,
      };
    case "freedraw":
      return {
        ...el,
        points: el.points.map(([x, y]) => [x + dx, y + dy]),
      };
  }
}

function remapConnectorBindings(
  connector: ConnectorElement,
  idMap: Map<string, string>,
): ConnectorElement {
  const { startBinding: _start, endBinding: _end, ...rest } = connector;

  const startBinding =
    connector.startBinding && idMap.has(connector.startBinding)
      ? idMap.get(connector.startBinding)
      : undefined;
  const endBinding =
    connector.endBinding && idMap.has(connector.endBinding)
      ? idMap.get(connector.endBinding)
      : undefined;

  return {
    ...rest,
    ...(startBinding !== undefined ? { startBinding } : {}),
    ...(endBinding !== undefined ? { endBinding } : {}),
  } as ConnectorElement;
}

/**
 * Deep-clone clipboard elements with new ids/seeds, remapped bindings, and a
 * paste offset. Bindings that point outside the pasted set are dropped. Each
 * group gets a new groupId, so a pasted copy is a group of its own.
 */
export function cloneElementsForPaste(
  elements: DiagramElement[],
  offset: { x: number; y: number } = { x: PASTE_OFFSET, y: PASTE_OFFSET },
): DiagramElement[] {
  const idMap = new Map<string, string>();
  const groupMap = new Map<string, string>();
  for (const el of elements) {
    idMap.set(el.id, crypto.randomUUID());
    if (el.groupId !== undefined && !groupMap.has(el.groupId)) {
      groupMap.set(el.groupId, crypto.randomUUID());
    }
  }

  return elements.map((el) => {
    const next = translateElement(
      {
        ...cloneElement(el),
        id: idMap.get(el.id)!,
        seed: generateSeed(),
        ...(el.groupId !== undefined ? { groupId: groupMap.get(el.groupId)! } : {}),
      },
      offset.x,
      offset.y,
    );

    if (!isConnector(next)) return next;
    return remapConnectorBindings(next, idMap);
  });
}

export function serializeClipboard(elements: DiagramElement[]): string {
  const payload: ClipboardPayload = {
    type: CLIPBOARD_MIME,
    version: 1,
    elements,
  };
  return JSON.stringify(payload);
}

export function parseClipboard(raw: string): DiagramElement[] | null {
  try {
    const parsed = JSON.parse(raw) as Partial<ClipboardPayload>;
    if (
      parsed?.type !== CLIPBOARD_MIME ||
      parsed.version !== 1 ||
      !Array.isArray(parsed.elements) ||
      // Clipboard text is untrusted: one bad element rejects the paste.
      !parsed.elements.every(isDiagramElement)
    ) {
      return null;
    }
    return parsed.elements;
  } catch {
    return null;
  }
}

/** Clipboard text that was pasted, and how many times in a row. */
export interface PasteRun {
  text: string;
  count: number;
}

/**
 * The paste of clipboard `text` after `last`. Pasting the same text again
 * steps each copy one more `PASTE_OFFSET` from the copied elements; other
 * text, or no paste since the last copy, starts at one step.
 */
export function nextPaste(
  last: PasteRun | null,
  text: string,
): { run: PasteRun; offset: { x: number; y: number } } {
  const count = last?.text === text ? last.count + 1 : 1;
  return {
    run: { text, count },
    offset: { x: PASTE_OFFSET * count, y: PASTE_OFFSET * count },
  };
}
