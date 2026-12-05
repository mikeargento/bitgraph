# A real `bitgraph-tot-v2` receipt

Not part of the released vectors (`../bitgraph-tot-v2.json`), which are made under test trust inputs and do not change. This folder holds one receipt the live service made, for a checker to try against the real inputs.

| File | What it is |
|---|---|
| `receipt.json` | The first receipt of enclave image v14, made 2026-12-04: counts 1 and 2 of its epoch. It binds `spec/BITGRAPH-TOT-2.md` as that file stands at tag `bitgraph-tot-v2.0`. Its TOT is a `bitgraph/slot/2` record with a floor, Base block 66095720. |
| `base-block-66095720.json` | That block's header as Base's public nodes returned it on 2026-12-04, with `timestampMs`. A copy for running the floor step with no network; it is not evidence that Base holds the block. Ask Base for that. |

What a checker should find:

- With the real inputs (the AWS Nitro root certificate and the v14 measurement of `BITGRAPH-TOT-2.md` section 3) the receipt is ACCEPTED, with the file and without it.
- The attestation document's payload is a CBOR map of indefinite length (it opens with `0xbf` and closes with `0xff`), as AWS's hardware writes every one. The released vectors of version 2 carry test documents with definite lengths, so a decoder that reads only those refuses every real receipt. Version 1's `valid` vector is a real document too.
- The floor step, asked of Base, answers `confirmed`: the block's time is 2026-12-04T18:38:39.600Z and the attestation's, 2026-12-04T18:38:39.740Z, is 140 ms later.

The reference check runs all of this in `packages/audit/src/__tests__/tot-v2-real.test.ts`.
