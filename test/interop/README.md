# Interoperability baseline

Run `bun run test:fixtures` from the workspace root for the offline check. CI and `bun run test:interop` run the same check. It compares the public SDK schemas against 525 syntax cases in eleven formats and 17 JSON objects from [Bluesky's CC0 fixtures at 056e574](https://github.com/bluesky-social/atproto-interop-tests/tree/056e5741bb330757205d6b16db5266fffcae937b).

The [baseline](baseline.json) identifies each exception by format, upstream classification (`valid` or `invalid`) and exact input. A new difference fails the command, even when another difference disappears in the same run. A missing exception produces a warning and lists the old input for review. All JSON objects must agree with upstream.

The [Lexicon URI limit](https://atproto.com/specs/lexicon#uri) is 8 KB. `Syntax.Uri` rejects the 8,220-byte URI in the invalid fixtures. `@atproto/lex-schema@0.4.3` accepts it.

## Why the SDK rejects these nine valid fixtures

Upstream [gives the specifications precedence](https://github.com/bluesky-social/atproto-interop-tests/tree/056e5741bb330757205d6b16db5266fffcae937b#readme) when a fixture conflicts with a specification. The [Lexicon string format](https://atproto.com/specs/lexicon#string-formats) follows the [AT Protocol data model](https://atproto.com/specs/data-model#link-and-cid-formats). It requires CIDv1, a raw or DAG-CBOR codec, a 32-byte SHA-256 digest and lowercase base32 text. The [DASL CID specification](https://dasl.ing/cid.html) describes the binary layout. The [multicodec registry](https://github.com/multiformats/multicodec/blob/master/table.csv) assigns `0x70` to DAG-PB.

| [CID fixture line](https://github.com/bluesky-social/atproto-interop-tests/blob/056e5741bb330757205d6b16db5266fffcae937b/syntax/cid_syntax_valid.txt) | Input prefix    | Reason for rejection                         |
| ----------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- | -------------------------------------------- |
| 3                                                                                                                                                     | `bafybeigdyrzt` | DAG-PB codec                                 |
| 6                                                                                                                                                     | `zdj7WWeQ43G6`  | Base58btc and DAG-PB codec                   |
| 7                                                                                                                                                     | `bafybeie5gq4j` | DAG-PB codec                                 |
| 10                                                                                                                                                    | `mBcDxtdWx0aW`  | Base64 with incomplete encoded data          |
| 11                                                                                                                                                    | `z7x3CtScH765`  | Base58btc with an incorrect multihash length |
| 12                                                                                                                                                    | `zdj7WhuEjrB5`  | Base58btc and DAG-PB codec                   |
| 13                                                                                                                                                    | `713403615535`  | Base8 with incomplete encoded data           |
| 14                                                                                                                                                    | `f017012202c5`  | Base16 and DAG-PB codec                      |

The ninth case is [NSID fixture line 4](https://github.com/bluesky-social/atproto-interop-tests/blob/056e5741bb330757205d6b16db5266fffcae937b/syntax/nsid_syntax_valid.txt#L4), `com.middle.…middle.foo`. Its 283-character domain authority exceeds the [NSID limit of 253 characters](https://atproto.com/specs/nsid). The full identifier fits within 317 characters, but the authority has its own limit.

## Review an upstream update

1. Prepare the [reference checkouts](../../AGENTS.md#compare-at-protocol-implementations). Confirm the fixture revision with `git -C .references/atproto-interop-tests rev-parse HEAD`.
2. Run `bun run test:fixtures --reference` against the checkout. Inspect any new or disappeared differences. For a disappearance, check whether upstream changed the example or the SDK changed its behavior.
3. After reviewing the changes, refresh the pinned syntax cases with the commands below. The export drops comments and empty lines and preserves whitespace within each example. Refresh the [data model files](../../packages/core/test/fixtures/README.md) from the same revision.
4. Update the revision links and counts. Remove obsolete exceptions and document any new exception with a specification reference. Run `bun run test:interop` again.

```sh
bun test/interop/fixtures.ts --export-syntax > test/interop/syntax.json.tmp &&
  mv test/interop/syntax.json.tmp test/interop/syntax.json &&
  bun run format test/interop/syntax.json
```
