// Copyright (c) 2024-2026 Argento Computing Inc. Licensed under the MIT License. See LICENSE.

/**
 * Epoch genesis: one write to Base at the start of each epoch, and the offline check.
 *
 * When a new epoch opens, the operator writes a short note that closes the epoch before it (its id, its range of
 * counts, how many BitGraphs it holds and the root of a tree over them), names the write before this one, and names a
 * recent Base block. The new enclave makes an ordinary BitGraph of that note. The receipt, with the note beside it in
 * its unsigned metadata, is then written to Base whole, as plain JSON text: the transaction's data begins
 * `{"version":"bitgraph/1"` and is a BitGraph receipt that verifies offline like any other, with nothing else in hand.
 *
 *   note (bitgraph-genesis/1), UTF-8, one field a line:
 *     BitGraph epoch genesis (bitgraph-genesis/1)
 *     chain: base <chain id>
 *     previous write: <link of the write before this one, 64 hex; zeros for the first ever>
 *     closes epoch: <epoch id, base64; "none" when there is no epoch before>
 *     first count: <n>     last count: <n>     bitgraphs: <n>     root: <64 hex, zeros when there are none>
 *     after block: <n>     after block hash: <0x + 64 hex>     after block time: <unix seconds>
 *   calldata = UTF-8 of JSON: the receipt, plus metadata["bitgraph-genesis/1"] = { format, note }
 *   link     = SHA-256(calldata)
 *   tree     = the tree hourly publication uses: RFC 6962 over leaf = SHA-256(0x00 || published chain hash), in count order
 *
 * What one genesis write shows: the enclave that signed the receipt (its key, its epoch id and the build AWS attests)
 * is the epoch that follows the write it names; the epoch it closes held exactly the BitGraphs under the root; and the
 * new epoch's genesis BitGraph was made after the Base block the note names and existed by the block the write is in.
 * The enclave binds the note's hash, as it does any file's: it does not vouch for what the note says. The root is
 * checked against the closed epoch's receipts, and the writer's address is what marks the operator's genesis among
 * BitGraphs anyone could make of a look-alike note.
 *
 * For one BitGraph, a `bitgraph-publication/2` block ties it to the genesis that closed its epoch (it existed by that
 * write's block) and, when its epoch has one before it, to the genesis that opened its epoch (it was made after the
 * block that note names). checkEpochPublication() needs nothing live. What it cannot check offline is that a block is
 * on Base's canonical chain: compare the block hashes it returns with Base from any source you trust.
 */

import { sha256 } from "@noble/hashes/sha256";
import {
  verifyProofIntegrity,
  createVerificationContext,
  decodeHeader,
  decodeEip1559,
  mptVerify,
  txTrieKey,
  evmHexToBytes,
  evmBytesToHex,
  bytesToB64,
} from "@mikeargento/bitgraph-verify";
import { hourLink, hourTree, pathRoot, publishedChainHash, type WriteEvidence } from "./publication.js";

export const GENESIS_FORMAT = "bitgraph-genesis/1" as const;
export const EPOCH_PUBLICATION_KEY = "bitgraph-publication/2" as const;

const ZERO = "0".repeat(64);

// ── the note ────────────────────────────────────────────────────────────────

export interface GenesisNote {
  chainId: number;
  /** The link of the write before this one, 64 hex; zeros for the first ever. */
  prevLinkHex: string;
  /** The epoch this genesis closes; null when there is none before it. */
  closes: { epochId: string; first: number; last: number; leaves: number; rootHex: string } | null;
  /** A Base block that existed before the genesis BitGraph was made. */
  after: { blockNumber: number; blockHash: string; blockTimestamp: number };
}

export function genesisNoteText(n: GenesisNote): string {
  const c = n.closes;
  return [
    `BitGraph epoch genesis (${GENESIS_FORMAT})`,
    `chain: base ${n.chainId}`,
    `previous write: ${n.prevLinkHex.toLowerCase()}`,
    `closes epoch: ${c ? c.epochId : "none"}`,
    `first count: ${c ? c.first : 0}`,
    `last count: ${c ? c.last : 0}`,
    `bitgraphs: ${c ? c.leaves : 0}`,
    `root: ${c ? c.rootHex.toLowerCase() : ZERO}`,
    `after block: ${n.after.blockNumber}`,
    `after block hash: ${n.after.blockHash.toLowerCase()}`,
    `after block time: ${n.after.blockTimestamp}`,
    "",
  ].join("\n");
}

