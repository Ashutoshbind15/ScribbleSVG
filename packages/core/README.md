# @scribblesvg/core

The diagram model behind [ScribbleSVG](https://github.com/Ashutoshbind15/ScribbleSVG): the `DiagramDocument` types, validation, geometry and the path data for its hand-drawn strokes. It has no React dependency, so it also runs on a server.

For the React editor and renderer, install [`@scribblesvg/react-utils`](https://www.npmjs.com/package/@scribblesvg/react-utils) as well.

## Install

```bash
# Using npm
npm install @scribblesvg/core

# Using pnpm
pnpm add @scribblesvg/core

# Using yarn
yarn add @scribblesvg/core

# Using bun
bun add @scribblesvg/core
```

## Example

Validate a diagram that a client sent before you store it:

```ts
import { isDiagramDocument } from "@scribblesvg/core";

export async function saveDiagram(request: Request) {
  const payload: unknown = await request.json();
  if (!isDiagramDocument(payload)) {
    return new Response("Not a valid diagram", { status: 400 });
  }
  // payload is a DiagramDocument here
  return new Response(null, { status: 204 });
}
```

## Documentation

- [The document](https://scribblesvg-docs.ashutoshbind.com/docs/concepts/document)
- [Elements](https://scribblesvg-docs.ashutoshbind.com/docs/concepts/elements)
- [Seeds](https://scribblesvg-docs.ashutoshbind.com/docs/concepts/seeds)
- [Core API](https://scribblesvg-docs.ashutoshbind.com/docs/reference/core-api)

## License

MIT
