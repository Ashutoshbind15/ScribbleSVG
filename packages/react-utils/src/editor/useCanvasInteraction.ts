import { useCallback, useEffect, useRef, useState } from "react";
import {
  DEFAULT_SHAPE_LABEL_FONT_SIZE,
  DEFAULT_TEXT_FONT_SIZE,
  generateSeed,
  getElementBounds,
  isConnector,
  isLabeledShape,
  type CircleElement,
  type CylinderElement,
  type DiagramDocument,
  type DiagramElement,
  type DiamondElement,
  type FreedrawElement,
  type IconElement,
  type RectangleElement,
  type TextElement,
  type Viewport,
} from "@scribblesvg/core";
import { screenToCanvas } from "./coordinate-utils";
import {
  CORNER_HANDLES,
  getGroupSelectionBounds,
  getResizeHandleBounds,
  hitTestGroupSelection,
  hitTestSelection,
  hitTestTextTarget,
  hitTestResizeHandle,
  hitTestConnectionPoint,
  resolveMarqueeSelection,
} from "./hit-test";
import type { HandlePosition, ConnectionPointHit } from "./hit-test";
import {
  clickEditTarget,
  closeGestureHistory,
  creationPatch,
  gestureCursor,
  gestureEnd,
  getMarqueeBounds,
  IDLE,
  moveMarquee,
  opensHistory,
  ownsPointer,
  panViewport,
  pressClaim,
  startCreation,
  type Gesture,
  type GestureEnd,
  type PendingEdit,
} from "./gesture";
import { startDraw, drawPatch } from "./draw";
import { startDrag, dragPatches } from "./drag";
import { startResize, startGroupScale, resizePatches } from "./resize";
import { useArrowCreation } from "./useArrowCreation";
import type { CanvasAction, ToolType, CanvasState } from "./useCanvasReducer";
import type { EditingTarget } from "./InlineTextEditor";
import { measureDomTextSize } from "./measureDomText";
import { stepFontSize } from "./text-size";
import { resolveDiagramIcon, type DiagramIcon } from "../icons";
import {
  cloneElementsForPaste,
  collectCopyElements,
  getSystemClipboard,
  nextPaste,
  parseClipboard,
  serializeClipboard,
  type PasteRun,
} from "./clipboard";
import { expandToGroups, isWholeGroupSelected } from "./groups";

// ── Default element sizes ──
const DEFAULT_RECT_SIZE = { width: 150, height: 80 };
const DEFAULT_CIRCLE_RADIUS = 50;
const DEFAULT_CYLINDER_SIZE = { width: 100, height: 120 };
const DEFAULT_DIAMOND_SIZE = { width: 120, height: 120 };
const DEFAULT_ICON_SIZE = { width: 150, height: 80 };

/** Handle half-size in screen pixels */
const HANDLE_SIZE = 5;

/** Current value of the inline editor's textarea (state lags keystrokes). */
function readLiveEditorText(fallback: string): string {
  const textarea = document.querySelector(
    ".scribblesvg-editor__viewport textarea",
  );
  return textarea instanceof HTMLTextAreaElement ? textarea.value : fallback;
}

function isConnectorTool(tool: ToolType): tool is "arrow" | "line" {
  return tool === "arrow" || tool === "line";
}

type Point = { x: number; y: number };
type ShapeTool = "rectangle" | "circle" | "cylinder" | "diamond";

/** A new shape at its default size, placed at `point`. */
function createShapeElement(
  tool: ShapeTool,
  point: Point,
  id: string,
  seed: number,
): DiagramElement {
  const box = { id, seed, x: point.x, y: point.y };
  switch (tool) {
    case "rectangle":
      return { ...box, type: "rectangle", ...DEFAULT_RECT_SIZE } satisfies RectangleElement;
    case "diamond":
      return { ...box, type: "diamond", ...DEFAULT_DIAMOND_SIZE } satisfies DiamondElement;
    case "cylinder":
      return { ...box, type: "cylinder", ...DEFAULT_CYLINDER_SIZE } satisfies CylinderElement;
    case "circle":
      return {
        id,
        seed,
        type: "circle",
        cx: point.x,
        cy: point.y,
        radius: DEFAULT_CIRCLE_RADIUS,
      } satisfies CircleElement;
  }
}

/** A new icon at its catalog size (or the default), placed at `point`. */
function createIconElement(
  icons: DiagramIcon[] | undefined,
  iconId: string,
  point: Point,
  id: string,
  seed: number,
): IconElement {
  const icon = resolveDiagramIcon(icons, iconId);
  return {
    id,
    type: "icon",
    seed,
    iconId,
    x: point.x,
    y: point.y,
    width: icon?.defaultWidth ?? DEFAULT_ICON_SIZE.width,
    height: icon?.defaultHeight ?? DEFAULT_ICON_SIZE.height,
  };
}

