// Packs the published packages, installs the tarballs into a scratch project
// and loads every entry point in plain Node ESM, including a server render.
// Run `pnpm build:packages` first.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
const run = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });

const smoke = `
import { renderToString } from "react-dom/server";
import { createElement } from "react";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { EMPTY_DOCUMENT, generateSeed, getElementRoughPaths, parseDiagramDocument } from "@scribblesvg/core";
import { DiagramRenderer } from "@scribblesvg/react-utils/renderer";
import { DiagramCanvas } from "@scribblesvg/react-utils/editor";
import * as colors from "@scribblesvg/react-utils/colors";
import * as icons from "@scribblesvg/react-utils/icons";

console.error = (...args) => { throw new Error("console.error: " + args.join(" ")); };

const rect = { id: "r1", type: "rectangle", seed: generateSeed(), x: 0, y: 0, width: 120, height: 60, text: "Hi" };
const doc = parseDiagramDocument({ ...EMPTY_DOCUMENT, elements: [rect] });
parseDiagramDocument(EMPTY_DOCUMENT);
if (getElementRoughPaths(rect).length === 0) throw new Error("no rough paths for a rectangle");
if (Object.keys(colors).length === 0 || Object.keys(icons).length === 0) throw new Error("empty colors or icons entry");

const css = fileURLToPath(import.meta.resolve("@scribblesvg/react-utils/editor.css"));
if (!existsSync(css)) throw new Error("editor.css missing at " + css);

const svg = renderToString(createElement(DiagramRenderer, { document: doc, forExport: true, colorPreset: "light" }));
if (!svg.includes("<svg")) throw new Error("DiagramRenderer rendered no <svg>");
renderToString(createElement(DiagramCanvas, { initialDocument: doc, autoFocus: true, fitOnLoad: true }));
`;

for (const pkg of ["core", "react-utils"]) {
  assert.ok(existsSync(join(root, "packages", pkg, "dist")), `packages/${pkg}/dist is missing: run pnpm build:packages first`);
}

const tmp = mkdtempSync(join(tmpdir(), "scribblesvg-pack-"));
try {
  run("pnpm", ["--filter", "@scribblesvg/core", "--filter", "@scribblesvg/react-utils", "pack", "--pack-destination", tmp], root);
  const tarballs = readdirSync(tmp).filter((f) => f.endsWith(".tgz")).map((f) => join(tmp, f));
  assert.equal(tarballs.length, 2, `expected 2 tarballs, got ${tarballs.length}`);
  for (const tarball of tarballs) {
    const maps = run("tar", ["-tzf", tarball], tmp).split("\n").filter((f) => f.endsWith(".map"));
    assert.deepEqual(maps, [], `${tarball} ships map files`);
  }

  const app = join(tmp, "app");
  mkdirSync(app);
  writeFileSync(join(app, "package.json"), JSON.stringify({ name: "pack-smoke", private: true, type: "module" }));
  const react = readJson(join(root, "apps/site/package.json")).dependencies.react;
  run("npm", ["install", "--no-audit", "--no-fund", "--prefer-offline", ...tarballs, `react@${react}`, `react-dom@${react}`], app);

  const modules = join(app, "node_modules/@scribblesvg");
  const coreVersion = readJson(join(modules, "core/package.json")).version;
  const coreRange = readJson(join(modules, "react-utils/package.json")).dependencies["@scribblesvg/core"];
  assert.equal(coreRange, coreVersion, "packed react-utils must depend on the exact core version");

  writeFileSync(join(app, "smoke.mjs"), smoke);
  run("node", ["smoke.mjs"], app);
  console.log(`pack-smoke: ok (core ${coreVersion}, react ${react})`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
