import { expect, it } from "vitest";
import { greet } from "../src/index.js";

it("exports the library starter greeting", () => {
  expect(greet("Effect")).toBe("Hello, Effect!");
});
