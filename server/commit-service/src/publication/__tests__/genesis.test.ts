// Copyright (c) Argento Computing Inc. All rights reserved. See LICENSE.

/**
 * The publisher in genesis mode against a fake Base node (real signed transactions, real headers and transaction
 * tries), an in-memory line standing in for the ledger and the parent, and a file store. Every record it keeps is
 * joined and checked with the audit package's offline check, as a reader would.
 */

import { test, describe, beforeEach, afterEach } from "node:test";
import { strict as assert } from "node:assert";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import {
  checkEpochPublication, checkGenesis, checkGenesisChain, checkPublication, decodeGenesisCalldata, parseGenesisNote, genesisNoteDigestB64,
  type GenesisRecord, type HourRecord, type PublicationBlock,
} from "@mikeargento/bitgraph-audit";
import { epochEndFileText } from "../../parent/epoch-end.js";
import { BaseChain, type Chain } from "../base.js";
import { epochBlock, fileStore, safeEpoch, type EpochBlockRecord, type GenesisMark, type Line, type StoredProof } from "../ledger.js";
import { Publisher, type PublisherOptions } from "../publisher.js";
import { FakeBase } from "./fake-base.js";

const HOUR = 3_600_000;
const CONFIRM = 2;
const epoch = (n: number): string => Buffer.alloc(32, n).toString("base64");
const E1 = epoch(1), E2 = epoch(2), E3 = epoch(3);
const closeDigest = (e: string) => createHash("sha256").update(epochEndFileText(e), "utf8").digest("base64");

/** The ledger and the parent, in memory: proofs per epoch, the open epoch, and binds that make the next proof. */
class MemLine implements Line {
  open: string | null = E1;
  byEpoch = new Map<string, StoredProof[]>();
  next(e: string): number { const l = this.byEpoch.get(e) ?? []; return (l.at(-1)?.counter ?? 0) + 2; }
  make(digestB64 = Buffer.alloc(32, Math.floor(Math.random() * 255)).toString("base64"), e = this.open ?? E1): Record<string, unknown> {
    const counter = this.next(e);
    const proof = {
      version: "bitgraph/1",
      artifact: { hashAlg: "sha256", digestB64 },
      commit: { nonceB64: Buffer.alloc(32, counter & 255).toString("base64"), counter: String(counter), slotCounter: String(counter - 1), epochId: e, atomic: true },
      signer: { publicKeyB64: Buffer.alloc(32, 10 + Buffer.from(e, "base64")[0]!).toString("base64"), signatureB64: "AA==" },
    };
    const l = this.byEpoch.get(e) ?? [];
    l.push({ counter, proof });
    this.byEpoch.set(e, l);
    return proof;
  }
  async openEpoch() { return this.open; }
  async proofs(e: string, after: number) { return (this.byEpoch.get(e) ?? []).filter((p) => p.counter > after); }
}

let fake: FakeBase;
let dir: string;
let line: MemLine;
let now: number;
let events: Array<Record<string, unknown>>;
const account = privateKeyToAccount(generatePrivateKey());
const writer = account.address.toLowerCase();

function publisher(over: Partial<PublisherOptions> = {}): Publisher {
  return new Publisher({
    stateDir: join(dir, "state"),
    chain: new BaseChain({ chainId: 8453, rpcUrl: fake.url, account }),
    line,
    store: fileStore(join(dir, "store")),
    bind: async (d) => line.make(d),
    mode: "genesis",
    intervalMs: HOUR,
    replaceAfterBlocks: 3,
    confirmations: CONFIRM,
    finalGraceMs: 120_000,
    finalMaxWaitMs: 600_000,
    now: () => now,
    log: (e) => events.push(e),
    ...over,
  });
}

