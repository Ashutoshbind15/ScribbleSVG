import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  EMPTY_DOCUMENT,
  type CircleElement,
  type DiagramElement,
  type RectangleElement,
} from "@scribblesvg/core";
import {
  CLICK_SLOP_PX,
  IDLE,
  clickEditTarget,
  closeGestureHistory,
  creationPatch,
  gestureCursor,
  gestureEnd,
  getMarqueeBounds,
  moveMarquee,
  opensHistory,
  ownsPointer,
  panViewport,
  pressClaim,
  startCreation,
  type Gesture,
  type GestureEnd,
  type PointerSignal,
} from "../packages/react-utils/src/editor/gesture.ts";
import { dragPatches, startDrag } from "../packages/react-utils/src/editor/drag.ts";
import { drawPatch, startDraw } from "../packages/react-utils/src/editor/draw.ts";
import { resizePatches, startGroupScale, startResize } from "../packages/react-utils/src/editor/resize.ts";
import { canvasReducer, type CanvasState } from "../packages/react-utils/src/editor/useCanvasReducer.ts";

const dragSession = { startCanvasPoint: { x: 0, y: 0 }, originalElements: [] };
const resizeSession = {
  kind: "group" as const, ids: new Set<string>(), startCanvasPoint: { x: 0, y: 0 },
  startBounds: { x: 0, y: 0, width: 100, height: 100 },
  anchor: { x: 0, y: 0 }, minScale: 0.2, originalElements: [],
};

const marquee: Gesture = {
  type: "marqueeing",
  startPoint: { x: 10, y: 10 },
  currentPoint: { x: 10, y: 10 },
  screenStart: { x: 100, y: 100 },
  additive: false,
  pointerId: 1,
};

test("the marquee follows the pointer and its bounds are derived from it", () => {
  const moved = moveMarquee(marquee, { x: -20, y: 50 });
  assert.deepEqual(getMarqueeBounds(moved), { x: -20, y: 10, width: 30, height: 40 });
  assert.equal(getMarqueeBounds(IDLE), null);
});

test("moving the pointer only changes a marquee", () => {
  const dragging: Gesture = { type: "dragging", ...dragSession, pendingEdit: null, pointerId: 1 };
  assert.equal(moveMarquee(dragging, { x: 1, y: 1 }), dragging);
  assert.equal(moveMarquee(IDLE, { x: 1, y: 1 }), IDLE);
});

test("panning moves the viewport against the pointer, scaled by zoom", () => {
  const panning = {
    type: "panning" as const,
    screenStart: { x: 100, y: 100 },
    viewportStart: { x: 0, y: 0 },
    pointerId: 1,
  };
  assert.deepEqual(
    panViewport(panning, { x: 999, y: 999, zoom: 2 }, { x: 140, y: 80 }),
    { x: -20, y: 10, zoom: 2 },
  );
});

test("creating drags out a box from the start point either way, with a minimum size", () => {
  const creating = {
    type: "creating" as const,
    elementType: "rectangle" as const,
    elementId: "r",
    startPoint: { x: 100, y: 100 },
    pointerId: 1,
  };
  assert.deepEqual(creationPatch(creating, { x: 40, y: 160 }), {
    x: 40,
    y: 100,
    width: 60,
    height: 60,
  });
  assert.deepEqual(creationPatch(creating, { x: 105, y: 95 }), {
    x: 100,
    y: 95,
    width: 20,
    height: 20,
  });
});

test("creating a circle sets its radius from the start point", () => {
  const creating = {
    type: "creating" as const,
    elementType: "circle" as const,
    elementId: "c",
    startPoint: { x: 0, y: 0 },
    pointerId: 1,
  };
  assert.deepEqual(creationPatch(creating, { x: 30, y: 40 }), { cx: 0, cy: 0, radius: 50 });
  assert.deepEqual(creationPatch(creating, { x: 1, y: 1 }), { cx: 0, cy: 0, radius: 10 });
});

test("a drag's release opens the text editor only for a click on the sole selection", () => {
  const press = { type: "dragging" as const, ...dragSession, pendingEdit: { elementId: "a", screenStart: { x: 0, y: 0 } }, pointerId: 1 };
  assert.equal(clickEditTarget(press, { x: 1, y: 1 }), "a");
  assert.equal(clickEditTarget(press, { x: CLICK_SLOP_PX, y: 0 }), null);
  assert.equal(clickEditTarget({ type: "dragging", ...dragSession, pendingEdit: null, pointerId: 1 }, { x: 0, y: 0 }), null);
});

