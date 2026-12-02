// Copyright (c) 2025-2026 Argento Computing Inc.

/**
 * Epoch genesis: the note, the write (a receipt as JSON text), and the offline check of a BitGraph's
 * bitgraph-publication/2 block against real signed transactions in real headers and transaction tries (built here,
 * not mocked). The receipts are stand-ins, so these tests use the checks that do not verify signatures; one test runs
 * the full check over a real v13 receipt.
 */

import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Transaction, addr } from "micro-eth-signer";
import { rlpEncode, keccak256, txTrieProof, evmBytesToHex, evmHexToBytes, bytesToB64 } from "@mikeargento/bitgraph-verify";
import {
  hourTree, publishedChainHash, type WriteEvidence,
  genesisNoteText, parseGenesisNote, genesisNoteDigestB64, encodeGenesisCalldata, decodeGenesisCalldata, genesisLink,
  checkGenesis, verifyGenesis, checkEpochPublication, checkGenesisChain, GENESIS_FORMAT, EPOCH_PUBLICATION_KEY,
  type EpochPublicationBlock, type GenesisRecord, type GenesisNote,
} from "@mikeargento/bitgraph-audit";

const epoch = (n: number): string => bytesToB64(new Uint8Array(32).fill(n));
const EA = epoch(1), EB = epoch(2), EC = epoch(3);
const keyOf = (e: string): string => bytesToB64(new Uint8Array(32).fill(e === EA ? 11 : e === EB ? 12 : 13));
const ZERO = "0".repeat(64);
const writer = addr.random();
const stranger = addr.random();
const after = (n: number): GenesisNote["after"] => ({ blockNumber: n, blockHash: "0x" + n.toString(16).padStart(64, "0"), blockTimestamp: 1_794_000_000 + n });

function fakeProof(counter: number, epochId: string, digestB64 = bytesToB64(new Uint8Array(32).fill(counter & 255))): Record<string, unknown> {
  return {
    version: "bitgraph/1",
    artifact: { hashAlg: "sha256", digestB64 },
    commit: { nonceB64: bytesToB64(new Uint8Array(32).fill((counter * 3) & 255)), counter: String(counter), slotCounter: String(counter - 1), epochId, atomic: true },
    signer: { publicKeyB64: keyOf(epochId), signatureB64: "AA==" },
  };
}

/** A signed self-addressed write, in a block with a neighbor, with header and trie evidence. */
function publish(calldata: Uint8Array, opts: { from?: { privateKey: string; address: string }; blockNumber?: number } = {}): WriteEvidence {
  const from = opts.from ?? writer;
  const tx = Transaction.prepare({ to: from.address, value: 0n, nonce: 0n, maxFeePerGas: 1_000_000n, maxPriorityFeePerGas: 1n, gasLimit: 600_000n, chainId: 8453n, data: evmBytesToHex(calldata) } as never);
  const raw = evmHexToBytes(tx.signBy(from.privateKey).toHex(true));
  const neighbor = evmHexToBytes(Transaction.prepare({ to: stranger.address, value: 1n, nonce: 4n, maxFeePerGas: 1_000_000n, maxPriorityFeePerGas: 1n, gasLimit: 21_000n, chainId: 8453n } as never).signBy(stranger.privateKey).toHex(true));
  const { root, proof } = txTrieProof([neighbor, raw], 1);
  const number = opts.blockNumber ?? 64_000_000;
  const timestamp = 1_794_000_000 + number;
  const n = (v: number): Uint8Array => { const h = v.toString(16); return evmHexToBytes((h.length % 2 ? "0" : "") + h); };
  const header = rlpEncode([
    new Uint8Array(32).fill(1), new Uint8Array(32).fill(2), new Uint8Array(20).fill(4), new Uint8Array(32).fill(5), root,
    new Uint8Array(32).fill(6), new Uint8Array(256), new Uint8Array(0), n(number), n(30_000_000), n(100_000), n(timestamp),
    new Uint8Array(0), new Uint8Array(32).fill(8), new Uint8Array(8), n(1000),
  ]);
  return {
    chain: "base", chainId: 8453, writer: from.address.toLowerCase(),
    txHash: evmBytesToHex(keccak256(raw)), blockNumber: number, blockHash: evmBytesToHex(keccak256(header)), blockTimestamp: timestamp,
    headerRlp: evmBytesToHex(header), txIndex: 1, txInclusionProof: proof.map(evmBytesToHex), rawTx: evmBytesToHex(raw),
  };
}

