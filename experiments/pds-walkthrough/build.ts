import { buildWalkthrough } from "../build-walkthrough.js";

await buildWalkthrough(new URL(".", import.meta.url), "pds-walkthrough", [
  "fetch-post.ts",
  "effect-post.ts",
  "route.ts",
]);