test("each gesture sets its cursor; idle and creating defer to the tool", () => {
  assert.equal(gestureCursor({ type: "panning", screenStart: { x: 0, y: 0 }, viewportStart: { x: 0, y: 0 }, pointerId: 1 }), "grabbing");
  assert.equal(gestureCursor({ type: "resizing", ...resizeSession, handle: "e", pointerId: 1 }), "ew-resize");
  assert.equal(gestureCursor({ type: "dragging", ...dragSession, pendingEdit: null, pointerId: 1 }), "move");
  assert.equal(gestureCursor(marquee), "crosshair");
  assert.equal(gestureCursor(IDLE), null);
  assert.equal(
    gestureCursor({ type: "creating", elementType: "icon", elementId: "i", startPoint: { x: 0, y: 0 }, pointerId: 1 }),
    null,
  );
});

// ── Pointer ownership, cancellation and rollback ──
//
// `Session` follows what useCanvasInteraction does: each press dispatches
// to the reducer and stores a gesture, a pointer event ends it only when
// `gestureEnd` says so, and ending it dispatches `closeGestureHistory`.

const PEN = 1;
const PALM = 2;

const rect: RectangleElement = { type: "rectangle", id: "r", seed: 1, x: 0, y: 0, width: 100, height: 100 };
const circle: CircleElement = { type: "circle", id: "c", seed: 2, cx: 300, cy: 50, radius: 50 };
const earlier = { elements: [] as DiagramElement[], selectedIds: [] };

const base: CanvasState = {
  document: { ...EMPTY_DOCUMENT, elements: [rect, circle] },
  selectedIds: new Set(["r", "c"]),
  tool: "select",
  activeIconId: null,
  pencilSmoothing: false,
  past: [earlier],
  future: [],
  historyBatchDepth: 0,
  size: { width: 800, height: 600 },
  fitPending: false,
};

type Session = { state: CanvasState; gesture: Gesture };

function pointer(type: string, pointerId = PEN, extra: Partial<PointerSignal> = {}): PointerSignal {
  return { type, pointerId, pointerType: "pen", buttons: type === "pointerup" ? 0 : 1, ...extra };
}

function finish(session: Session, end: GestureEnd): Session {
  const history = closeGestureHistory(session.gesture, end);
  return { gesture: IDLE, state: history ? canvasReducer(session.state, history) : session.state };
}

function deliver(session: Session, e: PointerSignal): Session {
  const end = gestureEnd(session.gesture, e);
  return end ? finish(session, end) : session;
}

const escape = (session: Session) => finish(session, "abort");

function run(state: CanvasState, ...actions: Parameters<typeof canvasReducer>[1][]) {
  return actions.reduce(canvasReducer, state);
}

/** Each gesture pressed by PEN and moved once. */
const gestures: Record<string, () => Session> = {
  drag() {
    const gesture = { type: "dragging" as const, pendingEdit: null, pointerId: PEN, ...startDrag(base.document.elements, ["r"], { x: 50, y: 50 }) };
    const state = run(base, { type: "BEGIN_HISTORY" }, { type: "UPDATE_ELEMENTS", updates: dragPatches(gesture, { x: 90, y: 70 }), reanchor: true });
    return { gesture, state };
  },
  resize() {
    const session = startResize(base.document.elements, "r", "se", { x: 100, y: 100 })!;
    const gesture = { type: "resizing" as const, ...session, pointerId: PEN };
    const state = run(base, { type: "BEGIN_HISTORY" }, { type: "UPDATE_ELEMENTS", updates: resizePatches(gesture, { x: 160, y: 140 }, true), reanchor: true });
    return { gesture, state };
  },
  "group scale"() {
    const session = startGroupScale(base.document.elements, base.selectedIds, "se", { x: 350, y: 100 })!;
    const gesture = { type: "resizing" as const, ...session, pointerId: PEN };
    const state = run(base, { type: "BEGIN_HISTORY" }, { type: "UPDATE_ELEMENTS", updates: resizePatches(gesture, { x: 700, y: 200 }), reanchor: true });
    return { gesture, state };
  },
  "shape creation"() {
    const element: RectangleElement = { type: "rectangle", id: "new", seed: 3, x: 200, y: 200, width: 150, height: 80 };
    const gesture = startCreation("rectangle", element, { x: 200, y: 200 }, PEN);
    const state = run(
      base,
      { type: "BEGIN_HISTORY" },
      { type: "PLACE_ELEMENT", element },
      { type: "UPDATE_ELEMENT", id: "new", patch: creationPatch(gesture, { x: 260, y: 250 }) },
    );
    return { gesture, state };
  },
  pencil() {
    const element = { type: "freedraw" as const, id: "s", seed: 4, points: [[0, 0]] as [number, number][] };
    const gesture = { type: "drawing" as const, ...startDraw(element, 1, false), pointerId: PEN };
    const state = run(
      base,
      { type: "BEGIN_HISTORY" },
      { type: "PLACE_ELEMENT", element, select: false },
      { type: "UPDATE_ELEMENT", id: "s", patch: drawPatch(gesture, [{ x: 10, y: 10 }]) },
    );
    return { gesture, state };
  },
  marquee() {
    return { gesture: moveMarquee({ ...marquee, pointerId: PEN }, { x: 400, y: 400 }), state: base };
  },
};

