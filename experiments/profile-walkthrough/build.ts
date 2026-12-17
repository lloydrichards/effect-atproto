import { buildWalkthrough } from "../build-walkthrough.js";

await buildWalkthrough(new URL(".", import.meta.url), "profile-walkthrough", [
  "fetch-profile.ts",
  "effect-profile.ts",
]);
