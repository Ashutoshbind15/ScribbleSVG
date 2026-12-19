# Benchmarks

Where frame time goes on a large diagram, measured against a 60 fps frame
(16.7 ms). These are numbers to compare before and after a change, not tests:
nothing here asserts a timing, and none of it runs in `pnpm test`.

## The diagram

`large-diagram.ts` builds one 300-element document: a storefront platform's
production topology across two regions. Each region holds grouped service
clusters (frame, title, services, a datastore, usually a cache, and arrows
between them), an edge load balancer bound to every cluster, and an event bus.
Below sit an order-pipeline flowchart and an observability group; to the right
a legend and a data platform. Replication and change-data-capture lines cross
regions, and a layer of freehand review notes (rings, underlines, ticks and
sticky-note text) sits on top. Connectors are bound to real shapes and
anchored the way the editor anchors them, so moving a group re-routes
connectors that start outside it.

The builder uses fixed data and seeded noise, so it returns the same document,
with the same seeds, every time.

## In Node: `pnpm bench`

Run `pnpm build:packages` once first; the benchmark loads the packages' `dist`.

```sh
pnpm bench
```

It prints a Markdown table, one row per operation, with the median and 95th
percentile of at least 30 samples. Calls under 0.2 ms are timed in batches
and reported per call. Rows marked "every hover move" or "every gesture move"
run on each pointer event, so the last column shows their p95 as a share of a
frame.

| Group | What it times |
|---|---|
| Load | `JSON.parse` plus `parseDiagramDocument`, and validation alone. |
| Render | Rough.js paths for all 300 elements, which the editor computes on mount and `DiagramRenderer` on every render; and `renderToStaticMarkup(<DiagramRenderer>)`, the whole renderer as React would build it on the server. |
| Hover | `hitTestSelection` at named points: the top and bottom of the z-order, a card outline and centre, a connector, empty space and blank canvas. Each point is checked to hit what its name says before it is timed. |
| Marquee | A box around one cluster: the raw hit test, then the selection with group expansion that runs on release. |
| Gestures | Dragging and corner-scaling one 14-element group with seven connectors bound to it from outside: the patches, the `UPDATE_ELEMENTS` reducer step with re-anchoring, and Rough.js for the elements that step replaced (the editor memoises paths per element, so nothing else is redrawn). |

Node measures the JavaScript the library runs. It cannot see React
reconciling the editor's 300 components, DOM updates, style, layout or paint.

## In the browser

Open the playground with the same diagram:

```sh
pnpm dev:playground   # then open /?fixture=large-diagram
```

The dev server runs React's development build, which is several times slower.
For numbers worth comparing, build the playground and serve the build:

```sh
cd apps/playground
pnpm exec vite build     # into apps/playground/dist, which git ignores
pnpm exec vite preview   # then open /?fixture=large-diagram
```

Then paste `drag-in-browser.js` into the devtools console. It drags the
us-east Checkout group through 120 pointer moves, one per frame, and reports
the median, p95 and maximum of:

- `editor`: from the pointer event to the editor's DOM commit;
- `renderer`: from there to the renderer pane's commit (the playground mirrors
  every change into a `DiagramRenderer`; zero when the page has no renderer);
- `styleLayout`: the forced style and layout after both commits;
- `total`: the three together;
- `frameInterval`: time between animation frames during the drag, which adds
  paint. Only meaningful in a visible tab.