export function parseGenesisNote(text: string): GenesisNote | null {
  const m = /^BitGraph epoch genesis \(bitgraph-genesis\/1\)\nchain: base (\d+)\nprevious write: ([0-9a-f]{64})\ncloses epoch: (none|[A-Za-z0-9+/]{43}=)\nfirst count: (\d+)\nlast count: (\d+)\nbitgraphs: (\d+)\nroot: ([0-9a-f]{64})\nafter block: (\d+)\nafter block hash: (0x[0-9a-f]{64})\nafter block time: (\d+)\n$/.exec(text);
  if (!m) return null;
  const nums = [m[1], m[4], m[5], m[6], m[8], m[10]].map(Number);
  if (!nums.every(Number.isSafeInteger)) return null;
  const [chainId, first, last, leaves, blockNumber, blockTimestamp] = nums as [number, number, number, number, number, number];
  let closes: GenesisNote["closes"] = null;
  if (m[3] === "none") {
    if (first !== 0 || last !== 0 || leaves !== 0 || m[7] !== ZERO) return null;
  } else {
    if (leaves === 0 ? m[7] !== ZERO : last < first) return null;
    closes = { epochId: m[3]!, first, last, leaves, rootHex: m[7]! };
  }
  return { chainId, prevLinkHex: m[2]!, closes, after: { blockNumber, blockHash: m[9]!, blockTimestamp } };
}

/** The digest the genesis BitGraph binds: SHA-256 of the note's UTF-8 bytes, standard base64. */
export const genesisNoteDigestB64 = (text: string): string => bytesToB64(sha256(new TextEncoder().encode(text)));

// ── the write ───────────────────────────────────────────────────────────────

/** The transaction's data: the receipt as JSON text, with the note it binds in its unsigned metadata. */
export function encodeGenesisCalldata(receipt: Record<string, unknown>, note: string): Uint8Array {
  const md = (receipt["metadata"] && typeof receipt["metadata"] === "object" ? receipt["metadata"] : {}) as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(receipt)) if (k !== "metadata") out[k] = v;
  out["metadata"] = { ...md, [GENESIS_FORMAT]: { format: GENESIS_FORMAT, note } };
  return new TextEncoder().encode(JSON.stringify(out));
}

export interface GenesisWrite {
  /** The genesis BitGraph's receipt, as written (its metadata holds the note). */
  receipt: Record<string, unknown>;
  note: string;
}

export function decodeGenesisCalldata(b: Uint8Array): GenesisWrite | null {
  let text: string;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(b); } catch { return null; }
  let j: unknown;
  try { j = JSON.parse(text); } catch { return null; }
  if (!j || typeof j !== "object" || Array.isArray(j)) return null;
  const receipt = j as Record<string, unknown>;
  if (typeof receipt["version"] !== "string" || !receipt["version"].startsWith("bitgraph/")) return null;
  const g = (receipt["metadata"] as Record<string, unknown> | undefined)?.[GENESIS_FORMAT] as { format?: unknown; note?: unknown } | undefined;
  if (!g || g.format !== GENESIS_FORMAT || typeof g.note !== "string") return null;
  return { receipt, note: g.note };
}

/** The link the next write names: SHA-256 of this write's calldata, hex (the same rule as an hourly write's). */
export const genesisLink = hourLink;

export interface GenesisCheck {
  ok: boolean;
  problems: string[];
  note: GenesisNote | null;
  /** The epoch the genesis BitGraph is in: the epoch this write opens. */
  epochId: string | null;
  counter: string | null;
  publicKeyB64: string | null;
  link: string | null;
}

/** A genesis write's own consistency: it decodes, its receipt binds its note, and the note closes some other epoch. */
export function checkGenesis(calldata: Uint8Array, opts: { chainId?: number } = {}): GenesisCheck {
  const problems: string[] = [];
  const out: GenesisCheck = { ok: false, problems, note: null, epochId: null, counter: null, publicKeyB64: null, link: null };
  const w = decodeGenesisCalldata(calldata);
  if (!w) { problems.push("the genesis write does not decode"); return out; }
  out.link = genesisLink(calldata);
  const note = parseGenesisNote(w.note);
  if (!note) { problems.push("the genesis note does not parse"); return out; }
  out.note = note;
  const wantChain = opts.chainId ?? 8453;
  if (note.chainId !== wantChain) problems.push(`the genesis note is not for chain ${wantChain}`);
  const artifact = (w.receipt["artifact"] ?? {}) as { hashAlg?: unknown; digestB64?: unknown };
  if (artifact.hashAlg !== "sha256" || artifact.digestB64 !== genesisNoteDigestB64(w.note)) problems.push("the genesis BitGraph does not bind its note");
  const commit = (w.receipt["commit"] ?? {}) as { epochId?: unknown; counter?: unknown };
  const key = (w.receipt["signer"] as { publicKeyB64?: unknown } | undefined)?.publicKeyB64;
  if (typeof commit.epochId !== "string" || typeof commit.counter !== "string" || typeof key !== "string") problems.push("the genesis BitGraph has no epoch, count or key");
  else {
    out.epochId = commit.epochId; out.counter = commit.counter; out.publicKeyB64 = key;
    if (note.closes && note.closes.epochId === commit.epochId) problems.push("the genesis BitGraph is in the epoch it closes");
  }
  out.ok = problems.length === 0;
  return out;
}

