import type { Viewport, DiagramDocument } from "./types.js";

export const DEFAULT_VIEWPORT: Viewport = { x: 0, y: 0, zoom: 1 };

/** Default font size for labels inside shapes (rectangle, circle, cylinder, diamond) */
export const DEFAULT_SHAPE_LABEL_FONT_SIZE = 14;

/** Default font size for standalone text elements */
export const DEFAULT_TEXT_FONT_SIZE = 16;

export const EMPTY_DOCUMENT: DiagramDocument = {
  version: 1,
  viewport: DEFAULT_VIEWPORT,
  elements: [],
};
