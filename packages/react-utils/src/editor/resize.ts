import {
  DEFAULT_SHAPE_LABEL_FONT_SIZE,
  DEFAULT_TEXT_FONT_SIZE,
  getElementBounds,
  measureTextSize,
  isLabeledShape,
  scaleFontSizeForResize,
  type Bounds,
  type DiagramElement,
} from "@scribblesvg/core";
import { getElementsBounds, type HandlePosition } from "./hit-test.js";
import { isCornerHandle, lockAspectRatio } from "./aspect-ratio.js";
import {
  computeGroupScale,
  getGroupScalePatches,
  getMinGroupScale,
  getScaleAnchor,
} from "./group-scale.js";

/** Minimum size constraint for shapes */
const MIN_SIZE = 20;

interface ResizeState {
  kind: "single";
  elementId: string;
  handle: HandlePosition;
  startCanvasPoint: { x: number; y: number };
  startBounds: Bounds;
  /** Original element snapshot for computing the patch */
  originalElement: DiagramElement;
}

/** Uniform scale of a multi-selection from one of its corners. */
interface GroupScaleState {
  kind: "group";
  ids: Set<string>;
  handle: HandlePosition;
  startCanvasPoint: { x: number; y: number };
  startBounds: Bounds;
  anchor: { x: number; y: number };
  minScale: number;
  /** Original snapshots of the selected elements */
  originalElements: DiagramElement[];
}

export type ResizeSession = ResizeState | GroupScaleState;

type Point = { x: number; y: number };
type MeasureText = (text: string, fontSize: number) => { width: number; height: number };

export function startResize(elements: DiagramElement[], elementId: string, handle: HandlePosition, point: Point): ResizeSession | null {
  const el = elements.find((el) => el.id === elementId);
  return el ? {
    kind: "single", elementId, handle, startCanvasPoint: point,
    startBounds: getElementBounds(el), originalElement: el,
  } : null;
}

export function startGroupScale(elements: DiagramElement[], ids: ReadonlySet<string>, handle: HandlePosition, point: Point): ResizeSession | null {
  const originalElements = elements.filter((el) => ids.has(el.id));
  const startBounds = getElementsBounds(originalElements);
  return startBounds ? {
    kind: "group", ids: new Set(ids), handle, startCanvasPoint: point,
    startBounds, anchor: getScaleAnchor(startBounds, handle),
    minScale: getMinGroupScale(originalElements), originalElements,
  } : null;
}

/** Pass the host's text measurement to preserve its rendered glyph bounds. */
export function resizePatches(resize: ResizeSession, point: Point, freeAspect = false, measureText: MeasureText = measureTextSize) {
  const dx = point.x - resize.startCanvasPoint.x;
  const dy = point.y - resize.startCanvasPoint.y;
  if (resize.kind === "group") {
    const scale = computeGroupScale(resize.startBounds, resize.handle, dx, dy, resize.minScale);
    return getGroupScalePatches(resize.originalElements, resize.anchor, scale);
  }
  let bounds = computeResizedBounds(resize.startBounds, resize.handle, dx, dy, minResizeSize(resize));
  if (resize.originalElement.type === "image" && !freeAspect && isCornerHandle(resize.handle)) {
    bounds = lockAspectRatio(resize.startBounds, bounds, resize.handle, MIN_SIZE);
  }
  const patch = boundsToElementPatch(resize.originalElement, bounds, resize.startBounds, resize.handle, measureText);
  return patch ? [{ id: resize.elementId, patch }] : [];
}

/** A stroke may start smaller than MIN_SIZE (a dot, a tick); it never grows to reach it. */
function minResizeSize(resize: ResizeState): { width: number; height: number } {
  if (resize.originalElement.type !== "freedraw") return { width: MIN_SIZE, height: MIN_SIZE };
  return {
    width: Math.min(MIN_SIZE, resize.startBounds.width),
    height: Math.min(MIN_SIZE, resize.startBounds.height),
  };
}

/**
 * Compute new bounds after dragging a resize handle by (dx, dy).
 */