// ── what a BitGraph carries ─────────────────────────────────────────────────

/** A write's evidence; `rawTx` may be left out, since the transaction is also the leaf of the inclusion proof. */
export type GenesisEvidence = Omit<WriteEvidence, "rawTx"> & { rawTx?: string };

export interface EpochPublicationBlock {
  format: typeof EPOCH_PUBLICATION_KEY;
  epochId: string;
  counter: string;
  chainHashB64: string;
  leafIndex: number;
  path: string;
  /** The genesis write that closed this BitGraph's epoch: its block evidence. The calldata is the transaction's data. */
  closedBy: GenesisEvidence;
  /** The genesis write that opened this BitGraph's epoch, when there is one and its BitGraph comes first: its calldata, 0x hex. */
  openedBy: { calldata: string } | null;
}

export function epochPublicationOf(proof: unknown): EpochPublicationBlock | null {
  const md = (proof as { metadata?: Record<string, unknown> } | null)?.metadata;
  const b = md?.[EPOCH_PUBLICATION_KEY] as EpochPublicationBlock | undefined;
  if (!b || typeof b !== "object" || b.format !== EPOCH_PUBLICATION_KEY) return null;
  return b;
}

export interface EpochPublicationCheck {
  ok: boolean;
  problems: string[];
  /** The block of the genesis write that closed the epoch: the BitGraph existed by it. Confirm the hash is on Base. */
  ceiling: { chainId: number; blockNumber: number; blockHash: string; blockTimestamp: number; txHash: string } | null;
  /** The block the BitGraph is after, when its epoch opened with a genesis before it. Confirm the hash is on Base. */
  floor: { chainId: number; blockNumber: number; blockHash: string; blockTimestamp: number; genesisCounter: string } | null;
  /** The epoch that followed this one, named by the genesis that closed it. */
  nextEpochId: string | null;
}

export interface EpochPublicationOptions {
  /** The writer address to accept (lowercase 0x). When given, the transaction must be signed by it and sent to itself. */
  writer?: string;
  /** The chain id to accept; default 8453 (Base mainnet). */
  chainId?: number;
}

/** The transaction a write's evidence carries: read from the inclusion proof, tied to the header and the block hash. */
function writeTransaction(e: GenesisEvidence, wantChain: number, opts: EpochPublicationOptions, problems: string[]): { data: Uint8Array; header: ReturnType<typeof decodeHeader>; txHash: string } | null {
  try {
    const header = decodeHeader(evmHexToBytes(e.headerRlp));
    if (header.hash !== e.blockHash.toLowerCase()) problems.push("the header does not hash to the block hash");
    if (header.number !== e.blockNumber || header.timestamp !== e.blockTimestamp) problems.push("the header's number or time differs from the evidence");
    const leaf = mptVerify(evmHexToBytes(header.transactionsRoot), txTrieKey(e.txIndex), e.txInclusionProof.map(evmHexToBytes));
    if (!leaf) { problems.push("the transaction is not in the block's transaction trie at that index"); return null; }
    if (e.rawTx !== undefined && evmBytesToHex(evmHexToBytes(e.rawTx)) !== evmBytesToHex(leaf)) problems.push("the raw transaction is not the one in the block");
    const tx = decodeEip1559(leaf);
    if (tx.hash !== e.txHash.toLowerCase()) problems.push("the transaction in the block does not hash to the transaction hash");
    if (Number(tx.chainId) !== wantChain || e.chainId !== wantChain) problems.push(`the transaction is not on chain ${wantChain}`);
    if (opts.writer !== undefined) {
      if (tx.from !== opts.writer.toLowerCase()) problems.push("the transaction is not from the expected writer");
      if ((tx.to ?? "") !== opts.writer.toLowerCase()) problems.push("the transaction is not sent to the writer itself");
    }
    return { data: tx.data, header, txHash: tx.hash };
  } catch (err) {
    problems.push(`the write's evidence does not hold together: ${(err as Error).message}`);
    return null;
  }
}