/** Elements, selection and undo history exactly as before the press. */
function assertRolledBack({ state, gesture }: Session) {
  assert.equal(gesture, IDLE);
  assert.equal(state.document.elements, base.document.elements);
  assert.deepEqual([...state.selectedIds], [...base.selectedIds]);
  assert.deepEqual(state.past, base.past);
  assert.equal(state.historyBatchDepth, 0);
}

describe("a gesture follows only the pointer that pressed", () => {
  for (const [name, press] of Object.entries(gestures)) {
    test(`${name}: another pointer's moves, releases and cancels are ignored`, () => {
      const session = press();
      assert.ok(ownsPointer(session.gesture, PEN));
      assert.equal(ownsPointer(session.gesture, PALM), false);
      for (const type of ["pointermove", "pointerup", "pointercancel", "lostpointercapture", "pointerdown"]) {
        assert.equal(deliver(session, pointer(type, PALM)), session, type);
      }
    });
  }

  test("an idle canvas owns no pointer, so stray ends do nothing", () => {
    const idle = { gesture: IDLE, state: base };
    assert.equal(ownsPointer(IDLE, PEN), false);
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
      assert.equal(deliver(idle, pointer(type)), idle);
    }
  });

  test("the gesture's own moves carry on; a buttonless mouse move means its release was lost", () => {
    const { gesture } = gestures.drag!();
    assert.equal(gestureEnd(gesture, pointer("pointermove")), null);
    assert.equal(gestureEnd(gesture, pointer("pointermove", PEN, { pointerType: "touch" })), null);
    assert.equal(gestureEnd(gesture, pointer("pointermove", PEN, { pointerType: "pen", buttons: 0 })), null);
    assert.equal(gestureEnd(gesture, pointer("pointermove", PEN, { pointerType: "mouse", buttons: 0 })), "abort");
    assert.equal(gestureEnd(gesture, pointer("pointermove", PEN, { pointerType: "mouse", buttons: 4 })), null);
  });

  test("a new press from the gesture's own pointer aborts it: its release never arrived", () => {
    assertRolledBack(deliver(gestures.drag!(), pointer("pointerdown")));
  });
});

describe("a press claims the canvas only when it is idle", () => {
  test("an idle canvas lets any press start a gesture", () => {
    assert.equal(pressClaim(IDLE, pointer("pointerdown")), "start");
    assert.equal(pressClaim(IDLE, pointer("pointerdown", PALM)), "start");
  });

  for (const [name, press] of Object.entries(gestures)) {
    test(`${name}: another pointer's press is ignored and leaves the gesture running`, () => {
      const session = press();
      assert.equal(pressClaim(session.gesture, pointer("pointerdown", PALM)), "ignore");
    });

    test(`${name}: a stale press from its own pointer only aborts, and the next press starts clean`, () => {
      const session = press();
      assert.equal(pressClaim(session.gesture, pointer("pointerdown")), "abort");
      const aborted = finish(session, "abort");
      assertRolledBack(aborted);
      assert.equal(pressClaim(aborted.gesture, pointer("pointerdown")), "start");
    });
  }
});

describe("a gesture opens a history batch exactly when it closes one", () => {
  for (const [name, press] of Object.entries(gestures)) {
    test(name, () => {
      const { gesture } = press();
      const opened = run(base, ...(opensHistory(gesture) ? [{ type: "BEGIN_HISTORY" } as const] : []));
      for (const end of ["release", "abort"] as const) {
        const closed = finish({ gesture, state: opened }, end).state;
        assert.equal(closed.historyBatchDepth, 0, end);
      }
      assert.equal(opensHistory(gesture), name !== "marquee");
    });
  }
});

