// Copyright (c) Argento Computing Inc. All rights reserved. See LICENSE.

import { createSHA256 } from "hash-wasm";
import { DIGEST_TREE_FORMAT, digestRootText } from "./tree-member.ts";

/**
 * The drop box's tree helpers. They sit on the plain bind and never change what a proof is.
 *
 *   Tree: many files, one position. An RFC 6962 SHA-256 tree whose leaf data is each file's SHA-256 (leaf =
 *   SHA-256(0x00 || SHA-256(file)), node = SHA-256(0x01 || left || right), an odd last node rises unchanged; from
 *   2026-10-20, so a file's own hash finds it, lib/tree-member.ts). Only merkle-root.txt is bound.
 */

/** leaves: [name, leaf hash hex, the file's SHA-256 base64]. */
export type MerkleTree = { format: typeof DIGEST_TREE_FORMAT; files: number; root: string; leaves: Array<[string, string, string]>; levels: string[][] };
export type Proof = Record<string, unknown> & { proofHash?: string; artifact?: { digestB64?: string }; commit?: { counter?: string; epochId?: string } };

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
const unhex = (h: string) => new Uint8Array(h.match(/../g)!.map((x) => parseInt(x, 16)));
export const b64 = (u: Uint8Array) => { let s = ""; for (let i = 0; i < u.length; i++) s += String.fromCharCode(u[i]!); return btoa(s); };

async function sha256(...parts: Uint8Array[]): Promise<Uint8Array> {
  const n = parts.reduce((a, p) => a + p.length, 0), buf = new Uint8Array(n);
  let o = 0; for (const p of parts) { buf.set(p, o); o += p.length; }
  return new Uint8Array(await crypto.subtle.digest("SHA-256", buf));
}

/** Above this size a file is hashed as a stream, so it is never held in memory whole. */
export const WHOLE_READ_MAX_BYTES = 256 * 1024 * 1024;
const HASH_SLICE_BYTES = 8 * 1024 * 1024;

/** A file's SHA-256. Small files use the browser's native hash; large ones stream through a hasher. */
export async function digestOfFile(f: Blob, wholeReadMax = WHOLE_READ_MAX_BYTES): Promise<Uint8Array> {
  if (f.size <= wholeReadMax) return sha256(new Uint8Array(await f.arrayBuffer()));
  const hasher = await createSHA256();
  hasher.init();
  const reader = f.stream().getReader();
  let sinceYield = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    // Hash in pieces and let the page paint between them, however large the stream's chunks are.
    for (let o = 0; o < value.length; o += HASH_SLICE_BYTES) {
      hasher.update(value.subarray(o, o + HASH_SLICE_BYTES));
      sinceYield += Math.min(HASH_SLICE_BYTES, value.length - o);
      if (sinceYield >= HASH_SLICE_BYTES) { sinceYield = 0; await new Promise((r) => setTimeout(r)); }
    }
  }
  return hasher.digest("binary");
}

/** Each file's leaf, in the order given: [name, leaf hash hex, the file's SHA-256 base64]. Files are hashed 16 at a time,
 *  so a large drop is limited by reading the files, not by waiting on one hash at a time. */
export async function hashLeaves(files: File[], onProgress?: (done: number) => void): Promise<Array<[string, string, string]>> {
  const leaves: Array<[string, string, string]> = new Array(files.length);
  let next = 0, done = 0;
  const worker = async () => {
    for (let i = next++; i < files.length; i = next++) {
      const f = files[i]!;
      const digest = await digestOfFile(f);
      leaves[i] = [f.webkitRelativePath || f.name, hex(await sha256(new Uint8Array([0]), digest)), b64(digest)];
      done++;
      if (onProgress && (done % 500 === 0 || done === files.length)) onProgress(done);
    }
  };
  await Promise.all(Array.from({ length: Math.min(16, files.length) }, worker));
  return leaves;
}

/** The tree over leaves in the order given, and the root text that is bound. */
export async function treeFromLeaves(leaves: Array<[string, string, string]>): Promise<{ tree: MerkleTree; rootText: string }> {
  const levels: string[][] = [];
  let row = leaves.map((l) => l[1]);
  while (row.length > 1) {
    const pairs = Math.ceil(row.length / 2), cur = row;
    const nextRow: string[] = await Promise.all(Array.from({ length: pairs }, (_, k) => {
      const i = 2 * k;
      return i + 1 < cur.length ? sha256(new Uint8Array([1]), unhex(cur[i]!), unhex(cur[i + 1]!)).then(hex) : Promise.resolve(cur[i]!);
    }));
    levels.push(nextRow);
    row = nextRow;
  }
  const root = row[0]!;
  return { tree: { format: DIGEST_TREE_FORMAT, files: leaves.length, root, leaves, levels }, rootText: digestRootText(leaves.length, root) };
}

