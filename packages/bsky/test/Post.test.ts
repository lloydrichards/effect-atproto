// https://github.com/bluesky-social/bsky/blob/54361bce6296160fee0f836b992013e9cdf40b75/lexicons/app/bsky/feed/post.json
import { Schema, String as Str } from "effect";
import { expect, it } from "vitest";
import { Post } from "../src/index.js";

it("checks graphemes and UTF-8 bytes independently", () => {
  const valid = Schema.is(Post.Text);
  const maxBytes = Str.repeat("👨‍👩‍👧‍👦", 120);
  const maxGraphemes = Str.repeat("👍🏽", 300);

  expect(valid(maxBytes)).toBe(true);
  expect(valid(maxBytes + "a")).toBe(false);
  expect(valid(maxGraphemes)).toBe(true);
  expect(valid(maxGraphemes + "a")).toBe(false);
  expect(valid("\ud800")).toBe(false);
});
