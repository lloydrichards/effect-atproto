import { buildWalkthrough } from "../build-walkthrough.js";

await buildWalkthrough(new URL(".", import.meta.url), "stack-walkthrough", []);
