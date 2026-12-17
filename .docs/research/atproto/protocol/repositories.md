---
type: Specification
title: AT Protocol repositories
description: Understand how record paths, signed commits, Merkle search trees, content identifiers, and archives fit together.
tags: [atproto, repository, cid, mst, car]
sources:
  - id: repo
    resource: https://atproto.com/specs/repository
    title: AT Protocol Repository specification
  - id: data-model
    resource: https://atproto.com/specs/data-model
    title: AT Protocol Data Model
  - id: at-uri
    resource: https://atproto.com/specs/at-uri-scheme
    title: AT URI specification
  - id: blobs
    resource: https://atproto.com/specs/blob
    title: AT Protocol Blobs specification
---

# AT Protocol repositories

A repository stores an account's public records. A record path is `<collection NSID>/<record key>`. An `at://<did>/<collection>/<rkey>` URI identifies a record slot in the account's repository. A record CID identifies specific content, so successive values at the same record URI can have different CIDs. A handle-based AT URI can resolve to a different DID as handle ownership changes. [^repo] [^data-model] [^at-uri]

## Signed state

1. The Merkle search tree (MST) is a sorted map of UTF-8 record paths to record CIDs. The key determines its position and depth. Tree construction and node serialization are deterministic, so identical mappings produce the same root CID, and unchanged subtrees can be shared between revisions. [^repo]
2. The signed v3 commit includes the repo DID, monotonic TID revision, and `data` CID of the MST root. The historical `prev` field is required in the encoded commit and normally null. Commit signing uses the SHA-256 digest of canonical DRISL-CBOR for the commit fields before the signature is included. Signature verification requires the repository signing key from the [account identity](identity.md). Key rotation can make older signatures ambiguous. [^repo]
3. A commit CID hashes the encoded **signed commit**. The MST root CID hashes a tree node, and record CIDs hash individual record blocks. Verifying a block's CID confirms the bytes match the link. Verifying the commit signature and the authenticated path within the tree establishes that the repository committed to that record at that path. [^repo] [^data-model]

## Archives and blobs

CAR v1 packages a header with root CIDs and a sequence of CID-addressed blocks. A repository CAR puts the relevant commit CID first in the header's roots list. A full export includes the complete tree and record blocks. A [sync](synchronization.md) diff uses a partial CAR slice rooted at the new commit. A parser should tolerate arbitrary block order, duplicate or surplus blocks, and references to external records or blobs absent from the archive. Missing blocks required for the claimed tree or proof are a separate verification failure. [^repo]

The [signed repository export spike](../effect/signed-repo-export.md) exercises this distinction. Its incomplete CAR still has a valid signed commit. The full-tree check and the post lookup detect the missing record block.

Blobs are separate from the repository tree blocks. The client uploads binary content to the PDS and gets a blob object carrying the raw-content CID, MIME type, and size for use in a record. A CID identifies the bytes, while the blob object supplies metadata and the protocol supplies retrieval context. [^blobs] [^data-model]

## SDK research questions

- A normal [XRPC](xrpc.md) client can read and mutate records without an MST implementation. A verified sync or mirror client needs canonical codec, CAR parsing, CID verification, DID-backed signature verification, and MST proof handling.
- Test each boundary with fixtures where a changed record yields a changed CID, CAR blocks arrive out of order, and a key rotation produces a new signed commit with an unchanged tree root.
- Evaluate compatible libraries and bounded streaming interfaces before deciding whether the package should build and mutate MSTs itself or only read and verify them.

[^repo]: [AT Protocol Repository specification](https://atproto.com/specs/repository).

[^data-model]: [AT Protocol Data Model](https://atproto.com/specs/data-model).

[^at-uri]: [AT URI specification](https://atproto.com/specs/at-uri-scheme).

[^blobs]: [AT Protocol Blobs specification](https://atproto.com/specs/blob).