/** A new pencil stroke, one point long, at `point`. */
function createFreedrawElement(point: Point, id: string, seed: number): FreedrawElement {
  return { id, seed, type: "freedraw", points: [[point.x, point.y]] };
}

/** Every pointer position since the last move. Coalesced samples keep fast strokes from turning into polygons. */
function pointerSamples(e: React.PointerEvent): PointerEvent[] {
  const coalesced = e.nativeEvent.getCoalescedEvents?.() ?? [];
  return coalesced.length > 0 ? coalesced : [e.nativeEvent];
}

/** The selection plus every connector bound to it: what Delete removes. */
function deletionIds(elements: DiagramElement[], selectedIds: Set<string>): string[] {
  const ids = new Set(selectedIds);
  for (const el of elements) {
    if (!isConnector(el)) continue;
    if (
      (el.startBinding && ids.has(el.startBinding)) ||
      (el.endBinding && ids.has(el.endBinding))
    ) {
      ids.add(el.id);
    }
  }
  return Array.from(ids);
}

/**
 * The resize handle under `point` for the current selection: the corner
 * handles of a multi-selection's group box, or a single element's box handles.
 * Connectors and standalone text (which has its own size grip) have none.
 */
function hitTestSelectionHandle(
  point: Point,
  elements: DiagramElement[],
  selectedIds: Set<string>,
  zoom: number,
): HandlePosition | null {
  const handleSize = HANDLE_SIZE / zoom;
  if (selectedIds.size > 1) {
    const groupBounds = getGroupSelectionBounds(elements, selectedIds);
    return groupBounds && hitTestResizeHandle(point, groupBounds, handleSize, CORNER_HANDLES);
  }
  const [selectedId] = selectedIds;
  const selected = elements.find((el) => el.id === selectedId);
  const hasBoxHandles = selected && !isConnector(selected) && selected.type !== "text";
  return hasBoxHandles
    ? hitTestResizeHandle(point, getResizeHandleBounds(selected, handleSize), handleSize)
    : null;
}

/**
 * Top-level hook that composes all canvas interactions:
 * - Pan/zoom
 * - Element creation (click or click-drag)
 * - Text tool creation + inline editing
 * - Selection (click, shift-click, marquee/box-select)
 * - Dragging elements
 * - Resizing via handles
 * - Arrow creation (two-click)
 * - Click a selected element again to edit its text; double-click adds free text
 *
 * Keys aren't handled here. DiagramCanvas wires the returned commands to its
 * key handler.
 */
