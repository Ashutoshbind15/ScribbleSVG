# @scribblesvg/react-utils

React components for [ScribbleSVG](https://github.com/Ashutoshbind15/ScribbleSVG) hand-drawn diagrams: the `DiagramCanvas` editor and the read-only `DiagramRenderer`. Both take a `DiagramDocument` from [`@scribblesvg/core`](https://www.npmjs.com/package/@scribblesvg/core).

## Install

```bash
# Using npm
npm install @scribblesvg/react-utils @scribblesvg/core

# Using pnpm
pnpm add @scribblesvg/react-utils @scribblesvg/core

# Using yarn
yarn add @scribblesvg/react-utils @scribblesvg/core

# Using bun
bun add @scribblesvg/react-utils @scribblesvg/core
```

React 18 or 19 is a peer dependency.

## Example

An editor with a live read-only preview of the same diagram:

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

The editor needs `editor.css` and a container with a bounded height. The renderer needs neither.

## Documentation

- [Getting started](https://scribblesvg-docs.ashutoshbind.com/docs/getting-started)
- [Editor and renderer](https://scribblesvg-docs.ashutoshbind.com/docs/concepts/editor-and-renderer)
- [DiagramCanvas reference](https://scribblesvg-docs.ashutoshbind.com/docs/reference/diagram-canvas)
- [DiagramRenderer reference](https://scribblesvg-docs.ashutoshbind.com/docs/reference/diagram-renderer)
- [Icons](https://scribblesvg-docs.ashutoshbind.com/docs/guides/icons) and [Colors and themes](https://scribblesvg-docs.ashutoshbind.com/docs/guides/colors-and-themes)

## License

MIT
