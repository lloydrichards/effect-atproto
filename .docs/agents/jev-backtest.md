# JEV advisory backtest

Keep JEV advisory. Batching covered every eligible file revision in the four SDK PRs. Two suggestions were false positives and one was debatable. The labeled calibration missed two of six seeded defects.

## Helper and retry review

We ran the first eight [benchmark batches](../../tools/jev/benchmark.json) with `gpt-6-luna`, starting at `e92e9cd4`. Each pass scored the same 40 positive and 40 negative samples at the original cutoffs. All requests completed and all target questions were answered.

| Questions               |  TP |  TN |  FP |  FN | Accuracy | Estimated USD |
| ----------------------- | --: | --: | --: | --: | -------: | ------------: |
| Original                |  35 |  39 |   1 |   5 |    92.5% |     0.0479001 |
| Six revisions           |  36 |  40 |   0 |   4 |    95.0% |     0.0491145 |
| Four retained revisions |  38 |  40 |   0 |   2 |    97.5% |     0.0486889 |

The retained questions distinguish a silent transport fallback from a handled domain outcome, observing a real function's result from testing a stub directly, ownership of mutable data from mapping inputs, and repeated switches from one decoding boundary. We dropped changes to `lazy-element` and `speculative-generality`. They left the original misses in place and the trial missed two more wrappers. The final pass still missed a private identity function and an unused default parameter. These are tuning results on known samples. They do not establish precision or recall on application code.

