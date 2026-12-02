// Copyright (c) 2024-2026 Argento Computing Inc.

/**
 * The bitgraph-tot-v1 vectors (spec/vectors/bitgraph-tot-v1.json), checked against the reference check, and each
 * refused vector checked to fail for the reason the spec gives.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { verifyProofIntegrity, createVerificationContext, computeSignedBodyHash, type BitGraphProof } from "@mikeargento/bitgraph-verify";
import { verifyTotReceipt, checkSpentOnce, totFormProblem, TOT_FORMAT, TOT_V1_MEASUREMENTS } from "@mikeargento/bitgraph-audit";

const V = JSON.parse(readFileSync(new URL("../../../../spec/vectors/bitgraph-tot-v1.json", import.meta.url), "utf8"));
const byName = (n: string) => V.receipts.find((r: { name: string }) => r.name === n);

test("the file names this format and its inputs", () => {
  assert.equal(V.format, TOT_FORMAT);
  assert.deepEqual(V.inputs.acceptedMeasurements, [...TOT_V1_MEASUREMENTS]);
});

test("every single-receipt vector gets its expected verdict", async () => {
  for (const v of V.receipts) {
    const file = v.fileB64 ? new Uint8Array(Buffer.from(v.fileB64, "base64")) : undefined;
    const r = await verifyTotReceipt({ receipt: v.receipt, ...(file ? { file } : {}) });
    assert.equal(r.verdict, v.expected.verdict, v.name);
    if (v.expected.reason) assert.equal(r.reason, v.expected.reason, v.name);
  }
});

test("valid: the file is the one bound, and the receipt also passes without it", async () => {
  const v = byName("valid");
  const file = Buffer.from(v.fileB64, "base64");
  assert.equal(createHash("sha256").update(file).digest("base64"), v.receipt.artifact.digestB64);
  const withFile = await verifyTotReceipt({ receipt: v.receipt, file: new Uint8Array(file) });
  assert.equal(withFile.file, "compared");
  assert.equal(withFile.attestedAt, v.expected.attestedAt);
  const without = await verifyTotReceipt({ receipt: v.receipt });
  assert.equal(without.verdict, "ACCEPT");
  assert.equal(without.file, "not-compared");
  // The wrong file is refused (R10).
  const wrong = await verifyTotReceipt({ receipt: v.receipt, file: new Uint8Array(Buffer.from("not the file")) });
  assert.equal(wrong.verdict, "REJECT");
});

test("altered-digest fails the receipt signature (R6) as well as the attestation binding (R8)", async () => {
  const v = byName("altered-digest");
  const sig = await verifyProofIntegrity({ proof: v.receipt as BitGraphProof, context: createVerificationContext() });
  assert.equal(sig.valid, false);
  assert.match(sig.reason ?? "", /signature/);
});

test("wrong-attestation keeps a valid signature: only the binding (R8) refuses it", async () => {
  const v = byName("wrong-attestation");
  const sig = await verifyProofIntegrity({ proof: v.receipt as BitGraphProof, context: createVerificationContext() });
  assert.equal(sig.valid, true);
  assert.equal(computeSignedBodyHash(v.receipt), computeSignedBodyHash(byName("valid").receipt));
});

const spentTwice = () => V.sets.find((x: { name: string }) => x.name === "spent-twice");
const testInputs = () => {
  const t = spentTwice().testTrustInputs;
  return { rootDer: new Uint8Array(Buffer.from(t.rootDerB64, "base64")), measurements: t.acceptedMeasurements as string[] };
};

test("spent-twice: under the test inputs, each receipt is accepted on its own (R1 to R10, file compared)", async () => {
  const s = spentTwice();
  for (const [i, r] of s.receipts.entries()) {
    const file = new Uint8Array(Buffer.from(s.filesB64[i], "base64"));
    const one = await verifyTotReceipt({ receipt: r, file, ...testInputs() });
    assert.equal(one.verdict, "ACCEPT", one.reason);
    assert.equal(one.file, "compared");
    assert.deepEqual({ verdict: one.verdict, attestedAt: one.attestedAt }, s.expectedEachWithTestInputs[i]);
  }
});

test("spent-twice: only the set rule refuses the pair, with DUPLICATE_TOT", async () => {
  const s = spentTwice();
  const set = await checkSpentOnce(s.receipts);
  assert.equal(set.verdict, "REJECT");
  assert.equal(set.reason, "DUPLICATE_TOT");
  assert.equal(s.expected.reason, "DUPLICATE_TOT");
  assert.deepEqual(set.spentTwice, s.expected.spentTwice);
  assert.deepEqual(set.counted, [0, 1]);
  // Each one alone passes the set rule: the refusal comes from the pair.
  assert.equal((await checkSpentOnce([s.receipts[0]])).verdict, "ACCEPT");
  assert.equal((await checkSpentOnce([s.receipts[1]])).verdict, "ACCEPT");
});

test("guardrail: the test trust inputs are never accepted by default", async () => {
  const s = spentTwice();
  const t = s.testTrustInputs;
  assert.ok(!TOT_V1_MEASUREMENTS.includes(t.acceptedMeasurements[0]), "the test measurement is not a default");
  assert.notEqual(t.rootSha256, V.inputs.awsNitroRootSha256, "the test root is not the AWS root");
  for (const [i, r] of s.receipts.entries()) {
    const file = new Uint8Array(Buffer.from(s.filesB64[i], "base64"));
    const real = await verifyTotReceipt({ receipt: r, file });
    assert.equal(real.verdict, "REJECT");
    assert.match(real.reason ?? "", /Trust root/);
    assert.equal(s.expectedEachWithRealInputs[i], "REJECT");
    // The test root alone is not enough: the measurement must also be passed in.
    const rootOnly = await verifyTotReceipt({ receipt: r, file, rootDer: testInputs().rootDer });
    assert.equal(rootOnly.verdict, "REJECT");
    assert.match(rootOnly.reason ?? "", /not an image this verifier accepts/);
  }
});

test("the set check: one receipt twice is one receipt; a real epoch's receipts pass", async () => {
  const valid = byName("valid").receipt;
  assert.equal((await checkSpentOnce([valid, valid])).verdict, "ACCEPT");
  const r12 = JSON.parse(readFileSync(new URL("../../../../spec/vectors/bitgraph-tot-v1-sources/receipt-12.json", import.meta.url), "utf8"));
  assert.equal((await checkSpentOnce([valid, r12])).verdict, "ACCEPT");
  // A receipt whose signature fails is not counted, so it cannot refuse a real one.
  const forged = JSON.parse(JSON.stringify(valid));
  forged.artifact.digestB64 = Buffer.alloc(32, 7).toString("base64");
  const r = await checkSpentOnce([valid, forged]);
  assert.equal(r.verdict, "ACCEPT");
  assert.deepEqual(r.counted, [0]);
});