/** Leaves sorted by name (the file's path in the drop), so the same folder always makes the same tree, whatever order a
 *  browser reads it in (2026-10-20: a re-dropped folder must find its tree, not make a new one). */
export const sortedLeaves = (leaves: Array<[string, string, string]>) => [...leaves].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[2] < b[2] ? -1 : a[2] > b[2] ? 1 : 0));

/** The tree over the files, sorted by path. */
export async function buildTree(files: File[], onProgress?: (done: number) => void): Promise<{ tree: MerkleTree; rootText: string }> {
  return treeFromLeaves(sortedLeaves(await hashLeaves(files, onProgress)));
}

export async function digestOf(bytes: Uint8Array): Promise<string> { return b64(await sha256(bytes)); }

/** One bind: one atomic step in the enclave, a fresh nonce at N and the digest at N+1. */
export async function bindOne(digestB64: string): Promise<Proof> {
  const res = await fetch("/api/commit", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ digests: [{ digestB64, hashAlg: "sha256" }], chainId: "bitgraph:main" }),
  });
  if (res.status === 503) throw new Error("The enclave is restarting (it does once a day). Try again in a minute.");
  if (!res.ok) throw new Error("The BitGraph could not be made just now. Nothing was recorded.");
  const raw = (await res.json()) as Proof[] | { proofs?: Proof[] };
  const p = (Array.isArray(raw) ? raw : raw.proofs ?? []).find((x) => x.artifact?.digestB64 === digestB64);
  if (!p) throw new Error("No receipt came back. Look the file up under BitGraphs before trying again.");
  return p;
}

/** A hash list as `shasum -a 256` writes it, "<64 hex>  <name>" per line (a leading * before the name is allowed, as
 *  sha256sum writes binary mode). Null unless every non-empty line is one: a file that is not a list is a file. */
export function parseDigestList(text: string): Array<{ hex: string; name: string }> | null {
  const out: Array<{ hex: string; name: string }> = [];
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const m = /^([0-9a-fA-F]{64})\s+\*?(.+)$/.exec(line);
    if (!m) return null;
    out.push({ hex: m[1]!.toLowerCase(), name: m[2]!.trim() });
  }
  return out.length > 0 ? out : null;
}

/** Leaves from digests already in hand (a hash list dropped on Make, 2026-10-21: "can it be hashed already?"), in the
 *  order given: [name, leaf hash hex, the file's SHA-256 base64], leaf = SHA-256(0x00 || digest), the same leaf a
 *  file's bytes would give, so the tree is the one the files themselves would make. */
export async function leavesOfDigests(list: Array<{ hex: string; name: string }>, onProgress?: (done: number) => void): Promise<Array<[string, string, string]>> {
  const leaves: Array<[string, string, string]> = new Array(list.length);
  let next = 0, done = 0;
  const worker = async () => {
    for (let i = next++; i < list.length; i = next++) {
      const d = unhex(list[i]!.hex);
      leaves[i] = [list[i]!.name, hex(await sha256(new Uint8Array([0]), d)), b64(d)];
      done++;
      if (onProgress && (done % 5000 === 0 || done === list.length)) onProgress(done);
    }
  };
  await Promise.all(Array.from({ length: Math.min(16, list.length) }, worker));
  return leaves;
}

/** Post a tree's members to /api/tree-members, 2,000 a request, four at a time; the root's own entry can lag its bind by a
 *  moment (404), and a rate limit or server error waits and tries again. Resolves with how many were written. */
export async function postTreeMembers(root: { rootDigestB64: string; epochId: string; counter: string; rootText: string }, members: Array<{ digestB64: string; index: number; path: string }>, onProgress?: (n: number) => void): Promise<number> {
  const batches: Array<typeof members> = [];
  // 2,000 a request, four at a time (2026-10-20: 500 two at a time took over a minute for 50,000 files).
  for (let i = 0; i < members.length; i += 2000) batches.push(members.slice(i, i + 2000));
  let written = 0, next = 0;
  const worker = async () => {
    for (let k = next++; k < batches.length; k = next++) {
      for (let attempt = 0; ; attempt++) {
        const res = await fetch("/api/tree-members", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...root, members: batches[k] }) }).catch(() => null);
        if (res?.ok) { const j = (await res.json().catch(() => null)) as { written?: number } | null; written += j?.written ?? 0; onProgress?.(written); break; }
        if (attempt >= 10 || (res && res.status !== 404 && res.status !== 429 && res.status < 500)) throw new Error(`the index answered ${res?.status ?? "nothing"}`);
        await new Promise((r) => setTimeout(r, (Number(res?.headers.get("Retry-After") ?? "") || 2) * 1000));
      }
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  return written;
}
