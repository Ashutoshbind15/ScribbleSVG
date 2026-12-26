import roughModule from "roughjs";

// roughjs is CommonJS with an `export default` .d.ts, so NodeNext types this as `{ default }`;
// at runtime Node's default import and bundlers' ESM entry both give the rough object itself.
const rough = roughModule as unknown as typeof roughModule.default;

export default rough;
