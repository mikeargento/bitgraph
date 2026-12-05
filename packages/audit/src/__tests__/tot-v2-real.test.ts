// Copyright (c) 2024-2026 Argento Computing Inc.

/**
 * A real bitgraph-tot-v2 receipt (spec/vectors/bitgraph-tot-v2-real/), checked with the real inputs: the first
 * receipt of enclave image v14, which binds spec/BITGRAPH-TOT-2.md. The released version 2 vectors are made under
 * test inputs with definite-length attestation documents; this one carries what AWS's hardware writes.
 *
 * Also here: what the check says of fields that sit in a TOT beside the signed ones.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { verifyTotReceipt, checkTotFloor, checkSpentOnce, ingestEntries, auditIngest } from "@mikeargento/bitgraph-audit";
import { verifyAttested, verifyCarrier, buildBitGraphedFileV5, type BitGraphProof } from "@mikeargento/bitgraph-verify";

const at = (p: string) => new URL(`../../../../${p}`, import.meta.url);
const RECEIPT = JSON.parse(readFileSync(at("spec/vectors/bitgraph-tot-v2-real/receipt.json"), "utf8"));
const BLOCK = JSON.parse(readFileSync(at("spec/vectors/bitgraph-tot-v2-real/base-block-66095720.json"), "utf8"));
const SPEC = new Uint8Array(readFileSync(at("spec/BITGRAPH-TOT-2.md")));
const V2 = JSON.parse(readFileSync(at("spec/vectors/bitgraph-tot-v2.json"), "utf8"));
const V1 = JSON.parse(readFileSync(at("spec/vectors/bitgraph-tot-v1.json"), "utf8"));
const testInputs = { rootDer: new Uint8Array(Buffer.from(V2.testTrustInputs.rootDerB64, "base64")), measurements: V2.testTrustInputs.acceptedMeasurements as string[] };

/** The first byte of a COSE_Sign1 document's payload: [protected, unprotected, payload, signature]. */
function payloadFirstByte(reportB64: string): number {
  const d = Buffer.from(reportB64, "base64");
  let i = d[0] === 0xd2 ? 1 : 0; // an optional tag 18
  assert.equal(d[i], 0x84, "an array of four");
  i += 1;
  const skipBstr = (): void => {
    const b = d[i]!;
    assert.equal(b >> 5, 2, "a byte string");
    const n = b & 0x1f;
    if (n < 24) i += 1 + n;
    else if (n === 24) i += 2 + d[i + 1]!;
    else if (n === 25) i += 3 + d.readUInt16BE(i + 1);
    else throw new Error("unexpected length");
  };
  skipBstr(); // protected
  assert.equal(d[i], 0xa0, "an empty unprotected map");
  i += 1;
  const b = d[i]!;
  assert.equal(b >> 5, 2, "the payload is a byte string");
  const n = b & 0x1f;
  return d[i + (n < 24 ? 1 : n === 24 ? 2 : 3)]!;
}

test("the real v14 receipt is accepted with the real inputs, with its file and without", async () => {
  const withFile = await verifyTotReceipt({ receipt: RECEIPT, file: SPEC });
  assert.equal(withFile.verdict, "ACCEPT", withFile.reason);
  assert.equal(withFile.file, "compared");
  assert.equal(withFile.attestedAt, "2026-12-04T18:38:39.740Z");
  assert.deepEqual(withFile.floor, { network: "eip155:8453", number: "66095720", hashB64: "G9xjlrSMxrcJ6qaehB3xwqagBThiViOlXCUo+Q+Lg/k=" });
  assert.equal(withFile.unsignedTotFields, undefined);
  assert.equal((await verifyTotReceipt({ receipt: RECEIPT })).verdict, "ACCEPT");
  // Another file is not the one it binds, and the test inputs do not accept it.
  assert.equal((await verifyTotReceipt({ receipt: RECEIPT, file: new Uint8Array([1, 2, 3]) })).verdict, "REJECT");
  assert.equal((await verifyTotReceipt({ receipt: RECEIPT, ...testInputs })).verdict, "REJECT");
});

test("a real attestation document is a CBOR map of indefinite length; the test documents are not", () => {
  assert.equal(payloadFirstByte(RECEIPT.environment.attestation.reportB64), 0xbf);
  assert.equal(payloadFirstByte(V1.receipts.find((r: { name: string }) => r.name === "valid").receipt.environment.attestation.reportB64), 0xbf);
  for (const v of V2.receipts) assert.notEqual(payloadFirstByte(v.receipt.environment.attestation.reportB64), 0xbf, v.name);
});

