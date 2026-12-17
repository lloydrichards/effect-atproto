---
type: Tutorial
title: Read a public Bluesky profile
description: Run the same public Bluesky request with native Fetch and Effect and compare how each handles errors.
tags: [atproto, xrpc, effect, tutorial]
sources:
  - id: public-reads
    resource: https://atproto.com/guides/reading-data#unauthenticated-reads
    title: AT Protocol guide to unauthenticated reads
  - id: fetch
    resource: https://developer.mozilla.org/en-US/docs/Web/API/Fetch_API/Using_Fetch#checking_response_status
    title: MDN guide to checking Fetch response status
  - id: effect
    resource: https://github.com/Effect-TS/effect/blob/effect%404.2.0/ai-docs/src/50_http-client/10_basics.ts
    title: Effect 4.2.0 HttpClient example
  - id: lesson
    resource: ../../../experiments/profile-walkthrough/report.html
    title: Interactive report source
  - id: fetch-example
    resource: ../../../experiments/profile-walkthrough/fetch-profile.ts
    title: Runnable Fetch example
  - id: effect-example
    resource: ../../../experiments/profile-walkthrough/effect-profile.ts
    title: Runnable Effect example
---

# Read a public Bluesky profile

Read one public profile with `fetch`, then send the same GET request with Effect. The interactive report uses the project's pinned Effect 4.2.0 and needs no Bluesky account.[^public-reads][^lesson]

## Open the walkthrough

Install the workspace dependencies if you have a fresh checkout. From the repository root, build the standalone report.[^lesson]

```sh
bun run experiments/profile-walkthrough/build.ts
```

Open `experiments/profile-walkthrough/dist/profile-walkthrough.html` in a browser. The saved response works offline. Choose **Live Bluesky API** to send a public profile request for `bsky.app` or another handle or DID.[^public-reads][^lesson]

## Run both examples

1. In **Fetch**, select **Run fetch**. Expect a profile with a DID and handle and, if present, a display name. Select each code step to see how the URL is built, why the code checks `response.ok`, and where it parses and checks the JSON.[^fetch][^fetch-example]
2. Switch to **Effect** and select **Run Effect**. Expect the same profile fields. Follow the code through `HttpClient`, the status check, and the response schema. The final step shows where the Fetch transport is supplied and the program runs.[^effect][^effect-example]
3. Choose **Example HTTP 404** and run either client. Find the step where the request stops. Then choose **Example invalid profile**. That response has HTTP 200 and valid JSON, with a number where both clients expect a string handle. Compare the error messages.[^lesson][^fetch-example][^effect-example]

For the account and server roles behind this request, see [AT Protocol for frontend engineers](getting-started.md). The [XRPC client comparison](effect/xrpc-client.md) covers additional request shapes beyond the profile example.

Next, [read a public post from its PDS](pds-walkthrough.md) and compare the repository record with an AppView response. Build the [interactive lesson series](stack-walkthrough.md) to move between reports in the browser.

[^public-reads]: [AT Protocol guide to unauthenticated reads](https://atproto.com/guides/reading-data#unauthenticated-reads)

[^fetch]: [MDN guide to checking Fetch response status](https://developer.mozilla.org/en-US/docs/Web/API/Fetch_API/Using_Fetch#checking_response_status)

[^effect]: [Effect 4.2.0 HttpClient example](https://github.com/Effect-TS/effect/blob/effect%404.2.0/ai-docs/src/50_http-client/10_basics.ts)

[^lesson]: Standalone report source in `experiments/profile-walkthrough/report.html`.

[^fetch-example]: Fetch example in `experiments/profile-walkthrough/fetch-profile.ts`.

[^effect-example]: Effect example in `experiments/profile-walkthrough/effect-profile.ts`.
