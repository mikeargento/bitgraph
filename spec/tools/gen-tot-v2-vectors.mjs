// Generate the bitgraph-tot-v2 test vectors: spec/vectors/bitgraph-tot-v2.json.
//
//   node spec/tools/gen-tot-v2-vectors.mjs     (from the repository root, after building packages/verify and packages/audit)
//
// bitgraph-tot-v2 is bitgraph-tot-v1 with one addition: a TOT may carry a public floor (record version
// bitgraph/slot/2). These vectors cover that addition. Every receipt here is made under published TEST trust inputs
// (seeds below): a test Ed25519 key, a test P-384 root and leaf certificate, a test measurement and a test attestation
// document. They are not AWS's or BitGraph's, they are not BitGraphs, and a checker accepts them only when the test
// inputs are passed in. No BitGraph was made for them.
//
// The floors name real blocks of Base (eip155:8453). What the chain says about each is recorded in the file, as a
// node returned it, so the floor step can be run with no network: a header that rebuilds to its own hash, or null for
// a number the chain has no block at.
// Everything is deterministic (Ed25519 and RFC 6979 ECDSA), so the output is byte-identical on every run.

import { writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import * as ed from "@noble/ed25519";
import { p384 } from "@noble/curves/nist.js";
import { sha512 } from "@noble/hashes/sha512";
import * as v from "../../packages/verify/dist/index.js";
import { verifyTotReceipt, checkTotFloor, checkSpentOnce, TOT_FORMAT_V2, TOT_V2_MEASUREMENTS } from "../../packages/audit/dist/index.js";

ed.etc.sha512Sync = (...m) => sha512(ed.etc.concatBytes(...m));

const root = new URL("../../", import.meta.url);
const read = (p) => readFileSync(new URL(p, root));
const sha256 = (b) => new Uint8Array(createHash("sha256").update(b).digest());
const sha384 = (b) => new Uint8Array(createHash("sha384").update(b).digest());
const b64 = (b) => Buffer.from(b).toString("base64");
const utf8 = (s) => new TextEncoder().encode(s);
const clone = (o) => JSON.parse(JSON.stringify(o));

// ---- Test trust inputs: CBOR, DER, a P-384 root and leaf, and attestation documents.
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
  rootSeed: "bitgraph-tot-v2 TEST root key (NOT AWS, NOT A BITGRAPH KEY)",
  leafSeed: "bitgraph-tot-v2 TEST leaf key (NOT AWS, NOT A BITGRAPH KEY)",
  measurementSeed: "bitgraph-tot-v2 TEST measurement (NOT A BITGRAPH IMAGE)",
  ed25519Seed: "bitgraph-tot-v2 vector key (TEST ONLY, NOT A BITGRAPH KEY)",
};
const rootKey = p384Key(TEST.rootSeed), leaf = p384Key(TEST.leafSeed);
const rootDer = cert(1, "bitgraph-tot-v2 TEST root", rootKey.pk, "bitgraph-tot-v2 TEST root", rootKey.sk);
const leafDer = cert(2, "bitgraph-tot-v2 TEST leaf", leaf.pk, "bitgraph-tot-v2 TEST root", rootKey.sk);
const TEST_PCR0 = sha384(utf8(TEST.measurementSeed));
const TEST_MEASUREMENT = Buffer.from(TEST_PCR0).toString("hex");
function attestation(userData, timestampMs) {
  const payload = cborMap([
    [cborText("module_id"), cborText("bitgraph-tot-v2-test-enclave")],
    [cborText("digest"), cborText("SHA384")],
    [cborText("timestamp"), cborInt(timestampMs)],
    [cborText("pcrs"), cborMap([[cborInt(0), cborBytes(TEST_PCR0)], [cborInt(1), cborBytes(new Uint8Array(48))]])],
    [cborText("certificate"), cborBytes(leafDer)],
    [cborText("cabundle"), cborArray([cborBytes(rootDer)])],
    [cborText("user_data"), cborBytes(userData)],
  ]);
  const protectedHeader = cborMap([[cborInt(1), cborInt(-35)]]);
  const sigStructure = cborArray([cborText("Signature1"), cborBytes(protectedHeader), cborBytes(new Uint8Array(0)), cborBytes(payload)]);
  return b64(cborArray([cborBytes(protectedHeader), cborMap([]), cborBytes(payload), cborBytes(signP384(leaf.sk, sigStructure))]));
}


