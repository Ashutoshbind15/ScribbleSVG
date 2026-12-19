// Paste into the devtools console of the playground opened with
// `?fixture=large-diagram`. Drags the us-east Checkout group through 120
// pointer moves and reports, per move, when the editor and the renderer
// pane commit their DOM, the forced style and layout after that, and the
// interval between animation frames.
(async () => {
  const MOVES = 120;
  const id = '[data-element-id="us-east/checkout/cart-api"]';
  const card = document.querySelector(`section[aria-label="Editor"] ${id}`);
  const editor = card.ownerSVGElement;
  // Absent when the page shows only the editor.
  const renderer = document.querySelector(`section[aria-label="Renderer"] ${id}`)?.ownerSVGElement;
  const box = card.getBoundingClientRect();
  const start = { x: box.x + box.width / 2, y: box.y + box.height / 2 };

  const pointer = (type, x, y, buttons) =>
    editor.dispatchEvent(new PointerEvent(type, {
      bubbles: true, cancelable: true, composed: true, pointerId: 1,
      pointerType: "mouse", isPrimary: true, button: 0, buttons, clientX: x, clientY: y,
    }));
  const mutated = (target) => new Promise((resolve) => {
    const observer = new MutationObserver(() => {
      observer.disconnect();
      resolve(performance.now());
    });
    observer.observe(target, { subtree: true, attributes: true, childList: true });
  });
  const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));

  pointer("pointerdown", start.x, start.y, 1);
  await nextFrame();
  const rows = [];
  let lastFrame = await nextFrame();
  for (let i = 1; i <= MOVES; i++) {
    const editorCommit = mutated(editor);
    const rendererCommit = renderer ? mutated(renderer) : null;
    const t0 = performance.now();
    pointer("pointermove", start.x + 60 * Math.sin(i / 9), start.y + 40 * Math.sin(i / 13), 1);
    const t1 = await editorCommit;
    const t2 = rendererCommit ? await rendererCommit : t1;
    editor.getBoundingClientRect();
    renderer?.getBoundingClientRect();
    const t3 = performance.now();
    const frame = await nextFrame();
    rows.push({ editor: t1 - t0, renderer: t2 - t1, styleLayout: t3 - t2, total: t3 - t0, frameInterval: frame - lastFrame });
    lastFrame = frame;
  }
  pointer("pointerup", start.x, start.y, 0);

  const stat = (key) => {
    const v = rows.map((r) => r[key]).sort((a, b) => a - b);
    const at = (q) => v[Math.min(v.length - 1, Math.floor(q * v.length))];
    return { median: +at(0.5).toFixed(2), p95: +at(0.95).toFixed(2), max: +v[v.length - 1].toFixed(2) };
  };
  const result = Object.fromEntries(["editor", "renderer", "styleLayout", "total", "frameInterval"].map((k) => [k, stat(k)]));
  console.table(result);
  return result;
})();
