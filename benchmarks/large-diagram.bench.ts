import { createRequire } from "node:module";
import { cpus } from "node:os";
import {
  getElementBounds,
  getElementCenter,
  getElementRoughPaths,
  parseDiagramDocument,
  type DiagramDocument,
  type DiagramElement,
} from "@scribblesvg/core";
import { DiagramRenderer } from "@scribblesvg/react-utils/renderer";
import { dragPatches, startDrag } from "../packages/react-utils/src/editor/drag.ts";
import { expandToGroups } from "../packages/react-utils/src/editor/groups.ts";
import {
  boundsFromPoints,
  getElementsBounds,
  hitTestGroupSelection,
  hitTestMarquee,
  hitTestSelection,
  resolveMarqueeSelection,
} from "../packages/react-utils/src/editor/hit-test.ts";
import { resizePatches, startGroupScale } from "../packages/react-utils/src/editor/resize.ts";
import { canvasReducer, type CanvasState } from "../packages/react-utils/src/editor/useCanvasReducer.ts";
import { buildLargeDiagram } from "./large-diagram.ts";

// Render with the React copy the renderer package itself resolves, so hooks
// inside it see one React.
const requireFromRenderer = createRequire(new URL("../packages/react-utils/package.json", import.meta.url));
const { createElement } = requireFromRenderer("react") as { createElement: (type: unknown, props: object) => unknown };
const { renderToStaticMarkup } = requireFromRenderer("react-dom/server") as { renderToStaticMarkup: (node: unknown) => string };

const FRAME_MS = 1000 / 60;
const json = JSON.stringify(buildLargeDiagram());
const doc = parseDiagramDocument(JSON.parse(json));
const { elements } = doc;
const ZOOM = doc.viewport.zoom;
const byId = new Map(elements.map((element) => [element.id, element]));
const el = (id: string): DiagramElement => {
  const found = byId.get(id);
  if (!found) throw new Error(`Fixture has no element "${id}"`);
  return found;
};

function alongConnector(id: string, t: number) {
  const line = el(id);
  if (line.type !== "line" && line.type !== "arrow") throw new Error(`${id} is not a connector`);
  return { x: line.startX + (line.endX - line.startX) * t, y: line.startY + (line.endY - line.startY) * t };
}

function pointOnStroke(id: string) {
  const stroke = el(id);
  if (stroke.type !== "freedraw") throw new Error(`${id} is not a stroke`);
  const [x, y] = stroke.points[Math.floor(stroke.points.length / 4)]!;
  return { x, y };
}

// ── Timing ──

interface Result {
  name: string;
  when: string;
  median: number;
  p95: number;
  perFrame: boolean;
}

const results: Result[] = [];

/**
 * Times `run` until about 300 ms of samples exist. Fast calls are batched so
 * each sample spans at least 0.2 ms, then reported per call.
 */
function measure(name: string, when: string, perFrame: boolean, run: () => unknown) {
  for (let i = 0; i < 20; i++) run();
  let batch = 1;
  for (;;) {
    const start = performance.now();
    for (let i = 0; i < batch; i++) run();
    if (performance.now() - start >= 0.2) break;
    batch *= 2;
  }
  const samples: number[] = [];
  const end = performance.now() + 300;
  while (samples.length < 30 || (performance.now() < end && samples.length < 2000)) {
    const start = performance.now();
    for (let i = 0; i < batch; i++) run();
    samples.push((performance.now() - start) / batch);
  }
  samples.sort((a, b) => a - b);
  const at = (q: number) => samples[Math.min(samples.length - 1, Math.floor(q * samples.length))]!;
  results.push({ name, when, median: at(0.5), p95: at(0.95), perFrame });
}

// ── Load ──

measure("JSON.parse + parseDiagramDocument", "once per load", false, () => parseDiagramDocument(JSON.parse(json)));
measure("parseDiagramDocument (already parsed)", "once per load", false, () => parseDiagramDocument(doc));

// ── Render ──

measure(`getElementRoughPaths, all ${elements.length} elements`, "editor mount; every DiagramRenderer render", false, () => {
  for (const element of elements) getElementRoughPaths(element);
});
measure("renderToStaticMarkup(<DiagramRenderer>)", "SSR / export; every DiagramRenderer render", false, () =>
  renderToStaticMarkup(createElement(DiagramRenderer, { document: doc })));

// ── Hover: hitTestSelection on every idle pointer move ──

const onLeftEdge = (id: string) => {
  const b = getElementBounds(el(id));
  return { x: b.x + 1, y: b.y + b.height / 2 };
};
const emptySpace = { x: 1100, y: 1330 };
const hoverTargets: [string, { x: number; y: number }, string | null][] = [
  ["freehand note (top of z-order)", pointOnStroke("notes/hot-partition-ring"), "notes/hot-partition-ring"],
  ["service card outline", onLeftEdge("us-east/payments/refunds-worker"), "us-east/payments/refunds-worker"],
  ["client-to-region arrow", alongConnector("clients/partners->eu-west/edge-lb", 0.5), "clients/partners->eu-west/edge-lb"],
  ["service card centre (label hotspot)", getElementCenter(el("eu-west/accounts/profile-api")), "eu-west/accounts/profile-api"],
  ["region frame outline (bottom of z-order)", { x: 40, y: 900 }, "us-east/frame"],
  ["empty space inside a cluster", emptySpace, null],
  ["blank canvas outside the diagram", { x: 3400, y: 2000 }, null],
];
for (const [name, point, expected] of hoverTargets) {
  const hit = hitTestSelection(point, elements, ZOOM)?.id ?? null;
  if (hit !== expected) throw new Error(`Hover over ${name} hit ${hit}, expected ${expected}`);
  measure(`hitTestSelection: ${name}`, "every hover move", true, () => hitTestSelection(point, elements, ZOOM));
}

