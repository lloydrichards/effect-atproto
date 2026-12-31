---
type: Specification
title: Lexicon validation and wire values
description: How generated schemas distinguish extensions from malformed data and preserve protocol values.
tags: [atproto, lexicon, schema, codecs]
sources:
  - id: data-model
    resource: https://atproto.com/specs/data-model
    title: AT Protocol Data Model
  - id: generator-codecs
    resource: ../../../../packages/core/src/internal/lexiconGenerator.ts
    title: Generated default values and validation of JSON object extensions
  - id: lexicon
    resource: https://atproto.com/specs/lexicon
    title: AT Protocol Lexicon specification
  - id: union
    resource: ../../../../packages/core/src/Lexicon.ts
    title: Open union fallback and discriminator checks
---

# Lexicon validation and wire values

## Validate the whole value

Public record and object codecs preserve extension fields, including fields nested through a reference. Validate the enclosing map as well as its values. A map containing a malformed `$link` or `$bytes` can look like an ordinary object if a decoder checks only its children. Preserving extensions must never let invalid AT data through.[^data-model][^generator-codecs]

An open union needs a fallback for future `$type` values. A fallback accepting every string also accepts malformed **known** members after their own decoder fails. Exclude the union's known tags on both decode and encode. Brand the checked future discriminator and use the member schema to narrow a value. A closed union rejects unknown tags.[^lexicon][^union]

Keep absence independent of nullability. A required nullable property must be present. Count UTF-8 bytes and grapheme clusters separately. One visible character can exceed the byte limit. Preserve timestamp spelling and precision where a value must round-trip.[^lexicon]

## Wire representations

Use canonical DRISL-CBOR for content addressing and [signed repositories](repositories.md). Equivalent JSON objects can have different textual representations. Links and bytes use special JSON objects and distinct CBOR representations. The data model permits signed 64-bit integers. JavaScript numbers cannot represent that entire range exactly. Reject unsafe conversions or use a lossless representation.[^data-model]

[XRPC parameters](../effect/xrpc-api-design.md#url-parameters) bind declared keys only. Treating a query like an extensible record would let unrecognized input reach a handler. The [SDK comparison](../sdks/effect-coverage.md#generated-schema-parity) records where the reference parser differs.

[^data-model]: The data model defines reserved objects, integer bounds and canonical binary encoding.

[^generator-codecs]: Generated object schemas check extension values and the enclosing map.

[^lexicon]: Lexicon defines union membership, presence and string constraints.

[^union]: The open union implementation checks future tags against each union's members.