describe("the browser taking the pointer rolls the gesture back", () => {
  for (const [name, press] of Object.entries(gestures)) {
    for (const type of ["pointercancel", "lostpointercapture"]) {
      test(`${name}: ${type}`, () => assertRolledBack(deliver(press(), pointer(type))));
    }
  }

  test("pointercancel followed by lost capture rolls back once", () => {
    const cancelled = deliver(gestures.drag!(), pointer("pointercancel"));
    assert.equal(deliver(cancelled, pointer("lostpointercapture")), cancelled);
    assertRolledBack(cancelled);
  });
});

describe("a release keeps the change, and the lost capture after it does nothing", () => {
  for (const name of ["drag", "resize", "group scale", "shape creation", "pencil"]) {
    test(name, () => {
      const pressed = gestures[name]!();
      const released = deliver(pressed, pointer("pointerup"));
      assert.equal(released.gesture, IDLE);
      assert.equal(released.state.document.elements, pressed.state.document.elements);
      assert.equal(released.state.historyBatchDepth, 0);
      assert.equal(released.state.past.length, base.past.length + 1);

      assert.equal(deliver(released, pointer("lostpointercapture")), released);

      const undone = canvasReducer(released.state, { type: "UNDO" });
      assert.equal(undone.document.elements, base.document.elements);
    });
  }

  test("marquee release changes no elements and opens no history", () => {
    const released = deliver(gestures.marquee!(), pointer("pointerup"));
    assert.equal(released.state, base);
    assert.equal(released.gesture, IDLE);
  });
});

describe("Escape aborts any gesture in one step", () => {
  for (const [name, press] of Object.entries(gestures)) {
    test(name, () => {
      const cancelled = escape(press());
      assertRolledBack(cancelled);
      assert.equal(getMarqueeBounds(cancelled.gesture), null);
      // Its pointer's release and lost capture then find nothing to end.
      assert.equal(deliver(cancelled, pointer("pointerup")), cancelled);
      assert.equal(deliver(cancelled, pointer("lostpointercapture")), cancelled);
    });
  }

  test("panning stops where it is: the viewport is not part of history", () => {
    const panning: Gesture = { type: "panning", screenStart: { x: 0, y: 0 }, viewportStart: { x: 0, y: 0 }, pointerId: PEN };
    const panned = run(base, { type: "SET_VIEWPORT", viewport: { x: 40, y: 40, zoom: 1 } });
    const cancelled = escape({ gesture: panning, state: panned });
    assert.equal(cancelled.gesture, IDLE);
    assert.equal(cancelled.state, panned);
  });

  test("Escape with no gesture changes nothing", () => {
    const idle = { gesture: IDLE, state: base };
    assert.deepEqual(escape(idle), idle);
  });
});

describe("a press released at once leaves nothing open", () => {
  test("a click with a shape tool places one default-size shape as one undo step", () => {
    const element: RectangleElement = { type: "rectangle", id: "new", seed: 3, x: 200, y: 200, width: 150, height: 80 };
    const gesture = startCreation("rectangle", element, { x: 200, y: 200 }, PEN);
    const state = run(base, { type: "BEGIN_HISTORY" }, { type: "PLACE_ELEMENT", element });
    const released = deliver({ gesture, state }, pointer("pointerup"));
    assert.equal(released.gesture, IDLE);
    assert.equal(released.state.historyBatchDepth, 0);
    assert.deepEqual(released.state.document.elements.at(-1), element);
    assert.equal(released.state.past.length, base.past.length + 1);
  });

  test("a click on an element leaves no empty undo step", () => {
    const gesture: Gesture = { type: "dragging", pendingEdit: null, pointerId: PEN, ...startDrag(base.document.elements, ["r"], { x: 50, y: 50 }) };
    const released = deliver({ gesture, state: run(base, { type: "BEGIN_HISTORY" }) }, pointer("pointerup"));
    assert.equal(released.state.historyBatchDepth, 0);
    assert.deepEqual(released.state.past, base.past);
  });

  test("a pencil tap leaves a one-point stroke as one undo step", () => {
    const element = { type: "freedraw" as const, id: "s", seed: 4, points: [[5, 5]] as [number, number][] };
    const gesture: Gesture = { type: "drawing", ...startDraw(element, 1, false), pointerId: PEN };
    const state = run(base, { type: "BEGIN_HISTORY" }, { type: "PLACE_ELEMENT", element, select: false });
    const released = deliver({ gesture, state }, pointer("pointerup"));
    assert.equal(released.state.historyBatchDepth, 0);
    assert.deepEqual(released.state.document.elements.at(-1), element);
    assert.equal(released.state.past.length, base.past.length + 1);
  });
});
