# Coding taste

Use these preferences when writing or reviewing TypeScript in Effect × AT Protocol. Start with the [project's Effect guidance](../.docs/agents/effect-guidance.md) for the installed release and the [lint policy](../.docs/agents/linting.md) for enforced rules.

- The [package design skill](skills/atproto-design/SKILL.md) covers layout, package entry points, and API ownership.
- The [testing skill](skills/atproto-testing/SKILL.md) covers test placement and public behavior.
- The [JSDoc skill](skills/atproto-jsdocs/SKILL.md) covers public module overviews, declarations, and examples.

## Services and Layers

- Give each service a role name, such as `XrpcClient`. Keep pure codecs or calculations as module functions. Use services to own I/O, shared state, or a resource lifetime.
- Build package-owned dependencies into the service Layer and leave platform choices to the composing app. Capture Layer-time dependencies once. Keep call-time requirements, such as services used by a caller-supplied codec, in the operation's type.
- Use `layer` for ordinary construction and name real alternatives by what varies, such as `layerMemory`. Keep existing service identifiers stable. Use `Layer.provide` when a dependency belongs to the implementation, and `Layer.provideMerge` when downstream consumers also need it.
- Keep resource acquisition and release together in the owning scope. Name traced operations `Owner.operation` when using `Effect.fn`. Follow the [Effect guidance](../.docs/agents/effect-guidance.md#write-and-check-the-change) for inline and untraced work.
- Read runtime settings through `Config` and keep secrets redacted until the adapter consumes them. Bind browser globals, clocks, network clients and host callbacks at the runtime edge. Start an Effect at an entry point or a callback owned by a foreign runtime.
- Give background fibers, subscriptions and child processes a scope. Bound concurrency and buffering to what the downstream service can handle. Retry replayable operations on transient failures with a schedule. A long-lived subscription also needs an explicit stop condition and interruptible waits.

## Schemas and errors

- Decode untrusted input and encode wire data at their boundaries. Keep the wire representation distinct from the decoded value when a codec transforms it. Define an identifier's validation once where the concept owns it, especially for DIDs, handles, NSIDs, and AT URIs.
- Give a public schema and its derived type the same name when they model the same value, using `export type Name = typeof Name.Type`. Document both. Use a tagged union for mutually exclusive shapes and a schema check for cross-field constraints on a single value. Keep checks involving outside state in the operation that can verify them.
- Declare defaults at the schema or configuration boundary. Choose optional-field semantics deliberately when omission affects the wire format. Keep transport encoding separate from domain decisions.
- Use typed errors for expected failures. Give callers tags or structured fields that support recovery and preserve the underlying cause when wrapping a failure. For XRPC, a remote error name and an HTTP status are useful caller data. Keep HTTP response mapping at the transport boundary.
- Decode unknown database rows and SDK results where they enter the program. Keep network calls outside write transactions. When narrowing a failure or falling back, retain enough safe context for diagnosis. Keep credentials, raw payloads and private configuration out of public errors, logs and spans.

## Readable operations

- Lay out workflows in execution order. Keep guards and recovery next to the step they cover. Apply retries, timeouts, and provisioning to the operation whose lifetime they govern.
- Construct errors where you yield or map them so readers can see the error type and its cause. Inline helpers that only forward arguments, select a field or wrap a constructor. Look especially at helpers with one or a few callers and signatures longer than their bodies. Keep a small function when it names a domain rule, protects a type or callback contract, or owns shared behavior such as validation, redaction or recovery.
- Use straightforward collection operations for independent transformations and `Effect.forEach` for independent effectful iteration. Use a loop when ordering, early exit, or accumulated state is part of the algorithm.
- Use the project's Effect primitives for runtime concerns such as time, randomness, and configuration. Reuse existing codecs and services where they already own the decision. Give protocol constants and shared limits a single owner.
- Give exported contracts explicit types where they protect callers from accidental widening. Use type-only imports, and follow each workspace's module resolution conventions. Compiled AtProto source uses `.js` on relative imports.
- Use comments for constraints the code cannot express, especially protocol quirks and scope ownership. Use structured logs for events an operator can act on. Put caller guidance in public JSDoc close to the declaration.
- Keep pure traversal cheap. Translate failures at the Effect or Schema boundary. For a hot codec, compare representative valid inputs and malformed cases before adding allocations per element.

See also [Effect program design](https://github.com/K-Mistele/anti-slop/tree/82550e3682368fc31b4490c3891f6c6c8e07436c/skills/effect-program-design).

Adapted from [Stack Effect coding taste](https://github.com/lloydrichards/stack-effect/blob/main/.agents/TASTE.md).
