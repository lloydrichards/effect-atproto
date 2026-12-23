# A first request, a first event and a network you can change

Start with the question that connects both readers. **Bob edited a post. Where can I read it, and how will my app know it changed?** A client developer needs to choose a service and an operation. A server developer needs to know where the post lives and how to build a different view of it.

This is an editorial plan for the authored site at `1cae5f02`. The [audit](audit.md) covers the home page, all ten authored MDX pages and their surrounding copy. The [client briefs](client.md) and [server briefs](server.md) each cover one writing task and one independent review per page. The API reference stays as it is.

## Standalone examples for the SDK release

The docs ship with the SDK. Use `effect-atproto@latest` and the exact Effect peer from the SDK manifest. Before release, test the built npm tarball outside the checkout. Keep every file the reader needs in the article or link to a preceding exercise that creates it. The two-PDS application is optional background.

This direction replaces checkout and launcher steps in the original assignments. Keep the reader's task and use the implementation paths as evidence for writers. For the server exercises, build on the [four-file network](../../apps/docs/app/content/tutorials/stack.mdx). It uses ports 14001 through 14004. The [standalone query](../../apps/docs/app/content/tutorials/serve-query.mdx) uses 14005. Distinguish the local `#post` events from signed repository updates. A reader can already assemble the network, trace a write and change a selection rule. Extend those exercises when adding storage, verification, recovery or timing.

## What to change first

