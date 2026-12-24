import { expect, test } from "playwright/test";

test("only the first valid handle verifies against the local DID document", ({
  page,
}) => {
  const widget = page.getByRole("region", { name: "Handle verification" });
  const aliases = widget.getByRole("listitem");
  const verdict = widget.getByRole("status");
  const swap = widget.getByRole("button", { name: "Swap handles" });
  const alice = widget.getByRole("radio", { name: "Alice" });
  const requests: Array<string> = [];

  return page
    .setViewportSize({ width: 320, height: 850 })
    .then(() =>
      page.route("https://**.example.com/**", (route) => {
        requests.push(route.request().url());

        return route.abort();
      }),
    )
    .then(() =>
      page.goto("/docs/how-to/resolve-handle#test-a-conflicting-claim"),
    )
    .then(() => expect(verdict).toContainText("Verified alice.example.com"))
    .then(() =>
      expect(aliases.first()).toContainText("https://alice.example.com"),
    )
    .then(() => expect(aliases.nth(1)).toContainText("at://alice.example.com"))
    .then(() => swap.press("Enter"))
    .then(() => expect(aliases.nth(1)).toContainText("at://bob.example.com"))
    .then(() => expect(aliases.last()).toContainText("at://alice.example.com"))
    .then(() => expect(verdict).toContainText("handle-mismatch"))
    .then(() => alice.press("ArrowRight"))
    .then(() => expect(verdict).toContainText("Verified bob.example.com"))
    .then(() => expect(widget).toContainText("did:web:id.example.com"))
    .then(() => swap.click())
    .then(() => expect(verdict).toContainText("handle-mismatch"))
    .then(() => widget.evaluate((el) => el.scrollWidth <= el.clientWidth))
    .then((fits) => expect(fits).toBe(true))
    .then(() => widget.getByRole("button", { name: "Reset lookup" }).click())
    .then(() => expect(alice).toBeChecked())
    .then(() => expect(verdict).toContainText("Verified alice.example.com"))
    .then(() => expect(requests).toEqual([]));
});

test("an edit changes the record CID before the AppView indexes it", ({
  page,
}) => {
  const widget = page.getByRole("region", { name: "Record versions" });
  const button = (name: string) => widget.getByRole("button", { name });
  const pds = widget.getByRole("group", { name: "PDS" });
  const feed = widget.getByRole("group", { name: "AppView" });

  const original =
    "bafyreiaserklyfp4z3vdrwqajl5yxgj6aorgkqj5jqkabup2goprjijbjm";

  const edited = "bafyreicmm6j67ufxxegxrei3l45b2nqqxppwfnb3d7cxyd2h2kd6x5zfsm";
  const uri = "at://did:web:bob.example.com/app.bsky.feed.post/3ki5l7q2tr22b";

  return page
    .setViewportSize({ width: 320, height: 800 })
    .then(() => page.goto("/docs/how-to/read-record#compare-the-versions"))
    .then(() => expect(widget).toContainText(uri))
    .then(() => expect(button("Update index")).toBeDisabled())
    .then(() => expect(pds.getByTitle(original)).toBeVisible())
    .then(() => pds.locator("summary").press("Enter"))
    .then(() => expect(pds.getByText(original, { exact: true })).toBeVisible())
    .then(() => button("Edit post").press("Enter"))
    .then(() => expect(pds.getByTitle(edited)).toBeVisible())
    .then(() => expect(feed.getByTitle(original)).toBeVisible())
    .then(() =>
      expect(widget.getByRole("status")).toContainText("different CIDs"),
    )
    .then(() => button("Update index").press("Space"))
    .then(() => expect(button("Update index")).toBeFocused())
    .then(() => expect(feed.getByTitle(edited)).toBeVisible())
    .then(() => button("Undo edit").click())
    .then(() => expect(pds.getByTitle(original)).toBeVisible())
    .then(() => expect(feed.getByTitle(edited)).toBeVisible())
    .then(() => expect(widget).toContainText(uri))
    .then(() => button("Delete post").click())
    .then(() => expect(pds).toContainText("RecordNotFound"))
    .then(() => expect(feed).toContainText("See you at one"))
    .then(() => expect(button("Edit post")).toBeDisabled())
    .then(() => button("Update index").click())
    .then(() => expect(feed).toContainText("Post removed"))
    .then(() => expect(widget).toContainText(uri))
    .then(() => widget.evaluate((el) => el.scrollWidth <= el.clientWidth))
    .then((fits) => expect(fits).toBe(true))
    .then(() => button("Reset post").click())
    .then(() => expect(pds.getByTitle(original)).toBeVisible())
    .then(() => expect(feed.getByTitle(original)).toBeVisible());
});