export function checkEpochPublication(proofIn: unknown, opts: EpochPublicationOptions = {}): EpochPublicationCheck {
  const problems: string[] = [];
  const out: EpochPublicationCheck = { ok: false, problems, ceiling: null, floor: null, nextEpochId: null };
  const proof = proofIn as Record<string, unknown>;
  const b = epochPublicationOf(proof);
  if (!b) { problems.push("the proof carries no bitgraph-publication/2 block"); return out; }
  const commit = (proof["commit"] ?? {}) as { epochId?: string; counter?: string };
  const wantChain = opts.chainId ?? 8453;

  // The proof is the one the block is about.
  if (publishedChainHash(proof) !== b.chainHashB64) problems.push("the block's chain hash is not this proof's");
  if (commit.epochId !== b.epochId || commit.counter !== b.counter) problems.push("the block names a different epoch or count");
  const count = Number(b.counter);

  // The genesis that closed the epoch: its transaction, its block, and the note's tree.
  const tx = b.closedBy && typeof b.closedBy === "object" ? writeTransaction(b.closedBy, wantChain, opts, problems) : null;
  if (!tx) { if (problems.length === 0) problems.push("the closing genesis has no evidence"); return out; }
  const closing = checkGenesis(tx.data, { chainId: wantChain });
  for (const p of closing.problems) problems.push(`the closing genesis: ${p}`);
  const closes = closing.note?.closes ?? null;
  if (closing.note) {
    if (!closes || closes.epochId !== b.epochId) problems.push("the closing genesis closes a different epoch");
    else {
      if (!(closes.leaves > 0 && count >= closes.first && count <= closes.last)) problems.push("the proof's count is outside the closed range");
      if (!(Number.isInteger(b.leafIndex) && b.leafIndex >= 0 && b.leafIndex < closes.leaves)) problems.push("the leaf index is outside the tree");
      else if (pathRoot(b.chainHashB64, b.leafIndex, closes.leaves, b.path) !== closes.rootHex) problems.push("the path does not reach the closing genesis's root");
    }
    out.nextEpochId = closing.epochId;
    out.ceiling = { chainId: b.closedBy.chainId, blockNumber: tx.header.number, blockHash: tx.header.hash, blockTimestamp: tx.header.timestamp, txHash: tx.txHash };
  }

  // The genesis that opened the epoch, when the block carries one: the floor.
  if (b.openedBy !== null && b.openedBy !== undefined) {
    let cd: Uint8Array | null = null;
    try { cd = evmHexToBytes(b.openedBy.calldata); } catch { cd = null; }
    const opening = cd && decodeGenesisCalldata(cd) ? checkGenesis(cd, { chainId: wantChain }) : null;
    if (!cd || !opening) problems.push("the opening genesis does not decode");
    else {
      for (const p of opening.problems) problems.push(`the opening genesis: ${p}`);
      const pKey = (proof["signer"] as { publicKeyB64?: unknown } | undefined)?.publicKeyB64;
      if (opening.epochId !== b.epochId) problems.push("the opening genesis is in a different epoch");
      if (opening.publicKeyB64 === null || opening.publicKeyB64 !== pKey) problems.push("the opening genesis is not signed by the proof's epoch key");
      if (!(Number(opening.counter) < count)) problems.push("the opening genesis does not come before the proof");
      // It is the write on Base right before the closing one: the closing note names its link.
      if (closing.note && opening.link !== closing.note.prevLinkHex) problems.push("the opening genesis is not the write the closing genesis links back to");
      if (opening.note && opening.counter !== null) {
        out.floor = { chainId: opening.note.chainId, blockNumber: opening.note.after.blockNumber, blockHash: opening.note.after.blockHash, blockTimestamp: opening.note.after.blockTimestamp, genesisCounter: opening.counter };
      }
    }
  }

  out.ok = problems.length === 0;
  return out;
}

export interface EpochPublicationVerifyOptions extends EpochPublicationOptions {
  /** Passed to the verifier for every receipt: the accepted measurements, as for any proof. */
  trustAnchors?: Parameters<typeof verifyProofIntegrity>[0]["trustAnchors"];
}

async function integrity(p: Record<string, unknown>, what: string, opts: EpochPublicationVerifyOptions, problems: string[]): Promise<void> {
  try {
    const r = await verifyProofIntegrity({ proof: p as never, ...(opts.trustAnchors ? { trustAnchors: opts.trustAnchors } : {}), context: createVerificationContext() });
    if (!r.valid) problems.push(`${what} does not verify: ${(r as { reason?: string }).reason ?? "invalid"}`);
  } catch (e) {
    problems.push(`${what} does not verify: ${(e as Error).message}`);
  }
}

