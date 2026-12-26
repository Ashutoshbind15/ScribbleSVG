# ScribbleSVG

A small React library for hand-drawn SVG diagrams: an editor your users draw in, and a renderer that shows the result.

## Install

```bash
pnpm add @scribblesvg/core @scribblesvg/react-utils
```

React 18 or 19 is a peer dependency.

## Example

```tsx
import "@scribblesvg/react-utils/editor.css";
import { useState } from "react";
import { EMPTY_DOCUMENT, type DiagramDocument } from "@scribblesvg/core";
import { DiagramCanvas } from "@scribblesvg/react-utils/editor";
import { DiagramRenderer } from "@scribblesvg/react-utils/renderer";

export default function App() {
  const [diagram, setDiagram] = useState<DiagramDocument>(EMPTY_DOCUMENT);

  return (
    <>
      <div style={{ height: 480 }}>
        <DiagramCanvas initialDocument={diagram} onChange={setDiagram} />
      </div>
      <DiagramRenderer document={diagram} aria-label="Diagram preview" />
    </>
  );
}
```

The editor reports the whole diagram as a plain JSON `DiagramDocument` on every change. Save it anywhere, and it renders the same wherever you show it.

## Packages

| Package | What it holds |
| --- | --- |
| [`@scribblesvg/core`](packages/core) | The `DiagramDocument` types, validation, geometry and hand-drawn path data. No React. |
| [`@scribblesvg/react-utils`](packages/react-utils) | The `DiagramCanvas` editor and the read-only `DiagramRenderer`. |

## Documentation

- [Introduction](https://scribblesvg-docs.ashutoshbind.com/docs)
- [Getting started](https://scribblesvg-docs.ashutoshbind.com/docs/getting-started)
- [The document](https://scribblesvg-docs.ashutoshbind.com/docs/concepts/document)
- [Editor and renderer](https://scribblesvg-docs.ashutoshbind.com/docs/concepts/editor-and-renderer)
- [Changelog](https://scribblesvg-docs.ashutoshbind.com/docs/changelog)

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) to set up the repo, run the apps and check a change.

## License

MIT