test("the Relay forwards both of Bob’s messages while Alice is delayed", ({
  page,
}) => {
  const widget = page.getByRole("region", { name: "Merge two streams" });
  const result = widget.getByRole("status");
  const output = widget.locator(".merge-output b");

  const button = (name: string) =>
    widget.getByRole("button", { name, exact: true });

  const arrival = widget.getByRole("radio", { name: "3 seconds" });

  return page
    .setViewportSize({ width: 320, height: 850 })
    .then(() => page.goto("/docs/tutorials/stack#merge-the-two-streams"))
    .then(() => expect(arrival).toBeChecked())
    .then(() => expect(output).toHaveText(["B1", "A", "B2"]))
    .then(() => arrival.press("ArrowRight"))
    .then(() => expect(output).toHaveText(["B1", "B2", "A"]))
    .then(() => button("Replay").press("Enter"))
    .then(() => expect(button("Skip")).toBeVisible())
    .then(() => expect(output).toHaveCount(0))
    .then(() => expect(output).toHaveText(["B1"]))
    .then(() => expect(output).toHaveText(["B1", "B2"]))
    .then(() => expect(output).toHaveText(["B1", "B2", "A"]))
    .then(() => expect(button("Replay")).toBeFocused())
    .then(() => widget.getByRole("radio", { name: "Failure" }).check())
    .then(() =>
      expect(result).toContainText("Bob’s stream had already finished"),
    )
    .then(() => arrival.check())
    .then(() => expect(output).toHaveText(["B1"]))
    .then(() => expect(result).toContainText("SourceUnavailable at 3 s"))
    .then(() => arrival.press("ArrowLeft"))
    .then(() => button("Replay").click())
    .then(() => expect(result).toContainText("SourceUnavailable at 1 s"))
    .then(() => expect(output).toHaveCount(0))
    .then(() => widget.evaluate((el) => el.scrollWidth <= el.clientWidth))
    .then((fits) => expect(fits).toBe(true))
    .then(() => button("Reset merge").click())
    .then(() => expect(arrival).toBeChecked())
    .then(() => expect(output).toHaveText(["B1", "A", "B2"]));
});

test("operator order changes which commits count toward the limit", ({
  page,
}) => {
  const experiment = page.getByRole("region", {
    name: "Stream operator order",
  });

  const result = experiment.getByRole("status");
  const swap = experiment.getByRole("button", { name: "Swap order" });
  const one = experiment.getByRole("radio", { name: "1", exact: true });
  const printed = experiment.locator(".stream-output").last().locator("b");
  const ended = experiment.locator('.stream-output[data-ended="true"]');

  return page
    .setViewportSize({ width: 320, height: 800 })
    .then(() => page.goto("/docs/tutorials/subscribe#follow-bobs-changes"))
    .then(() => expect(one).toBeChecked())
    .then(() => expect(ended).toHaveCount(1))
    .then(() => expect(ended).toContainText("Print"))
    .then(() => expect(printed).toHaveText(["2"]))
    .then(() => swap.press("Enter"))
    .then(() => expect(ended).toHaveCount(2))
    .then(() => expect(result).toContainText("Nothing printed"))
    .then(() => expect(printed).toHaveCount(0))
    .then(() => one.press("ArrowRight"))
    .then(() => expect(printed).toHaveText(["2"]))
    .then(() => swap.click())
    .then(() => expect(printed).toHaveText(["2", "3"]))
    .then(() => experiment.getByRole("radio", { name: "5" }).check())
    .then(() => expect(printed).toHaveText(["2", "3", "4", "5"]))
    .then(() => expect(result).toContainText("times out after 10 seconds"))
    .then(() => expect(ended).toHaveCount(0))
    .then(() => swap.click())
    .then(() => expect(printed).toHaveText(["2", "3", "4", "5"]))
    .then(() => expect(result).not.toContainText("times out"))
    .then(() => experiment.evaluate((el) => el.scrollWidth <= el.clientWidth))
    .then((fits) => expect(fits).toBe(true))
    .then(() =>
      experiment.getByRole("button", { name: "Reset stream" }).click(),
    )
    .then(() => expect(one).toBeChecked())
    .then(() => expect(result).toContainText("Printed event 2"));
});

