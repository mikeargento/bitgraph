// Copyright (c) Argento Computing Inc. All rights reserved. See LICENSE.

/**
 * The host's floor source (tot-floor.ts): the newest block is kept in memory and handed to a bind only while it is
 * fresh. Driven with a hand clock, a feed socket that the test speaks through, and a stand-in for the HTTP node.
 */
import { test } from "node:test";
import * as assert from "node:assert/strict";
import { FloorSource, readHead, listFromEnv } from "../tot-floor.js";

const hash = (byte: number) => "0x" + byte.toString(16).padStart(2, "0").repeat(32);
const head = (n: number, byte: number) => ({ number: "0x" + n.toString(16), hash: hash(byte), timestamp: "0x1", timestampMs: "0x1" });
const b64of = (byte: number) => Buffer.alloc(32, byte).toString("base64");

function clock() { let t = 1000; return { now: () => t, tick: (ms: number) => { t += ms; } }; }

test("readHead takes a number and a 32-byte hash, and nothing loose", () => {
  assert.deepEqual(readHead(head(255, 7)), { number: 255n, hashB64: b64of(7) });
  for (const bad of [null, "x", {}, { number: "255", hash: hash(1) }, { number: "0x0ff", hash: hash(1) }, { number: "0xff", hash: "0x12" }, { number: "0xff" }]) {
    assert.equal(readHead(bad), null);
  }
});

test("a fresh block is the floor; after two seconds it is not, and a bind goes without one", () => {
  const c = clock();
  const s = new FloorSource({ wsUrls: [], rpcUrls: [], now: c.now });
  assert.equal(s.current(), undefined, "no block yet, no floor");
  assert.equal(s.note(head(100, 1), "feed"), true);
  assert.deepEqual(s.current(), { network: "eip155:8453", number: "100", hashB64: b64of(1) });
  c.tick(2000);
  assert.deepEqual(s.current(), { network: "eip155:8453", number: "100", hashB64: b64of(1) }, "exactly two seconds old still counts");
  c.tick(1);
  assert.equal(s.current(), undefined, "older than two seconds: withheld");
  const st = s.status();
  assert.equal(st.fresh, false);
  assert.equal(st.given, 2);
  assert.equal(st.withheld, 2);
});

test("only a newer block replaces the one held; the same height with another hash does too", () => {
  const c = clock();
  const s = new FloorSource({ wsUrls: [], rpcUrls: [], now: c.now });
  s.note(head(100, 1), "feed");
  assert.equal(s.note(head(99, 2), "feed"), false, "an older height is ignored");
  assert.equal(s.note(head(100, 1), "poll"), false, "the same block again changes nothing");
  assert.equal(s.current()?.hashB64, b64of(1));
  assert.equal(s.note(head(100, 3), "feed"), true, "the chain replaced its newest block");
  assert.equal(s.current()?.hashB64, b64of(3));
  assert.equal(s.note(head(101, 4), "feed"), true);
  assert.equal(s.current()?.number, "101");
  assert.equal(s.note({ number: "0x66", hash: "not a hash" }, "feed"), false, "a malformed header is ignored");
  assert.equal(s.current()?.number, "101");
});

test("the feed: subscribes on open, keeps each new head, and moves to the next node when one fails", async () => {
  const c = clock();
  const opened: string[] = [];
  const sent: string[] = [];
  const sockets: Array<{ emit: (ev: string, arg?: unknown) => void; dead: boolean }> = [];
  const s = new FloorSource({
    wsUrls: ["wss://one.example", "wss://two.example"], rpcUrls: [], now: c.now,
    openSocket: async (url) => {
      opened.push(url);
      const listeners: Record<string, Array<(...a: unknown[]) => void>> = {};
      const sock = { emit: (ev: string, arg?: unknown) => { for (const l of listeners[ev] ?? []) l(arg); }, dead: false };
      sockets.push(sock);
      return {
        on: (ev, l) => { (listeners[ev] ??= []).push(l); },
        send: (d) => { sent.push(d); },
        terminate: () => { sock.dead = true; },
      };
    },
  });
  s.start();
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(opened, ["wss://one.example"]);
  sockets[0]!.emit("open");
  assert.equal(JSON.parse(sent[0]!).method, "eth_subscribe");
  assert.deepEqual(JSON.parse(sent[0]!).params, ["newHeads"]);
  sockets[0]!.emit("message", JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0xsub" }));
  assert.equal(s.current(), undefined, "the subscription's own answer is not a block");
  sockets[0]!.emit("message", JSON.stringify({ jsonrpc: "2.0", method: "eth_subscription", params: { subscription: "0xsub", result: head(500, 9) } }));
  assert.deepEqual(s.current(), { network: "eip155:8453", number: "500", hashB64: b64of(9) });
  assert.equal(s.status().via, "feed");
  sockets[0]!.emit("message", "not json");
  assert.equal(s.current()?.number, "500");
  // The node drops: the next one is tried after a second.
  sockets[0]!.emit("close");
  assert.equal(sockets[0]!.dead, true);
  await new Promise((r) => setTimeout(r, 1100));
  assert.deepEqual(opened, ["wss://one.example", "wss://two.example"]);
  s.stop();
});

test("with no feed delivering, the newest block is asked for over HTTP", async () => {
  const c = clock();
  const asked: string[] = [];
  const s = new FloorSource({
    wsUrls: [], rpcUrls: ["https://bad.example", "https://good.example"], now: c.now,
    fetcher: (async (url: string) => {
      asked.push(url);
      if (url.includes("bad")) return new Response("{}", { status: 502 });
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: head(700, 5) }), { status: 200 });
    }) as unknown as typeof fetch,
  });
  s.start();
  await new Promise((r) => setTimeout(r, 2300));
  s.stop();
  assert.equal(asked[0], "https://bad.example");
  assert.ok(asked.includes("https://good.example"), "a node that fails is passed over for the next");
  assert.deepEqual(s.current(), { network: "eip155:8453", number: "700", hashB64: b64of(5) });
  assert.equal(s.status().via, "poll");
});

test("listFromEnv", () => {
  assert.deepEqual(listFromEnv(undefined, ["a"]), ["a"]);
  assert.deepEqual(listFromEnv(" x , ,y ", ["a"]), ["x", "y"]);
  assert.deepEqual(listFromEnv("", ["a"]), []);
});
