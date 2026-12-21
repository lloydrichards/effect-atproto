---
"effect-atproto": patch
---

`XrpcServer` rejects cached handlers when their `RequireAccount` policy differs from the target group’s policy. Narrow the group before registering handlers and bind one endpoint at a time.
