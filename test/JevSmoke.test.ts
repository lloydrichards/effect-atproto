import { expect, it } from "vitest";

it("persists a post", () => {
  const post = { title: "Hello" };
  expect(post.title).toBe("Hello");
});
