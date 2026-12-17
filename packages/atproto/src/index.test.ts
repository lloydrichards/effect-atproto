import { expect, it } from "vitest";
import { greet } from "./index";

it("exports the library starter greeting", () => {
  expect(greet("Effect")).toBe("Hello, Effect!");
});