1. Explain the problem AT Protocol solves before offering an install command. Give both paths a visible result. Move the local string check to handle lookup.
2. Keep the profile and feed in a single npm project. Test with controlled responses. Reuse the same npm setup for identity and repository calls.
3. Give “read recent posts” and “follow changes” separate links. Teach how to find and call another operation. A reader interested in events can go straight to a bounded subscription.
4. Keep Alice and Bob. Let readers prove who stored Bob's edit, then build a query, assemble a local network service by service and change the indexing rule. Explain what the demo leaves out.
5. Try the worked exercises before commissioning a widget. Reuse the feed inspector and recorded trace. [One proposed interaction](server.md#an-optional-experiment-with-polling) lets a reader change when the browser reads.

## Proposed opening for Get started

> Bob edits a post in one app. How does another app find the new text?
>
> AT Protocol gives apps a common way to identify accounts, store records such as posts, and share changes. Bluesky uses it. Bob's account can live on a different server from Alice's, and one app can still show both of their posts together.
>
> Bob's personal data server (PDS) stores his post. A Relay can collect updates from many servers. An AppView builds a feed from those updates. Ask the AppView for recent posts, ask Bob's PDS for the record it stores, or subscribe to updates to maintain your own view.
>
> In TypeScript, you can describe the fields you expect. The `effect-atproto` SDK uses Effect Schema to check what actually arrived. If the server sends an unexpected response, your program can report that separately from a successful feed with no posts. Effect also lets you supply a test client in place of the network and close a subscription when the reader stops.
>
> **Read public data** · Print a Bluesky profile without signing in, or follow repository changes.
>
> **Build a local network** · Publish from two servers, then change which posts appear in your timeline.

The opening is a model for tone and order. G1 owns the final copy. Use the [frontend introduction](../research/atproto/getting-started.md) as background. Keep terms beside the first decision that needs them. Delay encoding, signatures and cursors until a reader has an event or record to inspect.

## Reading paths

The sidebar keeps Tutorials, How-to guides, Explanation and the existing reference. Put these choices on the home page and in Get started, then follow the reader's task in the article footer. Each page has one primary next step and, where useful, one alternative. Make each task readable from a direct link.

| Reader's goal               | Suggested progression                                                                                                                                                                                                                                                             | Evidence of success                                                          |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Read public Bluesky data    | [C1 profile](client.md#c1--read-a-public-profile) → [C2 recent posts](client.md#c2--fetch-recent-posts) → [C7 underlying record](client.md#c7--read-the-record-behind-a-post)                                                                                                     | Map a real post URI to a PDS request and interpret a difference.             |
| Choose a call               | C1 → [C4 request](client.md#c4--how-a-client-and-server-share-a-query) → [C5 discovery](client.md#c5--find-and-call-an-operation) → [C6 identity](client.md#c6--find-the-account-behind-a-handle) → [C8 failures](client.md#c8--handle-a-missing-account-without-hiding-failures) | Use a new descriptor, explain the host and keep unrelated errors visible.    |
| Consume changes             | [C3 watch an event](client.md#c3--follow-repository-changes-and-stop) → [C9 apply post changes](client.md#c9--apply-post-changes-to-a-local-view) → [C10 resume](client.md#c10--resume-a-consumer-after-a-disconnect)                                                             | Process an edit and a delete, disconnect and recover without duplicate rows. |
| Run and understand the demo | [S1 publish and edit](server.md#s1--publish-from-two-servers-to-one-timeline) → [S2 timeline](server.md#s2--why-an-accepted-post-can-be-missing-from-a-timeline) → [S6 diagnose delay](server.md#s6--find-the-delay-between-publishing-and-seeing-a-post)                         | Distinguish storage, indexing and the first browser read.                    |
| Build or adapt a service    | [S3 serve a query](server.md#s3--serve-a-typed-query-of-your-own) → [S4 assemble a network](server.md#s4--assemble-a-local-network-one-service-at-a-time) → [S5 change the view](server.md#s5--build-a-timeline-that-selects-different-posts)                                     | Explain each boundary, replace one part and prove the change.                |

Offer S3 from S1 and S2. Offer C3 directly from C2 and from the overview. Link to G2 from guides that assume a working npm project. On the server path, S1 is the fastest way to see the outcome. Readers can start S3 or S4 without completing S1.

## Assignment order

The IDs are for the team. G1 and G2 are below. The links above open each client and server assignment. Use descriptive titles on the site. Ten existing MDX pages stay at their current paths. Eight new pages have separate outcomes. Deliver each row as a reviewable set, with links only to pages that exist.

| Order                            | Work that can run in parallel                                           | Hold the next set until                                                                                                        |
| -------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| 1. Orientation and setup         | G1, G2, C1, C2 and S1. G0 integrates each set.                          | A cold reader can choose a route, run profile and feed without cloning, and identify each local post's owner.                  |
| 2. Requests, events and services | C4, C5, C3, S2 and S3. Agree on the C3 event fixture before writing C9. | A reader can explain the same request on both sides, receive one event and stop. A server reader can expose a new typed query. |
| 3. Working applications          | C6, C7, C8, C9, S4 and S6. Reuse G2 and the same local ports.           | Each guide works as a direct link. A reader can trace a post, apply a change and assemble the network in isolation.            |
| 4. Recovery and adaptation       | C10 and S5, then two independent end-to-end reviews.                    | A stopped reader catches up and a policy change removes a previously visible entry. Check the unaided tasks below.             |
| 5. Optional interaction          | Test the polling exercise on paper first.                               | Add controls only if readers still confuse index time and visibility.                                                          |

### G0 · Connect the routes and copy

**Integrator** owns `apps/docs/app/{routes/home.tsx,root.tsx,docs-pages.ts,routes/docs.tsx,components/docs-navigation.tsx}`, shared controls and `apps/docs/test/Site.test.ts`. Keep route registration in one set of hands. Show intent and prerequisites on both start cards. Place the install command in the npm path. Replace linear adjacency for authored pages with explicit next steps. Preserve reference navigation, desktop sidebar, mobile Sheet, existing slugs and linked fragments. Inventory inbound anchors before renaming headings. Use the [copy audit](audit.md#copy-around-the-articles) for labels and states.

**Reviewer** follows each path on desktop and mobile, including a direct entry with a hash. Test Tab, focus after navigation, both themes, zoom and narrow layouts. Verify home links, sidebar, title, headings and footer describe the same task. Check existing bookmarks from the old build. No new navigation page.

### G1 · Get started

**Writer** rewrites `apps/docs/app/content/overview.mdx` as a short explanation. Start from the opening above. Explain why a common record address and a stream let independent apps build different views. Show a public request and a local build as separate choices. Link C1, C3 and S1 when available. Remove the mandatory install and move the `@` experiment to C6. Keep a route to the setup steps for returning readers.

**Reviewer** reads only this screen. Where would you ask for five recent posts, the stored contents of one post, or the next change? What can Effect detect when the reply arrives? Which path requires running servers? Record the first unexplained word.

### G2 · Set up a Node.js project

**Writer** keeps `how-to/workspace.mdx` at its original path. Show how to install the SDK and check the import in a fresh Node.js project. Let readers reuse the profile project.

**Reviewer** starts outside the repo, follows the guide and checks the smoke import. Repeat with the profile project. Run C6 from this setup.

## Handoff for every page

Send one writer its brief, the [audit](audit.md), these rules, the current page if any, and the files under **Evidence**. The writer owns the named MDX and any explicitly assigned example or component. Coordinate shared fixture and navigation changes with G0. Keep test inputs in the example owner's files. Read the project and app guides before changing code. Use technical-writing and Unslop. Use Impeccable for UI work.

1. Give the page one Diátaxis purpose. Open a tutorial with the result, provide a working example, show expected output, then change one input. A how-to starts at a concrete problem and gives a check and a recovery step. An explanation answers why, with one example and no required setup.
2. Name the environment before the first command. Distinguish a published dependency, workspace code, a local service, a public service and a recording. Show filenames, terminal boundaries and how to stop. Give an offline example for changing public data. Never present a fabricated DID, URI or timestamp as a live result.
3. Explain each symbol where it first changes the reader's decision. Keep exact casing. Say which service performs an action. Prefer “Bob's server stored the edit” to “the write propagated”. Replace vague assurances with observed results. Label excerpts and make runnable blocks complete.
4. Return the changed paths, tested versions, commands and observed outputs, one failure case, intended links and any unverified claims. Keep generated reference output outside the assignment.

Give a different reviewer the rendered page and its task first. Withhold the writer's solution notes until the reviewer has tried the task. Then give them the evidence files and the **Reviewer** check. Record the first point they guessed, exact offending sentence, severity, proposed correction and result after retesting. Block publication for a wrong claim, missing prerequisite, unsafe example or task that cannot finish. A reviewer should be able to explain the result with a new input.

Use this assignment format when delegating. The reviewer can work from the first two lines alone for the initial attempt.

```text
Page ID, route and intended reader
Task to complete and starting state
Writer's files, dependencies, evidence paths and exclusions
After the first attempt, check the expected result, changed input and failure case
Report the first guess or blocker, reproduction steps, observed result and verdict
```

For each set run `bun run check` and `bun run docs:check` from the root. Inspect any generation diff separately. Run the documented commands in the stated environment as well. Site checks alone cannot establish that a published example works. For UI changes use the docs browser tests with controlled data. Check the local composer and viewer if a shared component changes.

### Final cold reads

Ask one new reader to fetch recent posts for a public handle. Then give them a replay with two accounts and ask them to follow edits for just one DID. Give another a local edit that the timeline omits and ask them to locate the record, explain its absence and change the rule. Ask both what they would try if a dependency failed. Record whether the guide alone got them there.