/** One genesis: a note closing `closed`, bound as the first BitGraph of `opens`, written to Base. */
function genesis(opens: string, closes: string | null, closed: Array<Record<string, unknown>>, prevLinkHex: string, blockNumber: number, counter = 2) {
  const tree = hourTree(closed.map(publishedChainHash));
  const counts = closed.map((p) => Number((p["commit"] as { counter: string }).counter));
  const note = genesisNoteText({
    chainId: 8453, prevLinkHex,
    closes: closes === null ? null : { epochId: closes, first: counts[0] ?? 0, last: counts.at(-1) ?? 0, leaves: closed.length, rootHex: tree.rootHex },
    after: after(blockNumber - 10),
  });
  const receipt = fakeProof(counter, opens, genesisNoteDigestB64(note));
  const calldata = encodeGenesisCalldata(receipt, note);
  return { note, receipt, calldata, link: genesisLink(calldata), write: publish(calldata, { blockNumber }), tree, members: closed };
}

/** Epoch A (three BitGraphs) is closed by the genesis that opens B; B (its genesis and two more) by the one that opens C. */
function scenario() {
  const a = [2, 4, 6].map((c) => fakeProof(c, EA));
  const gB = genesis(EB, EA, a, ZERO, 64_000_000);
  const b = [gB.receipt, fakeProof(4, EB), fakeProof(6, EB)];
  const gC = genesis(EC, EB, b, gB.link, 64_400_000);
  return { a, gB, b, gC };
}

function blockFor(proof: Record<string, unknown>, index: number, closing: ReturnType<typeof genesis>, opening: ReturnType<typeof genesis> | null, withRaw = true): EpochPublicationBlock {
  const c = proof["commit"] as { epochId: string; counter: string };
  const { rawTx, ...rest } = closing.write;
  return {
    format: EPOCH_PUBLICATION_KEY, epochId: c.epochId, counter: c.counter, chainHashB64: publishedChainHash(proof), leafIndex: index, path: closing.tree.paths[index]!,
    closedBy: withRaw ? { ...rest, rawTx } : rest,
    openedBy: opening ? { calldata: evmBytesToHex(opening.calldata) } : null,
  };
}
const attach = (proof: Record<string, unknown>, block: EpochPublicationBlock): Record<string, unknown> => ({ ...proof, metadata: { ...((proof["metadata"] as object | undefined) ?? {}), [EPOCH_PUBLICATION_KEY]: block } });
const check = (proof: Record<string, unknown>, block: EpochPublicationBlock) => checkEpochPublication(attach(proof, block), { writer: writer.address.toLowerCase() });