const read = <T>(key: string): T | null => { try { return JSON.parse(readFileSync(join(dir, "store", key), "utf8")) as T; } catch { return null; } };
const stored = (e: string, counter: number) => read<EpochBlockRecord | PublicationBlock>(`publication/proofs/${safeEpoch(e)}/${String(counter).padStart(12, "0")}.json`);
function genesisRecords(e: string): GenesisRecord[] {
  const d = join(dir, "store", "publication", "genesis", safeEpoch(e));
  return existsSync(d) ? readdirSync(d).sort().map((f) => JSON.parse(readFileSync(join(d, f), "utf8")) as GenesisRecord) : [];
}
/** A BitGraph with its block joined from the store, as the site serves it, checked offline. */
function check(e: string, counter: number) {
  const r = stored(e, counter) as EpochBlockRecord;
  assert.equal(r?.format, "bitgraph-publication/2", `#${counter} has an epoch block`);
  const closing = read<GenesisRecord>(r.closedBy.key)!;
  const opening = r.openedBy ? read<GenesisRecord>(r.openedBy.key) : null;
  const proof = line.byEpoch.get(e)!.find((x) => x.counter === counter)!.proof;
  return checkEpochPublication({ ...proof, metadata: { "bitgraph-publication/2": epochBlock(r, closing, opening) } }, { writer });
}
/** Open the next epoch: the old one gets its closing BitGraph, the parent serves the new one. */
function rotate(from: string, to: string, withClose = true): void {
  if (withClose) line.make(closeDigest(from), from);
  line.open = to;
}
/** Wait out the grace, send the genesis, mine, confirm, finish. */
async function genesis(p: Publisher): Promise<void> {
  assert.equal(await p.tick(), "waiting-for-close");
  now += 130_000;
  assert.equal(await p.tick(), "genesis-sent");
  fake.mine();
  assert.equal(await p.tick(), "confirming");
  fake.skip(CONFIRM);
  assert.equal(await p.tick(), "published");
}

beforeEach(async () => {
  fake = new FakeBase();
  await fake.start();
  fake.skip(5); // a few blocks, so a confirmed one exists to name
  dir = mkdtempSync(join(tmpdir(), "bg-genesis-"));
  line = new MemLine();
  now = Date.UTC(2026, 11, 1, 0, 0, 30);
  events = [];
});
afterEach(() => { fake.stop(); rmSync(dir, { recursive: true, force: true }); });