test("a missing second block leaves both original posts in the staged map", ({
  page,
}) => {
  const widget = page.getByRole("region", { name: "Apply two post edits" });
  const result = widget.getByRole("status");
  const values = widget.getByRole("cell");
  const missing = widget.getByRole("radio", { name: "Missing" });
  const partial = ["1 pm", "Park", "Noon", "Park", "—", "—"];
  const complete = ["1 pm", "Pier", "1 pm", "Pier", "—", "—"];

  const step = (name: string) =>
    widget.getByRole("button", { name, exact: true }).press("Enter");

  return page
    .setViewportSize({ width: 320, height: 850 })
    .then(() =>
      page.goto(
        "/docs/how-to/apply-posts#check-the-records-before-updating-the-map",
      ),
    )
    .then(() => expect(values).toHaveText(partial))
    .then(() => step("Step through"))
    .then(() =>
      expect(values).toHaveText(["Noon", "Park", "Noon", "Park", "—", "—"]),
    )
    .then(() => step("Decode A"))
    .then(() =>
      expect(values).toHaveText(["1 pm", "Park", "Noon", "Park", "1 pm", "—"]),
    )
    .then(() => step("Decode B"))
    .then(() => expect(result).toContainText("Missing block for B"))
    .then(() => expect(values).toHaveText(partial))
    .then(() => missing.press("ArrowRight"))
    .then(() => expect(values).toHaveText(complete))
    .then(() => expect(result).toContainText("Preview"))
    .then(() => expect(result).not.toContainText("applied"))
    .then(() =>
      expect(widget.getByRole("radio", { name: "Present" })).toBeFocused(),
    )
    .then(() => page.keyboard.press("ArrowLeft"))
    .then(() => expect(values).toHaveText(partial))
    .then(() => expect(missing).toBeFocused())
    .then(() => page.keyboard.press("ArrowRight"))
    .then(() => expect(values).toHaveText(complete))
    .then(() => step("Step through"))
    .then(() => step("Decode A"))
    .then(() => step("Decode B"))
    .then(() =>
      expect(values).toHaveText([
        "1 pm",
        "Pier",
        "Noon",
        "Park",
        "1 pm",
        "Pier",
      ]),
    )
    .then(() => step("Apply both"))
    .then(() => expect(result).toContainText("applied"))
    .then(() => expect(values).toHaveText(complete))
    .then(() => step("Reset commit"))
    .then(() => expect(missing).toBeChecked())
    .then(() => expect(values).toHaveText(partial))
    .then(() =>
      expect(
        widget.getByRole("button", { name: "Reset commit" }),
      ).toBeFocused(),
    )
    .then(() => widget.evaluate((el) => el.scrollWidth <= el.clientWidth))
    .then((fits) => expect(fits).toBe(true));
});

test("the replay guide links to the checkpoint exercise and its downloadable server", ({
  page,
}) => {
  const article = page.locator(".docs-prose");

  return page
    .goto("/docs/how-to/apply-posts")
    .then(() =>
      page
        .locator(".adjacent")
        .getByRole("link", { name: "Resume a consumer after a disconnect" })
        .click(),
    )
    .then(() =>
      expect(article.locator(".code-header span.text-pretty")).toHaveText(
        "resume.mts",
      ),
    )
    .then(() =>
      expect(
        article.getByRole("link", { name: "Download replay.mjs" }),
      ).toHaveAttribute("href", "/examples/replay.mjs"),
    )
    .then(() => expect(article).toContainText("node replay.mjs resume"));
});

test("replay skips the duplicate and writes the clear and deletion in order", ({
  page,
}) => {
  const replay = page.getByRole("region", { name: "Checkpoint replay" });
  const status = replay.getByRole("status");

  const control = (name: string) =>
    replay.getByRole("button", { name, exact: true });

  const after = replay.locator("samp").last();

  return page
    .setViewportSize({ width: 320, height: 800 })
    .then(() => page.clock.install())
    .then(() => page.goto("/docs/how-to/resume-consumer"))
    .then(() =>
      expect(replay.locator("samp").first()).toHaveText(
        'seq 3 · "See you at one"',
      ),
    )
    .then(() => expect(after).toHaveText("seq 5 · null"))
    .then(() => control("Replay").click())
    .then(() => expect(status).toContainText("Skipped event 3"))
    .then(() => control("Pause").click())
    .then(() => page.clock.fastForward(5000))
    .then(() => expect(after).toHaveText('seq 3 · "See you at one"'))
    .then(() => control("Resume").click())
    .then(() => page.clock.fastForward(2400))
    .then(() => expect(after).toHaveText('seq 4 · ""'))
    .then(() => expect(status).toContainText("1 write"))
    .then(() => page.clock.fastForward(2400))
    .then(() => expect(after).toHaveText("seq 5 · null"))
    .then(() => expect(status).toContainText("2 writes"))
    .then(() => expect(control("Replay")).toBeFocused())
    .then(() => replay.evaluate((el) => el.scrollWidth <= el.clientWidth))
    .then((fits) => expect(fits).toBe(true));
});

