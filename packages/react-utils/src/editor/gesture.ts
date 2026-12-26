/**
 * The pointer gesture in progress on the canvas, and its pure transitions.
 * `useCanvasInteraction` holds one `Gesture`, driven by a single pointer:
 * its pointer-up releases it; pointercancel, lost capture or Escape abort it.
 */
import type { Bounds, DiagramElement, Viewport } from "@scribblesvg/core";
import { boundsFromPoints, HANDLE_CURSORS } from "./hit-test.js";
import type { CanvasAction } from "./useCanvasReducer.js";

import type { DragSession } from "./drag.js";
import type { ResizeSession } from "./resize.js";
import type { DrawSession } from "./draw.js";

type Point = { x: number; y: number };

/** Screen-space pointer travel below which a press-release counts as a click. */
export const CLICK_SLOP_PX = 3;

export type CreationType = "rectangle" | "circle" | "cylinder" | "diamond" | "icon";

/**
 * A press on the sole selection: released without moving, the click opens
 * that element's text editor.
 */
export type PendingEdit = { elementId: string; screenStart: Point };

type ActiveGesture =
  | { type: "panning"; screenStart: Point; viewportStart: Point }
  | ({ type: "dragging"; pendingEdit: PendingEdit | null } & DragSession)
  | ({ type: "resizing" } & ResizeSession)
  /** Click-drag out the size of a just-added element. */
  | { type: "creating"; elementType: CreationType; elementId: string; startPoint: Point }
  /** A pencil stroke growing from press to release. */
  | ({ type: "drawing" } & DrawSession)
  | {
      type: "marqueeing";
      startPoint: Point;
      currentPoint: Point;
      /** Screen point at press, to tell a click from a drag. */
      screenStart: Point;
      /** Shift held at press: add to the selection on release. */
      additive: boolean;
    };

/**
 * Idle, or a gesture driven by the pointer that pressed: `pointerId` is that
 * pointer's, and events from any other pointer leave the gesture alone.
 */
export type Gesture = { type: "none" } | (ActiveGesture & { pointerId: number });

export const IDLE: Gesture = { type: "none" };

/**
 * How a gesture ends: `release` keeps its changes, `abort` puts back the
 * elements and selection from before the press.
 */
export type GestureEnd = "release" | "abort";

/** The parts of a pointer event that decide whether it ends a gesture. */
export type PointerSignal = { type: string; pointerId: number; pointerType: string; buttons: number };

/** Whether `pointerId` is the pointer driving `gesture`. */
export function ownsPointer(gesture: Gesture, pointerId: number): boolean {
  return gesture.type !== "none" && gesture.pointerId === pointerId;
}

/**
 * How pointer event `e` ends `gesture`, or null if it doesn't. Only the
 * gesture's own pointer can end it. Its pointer-up releases it. Its
 * pointercancel or lost capture (the browser took the pointer) aborts it, as
 * does a new press or a buttonless mouse move: either means its release never
 * arrived. Lost capture after pointer-up finds the gesture already idle.
 */
export function gestureEnd(gesture: Gesture, e: PointerSignal): GestureEnd | null {
  if (!ownsPointer(gesture, e.pointerId)) return null;
  switch (e.type) {
    case "pointerup":
      return "release";
    case "pointercancel":
    case "lostpointercapture":
    case "pointerdown":
      return "abort";
    case "pointermove":
      return e.pointerType === "mouse" && e.buttons === 0 ? "abort" : null;
    default:
      return null;
  }
}

/**
 * What a press does to `gesture`: `start` one when idle, `ignore` another
 * pointer's press, or `abort` the gesture when its own pointer presses again
 * (its release never arrived). An aborting press starts nothing, since its
 * handler still sees the elements from before the rollback.
 */
export function pressClaim(gesture: Gesture, e: PointerSignal): "start" | "ignore" | "abort" {
  if (gesture.type === "none") return "start";
  return gestureEnd(gesture, e) ? "abort" : "ignore";
}

/**
 * Whether `gesture` changes elements, so its press opens a history batch.
 * Panning and the marquee don't.
 */
export function opensHistory(gesture: Gesture): boolean {
  switch (gesture.type) {
    case "dragging":
    case "resizing":
    case "creating":
    case "drawing":
      return true;
    case "panning":
    case "marqueeing":
    case "none":
      return false;
  }
}

/**
 * The action that closes the history batch `gesture` opened at its press:
 * `END_HISTORY` on release, `CANCEL_HISTORY` on abort.
 */
export function closeGestureHistory(gesture: Gesture, end: GestureEnd): CanvasAction | null {
  if (!opensHistory(gesture)) return null;
  return { type: end === "release" ? "END_HISTORY" : "CANCEL_HISTORY" };
}

/** The marquee follows the pointer; other gestures are unchanged. */
export function moveMarquee(gesture: Gesture, point: Point): Gesture {
  return gesture.type === "marqueeing" ? { ...gesture, currentPoint: point } : gesture;
}

export function getMarqueeBounds(gesture: Gesture): Bounds | null {
  return gesture.type === "marqueeing"
    ? boundsFromPoints(gesture.startPoint, gesture.currentPoint)
    : null;
}

/** Viewport while panning with the pointer at `screenPoint`. */
export function panViewport(
  gesture: Extract<Gesture, { type: "panning" }>,
  viewport: Viewport,
  screenPoint: Point,
): Viewport {
  return {
    ...viewport,
    x: gesture.viewportStart.x - (screenPoint.x - gesture.screenStart.x) / viewport.zoom,
    y: gesture.viewportStart.y - (screenPoint.y - gesture.screenStart.y) / viewport.zoom,
  };
}

/** Click-drag out the size of `element`, just added at `point`. */
export function startCreation(
  elementType: CreationType,
  element: DiagramElement,
  point: Point,
  pointerId: number,
): Extract<Gesture, { type: "creating" }> {
  return { type: "creating", elementType, elementId: element.id, startPoint: point, pointerId };
}

/** Size patch for an element being click-dragged out from its start point. */
export function creationPatch(
  gesture: Extract<Gesture, { type: "creating" }>,
  point: Point,
): Partial<DiagramElement> {
  const start = gesture.startPoint;
  const dx = point.x - start.x;
  const dy = point.y - start.y;
  if (gesture.elementType === "circle") {
    return { cx: start.x, cy: start.y, radius: Math.max(10, Math.hypot(dx, dy)) };
  }
  return {
    x: Math.min(start.x, point.x),
    y: Math.min(start.y, point.y),
    width: Math.max(20, Math.abs(dx)),
    height: Math.max(20, Math.abs(dy)),
  };
}

/** The element whose text editor a drag's release opens, if it was a click. */
export function clickEditTarget(
  gesture: Extract<Gesture, { type: "dragging" }>,
  screenEnd: Point,
): string | null {
  const { pendingEdit } = gesture;
  if (!pendingEdit) return null;
  const travel = Math.hypot(
    screenEnd.x - pendingEdit.screenStart.x,
    screenEnd.y - pendingEdit.screenStart.y,
  );
  return travel < CLICK_SLOP_PX ? pendingEdit.elementId : null;
}

/** Cursor the gesture sets, or null to fall back to the tool's cursor. */
export function gestureCursor(gesture: Gesture): string | null {
  switch (gesture.type) {
    case "panning":
      return "grabbing";
    case "resizing":
      return HANDLE_CURSORS[gesture.handle];
    case "dragging":
      return "move";
    case "marqueeing":
      return "crosshair";
    case "creating":
    case "drawing":
    case "none":
      return null;
  }
}
