# Contributing

How to set up the repo, run the apps and check a change before you open a pull request.

## Setup

```bash
pnpm install
pnpm build:packages
```

Build the packages once after installing: some tests load the packages' built `dist`.

## Running

| Command | What it starts |
| --- | --- |
| `pnpm dev` | `apps/site`, the public editor with SVG export |
| `pnpm dev:playground` | `apps/playground`, the editor and renderer side by side, for trying package changes |
| `pnpm dev:docs` | `docs/`, the documentation site, at [http://localhost:4000](http://localhost:4000) |

The site and playground load the package sources directly, so package edits show up without a rebuild.

The published docs are at [https://scribblesvg-docs.ashutoshbind.com/](https://scribblesvg-docs.ashutoshbind.com/).

## Checks

Run these before every commit:

```bash
pnpm test
pnpm typecheck
```

If you changed anything under `docs/`, also run:

```bash
pnpm build:docs
```

## Parallel work with worktrees

Install [Worktrunk](https://worktrunk.dev/) and its shell integration (`wt config shell install`). Create a worktree with `wt switch --create <branch>`; add `--base @` to stack it on the current branch. The first use asks you to approve the project hooks. They install dependencies, build the shared packages, and start the site and playground on branch-specific ports.

Run `wt urls` to see all three URLs, `wt dev` to start the site and playground again, or `wt docs` to start the docs server. Run `wt remove` when finished; tethered servers stop with the worktree.

More detail, including worktrees made without Worktrunk, is in [`scripts/worktree/README.md`](scripts/worktree/README.md).

## Conventions

[`AGENTS.md`](AGENTS.md) holds the code and docs conventions: the repo layout, what every change needs, and how docs pages are written. [`PRINCIPLES.md`](PRINCIPLES.md) covers how changes are built and reviewed.
