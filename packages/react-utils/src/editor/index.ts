"use client";

// Canvas components
export { DiagramCanvas } from "./DiagramCanvas.js";
export type { DiagramCanvasProps } from "./DiagramCanvas.js";
export { Toolbar } from "./Toolbar.js";
export { ElementRenderer } from "./ElementRenderer.js";
export { SelectionOverlay } from "./SelectionOverlay.js";
export { MarqueeOverlay } from "./MarqueeOverlay.js";
export { ResizeHandles } from "./ResizeHandles.js";
export { ArrowPreview } from "./ArrowPreview.js";
export { TextRenderer } from "./TextRenderer.js";
export { InlineTextEditor } from "./InlineTextEditor.js";
export type { EditingTarget } from "./InlineTextEditor.js";

// Icons catalog
export type {
  DiagramIcon,
  IconRenderMode,
  ParsedIconSvg,
  CatalogPartition,
} from "../icons.js";
export {
  resolveDiagramIcon,
  getIconRenderMode,
  partitionIconCatalog,
  parseIconSvg,
} from "../icons.js";

// State management
export { useCanvasReducer, canvasReducer } from "./useCanvasReducer.js";
export type {
  CanvasState,
  CanvasAction,
  ToolType,
  HistorySnapshot,
} from "./useCanvasReducer.js";

// Coordinate utilities
export { screenToCanvas, canvasToScreen, getViewBox } from "./coordinate-utils.js";

// Zoom
export { MIN_ZOOM, MAX_ZOOM, fitViewport } from "./zoom.js";

// Hit testing
export {
  hitTest,
  hitTestElement,
  hitTestOutline,
  hitTestSelection,
  hitTestGroupSelection,
  getGroupSelectionBounds,
  GROUP_SELECTION_PADDING,
  OUTLINE_HIT_TOLERANCE_PX,
  hitTestResizeHandle,
  hitTestMarquee,
  resolveMarqueeSelection,
  boundsFromPoints,
  boundsIntersect,
  MARQUEE_CLICK_THRESHOLD_PX,
  getResizeHandles,
  getElementsBounds,
  CORNER_HANDLES,
  HANDLE_CURSORS,
} from "./hit-test.js";
export {
  computeGroupScale,
  getGroupScalePatches,
  getMinGroupScale,
  getScaleAnchor,
} from "./group-scale.js";
export type {
  HandlePosition,
  HandleInfo,
  MarqueeSelectionResult,
} from "./hit-test.js";

// Interaction hooks
export { useCanvasInteraction } from "./useCanvasInteraction.js";
export { startDrag, dragPatches } from "./drag.js";
export type { DragSession } from "./drag.js";
export { startResize, startGroupScale, resizePatches } from "./resize.js";
export type { ResizeSession } from "./resize.js";
export type { Gesture } from "./gesture.js";
export { useArrowCreation } from "./useArrowCreation.js";
export type { ConnectorKind, ArrowStartState } from "./useArrowCreation.js";

// Clipboard
export {
  PASTE_OFFSET,
  collectCopyElements,
  cloneElementsForPaste,
  translateElement,
  serializeClipboard,
  parseClipboard,
} from "./clipboard.js";
export type { ClipboardPayload, ClipboardWriteAction } from "./clipboard.js";
