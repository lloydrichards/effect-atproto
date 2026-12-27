---
"@effect-atproto/core": minor
---

Use named options for repository and snapshot operations. Provide `SignedRepo.Signer.layerFromKeypair({ accountDid, keypair })` for native keys or `SignedRepo.Signer.layer(provider)` for an Effect signer. Both bind the signing identity for staging writes. Reads and verification require no signer. Handle account mismatches, unavailable providers and rejected requests through `SignedRepo.SigningError`.

Sign 1–200 writes in one commit with `snapshot.stageWrites({ writes })`. The nonempty `SignedRepo.StagedBatch.results` follows request order. Repeated paths in one batch fail with `SignedRepo.DuplicatePath`.

Handle `SignedRepo.BackendUnavailable` when building the repository Layer. For rejected updates, inspect `SignedRepo.VerificationError` with `Effect.catchReason` to distinguish `Continuity`, `SignatureMismatch` and `InvalidData`.