/** checkGenesis(), plus the receipt's own signatures and attestation through the verifier's integrity check. */
export async function verifyGenesis(calldata: Uint8Array, opts: EpochPublicationVerifyOptions = {}): Promise<GenesisCheck> {
  const out = checkGenesis(calldata, opts);
  const w = decodeGenesisCalldata(calldata);
  if (w) await integrity(w.receipt, "the genesis BitGraph", opts, out.problems);
  out.ok = out.problems.length === 0;
  return out;
}

/**
 * checkEpochPublication(), plus the signatures and attestations of the proof and of both genesis BitGraphs. A block
 * says nothing unless those are sound, so this is the check to use.
 */
export async function verifyEpochPublication(proofIn: unknown, opts: EpochPublicationVerifyOptions = {}): Promise<EpochPublicationCheck> {
  const out = checkEpochPublication(proofIn, opts);
  const proof = proofIn as Record<string, unknown>;
  await integrity(proof, "the proof", opts, out.problems);
  const b = epochPublicationOf(proof);
  if (b) {
    const closing = (() => { try { return decodeGenesisCalldata(decodeEip1559(mptVerify(evmHexToBytes(decodeHeader(evmHexToBytes(b.closedBy.headerRlp)).transactionsRoot), txTrieKey(b.closedBy.txIndex), b.closedBy.txInclusionProof.map(evmHexToBytes))!).data); } catch { return null; } })();
    if (closing) await integrity(closing.receipt, "the closing genesis BitGraph", opts, out.problems);
    const opening = (() => { try { return b.openedBy ? decodeGenesisCalldata(evmHexToBytes(b.openedBy.calldata)) : null; } catch { return null; } })();
    if (opening) await integrity(opening.receipt, "the opening genesis BitGraph", opts, out.problems);
  }
  out.ok = out.problems.length === 0;
  return out;
}

// ── the operator's record of each genesis write, and the chain of writes ────

/** One genesis write as the operator stores it (publication/genesis/... in the ledger). */
export interface GenesisRecord {
  format: typeof GENESIS_FORMAT;
  /** The epoch this genesis opens, and its BitGraph's count there. */
  epochId: string;
  counter: string;
  calldata: string;              // 0x hex; as text it is the receipt's JSON
  link: string;                  // hex, SHA-256 of the calldata
  note: string;
  write: WriteEvidence;
  /** The BitGraphs of the epoch it closes that its tree holds, in count order. */
  members: Array<{ counter: string; chainHashB64: string }>;
  /** Counts in the closed range with no BitGraph found when the write was made. */
  missing: string[];
  writtenAt: string;
}

export interface GenesisChainCheck { ok: boolean; problems: string[]; writes: number }

/**
 * Check a run of genesis records in order: each decodes and binds its note, its tree is its members, each links to the
 * write before it, and each closes the epoch the one before it opened. `prevLink` is the link of the write before the
 * first record (an hourly write's, where the run begins after hourly publication), when it is known.
 */
export function checkGenesisChain(records: readonly GenesisRecord[], prevLink: string | null = null): GenesisChainCheck {
  const problems: string[] = [];
  let link = prevLink;
  let opened: string | null = null;
  records.forEach((r, i) => {
    let cd: Uint8Array | null = null;
    try { cd = evmHexToBytes(r.calldata); } catch { cd = null; }
    const g = cd ? checkGenesis(cd, { chainId: r.write.chainId }) : null;
    if (!cd || !g || !g.note) { problems.push(`genesis ${i}: does not decode`); link = null; opened = null; return; }
    for (const p of g.problems) problems.push(`genesis ${i}: ${p}`);
    if (g.link !== r.link) problems.push(`genesis ${i}: link is not the calldata's hash`);
    if (link !== null && g.note.prevLinkHex !== link) problems.push(`genesis ${i}: does not link to the write before it`);
    const c = g.note.closes;
    if (opened !== null && c?.epochId !== opened) problems.push(`genesis ${i}: does not close the epoch the one before it opened`);
    if ((c?.leaves ?? 0) !== r.members.length) problems.push(`genesis ${i}: leaf count differs from its members`);
    else if (c && c.leaves > 0 && hourTree(r.members.map((m) => m.chainHashB64)).rootHex !== c.rootHex) problems.push(`genesis ${i}: members do not make its root`);
    link = r.link;
    opened = g.epochId;
  });
  return { ok: problems.length === 0, problems, writes: records.length };
}
