---
"effect-atproto": minor
---

**Signed repositories (breaking change).** Repository and snapshot methods now take named options, such as `repository.open({ did, bytes })`. To stage writes, provide `SignedRepo.Signer.layerFromKeypair({ accountDid, keypair })` or `SignedRepo.Signer.layer(provider)`. Reads and verification need no signer.

`snapshot.stageWrites({ writes })` stages 1–200 writes in one signed commit. Results follow request order. A repeated path rejects the entire batch with `SignedRepo.DuplicatePath`.

Handle `SignedRepo.BackendUnavailable` when loading the repository layer and `SignedRepo.SigningError` when staging writes. `SignedRepo.VerificationError` distinguishes `Continuity`, `SignatureMismatch` and `InvalidData`.