// ---- The chain's word, recorded. Base block 66088566 as https://mainnet.base.org returned its header on 2026-12-04.
const BLOCK = {
 "hash": "0xbd6130b95b52264e50e2fb1e74f0168c89191c202ae0ce15a62414c15e4d01d6",
 "parentHash": "0xac9581aa1851c9f1368cea45ec5451a15fd3348287cdf39f383bfaf9a756167d",
 "sha3Uncles": "0x1dcc4de8dec75d7aab85b567b6ccd41ad312451b948a7413f0a142fd40d49347",
 "miner": "0x4200000000000000000000000000000000000011",
 "stateRoot": "0x55846798a21048527efd37d499ec491057e5a7d047e45c9ff6f5deff31c8abc3",
 "transactionsRoot": "0x420b8c61001dd68559adec79ae5df4f76be3d1100bbd25225782d19f550249b2",
 "receiptsRoot": "0x380c536b34ed35c580ebcc4c3266bb2755ee1ac5e4c6f5cfcec5dfe36901d7fb",
 "logsBloom": "0x800204a80a02110800841000020800200568000c63041100420780090900340130400c000f09c048c106821020029087a040050c10003100021884020034242040000300040e810a1000041a010d808601101805308c108030500113a0041010049200002282000006254002820028000c0044284806a0008000021a000801401001000108040100808002035a000500212281c100208806544da000010002800202000090008080061000cc0011c000701c240200032408021210a0410041a30c2460060080107101100a20212940080284902010185910440200010a007024801098404704000a66040041c2400201000220180041804080220802620a0109",
 "difficulty": "0x0",
 "number": "0x3f06e76",
 "gasLimit": "0x2625a00",
 "gasUsed": "0x47aef9",
 "timestamp": "0x6b130318",
 "timestampMs": "0x1a2424418e0",
 "extraData": "0x01000003e80000000500000000004c4b40",
 "mixHash": "0xb782c05be76a203d41b7e3a6e6769f6e14d8395a823d75380b07a83f4bdcf059",
 "nonce": "0x0000000000000000",
 "baseFeePerGas": "0x93e206",
 "withdrawalsRoot": "0x0628322cfb77711bb4d904ceaf62715a09971a80b87cc560436c0e729abb1b3c",
 "blobGasUsed": "0x954d0",
 "excessBlobGas": "0x0",
 "parentBeaconBlockRoot": "0x2d530eab54966f8bcbd0a2f37d5f30fee307bc2942ecd8c09c8fe55e0f797aee",
 "requestsHash": "0xe3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
};
const BLOCK_NUMBER = String(BigInt(BLOCK.number));
const BLOCK_TIME_MS = Number(BigInt(BLOCK.timestampMs));
const hashB64 = (hex) => Buffer.from(hex.slice(2), "hex").toString("base64");
// A number Base has no block at: far past its newest block when these vectors were made.
const NO_SUCH_BLOCK = "9999999999";
const chain = { "eip155:8453": { [BLOCK_NUMBER]: BLOCK, [NO_SUCH_BLOCK]: null } };

const FLOOR = { network: "eip155:8453", number: BLOCK_NUMBER, hashB64: hashB64(BLOCK.hash) };

// ---- Receipts, as the v14 enclave makes them, under the test inputs.
const priv = sha256(utf8(TEST.ed25519Seed));
const publicKeyB64 = b64(await ed.getPublicKeyAsync(priv));
const EPOCH = b64(sha256(utf8("bitgraph-tot-v2 vector epoch")));
/**
 * One receipt: a TOT at count `n` (with `floor` when given, signed over `signedFloor` when the vector lies about it),
 * spent at n+1 on the SHA-256 of `text`, attested at `attestedAtMs`.
 */
async function make({ n, text, floor, attestedAtMs, mutateTot }) {
  const totBody = {
    version: floor ? "bitgraph/slot/2" : "bitgraph/slot/1",
    nonceB64: b64(sha256(utf8(`bitgraph-tot-v2 vector random value ${n}`))),
    counter: String(n),
    epochId: EPOCH,
    publicKeyB64,
    chainId: "bitgraph:main",
    ...(floor ? { floor } : {}),
  };
  const canonical = v.canonicalize(totBody);
  let tot = { ...totBody, signatureB64: b64(await ed.signAsync(canonical, priv)) };
  const artifact = { hashAlg: "sha256", digestB64: b64(sha256(utf8(text))) };
  const commit = { nonceB64: tot.nonceB64, counter: String(n + 1), slotCounter: tot.counter, slotHashB64: b64(sha256(canonical)), epochId: EPOCH, atomic: true, chainId: "bitgraph:main" };
  const signedBody = { version: "bitgraph/1", artifact, commit, publicKeyB64, enforcement: "measured-tee", measurement: TEST_MEASUREMENT, attestationFormat: "aws-nitro" };
  if (mutateTot) tot = mutateTot(tot);
  const receipt = {
    version: "bitgraph/1",
    artifact,
    commit,
    signer: { publicKeyB64, signatureB64: b64(await ed.signAsync(v.canonicalize(signedBody), priv)) },
    environment: { enforcement: "measured-tee", measurement: TEST_MEASUREMENT, attestation: { format: "aws-nitro", reportB64: "" } },
    slotAllocation: tot,
  };
  receipt.environment.attestation.reportB64 = attestation(sha256(v.canonicalize(signedBody)), attestedAtMs);
  return { receipt, file: utf8(text) };
}

