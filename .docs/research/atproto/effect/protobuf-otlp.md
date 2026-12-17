---
type: Implementation
title: Protobuf and OTLP in Effect
description: Effect 4.2.0 separates Protobuf wire encoding and schema descriptors from an OTLP HTTP service and its lifecycle.
tags:
  - effect
  - protobuf
  - otlp
sources:
  - id: descriptors
    resource: https://github.com/Effect-TS/effect/blob/effect@4.2.0/packages/effect/src/protobuf/ProtobufDescriptor.ts
    title: Effect 4.2.0 Protobuf descriptors
  - id: message
    resource: https://github.com/Effect-TS/effect/blob/effect@4.2.0/packages/effect/src/protobuf/ProtobufMessage.ts
    title: Effect 4.2.0 Protobuf message codecs
  - id: wire
    resource: https://github.com/Effect-TS/effect/tree/effect@4.2.0/packages/effect/src/protobuf
    title: Effect 4.2.0 Protobuf wire modules
  - id: serialization
    resource: https://github.com/Effect-TS/effect/blob/effect@4.2.0/packages/effect/src/observability/OtlpSerialization.ts
    title: Effect 4.2.0 OTLP serialization
  - id: exporter
    resource: https://github.com/Effect-TS/effect/blob/effect@4.2.0/packages/effect/src/observability/OtlpExporter.ts
    title: Effect 4.2.0 OTLP exporter
  - id: fixtures
    resource: https://github.com/Effect-TS/effect/tree/effect@4.2.0/packages/effect/test/protobuf
    title: Effect 4.2.0 Protobuf test fixtures
  - id: otlp
    resource: https://opentelemetry.io/docs/specs/otlp/
    title: OpenTelemetry Protocol specification
  - id: grpc
    resource: https://grpc.io/docs/what-is-grpc/core-concepts/
    title: gRPC core concepts
---

# Protobuf and OTLP in Effect

Effect 4.2.0 ships an experimental `effect/protobuf` export. `ProtobufReader` and `ProtobufWriter` work at byte level. `ProtobufDescriptor` builds a registry of resolved message, enum, extension, and service descriptors from compiler output such as a `FileDescriptorSet`. `ProtobufMessage` uses a message descriptor to encode a plain object or decode bytes, returning a `Result` with a typed failure that can include a field path. Effect Schema can separately transform the decoded object.[^wire][^descriptors][^message]

Effect uses its Protobuf writer in a real external protocol implementation. `OtlpSerialization` layers prepare either JSON or `application/x-protobuf` HTTP bodies for traces, logs, and metrics. `OtlpExporter` uses Effect's `HttpClient` and owns bounded queuing, scheduled batches, retry, and scope finalization. OTLP specifies both HTTP and gRPC transports. Effect's exporter implements OTLP/HTTP. A gRPC implementation would also need its own call, framing, and status behavior beyond the RPC signatures present in Protobuf service descriptors.[^serialization][^exporter][^otlp][^grpc]

## Local observation

With Bun and the installed `effect@4.2.0`, a synthetic proto3 `Sample` descriptor declared only `int32 id = 1`. Decoding the byte fixture `08 96 01 10 01` yielded `id: 150` and retained `10 01` under `ProtobufMessage.unknownFields`. Encoding the decoded message produced the original five bytes. A fixture truncated at `08 96` failed with a `Result` failure. The upstream tests provide wider coverage of descriptors, byte rules, and unknown fields.[^message][^fixtures]

## What transfers to AT Protocol

- Give pure encoding and validation a narrow API that can run on fixtures without a network or runtime layer. Keep semantic validation separate from byte decoding, as Protobuf does with wire primitives and descriptors.
- Treat forward compatibility as part of the wire contract. Protobuf's retained numeric tags and AT Protocol's open `$type` unions have different rules. The useful pattern is to fixture later-version payloads and make the policy for preserving unfamiliar data explicit. See [GraphQL codegen](graphql-codegen.md) for another treatment of evolving unions.
- Keep [XRPC transport and errors](xrpc-client.md) independent of any DRISL-CBOR, CAR, or CID implementation. Preserve protocol bytes wherever content identity depends on their encoding. OTLP's exporter owns an application-specific batching, retry, and drop policy. AT Protocol reads, writes, and subscription catch-up each need policies based on their own semantics.

[^descriptors]: [Effect 4.2.0 Protobuf descriptors](https://github.com/Effect-TS/effect/blob/effect@4.2.0/packages/effect/src/protobuf/ProtobufDescriptor.ts)

[^message]: [Effect 4.2.0 Protobuf message codecs](https://github.com/Effect-TS/effect/blob/effect@4.2.0/packages/effect/src/protobuf/ProtobufMessage.ts)

[^wire]: [Effect 4.2.0 Protobuf wire modules](https://github.com/Effect-TS/effect/tree/effect@4.2.0/packages/effect/src/protobuf)

[^serialization]: [Effect 4.2.0 OTLP serialization](https://github.com/Effect-TS/effect/blob/effect@4.2.0/packages/effect/src/observability/OtlpSerialization.ts)

[^exporter]: [Effect 4.2.0 OTLP exporter](https://github.com/Effect-TS/effect/blob/effect@4.2.0/packages/effect/src/observability/OtlpExporter.ts)

[^fixtures]: [Effect 4.2.0 Protobuf test fixtures](https://github.com/Effect-TS/effect/tree/effect@4.2.0/packages/effect/test/protobuf)

[^otlp]: [OpenTelemetry Protocol specification](https://opentelemetry.io/docs/specs/otlp/)

[^grpc]: [gRPC core concepts](https://grpc.io/docs/what-is-grpc/core-concepts/)
