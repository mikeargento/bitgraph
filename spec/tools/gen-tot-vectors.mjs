// Generate the bitgraph-tot-v1 test vectors: spec/vectors/bitgraph-tot-v1.json.
//
//   node spec/tools/gen-tot-vectors.mjs     (from the repository root, after building packages/verify and packages/audit)
//
// Sources, all in this repository:
//   spec/vectors/bitgraph-tot-v1-sources/receipt-10.json, receipt-12.json
//       two real receipts made by the v13 enclave, of the public demo files record-v1.xml and record-v2.xml (counts 10
//       and 12 of one epoch), exactly as https://bitgraph.ing/api/proofs/<digest> serves them;
//   website/public/demo/records/record-v1.xml
//       the file the first receipt binds, served at https://bitgraph.ing/demo/records/record-v1.xml.
//
// No new BitGraph is made. The refused cases are the real receipts changed in one place. The spent-twice pair is made
// under published TEST trust inputs (seeds below): a test Ed25519 key, a test P-384 root and leaf certificate, a test
// measurement, and a test attestation document for each receipt. Under those inputs, passed in explicitly, each receipt
// of the pair is accepted on its own and only the set rule refuses them; under the real inputs (the AWS root and the
// published measurements, the defaults) both are refused. They are not BitGraphs.
// Everything is deterministic (Ed25519 and RFC 6979 ECDSA), so the output is byte-identical on every run.

import { writeFileSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import * as ed from "@noble/ed25519";
import { p384 } from "@noble/curves/nist.js";
import { sha512 } from "@noble/hashes/sha512";
import * as v from "../../packages/verify/dist/index.js";
import { verifyTotReceipt, checkSpentOnce, TOT_FORMAT, TOT_V1_MEASUREMENTS } from "../../packages/audit/dist/index.js";

ed.etc.sha512Sync = (...m) => sha512(ed.etc.concatBytes(...m));

const root = new URL("../../", import.meta.url);
const read = (p) => readFileSync(new URL(p, root));
const sha256 = (b) => new Uint8Array(createHash("sha256").update(b).digest());
const sha384 = (b) => new Uint8Array(createHash("sha384").update(b).digest());
const b64 = (b) => Buffer.from(b).toString("base64");
const utf8 = (s) => new TextEncoder().encode(s);
const clone = (o) => JSON.parse(JSON.stringify(o));

const r10 = JSON.parse(read("spec/vectors/bitgraph-tot-v1-sources/receipt-10.json"));
const r12 = JSON.parse(read("spec/vectors/bitgraph-tot-v1-sources/receipt-12.json"));
const file10 = read("website/public/demo/records/record-v1.xml");
const file12 = read("website/public/demo/records/record-v2.xml");

// ---- The refused single receipts: one change each.
const alteredDigest = clone(r10);
alteredDigest.artifact.digestB64 = b64(sha256(file12));
const wrongAttestation = clone(r10);
wrongAttestation.environment.attestation.reportB64 = r12.environment.attestation.reportB64;

// ---- Test trust inputs for the spent-twice pair: CBOR, DER, a P-384 root and leaf, and attestation documents.
const cat = (...parts) => Uint8Array.from(parts.flatMap((p) => [...p]));
const cborHead = (major, n) => {
  const m = major << 5;
  if (n < 24) return Uint8Array.of(m | n);
  if (n < 256) return Uint8Array.of(m | 24, n);
  if (n < 65536) return Uint8Array.of(m | 25, n >> 8, n & 255);
  if (n < 4294967296) return Uint8Array.of(m | 26, (n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);
  const out = new Uint8Array(9); out[0] = m | 27;
  let x = BigInt(n);
  for (let i = 8; i >= 1; i--) { out[i] = Number(x & 255n); x >>= 8n; }
  return out;
};
const cborInt = (n) => (n >= 0 ? cborHead(0, n) : cborHead(1, -1 - n));
const cborBytes = (b) => cat(cborHead(2, b.length), b);
const cborText = (t) => { const b = utf8(t); return cat(cborHead(3, b.length), b); };
const cborArray = (items) => cat(cborHead(4, items.length), ...items);
const cborMap = (entries) => cat(cborHead(5, entries.length), ...entries.flat());
const derLen = (n) => { if (n < 128) return Uint8Array.of(n); const b = []; for (let x = n; x > 0; x = Math.floor(x / 256)) b.unshift(x & 255); return Uint8Array.of(0x80 | b.length, ...b); };
const der = (tag, content) => cat(Uint8Array.of(tag), derLen(content.length), content);
const derSeq = (...parts) => der(0x30, cat(...parts));
const derInt = (bytes) => { let i = 0; while (i < bytes.length - 1 && bytes[i] === 0) i++; let b = bytes.subarray(i); if (b[0] & 0x80) b = cat(Uint8Array.of(0), b); return der(0x02, b); };
const OID_ECDSA_SHA384 = der(0x06, Uint8Array.of(0x2a, 0x86, 0x48, 0xce, 0x3d, 0x04, 0x03, 0x03));
const OID_EC_PUBLIC_KEY = der(0x06, Uint8Array.of(0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01));
const OID_SECP384R1 = der(0x06, Uint8Array.of(0x2b, 0x81, 0x04, 0x00, 0x22));
const OID_CN = der(0x06, Uint8Array.of(0x55, 0x04, 0x03));
const name = (cn) => derSeq(der(0x31, derSeq(OID_CN, der(0x0c, utf8(cn)))));
const p384Key = (seedText) => { const sk = sha384(utf8(seedText)); return { sk, pk: p384.getPublicKey(sk, false) }; };
const signP384 = (sk, msg) => p384.sign(msg, sk); // SHA-384, RFC 6979, r || s
function cert(serial, subjectCn, subjectPk, issuerCn, issuerSk) {
  const tbs = derSeq(
    der(0xa0, der(0x02, Uint8Array.of(2))),
    der(0x02, Uint8Array.of(serial)),
    derSeq(OID_ECDSA_SHA384),
    name(issuerCn),
    derSeq(der(0x17, utf8("260101000000Z")), der(0x17, utf8("491231235959Z"))),
    name(subjectCn),
    derSeq(derSeq(OID_EC_PUBLIC_KEY, OID_SECP384R1), der(0x03, cat(Uint8Array.of(0), subjectPk))),
  );
  const sig = signP384(issuerSk, tbs);
  return derSeq(tbs, derSeq(OID_ECDSA_SHA384), der(0x03, cat(Uint8Array.of(0), derSeq(derInt(sig.subarray(0, 48)), derInt(sig.subarray(48, 96))))));
}
const TEST = {
  rootSeed: "bitgraph-tot-v1 TEST root key (NOT AWS, NOT A BITGRAPH KEY)",
  leafSeed: "bitgraph-tot-v1 TEST leaf key (NOT AWS, NOT A BITGRAPH KEY)",
  measurementSeed: "bitgraph-tot-v1 TEST measurement (NOT A BITGRAPH IMAGE)",
  ed25519Seed: "bitgraph-tot-v1 vector key (TEST ONLY, NOT A BITGRAPH KEY)",
  documentTimestampMs: Date.UTC(2026, 11, 2),
};
const rootKey = p384Key(TEST.rootSeed), leaf = p384Key(TEST.leafSeed);
const rootDer = cert(1, "bitgraph-tot-v1 TEST root", rootKey.pk, "bitgraph-tot-v1 TEST root", rootKey.sk);
const leafDer = cert(2, "bitgraph-tot-v1 TEST leaf", leaf.pk, "bitgraph-tot-v1 TEST root", rootKey.sk);
const TEST_PCR0 = sha384(utf8(TEST.measurementSeed));
const TEST_MEASUREMENT = Buffer.from(TEST_PCR0).toString("hex");
function attestation(userData) {
  const payload = cborMap([
    [cborText("module_id"), cborText("bitgraph-tot-v1-test-enclave")],
    [cborText("digest"), cborText("SHA384")],
    [cborText("timestamp"), cborInt(TEST.documentTimestampMs)],
    [cborText("pcrs"), cborMap([[cborInt(0), cborBytes(TEST_PCR0)], [cborInt(1), cborBytes(new Uint8Array(48))]])],
    [cborText("certificate"), cborBytes(leafDer)],
    [cborText("cabundle"), cborArray([cborBytes(rootDer)])],
    [cborText("user_data"), cborBytes(userData)],
  ]);
  const protectedHeader = cborMap([[cborInt(1), cborInt(-35)]]);
  const sigStructure = cborArray([cborText("Signature1"), cborBytes(protectedHeader), cborBytes(new Uint8Array(0)), cborBytes(payload)]);
  return b64(cborArray([cborBytes(protectedHeader), cborMap([]), cborBytes(payload), cborBytes(signP384(leaf.sk, sigStructure))]));
}

// ---- The spent-twice pair: one TOT, spent on two different digests, each receipt attested under the test inputs.
const priv = sha256(utf8(TEST.ed25519Seed));
const publicKeyB64 = b64(await ed.getPublicKeyAsync(priv));
const totBody = {
  version: "bitgraph/slot/1",
  nonceB64: b64(sha256(utf8("bitgraph-tot-v1 vector random value"))),
  counter: "40",
  epochId: b64(sha256(utf8("bitgraph-tot-v1 vector epoch"))),
  publicKeyB64,
  chainId: "bitgraph:main",
};
const tot = { ...totBody, signatureB64: b64(await ed.signAsync(v.canonicalize(totBody), priv)) };
const totHash = b64(v.computeSlotRecordHash(tot));
async function spend(text) {
  const artifact = { hashAlg: "sha256", digestB64: b64(sha256(utf8(text))) };
  const commit = { nonceB64: tot.nonceB64, counter: "41", slotCounter: tot.counter, slotHashB64: totHash, epochId: tot.epochId, atomic: true, chainId: "bitgraph:main" };
  const body = { version: "bitgraph/1", artifact, commit, publicKeyB64, enforcement: "measured-tee", measurement: TEST_MEASUREMENT, attestationFormat: "aws-nitro" };
  const receipt = {
    version: "bitgraph/1",
    artifact,
    commit,
    signer: { publicKeyB64, signatureB64: b64(await ed.signAsync(v.canonicalize(body), priv)) },
    environment: { enforcement: "measured-tee", measurement: TEST_MEASUREMENT, attestation: { format: "aws-nitro", reportB64: "" } },
    slotAllocation: tot,
  };
  receipt.environment.attestation.reportB64 = attestation(Buffer.from(v.computeSignedBodyHash(receipt), "base64"));
  return { receipt, file: utf8(text) };
}
const spentA = await spend("first thing the token was spent on");
const spentB = await spend("second thing the token was spent on");
const testInputs = { rootDer, measurements: [TEST_MEASUREMENT] };

// ---- Expected results, computed by the reference check, so the file cannot drift from it.
const one = async (receipt, file, inputs) => {
  const r = await verifyTotReceipt({ receipt, ...(file ? { file } : {}), ...(inputs ?? {}) });
  return { verdict: r.verdict, ...(r.reason ? { reason: r.reason } : {}), ...(r.attestedAt ? { attestedAt: r.attestedAt } : {}) };
};
const pair = await checkSpentOnce([spentA.receipt, spentB.receipt]);

const vectors = {
  format: TOT_FORMAT,
  spec: "spec/BITGRAPH-TOT-1.md",
  inputs: {
    awsNitroRootSha256: "641a0321a3e244efe456463195d606317ed7cdcc3c1756e09893f3c68f79bb5b",
    acceptedMeasurements: TOT_V1_MEASUREMENTS,
  },
  note: "Expected verdicts come from the reference check (packages/audit/src/tot.ts). A reason names the first check that refused, in this implementation's order; another checker may name a different one of the failing checks, but its verdict must be the same.",
  receipts: [
    {
      name: "valid",
      description: "A real receipt, as the site serves it, with the file it binds.",
      receipt: r10,
      fileB64: b64(file10),
      expected: await one(r10, file10),
      alsoWithoutFile: (await one(r10)).verdict,
      refusedBy: [],
    },
    {
      name: "altered-digest",
      description: "The valid receipt with artifact.digestB64 replaced by the SHA-256 of a different real file (record-v2.xml).",
      receipt: alteredDigest,
      expected: await one(alteredDigest),
      refusedBy: ["R6 receipt signature", "R8 attestation binding"],
    },
    {
      name: "wrong-attestation",
      description: "The valid receipt with environment.attestation.reportB64 swapped for the genuine attestation of another real receipt in the same epoch (count 12).",
      receipt: wrongAttestation,
      expected: await one(wrongAttestation),
      refusedBy: ["R8 attestation binding"],
    },
  ],
  sets: [
    {
      name: "spent-twice",
      description: "Two receipts that carry one TOT (count 40) and spend it on two different digests at count 41. Each is made under the test trust inputs below and, checked on its own with those inputs passed in, is accepted (R1 to R10, its file compared). Only the set rule refuses them. They are not BitGraphs: with the real inputs (the AWS root and the published measurements) each is refused.",
      testTrustInputs: {
        note: "For these vectors only. A checker MUST NOT accept these by default; they are passed in explicitly when checking this set.",
        rootDerB64: b64(rootDer),
        rootSha256: Buffer.from(sha256(rootDer)).toString("hex"),
        rootKeySeed: `SHA-384 of the UTF-8 text "${TEST.rootSeed}", as a P-384 secret key`,
        leafKeySeed: `SHA-384 of the UTF-8 text "${TEST.leafSeed}", as a P-384 secret key`,
        acceptedMeasurements: [TEST_MEASUREMENT],
        measurementSeed: `SHA-384 of the UTF-8 text "${TEST.measurementSeed}"`,
        receiptKeySeed: `SHA-256 of the UTF-8 text "${TEST.ed25519Seed}", as an Ed25519 secret key`,
        receiptPublicKeyB64: publicKeyB64,
        documentTimestampMs: TEST.documentTimestampMs,
      },
      receipts: [spentA.receipt, spentB.receipt],
      filesB64: [b64(spentA.file), b64(spentB.file)],
      expectedEachWithTestInputs: [await one(spentA.receipt, spentA.file, testInputs), await one(spentB.receipt, spentB.file, testInputs)],
      expectedEachWithRealInputs: [(await one(spentA.receipt, spentA.file)).verdict, (await one(spentB.receipt, spentB.file)).verdict],
      expected: { verdict: pair.verdict, reason: pair.reason, spentTwice: pair.spentTwice },
    },
  ],
};

writeFileSync(new URL("spec/vectors/bitgraph-tot-v1.json", root), JSON.stringify(vectors, null, 1) + "\n");
console.log("wrote spec/vectors/bitgraph-tot-v1.json");
for (const x of vectors.receipts) console.log(x.name, x.expected.verdict, x.expected.reason ?? x.expected.attestedAt);
const st = vectors.sets[0];
console.log("spent-twice", st.expected.verdict, st.expected.reason, "each with test inputs:", st.expectedEachWithTestInputs.map((x) => x.verdict + (x.reason ? ` (${x.reason})` : "")).join(", "), "| each with real inputs:", st.expectedEachWithRealInputs.join(","));