const cluster = new Set(expandToGroups(elements, ["us-east/checkout/cart-api"]));
measure(`hover with a ${cluster.size}-element group selected (empty space)`, "every hover move", true, () =>
  hitTestSelection(emptySpace, elements, ZOOM, cluster) !== null || hitTestGroupSelection(emptySpace, elements, cluster));

// ── Marquee around one cluster ──

const frame = getElementBounds(el("us-east/checkout/frame"));
const marqueeStart = { x: frame.x - 10, y: frame.y - 10 };
const marqueeEnd = { x: frame.x + frame.width + 10, y: frame.y + frame.height + 10 };
const marquee = boundsFromPoints(marqueeStart, marqueeEnd);
const marqueeHits = hitTestMarquee(marquee, elements).length;
measure(`hitTestMarquee around a cluster (${marqueeHits} hits)`, "once per marquee release", false, () => hitTestMarquee(marquee, elements));
measure("resolveMarqueeSelection incl. group expansion", "once per marquee release", false, () =>
  resolveMarqueeSelection({
    startPoint: marqueeStart, endPoint: marqueeEnd,
    screenStart: { x: 0, y: 0 }, screenEnd: { x: 200, y: 200 },
    additive: false, selectedIds: new Set(), elements,
  }));

// ── Drag and group scale of a cluster with bound connectors ──

const ids = [...cluster];
const boundOutside = elements.filter((c) =>
  (c.type === "arrow" || c.type === "line") &&
  !cluster.has(c.id) &&
  ((c.startBinding !== undefined && cluster.has(c.startBinding)) || (c.endBinding !== undefined && cluster.has(c.endBinding)))).length;
const gestureState: CanvasState = canvasReducer({
  document: doc, selectedIds: cluster, tool: "select", activeIconId: null,
  pencilSmoothing: true, past: [], future: [], historyBatchDepth: 0,
  size: { width: 1440, height: 900 }, fitPending: false,
}, { type: "BEGIN_HISTORY" });

/** A pointer path of `n` moves wandering up to 120 canvas units from `from`. */
function pointerPath(from: { x: number; y: number }, n: number) {
  return Array.from({ length: n }, (_, i) => ({
    x: from.x + 120 * Math.sin(i / 9),
    y: from.y + 80 * Math.sin(i / 13),
  }));
}

/** Per-move cost of a gesture: model update, then Rough.js for what changed. */
function measureGesture(label: string, patchesAt: (point: { x: number; y: number }) => { id: string; patch: Partial<DiagramElement> }[], from: { x: number; y: number }) {
  const path = pointerPath(from, 240);
  let i = 0;
  const next = () => path[i++ % path.length]!;

  measure(`${label}: patches`, "every gesture move", true, () => patchesAt(next()));
  let state = gestureState;
  measure(`${label}: patches + UPDATE_ELEMENTS (reanchor)`, "every gesture move", true, () => {
    state = canvasReducer(state, { type: "UPDATE_ELEMENTS", updates: patchesAt(next()), reanchor: true });
  });
  // The editor memoises Rough.js paths per element object, so only elements
  // the move replaced are drawn again.
  state = gestureState;
  measure(`${label}: model + Rough.js for changed elements`, "every gesture move", true, () => {
    const before = state.document.elements;
    state = canvasReducer(state, { type: "UPDATE_ELEMENTS", updates: patchesAt(next()), reanchor: true });
    state.document.elements.forEach((element, index) => {
      if (element !== before[index]) getElementRoughPaths(element);
    });
  });
}

const grabPoint = getElementCenter(el("us-east/checkout/cart-api"));
const drag = startDrag(elements, ids, grabPoint);
measureGesture("Drag group", (p) => dragPatches(drag, p), grabPoint);

const groupBounds = getElementsBounds(elements.filter((e) => cluster.has(e.id)))!;
const corner = { x: groupBounds.x + groupBounds.width, y: groupBounds.y + groupBounds.height };
const scale = startGroupScale(elements, cluster, "se", corner)!;
measureGesture("Scale group from a corner", (p) => resizePatches(scale, p), corner);

// ── Report ──

const ms = (value: number) => (value >= 0.1 ? value.toFixed(2) : value.toFixed(4));
const counts = new Map<string, number>();
for (const element of elements) counts.set(element.type, (counts.get(element.type) ?? 0) + 1);

console.log(`Large diagram: ${elements.length} elements (${[...counts].map(([type, n]) => `${n} ${type}`).join(", ")}), ${(json.length / 1024).toFixed(0)} KB of JSON`);
console.log(`Gestures move the us-east Checkout group: ${ids.length} elements, plus ${boundOutside} connectors bound to it from outside`);
console.log(`Node ${process.version}, ${cpus()[0]?.model ?? "unknown CPU"}`);
console.log("");
console.log("| Operation | Runs | Median (ms) | p95 (ms) | Of a 16.7 ms frame |");
console.log("|---|---|---:|---:|---:|");
for (const r of results) {
  const share = r.perFrame ? `${((r.p95 / FRAME_MS) * 100).toFixed(1)}% (p95)` : "–";
  console.log(`| ${r.name} | ${r.when} | ${ms(r.median)} | ${ms(r.p95)} | ${share} |`);
}
