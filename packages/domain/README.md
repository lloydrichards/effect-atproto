# @repo/domain

Shared Effect package for workspace consumers.

See the [project README](../../README.md) for installation and workspace commands.

## Use and extend

Put each public API in a named file such as `src/X.ts`. Keep its schemas, types, typed errors, and usage examples with the API. If the implementation grows, put private code in `src/internal/x.ts`. Add an export such as `"./X": "./src/X.ts"` to `package.json` so workspace consumers can import the module by subpath.

For local experiments, keep a `scratchpad.ts` at the package root. If a module adds a `scratch` script, run `bun run scratch` from this directory.

For Bun or Node projects, select **Publishable Library** to add a build that emits JavaScript and TypeScript declarations and a pack script that creates an npm tarball.

`@repo/domain/Api` defines the base HTTP API. Update its server handlers and clients together when contracts change.

Run `bun run type-check` from this directory to check TypeScript. This package has no separate development server.
