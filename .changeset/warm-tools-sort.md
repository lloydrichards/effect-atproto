---
effect-atproto: minor
---

Read and create repository records, follow repository events, and fetch CAR snapshots through Effect Schema-backed AT Protocol APIs.

Use the generated subscription descriptor with an Effect XRPC client.

```ts
import { Sync } from "effect-atproto";

const events = client.subscribe(Sync.subscribeRepos, {
  origin: "https://pds.example.org",
  params: { cursor: 0 },
});
```