export function useCanvasInteraction(
  state: CanvasState,
  dispatch: React.Dispatch<CanvasAction>,
  svgRef: React.RefObject<SVGSVGElement | null>,
  icons?: DiagramIcon[],
) {
  const { document: doc, selectedIds, tool, activeIconId, pencilSmoothing, size: canvasSize } = state;
  const elements = doc.elements;
  const viewport = doc.viewport;
  const snapThreshold = HANDLE_SIZE / viewport.zoom;

  // Sub-hooks
  const {
    arrowStart,
    previewEnd,
    previewStart,
    handleArrowClick,
    updatePreview,
    cancelArrow,
    setShiftSnap,
  } = useArrowCreation(elements, dispatch, snapThreshold);

  // Hovered connection point while a connector tool is active
  const [hoveredConnectionPoint, setHoveredConnectionPoint] =
    useState<ConnectionPointHit | null>(null);

  useEffect(() => {
    if (!isConnectorTool(tool)) {
      setHoveredConnectionPoint(null);
      cancelArrow();
    }
  }, [tool]); // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * The gesture in progress. Pointer handlers read the ref, which changes as
   * soon as a gesture starts or ends: a press and release inside one frame,
   * or the lost capture that follows a release, can arrive before React
   * re-renders with the new state. The state copy drives rendering.
   */
  const gestureRef = useRef<Gesture>(IDLE);
  const [gesture, setGestureState] = useState<Gesture>(IDLE);
  const setGesture = useCallback((next: Gesture) => {
    gestureRef.current = next;
    setGestureState(next);
  }, []);

  // Select tool: whether the pointer is over something a click would pick up
  const [hoveringSelectable, setHoveringSelectable] = useState(false);

  // Space key for space+click panning
  const [spaceHeld, setSpaceHeld] = useState(false);

  // ── Text editing state ──
  const [editingTarget, setEditingTarget] = useState<EditingTarget | null>(
    null,
  );
  /** Live editing target; cleared on commit so a late blur can't commit twice. */
  const editingTargetRef = useRef(editingTarget);
  editingTargetRef.current = editingTarget;

  /** True while a new standalone text element's create+edit is one undo group. */
  const textHistoryOpenRef = useRef(false);

  const endTextHistoryGroup = useCallback(() => {
    if (!textHistoryOpenRef.current) return;
    textHistoryOpenRef.current = false;
    dispatch({ type: "END_HISTORY" });
  }, [dispatch]);

  // ── Delete handler ──
  const handleDelete = useCallback(() => {
    dispatch({ type: "DELETE_ELEMENTS", ids: deletionIds(elements, selectedIds) });
  }, [selectedIds, elements, dispatch]);

  // ── Clipboard ──
  const lastPasteRef = useRef<PasteRun | null>(null);

  /**
   * Starts writing the selection to the system clipboard, or returns null
   * with nothing to copy or no Clipboard API. Resolves to whether the write
   * succeeded: the browser may refuse it (no permission, page not focused),
   * and then nothing is copied.
   */
  const writeSelection = useCallback((): Promise<boolean> | null => {
    const clipboard = getSystemClipboard();
    const copied = collectCopyElements(elements, selectedIds);
    if (!clipboard?.writeText || copied.length === 0) return null;
    return clipboard.writeText(serializeClipboard(copied)).then(
      () => {
        lastPasteRef.current = null;
        return true;
      },
      () => false,
    );
  }, [elements, selectedIds]);

  /** Copies the selection to the system clipboard. Returns whether it started a write. */
  const handleCopy = useCallback(() => writeSelection() !== null, [writeSelection]);

  const stateRef = useRef(state);
  stateRef.current = state;
  const cutPendingRef = useRef(false);

  /**
   * Copies the selection, then deletes it once the write succeeds, unless
   * the document changed or a gesture or edit started in the meantime.
   * Returns whether a cut is in flight; further cuts wait for it to settle.
   */
  const handleCut = useCallback((): boolean => {
    if (cutPendingRef.current) return true;
    const write = writeSelection();
    if (!write) return false;
    cutPendingRef.current = true;
    const ids = deletionIds(elements, selectedIds);
    void write.then((written) => {
      cutPendingRef.current = false;
      const now = stateRef.current;
      if (
        written &&
        now.document.elements === elements &&
        now.historyBatchDepth === 0 &&
        gestureRef.current.type === "none" &&
        editingTargetRef.current === null
      ) {
        dispatch({ type: "DELETE_ELEMENTS", ids });
      }
    });
    return true;
  }, [writeSelection, elements, selectedIds, dispatch]);

  /**
   * Pastes clipboard `text` if it holds copied elements. Returns whether it
   * did; any other text is left alone.
   */
  const pasteClipboardText = useCallback(
    (text: string): boolean => {
      const source = parseClipboard(text);
      if (!source || source.length === 0) return false;
      const { run, offset } = nextPaste(lastPasteRef.current, text);
      lastPasteRef.current = run;
      dispatch({
        type: "ADD_ELEMENTS",
        elements: cloneElementsForPaste(source, offset),
        select: true,
      });
      return true;
    },
    [dispatch],
  );

  // ── Step the font size of every selected text / labeled shape ──
  const stepSelectionFontSize = useCallback(
    (direction: 1 | -1) => {
      const updates: { id: string; patch: Partial<DiagramElement> }[] = [];
      for (const el of elements) {
        if (!selectedIds.has(el.id)) continue;
        if (el.type === "text") {
          const fontSize = stepFontSize(
            el.fontSize ?? DEFAULT_TEXT_FONT_SIZE,
            direction,
          );
          const size = measureDomTextSize(el.text, fontSize);
          updates.push({
            id: el.id,
            patch: { fontSize, width: size.width, height: size.height },
          });
        } else if (isLabeledShape(el) && el.text) {
          updates.push({
            id: el.id,
            patch: {
              fontSize: stepFontSize(
                el.fontSize ?? DEFAULT_SHAPE_LABEL_FONT_SIZE,
                direction,
              ),
            },
          });
        }
      }
      dispatch({ type: "UPDATE_ELEMENTS", updates });
    },
    [elements, selectedIds, dispatch],
  );


  /**
   * Ends the gesture in progress: closes its history batch, keeping its
   * changes on release or rolling them back on abort, and lets go of its
   * pointer. Returns the gesture that ended.
   */
  const endGesture = useCallback(
    (end: GestureEnd): Gesture => {
      const ended = gestureRef.current;
      if (ended.type === "none") return ended;
      // Idle before releasing capture, so the lost capture it fires is ignored.
      setGesture(IDLE);
      const history = closeGestureHistory(ended, end);
      if (history) dispatch(history);
      const svg = svgRef.current;
      if (svg?.hasPointerCapture(ended.pointerId)) {
        svg.releasePointerCapture(ended.pointerId);
      }
      return ended;
    },
    [setGesture, dispatch, svgRef],
  );

  /**
   * Starts `next` on its pointer. The capture comes first: it throws for a
   * pointer that is no longer active, and must not leave a history batch open.
   */
  const beginGesture = useCallback(
    (svg: SVGSVGElement, next: Exclude<Gesture, { type: "none" }>) => {
      svg.setPointerCapture(next.pointerId);
      if (opensHistory(next)) dispatch({ type: "BEGIN_HISTORY" });
      setGesture(next);
    },
    [dispatch, setGesture],
  );

  /** Escape: drop a connector in progress and abort any pointer gesture. */
  const cancelGesture = useCallback(() => {
    cancelArrow();
    endGesture("abort");
  }, [cancelArrow, endGesture]);

  const releaseHeldKeys = useCallback(() => {
    setSpaceHeld(false);
    setShiftSnap(false);
  }, [setShiftSnap]);

  // ── Canvas-space point from pointer event ──
  const getCanvasPoint = useCallback(
    (e: React.PointerEvent | PointerEvent) => {
      const svg = svgRef.current;
      if (!svg) return { x: 0, y: 0 };
      const rect = svg.getBoundingClientRect();
      return screenToCanvas(
        e.clientX - rect.left,
        e.clientY - rect.top,
        viewport,
        canvasSize,
      );
    },
    [svgRef, viewport, canvasSize],
  );

  // ── Open inline text editor for an element ──
  const openTextEditor = useCallback((element: DiagramElement) => {
    if (element.type === "text") {
      const fontSize = element.fontSize ?? DEFAULT_TEXT_FONT_SIZE;
      const size = measureDomTextSize(element.text, fontSize);
      setEditingTarget({
        elementId: element.id,
        kind: "standalone-text",
        text: element.text,
        x: element.x,
        y: element.y,
        width: Math.max(size.width + 8, 60),
        height: Math.max(size.height + 8, 24),
        fontSize,
      });
    } else if (
      element.type === "rectangle" ||
      element.type === "circle" ||
      element.type === "cylinder" ||
      element.type === "diamond" ||
      element.type === "icon"
    ) {
      const bounds = getElementBounds(element);
      const currentText = "text" in element && element.text ? element.text : "";
      setEditingTarget({
        elementId: element.id,
        kind: "shape-label",
        text: currentText,
        x: bounds.x,
        y: bounds.y,
        width: bounds.width,
        height: bounds.height,
        fontSize: element.fontSize ?? DEFAULT_SHAPE_LABEL_FONT_SIZE,
      });
    }
  }, []);

  // ── Create an empty standalone text element and start editing it ──
  const createTextAt = useCallback(
    (point: { x: number; y: number }) => {
      const elementId = crypto.randomUUID();
      const fontSize = DEFAULT_TEXT_FONT_SIZE;

      const element: TextElement = {
        id: elementId,
        type: "text",
        seed: generateSeed(),
        x: point.x,
        y: point.y,
        text: "",
        fontSize,
      };

      dispatch({ type: "BEGIN_HISTORY" });
      textHistoryOpenRef.current = true;
      dispatch({ type: "PLACE_ELEMENT", element });

      // Open inline editor immediately; box grows with typed content.
      const size = measureDomTextSize("", fontSize);
      setEditingTarget({
        elementId,
        kind: "standalone-text",
        text: "",
        x: point.x,
        y: point.y,
        width: Math.max(size.width + 8, 60),
        height: Math.max(size.height + 8, 24),
        fontSize,
      });
    },
    [dispatch],
  );

  // ── Commit text editing ──
  const commitTextEditing = useCallback(
    (elementId: string, text: string, kind: EditingTarget["kind"]) => {
      if (editingTargetRef.current?.elementId !== elementId) return;
      editingTargetRef.current = null;
      const trimmedText = text.trim();

      if (kind === "standalone-text") {
        if (trimmedText === "") {
          // Empty standalone text → delete the element
          dispatch({ type: "DELETE_ELEMENTS", ids: [elementId] });
        } else {
          const existing = elements.find((el) => el.id === elementId);
          const fontSize =
            existing && existing.type === "text"
              ? (existing.fontSize ?? DEFAULT_TEXT_FONT_SIZE)
              : DEFAULT_TEXT_FONT_SIZE;
          const size = measureDomTextSize(trimmedText, fontSize);
          dispatch({
            type: "UPDATE_ELEMENT",
            id: elementId,
            patch: {
              text: trimmedText,
              width: size.width,
              height: size.height,
            },
          });
        }
      } else {
        // shape-label: update the text field (empty string clears it)
        dispatch({
          type: "UPDATE_ELEMENT",
          id: elementId,
          patch: { text: trimmedText || undefined },
        });
      }

      endTextHistoryGroup();
      setEditingTarget(null);
    },
    [dispatch, endTextHistoryGroup, elements],
  );

  // ── Cancel text editing ──
  const cancelTextEditing = useCallback(() => {
    editingTargetRef.current = null;
    endTextHistoryGroup();
    setEditingTarget(null);
  }, [endTextHistoryGroup]);

  /**
   * Grow the standalone text editor box while typing / after font changes.
   * Element width/height are written on commit (and on font-size when not
   * editing) so keystrokes don't flood undo history.
   */
  const updateEditingLayout = useCallback(
    (layout: { width: number; height: number; text: string }) => {
      setEditingTarget((current) => {
        if (!current || current.kind !== "standalone-text") return current;
        if (
          current.width === layout.width &&
          current.height === layout.height &&
          current.text === layout.text
        ) {
          return current;
        }
        return {
          ...current,
          text: layout.text,
          width: layout.width,
          height: layout.height,
        };
      });
    },
    [],
  );

  /** Track live text so the size grip hugs the glyphs and knows about typing. */
  const updateEditingText = useCallback((text: string) => {
    setEditingTarget((current) =>
      current && current.text !== text
        ? { ...current, text }
        : current,
    );
  }, []);

  /**
   * Apply a font-size change while inline-editing. Layout is re-measured by
   * InlineTextEditor after the new font size is applied.
   */
  const changeEditingFontSize = useCallback(
    (fontSize: number) => {
      if (!editingTarget) return;

      const liveText = readLiveEditorText(editingTarget.text);
      const size =
        editingTarget.kind === "standalone-text"
          ? measureDomTextSize(liveText, fontSize)
          : null;

      dispatch({
        type: "UPDATE_ELEMENT",
        id: editingTarget.elementId,
        patch: size
          ? {
              fontSize,
              width: size.width,
              height: size.height,
            }
          : { fontSize },
      });
      setEditingTarget({
        ...editingTarget,
        text: liveText,
        fontSize,
        ...(size
          ? {
              width: Math.max(size.width + 8, 60),
              height: Math.max(size.height + 8, 24),
            }
          : {}),
      });
    },
    [editingTarget, dispatch],
  );

  /** Ctrl/Cmd+Shift+< / > while inline-editing. */
  const stepEditingFontSize = useCallback(
    (direction: 1 | -1) => {
      if (!editingTarget) return;
      changeEditingFontSize(stepFontSize(editingTarget.fontSize, direction));
    },
    [editingTarget, changeEditingFontSize],
  );

  /**
   * Whether press `e` may act. A press from another pointer while a gesture
   * is in progress (a second finger, a palm, a pen beside a touch) is
   * ignored. A press from the gesture's own pointer means its release never
   * arrived: it aborts that gesture and goes no further, not even to the
   * canvas below a handle. The next press starts clean.
   */
  const claimPress = useCallback(
    (e: React.PointerEvent): boolean => {
      switch (pressClaim(gestureRef.current, e)) {
        case "start":
          return true;
        case "ignore":
          return false;
        case "abort":
          endGesture("abort");
          e.stopPropagation();
          return false;
      }
    },
    [endGesture],
  );

  // ── Pointer down on a connection point (connector tool) ──
  const handleConnectionPointPointerDown = useCallback(
    (e: React.PointerEvent, elementId: string, point: { x: number; y: number }) => {
      if (editingTarget || !isConnectorTool(tool)) return;
      if (!claimPress(e)) return;

      e.preventDefault();
      e.stopPropagation();
      handleArrowClick(tool, getCanvasPoint(e), undefined, e.shiftKey, {
        point,
        elementId,
      });
    },
    [editingTarget, tool, handleArrowClick, getCanvasPoint, claimPress],
  );

  // ── Pointer down on a visible resize handle (rendered above the canvas hit layer) ──
  const handleResizeHandlePointerDown = useCallback(
    (e: React.PointerEvent, handle: HandlePosition) => {
      if (editingTarget || tool !== "select") return;

      const svg = svgRef.current;
      if (!svg || !claimPress(e)) return;

      // Multi-selection: corner handles scale the whole group
      if (selectedIds.size > 1) {
        e.preventDefault();
        e.stopPropagation();
        const session = startGroupScale(elements, selectedIds, handle, getCanvasPoint(e));
        if (session) beginGesture(svg, { type: "resizing", ...session, pointerId: e.pointerId });
        return;
      }
      if (selectedIds.size !== 1) return;

      const selectedId = Array.from(selectedIds)[0];
      const selectedEl = elements.find((el) => el.id === selectedId);
      if (!selectedEl || isConnector(selectedEl)) return;

      e.preventDefault();
      e.stopPropagation();

      const canvasPoint = getCanvasPoint(e);
      const session = startResize(elements, selectedId, handle, canvasPoint);
      if (session) beginGesture(svg, { type: "resizing", ...session, pointerId: e.pointerId });
    },
    [
      editingTarget,
      tool,
      selectedIds,
      elements,
      svgRef,
      getCanvasPoint,
      claimPress,
      beginGesture,
    ],
  );

  /**
   * Adds `element` and starts `gesture`, which shapes it until release.
   * `select` is passed to PLACE_ELEMENT.
   */
  const beginCreation = useCallback(
    (
      e: React.PointerEvent<SVGSVGElement>,
      svg: SVGSVGElement,
      gesture: Exclude<Gesture, { type: "none" }>,
      element: DiagramElement,
      select = true,
    ) => {
      e.preventDefault();
      beginGesture(svg, gesture);
      dispatch({ type: "PLACE_ELEMENT", element, select });
    },
    [dispatch, beginGesture],
  );

  const startSelectionResize = useCallback(
    (handle: HandlePosition, point: Point, pointerId: number) => {
      const session = selectedIds.size > 1
        ? startGroupScale(elements, selectedIds, handle, point)
        : startResize(elements, [...selectedIds][0], handle, point);
      return session && { type: "resizing" as const, ...session, pointerId };
    },
    [elements, selectedIds],
  );

  /** Select tool press: resize from a handle, drag what's under the pointer, or start a marquee. */
  const pressWithSelectTool = useCallback(
    (
      e: React.PointerEvent<SVGSVGElement>,
      svg: SVGSVGElement,
      point: Point,
      targets: DiagramElement[],
    ) => {
      // A group that can't scale falls through to a normal press
      const handle = hitTestSelectionHandle(point, targets, selectedIds, viewport.zoom);
      const { pointerId } = e;
      const resizing = handle !== null ? startSelectionResize(handle, point, pointerId) : null;
      const hitElement = resizing
        ? null
        : hitTestSelection(point, targets, viewport.zoom, selectedIds);

      if (resizing) {
        e.preventDefault();
        beginGesture(svg, resizing);
      } else if (hitElement) {
        e.stopPropagation();
        const alreadySelected = selectedIds.has(hitElement.id);
        const hitGroup = expandToGroups(targets, [hitElement.id]);
        let pendingEdit: PendingEdit | null = null;
        if (e.shiftKey) {
          const next = new Set(selectedIds);
          for (const id of hitGroup) {
            if (alreadySelected) next.delete(id);
            else next.add(id);
          }
          dispatch({ type: "SET_SELECTION", ids: Array.from(next) });
        } else if (!alreadySelected) {
          dispatch({ type: "SET_SELECTION", ids: hitGroup });
        } else if (!editingTarget && selectedIds.size === 1) {
          // Clicking the sole selection again edits its text (on release)
          pendingEdit = {
            elementId: hitElement.id,
            screenStart: { x: e.clientX, y: e.clientY },
          };
        }
        beginGesture(svg, {
          type: "dragging",
          pendingEdit,
          pointerId,
          ...startDrag(elements, alreadySelected ? Array.from(selectedIds) : hitGroup, point),
        });
      } else if (!e.shiftKey && hitTestGroupSelection(point, targets, selectedIds)) {
        // Empty space inside a multi-selection's group box drags the group
        e.stopPropagation();
        beginGesture(svg, {
          type: "dragging",
          pendingEdit: null,
          pointerId,
          ...startDrag(elements, Array.from(selectedIds), point),
        });
      } else {
        // Empty canvas → box selection (click without drag clears)
        e.preventDefault();
        beginGesture(svg, {
          type: "marqueeing",
          startPoint: point,
          currentPoint: point,
          screenStart: { x: e.clientX, y: e.clientY },
          additive: e.shiftKey,
          pointerId,
        });
      }
    },
    [selectedIds, viewport.zoom, editingTarget, dispatch, elements, startSelectionResize, beginGesture],
  );

  // ── Pointer down on SVG ──
  const handlePointerDown = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      const svg = svgRef.current;
      if (!svg || !claimPress(e)) return;

      // A press outside the inline editor (its own presses don't reach here)
      // commits the edit and still acts as a normal click.
      let targets = elements;
      if (editingTarget) {
        const text = readLiveEditorText(editingTarget.text);
        commitTextEditing(editingTarget.elementId, text, editingTarget.kind);
        if (editingTarget.kind === "standalone-text" && text.trim() === "") {
          targets = elements.filter((el) => el.id !== editingTarget.elementId);
        }
      }
      const canvasPoint = getCanvasPoint(e);

      // Middle-click or space+left-click → pan, whatever the tool
      if (e.button === 1 || (e.button === 0 && spaceHeld)) {
        e.preventDefault();
        beginGesture(svg, {
          type: "panning",
          screenStart: { x: e.clientX, y: e.clientY },
          viewportStart: { x: viewport.x, y: viewport.y },
          pointerId: e.pointerId,
        });
        return;
      }
      if (e.button !== 0) return; // tools act on left-click only

      switch (tool) {
        case "arrow":
        case "line":
          handleArrowClick(tool, canvasPoint, snapThreshold, e.shiftKey);
          break;

        case "text": {
          e.preventDefault();
          const hitElement = hitTestTextTarget(canvasPoint, targets, viewport.zoom);
          if (hitElement) {
            dispatch({ type: "SELECT_ELEMENT", id: hitElement.id });
            openTextEditor(hitElement);
          } else {
            createTextAt(canvasPoint);
          }
          break;
        }

        case "rectangle":
        case "circle":
        case "cylinder":
        case "diamond": {
          const element = createShapeElement(tool, canvasPoint, crypto.randomUUID(), generateSeed());
          beginCreation(e, svg, startCreation(tool, element, canvasPoint, e.pointerId), element);
          break;
        }

        case "icon":
          if (activeIconId) {
            const element = createIconElement(
              icons,
              activeIconId,
              canvasPoint,
              crypto.randomUUID(),
              generateSeed(),
            );
            beginCreation(e, svg, startCreation("icon", element, canvasPoint, e.pointerId), element);
          }
          break;

        case "pencil": {
          const element = createFreedrawElement(canvasPoint, crypto.randomUUID(), generateSeed());
          const session = startDraw(element, viewport.zoom, pencilSmoothing);
          beginCreation(e, svg, { type: "drawing", ...session, pointerId: e.pointerId }, element, false);
          break;
        }

        case "select":
          pressWithSelectTool(e, svg, canvasPoint, targets);
          break;
      }
    },
    [
      svgRef,
      claimPress,
      beginGesture,
      snapThreshold,
      getCanvasPoint,
      spaceHeld,
      viewport,
      tool,
      elements,
      dispatch,
      handleArrowClick,
      editingTarget,
      openTextEditor,
      createTextAt,
      commitTextEditing,
      activeIconId,
      icons,
      beginCreation,
      pressWithSelectTool,
      pencilSmoothing,
    ],
  );

  // ── Double-click on SVG → add free text at the pointer ──
  // On an element, the first click selects it and the second already opened
  // its editor, so editingTarget short-circuits this.
  const handleDoubleClick = useCallback(
    (e: React.MouseEvent<SVGSVGElement>) => {
      if (editingTarget) return;
      if (e.button !== 0) return;
      if (tool !== "select") return;

      const svg = svgRef.current;
      if (!svg) return;
      const rect = svg.getBoundingClientRect();
      const canvasPoint = screenToCanvas(
        e.clientX - rect.left,
        e.clientY - rect.top,
        viewport,
        canvasSize,
      );

      e.preventDefault();
      e.stopPropagation();

      // Double-clicking a member of the selected group selects just that member
      const hitElement = hitTestSelection(canvasPoint, elements, viewport.zoom, selectedIds);
      if (hitElement && isWholeGroupSelected(elements, selectedIds, hitElement.id)) {
        dispatch({ type: "SET_SELECTION", ids: [hitElement.id] });
        return;
      }
      createTextAt(canvasPoint);
    },
    [svgRef, viewport, canvasSize, tool, createTextAt, editingTarget, elements, selectedIds, dispatch],
  );

  // ── Pointer move on SVG: continue the active gesture, or update hover feedback ──
  const handlePointerMove = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      const gesture = gestureRef.current;
      if (gesture.type !== "none") {
        if (!ownsPointer(gesture, e.pointerId)) return;
        if (gestureEnd(gesture, e)) {
          endGesture("abort");
          return;
        }
      }
      const canvasPoint = getCanvasPoint(e);

      switch (gesture.type) {
        case "panning":
          dispatch({
            type: "SET_VIEWPORT",
            viewport: panViewport(gesture, viewport, { x: e.clientX, y: e.clientY }),
          });
          break;

        case "dragging":
          dispatch({ type: "UPDATE_ELEMENTS", updates: dragPatches(gesture, canvasPoint), reanchor: true });
          break;

        case "resizing":
          dispatch({ type: "UPDATE_ELEMENTS", updates: resizePatches(gesture, canvasPoint, e.shiftKey, measureDomTextSize), reanchor: true });
          break;

        case "creating":
          dispatch({
            type: "UPDATE_ELEMENT",
            id: gesture.elementId,
            patch: creationPatch(gesture, canvasPoint),
          });
          break;

        case "drawing":
          dispatch({
            type: "UPDATE_ELEMENT",
            id: gesture.elementId,
            patch: drawPatch(gesture, pointerSamples(e).map(getCanvasPoint)),
          });
          break;

        case "marqueeing":
          setGesture(moveMarquee(gesture, canvasPoint));
          break;

        case "none":
          if (tool === "select") {
            setHoveringSelectable(
              hitTestSelection(canvasPoint, elements, viewport.zoom, selectedIds) !== null ||
                hitTestGroupSelection(canvasPoint, elements, selectedIds),
            );
          } else if (isConnectorTool(tool)) {
            // Track the hovered connection point and preview the snap
            setHoveredConnectionPoint(
              hitTestConnectionPoint(canvasPoint, elements, snapThreshold),
            );
            if (arrowStart) {
              updatePreview(tool, canvasPoint, undefined, e.shiftKey);
            }
          }
          break;
      }
    },
    [
      getCanvasPoint,
      endGesture,
      setGesture,
      snapThreshold,
      viewport,
      dispatch,
      tool,
      arrowStart,
      updatePreview,
      elements,
      selectedIds,
    ],
  );

  // ── Pointer up on SVG: release the active gesture ──
  const handlePointerUp = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      if (gestureEnd(gestureRef.current, e) !== "release") return;
      const gesture = endGesture("release");

      switch (gesture.type) {
        case "dragging": {
          // A click (no real drag) on the sole selection opens its text editor
          const editId = clickEditTarget(gesture, { x: e.clientX, y: e.clientY });
          const element = editId && elements.find((el) => el.id === editId);
          if (element) openTextEditor(element);
          break;
        }

        case "marqueeing": {
          const result = resolveMarqueeSelection({
            startPoint: gesture.startPoint,
            endPoint: getCanvasPoint(e),
            screenStart: gesture.screenStart,
            screenEnd: { x: e.clientX, y: e.clientY },
            additive: gesture.additive,
            selectedIds,
            elements,
          });
          if (result.type === "clear") {
            dispatch({ type: "CLEAR_SELECTION" });
          } else if (result.type === "set") {
            dispatch({ type: "SET_SELECTION", ids: result.ids });
          }
          break;
        }
      }
    },
    [endGesture, dispatch, elements, selectedIds, getCanvasPoint, openTextEditor],
  );

  /**
   * pointercancel or lostpointercapture: the browser took the gesture's
   * pointer (a system gesture, palm rejection, a dialog, switching windows),
   * so the gesture is rolled back. Lost capture after a release, or from
   * another pointer, finds nothing to end.
   */
  const handlePointerCancel = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      if (gestureEnd(gestureRef.current, e)) endGesture("abort");
    },
    [endGesture],
  );

  // ── Cursor ──
  const getCursor = useCallback(() => {
    if (editingTarget) return "text";
    const cursor = gestureCursor(gesture);
    if (cursor) return cursor;
    if (spaceHeld) return "grab";
    if (tool === "select") return hoveringSelectable ? "move" : "default";
    return "crosshair";
  }, [gesture, spaceHeld, tool, editingTarget, hoveringSelectable]);

  return {
    handlePointerDown,
    handlePointerMove,
    handlePointerUp,
    handlePointerCancel,
    handleDoubleClick,
    handleResizeHandlePointerDown,
    handleConnectionPointPointerDown,
    getCursor,
    arrowStart,
    previewEnd,
    previewStart,
    hoveredConnectionPoint,
    marqueeBounds: getMarqueeBounds(gesture),
    spaceHeld,
    handleSize: HANDLE_SIZE,
    handleDelete,
    handleCopy,
    handleCut,
    pasteClipboardText,
    stepSelectionFontSize,
    cancelGesture,
    setSpaceHeld,
    setShiftSnap,
    releaseHeldKeys,
    // Text editing
    editingTarget,
    commitTextEditing,
    cancelTextEditing,
    changeEditingFontSize,
    stepEditingFontSize,
    updateEditingLayout,
    updateEditingText,
  };
}