describe("the genesis note and write", () => {
  test("the note round-trips, with and without an epoch to close", () => {
    const n: GenesisNote = { chainId: 8453, prevLinkHex: "ab".repeat(32), closes: { epochId: EA, first: 2, last: 6, leaves: 3, rootHex: "cd".repeat(32) }, after: after(64_000_000) };
    assert.deepEqual(parseGenesisNote(genesisNoteText(n)), n);
    const first: GenesisNote = { chainId: 8453, prevLinkHex: ZERO, closes: null, after: after(5) };
    assert.deepEqual(parseGenesisNote(genesisNoteText(first)), first);
    const empty: GenesisNote = { ...n, closes: { epochId: EA, first: 0, last: 0, leaves: 0, rootHex: ZERO } };
    assert.deepEqual(parseGenesisNote(genesisNoteText(empty)), empty);
  });

  test("a note that disagrees with itself, or has anything added, does not parse", () => {
    const n: GenesisNote = { chainId: 8453, prevLinkHex: ZERO, closes: { epochId: EA, first: 2, last: 6, leaves: 3, rootHex: "cd".repeat(32) }, after: after(9) };
    const text = genesisNoteText(n);
    assert.equal(parseGenesisNote(text + "extra\n"), null);
    assert.equal(parseGenesisNote(text.replace("bitgraphs: 3", "bitgraphs: 0")), null, "no BitGraphs with a nonzero root");
    assert.equal(parseGenesisNote(text.replace("last count: 6", "last count: 0")), null, "a range that runs backward");
    assert.equal(parseGenesisNote(text.replace(`closes epoch: ${EA}`, "closes epoch: none")), null, "nothing closed, yet a root");
  });

  test("the write is the receipt's JSON as text, and it carries the note it binds", () => {
    const { gB } = scenario();
    const text = new TextDecoder().decode(gB.calldata);
    assert.ok(text.startsWith('{"version":"bitgraph/1"'), "the transaction's data reads as a receipt");
    const w = decodeGenesisCalldata(gB.calldata)!;
    assert.equal(w.note, gB.note);
    assert.equal((w.receipt["artifact"] as { digestB64: string }).digestB64, genesisNoteDigestB64(gB.note));
    assert.equal((w.receipt["metadata"] as Record<string, { format: string }>)[GENESIS_FORMAT]!.format, GENESIS_FORMAT);
    const g = checkGenesis(gB.calldata);
    assert.deepEqual(g.problems, []);
    assert.equal(g.epochId, EB);
    assert.equal(g.publicKeyB64, keyOf(EB));
    assert.equal(g.note!.closes!.epochId, EA);
  });

  test("unsigned metadata the receipt already had is kept beside the note", () => {
    const { gB } = scenario();
    const cd = encodeGenesisCalldata({ ...gB.receipt, metadata: { other: { a: 1 } } }, gB.note);
    const w = decodeGenesisCalldata(cd)!;
    assert.deepEqual((w.receipt["metadata"] as Record<string, unknown>)["other"], { a: 1 });
    assert.deepEqual(checkGenesis(cd).problems, []);
  });

  test("anything else does not decode, and a changed note is caught", () => {
    assert.equal(decodeGenesisCalldata(new Uint8Array([0xff, 0xfe])), null);
    assert.equal(decodeGenesisCalldata(new TextEncoder().encode("[1,2]")), null);
    assert.equal(decodeGenesisCalldata(new TextEncoder().encode(JSON.stringify(fakeProof(2, EB)))), null, "a receipt with no note");
    const { gB } = scenario();
    const changed = encodeGenesisCalldata(gB.receipt, gB.note.replace("bitgraphs: 3", "bitgraphs: 2"));
    assert.ok(checkGenesis(changed).problems.includes("the genesis BitGraph does not bind its note"));
    const self = genesis(EA, EA, [], ZERO, 64_000_000);
    assert.ok(checkGenesis(self.calldata).problems.includes("the genesis BitGraph is in the epoch it closes"));
  });

  test("the full check runs the verifier over the receipt: a real v13 receipt verifies, though it binds no note", async () => {
    const real = JSON.parse(readFileSync(new URL("../../../../verify/src/__tests__/fixtures/v13/proof-4.json", import.meta.url), "utf8")) as Record<string, unknown>;
    delete real["proofHash"];
    const note = genesisNoteText({ chainId: 8453, prevLinkHex: ZERO, closes: null, after: after(7) });
    const g = await verifyGenesis(encodeGenesisCalldata(real, note));
    assert.deepEqual(g.problems, ["the genesis BitGraph does not bind its note"], "its signatures and attestation pass; only the binding fails");
    const forged = await verifyGenesis(encodeGenesisCalldata({ ...real, signer: { ...(real["signer"] as object), signatureB64: "AA==" } }, note));
    assert.ok(forged.problems.some((p) => p.startsWith("the genesis BitGraph does not verify")));
  });
});