describe("epoch genesis", () => {
  test("nothing is written on the hour: one write goes out when a new epoch opens, and it is a receipt", async () => {
    const p = publisher();
    for (let i = 0; i < 3; i++) line.make(); // E1 #2 #4 #6
    assert.equal(await p.tick(), "idle");
    now += 5 * HOUR;
    assert.equal(await p.tick(), "idle", "hours pass and nothing is written");
    assert.equal(events.filter((e) => /sent/.test(String(e["type"]))).length, 0);

    rotate(E1, E2); // E1 #8 is its close
    await genesis(p);

    const [g] = genesisRecords(E2);
    assert.ok(g, "the genesis record is kept under the epoch it opens");
    const calldata = Buffer.from(g!.calldata.slice(2), "hex");
    assert.ok(calldata.toString("utf8").startsWith('{"version":"bitgraph/1"'), "the transaction's data reads as a receipt");
    assert.deepEqual(checkGenesis(calldata).problems, []);
    const w = decodeGenesisCalldata(calldata)!;
    assert.equal((w.receipt["commit"] as { epochId: string; counter: string }).epochId, E2);
    assert.equal(g!.counter, "2", "the genesis BitGraph is the new epoch's first");
    const note = parseGenesisNote(w.note)!;
    assert.deepEqual(note.closes && { epochId: note.closes.epochId, first: note.closes.first, last: note.closes.last, leaves: note.closes.leaves }, { epochId: E1, first: 2, last: 8, leaves: 4 });
    assert.equal(note.prevLinkHex, "0".repeat(64));
    assert.ok(note.after.blockNumber < g!.write.blockNumber, "it names a block before the one it is written in");
    assert.equal(g!.write.rawTx.length > calldata.length * 2, true);

    for (const c of [2, 4, 6, 8]) {
      const r = check(E1, c);
      assert.deepEqual(r.problems, [], `E1 #${c}`);
      assert.equal(r.ceiling!.blockNumber, g!.write.blockNumber);
      assert.equal(r.floor, null, "E1 had no genesis of its own");
      assert.equal(r.nextEpochId, E2);
    }
    assert.equal(line.next(E2), 4, "one BitGraph was bound, the genesis: no floor follows the write");
    assert.equal(p.snapshot().current, E2);
    assert.equal(p.snapshot().pendingFloor, null);
    const mark = read<GenesisMark>(`publication/floors/${safeEpoch(E2)}/000000000002.json`)!;
    assert.equal(mark.format, "bitgraph-genesis/1");
    assert.equal(mark.digestB64, genesisNoteDigestB64(w.note));
    assert.equal(mark.write.txHash, g!.write.txHash);
  });

  test("the next genesis closes the epoch this one opened: its BitGraphs get a floor, and the writes chain", async () => {
    const p = publisher();
    line.make(); // E1 #2
    await p.tick();
    rotate(E1, E2);
    await genesis(p);
    line.make(); line.make(); // E2 #4 #6
    now += 20 * HOUR;
    assert.equal(await p.tick(), "idle");
    rotate(E2, E3); // E2 #8 is its close
    await genesis(p);

    const g2 = genesisRecords(E2)[0]!, g3 = genesisRecords(E3)[0]!;
    assert.equal(parseGenesisNote(g3.note)!.prevLinkHex, g2.link, "each genesis names the one before");
    assert.equal(parseGenesisNote(g3.note)!.closes!.leaves, 4, "the genesis BitGraph of E2 is under the root that closes E2");
    const first = check(E2, 2);
    assert.deepEqual(first.problems, []);
    assert.equal(first.floor, null, "the genesis BitGraph itself has no floor");
    for (const c of [4, 6, 8]) {
      const r = check(E2, c);
      assert.deepEqual(r.problems, [], `E2 #${c}`);
      assert.equal(r.floor!.blockNumber, parseGenesisNote(g2.note)!.after.blockNumber, "after the block E2's genesis names");
      assert.equal(r.floor!.genesisCounter, "2");
      assert.equal(r.ceiling!.blockNumber, g3.write.blockNumber);
      assert.ok(r.floor!.blockNumber < r.ceiling!.blockNumber);
    }
    assert.deepEqual(checkGenesisChain([g2, g3], "0".repeat(64)), { ok: true, problems: [], writes: 2 });
    assert.equal(p.snapshot().current, E3);
  });

  test("an epoch that crashed has no closing BitGraph: its genesis goes out after the longest wait", async () => {
    const p = publisher();
    line.make(); line.make(); // E1 #2 #4
    await p.tick();
    rotate(E1, E2, false);
    assert.equal(await p.tick(), "waiting-for-close");
    now += 130_000;
    assert.equal(await p.tick(), "waiting-for-close");
    now += 600_000;
    assert.equal(await p.tick(), "genesis-sent");
    assert.ok(events.some((e) => e["type"] === "close-missing"));
    fake.mine(); await p.tick(); fake.skip(CONFIRM);
    assert.equal(await p.tick(), "published");
    assert.deepEqual(check(E1, 4).problems, []);
  });

  test("a count missing from the ledger when the epoch is closed is recorded, and the rest still check", async () => {
    const p = publisher();
    line.make(); line.make(); line.make(); // E1 #2 #4 #6
    await p.tick();
    line.byEpoch.set(E1, line.byEpoch.get(E1)!.filter((x) => x.counter !== 4));
    rotate(E1, E2); // #8
    await genesis(p);
    const g = genesisRecords(E2)[0]!;
    assert.deepEqual(g.missing, ["4"]);
    assert.equal(stored(E1, 4), null);
    for (const c of [2, 6, 8]) assert.deepEqual(check(E1, c).problems, []);
  });

  test("when the parent cannot bind, nothing is sent and it tries again; a bound note is never bound twice", async () => {
    let down = true;
    let signFails = 1;
    const chain = new BaseChain({ chainId: 8453, rpcUrl: fake.url, account });
    const flaky: Chain = Object.create(chain, { sign: { value: async (...a: Parameters<Chain["sign"]>) => { if (signFails-- > 0) throw new Error("node unreachable"); return chain.sign(...a); } } }) as Chain;
    const p = publisher({ chain: flaky, bind: async (d) => { if (down) throw new Error("parent down"); return line.make(d); } });
    line.make();
    await p.tick();
    rotate(E1, E2);
    await p.tick();
    now += 130_000;
    assert.equal(await p.tick(), "genesis-retry");
    assert.ok(events.some((e) => e["type"] === "genesis-bind-error"));
    assert.equal(line.next(E2), 2, "nothing was bound");
    down = false;
    await assert.rejects(p.tick(), /node unreachable/, "the note is bound, then signing fails");
    assert.equal(line.next(E2), 4);
    // A restart finds the bound note and sends it; no second genesis BitGraph is made.
    const again = publisher({ bind: async (d) => line.make(d) });
    assert.equal(await again.tick(), "genesis-sent");
    assert.equal(line.next(E2), 4, "the same receipt is sent");
    fake.mine(); await again.tick(); fake.skip(CONFIRM);
    assert.equal(await again.tick(), "published");
    assert.deepEqual(check(E1, 2).problems, []);
    assert.equal(genesisRecords(E2)[0]!.counter, "2");
  });

  test("a BitGraph someone else makes first in the new epoch does not stop the genesis; it sits before it, with no floor", async () => {
    const p = publisher();
    line.make();
    await p.tick();
    rotate(E1, E2);
    line.make(); // E2 #2 is a stranger's
    await genesis(p); // E2 #4 is the genesis
    line.make(); // E2 #6
    rotate(E2, E3);
    await genesis(p);
    assert.equal(genesisRecords(E2)[0]!.counter, "4");
    assert.equal(check(E2, 2).floor, null);
    assert.deepEqual(check(E2, 2).problems, []);
    assert.equal(check(E2, 6).floor!.genesisCounter, "4");
    assert.deepEqual(check(E2, 6).problems, []);
  });

  test("switching from hourly: the hours already written stand, and the first genesis links to the last of them", async () => {
    const hourly = publisher({ mode: "hourly" });
    line.make(); line.make(); // E1 #2 #4
    assert.match(await hourly.tick(), /sent/);
    fake.mine(); await hourly.tick(); fake.skip(CONFIRM);
    assert.equal(await hourly.tick(), "published"); // and its floor is bound as #6
    assert.equal(line.next(E1), 8);
    const hourDir = join(dir, "store", "publication", "hours", safeEpoch(E1));
    const lastHour = JSON.parse(readFileSync(join(hourDir, readdirSync(hourDir).sort().at(-1)!), "utf8")) as HourRecord;

    const p = publisher(); // genesis mode, same state
    line.make(); // E1 #8
    now += 3 * HOUR;
    assert.equal(await p.tick(), "idle", "no write on the hour any more");
    rotate(E1, E2); // E1 #10 is its close
    await genesis(p);

    const g = genesisRecords(E2)[0]!;
    const note = parseGenesisNote(g.note)!;
    assert.equal(note.prevLinkHex, lastHour.link, "the chain of writes runs on from the last hourly write");
    assert.deepEqual({ first: note.closes!.first, last: note.closes!.last, leaves: note.closes!.leaves }, { first: 6, last: 10, leaves: 3 }, "it covers what the hours had not");
    // What the hour covered keeps its hourly block; the rest get epoch blocks.
    const old = stored(E1, 2) as PublicationBlock;
    assert.equal(old.format, "bitgraph-publication/1");
    const p2 = line.byEpoch.get(E1)!.find((x) => x.counter === 2)!.proof;
    assert.deepEqual(checkPublication({ ...p2, metadata: { "bitgraph-publication/1": old } }, { writer }).problems, []);
    for (const c of [6, 8, 10]) assert.deepEqual(check(E1, c).problems, [], `E1 #${c}`);
    assert.deepEqual(checkGenesisChain([g], lastHour.link).problems, []);
  });
});