test("a single replay event can be inspected repeatedly without advancing the checkpoint", ({
  page,
}) => {
  const replay = page.getByRole("region", { name: "Checkpoint replay" });
  const status = replay.getByRole("status");
  const cursor = replay.getByRole("slider", { name: "Last saved event" });
  const inspect = replay.getByRole("button", { name: "Inspect" });

  return page
    .emulateMedia({ reducedMotion: "reduce" })
    .then(() => page.goto("/docs/how-to/resume-consumer"))
    .then(() => replay.getByRole("radio", { name: "Change 3" }).check())
    .then(() => inspect.press("Enter"))
    .then(() => expect(status).toContainText("Changed event 3"))
    .then(() =>
      expect(status).toContainText('Saved now seq 3 · "See you at one"'),
    )
    .then(() =>
      expect(replay.getByRole("button", { name: "Back" })).toBeFocused(),
    )
    .then(() => page.keyboard.press("Space"))
    .then(() => expect(inspect).toBeFocused())
    .then(() => expect(status).toContainText("The hash differs"))
    .then(() => page.keyboard.press("Enter"))
    .then(() => expect(status).toContainText("Changed event 3"))
    .then(() => cursor.press("ArrowRight"))
    .then(() => replay.getByRole("radio", { name: "Drop 4" }).check())
    .then(() => inspect.press("Enter"))
    .then(() => expect(status).toContainText("Expected event 4"))
    .then(() => expect(status).toContainText('Saved now seq 4 · ""'))
    .then(() => cursor.press("End"))
    .then(() => inspect.press("Enter"))
    .then(() => expect(status).toContainText("Skipped event 5"))
    .then(() => expect(status).toContainText("Saved now seq 5 · null"))
    .then(() => expect(status).toContainText("0 writes"));
});

test("a changed repeat or a gap stops before the unsafe write", ({ page }) => {
  const replay = page.getByRole("region", { name: "Checkpoint replay" });
  const cursor = replay.getByRole("slider", { name: "Last saved event" });
  const status = replay.getByRole("status");
  const after = replay.locator("samp").last();
  const change = replay.getByRole("radio", { name: "Change 3" });

  return page.clock
    .install()
    .then(() => page.goto("/docs/how-to/resume-consumer"))
    .then(() => change.check())
    .then(() => expect(status).toContainText("The hash differs"))
    .then(() => expect(after).toHaveText('seq 3 · "See you at one"'))
    .then(() => replay.getByRole("radio", { name: "Drop 4" }).check())
    .then(() =>
      replay.getByRole("button", { name: "Replay", exact: true }).click(),
    )
    .then(() => expect(status).toContainText("Skipped event 3"))
    .then(() => page.clock.fastForward(2400))
    .then(() => expect(status).toContainText("Stopped at event 5"))
    .then(() => expect(status).toContainText("0 writes"))
    .then(() => expect(after).toHaveText('seq 3 · "See you at one"'))
    .then(() => cursor.press("ArrowRight"))
    .then(() => expect(status).toContainText("without repeating 4"))
    .then(() => expect(change).toBeDisabled())
    .then(() => expect(after).toHaveText('seq 4 · ""'))
    .then(() => cursor.press("End"))
    .then(() =>
      expect(replay.getByRole("radio", { name: "Normal" })).toBeChecked(),
    )
    .then(() => expect(status).toContainText("Already up to date"))
    .then(() => cursor.press("Home"))
    .then(() => expect(status).toContainText("4 writes"))
    .then(() => replay.getByRole("button", { name: "Reset replay" }).click())
    .then(() => expect(cursor).toHaveValue("3"));
});

test.describe("checkpoint replay without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("the fallback explains the stop conditions and the new cursor", ({
    page,
  }) => {
    const replay = page.getByRole("list", { name: "Checkpoint replay" });

    return page
      .goto("/docs/how-to/resume-consumer")
      .then(() => expect(replay).toContainText("hash differs"))
      .then(() =>
        expect(replay).toContainText("event 5 arrives before event 4"),
      )
      .then(() => expect(replay).toContainText("cursor=4"));
  });
});