const FRESH = BLOCK_TIME_MS + 412;        // attested 412 ms after the floor block's time
const withFloor = await make({ n: 50, text: "made with a floor", floor: FLOOR, attestedAtMs: FRESH });
const withoutFloor = await make({ n: 52, text: "made without a floor", attestedAtMs: FRESH });
const tampered = await make({ n: 54, text: "its floor was changed after signing", floor: FLOOR, attestedAtMs: FRESH, mutateTot: (t) => ({ ...t, floor: { ...t.floor, number: String(BigInt(t.floor.number) + 1n) } }) });
// Signed by the test key over exactly this body: the signature holds, the form does not.
const malformed = await make({ n: 56, text: "its floor holds a field it must not", floor: { ...FLOOR, digestB64: b64(sha256(utf8("its floor holds a field it must not"))) }, attestedAtMs: FRESH });
const unsignedFloor = await make({ n: 58, text: "a floor added to a slot/1 TOT", attestedAtMs: FRESH, mutateTot: (t) => ({ ...t, floor: FLOOR }) });
const extraField = await make({ n: 60, text: "a slot/2 TOT with a field beside its own", floor: FLOOR, attestedAtMs: FRESH, mutateTot: (t) => ({ ...t, note: "unsigned" }) });
const stale = await make({ n: 62, text: "its floor is a real block, ninety seconds old", floor: FLOOR, attestedAtMs: BLOCK_TIME_MS + 90_000 });
const ahead = await make({ n: 64, text: "attested before its floor block's own time", floor: FLOOR, attestedAtMs: BLOCK_TIME_MS - 300 });
const otherHash = await make({ n: 66, text: "its floor names a hash the chain does not hold", floor: { ...FLOOR, hashB64: b64(sha256(utf8("not a block of Base"))) }, attestedAtMs: FRESH });
const noSuchBlock = await make({ n: 68, text: "its floor names a block the chain has not made", floor: { network: "eip155:8453", number: NO_SUCH_BLOCK, hashB64: b64(sha256(utf8("a block that does not exist"))) }, attestedAtMs: FRESH });

const testInputs = { rootDer, measurements: [TEST_MEASUREMENT] };
const MAX_FLOOR_GAP_MS = 2000;

// ---- Expected results, computed by the reference check, so the file cannot drift from it.
const one = async (receipt, file, inputs) => {
  const r = await verifyTotReceipt({ receipt, ...(file ? { file } : {}), ...(inputs ?? {}) });
  return { verdict: r.verdict, ...(r.reason ? { reason: r.reason } : {}), ...(r.attestedAt ? { attestedAt: r.attestedAt } : {}), ...(r.floor ? { floor: r.floor } : {}) };
};
/** The floor step with the recorded chain: only on an accepted receipt, and it never changes the verdict. */
const floorStep = async (receipt, expected) => {
  if (expected.verdict !== "ACCEPT") return undefined;
  const f = receipt.slotAllocation.floor;
  const block = f && chain[f.network] && Object.hasOwn(chain[f.network], f.number) ? chain[f.network][f.number] : undefined;
  const c = await checkTotFloor({ receipt, attestedAt: expected.attestedAt, maxFloorGapMs: MAX_FLOOR_GAP_MS, ...(block !== undefined ? { block } : { block: null }) });
  // `source` says the block was supplied, which is how every vector's floor step runs; it is not part of the
  // released file, so regenerating reproduces it byte for byte.
  const { floor: _f, hashHex: _h, networkName: _n, blockUrl: _u, source: _s, ...rest } = c;
  return rest;
};
const entry = async (name, description, made, refusedBy) => {
  const expected = await one(made.receipt, made.file, testInputs);
  const floor = await floorStep(made.receipt, expected);
  return {
    name, description,
    receipt: made.receipt,
    fileB64: b64(made.file),
    expected,
    ...(floor ? { expectedFloor: floor } : {}),
    expectedWithRealInputs: (await one(made.receipt, made.file)).verdict,
    refusedBy,
  };
};

