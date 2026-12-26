// Types
export type {
  ElementType,
  BaseElement,
  RectangleElement,
  CircleElement,
  CylinderElement,
  DiamondElement,
  IconElement,
  ImageElement,
  TextElement,
  ArrowElement,
  LineElement,
  ConnectorElement,
  FreedrawElement,
  BindableElement,
  LabeledShapeElement,
  DiagramElement,
  Viewport,
  DiagramDocument,
} from "./types.js";
export { isConnector, isBindable, isLabeledShape } from "./types.js";

// Validation
export {
  parseDiagramDocument,
  isDiagramDocument,
  isDiagramElement,
} from "./validation.js";

// Geometry
export type { Bounds, ConnectionPoint } from "./geometry.js";
export {
  TEXT_LINE_HEIGHT,
  TEXT_CHAR_WIDTH,
  measureTextSize,
  getDiamondVertices,
  getElementBounds,
  getContentBounds,
  getElementCenter,
  getElementConnectionPoints,
  getAnchorPoint,
  constrainToStraightAngle,
  scaleFontSizeForResize,
} from "./geometry.js";

// Rendering
export type { RoughPathData } from "./render.js";
export { getElementRoughPaths } from "./render.js";

// Seed
export { generateSeed } from "./seed.js";

// Constants
export {
  DEFAULT_VIEWPORT,
  DEFAULT_SHAPE_LABEL_FONT_SIZE,
  DEFAULT_TEXT_FONT_SIZE,
  EMPTY_DOCUMENT,
} from "./constants.js";