test("its floor against the block Base returned: confirmed for a supplied block, 140 ms before the attestation", async () => {
  const c = await checkTotFloor({ receipt: RECEIPT, attestedAt: "2026-12-04T18:38:39.740Z", maxFloorGapMs: 2000, block: BLOCK });
  assert.equal(c.status, "confirmed");
  assert.equal(c.source, "supplied", "the block came from a file here, not from the chain");
  assert.equal(c.timeBoundByHash, true);
  assert.equal(c.blockTimeMs, 1796409519600);
  assert.equal(c.gapMs, 140);
  assert.equal(c.stale, false);
});

test("a field beside a slot/1 TOT's signed ones is not refused, and is named as unsigned", async () => {
  const v = V2.receipts.find((r: { name: string }) => r.name === "without-floor");
  assert.equal(v.receipt.slotAllocation.version, "bitgraph/slot/1");
  const plain = await verifyTotReceipt({ receipt: v.receipt, ...testInputs });
  assert.equal(plain.verdict, "ACCEPT");
  assert.equal(plain.unsignedTotFields, undefined);
  const noted = { ...v.receipt, slotAllocation: { ...v.receipt.slotAllocation, note: "made after block 1", zeta: "x" } };
  const r = await verifyTotReceipt({ receipt: noted, ...testInputs });
  assert.equal(r.verdict, "ACCEPT", "version 1 of the format does not refuse it");
  assert.deepEqual(r.unsignedTotFields, ["note", "zeta"]);
  assert.equal(r.floor, undefined, "nothing unsigned is read as a floor");
  // The same field beside a slot/2 TOT is refused outright.
  const w = V2.receipts.find((x: { name: string }) => x.name === "with-floor");
  const refused = await verifyTotReceipt({ receipt: { ...w.receipt, slotAllocation: { ...w.receipt.slotAllocation, note: "x" } }, ...testInputs });
  assert.equal(refused.verdict, "REJECT");
  assert.match(String(refused.reason), /^R1 form: /);
  // No real receipt of version 1 carries one.
  for (const x of V1.receipts) {
    const got = await verifyTotReceipt({ receipt: x.receipt });
    if (got.verdict === "ACCEPT") assert.equal(got.unsignedTotFields, undefined, x.name);
  }
});

test("one rule for a slot/2 TOT's fields: the format's check, the main check and the carrier's all refuse an extra one", async () => {
  const extra = { ...RECEIPT, slotAllocation: { ...RECEIPT.slotAllocation, note: "x" } };
  const format = await verifyTotReceipt({ receipt: extra, file: SPEC });
  assert.equal(format.verdict, "REJECT");
  assert.equal(format.reason, "R1 form: a bitgraph/slot/2 slotAllocation must hold exactly its listed fields");
  assert.equal((await verifyAttested({ proof: extra as unknown as BitGraphProof, bytes: SPEC })).valid, false);
  assert.equal((await verifyCarrier(buildBitGraphedFileV5(SPEC, extra, null))).verdict, "FALSE");
  // The receipt as made passes all three.
  assert.equal((await verifyAttested({ proof: RECEIPT as BitGraphProof, bytes: SPEC })).valid, true);
  assert.equal((await verifyCarrier(buildBitGraphedFileV5(SPEC, RECEIPT, null))).verdict, "TRUE");
});

test("an audit run over loose receipts reports a TOT consumed twice, under its own codes", async () => {
  const set = V1.sets.find((s: { name: string }) => s.name === "spent-twice");
  assert.equal((await checkSpentOnce(set.receipts)).reason, "DUPLICATE_TOT");
  const enc = new TextEncoder();
  const entries = set.receipts.map((r: unknown, i: number) => ({ path: `receipt-${i}.json`, open: () => enc.encode(JSON.stringify(r)) }));
  const twice = await auditIngest(await ingestEntries(entries), { startedAt: "" });
  const codes = twice.anomalies.anomalies.map((a) => a.code);
  assert.ok(codes.includes("slot-collision"), codes.join(","));
  assert.ok(codes.includes("counter-collision"), codes.join(","));
  // One of them alone is clean.
  const once = await auditIngest(await ingestEntries([entries[0]]), { startedAt: "" });
  assert.deepEqual(once.anomalies.anomalies.map((a) => a.code), []);
});
