---
type: Specification
title: Lexicon and the AT Protocol data model
description: Separate AT Protocol value encodings from application schema validation and endpoint definitions.
tags: [atproto, lexicon, schema, codecs]
sources:
  - id: data-model
    resource: https://atproto.com/specs/data-model
    title: AT Protocol Data Model
  - id: lexicon
    resource: https://atproto.com/specs/lexicon
    title: AT Protocol Lexicon specification
  - id: nsid
    resource: https://atproto.com/specs/nsid
    title: AT Protocol Namespaced Identifier specification
  - id: post
    resource: https://github.com/bluesky-social/atproto/blob/main/packages/api/lexicons/app/bsky/feed/post.json
    title: Bluesky post Lexicon
---

# Lexicon and the AT Protocol data model

AT Protocol defines an abstract data model for both JSON and a deterministic CBOR profile. JSON uses special objects for links and bytes, `{"$link":"…"}` and `{"$bytes":"…"}`. CBOR represents these with a CID tag and a byte string respectively. The model includes signed 64-bit integers, forbids floating-point values, and uses string map keys. JavaScript's normal JSON path loses precision for some valid integers. An SDK needs an explicit range or lossless decoding policy. [^data-model]

Use the canonical binary representation, DRISL-CBOR, for content addressing or signatures. Older implementations and dependencies often use the name DAG-CBOR. Verify the behavior of candidate codecs against the current normalization rules. Ordinary JSON key order or spacing is immaterial when transmitting JSON and offers no canonical signing bytes. [^data-model]

## Lexicon

A Lexicon v1 document is a named set of definitions with an NSID as its `id`. The primary `main` definition uses the NSID as its name. Other definitions can be referenced by `NSID#name` and references inside a document can use `#name`. The main definition can describe a persistent record, an HTTP query or procedure, or a streaming subscription. The [XRPC](xrpc.md) and [subscription](synchronization.md) transports use those definitions. [^lexicon] [^nsid]

For runtime schema discovery, the NSID's domain authority publishes a `_lexicon` DNS TXT record naming the publisher DID. The Lexicon is a `com.atproto.lexicon.schema` record in that DID's repository, with the NSID as its record key. This is a separate lookup from resolving a handle. [^lexicon]

- Records carry a `$type` discriminator. A union uses `$type` to select an alternative. A union is open by default, so its decoder needs to handle future alternatives according to the data model and the caller's needs. A closed union rejects values outside the declared members. [^lexicon]
- Presence and nullability are independent. String length limits expressed in bytes count UTF-8. Grapheme limits count clusters. A JavaScript string's `.length` is a count of UTF-16 code units. AT Protocol timestamps can exceed JavaScript Date precision and can retain significant spelling for a byte-for-byte round trip. [^lexicon]
- Published schemas evolve compatibly. Examples of permitted evolution include new optional fields and new members of an open union. The spec requires a new name for breaking changes and prohibits changes to declared length limits or to closed union members. Schema-agnostic decoding is useful for retaining fields and records that a client does not yet understand. [^lexicon] [^data-model]

The Bluesky post Lexicon gives a useful fixture. The record type is `app.bsky.feed.post`, which is also the collection ID. Its `createdAt` value is a datetime string, and the record's `text` constraint uses both bytes and graphemes. Relative and cross-Lexicon references appear in its nested definitions and fields. [^post]

## SDK research questions

- Decide the boundary between lossless wire values and application convenience values. The [open union probe](../lexicon-open-union-probe.md) tests unknown fields, union alternatives, and absent versus explicit null values. Byte and grapheme counts and exact timestamp spelling need their own fixtures.
- Evaluate how a small Lexicon registry or generator represents references, recursion, and distinct input/output schemas. Choose where to support preloaded application Lexicons and where a dynamic resolver would be needed.
- Check canonical CBOR vectors independently of generated application schemas. [Repository](repositories.md) internals use the data model and depend on reproducible bytes without being defined as Lexicons. [^data-model]

[^data-model]: [AT Protocol Data Model](https://atproto.com/specs/data-model).

[^lexicon]: [AT Protocol Lexicon specification](https://atproto.com/specs/lexicon).

[^nsid]: [AT Protocol Namespaced Identifier specification](https://atproto.com/specs/nsid).

[^post]: [Bluesky post Lexicon](https://github.com/bluesky-social/atproto/blob/main/packages/api/lexicons/app/bsky/feed/post.json).