const vectors = {
  format: TOT_FORMAT_V2,
  spec: "spec/BITGRAPH-TOT-2.md",
  inputs: {
    awsNitroRootSha256: "641a0321a3e244efe456463195d606317ed7cdcc3c1756e09893f3c68f79bb5b",
    acceptedMeasurements: TOT_V2_MEASUREMENTS,
  },
  note: "Every receipt here is made under the test trust inputs below and is checked with them passed in; with the real inputs (the AWS root and the published measurements) each is refused, which expectedWithRealInputs records. Expected verdicts come from the reference check (packages/audit/src/tot.ts). expectedFloor is the optional floor step, run against the recorded chain answers in `chain` with maxFloorGapMs " + MAX_FLOOR_GAP_MS + "; it is present only for accepted receipts and never changes a verdict.",
  testTrustInputs: {
    note: "For these vectors only. A checker MUST NOT accept these by default; they are passed in explicitly.",
    rootDerB64: b64(rootDer),
    rootSha256: Buffer.from(sha256(rootDer)).toString("hex"),
    rootKeySeed: `SHA-384 of the UTF-8 text "${TEST.rootSeed}", as a P-384 secret key`,
    leafKeySeed: `SHA-384 of the UTF-8 text "${TEST.leafSeed}", as a P-384 secret key`,
    acceptedMeasurements: [TEST_MEASUREMENT],
    measurementSeed: `SHA-384 of the UTF-8 text "${TEST.measurementSeed}"`,
    receiptKeySeed: `SHA-256 of the UTF-8 text "${TEST.ed25519Seed}", as an Ed25519 secret key`,
    receiptPublicKeyB64: publicKeyB64,
  },
  chain: {
    note: "What Base (eip155:8453) says about each block number the floors name, as a node returns it from eth_getBlockByNumber (header fields only), or null where the chain has no block of that number. Recorded so the floor step can be run with no network; a checker with a network gets the same answers from the chain.",
    ...chain,
  },
  maxFloorGapMs: MAX_FLOOR_GAP_MS,
  receipts: [
    await entry("with-floor", "A bitgraph/slot/2 TOT whose floor is a real Base block, attested 412 ms after that block's time.", withFloor, []),
    await entry("without-floor", "A bitgraph/slot/1 TOT, as the v14 enclave makes one when it holds no fresh block: v1's TOT, unchanged.", withoutFloor, []),
    await entry("tampered-floor", "The floor's number raised by one after signing.", tampered, ["R3 TOT signature", "R4 TOT bound to the spend"]),
    await entry("malformed-floor", "A floor holding a fourth field, signed over exactly that: the signature holds and the form does not.", malformed, ["R1 form"]),
    await entry("floor-on-slot-1", "A floor added to a bitgraph/slot/1 TOT. It is not under the signature, so it is refused, never read.", unsignedFloor, ["R1 form"]),
    await entry("extra-field", "A bitgraph/slot/2 TOT with an unsigned field beside its own.", extraField, ["R1 form"]),
    await entry("stale-floor", "A real block as the floor, attested ninety seconds after that block's time: accepted, its floor confirmed and flagged stale.", stale, []),
    await entry("clock-ahead", "Attested 300 ms before its floor block's own time: two clocks. Accepted, confirmed, a negative gap, not stale.", ahead, []),
    await entry("unknown-hash", "A floor naming a hash the chain does not hold at that number: accepted, the floor not confirmed.", otherHash, []),
    await entry("unknown-block", "A floor naming a block number the chain has no block at: accepted, the floor not confirmed.", noSuchBlock, []),
  ],
};

// The set rule covers both TOT versions: nothing here spends a TOT twice.
const set = await checkSpentOnce(vectors.receipts.map((r) => r.receipt));
vectors.setExpected = { verdict: set.verdict, counted: set.counted.map((i) => vectors.receipts[i].name) };

writeFileSync(new URL("spec/vectors/bitgraph-tot-v2.json", root), JSON.stringify(vectors, null, 1) + "\n");
console.log("wrote spec/vectors/bitgraph-tot-v2.json");
for (const x of vectors.receipts) console.log(x.name.padEnd(16), x.expected.verdict, x.expected.reason ?? "", x.expectedFloor ? JSON.stringify(x.expectedFloor) : "", "| real inputs:", x.expectedWithRealInputs);
console.log("set:", JSON.stringify(vectors.setExpected));
