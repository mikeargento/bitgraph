# BitGraph

[![npm @mikeargento/bitgraph-sdk](https://img.shields.io/npm/v/@mikeargento/bitgraph-sdk?label=%40mikeargento%2Fbitgraph-sdk&color=cb3837)](https://www.npmjs.com/package/@mikeargento/bitgraph-sdk)
[![npm @mikeargento/bitgraph-verify](https://img.shields.io/npm/v/@mikeargento/bitgraph-verify?label=%40mikeargento%2Fbitgraph-verify&color=cb3837)](https://www.npmjs.com/package/@mikeargento/bitgraph-verify)
[![Website](https://img.shields.io/badge/bitgraph.ing-live-0065A4)](https://bitgraph.ing)

## Trusted Origin Token (TOT)

A Trusted Origin Token is a random number that cannot be predicted. It is made on demand in secure hardware and
consumed exactly once, by one thing: a file, an AI answer, an image, an instruction, anything digital. Anyone can check
the receipt offline, now or years from now.

Whatever a program builds from a TOT could not have existed before it. No blockchain required.

Single-use tokens normally need a ledger, or the same token gets used twice. A Trusted Origin Token (TOT) never sits
unused: inside a measured AWS Nitro enclave it is made the moment a SHA-256 arrives and consumed in the same atomic
operation, signed and attested. Nobody ever holds one, so there is nothing to track, trade or store. A BitGraph is the
receipt: a small JSON file that checks offline, without BitGraph. The file is never uploaded; only its hash is sent.

It still works with a blockchain: a receipt can be written to any chain when you want a public record of it. Its only
input is a hash and its only output is a receipt, so it fits under any platform or standard.

[Trusted Origin Token](https://bitgraph.ing/how/tot) · [Build with a token](https://bitgraph.ing/examples) · [Make a BitGraph](https://bitgraph.ing/demos) · [How it works](https://bitgraph.ing/how) · [Use cases](https://bitgraph.ing/use-cases) · [Developers](https://bitgraph.ing/integrate) · [Licensing](https://bitgraph.ing/licensing)

## The mechanism

```
       ┌────────────────────────────────────────────┐
       │            SHA-256 of any data             │
       │          The file stays with you           │
       └────────────────────────────────────────────┘
                             │
                             ▼
┌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌┐
┆                                                          ┆
┆                Measured AWS Nitro enclave                ┆
┆         One atomic action, one request at a time         ┆
┆                                                          ┆
┆      ┌────────────────────────────────────────────┐      ┆
┆      │         Trusted Origin Token: made         │      ┆
┆      │                                            │      ┆
┆      │      Random number from the hardware       │      ┆
┆      │            Count N, epoch, key             │      ┆
┆      │                 No digest                  │      ┆
┆      │                                            │      ┆
┆      │                Signature 1                 │      ┆
┆      └────────────────────────────────────────────┘      ┆
┆                            │                             ┆
┆                            ▼                             ┆
┆      ┌────────────────────────────────────────────┐      ┆
┆      │       Trusted Origin Token: consumed       │      ┆
┆      │                                            │      ┆
┆      │       The digest and the TOT's hash        │      ┆
┆      │       Count N+1, the very next count       │      ┆
┆      │        Hash of the previous receipt        │      ┆
┆      │                                            │      ┆
┆      │                Signature 2                 │      ┆
┆      └────────────────────────────────────────────┘      ┆
┆                            │                             ┆
┆                            ▼                             ┆
┆      ┌────────────────────────────────────────────┐      ┆
┆      │             Nitro attestation              │      ┆
┆      │           Covers the SHA-256 of            │      ┆
┆      │      the consuming record's signed body    │      ┆
┆      └────────────────────────────────────────────┘      ┆
┆                                                          ┆
┆        If any step fails, nothing is released and        ┆
┆         the counter does not move. Otherwise it          ┆
┆                  moves by exactly two.                   ┆
┆                                                          ┆
└╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌┘
                             │
                             ▼
       ┌────────────────────────────────────────────┐
       │              Attested receipt              │
       │      Checks offline, without BitGraph      │
       └────────────────────────────────────────────┘

┌───────────────────────────┐  ┌───────────────────────────┐
│        Math proves        │  │     Attestation proves    │
│                           │  │                           │
│  The TOT was made first:  │  │   The measured code made  │
│   the consuming record    │  │   the TOT, blind to the   │
│       holds its hash      │  │           digest          │
└───────────────────────────┘  └───────────────────────────┘
```

When a digest arrives, the enclave checks its form, draws a 32-byte random number from the Nitro Secure Module's hardware RNG
with no input from the request, signs a Trusted Origin Token (TOT) holding it at count N (`slotAllocation` in the receipt), binds the digest
at count N+1 with the same random number, the TOT's hash and the hash of the previous receipt, asks the hardware for
an attestation over the exact signed body, signs it with its Ed25519 key, and only then advances the counter, by
exactly two. If any step fails, nothing is released, the counter does not move, and the random number never leaves the enclave
([`app.ts`](server/commit-service/src/enclave/app.ts), tested in
[`bind-failure.test.ts`](server/commit-service/src/enclave/__tests__/bind-failure.test.ts)).

## What a BitGraph establishes

1. **Position.** These exact bytes were bound at count N+1 of one enclave's sequence, immediately after a fresh TOT
   at count N. Nothing was counted between them, no count is given out twice, and each receipt carries the hash of the one
   before it, so gaps show.
2. **The program.** The binding was done by a specific enclave build whose measurement (PCR0) is published, with its
   build steps pinned, as AWS Nitro hardware attests in a document signed for that exact receipt.
3. **Time, as evidence.** The attestation carries a time signed by AWS, the same root the receipt already rests on. The
   claim is the position; the time comes with it.

The enclave restarts once a day, at 23:59 UTC. Each run is an epoch with a new key made inside the enclave and a count
that starts from zero. An epoch normally ends with a closing BitGraph in its own sequence, which marks its final count. Epochs
are not chained to each other: each stands on its own key and attestation, and order across epochs comes from the
attested time or from one record citing another.

A BitGraph does not establish when content was created, who made it, or that it is true. It binds bytes. An old file
can be bound today. The trust root is the measured enclave and its AWS attestation, and nothing else is needed to
verify a receipt. Anyone who wants an outside anchor, such as an RFC 3161 timestamp or a transparency log, can add one
to a receipt afterward; that is not part of BitGraph.

Many items are bound at once as an RFC 6962 Merkle tree in one action, and each proves its own inclusion. Two
BitGraphs bracket everything bound between them, and content that contains the random number from a BitGraph's TOT was made after that
BitGraph.

Full mechanism, threat model and comparisons with signatures, RFC 3161, transparency logs, blockchain anchoring and C2PA:
[bitgraph.ing/how](https://bitgraph.ing/how).

## Evaluate it in fifteen minutes

Verify a real v13 production receipt offline, pinned to the published measurement. It is BitGraph #304, the ChatGPT picture in
the [Copies](https://bitgraph.ing/examples/copies) demo:

```bash
curl -O https://bitgraph.ing/evaluate/chatgpt.png -O https://bitgraph.ing/evaluate/chatgpt.png.bitgraph.json
npx @mikeargento/bitgraph-sdk verify chatgpt.png --proof chatgpt.png.bitgraph.json \
  --pcr0 adaad0bef62292d35197ae8db19e40685229f1a1e6070a7c77a148c4ada88ee66a1ca50819eebc2017c6716a49f2692f
```

```
TRUE

  These exact bytes were bound by BitGraph's published enclave image v13, as the AWS Nitro hardware attests, at 2026-11-02T06:24:05.154Z. This says where and when the bytes were bound, not when or how they were made.
```

Then edit any field of the receipt, or one byte of the file, and verify again: each change fails, for its own reason, with
exit code 2.

Rebuild the enclave's measurement from source (Docker on linux/amd64; no Nitro hardware needed):

```bash
./server/commit-service/reproducible-build/verify-pcr0.sh enclave-v13 \
  adaad0bef62292d35197ae8db19e40685229f1a1e6070a7c77a148c4ada88ee66a1ca50819eebc2017c6716a49f2692f
```

Run the verifier's tests, including a forgery with an attacker's key that passes a signature check and fails the attested one:

```bash
npm install && npm test --workspace=packages/verify
```

The whole guide, with every tamper case and its expected result: [Evaluate](https://bitgraph.ing/integrate/evaluate).

## Developers

Send a SHA-256, get a receipt. Content never leaves your systems. The digest can be a result you built from an earlier
token's random number, or a file you already have.

```bash
curl -X POST https://bitgraph.ing/api/commit \
  -H 'content-type: application/json' \
  -d '{"digests":[{"digestB64":"<sha-256, base64>","hashAlg":"sha256"}]}'

curl https://bitgraph.ing/api/proofs/<sha-256, base64url>
```

From code, and for AI agents:

```bash
npm install @mikeargento/bitgraph-sdk
claude mcp add bitgraph -- npx -y @mikeargento/bitgraph-mcp
```

Verify inside your own product, so your customers check receipts without you or BitGraph:

```js
import { verifyAttested } from "@mikeargento/bitgraph-verify";

const r = await verifyAttested({ proof, bytes });
// r.valid, r.attestedAtMs, r.image ({ version: "v13", … }), r.treeMember ({ index, files })
```

Where it fits: AI answers, generated media, benchmarks and exams built from a token, and records such as medical and
enterprise files, Content Credentials, AI agent activity and software supply chains
([bitgraph.ing/use-cases](https://bitgraph.ing/use-cases)).
The public endpoint is rate-limited; production integrations use an API key.

## Licensing

BitGraph gives your product Trusted Origin Tokens. It is offered through Argento Computing Inc. as:

- **Managed recording:** call the service; nothing to operate.
- **Mechanism license:** run the recording mechanism under your own control, with scope and deployment set by agreement.
- **Strategic:** broader rights, including exclusivity in a field or acquisition, handled confidentially.

No terms are published here. Start at [bitgraph.ing/licensing](https://bitgraph.ing/licensing).

## What is in this repository

| Path | What it is |
|---|---|
| [`server/commit-service`](server/commit-service) | The enclave, its parent host, and the reproducible build. The deployed v13 source is the [`enclave-v13`](https://github.com/mikeargento/bitgraph/tree/enclave-v13) branch. |
| [`packages/verify`](packages/verify) | `@mikeargento/bitgraph-verify`, MIT. Checks a receipt offline. |
| [`packages/sdk`](packages/sdk) | `@mikeargento/bitgraph-sdk`. Make and check BitGraphs from code or the `bitgraph` CLI. |
| [`packages/mcp`](packages/mcp) | `@mikeargento/bitgraph-mcp`. The same for AI agents. |
| [`packages/audit`](packages/audit) | `@mikeargento/bitgraph-audit`, MIT. Checks a folder of receipts offline. Holds the reference check for `bitgraph-tot-v1` ([`src/tot.ts`](packages/audit/src/tot.ts)). |
| [`spec`](spec), [`docs`](docs) | Format specifications. [`spec/BITGRAPH-TOT-1.md`](spec/BITGRAPH-TOT-1.md) defines the current receipt (format `bitgraph-tot-v1`), how to check it and what a pass shows, with test vectors in [`spec/vectors`](spec/vectors); released as the tag [`bitgraph-tot-v1.0`](https://github.com/mikeargento/bitgraph/tree/bitgraph-tot-v1.0/spec). `spec/SPEC.md` and `spec/SPEC-v2.md` are frozen: their hashes are signed into the tree receipts made under them. |
| [`website`](website) | [bitgraph.ing](https://bitgraph.ing): the pages on the token and how it works, the demos, Make a BitGraph, the list of every receipt and the receipt pages. |

## License

Copyright 2025-2026 Argento Computing Inc. All rights reserved. Patent Pending.

This repository is source-available, not open-source. The code is published so anyone can read, audit, and reproduce the enclave build, but it is proprietary: copying, modification, distribution, and commercial use require a separate written agreement with the copyright owner. See [LICENSE](LICENSE).

Certain prior versions were distributed under the Apache License, Version 2.0; rights validly granted with respect to those prior versions are not affected.

Verification of BitGraph proofs is and remains permissionless. Anyone can verify a proof without asking permission: the standalone verifier is published as [@mikeargento/bitgraph-verify](https://www.npmjs.com/package/@mikeargento/bitgraph-verify) under the MIT license, and the [LICENSE](LICENSE) here additionally grants express, irrevocable permission to copy, build, and run this repository's code for verifying proofs and for reproducing and auditing the published enclave measurements.