The original questions also covered all eight TypeScript files in [#179](https://github.com/lloydrichards/effect-atproto/pull/179) at `e92e9cd4` (203 answers, estimated $0.0063496). Both positional flag warnings described the same OAuth restore decision in Statusphere. The example now names the initial and access-denied paths. The file-level helper warning did not identify a specific declaration. The OAuth adapter handles rejection, defects and cancellation, so we kept it.

A separate local Oxlint scan covered 236 files in 18 areas. The new helper check found two wrappers, one in PDS key and password setup and one in SDK CBOR decoding. Both now construct errors in place. The constant retry predicate check found none. Both rules reached zero before full enforcement. Retry policies without a predicate still need review because upstream operations can already restrict the error channel.

### Session adapters

After the eight-batch comparison, we added batch 9 to cover commands that provide an account and SDK factories that return a client. We checked the revised `service-argument` question on batches 7 and 9. The final pass classified all 14 labeled samples correctly, including all ten service-argument cases. The four passes on these batches cost an estimated $0.0371 in total. They used synthetic samples only. Automatic PR reviews use the questions on the default branch until the change merges.

## SDK coverage

Each row compares a PR with its immediate parent. The old ten-file cutoff admitted only #118, covering 5 of 104 file revisions. The automatic runner used 13 sequential batches across the four PRs, with at most two requests in flight. There were no failed requests, incomplete files, unanswered questions, deferred files or unpriced requests.

| PR                                                               | Base       | Head       | Files | Batches | Questions answered | Findings | Estimated USD |
| ---------------------------------------------------------------- | ---------- | ---------- | ----: | ------: | -----------------: | -------: | ------------: |
| [#116](https://github.com/lloydrichards/effect-atproto/pull/116) | `edfb8981` | `21eb01c9` |    52 |       6 |                852 |        1 |    0.04718100 |
| [#117](https://github.com/lloydrichards/effect-atproto/pull/117) | `21eb01c9` | `6973f843` |    32 |       4 |                489 |        2 |    0.03210560 |
| [#118](https://github.com/lloydrichards/effect-atproto/pull/118) | `6973f843` | `fe86dc20` |     5 |       1 |                102 |        0 |    0.00685085 |
| [#119](https://github.com/lloydrichards/effect-atproto/pull/119) | `fe86dc20` | `05145ecd` |    15 |       2 |                243 |        0 |    0.01770915 |
| Total                                                            |            |            |   104 |      13 |              1,686 |        3 |    0.10384660 |

The first pass used the OpenAI Decisions model `gpt-6-luna` with no saved JEV scores. The estimate uses 914,227 reported input tokens and the [usage meter](../../tools/jev/Usage.ts). Replaying the same four manifests offline with a separate saved cache per PR returned identical findings, 104 cache hits and zero new requests. The replay tests the runner. GitHub cache availability can vary.

## Review of the three suggestions

- **False positive** at [feed.ts](https://github.com/lloydrichards/effect-atproto/blob/21eb01c9515fad6aa086bdafdc2fe99940991ad7/apps/docs/app/examples/feed.ts#L34). The status rule scored 0.86. The example uses an XRPC query. The [client](https://github.com/lloydrichards/effect-atproto/blob/21eb01c9515fad6aa086bdafdc2fe99940991ad7/packages/atproto/src/XrpcClient.ts#L753) routes non-success responses to the error decoder before reading a success body.
- **Debatable** at [BrowserLogin.ts](https://github.com/lloydrichards/effect-atproto/blob/6973f8436a52a45c51258a5b55fa1efd89f8725c/apps/client/src/BrowserLogin.ts#L230). The primitive obsession rule scored 0.81. A positional flag controls trace propagation. The caller passes a named configuration setting and the operation stays the same. A named option might clarify the call, but there is no demonstrated mix-up.
- **False positive** at [XrpcClient.ts](https://github.com/lloydrichards/effect-atproto/blob/6973f8436a52a45c51258a5b55fa1efd89f8725c/packages/atproto/src/XrpcClient.ts#L900). The comments rule scored 0.85. The comment records which descriptor requirements must survive overload resolution and which operation can upload a stream. The rule explicitly excludes constraints.

The SDK changes have no exhaustive ground truth. These judgments cover emitted suggestions only. They cannot measure recall on the PRs.

## Labeled calibration

The [five synthetic pairs](../../tools/jev/Calibration.ts) cost an additional $0.00036920. All twelve target questions were answered. Four true positives, six true negatives, zero false positives and two false negatives give 83.3% accuracy and 66.7% recall. The command exited nonzero as expected for mismatches. It missed a positional boolean in `canWrite` and a misleading operation name in `formatPost`. The sample is too small to justify enforcement.

## Reproduction

Use [the review guide](linting.md#advisory-pr-reviews) and the revisions above. Resolve both hashes locally and preview without credentials. This command only prints the selection.

```sh
base=$(git rev-parse edfb8981)
head=$(git rev-parse 21eb01c9)
bun --no-env-file tools/jev/main.ts --automatic --base "$base" --head "$head" --json
```

For an authorized paid replay, keep the same flags, supply the exact preview with `--approved`, and add `--send --cache <private-file>`. Use a separate cache per PR and start with an absent file for the first pass. Compare the two JSON reports by path and rule. Check incomplete results even if the workflow succeeds. Keep manifests, raw scores and cache files outside version control.

### Verify cache reuse offline

Run this in a network-disabled sandbox from the repository root. The example uses the base and head above. Set `dir` to the private directory containing the saved preview, first report and populated cache for that PR. Repeat with the matching revisions and filenames for each PR. Use a disposable copy because the CLI updates its cache. The dummy key and `--no-env-file` keep real credentials out of the replay.

```sh
dir=.references/jev-audit-j14
pr=116
cp "$dir/$pr.cache.json" "$dir/$pr.warm-cache.json" || exit 1
OPENAI_API_KEY=offline-test bun --no-env-file tools/jev/main.ts \
  --automatic --base "$base" --head "$head" --json --send \
  --approved "@$dir/$pr.manifest.json" --cache "$dir/$pr.warm-cache.json" \
  > "$dir/$pr.warm.json" || test -s "$dir/$pr.warm.json" || exit 1
jq -e -s '
  .[1] as $w |
  ($w.eligible > 0 and $w.eligible == .[0].eligible and
   $w.cached == $w.eligible and $w.batches == 0 and $w.incomplete == 0 and
   $w.estimatedUsd == 0 and
   (.[0].reports | map({path, findings})) == ($w.reports | map({path, findings})))
' "$dir/$pr.json" "$dir/$pr.warm.json"
```

A finding can make the CLI exit nonzero. Require the JSON comparison to return `true` for each PR.
