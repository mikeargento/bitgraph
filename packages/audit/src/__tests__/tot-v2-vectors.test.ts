// Copyright (c) 2024-2026 Argento Computing Inc.

/**
 * The bitgraph-tot-v2 vectors (spec/vectors/bitgraph-tot-v2.json), checked against the reference check: each
 * receipt's verdict with the test trust inputs passed in, its refusal with the real ones, and the optional floor
 * step run against the chain answers the file records, with no network.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { verifyTotReceipt, checkTotFloor, checkSpentOnce, TOT_FORMAT_V2, TOT_V2_MEASUREMENTS, TOT_V1_MEASUREMENTS, TOT_MEASUREMENTS } from "@mikeargento/bitgraph-audit";

const V = JSON.parse(readFileSync(new URL("../../../../spec/vectors/bitgraph-tot-v2.json", import.meta.url), "utf8"));
const V1 = JSON.parse(readFileSync(new URL("../../../../spec/vectors/bitgraph-tot-v1.json", import.meta.url), "utf8"));
const inputs = { rootDer: new Uint8Array(Buffer.from(V.testTrustInputs.rootDerB64, "base64")), measurements: V.testTrustInputs.acceptedMeasurements as string[] };
const byName = (n: string) => V.receipts.find((r: { name: string }) => r.name === n);
const fileOf = (v: { fileB64: string }) => new Uint8Array(Buffer.from(v.fileB64, "base64"));
/** What the recorded chain says about a floor's block: a header, null for "no such block". */
const recorded = (floor: { network: string; number: string }) => V.chain[floor.network][floor.number];

test("the file names this format and its inputs, and the default accepts both formats' images", () => {
  assert.equal(V.format, TOT_FORMAT_V2);
  assert.deepEqual(V.inputs.acceptedMeasurements, [...TOT_V2_MEASUREMENTS]);
  assert.deepEqual([...TOT_MEASUREMENTS], [...TOT_V1_MEASUREMENTS, ...TOT_V2_MEASUREMENTS]);
});

test("every vector gets its expected verdict with the test inputs, and is refused with the real ones", async () => {
  for (const v of V.receipts) {
    const r = await verifyTotReceipt({ receipt: v.receipt, file: fileOf(v), ...inputs });
    assert.equal(r.verdict, v.expected.verdict, v.name);
    if (v.expected.reason) assert.equal(r.reason, v.expected.reason, v.name);
    if (v.expected.attestedAt) assert.equal(r.attestedAt, v.expected.attestedAt, v.name);
    assert.deepEqual(r.floor, v.expected.floor, `${v.name}: the signed floor, when accepted`);
    assert.equal((await verifyTotReceipt({ receipt: v.receipt, file: fileOf(v) })).verdict, "REJECT", `${v.name} with the real inputs`);
  }
});

test("the floor step gives each accepted vector its expected answer, from the recorded chain alone", async () => {
  for (const v of V.receipts) {
    if (v.expected.verdict !== "ACCEPT") { assert.equal(v.expectedFloor, undefined, `${v.name}: a refused receipt has no floor step`); continue; }
    const f = v.receipt.slotAllocation.floor;
    const c = await checkTotFloor({ receipt: v.receipt, attestedAt: v.expected.attestedAt, maxFloorGapMs: V.maxFloorGapMs, block: f ? recorded(f) : null });
    for (const [k, want] of Object.entries(v.expectedFloor)) assert.deepEqual((c as unknown as Record<string, unknown>)[k], want, `${v.name}: ${k}`);
  }
});

test("with-floor: confirmed, the block's time bound by its hash, a gap of 412 ms", async () => {
  const v = byName("with-floor");
  const c = await checkTotFloor({ receipt: v.receipt, attestedAt: v.expected.attestedAt, block: recorded(v.receipt.slotAllocation.floor) });
  assert.equal(c.status, "confirmed");
  assert.equal(c.timeBoundByHash, true);
  assert.equal(c.gapMs, 412);
  assert.equal(c.stale, undefined, "no limit given, nothing flagged");
  assert.equal(c.networkName, "Base");
  assert.equal(c.blockUrl, "https://basescan.org/block/66088566");
});

test("the floor step never changes a verdict: stale, ahead of the clock and unconfirmed floors all sit on accepted receipts", () => {
  for (const n of ["stale-floor", "clock-ahead", "unknown-hash", "unknown-block"]) assert.equal(byName(n).expected.verdict, "ACCEPT", n);
  assert.equal(byName("stale-floor").expectedFloor.stale, true);
  assert.equal(byName("clock-ahead").expectedFloor.gapMs, -300);
  assert.equal(byName("clock-ahead").expectedFloor.stale, false);
  assert.equal(byName("unknown-hash").expectedFloor.status, "not-confirmed");
  assert.equal(byName("unknown-block").expectedFloor.status, "not-confirmed");
});

test("the refused vectors fail where the spec says", async () => {
  assert.match(byName("tampered-floor").expected.reason, /signature verification failed/);
  for (const n of ["malformed-floor", "floor-on-slot-1", "extra-field"]) assert.match(byName(n).expected.reason, /^R1 form: /, n);
  // A refused receipt's floor is never read.
  for (const n of ["tampered-floor", "malformed-floor", "floor-on-slot-1", "extra-field"]) {
    const v = byName(n);
    assert.equal((await verifyTotReceipt({ receipt: v.receipt, ...inputs })).floor, undefined, n);
  }
});

test("the set rule covers both TOT versions, and version 1's vectors are judged as before", async () => {
  const set = await checkSpentOnce(V.receipts.map((r: { receipt: unknown }) => r.receipt));
  assert.equal(set.verdict, V.setExpected.verdict);
  assert.deepEqual(set.counted.map((i) => V.receipts[i].name), V.setExpected.counted);
  for (const v of V1.receipts) {
    const r = await verifyTotReceipt({ receipt: v.receipt, ...(v.fileB64 ? { file: new Uint8Array(Buffer.from(v.fileB64, "base64")) } : {}) });
    assert.equal(r.verdict, v.expected.verdict, `v1 ${v.name}`);
    assert.equal(r.floor, undefined);
  }
});
