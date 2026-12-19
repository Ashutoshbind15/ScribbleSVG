import { performance } from "node:perf_hooks";
import { parseDiagramDocument, type DiagramDocument, type DiagramElement } from "@scribblesvg/core";
import { hitTest } from "../packages/react-utils/src/editor/hit-test.ts";
import { startDrag, dragPatches } from "../packages/react-utils/src/editor/drag.ts";
import { startResize, resizePatches } from "../packages/react-utils/src/editor/resize.ts";
import { canvasReducer, type CanvasState } from "../packages/react-utils/src/editor/useCanvasReducer.ts";

const elements: DiagramElement[] = [];
for (let i = 0; i < 240; i++) {
  const x = (i % 20) * 140;
  const y = Math.floor(i / 20) * 110;
  const base = { id: `element-${i}`, seed: i + 1, ...(i < 24 ? { groupId: `group-${Math.floor(i / 6)}` } : {}) };
  switch (i % 6) {
    case 0: elements.push({ ...base, type: "rectangle", x, y, width: 100, height: 70, text: `Shape ${i}` }); break;
    case 1: elements.push({ ...base, type: "circle", cx: x + 50, cy: y + 35, radius: 35 }); break;
    case 2: elements.push({ ...base, type: "text", x, y, text: `Diagram label ${i}`, fontSize: 16, width: 120, height: 24 }); break;
    case 3: elements.push({ ...base, type: "image", x, y, width: 100, height: 70, naturalWidth: 400, naturalHeight: 280, src: `/images/example-${i}.png` }); break;
    case 4: elements.push({ ...base, type: "freedraw", points: Array.from({ length: 40 }, (_, p) => [x + p * 2, y + 25 + Math.sin(p / 4) * 15]) }); break;
    case 5: elements.push({ ...base, type: "rectangle", x, y, width: 100, height: 70 }); break;
  }
}
for (let i = 0; i < 60; i++) {
  const source = (i % 40) * 6;
  const target = ((i + 1) % 40) * 6;
  const sx = (source % 20) * 140;
  const sy = Math.floor(source / 20) * 110;
  const tx = (target % 20) * 140;
  const ty = Math.floor(target / 20) * 110;
  elements.push({ type: i % 2 ? "line" : "arrow", id: `connector-${i}`, seed: 241 + i, startX: sx + 100, startY: sy + 35, endX: tx, endY: ty + 35, startBinding: `element-${source}`, endBinding: `element-${target}` });
}
const document: DiagramDocument = { version: 1, viewport: { x: 0, y: 0, zoom: 1 }, elements };
const json = JSON.stringify(document);
const input: unknown = JSON.parse(json);
parseDiagramDocument(input);
const selectedIds = elements.filter((el) => el.groupId === "group-0").map((el) => el.id);
const state: CanvasState = { document, selectedIds: new Set(selectedIds), tool: "select", activeIconId: null, past: [], future: [], historyBatchDepth: 0, size: { width: 800, height: 600 }, fitPending: false };
const points = Array.from({ length: 100 }, (_, i) => ({ x: (i % 10) * 300 + 50, y: Math.floor(i / 10) * 140 + 35 }));
const warmups = 20;
const runs = 100;
function benchmark(name: string, run: () => unknown) {
  for (let i = 0; i < warmups; i++) run();
  const samples: number[] = [];
  for (let i = 0; i < runs; i++) {
    const start = performance.now();
    run();
    samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  const median = (samples[runs / 2 - 1] + samples[runs / 2]) / 2;
  const p95 = samples[Math.ceil(runs * 0.95) - 1];
  console.log(`${name.padEnd(32)} median ${median.toFixed(3)} ms  p95 ${p95.toFixed(3)} ms`);
}
console.log(`300 elements; ${warmups} warmups, ${runs} runs; hitTest: ${points.length} points per run`);
benchmark("parseDiagramDocument", () => parseDiagramDocument(input));
benchmark("hitTest grid", () => { for (const point of points) hitTest(point, elements); });
benchmark("drag group + reanchor", () => {
  const drag = startDrag(elements, selectedIds, { x: 0, y: 0 });
  return canvasReducer(state, { type: "UPDATE_ELEMENTS", updates: dragPatches(drag, { x: 25, y: 15 }), reanchor: true });
});
benchmark("resize selection", () => {
  const resize = startResize(elements, "element-0", "se", { x: 100, y: 70 });
  if (!resize) throw new Error("Resize fixture missing");
  return resizePatches(resize, { x: 125, y: 85 });
});
benchmark("JSON.stringify", () => JSON.stringify(document));