function computeResizedBounds(
  startBounds: Bounds,
  handle: HandlePosition,
  dx: number,
  dy: number,
  min: { width: number; height: number },
): Bounds {
  let { x, y, width, height } = startBounds;

  // Adjust based on which handle is being dragged
  if (handle.includes("w")) {
    const newX = x + dx;
    const newWidth = width - dx;
    if (newWidth >= min.width) {
      x = newX;
      width = newWidth;
    } else {
      x = x + width - min.width;
      width = min.width;
    }
  }
  if (handle.includes("e")) {
    const newWidth = width + dx;
    width = Math.max(min.width, newWidth);
  }
  if (handle.includes("n")) {
    const newY = y + dy;
    const newHeight = height - dy;
    if (newHeight >= min.height) {
      y = newY;
      height = newHeight;
    } else {
      y = y + height - min.height;
      height = min.height;
    }
  }
  if (handle.includes("s")) {
    const newHeight = height + dy;
    height = Math.max(min.height, newHeight);
  }

  return { x, y, width, height };
}

/**
 * Convert new bounds back into element-specific patch properties.
 */
function boundsToElementPatch(
  original: DiagramElement,
  bounds: Bounds,
  resizeStartBounds: Bounds,
  handle: HandlePosition,
  measureText: MeasureText,
): Partial<DiagramElement> | null {
  switch (original.type) {
    case "rectangle":
    case "cylinder":
    case "diamond":
    case "image":
    case "icon": {
      return {
        x: bounds.x,
        y: bounds.y,
        width: bounds.width,
        height: bounds.height,
        ...scaledLabelFont(original, bounds, resizeStartBounds),
      };
    }

    case "circle": {
      // Circle radius is min(width, height) / 2 to keep it circular
      const radius = Math.max(
        MIN_SIZE / 2,
        Math.min(bounds.width, bounds.height) / 2,
      );
      return {
        cx: bounds.x + bounds.width / 2,
        cy: bounds.y + bounds.height / 2,
        radius,
        ...scaledLabelFont(original, bounds, resizeStartBounds),
      };
    }

    case "text": {
      // Scale font from the gesture, then hug the resulting glyphs and
      // pin the opposite corner/edge so the box doesn't float off the text.
      const baseFontSize = original.fontSize ?? DEFAULT_TEXT_FONT_SIZE;
      const fontSize = scaleFontSizeForResize(
        baseFontSize,
        bounds,
        resizeStartBounds,
      );
      const size = measureText(original.text, fontSize);
      const { x, y } = anchorTextTopLeft(resizeStartBounds, size, handle);
      return {
        x,
        y,
        width: size.width,
        height: size.height,
        fontSize,
      };
    }

    case "freedraw": {
      // Map each point from the start box into the new one. A flat side
      // (straight stroke) has no extent to scale, so it just moves.
      const from = resizeStartBounds;
      const sizeMap = (v: number, start: number, size: number, next: number, nextSize: number) =>
        size > 0 ? next + ((v - start) / size) * nextSize : v + (next - start);
      return {
        points: original.points.map(([x, y]) => [
          sizeMap(x, from.x, from.width, bounds.x, bounds.width),
          sizeMap(y, from.y, from.height, bounds.y, bounds.height),
        ]),
      };
    }

    case "arrow":
    case "line":
      // Connectors aren't resized via handles
      return null;
  }
}

/** `fontSize` patch that scales a shape's label with its box, if it has one. */
function scaledLabelFont(
  element: DiagramElement,
  bounds: Bounds,
  resizeStartBounds: Bounds,
): { fontSize?: number } {
  if (!isLabeledShape(element) || !element.text) return {};
  return {
    fontSize: scaleFontSizeForResize(
      element.fontSize ?? DEFAULT_SHAPE_LABEL_FONT_SIZE,
      bounds,
      resizeStartBounds,
    ),
  };
}

/**
 * Place content-sized text so the edge/corner opposite the active handle
 * stays fixed through the resize.
 */
function anchorTextTopLeft(
  startBounds: Bounds,
  content: { width: number; height: number },
  handle: HandlePosition,
): { x: number; y: number } {
  const startRight = startBounds.x + startBounds.width;
  const startBottom = startBounds.y + startBounds.height;
  const startCx = startBounds.x + startBounds.width / 2;
  const startCy = startBounds.y + startBounds.height / 2;

  let x: number;
  if (handle.includes("w") && !handle.includes("e")) {
    x = startRight - content.width;
  } else if (handle.includes("e") && !handle.includes("w")) {
    x = startBounds.x;
  } else {
    x = startCx - content.width / 2;
  }

  let y: number;
  if (handle.includes("n") && !handle.includes("s")) {
    y = startBottom - content.height;
  } else if (handle.includes("s") && !handle.includes("n")) {
    y = startBounds.y;
  } else {
    y = startCy - content.height / 2;
  }

  return { x, y };
}