describe("a BitGraph's epoch publication block", () => {
  test("a BitGraph of an epoch with no genesis of its own checks, with a ceiling and no floor", () => {
    const { a, gB } = scenario();
    a.forEach((p, i) => {
      const r = check(p, blockFor(p, i, gB, null));
      assert.deepEqual(r.problems, []);
      assert.equal(r.ceiling!.blockNumber, gB.write.blockNumber);
      assert.equal(r.floor, null);
      assert.equal(r.nextEpochId, EB);
    });
  });

  test("a BitGraph after its epoch's genesis checks, with the Base block the genesis names as its floor", () => {
    const { b, gB, gC } = scenario();
    for (const i of [1, 2]) {
      const r = check(b[i]!, blockFor(b[i]!, i, gC, gB));
      assert.deepEqual(r.problems, []);
      assert.equal(r.ceiling!.blockNumber, 64_400_000);
      assert.equal(r.floor!.blockNumber, 64_000_000 - 10);
      assert.equal(r.floor!.genesisCounter, "2");
      assert.equal(r.nextEpochId, EC);
    }
  });

  test("the genesis BitGraph itself is under the next genesis's root, and has no floor", () => {
    const { b, gC, gB } = scenario();
    assert.deepEqual(check(b[0]!, blockFor(b[0]!, 0, gC, null)).problems, []);
    assert.ok(check(b[0]!, blockFor(b[0]!, 0, gC, gB)).problems.includes("the opening genesis does not come before the proof"));
  });

  test("the raw transaction may be left out: it is read from the block's transaction trie", () => {
    const { b, gB, gC } = scenario();
    assert.deepEqual(check(b[1]!, blockFor(b[1]!, 1, gC, gB, false)).problems, []);
    const wrongRaw = blockFor(b[1]!, 1, gC, gB);
    wrongRaw.closedBy.rawTx = gB.write.rawTx;
    assert.ok(check(b[1]!, wrongRaw).problems.includes("the raw transaction is not the one in the block"));
  });

  test("tampering anywhere is caught", () => {
    const { a, b, gB, gC } = scenario();
    const good = (): EpochPublicationBlock => blockFor(b[1]!, 1, gC, gB);
    const has = (block: EpochPublicationBlock, problem: string, proof = b[1]!) => assert.ok(check(proof, block).problems.includes(problem), `${problem}: ${JSON.stringify(check(proof, block).problems)}`);

    has({ ...good(), path: gC.tree.paths[2]! }, "the path does not reach the closing genesis's root");
    has({ ...good(), leafIndex: 9 }, "the leaf index is outside the tree");
    has({ ...good(), chainHashB64: publishedChainHash(b[2]!) }, "the block's chain hash is not this proof's");
    has({ ...good(), counter: "6" }, "the block names a different epoch or count");
    has({ ...good(), closedBy: { ...gC.write, blockHash: "0x" + "00".repeat(32) } }, "the header does not hash to the block hash");
    has({ ...good(), closedBy: { ...gC.write, txIndex: 0 } }, "the transaction is not in the block's transaction trie at that index");
    // A genesis that closes another epoch cannot stand in.
    has(blockFor(b[1]!, 1, gB, null), "the closing genesis closes a different epoch");
    // A BitGraph outside the closed range.
    const late = fakeProof(8, EB);
    has({ ...blockFor(late, 1, gC, gB) }, "the proof's count is outside the closed range", late);
    // The opening genesis must be this epoch's, signed by its key, and the write the closing one links back to.
    const elsewhere = genesis(EC, EB, b, gB.link, 64_400_000);
    has({ ...good(), openedBy: { calldata: evmBytesToHex(elsewhere.calldata) } }, "the opening genesis is in a different epoch");
    const lookalike = genesis(EB, EA, a, "ee".repeat(32), 64_000_000);
    has({ ...good(), openedBy: { calldata: evmBytesToHex(lookalike.calldata) } }, "the opening genesis is not the write the closing genesis links back to");
    has({ ...good(), openedBy: { calldata: "0x00" } }, "the opening genesis does not decode");
  });

  test("a write from anyone but the expected writer is refused", () => {
    const { b, gB } = scenario();
    const other = addr.random();
    const tree = hourTree(b.map(publishedChainHash));
    const note = genesisNoteText({ chainId: 8453, prevLinkHex: gB.link, closes: { epochId: EB, first: 2, last: 6, leaves: 3, rootHex: tree.rootHex }, after: after(64_399_990) });
    const calldata = encodeGenesisCalldata(fakeProof(2, EC, genesisNoteDigestB64(note)), note);
    const theirs = { note, receipt: {}, calldata, link: genesisLink(calldata), write: publish(calldata, { from: other, blockNumber: 64_400_000 }), tree, members: b };
    const block = blockFor(b[1]!, 1, theirs as ReturnType<typeof genesis>, gB);
    assert.ok(check(b[1]!, block).problems.includes("the transaction is not from the expected writer"));
    assert.deepEqual(checkEpochPublication(attach(b[1]!, block)).problems, [], "with no writer named, the evidence itself holds together");
  });

  test("no block, no check", () => {
    assert.deepEqual(checkEpochPublication(fakeProof(4, EB)).problems, ["the proof carries no bitgraph-publication/2 block"]);
  });
});

describe("the chain of genesis writes", () => {
  const record = (g: ReturnType<typeof genesis>, opens: string): GenesisRecord => ({
    format: GENESIS_FORMAT, epochId: opens, counter: "2", calldata: evmBytesToHex(g.calldata), link: g.link, note: g.note, write: g.write,
    members: g.members.map((p) => ({ counter: (p["commit"] as { counter: string }).counter, chainHashB64: publishedChainHash(p) })), missing: [], writtenAt: "2026-12-01T00:02:00.000Z",
  });

  test("each genesis links to the one before and closes the epoch it opened; a break or wrong members show", () => {
    const { gB, gC } = scenario();
    const recs = [record(gB, EB), record(gC, EC)];
    assert.deepEqual(checkGenesisChain(recs, ZERO), { ok: true, problems: [], writes: 2 });
    assert.ok(checkGenesisChain(recs, "aa".repeat(32)).problems.includes("genesis 0: does not link to the write before it"));
    assert.ok(checkGenesisChain([recs[1]!, recs[0]!]).problems.includes("genesis 1: does not close the epoch the one before it opened"));
    const short = { ...recs[1]!, members: recs[1]!.members.slice(0, 2) };
    assert.ok(checkGenesisChain([recs[0]!, short]).problems.includes("genesis 1: leaf count differs from its members"));
    const swapped = { ...recs[1]!, members: [...recs[1]!.members].reverse() };
    assert.ok(checkGenesisChain([recs[0]!, swapped]).problems.includes("genesis 1: members do not make its root"));
  });
});
